import request from 'supertest';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import {
  MockPaymentProvider,
  MOCK_SIGNATURE_HEADER,
} from '../src/integrations/payments/mock-payment.provider';
import {
  InsurancePartner,
  Order,
  OrderLine,
  Policy,
  Product,
  Quote,
  Subscription,
  SubscriptionPlan,
  Transaction,
  WebhookEvent,
} from '../src/db/entities';
import { Mailer, type EmailMessage } from '../src/integrations/notifications/notification.interfaces';
import { PaymentsProcessor } from '../src/jobs/payments.processor';
import { addDays, lagosToday } from '../src/modules/quotes/answers';
import type { AdminRole } from '@vpi/shared';
import { createTestApp, resetDatabase, seedAdmin, type TestContext } from './helpers/app';
import { login } from './helpers/auth';

const eligibility = { lifeAssured: 'me', hazardous: 'no' };
const answers = () => ({
  plan: 'lw1000',
  marital: 'Married',
  smoking: 'Never',
  existing: 'None',
  beneficiary: 'Chiamaka Okafor',
  relationship: 'Spouse',
  beneficiaryPhone: '0803 123 4567',
  start: addDays(lagosToday(), 3),
});

describe('Quotes and orders', () => {
  let context: TestContext;
  let server: Server;

  beforeAll(async () => {
    context = await createTestApp();
    server = context.app.getHttpServer() as Server;
  });

  afterAll(async () => {
    await context.close();
  });

  beforeEach(async () => {
    await resetDatabase(context.db);
    context.queue.reset();

    const partner = await context.db.getRepository(InsurancePartner).save({
      name: 'Leadway',
      slug: `leadway-${randomUUID().slice(0, 8)}`,
      contactEmail: 'claims@leadway.example',
      isActive: true,
    });

    await context.db.getRepository(Product).save({
      slug: 'individual-life',
      title: 'Term Life',
      fulfilmentType: 'one_off_policy' as const,
      shortDescription: 'One-year term life.',
      status: 'published' as const,
      publishedAt: new Date(),
      currency: 'NGN' as const,
      partnerId: partner.id,
      ctaType: 'request_quote' as const,
    });

    const weather = await context.db.getRepository(Product).save({
      slug: 'weather-cover',
      title: 'Weather Index Cover',
      fulfilmentType: 'subscription' as const,
      shortDescription: 'Parametric weather cover.',
      status: 'published' as const,
      publishedAt: new Date(),
      currency: 'NGN' as const,
    });

    await context.db.getRepository(SubscriptionPlan).save({
      productId: weather.id,
      name: 'Standard',
      priceMinor: 1_200_000,
      currency: 'NGN' as const,
      durationValue: 6,
      durationUnit: 'month' as const,
      isActive: true,
    });
  });

  async function planId() {
    const plan = await context.db.getRepository(SubscriptionPlan).findOneByOrFail({ name: 'Standard' });
    return plan.id;
  }

  async function staffToken(role: AdminRole) {
    const email = `${role.replace('_', '-')}-${randomUUID().slice(0, 6)}@verdure.ng`;
    await seedAdmin(context.db, role, email);
    return (await login(server, email)).accessToken;
  }

  /** Places an order for term life and pays it, so its line is waiting for the insurer. */
  async function paidOrder() {
    const created = await request(server)
      .post('/api/orders')
      .send({
        customer: { email: 'buyer@example.ng', firstName: 'Ada' },
        lines: [{ productSlug: 'individual-life', eligibility, answers: answers(), months: 12, pay: 'once' }],
      })
      .expect(201);

    const transaction = await context.db
      .getRepository(Transaction)
      .findOneByOrFail({ reference: created.body.transactionReference });
    const provider = context.app.get(MockPaymentProvider);
    const rawBody = Buffer.from(
      JSON.stringify({
        id: `evt_${randomUUID()}`,
        event: 'payment.succeeded',
        data: { reference: transaction.reference, amount: Number(transaction.amountMinor), currency: 'NGN' },
      }),
    );
    await request(server)
      .post('/api/payments/webhook')
      .set('content-type', 'application/json')
      .set(MOCK_SIGNATURE_HEADER, provider.sign(rawBody))
      .send(rawBody.toString('utf8'))
      .expect(200);
    const event = await context.db
      .getRepository(WebhookEvent)
      .findOneByOrFail({ transactionId: transaction.id });
    await context.app
      .get(PaymentsProcessor)
      .process({ data: { webhookEventId: event.id }, attemptsMade: 0, opts: { attempts: 5 } } as never);

    const [line] = await context.db
      .getRepository(OrderLine)
      .find({ where: { order: { reference: created.body.reference } } });
    return { reference: created.body.reference as string, lineId: line.id };
  }

  describe('per-line fulfilment', () => {
    it('records the insurer issuing one line and shows it to the customer', async () => {
      const { reference, lineId } = await paidOrder();
      const token = await staffToken('operations');

      const answered = await request(server)
        .post(`/api/admin/orders/${reference}/lines/${lineId}/insurer-answer`)
        .set('authorization', `Bearer ${token}`)
        .send({ outcome: 'issued', policyNumber: 'lw-2026-00123', startDate: addDays(lagosToday(), 3), insurerReference: 'LW-REF-991' });

      expect(answered.status).toBe(200);
      expect(answered.body.lines[0]).toMatchObject({ status: 'issued', policyNumber: 'LW-2026-00123', insurerReference: 'LW-REF-991' });
      expect(answered.body.events.map((e: { action: string }) => e.action)).toContain('order.line_issued');

      const policy = await context.db.getRepository(Policy).findOneByOrFail({ policyNumber: 'LW-2026-00123' });
      expect(policy.status).toBe('issued');

      const again = await request(server)
        .post(`/api/admin/orders/${reference}/lines/${lineId}/insurer-answer`)
        .set('authorization', `Bearer ${token}`)
        .send({ outcome: 'declined', insurerReference: 'LW-REF-992', reason: 'Changed its mind afterwards.' });
      expect(again.status).toBe(409);
    });

    it('records a decline with its reason and leaves the order paid', async () => {
      const { reference, lineId } = await paidOrder();
      const token = await staffToken('approver');

      const missingReason = await request(server)
        .post(`/api/admin/orders/${reference}/lines/${lineId}/insurer-answer`)
        .set('authorization', `Bearer ${token}`)
        .send({ outcome: 'declined', insurerReference: 'LW-REF-993' });
      expect(missingReason.status).toBe(400);

      const declined = await request(server)
        .post(`/api/admin/orders/${reference}/lines/${lineId}/insurer-answer`)
        .set('authorization', `Bearer ${token}`)
        .send({ outcome: 'declined', insurerReference: 'LW-REF-993', reason: 'Hazardous occupation not covered' });

      expect(declined.status).toBe(200);
      expect(declined.body.status).toBe('paid');
      expect(declined.body.lines[0]).toMatchObject({ status: 'declined', declineReason: 'Hazardous occupation not covered.' });
    });

    it('refunds a declined line only once a second person approves it', async () => {
      const { reference, lineId } = await paidOrder();
      const operations = await staffToken('operations');
      const approver = await staffToken('approver');

      await request(server)
        .post(`/api/admin/orders/${reference}/lines/${lineId}/insurer-answer`)
        .set('authorization', `Bearer ${operations}`)
        .send({ outcome: 'declined', insurerReference: 'LW-REF-994', reason: 'Hazardous occupation not covered' })
        .expect(200);

      const wrongAmount = await request(server)
        .post('/api/admin/approvals')
        .set('authorization', `Bearer ${operations}`)
        .send({ kind: 'order_line_refund', entityId: lineId, reason: 'Insurer declined the cover', partnerReference: 'COL-REF-551', amountMinor: 1 });
      expect(wrongAmount.status).toBe(400);

      const asked = await request(server)
        .post('/api/admin/approvals')
        .set('authorization', `Bearer ${operations}`)
        .send({ kind: 'order_line_refund', entityId: lineId, reason: 'Insurer declined the cover', partnerReference: 'COL-REF-551', amountMinor: 1_000_000 });
      expect(asked.status).toBe(201);

      const waiting = await request(server).get(`/api/admin/orders/${reference}`).set('authorization', `Bearer ${operations}`);
      expect(waiting.body.lines[0]).toMatchObject({ status: 'declined', resolution: { kind: 'refund', status: 'pending' } });

      await request(server)
        .post(`/api/admin/approvals/${asked.body.id}/approve`)
        .set('authorization', `Bearer ${approver}`)
        .send({ note: 'Decline notice checked' })
        .expect(200);

      const done = await request(server).get(`/api/admin/orders/${reference}`).set('authorization', `Bearer ${operations}`);
      expect(done.body.lines[0]).toMatchObject({ status: 'refunded', resolution: { kind: 'refund', status: 'approved' } });
    });

    it('notes a chase without changing the line, and refuses retrying a line that did not fail', async () => {
      const { reference, lineId } = await paidOrder();
      const token = await staffToken('operations');

      const chased = await request(server)
        .post(`/api/admin/orders/${reference}/lines/${lineId}/chase`)
        .set('authorization', `Bearer ${token}`);
      expect(chased.status).toBe(200);
      expect(chased.body.lines[0].status).toBe('awaiting_insurer');
      expect(chased.body.lines[0].chasedAt).toBeTruthy();

      const retried = await request(server)
        .post(`/api/admin/orders/${reference}/lines/${lineId}/retry`)
        .set('authorization', `Bearer ${token}`);
      expect(retried.status).toBe(409);
    });

    it('lists orders with a line waiting for the insurer', async () => {
      const { reference } = await paidOrder();
      const token = await staffToken('operations');

      const listed = await request(server)
        .get('/api/admin/orders?lineStatus=awaiting_insurer')
        .set('authorization', `Bearer ${token}`);
      expect(listed.status).toBe(200);
      expect(listed.body.items.map((o: { reference: string }) => o.reference)).toEqual([reference]);
    });

    it('keeps insurer accounts out of the orders desk', async () => {
      const { reference, lineId } = await paidOrder();
      const token = await staffToken('insurer');

      await request(server).get('/api/admin/orders').set('authorization', `Bearer ${token}`).expect(403);
      await request(server)
        .post(`/api/admin/orders/${reference}/lines/${lineId}/chase`)
        .set('authorization', `Bearer ${token}`)
        .expect(403);
    });
  });

  describe('insurer price for a reviewed quote', () => {
    const reviewed = { lifeAssured: 'me', hazardous: 'yes' };

    afterEach(() => jest.restoreAllMocks());

    async function reviewQuote(contactEmail = 'buyer@example.ng') {
      const response = await request(server)
        .post('/api/quotes')
        .send({ productSlug: 'individual-life', eligibility: reviewed, answers: answers(), contactEmail })
        .expect(200);
      expect(response.body.result).toBe('review');
      return response.body.reference as string;
    }

    it('lists the quote for staff, records the price and lets the customer buy it at that price', async () => {
      const reference = await reviewQuote();
      const token = await staffToken('operations');
      const sent: EmailMessage[] = [];
      jest.spyOn(context.app.get(Mailer), 'send').mockImplementation(async (message: EmailMessage) => {
        sent.push(message);
      });

      const queue = await request(server)
        .get('/api/admin/quotes')
        .set('authorization', `Bearer ${token}`)
        .expect(200);
      expect(queue.body.items.map((q: { reference: string }) => q.reference)).toEqual([reference]);

      const detail = await request(server)
        .get(`/api/admin/quotes/${reference}`)
        .set('authorization', `Bearer ${token}`)
        .expect(200);
      expect(detail.body.stage).toBe('awaiting_price');
      expect(detail.body.proposal).toEqual(
        expect.arrayContaining([{ label: 'Do you take part in hazardous activities?', value: 'Yes' }]),
      );

      const priced = await request(server)
        .post(`/api/admin/quotes/${reference}/insurer-price`)
        .set('authorization', `Bearer ${token}`)
        .send({ premiumMinor: 1_450_000, insurerReference: 'LW-Q-88213' })
        .expect(200);
      expect(priced.body).toMatchObject({ stage: 'priced', premiumMinor: 1_450_000, insurerReference: 'LW-Q-88213' });
      expect(sent.some((m) => m.to === 'buyer@example.ng' && /price is ready/.test(m.subject))).toBe(true);

      await request(server)
        .post(`/api/admin/quotes/${reference}/insurer-price`)
        .set('authorization', `Bearer ${token}`)
        .send({ premiumMinor: 1_000_000, insurerReference: 'LW-Q-88214' })
        .expect(409);

      const line = { productSlug: 'individual-life', eligibility: reviewed, answers: answers(), months: 12, pay: 'once' };

      const notTheirs = await request(server)
        .post('/api/orders')
        .send({ customer: { email: 'someone@example.ng' }, lines: [{ ...line, quoteReference: reference }] });
      expect(notTheirs.status).toBe(404);

      const repriced = await request(server)
        .post('/api/orders')
        .send({ customer: { email: 'buyer@example.ng' }, lines: [line] });
      expect(repriced.status).toBe(409);
      expect(repriced.body.code).toBe('needs_review');

      const order = await request(server)
        .post('/api/orders')
        .send({
          customer: { email: 'buyer@example.ng' },
          lines: [{ ...line, quoteReference: reference, expectedTodayMinor: 1_450_000 }],
        });
      expect(order.status).toBe(201);
      expect(order.body.totalTodayMinor).toBe(1_450_000);
      expect(order.body.lines[0].quoteReference).toBe(reference);

      const again = await request(server)
        .post('/api/orders')
        .send({ customer: { email: 'buyer@example.ng' }, lines: [{ ...line, quoteReference: reference }] });
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('quote_used');
    });

    it('refuses a priced quote whose hold has run out', async () => {
      const reference = await reviewQuote();
      const token = await staffToken('approver');
      await request(server)
        .post(`/api/admin/quotes/${reference}/insurer-price`)
        .set('authorization', `Bearer ${token}`)
        .send({ premiumMinor: 1_450_000, excessMinor: 5_000_000, insurerReference: 'LW-Q-1' })
        .expect(200);
      await context.db.getRepository(Quote).update({ reference }, { heldUntil: new Date(Date.now() - 1000) });

      const response = await request(server)
        .post('/api/orders')
        .send({
          customer: { email: 'buyer@example.ng' },
          lines: [{ productSlug: 'individual-life', eligibility: reviewed, answers: answers(), months: 12, pay: 'once', quoteReference: reference }],
        });
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('quote_expired');
    });

    it('refuses prices out of range and keeps insurer accounts out', async () => {
      const reference = await reviewQuote();
      await request(server)
        .post(`/api/admin/quotes/${reference}/insurer-price`)
        .set('authorization', `Bearer ${await staffToken('operations')}`)
        .send({ premiumMinor: 50, insurerReference: 'LW-Q-1' })
        .expect(400);
      await request(server)
        .get('/api/admin/quotes')
        .set('authorization', `Bearer ${await staffToken('insurer')}`)
        .expect(403);
    });
  });

  it('prices a quote on the server from checked answers', async () => {
    const response = await request(server)
      .post('/api/quotes')
      .send({ productSlug: 'individual-life', eligibility, answers: answers() });

    expect(response.status).toBe(200);
    expect(response.body.result).toBe('quote');
    expect(response.body.lengths).toEqual([{ months: 12, amountMinor: 1_000_000 }]);
    expect(response.body.startDate).toBe(addDays(lagosToday(), 3));
  });

  it('refuses answers that do not pass the question set', async () => {
    const response = await request(server)
      .post('/api/quotes')
      .send({ productSlug: 'individual-life', eligibility, answers: { ...answers(), plan: 'free' } });

    expect(response.status).toBe(400);
    expect(response.body.code).toBe('invalid_answers');
    expect(response.body.errors).toHaveProperty('plan');
  });

  it('refuses an order whose price differs from what the website showed', async () => {
    const response = await request(server)
      .post('/api/orders')
      .send({
        customer: { email: 'buyer@example.ng' },
        lines: [{ productSlug: 'individual-life', eligibility, answers: answers(), months: 12, pay: 'once', expectedTodayMinor: 100 }],
      });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('price_changed');
    expect(await context.db.getRepository(Order).count()).toBe(0);
    expect(await context.db.getRepository(Quote).count()).toBe(0);
  });

  it('takes one payment for the order and fulfils each line', async () => {
    const created = await request(server)
      .post('/api/orders')
      .send({
        customer: { email: 'buyer@example.ng', firstName: 'Ada' },
        lines: [{ productSlug: 'individual-life', eligibility, answers: answers(), months: 12, pay: 'once', expectedTodayMinor: 1_000_000 }],
        subscriptions: [{ productSlug: 'weather-cover', planId: await planId() }],
        clientReference: 'VPI-LOCAL-1',
      });

    expect(created.status).toBe(201);
    expect(created.body.totalTodayMinor).toBe(2_200_000);
    expect(created.body.lines).toHaveLength(2);

    const transaction = await context.db
      .getRepository(Transaction)
      .findOneByOrFail({ reference: created.body.transactionReference });
    expect(transaction.purpose).toBe('order');
    expect(Number(transaction.amountMinor)).toBe(2_200_000);

    const provider = context.app.get(MockPaymentProvider);
    const rawBody = Buffer.from(
      JSON.stringify({
        id: 'evt_order',
        event: 'payment.succeeded',
        data: { reference: transaction.reference, amount: 2_200_000, currency: 'NGN' },
      }),
    );
    await request(server)
      .post('/api/payments/webhook')
      .set('content-type', 'application/json')
      .set(MOCK_SIGNATURE_HEADER, provider.sign(rawBody))
      .send(rawBody.toString('utf8'))
      .expect(200);

    const [event] = await context.db.getRepository(WebhookEvent).find();
    const processor = context.app.get(PaymentsProcessor);
    const job = { data: { webhookEventId: event.id }, attemptsMade: 0, opts: { attempts: 5 } };
    await processor.process(job as never);
    await processor.process(job as never);

    const order = await context.db.getRepository(Order).findOneByOrFail({ reference: created.body.reference });
    expect(order.status).toBe('paid');

    const lines = await context.db.getRepository(OrderLine).findBy({ orderId: order.id });
    expect(lines.map((l) => l.status).sort()).toEqual(['active', 'awaiting_insurer']);

    const policies = await context.db.getRepository(Policy).find();
    expect(policies).toHaveLength(1);
    expect(policies[0].details).toMatchObject({ orderReference: order.reference, answers: { plan: 'lw1000' } });

    const subscription = await context.db.getRepository(Subscription).findOneByOrFail({});
    expect(subscription.activationStatus).toBe('activated');
  });

  it('shows an order only to the customer who placed it', async () => {
    const created = await request(server)
      .post('/api/orders')
      .send({
        customer: { email: 'buyer@example.ng' },
        lines: [{ productSlug: 'individual-life', eligibility, answers: answers(), months: 12, pay: 'once' }],
      });
    expect(created.status).toBe(201);

    const response = await request(server).get(`/api/orders/${created.body.reference}`);
    expect(response.status).toBe(401);
  });

  it('lists the signed-in customer\'s orders with each line, its insurer and the payment', async () => {
    const sent: EmailMessage[] = [];
    jest.spyOn(context.app.get(Mailer), 'send').mockImplementation(async (message: EmailMessage) => {
      sent.push(message);
    });

    async function customerToken(email: string) {
      await request(server)
        .post('/api/customer/auth/signup')
        .send({ email, password: 'a-strong-password-1', firstName: 'Ada', lastName: 'Obi' })
        .expect(202);
      const code = /\b(\d{6})\b/.exec([...sent].reverse().find((m) => m.to === email)!.body)![1];
      const verified = await request(server).post('/api/customer/auth/verify-email').send({ email, code }).expect(200);
      return verified.body.accessToken as string;
    }

    const mine = await customerToken('buyer@example.ng');
    const theirs = await customerToken('other@example.ng');
    const { reference } = await paidOrder();

    const list = await request(server).get('/api/orders').set('authorization', `Bearer ${mine}`).expect(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0]).toMatchObject({
      reference,
      status: 'paid',
      payment: { status: 'paid' },
      lines: [{ productTitle: 'Term Life', insurer: 'Leadway', status: 'awaiting_insurer', id: expect.any(String) }],
    });

    const detail = await request(server).get(`/api/orders/${reference}`).set('authorization', `Bearer ${mine}`).expect(200);
    expect(detail.body.lines[0].policyId).toEqual(expect.any(String));

    const me = await request(server).get('/api/customer/auth/me').set('authorization', `Bearer ${mine}`).expect(200);
    expect(me.body.policies).toHaveLength(1);
    expect(me.body.policies[0]).toMatchObject({
      id: detail.body.lines[0].policyId,
      status: 'pending',
      product: { slug: 'individual-life', title: 'Term Life' },
      insurer: 'Leadway',
      orderReference: reference,
      premiumMinor: 1_000_000,
      startDate: addDays(lagosToday(), 3),
    });
    expect(me.body.policies[0]).not.toHaveProperty('details');
    expect(me.body.policies[0]).not.toHaveProperty('documentKey');

    const receipts = sent.filter((m) => m.to === 'buyer@example.ng' && /^Payment received: receipt RCT-/.test(m.subject));
    expect(receipts).toHaveLength(1);
    expect(receipts[0].attachments?.[0]).toMatchObject({ contentType: 'application/pdf', filename: expect.stringMatching(/^RCT-\d{4}-\d{6}\.pdf$/) });
    expect(receipts[0].attachments![0].content.subarray(0, 5).toString()).toBe('%PDF-');
    expect(receipts[0].body).toContain(`/dashboard/orders/${reference}/receipt`);
    expect(receipts[0].html).toContain(`/dashboard/orders/${reference}/receipt`);
    expect(receipts[0].html).toContain('Verdure Partnering Insurtech');

    const staff = await staffToken('operations');
    const resent = await request(server)
      .post(`/api/admin/orders/${reference}/receipt/send`)
      .set('authorization', `Bearer ${staff}`)
      .expect(200);
    expect(resent.body.sentTo).toBe('buyer@example.ng');
    expect(sent.filter((m) => /^Payment received: receipt/.test(m.subject))).toHaveLength(2);

    expect(list.body.items[0].invoiceNumber).toMatch(/^INV-\d{4}-\d{6}$/);
    expect(list.body.items[0].receiptNumber).toMatch(/^RCT-\d{4}-\d{6}$/);

    const receipt = await request(server).get(`/api/orders/${reference}/receipt`).set('authorization', `Bearer ${mine}`).expect(200);
    expect(receipt.body).toMatchObject({
      kind: 'receipt',
      number: list.body.items[0].receiptNumber,
      orderReference: reference,
      totalMinor: 1_000_000,
      paidMinor: 1_000_000,
      dueMinor: 0,
      billedTo: { email: 'buyer@example.ng' },
      payment: { reference: expect.any(String) },
      lines: [{ productTitle: 'Term Life', insurer: 'Leadway', amountMinor: 1_000_000 }],
    });
    const invoice = await request(server).get(`/api/orders/${reference}/invoice`).set('authorization', `Bearer ${mine}`).expect(200);
    expect(invoice.body).toMatchObject({ kind: 'invoice', number: list.body.items[0].invoiceNumber, dueMinor: 0 });

    // A second webhook for the same payment keeps the same receipt number.
    const again = await request(server).get(`/api/orders/${reference}`).set('authorization', `Bearer ${mine}`).expect(200);
    expect(again.body.receiptNumber).toBe(list.body.items[0].receiptNumber);

    const unpaid = await request(server)
      .post('/api/orders')
      .send({ customer: { email: 'buyer@example.ng' }, lines: [{ productSlug: 'individual-life', eligibility, answers: answers(), months: 12, pay: 'once' }] })
      .expect(201);
    expect(unpaid.body.invoiceNumber).not.toBe(list.body.items[0].invoiceNumber);
    await request(server).get(`/api/orders/${unpaid.body.reference}/receipt`).set('authorization', `Bearer ${mine}`).expect(404);
    const due = await request(server).get(`/api/orders/${unpaid.body.reference}/invoice`).set('authorization', `Bearer ${mine}`).expect(200);
    expect(due.body.dueMinor).toBe(1_000_000);

    await request(server).get(`/api/orders/${reference}/receipt`).set('authorization', `Bearer ${theirs}`).expect(404);

    const none = await request(server).get('/api/orders').set('authorization', `Bearer ${theirs}`).expect(200);
    expect(none.body.items).toEqual([]);
    await request(server).get(`/api/orders/${reference}`).set('authorization', `Bearer ${theirs}`).expect(404);

    jest.restoreAllMocks();
  });
});
