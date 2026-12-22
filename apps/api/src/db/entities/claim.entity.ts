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
  CLAIM_DECISION_OUTCOMES,
  CLAIM_HANDOFF_CHANNELS,
  CLAIM_MESSAGE_KINDS,
  CLAIM_STATUSES,
  type ClaimDecisionOutcome,
  type ClaimHandoffChannel,
  type ClaimMessageKind,
  type ClaimStatus,
} from '@vpi/shared';
import { oneOf, oneOfOrNull, TIMESTAMPTZ } from './_shared';
import { AdminUser } from './admin-user.entity';
import { Customer } from './customer.entity';
import { InsurancePartner } from './insurance-partner.entity';
import { Policy } from './policy.entity';

@Entity({ name: 'claims' })
@Unique('claims_reference_unique', ['reference'])
@Check('claims_status_check', oneOf('status', CLAIM_STATUSES))
@Check('claims_decision_outcome_check', oneOfOrNull('decision_outcome', CLAIM_DECISION_OUTCOMES))
@Index('claims_status_idx', ['status'])
@Index('claims_policy_number_idx', ['policyNumber'])
@Index('claims_partner_idx', ['partnerId'])
@Index('claims_created_at_idx', ['createdAt'])
export class Claim {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  reference!: string;

  @Column({ name: 'policy_number', type: 'text' })
  policyNumber!: string;

  @Column({ name: 'policy_id', type: 'uuid', nullable: true })
  policyId!: string | null;

  @ManyToOne(() => Policy, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'policy_id' })
  policy!: Policy | null;

  @Column({ name: 'customer_id', type: 'uuid', nullable: true })
  customerId!: string | null;

  @ManyToOne(() => Customer, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'customer_id' })
  customer!: Customer | null;

  @Column({ name: 'claimant_name', type: 'text', nullable: true })
  claimantName!: string | null;

  @Column({ name: 'claimant_email', type: 'text', nullable: true })
  claimantEmail!: string | null;

  @Column({ name: 'claimant_phone', type: 'text', nullable: true })
  claimantPhone!: string | null;

  @Column({ type: 'text' })
  description!: string;

  @Column({ type: 'text', default: 'received' })
  status!: ClaimStatus;

  @Column({ name: 'partner_id', type: 'uuid', nullable: true })
  partnerId!: string | null;

  @ManyToOne(() => InsurancePartner, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'partner_id' })
  partner!: InsurancePartner | null;

  @Column({ name: 'flagged_at', type: TIMESTAMPTZ, nullable: true })
  flaggedAt!: Date | null;

  @Column({ name: 'assigned_admin_id', type: 'uuid', nullable: true })
  assignedAdminId!: string | null;

  @ManyToOne(() => AdminUser, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'assigned_admin_id' })
  assignedAdmin!: AdminUser | null;

  @Column({ name: 'closed_at', type: TIMESTAMPTZ, nullable: true })
  closedAt!: Date | null;

  @Column({ name: 'insurer_reference', type: 'text', nullable: true })
  insurerReference!: string | null;

  @Column({ name: 'acknowledged_at', type: TIMESTAMPTZ, nullable: true })
  acknowledgedAt!: Date | null;

  @Column({ name: 'decision_outcome', type: 'text', nullable: true })
  decisionOutcome!: ClaimDecisionOutcome | null;

  @Column({ name: 'decision_note', type: 'text', nullable: true })
  decisionNote!: string | null;

  @Column({ name: 'decided_at', type: TIMESTAMPTZ, nullable: true })
  decidedAt!: Date | null;

  @Column({ name: 'escalated_at', type: TIMESTAMPTZ, nullable: true })
  escalatedAt!: Date | null;

  @OneToMany(() => ClaimEvent, (event) => event.claim)
  events!: ClaimEvent[];

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: TIMESTAMPTZ })
  updatedAt!: Date;
}

@Entity({ name: 'claim_events' })
@Check('claim_events_from_status_check', oneOfOrNull('from_status', CLAIM_STATUSES))
@Check('claim_events_to_status_check', oneOf('to_status', CLAIM_STATUSES))
@Index('claim_events_claim_idx', ['claimId'])
export class ClaimEvent {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'claim_id', type: 'uuid' })
  claimId!: string;

  @ManyToOne(() => Claim, (claim) => claim.events, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'claim_id' })
  claim!: Claim;

  @Column({ name: 'from_status', type: 'text', nullable: true })
  fromStatus!: ClaimStatus | null;

  @Column({ name: 'to_status', type: 'text' })
  toStatus!: ClaimStatus;

  @Column({ type: 'text', nullable: true })
  note!: string | null;

  @Column({ name: 'actor_admin_id', type: 'uuid', nullable: true })
  actorAdminId!: string | null;

  @ManyToOne(() => AdminUser, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'actor_admin_id' })
  actor!: AdminUser | null;

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;
}

@Entity({ name: 'claim_messages' })
@Check('claim_messages_kind_check', oneOf('kind', CLAIM_MESSAGE_KINDS))
@Index('claim_messages_claim_idx', ['claimId', 'createdAt'])
export class ClaimMessage {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'claim_id', type: 'uuid' })
  claimId!: string;

  @ManyToOne(() => Claim, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'claim_id' })
  claim!: Claim;

  @Column({ type: 'text' })
  kind!: ClaimMessageKind;

  @Column({ type: 'text' })
  body!: string;

  @Column({ name: 'author_admin_id', type: 'uuid', nullable: true })
  authorAdminId!: string | null;

  @ManyToOne(() => AdminUser, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'author_admin_id' })
  author!: AdminUser | null;

  @Column({ name: 'author_name', type: 'text', nullable: true })
  authorName!: string | null;

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;
}

@Entity({ name: 'claim_handoff_attempts' })
@Check('claim_handoff_attempts_channel_check', oneOf('channel', CLAIM_HANDOFF_CHANNELS))
@Index('claim_handoff_attempts_claim_idx', ['claimId', 'createdAt'])
export class ClaimHandoffAttempt {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'claim_id', type: 'uuid' })
  claimId!: string;

  @ManyToOne(() => Claim, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'claim_id' })
  claim!: Claim;

  @Column({ type: 'text' })
  channel!: ClaimHandoffChannel;

  @Column({ type: 'text' })
  result!: string;

  @Column({ name: 'actor_admin_id', type: 'uuid', nullable: true })
  actorAdminId!: string | null;

  @ManyToOne(() => AdminUser, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'actor_admin_id' })
  actor!: AdminUser | null;

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;
}

@Entity({ name: 'claim_evidence_requests' })
@Index('claim_evidence_requests_claim_idx', ['claimId', 'createdAt'])
export class ClaimEvidenceRequest {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'claim_id', type: 'uuid' })
  claimId!: string;

  @ManyToOne(() => Claim, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'claim_id' })
  claim!: Claim;

  @Column({ type: 'jsonb' })
  items!: string[];

  @Column({ name: 'due_date', type: 'date' })
  dueDate!: string;

  @Column({ name: 'requested_by_admin_id', type: 'uuid', nullable: true })
  requestedByAdminId!: string | null;

  @ManyToOne(() => AdminUser, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'requested_by_admin_id' })
  requestedBy!: AdminUser | null;

  @Column({ name: 'fulfilled_at', type: TIMESTAMPTZ, nullable: true })
  fulfilledAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;
}
