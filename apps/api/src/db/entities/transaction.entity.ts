import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  Unique,
} from 'typeorm';
import {
  PAYMENT_STATUSES,
  TRANSACTION_PURPOSES,
  type Currency,
  type PaymentStatus,
  type TransactionPurpose,
} from '@vpi/shared';
import { bigintTransformer, oneOf, TIMESTAMPTZ } from './_shared';
import { Customer } from './customer.entity';
import { Product } from './product.entity';
import { Subscription } from './subscription.entity';
import { SubscriptionPlan } from './subscription-plan.entity';

import { Order } from './order.entity';

@Entity({ name: 'transactions' })
@Unique('transactions_reference_unique', ['reference'])
@Check('transactions_purpose_check', oneOf('purpose', TRANSACTION_PURPOSES))
@Check('transactions_payment_status_check', oneOf('payment_status', PAYMENT_STATUSES))
@Check('transactions_amount_non_negative_check', `"amount_minor" >= 0`)
@Index('transactions_provider_reference_unique', ['provider', 'providerReference'], {
  unique: true,
  where: `"provider_reference" is not null`,
})
@Index('transactions_payment_status_idx', ['paymentStatus'])
@Index('transactions_customer_idx', ['customerId'])
@Index('transactions_created_at_idx', ['createdAt'])
export class Transaction {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  reference!: string;

  @Column({ name: 'customer_id', type: 'uuid' })
  customerId!: string;

  @ManyToOne(() => Customer, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'customer_id' })
  customer!: Customer;

  @Column({ type: 'text' })
  purpose!: TransactionPurpose;

  @Column({ name: 'subscription_id', type: 'uuid', nullable: true })
  subscriptionId!: string | null;

  @ManyToOne(() => Subscription, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'subscription_id' })
  subscription!: Subscription | null;

  @Column({ name: 'order_id', type: 'uuid', nullable: true })
  orderId!: string | null;

  @ManyToOne(() => Order, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'order_id' })
  order!: Order | null;

  @Column({ name: 'product_id', type: 'uuid', nullable: true })
  productId!: string | null;

  @ManyToOne(() => Product, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'product_id' })
  product!: Product | null;

  @Column({ name: 'plan_id', type: 'uuid', nullable: true })
  planId!: string | null;

  @ManyToOne(() => SubscriptionPlan, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'plan_id' })
  plan!: SubscriptionPlan | null;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor!: number;

  @Column({ type: 'text', default: 'NGN' })
  currency!: Currency;

  @Column({ name: 'payment_status', type: 'text', default: 'pending' })
  paymentStatus!: PaymentStatus;

  @Column({ type: 'text' })
  provider!: string;

  @Column({ name: 'provider_reference', type: 'text', nullable: true })
  providerReference!: string | null;

  @Column({ name: 'provider_payload', type: 'jsonb', nullable: true })
  providerPayload!: Record<string, unknown> | null;

  @Column({ name: 'paid_at', type: TIMESTAMPTZ, nullable: true })
  paidAt!: Date | null;

  @Column({ name: 'failure_reason', type: 'text', nullable: true })
  failureReason!: string | null;

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: TIMESTAMPTZ })
  updatedAt!: Date;
}
