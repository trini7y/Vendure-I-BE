export interface InitializePaymentInput {
  reference: string;
  amountMinor: number;
  currency: string;
  customerEmail: string;
  customerName?: string;
  description?: string;
  callbackUrl?: string;
  metadata?: Record<string, unknown>;
}

export interface InitializePaymentResult {
  redirectUrl: string;
  providerReference: string;
}

export interface NormalizedPaymentEvent {
  eventId: string;
  eventType: string;
  reference: string;
  providerReference: string | null;
  outcome: 'paid' | 'failed' | 'other';
  amountMinor: number | null;
  currency: string | null;
  failureReason?: string;
}

export interface WebhookRequest {
  rawBody: Buffer;
  headers: Record<string, string | string[] | undefined>;
}

export abstract class PaymentProvider {
  abstract readonly name: string;

  abstract initializePayment(input: InitializePaymentInput): Promise<InitializePaymentResult>;

  abstract verifySignature(request: WebhookRequest): boolean;

  abstract parseEvent(payload: unknown): NormalizedPaymentEvent | null;
}
