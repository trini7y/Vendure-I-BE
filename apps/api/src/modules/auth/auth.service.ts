import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AdminUser } from '../../db/entities';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';
import type { AuthenticatedAdmin } from './auth.types';

export interface LoginResult {
  admin: AuthenticatedAdmin;
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export interface RequestContext {
  userAgent?: string;
  ipAddress?: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @InjectRepository(AdminUser) private readonly admins: Repository<AdminUser>,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
  ) {}

  async login(email: string, password: string, context: RequestContext): Promise<LoginResult> {
    const admin = await this.admins.findOne({
      where: { email: email.trim().toLowerCase() },
    });

    if (!admin) {
      await this.passwords.burnVerifyTime(password);
      throw new UnauthorizedException('Invalid email or password');
    }

    const passwordValid = await this.passwords.verify(admin.passwordHash, password);

    if (!passwordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (!admin.isActive) {
      throw new UnauthorizedException('This account has been deactivated');
    }

    await this.admins.update({ id: admin.id }, { lastLoginAt: new Date() });

    this.logger.log(`Admin signed in: ${admin.email}`);

    return this.issueSession(
      { id: admin.id, email: admin.email, name: admin.name, role: admin.role },
      context,
    );
  }

  async refresh(refreshToken: string, context: RequestContext): Promise<LoginResult> {
    const stored = await this.tokens.findUsableRefreshToken(refreshToken);

    if (!stored) {
      await this.handlePossibleReuse(refreshToken);
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    const admin = await this.admins.findOne({ where: { id: stored.adminUserId } });

    if (!admin || !admin.isActive) {
      await this.tokens.revokeAllForUser(stored.adminUserId);
      throw new UnauthorizedException('Account is no longer active');
    }

    if (!(await this.tokens.markRefreshTokenUsed(stored.id))) {
      await this.handlePossibleReuse(refreshToken);
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    return this.issueSession(
      { id: admin.id, email: admin.email, name: admin.name, role: admin.role },
      context,
    );
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (refreshToken) {
      await this.tokens.revokeRefreshToken(refreshToken);
    }
  }

  async logoutAllSessions(adminUserId: string): Promise<void> {
    await this.tokens.revokeAllForUser(adminUserId);
  }

  private async issueSession(
    admin: AuthenticatedAdmin,
    context: RequestContext,
  ): Promise<LoginResult> {
    const accessToken = await this.tokens.signAccessToken({
      sub: admin.id,
      email: admin.email,
      role: admin.role,
    });

    const refresh = await this.tokens.issueRefreshToken(admin.id, context);

    return {
      admin,
      accessToken,
      refreshToken: refresh.token,
      refreshExpiresAt: refresh.expiresAt,
    };
  }

  private async handlePossibleReuse(refreshToken: string): Promise<void> {
    const row = await this.tokens.findRefreshTokenRecord(refreshToken);

    if (row?.usedAt) {
      this.logger.warn(
        `Refresh token reuse detected for admin ${row.adminUserId}; revoking all sessions`,
      );
      await this.tokens.revokeAllForUser(row.adminUserId);
    }
  }
}
