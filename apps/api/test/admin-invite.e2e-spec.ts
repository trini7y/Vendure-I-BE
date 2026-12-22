import request from 'supertest';
import type { Server } from 'node:http';
import { Mailer, type EmailMessage } from '../src/integrations/notifications/notification.interfaces';
import { createTestApp, resetDatabase, seedAdmin, type TestContext } from './helpers/app';
import { bearer, login } from './helpers/auth';

describe('Admin invites', () => {
  let context: TestContext;
  let server: Server;
  let sent: EmailMessage[];
  let owner: string;

  beforeAll(async () => {
    context = await createTestApp();
    server = context.app.getHttpServer() as Server;
    jest.spyOn(context.app.get(Mailer), 'send').mockImplementation((message: EmailMessage) => {
      sent.push(message);
      return Promise.resolve();
    });
  });

  afterAll(async () => {
    await context.close();
  });

  beforeEach(async () => {
    await resetDatabase(context.db);
    sent = [];
    await seedAdmin(context.db, 'super_admin');
    owner = (await login(server)).accessToken;
  });

  const inviteToken = (email: string): string => {
    const message = [...sent].reverse().find((m) => m.to === email);
    const match = message?.body.match(/token=([^\s]+)/);
    if (!match) throw new Error(`No invite was sent to ${email}`);
    return decodeURIComponent(match[1]);
  };

  const invite = (email: string, token = owner) =>
    request(server).post('/api/admin/users/invite').set(bearer(token)).send({ email, role: 'operations' });

  it('emails a one-time link and keeps the account locked until it is used', async () => {
    const response = await invite('new@verdure.test').expect(201);
    expect(response.body).toMatchObject({ email: 'new@verdure.test', invitePending: true, twoFactorEnabled: false });

    const token = inviteToken('new@verdure.test');
    expect(JSON.stringify(response.body)).not.toContain(token.split('.')[1]);

    await request(server)
      .post('/api/admin/users/invite/accept')
      .send({ token, password: 'a-brand-new-password-1', name: 'New Person' })
      .expect(204);

    const first = await request(server)
      .post('/api/admin/auth/login')
      .send({ email: 'new@verdure.test', password: 'a-brand-new-password-1' })
      .expect(200);
    expect(first.body.admin).toMatchObject({ name: 'New Person', twoFactorEnabled: false });

    await request(server)
      .post('/api/admin/users/invite/accept')
      .send({ token, password: 'another-password-123' })
      .expect(401);
  });

  it('refuses a tampered link', async () => {
    await invite('new@verdure.test').expect(201);
    const [id] = inviteToken('new@verdure.test').split('.');

    await request(server)
      .post('/api/admin/users/invite/accept')
      .send({ token: `${id}.${'x'.repeat(43)}`, password: 'a-brand-new-password-1' })
      .expect(401);
  });

  it('a resent invite replaces the old link', async () => {
    const created = await invite('new@verdure.test').expect(201);
    const old = inviteToken('new@verdure.test');

    await request(server)
      .post(`/api/admin/users/${created.body.id as string}/invite/resend`)
      .set(bearer(owner))
      .expect(200);

    await request(server)
      .post('/api/admin/users/invite/accept')
      .send({ token: old, password: 'a-brand-new-password-1' })
      .expect(401);

    await request(server)
      .post('/api/admin/users/invite/accept')
      .send({ token: inviteToken('new@verdure.test'), password: 'a-brand-new-password-1' })
      .expect(204);
  });

  it('only a super admin can invite', async () => {
    await seedAdmin(context.db, 'approver', 'approver@verdure.test');
    const approver = (await login(server, 'approver@verdure.test')).accessToken;

    await invite('new@verdure.test', approver).expect(403);
  });

  it('an insurer invite needs a partner', async () => {
    await request(server)
      .post('/api/admin/users/invite')
      .set(bearer(owner))
      .send({ email: 'partner@insurer.test', role: 'insurer' })
      .expect(400);
  });
});
