export const STAFF_ROLES = ['super_admin', 'approver', 'operations'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const ADMIN_ROLES = [...STAFF_ROLES, 'insurer'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export const FULFILMENT_TYPES = ['subscription', 'one_off_policy', 'external_link'] as const;
export type FulfilmentType = (typeof FULFILMENT_TYPES)[number];

export const PRODUCT_STATUSES = ['draft', 'published', 'archived'] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const CTA_TYPES = ['buy_insurance', 'subscribe', 'request_quote', 'external_link'] as const;
export type CtaType = (typeof CTA_TYPES)[number];

export const DURATION_UNITS = ['day', 'week', 'month', 'year'] as const;
export type DurationUnit = (typeof DURATION_UNITS)[number];

export const ACCOUNT_TYPES = ['individual', 'corporate'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const SUBSCRIPTION_STATUSES = ['pending', 'active', 'expired', 'cancelled'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const ACTIVATION_STATUSES = ['pending', 'activating', 'activated', 'failed'] as const;
export type ActivationStatus = (typeof ACTIVATION_STATUSES)[number];

export const TRANSACTION_PURPOSES = ['subscription', 'policy', 'order'] as const;
export type TransactionPurpose = (typeof TRANSACTION_PURPOSES)[number];

export const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'abandoned', 'refunded'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const WEBHOOK_EVENT_STATUSES = ['received', 'processed', 'failed', 'ignored'] as const;
export type WebhookEventStatus = (typeof WEBHOOK_EVENT_STATUSES)[number];

export const POLICY_STATUSES = ['pending', 'issued', 'active', 'expired', 'cancelled'] as const;
export type PolicyStatus = (typeof POLICY_STATUSES)[number];

export const CLAIM_STATUSES = [
  'received',
  'routed',
  'in_review',
  'approved',
  'rejected',
  'closed',
] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export const CLAIM_DECISION_OUTCOMES = ['approved', 'partly_approved', 'declined'] as const;
export type ClaimDecisionOutcome = (typeof CLAIM_DECISION_OUTCOMES)[number];

export const CLAIM_MESSAGE_KINDS = ['staff', 'note', 'customer', 'insurer'] as const;
export type ClaimMessageKind = (typeof CLAIM_MESSAGE_KINDS)[number];

export const CLAIM_HANDOFF_CHANNELS = ['email', 'api'] as const;
export type ClaimHandoffChannel = (typeof CLAIM_HANDOFF_CHANNELS)[number];

export const QUOTE_RESULTS = ['quote', 'review', 'declined'] as const;
export type QuoteResult = (typeof QUOTE_RESULTS)[number];

export const QUOTE_STATUSES = ['open', 'ordered', 'superseded'] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export const ORDER_STATUSES = ['pending_payment', 'paid', 'payment_failed', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_LINE_KINDS = ['policy', 'subscription'] as const;
export type OrderLineKind = (typeof ORDER_LINE_KINDS)[number];

export const ORDER_LINE_STATUSES = [
  'pending',
  'paid',
  'awaiting_insurer',
  'issued',
  'declined',
  'active',
  'fulfilment_failed',
  'refunded',
  'cancelled',
] as const;
export type OrderLineStatus = (typeof ORDER_LINE_STATUSES)[number];

export const ACTOR_TYPES = ['admin', 'customer', 'system'] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];

export const CURRENCIES = ['NGN', 'USD'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const APPROVAL_KINDS = [
  'order_line_refund',
  'order_line_replace',
  'product_update',
  'product_publish',
  'product_unpublish',
  'product_archive',
] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
