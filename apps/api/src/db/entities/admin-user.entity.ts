import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  Unique,
} from 'typeorm';
import { ADMIN_ROLES, type AdminRole } from '@vpi/shared';
import { oneOf, TIMESTAMPTZ } from './_shared';
import { AdminRefreshToken } from './admin-refresh-token.entity';

@Entity({ name: 'admin_users' })
@Unique('admin_users_email_unique', ['email'])
@Check('admin_users_role_check', oneOf('role', ADMIN_ROLES))
export class AdminUser {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  email!: string;

  @Column({ name: 'password_hash', type: 'text' })
  passwordHash!: string;

  @Column({ type: 'text' })
  name!: string;

  @Column({ type: 'text', default: 'viewer' })
  role!: AdminRole;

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
