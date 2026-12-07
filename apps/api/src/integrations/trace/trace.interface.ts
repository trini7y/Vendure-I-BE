export interface ActivateAccessInput {
  subscriptionId: string;
  subscriptionReference: string;
  customerEmail: string;
  customerName: string;
  accountType: string;
  productTitle: string;
  planName: string;
  startsAt: Date;
  endsAt: Date;
}

export interface ActivateAccessResult {
  externalRef: string;
}

export abstract class VerdureTrace {
  abstract activateAccess(input: ActivateAccessInput): Promise<ActivateAccessResult>;
}
