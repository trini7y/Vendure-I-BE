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
  UpdateDateColumn,
  Unique,
} from 'typeorm';
import {
  CTA_TYPES,
  DURATION_UNITS,
  FULFILMENT_TYPES,
  PRODUCT_STATUSES,
  type CtaType,
  type Currency,
  type DurationUnit,
  type FulfilmentType,
  type ProductStatus,
} from '@vpi/shared';
import { bigintTransformer, oneOf, oneOfOrNull, TIMESTAMPTZ } from './_shared';
import { AdminUser } from './admin-user.entity';
import { InsurancePartner } from './insurance-partner.entity';
import { Category, Sector } from './taxonomy.entity';
import { SubscriptionPlan } from './subscription-plan.entity';

export interface ProductPageContent {
  overview: string[];
  covered: string[];
  notCovered: string[];
  needs: string[];
  steps: string[];
  faqs: { q: string; a: string }[];
}

export interface ProductDisclosure {
  id: string;
  title: string;
  signedOff: boolean;
  ref?: string | null;
}

@Entity({ name: 'products' })
@Unique('products_slug_unique', ['slug'])
@Check('products_fulfilment_type_check', oneOf('fulfilment_type', FULFILMENT_TYPES))
@Check('products_status_check', oneOf('status', PRODUCT_STATUSES))
@Check('products_cta_type_check', oneOf('cta_type', CTA_TYPES))
@Check('products_coverage_unit_check', oneOfOrNull('coverage_period_unit', DURATION_UNITS))
@Check('products_price_non_negative_check', `"price_minor" is null or "price_minor" >= 0`)
@Check(
  'products_one_off_needs_price_check',
  `"fulfilment_type" <> 'one_off_policy' or "cta_type" = 'request_quote' or "price_minor" is not null`,
)
@Check(
  'products_external_link_needs_destination_check',
  `"fulfilment_type" <> 'external_link' or "cta_destination" is not null`,
)
@Index('products_status_published_at_idx', ['status', 'publishedAt'])
@Index('products_category_idx', ['categoryId'])
@Index('products_sector_idx', ['sectorId'])
@Index('products_partner_idx', ['partnerId'])
export class Product {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  slug!: string;

  @Column({ type: 'text' })
  title!: string;

  @Column({ name: 'category_id', type: 'uuid', nullable: true })
  categoryId!: string | null;

  @ManyToOne(() => Category, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'category_id' })
  category!: Category | null;

  @Column({ name: 'sector_id', type: 'uuid', nullable: true })
  sectorId!: string | null;

  @ManyToOne(() => Sector, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'sector_id' })
  sector!: Sector | null;

  @Column({ name: 'partner_id', type: 'uuid', nullable: true })
  partnerId!: string | null;

  @ManyToOne(() => InsurancePartner, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'partner_id' })
  partner!: InsurancePartner | null;

  @Column({ name: 'short_description', type: 'text', nullable: true })
  shortDescription!: string | null;

  @Column({ name: 'full_description', type: 'text', nullable: true })
  fullDescription!: string | null;

  @Column({ type: 'jsonb', nullable: true })
  content!: ProductPageContent | null;

  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  disclosures!: ProductDisclosure[];

  @Column({ name: 'price_rule', type: 'text', nullable: true })
  priceRule!: string | null;

  @Column({ name: 'price_term', type: 'text', nullable: true })
  priceTerm!: string | null;

  @Column({ name: 'approval_reference', type: 'text', nullable: true })
  approvalReference!: string | null;

  @Column({ name: 'image_key', type: 'text', nullable: true })
  imageKey!: string | null;

  @Column({ name: 'fulfilment_type', type: 'text' })
  fulfilmentType!: FulfilmentType;

  @Column({
    name: 'price_minor',
    type: 'bigint',
    nullable: true,
    transformer: bigintTransformer,
  })
  priceMinor!: number | null;

  @Column({ type: 'text', default: 'NGN' })
  currency!: Currency;

  @Column({ name: 'coverage_period_value', type: 'integer', nullable: true })
  coveragePeriodValue!: number | null;

  @Column({ name: 'coverage_period_unit', type: 'text', nullable: true })
  coveragePeriodUnit!: DurationUnit | null;

  @Column({ name: 'cta_type', type: 'text', default: 'buy_insurance' })
  ctaType!: CtaType;

  @Column({ name: 'cta_destination', type: 'text', nullable: true })
  ctaDestination!: string | null;

  @Column({ type: 'text', default: 'draft' })
  status!: ProductStatus;

  @Column({ name: 'published_at', type: TIMESTAMPTZ, nullable: true })
  publishedAt!: Date | null;

  @Column({ name: 'sort_order', type: 'integer', default: 0 })
  sortOrder!: number;

  @Column({ name: 'created_by_admin_id', type: 'uuid', nullable: true })
  createdByAdminId!: string | null;

  @ManyToOne(() => AdminUser, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'created_by_admin_id' })
  createdBy!: AdminUser | null;

  @OneToMany(() => SubscriptionPlan, (plan) => plan.product)
  plans!: SubscriptionPlan[];

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: TIMESTAMPTZ })
  updatedAt!: Date;
}
