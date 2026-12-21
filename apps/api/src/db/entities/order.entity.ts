import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import {
  ORDER_LINE_KINDS,
  ORDER_LINE_STATUSES,
  ORDER_STATUSES,
  QUOTE_RESULTS,
  QUOTE_STATUSES,
  type Currency,
  type OrderLineKind,
  type OrderLineStatus,
  type OrderStatus,
  type QuoteResult,
  type QuoteStatus,
} from '@vpi/shared';
import { bigintTransformer, oneOf, oneOfOrNull, TIMESTAMPTZ } from './_shared';
import { AdminUser } from './admin-user.entity';
import { Customer } from './customer.entity';
import { Policy } from './policy.entity';
import { Product } from './product.entity';
import { Subscription } from './subscription.entity';
import { SubscriptionPlan } from './subscription-plan.entity';

export interface QuoteLength {
  months: 12 | 6 | 3;
  amountMinor: number;
}

@Entity({ name: 'quotes' })
@Unique('quotes_reference_unique', ['reference'])
@Check('quotes_result_check', oneOf('result', QUOTE_RESULTS))
@Check('quotes_status_check', oneOf('status', QUOTE_STATUSES))
@Index('quotes_customer_idx', ['customerId', 'createdAt'])
@Index('quotes_result_status_idx', ['result', 'status', 'createdAt'])
export class Quote {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  reference!: string;

  @Column({ name: 'product_id', type: 'uuid' })
  productId!: string;

  @ManyToOne(() => Product, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_id' })
  product!: Product;

  @Column({ name: 'customer_id', type: 'uuid', nullable: true })
  customerId!: string | null;

  @ManyToOne(() => Customer, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'customer_id' })
  customer!: Customer | null;

  @Column({ type: 'jsonb' })
  eligibility!: Record<string, string>;

  @Column({ type: 'jsonb' })
  answers!: Record<string, string>;

  @Column({ type: 'text' })
  result!: QuoteResult;

  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @Column({ type: 'text' })
  summary!: string;

  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  lengths!: QuoteLength[];

  @Column({ name: 'pay_plans', type: 'jsonb', default: () => `'[]'::jsonb` })
  payPlans!: string[];

  @Column({ name: 'excess_minor', type: 'bigint', nullable: true, transformer: bigintTransformer })
  excessMinor!: number | null;

  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  details!: { label: string; value: string }[];

  @Column({ name: 'start_date', type: 'date', nullable: true })
  startDate!: string | null;

  @Column({ name: 'terms_version', type: 'integer' })
  termsVersion!: number;

  @Column({ name: 'held_until', type: TIMESTAMPTZ })
  heldUntil!: Date;

  @Column({ type: 'text', default: 'open' })
  status!: QuoteStatus;

  /** Who to tell when the insurer prices a quote it reviewed. */
  @Column({ name: 'contact_email', type: 'text', nullable: true })
  contactEmail!: string | null;

  /** Set when staff record the price an insurer sent back for a quote it reviewed. */
  @Column({ name: 'insurer_reference', type: 'text', nullable: true })
  insurerReference!: string | null;

  @Column({ name: 'priced_at', type: TIMESTAMPTZ, nullable: true })
  pricedAt!: Date | null;

  @Column({ name: 'priced_by_id', type: 'uuid', nullable: true })
  pricedById!: string | null;

  @ManyToOne(() => AdminUser, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'priced_by_id' })
  pricedBy!: AdminUser | null;

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: TIMESTAMPTZ })
  updatedAt!: Date;
}

const lagosYear = `to_char(now() at time zone 'Africa/Lagos', 'YYYY')`;
export const INVOICE_NUMBER_SQL = `'INV-' || ${lagosYear} || '-' || lpad(nextval('order_invoice_number_seq')::text, 6, '0')`;
export const RECEIPT_NUMBER_SQL = `'RCT-' || ${lagosYear} || '-' || lpad(nextval('order_receipt_number_seq')::text, 6, '0')`;

@Entity({ name: 'orders' })
@Unique('orders_invoice_number_unique', ['invoiceNumber'])
@Unique('orders_receipt_number_unique', ['receiptNumber'])
@Unique('orders_reference_unique', ['reference'])
@Check('orders_status_check', oneOf('status', ORDER_STATUSES))
@Check('orders_total_non_negative_check', `"total_today_minor" >= 0`)
@Index('orders_customer_idx', ['customerId', 'createdAt'])
export class Order {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  reference!: string;

  @Column({ name: 'customer_id', type: 'uuid' })
  customerId!: string;

  @ManyToOne(() => Customer, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'customer_id' })
  customer!: Customer;

  @Column({ type: 'text', default: 'pending_payment' })
  status!: OrderStatus;

  @Column({ type: 'text', default: 'NGN' })
  currency!: Currency;

  @Column({ name: 'total_today_minor', type: 'bigint', transformer: bigintTransformer })
  totalTodayMinor!: number;

  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  contact!: { name?: string; organisation?: string | null; email?: string; phone?: string | null };

  @Column({ name: 'client_reference', type: 'text', nullable: true })
  clientReference!: string | null;

  @Column({ name: 'paid_at', type: TIMESTAMPTZ, nullable: true })
  paidAt!: Date | null;

  /** Numbered by the database when the order is placed: INV-2026-000184, in sequence and never reused. */
  @Column({ name: 'invoice_number', type: 'text', insert: false, update: false, default: () => INVOICE_NUMBER_SQL })
  invoiceNumber!: string;

  /** Numbered once, when the payment is confirmed: RCT-2026-000123. */
  @Column({ name: 'receipt_number', type: 'text', nullable: true })
  receiptNumber!: string | null;

  @Column({ name: 'receipt_issued_at', type: TIMESTAMPTZ, nullable: true })
  receiptIssuedAt!: Date | null;

  /** When the receipt was last emailed. Set before sending, so two workers never both send it. */
  @Column({ name: 'receipt_sent_at', type: TIMESTAMPTZ, nullable: true })
  receiptSentAt!: Date | null;

  @OneToMany(() => OrderLine, (line) => line.order)
  lines!: OrderLine[];

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: TIMESTAMPTZ })
  updatedAt!: Date;
}

@Entity({ name: 'order_lines' })
@Check('order_lines_kind_check', oneOf('kind', ORDER_LINE_KINDS))
@Check('order_lines_status_check', oneOf('status', ORDER_LINE_STATUSES))
@Check('order_lines_pay_plan_check', oneOfOrNull('pay_plan', ['once', 'half', 'monthly']))
@Index('order_lines_order_idx', ['orderId'])
@Index('order_lines_quote_unique', ['quoteId'], { unique: true, where: '"quote_id" IS NOT NULL' })
export class OrderLine {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string;

  @ManyToOne(() => Order, (order) => order.lines, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order!: Order;

  @Column({ type: 'text' })
  kind!: OrderLineKind;

  @Column({ name: 'product_id', type: 'uuid' })
  productId!: string;

  @ManyToOne(() => Product, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_id' })
  product!: Product;

  @Column({ name: 'quote_id', type: 'uuid', nullable: true })
  quoteId!: string | null;

  @ManyToOne(() => Quote, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'quote_id' })
  quote!: Quote | null;

  @Column({ name: 'plan_id', type: 'uuid', nullable: true })
  planId!: string | null;

  @ManyToOne(() => SubscriptionPlan, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'plan_id' })
  plan!: SubscriptionPlan | null;

  @Column({ type: 'text' })
  description!: string;

  @Column({ type: 'integer', nullable: true })
  months!: number | null;

  @Column({ name: 'pay_plan', type: 'text', nullable: true })
  payPlan!: 'once' | 'half' | 'monthly' | null;

  @Column({ name: 'premium_minor', type: 'bigint', transformer: bigintTransformer })
  premiumMinor!: number;

  @Column({ name: 'instalment_count', type: 'integer', default: 1 })
  instalmentCount!: number;

  @Column({ name: 'instalment_minor', type: 'bigint', transformer: bigintTransformer })
  instalmentMinor!: number;

  @Column({ name: 'total_minor', type: 'bigint', transformer: bigintTransformer })
  totalMinor!: number;

  @Column({ name: 'today_minor', type: 'bigint', transformer: bigintTransformer })
  todayMinor!: number;

  @Column({ name: 'start_date', type: 'date', nullable: true })
  startDate!: string | null;

  @Column({ type: 'text', default: 'pending' })
  status!: OrderLineStatus;

  @Column({ name: 'policy_id', type: 'uuid', nullable: true })
  policyId!: string | null;

  @ManyToOne(() => Policy, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'policy_id' })
  policy!: Policy | null;

  @Column({ name: 'subscription_id', type: 'uuid', nullable: true })
  subscriptionId!: string | null;

  @ManyToOne(() => Subscription, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'subscription_id' })
  subscription!: Subscription | null;

  @Column({ name: 'fulfilment_error', type: 'text', nullable: true })
  fulfilmentError!: string | null;

  @Column({ name: 'insurer_reference', type: 'text', nullable: true })
  insurerReference!: string | null;

  @Column({ name: 'decline_reason', type: 'text', nullable: true })
  declineReason!: string | null;

  @Column({ name: 'chased_at', type: TIMESTAMPTZ, nullable: true })
  chasedAt!: Date | null;

  @Column({ name: 'decided_at', type: TIMESTAMPTZ, nullable: true })
  decidedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: TIMESTAMPTZ })
  updatedAt!: Date;
}
