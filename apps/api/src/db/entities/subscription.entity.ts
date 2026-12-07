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
  ACTIVATION_STATUSES,
  SUBSCRIPTION_STATUSES,
  type ActivationStatus,
  type SubscriptionStatus,
} from '@vpi/shared';
import { oneOf, TIMESTAMPTZ } from './_shared';
import { Customer } from './customer.entity';
import { Product } from './product.entity';
import { SubscriptionPlan } from './subscription-plan.entity';

@Entity({ name: 'subscriptions' })
@Unique('subscriptions_reference_unique', ['reference'])
@Check('subscriptions_status_check', oneOf('status', SUBSCRIPTION_STATUSES))
@Check('subscriptions_activation_status_check', oneOf('activation_status', ACTIVATION_STATUSES))
@Index('subscriptions_customer_idx', ['customerId'])
@Index('subscriptions_status_idx', ['status'])
@Index('subscriptions_activation_status_idx', ['activationStatus'])
@Index('subscriptions_ends_at_idx', ['endsAt'])
export class Subscription {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  reference!: string;

  @Column({ name: 'customer_id', type: 'uuid' })
  customerId!: string;

  @ManyToOne(() => Customer, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'customer_id' })
  customer!: Customer;

  @Column({ name: 'product_id', type: 'uuid' })
  productId!: string;

  @ManyToOne(() => Product, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_id' })
  product!: Product;

  @Column({ name: 'plan_id', type: 'uuid' })
  planId!: string;

  @ManyToOne(() => SubscriptionPlan, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'plan_id' })
  plan!: SubscriptionPlan;

  @Column({ type: 'text', default: 'pending' })
  status!: SubscriptionStatus;

  @Column({ name: 'activation_status', type: 'text', default: 'pending' })
  activationStatus!: ActivationStatus;

  @Column({ name: 'starts_at', type: TIMESTAMPTZ, nullable: true })
  startsAt!: Date | null;

  @Column({ name: 'ends_at', type: TIMESTAMPTZ, nullable: true })
  endsAt!: Date | null;

  @Column({ name: 'external_ref', type: 'text', nullable: true })
  externalRef!: string | null;

  @Column({ name: 'activated_at', type: TIMESTAMPTZ, nullable: true })
  activatedAt!: Date | null;

  @Column({ name: 'activation_error', type: 'text', nullable: true })
  activationError!: string | null;

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: TIMESTAMPTZ })
  updatedAt!: Date;
}
