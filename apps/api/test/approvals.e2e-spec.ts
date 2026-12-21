import request from 'supertest';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { AdminRole } from '@vpi/shared';
import { ApprovalRequest, Product } from '../src/db/entities';
import { createTestApp, resetDatabase, seedAdmin, type TestContext } from './helpers/app';
import { login } from './helpers/auth';

describe('Second-approver queue', () => {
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
  });

  async function staffToken(role: AdminRole) {
    const email = `${role.replace('_', '-')}-${randomUUID().slice(0, 6)}@verdure.ng`;
    await seedAdmin(context.db, role, email);
    return (await login(server, email)).accessToken;
  }

  function seedProduct(status: 'draft' | 'published', priceMinor = 4_500_000) {
    return context.db.getRepository(Product).save({
      slug: `cover-${randomUUID().slice(0, 8)}`,
      title: 'Shop Cover',
      fulfilmentType: 'one_off_policy' as const,
      shortDescription: 'Cover for a small shop.',
      status,
      publishedAt: status === 'published' ? new Date() : null,
      currency: 'NGN' as const,
      priceMinor,
    });
  }

  const ask = (token: string, body: Record<string, unknown>) =>
    request(server).post('/api/admin/approvals').set('authorization', `Bearer ${token}`).send(body);
  const decide = (token: string, id: string, action: 'approve' | 'reject', note = 'Checked against the insurer letter') =>
    request(server).post(`/api/admin/approvals/${id}/${action}`).set('authorization', `Bearer ${token}`).send({ note });

  it('changes a live price only once a second person approves it', async () => {
    const product = await seedProduct('published');
    const operations = await staffToken('operations');
    const approver = await staffToken('approver');

    const asked = await ask(operations, {
      kind: 'product_update',
      entityId: product.id,
      reason: 'The insurer raised the premium from January',
      changes: { priceMinor: 5_000_000 },
    });

    expect(asked.status).toBe(201);
    expect(asked.body).toMatchObject({ status: 'pending', title: 'Change a product', before: 'Price: NGN 45,000', after: 'Price: NGN 50,000' });
    expect((await context.db.getRepository(Product).findOneByOrFail({ id: product.id })).priceMinor).toBe(4_500_000);

    const own = await decide(operations, asked.body.id, 'approve');
    expect(own.status).toBe(403);

    const approved = await decide(approver, asked.body.id, 'approve');
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('approved');
    expect(approved.body.appliedAt).toBeTruthy();
    expect((await context.db.getRepository(Product).findOneByOrFail({ id: product.id })).priceMinor).toBe(5_000_000);

    const again = await decide(approver, asked.body.id, 'reject');
    expect(again.status).toBe(409);
  });

  it('never lets anyone approve their own request, super admins included', async () => {
    const product = await seedProduct('draft');
    const approver = await staffToken('approver');

    const asked = await ask(approver, { kind: 'product_publish', entityId: product.id, reason: 'Signed off by the insurer this week' });
    expect(asked.status).toBe(201);
    expect(asked.body.status).toBe('pending');

    expect((await decide(approver, asked.body.id, 'approve')).status).toBe(403);
  });

  it("applies a super admin's own request at once", async () => {
    const product = await seedProduct('draft');
    const superAdmin = await staffToken('super_admin');

    const asked = await ask(superAdmin, { kind: 'product_publish', entityId: product.id, reason: 'Signed off by the insurer this week' });

    expect(asked.status).toBe(201);
    expect(asked.body).toMatchObject({ status: 'approved', decisionNote: 'Applied directly by a super admin.' });
    expect((await context.db.getRepository(Product).findOneByOrFail({ id: product.id })).status).toBe('published');
  });

  it('keeps one waiting request per product, and lets the requester withdraw it', async () => {
    const product = await seedProduct('published');
    const operations = await staffToken('operations');

    const first = await ask(operations, { kind: 'product_unpublish', entityId: product.id, reason: 'The insurer paused new sales' });
    expect(first.status).toBe(201);

    const second = await ask(operations, { kind: 'product_archive', entityId: product.id, reason: 'The insurer stopped this product' });
    expect(second.status).toBe(409);

    const withdrawn = await request(server)
      .post(`/api/admin/approvals/${first.body.id}/cancel`)
      .set('authorization', `Bearer ${operations}`);
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.status).toBe('cancelled');

    expect((await ask(operations, { kind: 'product_archive', entityId: product.id, reason: 'The insurer stopped this product' })).status).toBe(201);
  });

  it('leaves the request waiting when the change can no longer be made', async () => {
    const product = await seedProduct('draft');
    await context.db.getRepository(Product).update({ id: product.id }, { shortDescription: '' });
    const operations = await staffToken('operations');
    const approver = await staffToken('approver');

    const asked = await ask(operations, { kind: 'product_publish', entityId: product.id, reason: 'Signed off by the insurer this week' });
    const approved = await decide(approver, asked.body.id, 'approve');

    expect(approved.status).toBe(409);
    const row = await context.db.getRepository(ApprovalRequest).findOneByOrFail({ id: asked.body.id });
    expect(row.status).toBe('pending');
    expect(row.decidedById).toBeNull();
  });

  it('refuses a rejection without a comment, and keeps insurers out', async () => {
    const product = await seedProduct('draft');
    const operations = await staffToken('operations');
    const approver = await staffToken('approver');
    const insurer = await staffToken('insurer');

    const asked = await ask(operations, { kind: 'product_publish', entityId: product.id, reason: 'Signed off by the insurer this week' });
    expect((await decide(approver, asked.body.id, 'reject', '')).status).toBe(400);
    expect((await decide(approver, asked.body.id, 'reject', 'Wait for the final wording')).body.status).toBe('rejected');

    await request(server).get('/api/admin/approvals').set('authorization', `Bearer ${insurer}`).expect(403);
  });
});
