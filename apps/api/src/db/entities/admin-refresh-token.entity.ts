import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { TIMESTAMPTZ } from './_shared';
import { AdminUser } from './admin-user.entity';

@Entity({ name: 'admin_refresh_tokens' })
@Unique('admin_refresh_tokens_token_hash_unique', ['tokenHash'])
@Index('admin_refresh_tokens_admin_user_idx', ['adminUserId'])
@Index('admin_refresh_tokens_expires_at_idx', ['expiresAt'])
export class AdminRefreshToken {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'admin_user_id', type: 'uuid' })
  adminUserId!: string;

  @ManyToOne(() => AdminUser, (admin) => admin.refreshTokens, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'admin_user_id' })
  adminUser!: AdminUser;

  @Column({ name: 'token_hash', type: 'text' })
  tokenHash!: string;

  @Column({ name: 'expires_at', type: TIMESTAMPTZ })
  expiresAt!: Date;

  @Column({ name: 'revoked_at', type: TIMESTAMPTZ, nullable: true })
  revokedAt!: Date | null;

  @Column({ name: 'used_at', type: TIMESTAMPTZ, nullable: true })
  usedAt!: Date | null;

  @Column({ name: 'user_agent', type: 'text', nullable: true })
  userAgent!: string | null;

  @Column({ name: 'ip_address', type: 'text', nullable: true })
  ipAddress!: string | null;

  @CreateDateColumn({ name: 'created_at', type: TIMESTAMPTZ })
  createdAt!: Date;
}
