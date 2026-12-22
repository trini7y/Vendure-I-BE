import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppConfig } from '../../config/config.module';
import { AdminUser } from '../../db/entities';
import {
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  matchTotpStep,
  otpauthUrl,
} from '../../common/security/totp';

const ISSUER = 'VPI Admin';

export interface TwoFactorSetup {
  secret: string;
  otpauthUrl: string;
}

@Injectable()
export class TwoFactorService {
  constructor(
    @InjectRepository(AdminUser) private readonly admins: Repository<AdminUser>,
    private readonly config: AppConfig,
  ) {}

  async startSetup(adminId: string): Promise<TwoFactorSetup> {
    const admin = await this.admins.findOneByOrFail({ id: adminId });

    if (admin.twoFactorEnabledAt) {
      throw new ConflictException('Two-step verification is already on for this account');
    }

    const secret = generateTotpSecret();
    await this.admins.update(
      { id: adminId },
      { twoFactorSecret: encryptSecret(secret, this.key()), twoFactorLastStep: null },
    );

    return { secret, otpauthUrl: otpauthUrl(secret, admin.email, ISSUER) };
  }

  async enable(adminId: string, code: string): Promise<{ recoveryCodes: string[] }> {
    const admin = await this.loadSecrets(adminId);

    if (admin.twoFactorEnabledAt) {
      throw new ConflictException('Two-step verification is already on for this account');
    }
    if (!admin.twoFactorSecret) {
      throw new UnauthorizedException('Start the set-up again: no authenticator is waiting to be confirmed');
    }

    const step = matchTotpStep(decryptSecret(admin.twoFactorSecret, this.key()), code, null);
    if (step === null) throw new UnauthorizedException('That code is not right. Check the time on your phone and try the newest code.');

    const recoveryCodes = generateRecoveryCodes();
    const result = await this.admins
      .createQueryBuilder()
      .update()
      .set({
        twoFactorEnabledAt: () => 'now()',
        twoFactorLastStep: String(step),
        twoFactorRecoveryHashes: () => `'${JSON.stringify(recoveryCodes.map(hashRecoveryCode))}'::jsonb`,
      })
      .where('id = :id AND two_factor_enabled_at IS NULL', { id: adminId })
      .execute();

    if (!result.affected) throw new ConflictException('Two-step verification is already on for this account');

    return { recoveryCodes };
  }

  async regenerateRecoveryCodes(adminId: string, code: string): Promise<{ recoveryCodes: string[] }> {
    if (!(await this.verify(adminId, code, { allowRecovery: false }))) {
      throw new UnauthorizedException('That code is not right. Use the newest code from your authenticator app.');
    }

    const recoveryCodes = generateRecoveryCodes();
    await this.admins
      .createQueryBuilder()
      .update()
      .set({
        twoFactorRecoveryHashes: () => `'${JSON.stringify(recoveryCodes.map(hashRecoveryCode))}'::jsonb`,
      })
      .where('id = :id', { id: adminId })
      .execute();

    return { recoveryCodes };
  }

  async verify(
    adminId: string,
    code: string,
    options: { allowRecovery: boolean } = { allowRecovery: true },
  ): Promise<boolean> {
    const admin = await this.loadSecrets(adminId);
    if (!admin.twoFactorEnabledAt || !admin.twoFactorSecret) return false;

    const trimmed = code.trim();

    if (/^\d{6}$/.test(trimmed)) {
      const lastStep = admin.twoFactorLastStep === null ? null : Number(admin.twoFactorLastStep);
      const step = matchTotpStep(decryptSecret(admin.twoFactorSecret, this.key()), trimmed, lastStep);
      if (step === null) return false;

      const claimed = await this.admins
        .createQueryBuilder()
        .update()
        .set({ twoFactorLastStep: String(step) })
        .where('id = :id AND (two_factor_last_step IS NULL OR two_factor_last_step < :step)', {
          id: adminId,
          step,
        })
        .execute();

      return Boolean(claimed.affected);
    }

    if (!options.allowRecovery) return false;

    const hash = hashRecoveryCode(trimmed);
    const consumed = await this.admins
      .createQueryBuilder()
      .update()
      .set({ twoFactorRecoveryHashes: () => `two_factor_recovery_hashes - :hash` })
      .where('id = :id AND two_factor_recovery_hashes ? :hash', { id: adminId, hash })
      .setParameter('hash', hash)
      .execute();

    return Boolean(consumed.affected);
  }

  async reset(adminId: string): Promise<void> {
    await this.admins
      .createQueryBuilder()
      .update()
      .set({
        twoFactorSecret: null,
        twoFactorEnabledAt: null,
        twoFactorLastStep: null,
        twoFactorRecoveryHashes: () => `'[]'::jsonb`,
      })
      .where('id = :id', { id: adminId })
      .execute();
  }

  async remainingRecoveryCodes(adminId: string): Promise<number> {
    const admin = await this.loadSecrets(adminId);
    return admin.twoFactorRecoveryHashes?.length ?? 0;
  }

  private loadSecrets(adminId: string) {
    return this.admins.findOneOrFail({
      where: { id: adminId },
      select: {
        id: true,
        email: true,
        twoFactorSecret: true,
        twoFactorEnabledAt: true,
        twoFactorLastStep: true,
        twoFactorRecoveryHashes: true,
      },
    });
  }

  private key(): string {
    return this.config.get('TOTP_ENCRYPTION_KEY');
  }
}
