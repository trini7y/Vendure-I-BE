import request from 'supertest';
import type { Server } from 'node:http';
import { Claim, Customer, CustomerEmailVerification } from '../src/db/entities';
import { Mailer, type EmailMessage } from '../src/integrations/notifications/notification.interfaces';
import { createTestApp, resetDatabase, type TestContext } from './helpers/app';
import { bearer } from './helpers/auth';
import { seedIssuedPolicy, seedPolicyPurchase } from './helpers/fixtures';

describe('Customer authentication', () => {
  let context: TestContext;
  let server: Server;
  let sent: EmailMessage[];

  beforeAll(async () => {
    context = await createTestApp();
    server = context.app.getHttpServer() as Server;
    const mailer = context.app.get(Mailer);
    jest.spyOn(mailer, 'send').mockImplementation((message: EmailMessage) => {
      sent.push(message);
      return Promise.resolve();
    });
  });

  afterAll(async () => {
    await context.close();
  });

  beforeEach(async () => {
    sent = [];
    await resetDatabase(context.db);
  });

  const post = (path: string) => request(server).post(`/api/customer/auth${path}`);

  const signupBody = (email: string, password = 'a-strong-password-1') => ({
    email,
    password,
    firstName: 'Ada',
    lastName: 'Obi',
  });

  function lastCodeFor(email: string): string {
    const message = [...sent].reverse().find((m) => m.to === email);
    const match = message ? /\b(\d{6})\b/.exec(message.body) : null;
    if (!match) throw new Error(`No code was emailed to ${email}`);
    return match[1];
  }

  async function signUpAndVerify(email: string, password = 'a-strong-password-1') {
    await post('/signup').send(signupBody(email, password)).expect(202);
    const response = await post('/verify-email')
      .send({ email, code: lastCodeFor(email) })
      .expect(200);
    return response.body as { accessToken: string; customer: { id: string } };
  }

  describe('signup', () => {
    it('does not sign anyone in until the emailed code is entered', async () => {
      const response = await post('/signup').send(signupBody('new@example.ng')).expect(202);

      expect(response.body).toEqual({ verificationRequired: true, email: 'new@example.ng' });
      expect(response.body.accessToken).toBeUndefined();
      expect(sent).toHaveLength(1);

      await post('/login')
        .send({ email: 'new@example.ng', password: 'a-strong-password-1' })
        .expect(401);
    });

    it('issues a session once the code is confirmed', async () => {
      const session = await signUpAndVerify('new@example.ng');

      expect(session.accessToken).toEqual(expect.any(String));

      const me = await request(server)
        .get('/api/customer/auth/me')
        .set(bearer(session.accessToken))
        .expect(200);
      expect(me.body.customer.email).toBe('new@example.ng');
      expect(me.body.customer.emailVerifiedAt).toEqual(expect.any(String));
    });

    it('does not hand a guest buyer\'s records to someone who only knows the email', async () => {
      const { customer } = await seedPolicyPurchase(context.db);

      await post('/signup').send(signupBody(customer.email, 'attacker-password-1')).expect(202);

      await post('/login')
        .send({ email: customer.email, password: 'attacker-password-1' })
        .expect(401);

      const stored = await context.db.getRepository(Customer).findOneByOrFail({ id: customer.id });
      expect(stored.passwordHash).toBeNull();
      expect(stored.emailVerifiedAt).toBeNull();
    });

    it('rejects a wrong code and locks the code after five attempts', async () => {
      await post('/signup').send(signupBody('new@example.ng')).expect(202);
      const code = lastCodeFor('new@example.ng');
      const wrong = code === '000000' ? '111111' : '000000';

      for (let attempt = 0; attempt < 5; attempt += 1) {
        await post('/verify-email').send({ email: 'new@example.ng', code: wrong }).expect(400);
      }

      await post('/verify-email').send({ email: 'new@example.ng', code }).expect(400);
    });

    it('does not accept a code twice', async () => {
      await post('/signup').send(signupBody('new@example.ng')).expect(202);
      const code = lastCodeFor('new@example.ng');

      await post('/verify-email').send({ email: 'new@example.ng', code }).expect(200);
      await post('/verify-email').send({ email: 'new@example.ng', code }).expect(400);
    });

    it('refuses to sign up over a verified account', async () => {
      await signUpAndVerify('new@example.ng');
      await post('/signup').send(signupBody('new@example.ng')).expect(409);
    });

    it('stores only a digest of the code', async () => {
      await post('/signup').send(signupBody('new@example.ng')).expect(202);
      const code = lastCodeFor('new@example.ng');
      const [row] = await context.db.getRepository(CustomerEmailVerification).find();

      expect(row.codeHash).not.toContain(code);
      expect(row.pendingPasswordHash).not.toContain('a-strong-password-1');
    });
  });

  describe('login', () => {
    it('sends a fresh code instead of a session when the email is unverified', async () => {
      await post('/signup').send(signupBody('new@example.ng')).expect(202);
      await post('/verify-email')
        .send({ email: 'new@example.ng', code: lastCodeFor('new@example.ng') })
        .expect(200);
      await context.db
        .getRepository(Customer)
        .update({ email: 'new@example.ng' }, { emailVerifiedAt: null });
      sent = [];

      const response = await post('/login')
        .send({ email: 'new@example.ng', password: 'a-strong-password-1' })
        .expect(403);

      expect(response.body.code).toBe('email_unverified');
      expect(sent).toHaveLength(1);
    });
  });

  describe('sessions', () => {
    it('ends every session on logout', async () => {
      const session = await signUpAndVerify('new@example.ng');
      const second = await post('/login')
        .send({ email: 'new@example.ng', password: 'a-strong-password-1' })
        .expect(200);

      await post('/logout').set(bearer(session.accessToken)).expect(204);

      for (const token of [session.accessToken, second.body.accessToken as string]) {
        await request(server).get('/api/customer/auth/me').set(bearer(token)).expect(401);
      }
    });

    it('rejects a customer token on admin routes', async () => {
      const session = await signUpAndVerify('new@example.ng');
      await request(server).get('/api/admin/auth/me').set(bearer(session.accessToken)).expect(401);
    });
  });

  describe('claims', () => {
    it('does not attach a claim to a customer by the email typed into the form', async () => {
      const session = await signUpAndVerify('new@example.ng');

      await request(server)
        .post('/api/claims')
        .send({
          policyNumber: 'NOT-A-REAL-POLICY',
          description: 'Someone else filed this against me',
          claimantEmail: 'new@example.ng',
        })
        .expect(201);

      const [claim] = await context.db.getRepository(Claim).find();
      expect(claim.customerId).toBeNull();

      const me = await request(server)
        .get('/api/customer/auth/me')
        .set(bearer(session.accessToken))
        .expect(200);
      expect(me.body.claims).toHaveLength(0);
    });

    it('still links a claim made against a real policy', async () => {
      const { customer, policy } = await seedIssuedPolicy(context.db);

      await request(server)
        .post('/api/claims')
        .send({ policyNumber: policy.policyNumber, description: 'A genuine claim on my policy' })
        .expect(201);

      const [claim] = await context.db.getRepository(Claim).find();
      expect(claim.customerId).toBe(customer.id);
    });
  });
});
