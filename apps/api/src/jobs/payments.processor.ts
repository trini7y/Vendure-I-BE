import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { UnrecoverableError, type Job } from 'bullmq';
import type { DurationUnit } from '@vpi/shared';
import {
  Customer,
  jsonColumn,
  Order,
  OrderLine,
  Policy,
  RECEIPT_NUMBER_SQL,
  Subscription,
  Transaction,
  WebhookEvent,
} from '../db/entities';
import { VerdureTrace } from '../integrations/trace/trace.interface';
import { Mailer, SmsSender } from '../integrations/notifications/notification.interfaces';
import { ReceiptEmailService } from '../modules/quotes/receipt-email.service';
import { ActivityService } from '../common/activity/activity.service';
import { addDuration } from '../common/utils/duration';
import { PAYMENTS_QUEUE, type FulfilPaymentJob } from './queues';

@Processor(PAYMENTS_QUEUE)
export class PaymentsProcessor extends WorkerHost {
  private readonly logger = new Logger(PaymentsProcessor.name);

  constructor(
    @InjectRepository(WebhookEvent) private readonly events: Repository<WebhookEvent>,
    @InjectRepository(Transaction) private readonly transactions: Repository<Transaction>,
    @InjectRepository(Subscription) private readonly subscriptions: Repository<Subscription>,
    @InjectRepository(Policy) private readonly policies: Repository<Policy>,
    @InjectRepository(Customer) private readonly customers: Repository<Customer>,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @InjectRepository(OrderLine) private readonly orderLines: Repository<OrderLine>,
    private readonly trace: VerdureTrace,
    private readonly mailer: Mailer,
    private readonly receipts: ReceiptEmailService,
    private readonly sms: SmsSender,
    private readonly activity: ActivityService,
  ) {
    super();
  }

  async process(job: Job<FulfilPaymentJob>): Promise<void> {
    if (job.data.retryTransactionId) {
      await this.retryFulfilment(job.data.retryTransactionId);
      return;
    }

    if (!job.data.webhookEventId) {
      this.logger.warn('Job has neither a webhook event nor a transaction; skipping');
      return;
    }

    const event = await this.events.findOne({ where: { id: job.data.webhookEventId } });

    if (!event) {
      this.logger.warn(`Webhook event ${job.data.webhookEventId} no longer exists; skipping`);
      return;
    }

    if (event.status === 'processed') {
      this.logger.log(`Webhook event ${event.eventId} already processed; skipping`);
      return;
    }

    await this.events.update({ id: event.id }, { attempts: event.attempts + 1 });

    if (!event.transactionId) {
      await this.events.update(
        { id: event.id },
        { status: 'failed', error: 'Event has no transaction', processedAt: new Date() },
      );
      return;
    }

    try {
      await this.fulfil(event.transactionId, event.payload);
      await this.events.update(
        { id: event.id },
        { status: 'processed', processedAt: new Date(), error: null },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      await this.events.update(
        { id: event.id },
        {
          status:
            error instanceof UnrecoverableError ||
            job.attemptsMade + 1 >= (job.opts.attempts ?? 1)
              ? 'failed'
              : 'received',
          error: message,
        },
      );

      throw error;
    }
  }

  private async retryFulfilment(transactionId: string): Promise<void> {
    const transaction = await this.transactions.findOne({ where: { id: transactionId } });

    if (!transaction) throw new Error(`Transaction ${transactionId} not found`);

    if (transaction.paymentStatus !== 'paid') {
      throw new Error(
        `Transaction ${transaction.reference} is ${transaction.paymentStatus}, not paid; ` +
          'there is nothing to fulfil',
      );
    }

    await this.fulfilPurchase(transaction);
  }

  private async fulfil(transactionId: string, payload: unknown): Promise<void> {
    const transaction = await this.transactions.findOne({ where: { id: transactionId } });

    if (!transaction) throw new Error(`Transaction ${transactionId} not found`);

    if (readOutcome(payload) === 'failed') {
      await this.markFailed(transaction, payload);
      return;
    }

    const mismatch = describeAmountMismatch(transaction, payload);

    if (mismatch) {
      this.logger.error(`Refusing to fulfil ${transaction.reference}: ${mismatch}`);
      await this.activity.record({
        actorType: 'system',
        action: 'payment.amount_mismatch',
        entityType: 'transaction',
        entityId: transaction.id,
        summary: `Payment ${transaction.reference} not fulfilled: ${mismatch}`,
      });
      throw new UnrecoverableError(mismatch);
    }

    if (transaction.paymentStatus !== 'paid') {
      await this.transactions.update(
        { id: transaction.id },
        {
          paymentStatus: 'paid',
          paidAt: new Date(),
          providerPayload: jsonColumn(payload as Record<string, unknown>),
          failureReason: null,
        },
      );

      await this.activity.record({
        actorType: 'system',
        action: 'payment.confirmed',
        entityType: 'transaction',
        entityId: transaction.id,
        summary: `Payment ${transaction.reference} confirmed (${transaction.currency} ${transaction.amountMinor})`,
      });
    }

    if (transaction.orderId) {
      await this.orders.update(
        { id: transaction.orderId, status: In(['pending_payment', 'payment_failed']) },
        { status: 'paid', paidAt: new Date() },
      );
      await this.orderLines.update(
        { orderId: transaction.orderId, status: 'pending' },
        { status: 'paid' },
      );
      // One receipt per order, numbered when its payment is first confirmed; a repeated webhook changes nothing.
      await this.orders
        .createQueryBuilder()
        .update()
        .set({ receiptNumber: () => RECEIPT_NUMBER_SQL, receiptIssuedAt: () => 'coalesce("paid_at", now())' })
        .where('id = :id and receipt_number is null and status = :paid', { id: transaction.orderId, paid: 'paid' })
        .execute();
    }

    await this.fulfilPurchase(transaction);
  }

  private async fulfilPurchase(transaction: Transaction): Promise<void> {
    if (transaction.purpose === 'order') {
      await this.fulfilOrder(transaction);
    } else if (transaction.purpose === 'subscription') {
      if (!transaction.subscriptionId) throw new Error('Subscription payment has no subscription');
      await this.activateSubscription(transaction.subscriptionId);
    } else {
      await this.issuePolicyRecord(transaction);
    }
  }

  /**
   * Fulfils each line of a paid order on its own: one line failing does not hold back the others, and a retry
   * only redoes the lines that are not yet fulfilled.
   */
  private async fulfilOrder(transaction: Transaction): Promise<void> {
    if (!transaction.orderId) throw new Error('Order payment has no order');

    const order = await this.orders.findOne({
      where: { id: transaction.orderId },
      relations: { customer: true, lines: { product: true, quote: true } },
    });

    if (!order) throw new Error(`Order ${transaction.orderId} not found`);

    const failures: string[] = [];

    for (const line of order.lines) {
      // Only lines that are paid and not yet handed on, or whose hand-off failed, are worked on.
      if (line.status !== 'paid' && line.status !== 'fulfilment_failed') continue;

      try {
        if (line.kind === 'subscription') {
          if (!line.subscriptionId) throw new Error('Subscription line has no subscription');
          await this.activateSubscription(line.subscriptionId);
        } else {
          await this.issueOrderPolicy(order, line, transaction);
        }

        await this.orderLines.update(
          { id: line.id },
          {
            status: line.kind === 'subscription' ? 'active' : 'awaiting_insurer',
            fulfilmentError: null,
          },
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        failures.push(`${line.description}: ${message}`);
        await this.orderLines.update(
          { id: line.id },
          { status: 'fulfilment_failed', fulfilmentError: message },
        );
      }
    }

    // The payment confirmation goes once per order, with its receipt, whatever happens to each line next.
    await this.receipts.sendOnce(order.id);

    if (failures.length) {
      throw new Error(`Order ${order.reference} has lines not fulfilled: ${failures.join('; ')}`);
    }
  }

  private async issueOrderPolicy(order: Order, line: OrderLine, transaction: Transaction) {
    if (line.policyId) return;

    const { product } = line;
    const startsAt = line.startDate ? new Date(`${line.startDate}T00:00:00+01:00`) : new Date();
    const endsAt = line.months
      ? addDuration(startsAt, line.months, 'month')
      : product.coveragePeriodValue && product.coveragePeriodUnit
        ? addDuration(startsAt, product.coveragePeriodValue, product.coveragePeriodUnit)
        : null;

    const policy = await this.policies.save(
      this.policies.create({
        customerId: order.customerId,
        productId: product.id,
        transactionId: transaction.id,
        partnerId: product.partnerId,
        status: 'pending',
        startsAt,
        endsAt,
        details: {
          orderReference: order.reference,
          quoteReference: line.quote?.reference ?? null,
          summary: line.description,
          months: line.months,
          payPlan: line.payPlan,
          premiumMinor: line.premiumMinor,
          instalmentCount: line.instalmentCount,
          instalmentMinor: line.instalmentMinor,
          eligibility: line.quote?.eligibility ?? {},
          answers: line.quote?.answers ?? {},
          schedule: line.quote?.details ?? [],
          contact: order.contact,
        },
      }),
    );

    await this.orderLines.update({ id: line.id }, { policyId: policy.id });

    await this.activity.record({
      actorType: 'system',
      action: 'policy.record_created',
      entityType: 'policy',
      entityId: policy.id,
      summary: `Policy record created for ${order.reference} ("${product.title}") — awaiting issuance`,
    });
  }

  private async activateSubscription(subscriptionId: string): Promise<void> {
    const subscription = await this.subscriptions.findOne({
      where: { id: subscriptionId },
      relations: { plan: true, product: true, customer: true },
    });

    if (!subscription) throw new Error(`Subscription ${subscriptionId} not found`);

    const { plan, product, customer } = subscription;

    if (subscription.activationStatus === 'activated') {
      this.logger.log(`Subscription ${subscription.reference} is already activated; skipping`);
      return;
    }

    const startsAt = subscription.startsAt ?? new Date();
    const endsAt =
      subscription.endsAt ??
      addDuration(startsAt, plan.durationValue, plan.durationUnit as DurationUnit);

    await this.subscriptions.update(
      { id: subscription.id },
      { status: 'active', activationStatus: 'activating', startsAt, endsAt },
    );

    const customerName =
      customer.companyName ||
      [customer.firstName, customer.lastName].filter(Boolean).join(' ') ||
      customer.email;

    try {
      const result = await this.trace.activateAccess({
        subscriptionId: subscription.id,
        subscriptionReference: subscription.reference,
        customerEmail: customer.email,
        customerName,
        accountType: customer.accountType,
        productTitle: product.title,
        planName: plan.name,
        startsAt,
        endsAt,
      });

      await this.subscriptions.update(
        { id: subscription.id },
        {
          activationStatus: 'activated',
          activatedAt: new Date(),
          externalRef: result.externalRef,
          activationError: null,
        },
      );

      await this.activity.record({
        actorType: 'system',
        action: 'subscription.activated',
        entityType: 'subscription',
        entityId: subscription.id,
        summary: `Activated ${subscription.reference} for ${customer.email} on "${product.title}"`,
      });

      await this.notify(customer, {
        subject: `Your ${product.title} subscription is active`,
        body:
          `Hello ${customerName},\n\n` +
          `Your ${plan.name} subscription to ${product.title} is now active.\n` +
          `Reference: ${subscription.reference}\n` +
          `Cover runs from ${formatDate(startsAt)} to ${formatDate(endsAt)}.\n`,
        smsBody: `VPI: your ${product.title} subscription (${subscription.reference}) is active until ${formatDate(endsAt)}.`,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      await this.subscriptions.update(
        { id: subscription.id },
        { activationStatus: 'failed', activationError: message },
      );

      await this.activity.record({
        actorType: 'system',
        action: 'subscription.activation_failed',
        entityType: 'subscription',
        entityId: subscription.id,
        summary: `Activation failed for ${subscription.reference}: ${message}`,
      });

      throw error;
    }
  }

  private async issuePolicyRecord(transaction: Transaction): Promise<void> {
    if (await this.policies.exists({ where: { transactionId: transaction.id } })) {
      this.logger.log(`Policy record already exists for ${transaction.reference}; skipping`);
      return;
    }

    const full = await this.transactions.findOne({
      where: { id: transaction.id },
      relations: { product: true, customer: true },
    });

    if (!full?.product || !full.customer) {
      throw new Error(`Product or customer missing for ${transaction.reference}`);
    }

    const { product, customer } = full;
    const startsAt = new Date();
    const endsAt =
      product.coveragePeriodValue && product.coveragePeriodUnit
        ? addDuration(startsAt, product.coveragePeriodValue, product.coveragePeriodUnit)
        : null;

    const details = (transaction.providerPayload?.checkoutDetails ?? {}) as Record<string, unknown>;

    const policy = await this.policies.save(
      this.policies.create({
        customerId: transaction.customerId,
        productId: product.id,
        transactionId: transaction.id,
        partnerId: product.partnerId,
        status: 'pending',
        startsAt,
        endsAt,
        details,
      }),
    );

    await this.activity.record({
      actorType: 'system',
      action: 'policy.record_created',
      entityType: 'policy',
      entityId: policy.id,
      summary: `Policy record created for ${transaction.reference} ("${product.title}") — awaiting issuance`,
    });

    const customerName =
      customer.companyName ||
      [customer.firstName, customer.lastName].filter(Boolean).join(' ') ||
      customer.email;

    await this.notify(customer, {
      subject: `We have received your payment for ${product.title}`,
      body:
        `Hello ${customerName},\n\n` +
        `We have received your payment for ${product.title}.\n` +
        `Payment reference: ${transaction.reference}\n\n` +
        `Your policy document will follow shortly.\n`,
      smsBody: `VPI: payment received for ${product.title} (${transaction.reference}). Your policy will follow shortly.`,
    });
  }

  private async markFailed(transaction: Transaction, payload: unknown): Promise<void> {
    if (transaction.paymentStatus === 'paid') {
      this.logger.warn(
        `Ignoring a failure event for ${transaction.reference}, which is already paid`,
      );
      return;
    }

    const reason = readFailureReason(payload) ?? 'The payment provider reported a failure';

    await this.transactions.update(
      { id: transaction.id },
      {
        paymentStatus: 'failed',
        failureReason: reason,
        providerPayload: jsonColumn(payload as Record<string, unknown>),
      },
    );

    if (transaction.orderId) {
      await this.orders.update(
        { id: transaction.orderId, status: 'pending_payment' },
        { status: 'payment_failed' },
      );
    }

    await this.activity.record({
      actorType: 'system',
      action: 'payment.failed',
      entityType: 'transaction',
      entityId: transaction.id,
      summary: `Payment ${transaction.reference} failed: ${reason}`,
    });
  }

  private async notify(
    customer: Customer,
    message: { subject: string; body: string; smsBody: string },
  ): Promise<void> {
    try {
      await this.mailer.send({ to: customer.email, subject: message.subject, body: message.body });

      if (customer.phone) {
        await this.sms.send({ to: customer.phone, body: message.smsBody });
      }
    } catch (error) {
      this.logger.warn(
        `Failed to notify ${customer.email}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

function readOutcome(payload: unknown): 'paid' | 'failed' {
  const event =
    (payload as { event?: string; type?: string } | null)?.event ??
    (payload as { type?: string } | null)?.type;

  return typeof event === 'string' && event.includes('fail') ? 'failed' : 'paid';
}

function describeAmountMismatch(transaction: Transaction, payload: unknown): string | null {
  const data = (payload as { data?: { amount?: unknown; currency?: unknown } } | null)?.data;

  if (typeof data?.amount !== 'number') {
    return 'The confirmation did not include a paid amount';
  }

  if (data.amount !== Number(transaction.amountMinor)) {
    return `Paid amount ${data.amount} does not match the expected ${transaction.amountMinor}`;
  }

  if (
    typeof data.currency === 'string' &&
    data.currency.toUpperCase() !== transaction.currency.toUpperCase()
  ) {
    return `Paid currency ${data.currency} does not match the expected ${transaction.currency}`;
  }

  return null;
}

function readFailureReason(payload: unknown): string | null {
  const data = (payload as { data?: { failure_reason?: unknown } } | null)?.data;
  return typeof data?.failure_reason === 'string' ? data.failure_reason : null;
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
