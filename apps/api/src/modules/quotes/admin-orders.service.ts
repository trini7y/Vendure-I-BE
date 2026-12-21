import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { Brackets, In, Not, QueryFailedError, Repository } from 'typeorm';
import type { DurationUnit } from '@vpi/shared';
import {
  ActivityLog,
  ApprovalRequest,
  Order,
  OrderLine,
  Policy,
  PolicyDocument,
  Transaction,
} from '../../db/entities';
import { ActivityService } from '../../common/activity/activity.service';
import { paginate } from '../../common/dto/pagination.dto';
import { addDuration } from '../../common/utils/duration';
import { Mailer, SmsSender } from '../../integrations/notifications/notification.interfaces';
import { FULFIL_PAYMENT_JOB, PAYMENTS_QUEUE, type FulfilPaymentJob } from '../../jobs/queues';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import type { InsurerAnswerDto, QueryOrdersDto } from './dto/admin-order.dto';
import { documentView, type PolicyDocumentView } from '../policies/policy-documents.service';

export interface AdminOrderLineView {
  id: string;
  kind: OrderLine['kind'];
  status: OrderLine['status'];
  productSlug: string;
  productTitle: string;
  insurer: { id: string; name: string } | null;
  description: string;
  months: number | null;
  payPlan: OrderLine['payPlan'];
  premiumMinor: number;
  instalmentCount: number;
  instalmentMinor: number;
  totalMinor: number;
  todayMinor: number;
  startDate: string | null;
  quoteReference: string | null;
  policyId: string | null;
  policyNumber: string | null;
  subscriptionReference: string | null;
  insurerReference: string | null;
  declineReason: string | null;
  fulfilmentError: string | null;
  chasedAt: Date | null;
  decidedAt: Date | null;
  /** The latest refund or replacement asked for on a declined line, and where it stands. */
  resolution: {
    id: string;
    reference: string;
    kind: 'refund' | 'replace';
    status: ApprovalRequest['status'];
  } | null;
}

export interface AdminOrderView {
  id: string;
  reference: string;
  status: Order['status'];
  currency: string;
  totalTodayMinor: number;
  clientReference: string | null;
  invoiceNumber: string;
  receiptNumber: string | null;
  contact: Order['contact'];
  customer: {
    id: string;
    email: string;
    firstName: string | null;
    lastName: string | null;
    accountType: string;
    companyName: string | null;
    emailVerified: boolean;
  };
  payment: {
    reference: string;
    providerReference: string | null;
    status: Transaction['paymentStatus'];
    paidAt: Date | null;
    failureReason: string | null;
  } | null;
  placedAt: Date;
  paidAt: Date | null;
  lines: AdminOrderLineView[];
}

export interface AdminOrderDetail extends AdminOrderView {
  lines: (AdminOrderLineView & {
    schedule: { label: string; value: string }[];
    answers: Record<string, string>;
    eligibility: Record<string, string>;
    documents: PolicyDocumentView[];
  })[];
  events: { at: Date; actor: string; action: string; summary: string | null }[];
}

@Injectable()
export class AdminOrdersService {
  private readonly logger = new Logger(AdminOrdersService.name);

  constructor(
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @InjectRepository(OrderLine) private readonly lines: Repository<OrderLine>,
    @InjectRepository(Policy) private readonly policies: Repository<Policy>,
    @InjectRepository(Transaction) private readonly transactions: Repository<Transaction>,
    @InjectRepository(ActivityLog) private readonly activityLog: Repository<ActivityLog>,
    @InjectRepository(ApprovalRequest) private readonly approvals: Repository<ApprovalRequest>,
    @InjectRepository(PolicyDocument) private readonly policyDocuments: Repository<PolicyDocument>,
    @InjectQueue(PAYMENTS_QUEUE) private readonly queue: Queue<FulfilPaymentJob>,
    private readonly activity: ActivityService,
    private readonly mailer: Mailer,
    private readonly sms: SmsSender,
  ) {}

  async list(query: QueryOrdersDto) {
    const qb = this.orders
      .createQueryBuilder('o')
      .leftJoinAndSelect('o.customer', 'customer')
      .orderBy('o.createdAt', 'DESC')
      .take(query.limit)
      .skip(query.offset);

    if (query.status) qb.andWhere('o.status = :status', { status: query.status });

    if (query.lineStatus) {
      qb.andWhere(
        'exists (select 1 from order_lines l where l.order_id = o.id and l.status = :lineStatus)',
        { lineStatus: query.lineStatus },
      );
    }

    if (query.search?.trim()) {
      const term = `%${query.search.trim().replace(/[%_\\]/g, '\\$&')}%`;
      qb.andWhere(
        new Brackets((w) => {
          w.where('o.reference ilike :term', { term })
            .orWhere('customer.email ilike :term', { term })
            .orWhere("concat_ws(' ', customer.firstName, customer.lastName) ilike :term", { term })
            .orWhere('customer.companyName ilike :term', { term });
        }),
      );
    }

    const [rows, total] = await qb.getManyAndCount();
    const views = await this.views(rows);
    return paginate(views, total, query.page, query.limit);
  }

  async findByReference(reference: string): Promise<AdminOrderDetail> {
    const order = await this.orders.findOne({
      where: { reference },
      relations: { customer: true },
    });

    if (!order) throw new NotFoundException('Order not found');

    const [view] = await this.views([order]);
    const lines = await this.linesFor([order.id]);
    const byId = new Map(lines.map((l) => [l.id, l]));

    const transaction = await this.transactions.findOne({
      where: { orderId: order.id },
      order: { createdAt: 'DESC' },
    });

    const related = [
      ...(transaction ? [{ type: 'transaction', id: transaction.id }] : []),
      ...lines.filter((l) => l.policyId).map((l) => ({ type: 'policy', id: l.policyId! })),
      ...lines.filter((l) => l.subscriptionId).map((l) => ({ type: 'subscription', id: l.subscriptionId! })),
    ];

    const events = await this.activityLog
      .createQueryBuilder('a')
      .where(
        new Brackets((w) => {
          w.where("a.entityType = 'order' and a.entityId = :orderId", { orderId: order.id });
          related.forEach((r, i) => {
            w.orWhere(`a.entityType = :t${i} and a.entityId = :e${i}`, { [`t${i}`]: r.type, [`e${i}`]: r.id });
          });
        }),
      )
      .orderBy('a.createdAt', 'ASC')
      .take(200)
      .getMany();

    const policyIds = lines.flatMap((l) => (l.policyId ? [l.policyId] : []));
    const documents = policyIds.length
      ? await this.policyDocuments.find({ where: { policyId: In(policyIds) }, order: { createdAt: 'ASC' } })
      : [];

    return {
      ...view,
      lines: view.lines.map((l) => {
        const quote = byId.get(l.id)?.quote;
        return {
          ...l,
          documents: documents.filter((d) => d.policyId === l.policyId).map(documentView),
          schedule: quote?.details ?? [],
          answers: quote?.answers ?? {},
          eligibility: quote?.eligibility ?? {},
        };
      }),
      events: events.map((e) => ({
        at: e.createdAt,
        actor: e.actorType === 'admin' ? (e.actorLabel?.replace(/\s*<.*>$/, '') ?? 'Staff') : e.actorType,
        action: e.action,
        summary: e.summary,
      })),
    };
  }

  /**
   * Records the insurer's answer on one line: the policy number and start date it issued, or that it declined.
   * Only this line changes; the rest of the order stays as it is.
   */
  async recordInsurerAnswer(
    reference: string,
    lineId: string,
    dto: InsurerAnswerDto,
    admin: AuthenticatedAdmin,
  ): Promise<AdminOrderDetail> {
    const { order, line } = await this.line(reference, lineId);

    if (line.kind !== 'policy' || line.status !== 'awaiting_insurer' || !line.policyId) {
      throw new ConflictException('This line is not waiting for the insurer. Reload the order.');
    }

    const decidedAt = new Date();
    const insurer = line.product.partner?.name ?? 'The insurer';

    if (dto.outcome === 'issued') {
      const startsAt = new Date(`${dto.startDate}T00:00:00+01:00`);
      const endsAt = line.months
        ? addDuration(startsAt, line.months, 'month')
        : line.product.coveragePeriodValue && line.product.coveragePeriodUnit
          ? addDuration(startsAt, line.product.coveragePeriodValue, line.product.coveragePeriodUnit as DurationUnit)
          : null;

      try {
        await this.policies.update(
          { id: line.policyId },
          { policyNumber: dto.policyNumber!, status: 'issued', issuedAt: decidedAt, startsAt, endsAt },
        );
      } catch (error) {
        if (error instanceof QueryFailedError && (error as { code?: string }).code === '23505') {
          throw new ConflictException('That policy number is already on another policy.');
        }
        throw error;
      }

      await this.lines.update(
        { id: line.id },
        {
          status: 'issued',
          insurerReference: dto.insurerReference,
          startDate: dto.startDate!,
          decidedAt,
          declineReason: null,
        },
      );
    } else {
      await this.policies.update({ id: line.policyId }, { status: 'cancelled' });
      await this.lines.update(
        { id: line.id },
        {
          status: 'declined',
          insurerReference: dto.insurerReference,
          declineReason: dto.reason!.replace(/\.?$/, '.'),
          decidedAt,
        },
      );
    }

    await this.activity.record({
      admin,
      action: dto.outcome === 'issued' ? 'order.line_issued' : 'order.line_declined',
      entityType: 'order',
      entityId: order.id,
      summary:
        dto.outcome === 'issued'
          ? `Recorded ${insurer} issued policy ${dto.policyNumber} for ${line.product.title}, starting ${dto.startDate} (insurer ref ${dto.insurerReference})`
          : `Recorded ${insurer} declined ${line.product.title} (insurer ref ${dto.insurerReference})`,
      metadata: { lineId: line.id, insurerReference: dto.insurerReference },
    });

    await this.notify(order, {
      subject:
        dto.outcome === 'issued'
          ? `Your ${line.product.title} policy has been issued`
          : `${insurer} could not offer ${line.product.title}`,
      body:
        dto.outcome === 'issued'
          ? `${insurer} has issued your ${line.product.title} policy.\nPolicy number: ${dto.policyNumber}\nCover starts on ${dto.startDate}.\nOrder reference: ${order.reference}\n`
          : `${insurer} could not offer ${line.product.title} on order ${order.reference}.\nReason: ${dto.reason}\n\nWe will contact you about a refund or an alternative. The other items on your order are not affected.\n`,
      smsBody:
        dto.outcome === 'issued'
          ? `VPI: ${line.product.title} policy ${dto.policyNumber} issued, starting ${dto.startDate}.`
          : `VPI: ${insurer} could not offer ${line.product.title} (order ${order.reference}). We will contact you.`,
    });

    return this.findByReference(reference);
  }

  /** Notes that staff chased the insurer for this line. The line's state changes only when the insurer answers. */
  async chase(reference: string, lineId: string, admin: AuthenticatedAdmin): Promise<AdminOrderDetail> {
    const { order, line } = await this.line(reference, lineId);

    if (line.status !== 'awaiting_insurer') {
      throw new ConflictException('This line is not waiting for the insurer. Reload the order.');
    }

    await this.lines.update({ id: line.id }, { chasedAt: new Date() });
    await this.activity.record({
      admin,
      action: 'order.line_chased',
      entityType: 'order',
      entityId: order.id,
      summary: `Chased ${line.product.partner?.name ?? 'the insurer'} for the ${line.product.title} decision`,
      metadata: { lineId: line.id },
    });

    return this.findByReference(reference);
  }

  /** Sends a line whose hand-off failed through fulfilment again. Lines already handed on are left alone. */
  async retry(reference: string, lineId: string, admin: AuthenticatedAdmin): Promise<AdminOrderDetail> {
    const { order, line } = await this.line(reference, lineId);

    if (line.status !== 'fulfilment_failed') {
      throw new ConflictException('Only a line whose hand-off failed can be retried.');
    }

    const payment = await this.transactions.findOne({
      where: { orderId: order.id, paymentStatus: 'paid' },
    });

    if (!payment) {
      throw new ConflictException('This order has no confirmed payment, so there is nothing to fulfil.');
    }

    await this.queue.add(
      FULFIL_PAYMENT_JOB,
      { retryTransactionId: payment.id },
      {
        jobId: `retry__${line.id}__${Date.now()}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: { age: 86_400, count: 100 },
        removeOnFail: false,
      },
    );

    await this.activity.record({
      admin,
      action: 'order.line_retried',
      entityType: 'order',
      entityId: order.id,
      summary: `Retried ${line.product.title} on ${order.reference}`,
      metadata: { lineId: line.id },
    });

    return this.findByReference(reference);
  }

  private async line(reference: string, lineId: string) {
    const order = await this.orders.findOne({ where: { reference }, relations: { customer: true } });
    if (!order) throw new NotFoundException('Order not found');

    const line = await this.lines.findOne({
      where: { id: lineId, orderId: order.id },
      relations: { product: { partner: true } },
    });
    if (!line) throw new NotFoundException('That line is not on this order');

    return { order, line };
  }

  private linesFor(orderIds: string[]) {
    if (!orderIds.length) return Promise.resolve([] as OrderLine[]);
    return this.lines.find({
      where: { orderId: In(orderIds) },
      relations: { product: { partner: true }, quote: true, policy: true, subscription: true },
      order: { createdAt: 'ASC' },
    });
  }

  private async views(orders: Order[]): Promise<AdminOrderView[]> {
    const ids = orders.map((o) => o.id);
    const lines = await this.linesFor(ids);
    const lineIds = lines.map((l) => l.id);
    const [payments, requests] = await Promise.all([
      ids.length
        ? this.transactions.find({ where: { orderId: In(ids) }, order: { createdAt: 'DESC' } })
        : Promise.resolve([] as Transaction[]),
      lineIds.length
        ? this.approvals.find({
            where: { entityType: 'order_line', entityId: In(lineIds), status: Not('cancelled') },
            order: { createdAt: 'DESC' },
          })
        : Promise.resolve([] as ApprovalRequest[]),
    ]);
    const resolutionFor = (lineId: string) => {
      const r = requests.find((x) => x.entityId === lineId);
      return r
        ? { id: r.id, reference: r.reference, kind: r.kind === 'order_line_refund' ? ('refund' as const) : ('replace' as const), status: r.status }
        : null;
    };

    return orders.map((order) => {
      const payment = payments.find((p) => p.orderId === order.id);
      return {
        id: order.id,
        reference: order.reference,
        status: order.status,
        currency: order.currency,
        totalTodayMinor: order.totalTodayMinor,
        clientReference: order.clientReference,
        invoiceNumber: order.invoiceNumber,
        receiptNumber: order.receiptNumber,
        contact: order.contact,
        customer: {
          id: order.customer.id,
          email: order.customer.email,
          firstName: order.customer.firstName,
          lastName: order.customer.lastName,
          accountType: order.customer.accountType,
          companyName: order.customer.companyName,
          emailVerified: Boolean(order.customer.emailVerifiedAt),
        },
        payment: payment
          ? {
              reference: payment.reference,
              providerReference: payment.providerReference,
              status: payment.paymentStatus,
              paidAt: payment.paidAt,
              failureReason: payment.failureReason,
            }
          : null,
        placedAt: order.createdAt,
        paidAt: order.paidAt,
        lines: lines
          .filter((l) => l.orderId === order.id)
          .map((l) => ({ ...lineView(l), resolution: resolutionFor(l.id) })),
      };
    });
  }

  private async notify(order: Order, message: { subject: string; body: string; smsBody: string }) {
    const { customer } = order;
    const name =
      customer.companyName ||
      [customer.firstName, customer.lastName].filter(Boolean).join(' ') ||
      customer.email;

    try {
      await this.mailer.send({ to: customer.email, subject: message.subject, body: `Hello ${name},\n\n${message.body}` });
      const phone = order.contact?.phone ?? customer.phone;
      if (phone) await this.sms.send({ to: phone, body: message.smsBody });
    } catch (error) {
      this.logger.warn(
        `Failed to notify ${customer.email}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

function lineView(l: OrderLine): Omit<AdminOrderLineView, 'resolution'> {
  return {
    id: l.id,
    kind: l.kind,
    status: l.status,
    productSlug: l.product.slug,
    productTitle: l.product.title,
    insurer: l.product.partner ? { id: l.product.partner.id, name: l.product.partner.name } : null,
    description: l.description,
    months: l.months,
    payPlan: l.payPlan,
    premiumMinor: l.premiumMinor,
    instalmentCount: l.instalmentCount,
    instalmentMinor: l.instalmentMinor,
    totalMinor: l.totalMinor,
    todayMinor: l.todayMinor,
    startDate: l.startDate,
    quoteReference: l.quote?.reference ?? null,
    policyId: l.policyId,
    policyNumber: l.policy?.policyNumber ?? null,
    subscriptionReference: l.subscription?.reference ?? null,
    insurerReference: l.insurerReference,
    declineReason: l.declineReason,
    fulfilmentError: l.fulfilmentError,
    chasedAt: l.chasedAt,
    decidedAt: l.decidedAt,
  };
}
