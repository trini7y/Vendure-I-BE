import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, LessThan, Not, Repository } from 'typeorm';
import { createHash, randomBytes } from 'node:crypto';
import type { AdminRole } from '@vpi/shared';
import { AppConfig } from '../../config/config.module';
import { AdminRefreshToken } from '../../db/entities';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: AdminRole;
  kind?: 'admin';
}

export interface IssuedRefreshToken {
  token: string;
  expiresAt: Date;
}

@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: AppConfig,
    @InjectRepository(AdminRefreshToken)
    private readonly tokens: Repository<AdminRefreshToken>,
  ) {}

  async signAccessToken(payload: AccessTokenPayload): Promise<string> {
    return this.jwt.signAsync({ ...payload, kind: 'admin' }, {
      secret: this.config.get('JWT_ACCESS_SECRET'),
      algorithm: 'HS256',
      expiresIn: Math.floor(parseDuration(this.config.get('JWT_ACCESS_TTL')) / 1000),
    });
  }

  async signTwoFactorChallenge(adminId: string): Promise<string> {
    return this.jwt.signAsync(
      { sub: adminId, kind: 'admin_2fa_challenge' },
      { secret: this.config.get('JWT_ACCESS_SECRET'), algorithm: 'HS256', expiresIn: 5 * 60 },
    );
  }

  async verifyTwoFactorChallenge(token: string): Promise<string | null> {
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string; kind?: string }>(token, {
        secret: this.config.get('JWT_ACCESS_SECRET'),
        algorithms: ['HS256'],
      });
      return payload.kind === 'admin_2fa_challenge' ? payload.sub : null;
    } catch {
      return null;
    }
  }

  async verifyAccessToken(token: string): Promise<AccessTokenPayload> {
    const payload = await this.jwt.verifyAsync<AccessTokenPayload>(token, {
      secret: this.config.get('JWT_ACCESS_SECRET'),
      algorithms: ['HS256'],
    });

    if (payload.kind !== 'admin') {
      throw new Error('Not an admin access token');
    }

    return payload;
  }

  async issueRefreshToken(
    adminUserId: string,
    context: { userAgent?: string; ipAddress?: string } = {},
  ): Promise<IssuedRefreshToken> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.refreshTtlMs());

    await this.tokens.insert({
      adminUserId,
      tokenHash: this.digest(token),
      expiresAt,
      userAgent: context.userAgent?.slice(0, 512) ?? null,
      ipAddress: context.ipAddress ?? null,
    });

    return { token, expiresAt };
  }

  async findUsableRefreshToken(token: string): Promise<AdminRefreshToken | null> {
    const row = await this.findRefreshTokenRecord(token);

    if (!row) return null;
    if (row.revokedAt || row.usedAt) return null;
    if (row.expiresAt.getTime() <= Date.now()) return null;

    return row;
  }

  async findRefreshTokenRecord(token: string): Promise<AdminRefreshToken | null> {
    return this.tokens.findOne({ where: { tokenHash: this.digest(token) } });
  }

  async markRefreshTokenUsed(id: string): Promise<boolean> {
    const result = await this.tokens.update(
      { id, usedAt: IsNull(), revokedAt: IsNull() },
      { usedAt: new Date() },
    );
    return (result.affected ?? 0) === 1;
  }

  async revokeRefreshToken(token: string): Promise<void> {
    await this.tokens.update(
      { tokenHash: this.digest(token), revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
  }

  async revokeAllForUser(adminUserId: string): Promise<void> {
    await this.tokens.update({ adminUserId, revokedAt: IsNull() }, { revokedAt: new Date() });
  }

  async purgeExpired(): Promise<void> {
    const now = new Date();
    await this.tokens.delete({ expiresAt: LessThan(now) });
    await this.tokens.delete({ revokedAt: Not(IsNull()) });
  }

  refreshTtlMs(): number {
    return parseDuration(this.config.get('JWT_REFRESH_TTL'));
  }

  private digest(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}

export function parseDuration(value: string): number {
  const match = /^(\d+)\s*(ms|s|m|h|d)$/.exec(value.trim());

  if (!match) {
    throw new Error(`Invalid duration: "${value}". Expected a form like 15m, 24h or 7d.`);
  }

  const amount = Number(match[1]);
  const unit = match[2];
  const multipliers: Record<string, number> = {
    ms: 1,
    s: 1_000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
  };

  return amount * multipliers[unit];
}
