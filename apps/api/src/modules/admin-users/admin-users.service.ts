import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { MoreThan, Not, Repository } from 'typeorm';
import type { Env } from '../../config/env.schema';
import { Mailer } from '../../integrations/notifications/notification.interfaces';
import type { AdminRole } from '@vpi/shared';
import { AdminUser, InsurancePartner } from '../../db/entities';
import { PasswordService } from '../auth/password.service';
import { TokenService } from '../auth/token.service';
import { TwoFactorService } from '../auth/two-factor.service';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import type { CreateAdminUserDto } from './dto/create-admin-user.dto';
import type { InviteAdminUserDto } from './dto/invite-admin-user.dto';

const INVITE_TTL_MS = 72 * 60 * 60 * 1000;
import type { UpdateAdminUserDto } from './dto/update-admin-user.dto';

export interface AdminUserView {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  partnerId: string | null;
  isActive: boolean;
  twoFactorEnabled: boolean;
  invitePending: boolean;
  inviteExpiresAt: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date;
}

const VIEW_COLUMNS = {
  id: true,
  email: true,
  name: true,
  role: true,
  partnerId: true,
  isActive: true,
  twoFactorEnabledAt: true,
  inviteExpiresAt: true,
  lastLoginAt: true,
  createdAt: true,
} as const;

function toView(row: AdminUser): AdminUserView {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    partnerId: row.partnerId,
    isActive: row.isActive,
    twoFactorEnabled: row.twoFactorEnabledAt !== null,
    invitePending: row.inviteExpiresAt !== null,
    inviteExpiresAt: row.inviteExpiresAt,
    lastLoginAt: row.lastLoginAt,
    createdAt: row.createdAt,
  };
}

@Injectable()
export class AdminUsersService {
  private readonly logger = new Logger(AdminUsersService.name);

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly mailer: Mailer,
    @InjectRepository(AdminUser) private readonly admins: Repository<AdminUser>,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly twoFactor: TwoFactorService,
    @InjectRepository(InsurancePartner) private readonly partners: Repository<InsurancePartner>,
  ) {}

  async list(): Promise<AdminUserView[]> {
    const rows = await this.admins.find({ select: VIEW_COLUMNS, order: { createdAt: 'ASC' } });
    return rows.map(toView);
  }

  async findById(id: string): Promise<AdminUserView> {
    const row = await this.admins.findOne({ where: { id }, select: VIEW_COLUMNS });

    if (!row) {
      throw new NotFoundException('Admin user not found');
    }

    return toView(row);
  }

  async create(dto: CreateAdminUserDto): Promise<AdminUserView> {
    const email = dto.email.trim().toLowerCase();

    if (await this.admins.exists({ where: { email } })) {
      throw new ConflictException('An admin user with that email already exists');
    }

    await this.assertPartnerFitsRole(dto.role, dto.partnerId ?? null);

    const created = await this.admins.save(
      this.admins.create({
        email,
        name: dto.name,
        passwordHash: await this.passwords.hash(dto.password),
        role: dto.role,
        partnerId: dto.role === 'insurer' ? (dto.partnerId ?? null) : null,
        isActive: dto.isActive ?? true,
      }),
    );

    return this.findById(created.id);
  }

  async invite(dto: InviteAdminUserDto, invitedBy: AuthenticatedAdmin): Promise<AdminUserView> {
    const email = dto.email.trim().toLowerCase();

    if (await this.admins.exists({ where: { email } })) {
      throw new ConflictException('An admin user with that email already exists');
    }

    await this.assertPartnerFitsRole(dto.role, dto.partnerId ?? null);

    const created = await this.admins.save(
      this.admins.create({
        email,
        name: dto.name?.trim() || email.split('@')[0],
        passwordHash: await this.passwords.hash(randomBytes(32).toString('base64url')),
        role: dto.role,
        partnerId: dto.role === 'insurer' ? (dto.partnerId ?? null) : null,
        isActive: true,
      }),
    );

    await this.sendInvite(created.id, email, invitedBy.name);
    return this.findById(created.id);
  }

  async resendInvite(id: string, invitedBy: AuthenticatedAdmin): Promise<AdminUserView> {
    const admin = await this.findById(id);
    if (!admin.invitePending) {
      throw new BadRequestException('This person has already accepted their invite');
    }

    await this.sendInvite(id, admin.email, invitedBy.name);
    return this.findById(id);
  }

  async acceptInvite(token: string, password: string, name?: string): Promise<void> {
    const [id, secret] = token.split('.');
    const invalid = new UnauthorizedException('This invite link is not valid or has expired. Ask for a new one.');
    if (!id || !secret || !/^[0-9a-f-]{36}$/i.test(id)) throw invalid;

    const row = await this.admins.findOne({
      where: { id, isActive: true, inviteExpiresAt: MoreThan(new Date()) },
      select: { id: true, inviteTokenHash: true },
    });
    const expected = row?.inviteTokenHash ? Buffer.from(row.inviteTokenHash, 'hex') : null;
    const given = Buffer.from(this.hashInvite(id, secret), 'hex');
    if (!row || !expected || expected.length !== given.length || !timingSafeEqual(expected, given)) {
      throw invalid;
    }

    const claimed = await this.admins.update(
      { id, inviteTokenHash: row.inviteTokenHash!, inviteExpiresAt: MoreThan(new Date()) },
      {
        passwordHash: await this.passwords.hash(password),
        inviteTokenHash: null,
        inviteExpiresAt: null,
        ...(name?.trim() && { name: name.trim() }),
      },
    );
    if (!claimed.affected) throw invalid;

    await this.tokens.revokeAllForUser(id);
  }

  private async sendInvite(id: string, email: string, inviterName: string): Promise<void> {
    const secret = randomBytes(32).toString('base64url');
    await this.admins.update(
      { id },
      { inviteTokenHash: this.hashInvite(id, secret), inviteExpiresAt: new Date(Date.now() + INVITE_TTL_MS) },
    );

    const base = (this.config.get('ADMIN_CONSOLE_URL', { infer: true }) ?? this.config.get('CORS_ORIGINS')[0]).replace(/\/+$/, '');
    const link = `${base}/admin/invite?token=${encodeURIComponent(`${id}.${secret}`)}`;

    try {
      await this.mailer.send({
        to: email,
        subject: 'You have been invited to the VPI admin console',
        body:
          `${inviterName} has invited you to the VPI admin console.\n\n` +
          `Set your password here: ${link}\n\n` +
          'The link works once and expires in 72 hours. After you set a password you will be asked to ' +
          'set up two-step verification with an authenticator app.\n',
      });
    } catch (error) {
      this.logger.warn(
        `Failed to send an admin invite to ${email}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private hashInvite(id: string, secret: string): string {
    return createHmac('sha256', this.config.get('JWT_REFRESH_SECRET'))
      .update(`admin-invite:${id}:${secret}`)
      .digest('hex');
  }

  async update(id: string, dto: UpdateAdminUserDto, actingAdminId: string): Promise<AdminUserView> {
    const existing = await this.findById(id);

    if (id === actingAdminId && dto.isActive === false) {
      throw new BadRequestException('You cannot deactivate your own account');
    }

    if (id === actingAdminId && dto.role && dto.role !== existing.role) {
      throw new BadRequestException('You cannot change your own role');
    }

    if (existing.role === 'super_admin' && (dto.role !== undefined || dto.isActive === false)) {
      await this.assertNotLastActiveSuperAdmin(id);
    }

    const nextRole = dto.role ?? existing.role;
    const nextPartner =
      nextRole === 'insurer' ? (dto.partnerId !== undefined ? dto.partnerId : existing.partnerId) : null;
    await this.assertPartnerFitsRole(nextRole, nextPartner);

    await this.admins.update(
      { id },
      {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.role !== undefined && { role: dto.role }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
        partnerId: nextPartner,
      },
    );

    const roleChanged = dto.role !== undefined && dto.role !== existing.role;
    const partnerChanged = nextPartner !== existing.partnerId;
    if (roleChanged || partnerChanged || dto.isActive === false) {
      await this.tokens.revokeAllForUser(id);
    }

    return this.findById(id);
  }

  async changeOwnPassword(id: string, currentPassword: string, newPassword: string): Promise<void> {
    const row = await this.admins.findOne({ where: { id } });

    if (!row) {
      throw new NotFoundException('Admin user not found');
    }

    if (!(await this.passwords.verify(row.passwordHash, currentPassword))) {
      throw new BadRequestException('Current password is incorrect');
    }

    await this.setPassword(id, newPassword);
  }

  async resetPassword(id: string, newPassword: string): Promise<void> {
    await this.findById(id);
    await this.setPassword(id, newPassword);
  }

  private async setPassword(id: string, newPassword: string): Promise<void> {
    await this.admins.update({ id }, { passwordHash: await this.passwords.hash(newPassword) });

    await this.tokens.revokeAllForUser(id);
  }

  async resetTwoFactor(id: string, actingAdminId: string): Promise<AdminUserView> {
    if (id === actingAdminId) {
      throw new BadRequestException('Ask another super admin to reset your own two-step verification');
    }

    await this.findById(id);
    await this.twoFactor.reset(id);
    await this.tokens.revokeAllForUser(id);

    return this.findById(id);
  }

  private async assertPartnerFitsRole(role: AdminRole, partnerId: string | null): Promise<void> {
    if (role !== 'insurer') {
      if (partnerId) throw new BadRequestException('Only insurer accounts are linked to a partner');
      return;
    }

    if (!partnerId) {
      throw new BadRequestException('Choose the insurer this account belongs to');
    }

    if (!(await this.partners.exists({ where: { id: partnerId } }))) {
      throw new BadRequestException('That insurer does not exist');
    }
  }

  private async assertNotLastActiveSuperAdmin(id: string): Promise<void> {
    const others = await this.admins.count({
      where: { role: 'super_admin', isActive: true, id: Not(id) },
    });

    if (others === 0) {
      throw new BadRequestException(
        'This is the only super admin; promote another account before changing this one',
      );
    }
  }
}
