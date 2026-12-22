import request from 'supertest';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { AdminRole } from '@vpi/shared';
import { Policy, PolicyDocument } from '../src/db/entities';
import { Mailer, type EmailMessage } from '../src/integrations/notifications/notification.interfaces';
import { createTestApp, resetDatabase, seedAdmin, type TestContext } from './helpers/app';
import { bearer, login } from './helpers/auth';
import { seedIssuedPolicy } from './helpers/fixtures';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');

describe('Policy documents', () => {
  let context: TestContext;
  let server: Server;
  let sent: EmailMessage[];

  beforeAll(async () => {
    context = await createTestApp();
    server = context.app.getHttpServer() as Server;
    jest.spyOn(context.app.get(Mailer), 'send').mockImplementation(async (message: EmailMessage) => {
      sent.push(message);
    });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await context.close();
  });

  beforeEach(async () => {
    sent = [];
    await resetDatabase(context.db);
  });

  async function staffToken(role: AdminRole) {
    const email = `${role.replace('_', '-')}-${randomUUID().slice(0, 6)}@verdure.ng`;
    await seedAdmin(context.db, role, email);
    return (await login(server, email)).accessToken;
  }

  async function customerToken(email: string) {
    await request(server)
      .post('/api/customer/auth/signup')
      .send({ email, password: 'a-strong-password-1', firstName: 'Ada', lastName: 'Obi' })
      .expect(202);
    const code = /\b(\d{6})\b/.exec([...sent].reverse().find((m) => m.to === email)!.body)![1];
    const verified = await request(server).post('/api/customer/auth/verify-email').send({ email, code }).expect(200);
    return verified.body.accessToken as string;
  }

  const upload = (token: string, policyId: string, file: Buffer, name: string, type: string, kind = 'schedule') =>
    request(server)
      .post(`/api/admin/policies/${policyId}/documents`)
      .set(bearer(token))
      .field('kind', kind)
      .attach('file', file, { filename: name, contentType: type });

  it('stores a document privately, tells the holder and lets only them download it', async () => {
    const { customer, policy } = await seedIssuedPolicy(context.db);
    const staff = await staffToken('operations');

    const added = await upload(staff, policy.id, PDF, 'schedule.pdf', 'application/pdf').expect(201);
    expect(added.body).toMatchObject({ kind: 'schedule', name: 'Policy schedule', contentType: 'application/pdf', sizeBytes: PDF.length });
    expect(sent.some((m) => m.to === customer.email && /Policy schedule/.test(m.subject))).toBe(true);

    const stored = await context.db.getRepository(PolicyDocument).findOneByOrFail({ id: added.body.id });
    expect(stored.storageKey.startsWith(`policies/${policy.id}/`)).toBe(true);
    expect(added.body).not.toHaveProperty('storageKey');

    const holder = await customerToken(customer.email);
    const me = await request(server).get('/api/customer/auth/me').set(bearer(holder)).expect(200);
    expect(me.body.policies[0].documents).toEqual([expect.objectContaining({ id: added.body.id, name: 'Policy schedule' })]);

    const file = await request(server)
      .get(`/api/customer/policies/${policy.id}/documents/${added.body.id}`)
      .set(bearer(holder))
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(file.headers['content-type']).toMatch(/application\/pdf/);
    expect(file.headers['cache-control']).toBe('private, no-store');
    expect(file.headers['content-disposition']).toMatch(/^attachment;/);
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);

    const other = await customerToken('someone-else@example.ng');
    await request(server)
      .get(`/api/customer/policies/${policy.id}/documents/${added.body.id}`)
      .set(bearer(other))
      .expect(404);
    await request(server).get(`/api/customer/policies/${policy.id}/documents/${added.body.id}`).expect(401);
  });

  it('refuses files that are not really PDFs or images, and policies the insurer has not issued', async () => {
    const { policy } = await seedIssuedPolicy(context.db);
    const staff = await staffToken('operations');

    await upload(staff, policy.id, Buffer.from('<script>alert(1)</script>'), 'x.pdf', 'application/pdf').expect(400);
    await upload(staff, policy.id, PDF, 'x.html', 'text/html').expect(400);

    await context.db.getRepository(Policy).update({ id: policy.id }, { status: 'pending' });
    await upload(staff, policy.id, PDF, 'schedule.pdf', 'application/pdf').expect(409);
  });

  it('lets staff remove a document, and keeps insurer accounts out', async () => {
    const { policy } = await seedIssuedPolicy(context.db);
    const staff = await staffToken('approver');
    const added = await upload(staff, policy.id, PDF, 'certificate.pdf', 'application/pdf', 'certificate').expect(201);

    await request(server).delete(`/api/admin/policies/${policy.id}/documents/${added.body.id}`).set(bearer(staff)).expect(204);
    const list = await request(server).get(`/api/admin/policies/${policy.id}/documents`).set(bearer(staff)).expect(200);
    expect(list.body).toEqual([]);

    const insurer = await staffToken('insurer');
    await request(server).get(`/api/admin/policies/${policy.id}/documents`).set(bearer(insurer)).expect(403);
  });
});
