import { Test, type TestingModule } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import cookieParser from 'cookie-parser';
import { hash } from '@node-rs/argon2';
import { DataSource } from 'typeorm';
import { getDataSourceToken } from '@nestjs/typeorm';
import { AppModule } from '../../src/app.module';
import { PAYMENTS_QUEUE } from '../../src/jobs/queues';
import type { AdminRole } from '@vpi/shared';
import { AdminUser, InsurancePartner } from '../../src/db/entities';
import { encryptSecret } from '../../src/common/security/totp';

let activeDb: DataSource | null = null;

export function testDb(): DataSource {
  if (!activeDb) throw new Error('No test app is running');
  return activeDb;
}

export class RecordingQueue {
  readonly added: { name: string; data: unknown; opts?: { jobId?: string } }[] = [];

  add(name: string, data: unknown, opts?: { jobId?: string }) {
    this.added.push({ name, data, opts });
    return Promise.resolve({ id: opts?.jobId ?? String(this.added.length) });
  }

  get jobIds(): (string | undefined)[] {
    return this.added.map((job) => job.opts?.jobId);
  }

  reset(): void {
    this.added.length = 0;
  }
}

export interface TestContext {
  app: INestApplication;
  db: DataSource;
  queue: RecordingQueue;
  module: TestingModule;
  close: () => Promise<void>;
}

export async function createTestApp(): Promise<TestContext> {
  const queue = new RecordingQueue();

  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(getQueueToken(PAYMENTS_QUEUE))
    .useValue(queue)
    .compile();

  const app = module.createNestApplication({ rawBody: true });
  app.use(cookieParser());
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );

  await app.init();

  const db = app.get<DataSource>(getDataSourceToken());
  activeDb = db;

  return {
    app,
    db,
    queue,
    module,
    close: async () => {
      await app.close();
    },
  };
}

export async function resetDatabase(db: DataSource): Promise<void> {
  await db.query(`
    truncate table
      activity_log, claim_events, claims, policy_documents, policies, webhook_events,
      approval_requests, order_lines, orders, quotes, transactions, subscriptions, subscription_plans, products,
      customer_email_verifications, customers, insurance_partners, categories, sectors,
      admin_refresh_tokens, admin_users
    restart identity cascade
  `);
}

export const TEST_ADMIN = {
  email: 'test-admin@verdure.ng',
  password: 'test-admin-password-1',
  name: 'Test Admin',
  totpSecret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
};

export async function seedAdmin(
  db: DataSource,
  role: AdminRole = 'super_admin',
  email: string = TEST_ADMIN.email,
  options: { twoFactor?: boolean } = {},
): Promise<string> {
  const admins = db.getRepository(AdminUser);
  const twoFactor = options.twoFactor ?? true;

  let partnerId: string | null = null;
  if (role === 'insurer') {
    const slug = `partner-${email.replace(/[^a-z0-9]/gi, '-').toLowerCase()}`;
    const partner = await db
      .getRepository(InsurancePartner)
      .save({ name: `Partner for ${email}`, slug });
    partnerId = partner.id;
  }

  const row = await admins.save(
    admins.create({
      email,
      name: TEST_ADMIN.name,
      passwordHash: await hash(TEST_ADMIN.password),
      role,
      partnerId,
      isActive: true,
      twoFactorSecret: twoFactor
        ? encryptSecret(TEST_ADMIN.totpSecret, process.env.TOTP_ENCRYPTION_KEY!)
        : null,
      twoFactorEnabledAt: twoFactor ? new Date() : null,
    }),
  );

  return row.id;
}
