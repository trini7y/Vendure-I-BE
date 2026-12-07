import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { Repository } from 'typeorm';
import { jsonColumn, Transaction, WebhookEvent } from '../../db/entities';
import { PaymentProvider } from '../../integrations/payments/payment-provider.interface';
import { FULFIL_PAYMENT_JOB, PAYMENTS_QUEUE, type FulfilPaymentJob } from '../../jobs/queues';

export type WebhookOutcome =
  | 'accepted'
  | 'duplicate'
  | 'invalid_signature'
  | 'unparseable'
  | 'unknown_transaction'
  | 'ignored';

@Injectable()
export class WebhookService {
  private readonly logger = new Logger(WebhookService.name);

  constructor(
    @InjectRepository(WebhookEvent) private readonly events: Repository<WebhookEvent>,
    @InjectRepository(Transaction) private readonly transactions: Repository<Transaction>,
    private readonly provider: PaymentProvider,
    @InjectQueue(PAYMENTS_QUEUE) private readonly queue: Queue<FulfilPaymentJob>,
  ) {}

  async handle(rawBody: Buffer, headers: Record<string, string | string[] | undefined>) {
    if (!this.provider.verifySignature({ rawBody, headers })) {
      this.logger.warn('Rejected a webhook delivery with an invalid signature');
      await this.recordRejected(rawBody);
      return { outcome: 'invalid_signature' as const };
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return { outcome: 'unparseable' as const };
    }

    const event = this.provider.parseEvent(payload);

    if (!event) {
      return { outcome: 'unparseable' as const };
    }

    const transaction = await this.transactions.findOne({
      where: { reference: event.reference },
      select: { id: true, paymentStatus: true },
    });

    const insert = await this.events
      .createQueryBuilder()
      .insert()
      .values({
        provider: this.provider.name,
        eventId: event.eventId,
        eventType: event.eventType,
        signatureValid: true,
        status: 'received',
        payload: jsonColumn(payload as Record<string, unknown>),
        transactionId: transaction?.id ?? null,
      })
      .orIgnore()
      .returning(['id'])
      .execute();

    const recordedId = (insert.raw as { id: string }[])[0]?.id;

    if (!recordedId) {
      this.logger.log(`Duplicate webhook delivery ignored: ${event.eventId}`);
      return { outcome: 'duplicate' as const, eventId: event.eventId };
    }

    if (!transaction) {
      await this.markEvent(recordedId, 'failed', 'No transaction matches that reference');
      this.logger.warn(`Webhook for unknown transaction reference "${event.reference}"`);
      return { outcome: 'unknown_transaction' as const, eventId: event.eventId };
    }

    if (event.outcome === 'other') {
      await this.markEvent(recordedId, 'ignored');
      return { outcome: 'ignored' as const, eventId: event.eventId };
    }

    try {
      await this.queue.add(
        FULFIL_PAYMENT_JOB,
        { webhookEventId: recordedId },
        {
          jobId: `${this.provider.name}__${event.eventId}`.replace(/:/g, '_'),
          attempts: 5,
          backoff: { type: 'exponential', delay: 2_000 },
          removeOnComplete: { age: 86_400, count: 1_000 },
          removeOnFail: false,
        },
      );
    } catch (error) {
      await this.events.delete({ id: recordedId });
      this.logger.error(
        `Failed to queue fulfilment for ${event.eventId}; the delivery record was rolled back ` +
          'so the provider retry can be processed',
      );
      throw error;
    }

    return { outcome: 'accepted' as const, eventId: event.eventId };
  }

  private async recordRejected(rawBody: Buffer): Promise<void> {
    let payload: Record<string, unknown>;

    try {
      payload = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
    } catch {
      payload = { unparseable: rawBody.toString('utf8').slice(0, 2_000) };
    }

    await this.events
      .createQueryBuilder()
      .insert()
      .values({
        provider: this.provider.name,
        eventId: `unverified:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`,
        eventType: 'signature.invalid',
        signatureValid: false,
        status: 'failed',
        payload: jsonColumn(payload),
        error: 'Signature verification failed',
      })
      .orIgnore()
      .execute();
  }

  private async markEvent(id: string, status: 'failed' | 'ignored', error?: string): Promise<void> {
    await this.events.update({ id }, { status, error: error ?? null, processedAt: new Date() });
  }
}
