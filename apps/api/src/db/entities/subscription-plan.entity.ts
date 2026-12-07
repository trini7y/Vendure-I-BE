import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { DURATION_UNITS, type Currency, type DurationUnit } from '@vpi/shared';
import { bigintTransformer, oneOf, TIMESTAMPTZ } from './_shared';
import { Product } from './product.entity';

@Entity({ name: 'subscription_plans' })
@Unique('subscription_plans_product_name_unique', ['productId', 'name'])
@Check('subscription_plans_duration_unit_check', oneOf('duration_unit', DURATION_UNITS))
@Check('subscription_plans_duration_positive_check', `"duration_value" > 0`)
@Check('subscription_plans_price_non_negative_check', `"price_minor" >= 0`)
@Index('subscription_plans_product_idx', ['productId'])
export class SubscriptionPlan {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'product_id', type: 'uuid' })
  productId!: string;

  @ManyToOne(() => Product, (product) => product.plans, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  product!: Product;

  @Column({ type: 'text' })
  name!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ name: 'price_minor', type: 'bigint', transformer: bigintTransformer })
  priceMinor!: number;

  @Column({ type: 'text', default: 'NGN' })
  currency!: Currency;

  @Column({ name: 'duration_value', type: 'integer' })
  durationValue!: number;

  @Column({ name: 'duration_unit', type: 'text' })
  durationUnit!: DurationUnit;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @Column({ name: 'sort_order', type: 'integer', default: 0 })
  sortOrder!: number;

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: TIMESTAMPTZ })
  updatedAt!: Date;
}
