import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { ACTOR_TYPES, type ActorType } from '@vpi/shared';
import { oneOf, TIMESTAMPTZ } from './_shared';
import { AdminUser } from './admin-user.entity';

@Entity({ name: 'activity_log' })
@Check('activity_log_actor_type_check', oneOf('actor_type', ACTOR_TYPES))
@Index('activity_log_created_at_idx', ['createdAt'])
@Index('activity_log_entity_idx', ['entityType', 'entityId'])
export class ActivityLog {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'actor_type', type: 'text' })
  actorType!: ActorType;

  @Column({ name: 'actor_admin_id', type: 'uuid', nullable: true })
  actorAdminId!: string | null;

  @ManyToOne(() => AdminUser, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'actor_admin_id' })
  actor!: AdminUser | null;

  @Column({ name: 'actor_label', type: 'text', nullable: true })
  actorLabel!: string | null;

  @Column({ type: 'text' })
  action!: string;

  @Column({ name: 'entity_type', type: 'text', nullable: true })
  entityType!: string | null;

  @Column({ name: 'entity_id', type: 'uuid', nullable: true })
  entityId!: string | null;

  @Column({ type: 'text', nullable: true })
  summary!: string | null;

  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  metadata!: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;
}
