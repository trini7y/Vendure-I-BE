export const PAYMENTS_QUEUE = 'payments';

export const FULFIL_PAYMENT_JOB = 'fulfil-payment';

export interface FulfilPaymentJob {
  webhookEventId?: string;
  retryTransactionId?: string;
}
