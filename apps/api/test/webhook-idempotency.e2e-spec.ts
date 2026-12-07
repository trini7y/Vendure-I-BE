import request from 'supertest';
import type { Server } from 'node:http';
import {
  MockPaymentProvider,
  MOCK_SIGNATURE_HEADER,
} from '../src/integrations/payments/mock-payment.provider';
import {
  ActivityLog,
  Policy,
  Subscription,
  Transaction,
  WebhookEvent,
} from '../src/db/entities';
import { PaymentsProcessor } from '../src/jobs/payments.processor';
import { createTestApp, resetDatabase, type TestContext } from './helpers/app';
import { seedPolicyPurchase, seedSubscriptionPurchase } from './helpers/fixtures';

describe('Payment webhook idempotency', () => {
  let context: TestContext;
  let provider: MockPaymentProvider;

  beforeAll(async () => {
    context = await createTestApp();
    provider = context.app.get(MockPaymentProvider);
  });

  afterAll(async () => {
    await context.close();
  });

  beforeEach(async () => {
    await resetDatabase(context.db);
    context.queue.reset();
  });

  function delivery(reference: string, eventId: string, succeeded = true, amount = 1_200_000) {
    const body = {
      id: eventId,
      event: succeeded ? 'payment.succeeded' : 'payment.failed',
      data: {
        reference,
        amount,
        currency: 'NGN',
        ...(succeeded ? {} : { failure_reason: 'Card declined' }),
      },
    };

    const rawBody = Buffer.from(JSON.stringify(body), 'utf8');
    return { rawBody, signature: provider.sign(rawBody) };
  }

  function post(rawBody: Buffer, signature?: string) {
    const server = context.app.getHttpServer() as Server;
    const req = request(server)
      .post('/api/payments/webhook')
      .set('content-type', 'application/json');

    if (signature !== undefined) req.set(MOCK_SIGNATURE_HEADER, signature);

    return req.send(rawBody.toString('utf8'));
  }

  describe('signature verification', () => {
    it('rejects a delivery with no signature, and records the attempt', async () => {
      const { transaction } = await seedSubscriptionPurchase(context.db);
      const { rawBody } = delivery(transaction.reference, 'evt_unsigned');

      const response = await post(rawBody);

      expect(response.status).toBe(401);

      const recorded = await context.db.getRepository(WebhookEvent).find();
      expect(recorded).toHaveLength(1);
      expect(recorded[0].signatureValid).toBe(false);
      expect(recorded[0].status).toBe('failed');

      expect(context.queue.added).toHaveLength(0);
      const row = await context.db
        .getRepository(Transaction)
        .findOneByOrFail({ id: transaction.id });
      expect(row.paymentStatus).toBe('pending');
    });

    it('rejects a forged signature', async () => {
      const { transaction } = await seedSubscriptionPurchase(context.db);
      const { rawBody } = delivery(transaction.reference, 'evt_forged');

      const response = await post(rawBody, 'f'.repeat(64));

      expect(response.status).toBe(401);
      expect(context.queue.added).toHaveLength(0);
    });

    it('rejects a body altered after signing', async () => {
      const { transaction } = await seedSubscriptionPurchase(context.db);
      const { rawBody, signature } = delivery(transaction.reference, 'evt_tampered');

      const tampered = Buffer.from(
        rawBody.toString('utf8').replace('1200000', '9900000'),
        'utf8',
      );

      const response = await post(tampered, signature);

      expect(response.status).toBe(401);
      expect(context.queue.added).toHaveLength(0);
    });
  });

  describe('repeated deliveries', () => {
    it('accepts the first delivery and queues exactly one job', async () => {
      const { transaction } = await seedSubscriptionPurchase(context.db);
      const { rawBody, signature } = delivery(transaction.reference, 'evt_first');

      const response = await post(rawBody, signature);

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ received: true, outcome: 'accepted' });
      expect(context.queue.added).toHaveLength(1);
    });

    it('treats a replay of the same event id as a duplicate, without queueing again', async () => {
      const { transaction } = await seedSubscriptionPurchase(context.db);
      const { rawBody, signature } = delivery(transaction.reference, 'evt_replayed');

      const first = await post(rawBody, signature);
      expect(first.body.outcome).toBe('accepted');

      for (let attempt = 0; attempt < 4; attempt += 1) {
        const repeat = await post(rawBody, signature);

        expect(repeat.status).toBe(200);
        expect(repeat.body.outcome).toBe('duplicate');
      }

      const recorded = await context.db.getRepository(WebhookEvent).find();
      expect(recorded).toHaveLength(1);
      expect(context.queue.added).toHaveLength(1);
    });

    it('survives deliveries that arrive at the same moment', async () => {
      const { transaction } = await seedSubscriptionPurchase(context.db);
      const { rawBody, signature } = delivery(transaction.reference, 'evt_concurrent');

      const responses = await Promise.all(
        Array.from({ length: 5 }, () => post(rawBody, signature)),
      );

      const outcomes = responses.map((response) => response.body.outcome);
      expect(outcomes.filter((outcome) => outcome === 'accepted')).toHaveLength(1);
      expect(outcomes.filter((outcome) => outcome === 'duplicate')).toHaveLength(4);

      expect(await context.db.getRepository(WebhookEvent).find()).toHaveLength(1);
      expect(context.queue.added).toHaveLength(1);
    });

    it('gives the job an id derived from the idempotency key', async () => {
      const { transaction } = await seedSubscriptionPurchase(context.db);
      const { rawBody, signature } = delivery(transaction.reference, 'evt_jobid');

      await post(rawBody, signature);

      const [jobId] = context.queue.jobIds;
      expect(jobId).toContain('evt_jobid');
      expect(jobId).not.toContain(':');
    });
  });

  describe('deliveries that cannot be acted on', () => {
    it('records a webhook for an unknown reference instead of dropping it', async () => {
      const { rawBody, signature } = delivery('TXN-NOT-A-REAL-REFERENCE', 'evt_orphan');

      const response = await post(rawBody, signature);

      expect(response.status).toBe(200);
      expect(response.body.outcome).toBe('unknown_transaction');

      const [recorded] = await context.db.getRepository(WebhookEvent).find();
      expect(recorded.status).toBe('failed');
      expect(recorded.error).toMatch(/no transaction/i);
      expect(context.queue.added).toHaveLength(0);
    });

    it('ignores an event type it does not act on, but still records it', async () => {
      const { transaction } = await seedSubscriptionPurchase(context.db);
      const body = {
        id: 'evt_unrelated',
        event: 'customer.updated',
        data: { reference: transaction.reference },
      };
      const rawBody = Buffer.from(JSON.stringify(body), 'utf8');

      const response = await post(rawBody, provider.sign(rawBody));

      expect(response.status).toBe(200);
      expect(response.body.outcome).toBe('ignored');

      const [recorded] = await context.db.getRepository(WebhookEvent).find();
      expect(recorded.status).toBe('ignored');
      expect(context.queue.added).toHaveLength(0);
    });
  });

  describe('fulfilment is idempotent in its own right', () => {
    it('does not activate twice when the job runs again', async () => {
      const processor = context.app.get(PaymentsProcessor);
      const { transaction, subscription } = await seedSubscriptionPurchase(context.db);
      const { rawBody, signature } = delivery(transaction.reference, 'evt_rerun');

      await post(rawBody, signature);
      const [event] = await context.db.getRepository(WebhookEvent).find();

      const job = { data: { webhookEventId: event.id }, attemptsMade: 0, opts: { attempts: 5 } };

      await processor.process(job as never);
      await processor.process(job as never);
      await processor.process(job as never);

      const row = await context.db
        .getRepository(Subscription)
        .findOneByOrFail({ id: subscription.id });

      expect(row.status).toBe('active');
      expect(row.activationStatus).toBe('activated');
      expect(row.externalRef).toBeTruthy();

      const activityRepo = context.db.getRepository(ActivityLog);

      expect(await activityRepo.countBy({ action: 'subscription.activated' })).toBe(1);
      expect(await activityRepo.countBy({ action: 'payment.confirmed' })).toBe(1);
    });

    it('does not issue two policy records for one payment', async () => {
      const processor = context.app.get(PaymentsProcessor);
      const { transaction } = await seedPolicyPurchase(context.db);
      const { rawBody, signature } = delivery(
        transaction.reference,
        'evt_policy',
        true,
        Number(transaction.amountMinor),
      );

      await post(rawBody, signature);
      const [event] = await context.db.getRepository(WebhookEvent).find();

      const job = { data: { webhookEventId: event.id }, attemptsMade: 0, opts: { attempts: 5 } };

      await processor.process(job as never);
      await processor.process(job as never);

      const issued = await context.db
        .getRepository(Policy)
        .countBy({ transactionId: transaction.id });

      expect(issued).toBe(1);
    });

    it('does not fulfil a payment whose amount does not match the transaction', async () => {
      const processor = context.app.get(PaymentsProcessor);
      const { transaction, subscription } = await seedSubscriptionPurchase(context.db);
      const { rawBody, signature } = delivery(transaction.reference, 'evt_underpaid', true, 100);

      await post(rawBody, signature);
      const [event] = await context.db.getRepository(WebhookEvent).find();

      await expect(
        processor.process({
          data: { webhookEventId: event.id },
          attemptsMade: 0,
          opts: { attempts: 5 },
        } as never),
      ).rejects.toThrow('does not match');

      const row = await context.db
        .getRepository(Transaction)
        .findOneByOrFail({ id: transaction.id });
      const sub = await context.db
        .getRepository(Subscription)
        .findOneByOrFail({ id: subscription.id });

      expect(row.paymentStatus).toBe('pending');
      expect(sub.activationStatus).toBe('pending');
    });

    it('does not undo a confirmed payment when a late failure event arrives', async () => {
      const processor = context.app.get(PaymentsProcessor);
      const { transaction } = await seedSubscriptionPurchase(context.db);

      const success = delivery(transaction.reference, 'evt_ok');
      await post(success.rawBody, success.signature);
      const [first] = await context.db.getRepository(WebhookEvent).find();
      await processor.process({
        data: { webhookEventId: first.id },
        attemptsMade: 0,
        opts: { attempts: 5 },
      } as never);

      const failure = delivery(transaction.reference, 'evt_late_failure', false);
      await post(failure.rawBody, failure.signature);
      const events = await context.db.getRepository(WebhookEvent).find();
      const late = events.find((event) => event.eventId === 'evt_late_failure')!;

      await processor.process({
        data: { webhookEventId: late.id },
        attemptsMade: 0,
        opts: { attempts: 5 },
      } as never);

      const row = await context.db
        .getRepository(Transaction)
        .findOneByOrFail({ id: transaction.id });

      expect(row.paymentStatus).toBe('paid');
      expect(row.failureReason).toBeNull();
    });
  });
});
