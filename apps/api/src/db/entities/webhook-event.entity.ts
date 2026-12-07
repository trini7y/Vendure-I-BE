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
} from 'typeorm';
import { WEBHOOK_EVENT_STATUSES, type WebhookEventStatus } from '@vpi/shared';
import { oneOf, TIMESTAMPTZ } from './_shared';
import { Transaction } from './transaction.entity';

@Entity({ name: 'webhook_events' })
@Unique('webhook_events_provider_event_id_unique', ['provider', 'eventId'])
@Check('webhook_events_status_check', oneOf('status', WEBHOOK_EVENT_STATUSES))
@Index('webhook_events_status_idx', ['status'])
@Index('webhook_events_received_at_idx', ['receivedAt'])
export class WebhookEvent {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  provider!: string;

  @Column({ name: 'event_id', type: 'text' })
  eventId!: string;

  @Column({ name: 'event_type', type: 'text', nullable: true })
  eventType!: string | null;

  @Column({ name: 'signature_valid', type: 'boolean' })
  signatureValid!: boolean;

  @Column({ type: 'text', default: 'received' })
  status!: WebhookEventStatus;

  @Column({ type: 'jsonb' })
  payload!: Record<string, unknown>;

  @Column({ name: 'transaction_id', type: 'uuid', nullable: true })
  transactionId!: string | null;

  @ManyToOne(() => Transaction, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'transaction_id' })
  transaction!: Transaction | null;

  @Column({ type: 'integer', default: 0 })
  attempts!: number;

  @Column({ type: 'text', nullable: true })
  error!: string | null;

  @CreateDateColumn({ name: 'received_at', type: TIMESTAMPTZ })
  receivedAt!: Date;

  @Column({ name: 'processed_at', type: TIMESTAMPTZ, nullable: true })
  processedAt!: Date | null;
}
