import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { TIMESTAMPTZ } from './_shared';
import { Customer } from './customer.entity';

export interface PendingCustomerProfile {
  firstName?: string;
  lastName?: string;
  phone?: string;
  accountType?: string;
  companyName?: string;
}

@Entity({ name: 'customer_email_verifications' })
@Index('customer_email_verifications_customer_idx', ['customerId'])
@Index('customer_email_verifications_expires_at_idx', ['expiresAt'])
export class CustomerEmailVerification {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'customer_id', type: 'uuid' })
  customerId!: string;

  @ManyToOne(() => Customer, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'customer_id' })
  customer!: Customer;

  @Column({ name: 'code_hash', type: 'text' })
  codeHash!: string;

  @Column({ name: 'pending_password_hash', type: 'text', nullable: true })
  pendingPasswordHash!: string | null;

  @Column({ name: 'pending_profile', type: 'jsonb', default: () => `'{}'::jsonb` })
  pendingProfile!: PendingCustomerProfile;

  @Column({ type: 'integer', default: 0 })
  attempts!: number;

  @Column({ name: 'expires_at', type: TIMESTAMPTZ })
  expiresAt!: Date;

  @Column({ name: 'consumed_at', type: TIMESTAMPTZ, nullable: true })
  consumedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;
}
