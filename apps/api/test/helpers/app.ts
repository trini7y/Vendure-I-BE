import { Test, type TestingModule } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import cookieParser from 'cookie-parser';
import { hash } from '@node-rs/argon2';
import { DataSource } from 'typeorm';
import { getDataSourceToken } from '@nestjs/typeorm';
import { AppModule } from '../../src/app.module';
import { PAYMENTS_QUEUE } from '../../src/jobs/queues';
import { AdminUser } from '../../src/db/entities';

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
      activity_log, claim_events, claims, policies, webhook_events,
      transactions, subscriptions, subscription_plans, products,
      customer_email_verifications, customers, insurance_partners, categories, sectors,
      admin_refresh_tokens, admin_users
    restart identity cascade
  `);
}

export const TEST_ADMIN = {
  email: 'test-admin@verdure.ng',
  password: 'test-admin-password-1',
  name: 'Test Admin',
};

export async function seedAdmin(
  db: DataSource,
  role: 'super_admin' | 'admin' | 'operations' | 'viewer' = 'super_admin',
  email: string = TEST_ADMIN.email,
): Promise<string> {
  const admins = db.getRepository(AdminUser);

  const row = await admins.save(
    admins.create({
      email,
      name: TEST_ADMIN.name,
      passwordHash: await hash(TEST_ADMIN.password),
      role,
      isActive: true,
    }),
  );

  return row.id;
}
