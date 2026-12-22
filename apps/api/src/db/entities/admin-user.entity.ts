import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  Unique,
} from 'typeorm';
import { ADMIN_ROLES, type AdminRole } from '@vpi/shared';
import { oneOf, TIMESTAMPTZ } from './_shared';
import { AdminRefreshToken } from './admin-refresh-token.entity';
import { InsurancePartner } from './insurance-partner.entity';

@Entity({ name: 'admin_users' })
@Unique('admin_users_email_unique', ['email'])
@Check('admin_users_role_check', oneOf('role', ADMIN_ROLES))
@Check('admin_users_insurer_partner_check', `"role" <> 'insurer' or "partner_id" is not null`)
export class AdminUser {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  email!: string;

  @Column({ name: 'password_hash', type: 'text' })
  passwordHash!: string;

  @Column({ type: 'text' })
  name!: string;

  @Column({ type: 'text', default: 'operations' })
  role!: AdminRole;

  @Column({ name: 'partner_id', type: 'uuid', nullable: true })
  partnerId!: string | null;

  @ManyToOne(() => InsurancePartner, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'partner_id' })
  partner!: InsurancePartner | null;

  @Column({ name: 'invite_token_hash', type: 'text', nullable: true, select: false })
  inviteTokenHash!: string | null;

  @Column({ name: 'invite_expires_at', type: TIMESTAMPTZ, nullable: true })
  inviteExpiresAt!: Date | null;

  @Column({ name: 'two_factor_secret', type: 'text', nullable: true, select: false })
  twoFactorSecret!: string | null;

  @Column({ name: 'two_factor_enabled_at', type: TIMESTAMPTZ, nullable: true })
  twoFactorEnabledAt!: Date | null;

  @Column({ name: 'two_factor_last_step', type: 'bigint', nullable: true, select: false })
  twoFactorLastStep!: string | null;

  @Column({
    name: 'two_factor_recovery_hashes',
    type: 'jsonb',
    default: () => `'[]'::jsonb`,
    select: false,
  })
  twoFactorRecoveryHashes!: string[];

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @Column({ name: 'last_login_at', type: TIMESTAMPTZ, nullable: true })
  lastLoginAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: TIMESTAMPTZ })
  updatedAt!: Date;

  @OneToMany(() => AdminRefreshToken, (token) => token.adminUser)
  refreshTokens!: AdminRefreshToken[];
}
