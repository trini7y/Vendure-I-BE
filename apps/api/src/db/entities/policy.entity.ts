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
import { POLICY_STATUSES, type PolicyStatus } from '@vpi/shared';
import { oneOf, TIMESTAMPTZ } from './_shared';
import { AdminUser } from './admin-user.entity';
import { Customer } from './customer.entity';
import { InsurancePartner } from './insurance-partner.entity';
import { Product } from './product.entity';
import { Transaction } from './transaction.entity';

@Entity({ name: 'policies' })
@Unique('policies_policy_number_unique', ['policyNumber'])
@Check('policies_status_check', oneOf('status', POLICY_STATUSES))
@Index('policies_customer_idx', ['customerId'])
@Index('policies_status_idx', ['status'])
@Index('policies_transaction_idx', ['transactionId'])
export class Policy {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'policy_number', type: 'text', nullable: true })
  policyNumber!: string | null;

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

  @Column({ name: 'transaction_id', type: 'uuid', nullable: true })
  transactionId!: string | null;

  @ManyToOne(() => Transaction, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'transaction_id' })
  transaction!: Transaction | null;

  @Column({ name: 'partner_id', type: 'uuid', nullable: true })
  partnerId!: string | null;

  @ManyToOne(() => InsurancePartner, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'partner_id' })
  partner!: InsurancePartner | null;

  @Column({ type: 'text', default: 'pending' })
  status!: PolicyStatus;

  @Column({ name: 'starts_at', type: TIMESTAMPTZ, nullable: true })
  startsAt!: Date | null;

  @Column({ name: 'ends_at', type: TIMESTAMPTZ, nullable: true })
  endsAt!: Date | null;

  @Column({ name: 'document_key', type: 'text', nullable: true })
  documentKey!: string | null;

  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  details!: Record<string, unknown>;

  @Column({ name: 'issued_at', type: TIMESTAMPTZ, nullable: true })
  issuedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: TIMESTAMPTZ })
  updatedAt!: Date;
}

export const POLICY_DOCUMENT_KINDS = ['schedule', 'certificate', 'endorsement', 'other'] as const;
export type PolicyDocumentKind = (typeof POLICY_DOCUMENT_KINDS)[number];

/** A file the insurer issued for a policy. Stored privately: only its holder and staff can download it. */
@Entity({ name: 'policy_documents' })
@Check('policy_documents_kind_check', oneOf('kind', POLICY_DOCUMENT_KINDS))
@Index('policy_documents_policy_idx', ['policyId', 'createdAt'])
export class PolicyDocument {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'policy_id', type: 'uuid' })
  policyId!: string;

  @ManyToOne(() => Policy, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'policy_id' })
  policy!: Policy;

  @Column({ type: 'text' })
  kind!: PolicyDocumentKind;

  /** What the holder sees, such as "Policy schedule". */
  @Column({ type: 'text' })
  name!: string;

  @Column({ name: 'storage_key', type: 'text' })
  storageKey!: string;

  @Column({ name: 'content_type', type: 'text' })
  contentType!: string;

  @Column({ name: 'size_bytes', type: 'integer' })
  sizeBytes!: number;

  @Column({ name: 'uploaded_by_id', type: 'uuid', nullable: true })
  uploadedById!: string | null;

  @ManyToOne(() => AdminUser, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'uploaded_by_id' })
  uploadedBy!: AdminUser | null;

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;
}
