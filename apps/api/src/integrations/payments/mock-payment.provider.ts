import { Injectable, Logger } from '@nestjs/common';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { AppConfig } from '../../config/config.module';
import {
  PaymentProvider,
  type InitializePaymentInput,
  type InitializePaymentResult,
  type NormalizedPaymentEvent,
  type WebhookRequest,
} from './payment-provider.interface';

export const MOCK_SIGNATURE_HEADER = 'x-vpi-signature';

@Injectable()
export class MockPaymentProvider extends PaymentProvider {
  readonly name = 'mock';

  private readonly logger = new Logger(MockPaymentProvider.name);

  constructor(private readonly config: AppConfig) {
    super();
  }

  initializePayment(input: InitializePaymentInput): Promise<InitializePaymentResult> {
    const providerReference = `mock_${randomUUID()}`;

    this.logger.log(
      `[mock payment] initialise ${input.reference} for ${input.currency} ${input.amountMinor} (${input.customerEmail})`,
    );

    return Promise.resolve({
      providerReference,
      redirectUrl: `https://mock-payments.local/checkout/${providerReference}?reference=${encodeURIComponent(input.reference)}`,
    });
  }

  verifySignature(request: WebhookRequest): boolean {
    const header = request.headers[MOCK_SIGNATURE_HEADER];
    const provided = Array.isArray(header) ? header[0] : header;

    if (!provided) return false;

    const expected = this.sign(request.rawBody);
    const providedBuffer = Buffer.from(provided, 'utf8');
    const expectedBuffer = Buffer.from(expected, 'utf8');

    if (providedBuffer.length !== expectedBuffer.length) return false;

    return timingSafeEqual(providedBuffer, expectedBuffer);
  }

  parseEvent(payload: unknown): NormalizedPaymentEvent | null {
    if (!payload || typeof payload !== 'object') return null;

    const body = payload as Record<string, unknown>;
    const data = (body.data ?? {}) as Record<string, unknown>;

    const eventId = asString(body.id ?? body.event_id);
    const reference = asString(data.reference ?? body.reference);

    if (!eventId || !reference) return null;

    const eventType = asString(body.event ?? body.type) ?? 'unknown';

    return {
      eventId,
      eventType,
      reference,
      providerReference: asString(data.provider_reference ?? data.id),
      outcome: OUTCOMES[eventType] ?? 'other',
      amountMinor: typeof data.amount === 'number' ? data.amount : null,
      currency: asString(data.currency),
      failureReason: asString(data.failure_reason) ?? undefined,
    };
  }

  sign(rawBody: Buffer): string {
    return createHmac('sha256', this.config.get('PAYMENT_WEBHOOK_SECRET'))
      .update(rawBody)
      .digest('hex');
  }
}

const OUTCOMES: Record<string, NormalizedPaymentEvent['outcome']> = {
  'payment.succeeded': 'paid',
  'charge.success': 'paid',
  'payment.failed': 'failed',
  'charge.failed': 'failed',
};

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}
