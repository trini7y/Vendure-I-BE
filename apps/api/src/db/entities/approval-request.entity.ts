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
import {
  APPROVAL_KINDS,
  APPROVAL_STATUSES,
  type ApprovalKind,
  type ApprovalStatus,
} from '@vpi/shared';
import { bigintTransformer, oneOf, TIMESTAMPTZ } from './_shared';
import { AdminUser } from './admin-user.entity';

/**
 * A change one person asks for and another decides (four eyes). Nothing in `payload` takes effect until the
 * request is approved; the approver's approval applies it.
 */
@Entity({ name: 'approval_requests' })
@Unique('approval_requests_reference_unique', ['reference'])
@Check('approval_requests_kind_check', oneOf('kind', APPROVAL_KINDS))
@Check('approval_requests_status_check', oneOf('status', APPROVAL_STATUSES))
@Index('approval_requests_status_idx', ['status', 'createdAt'])
@Index('approval_requests_one_pending', ['entityType', 'entityId'], {
  unique: true,
  where: `"status" = 'pending'`,
})
export class ApprovalRequest {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  reference!: string;

  @Column({ type: 'text' })
  kind!: ApprovalKind;

  @Column({ type: 'text', default: 'pending' })
  status!: ApprovalStatus;

  @Column({ name: 'entity_type', type: 'text' })
  entityType!: 'order_line' | 'product';

  @Column({ name: 'entity_id', type: 'uuid' })
  entityId!: string;

  /** What staff call the thing being changed: an order reference, a product name. */
  @Column({ name: 'object_label', type: 'text' })
  objectLabel!: string;

  @Column({ type: 'text' })
  title!: string;

  @Column({ name: 'before_text', type: 'text', nullable: true })
  beforeText!: string | null;

  @Column({ name: 'after_text', type: 'text', nullable: true })
  afterText!: string | null;

  @Column({ type: 'text' })
  reason!: string;

  @Column({ name: 'partner_reference', type: 'text', nullable: true })
  partnerReference!: string | null;

  @Column({ name: 'amount_minor', type: 'bigint', nullable: true, transformer: bigintTransformer })
  amountMinor!: number | null;

  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  payload!: Record<string, unknown>;

  @Column({ name: 'requested_by_id', type: 'uuid' })
  requestedById!: string;

  @ManyToOne(() => AdminUser, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'requested_by_id' })
  requestedBy!: AdminUser;

  @Column({ name: 'decided_by_id', type: 'uuid', nullable: true })
  decidedById!: string | null;

  @ManyToOne(() => AdminUser, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'decided_by_id' })
  decidedBy!: AdminUser | null;

  @Column({ name: 'decided_at', type: TIMESTAMPTZ, nullable: true })
  decidedAt!: Date | null;

  @Column({ name: 'decision_note', type: 'text', nullable: true })
  decisionNote!: string | null;

  @Column({ name: 'applied_at', type: TIMESTAMPTZ, nullable: true })
  appliedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: TIMESTAMPTZ })
  updatedAt!: Date;
}
