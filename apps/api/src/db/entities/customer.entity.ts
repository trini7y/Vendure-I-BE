import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  Unique,
} from 'typeorm';
import { ACCOUNT_TYPES, type AccountType } from '@vpi/shared';
import { oneOf, TIMESTAMPTZ } from './_shared';

@Entity({ name: 'customers' })
@Unique('customers_email_unique', ['email'])
@Check('customers_account_type_check', oneOf('account_type', ACCOUNT_TYPES))
@Index('customers_phone_idx', ['phone'])
export class Customer {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  email!: string;

  @Column({ type: 'text', nullable: true })
  phone!: string | null;

  @Column({ name: 'first_name', type: 'text', nullable: true })
  firstName!: string | null;

  @Column({ name: 'last_name', type: 'text', nullable: true })
  lastName!: string | null;

  @Column({ name: 'account_type', type: 'text', default: 'individual' })
  accountType!: AccountType;

  @Column({ name: 'company_name', type: 'text', nullable: true })
  companyName!: string | null;

  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  kyc!: Record<string, unknown>;

  @Column({ name: 'password_hash', type: 'text', nullable: true })
  passwordHash!: string | null;

  @Column({ name: 'email_verified_at', type: TIMESTAMPTZ, nullable: true })
  emailVerifiedAt!: Date | null;

  @Column({ name: 'phone_verified_at', type: TIMESTAMPTZ, nullable: true })
  phoneVerifiedAt!: Date | null;

  @Column({ name: 'session_version', type: 'integer', default: 0 })
  sessionVersion!: number;

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: TIMESTAMPTZ })
  updatedAt!: Date;
}
