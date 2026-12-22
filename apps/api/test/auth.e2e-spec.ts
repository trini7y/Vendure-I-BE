import request from 'supertest';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { AdminUser } from '../src/db/entities';
import { REFRESH_COOKIE } from '../src/modules/auth/auth.cookies';
import { createTestApp, resetDatabase, seedAdmin, TEST_ADMIN, type TestContext } from './helpers/app';
import { totpAt, currentTimeStep, base32Decode } from '../src/common/security/totp';
import { bearer, login, readRefreshCookie, refreshCookieAttributes, totpCode } from './helpers/auth';

describe('Admin authentication', () => {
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
    await seedAdmin(context.db, 'super_admin');
  });

  const post = (path: string) => request(server).post(`/api/admin/auth${path}`);

  async function passwordStep(email = TEST_ADMIN.email): Promise<string> {
    const response = await post('/login')
      .send({ email, password: TEST_ADMIN.password })
      .expect(200);
    return response.body.challengeToken as string;
  }

  async function signInFully(email = TEST_ADMIN.email): Promise<request.Response> {
    const challengeToken = await passwordStep(email);
    return post('/login/two-factor').send({ challengeToken, code: totpCode() }).expect(200);
  }

  describe('login', () => {
    it('returns an access token and the admin, and never the refresh token', async () => {
      const response = await signInFully();

      expect(response.body.accessToken).toEqual(expect.any(String));
      expect(response.body.admin).toMatchObject({ email: TEST_ADMIN.email, role: 'super_admin' });

      expect(JSON.stringify(response.body)).not.toContain(readRefreshCookie(response));
      expect(response.body.refreshToken).toBeUndefined();
    });

    it('sets the refresh cookie httpOnly and scoped to the auth routes', async () => {
      const response = await signInFully();

      const cookie = refreshCookieAttributes(response);

      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('Path=/api/admin/auth');
      expect(cookie).toMatch(/SameSite=Lax/i);
    });

    it('never returns the password hash', async () => {
      const response = await post('/login')
        .send({ email: TEST_ADMIN.email, password: TEST_ADMIN.password })
        .expect(200);

      expect(JSON.stringify(response.body)).not.toMatch(/argon2|passwordHash|password_hash/i);
    });

    it('accepts the email in any case', async () => {
      await post('/login')
        .send({ email: TEST_ADMIN.email.toUpperCase(), password: TEST_ADMIN.password })
        .expect(200);
    });

    it('rejects a wrong password', async () => {
      await post('/login')
        .send({ email: TEST_ADMIN.email, password: 'not-the-password' })
        .expect(401);
    });

    it('gives the same answer for an unknown email as for a wrong password', async () => {
      const unknown = await post('/login')
        .send({ email: 'nobody@verdure.ng', password: 'not-the-password' })
        .expect(401);

      const wrong = await post('/login')
        .send({ email: TEST_ADMIN.email, password: 'not-the-password' })
        .expect(401);

      expect(unknown.body.message).toBe(wrong.body.message);
    });

    it('does not reveal that an account exists but is deactivated, before the password is right', async () => {
      await context.db
        .getRepository(AdminUser)
        .update({ email: TEST_ADMIN.email }, { isActive: false });

      const wrongPassword = await post('/login')
        .send({ email: TEST_ADMIN.email, password: 'not-the-password' })
        .expect(401);

      const rightPassword = await post('/login')
        .send({ email: TEST_ADMIN.email, password: TEST_ADMIN.password })
        .expect(401);

      expect(wrongPassword.body.message).not.toMatch(/deactivated/i);
      expect(rightPassword.body.message).toMatch(/deactivated/i);
    });

    it('rejects a malformed request', async () => {
      await post('/login').send({ email: 'not-an-email', password: 'x' }).expect(400);
      await post('/login').send({ email: TEST_ADMIN.email }).expect(400);
      await post('/login').send({}).expect(400);
    });
  });

  describe('the access token', () => {
    it('admits a valid token', async () => {
      const session = await login(server);

      const response = await request(server)
        .get('/api/admin/auth/me')
        .set(bearer(session.accessToken))
        .expect(200);

      expect(response.body).toMatchObject({ email: TEST_ADMIN.email, role: 'super_admin' });
    });

    it('rejects a missing, malformed or wrongly-schemed token', async () => {
      await request(server).get('/api/admin/auth/me').expect(401);
      await request(server).get('/api/admin/auth/me').set(bearer('not.a.jwt')).expect(401);

      const session = await login(server);
      await request(server)
        .get('/api/admin/auth/me')
        .set({ authorization: `Basic ${session.accessToken}` })
        .expect(401);
      await request(server)
        .get('/api/admin/auth/me')
        .set({ authorization: session.accessToken })
        .expect(401);
    });

    it('rejects a token signed with the wrong secret', async () => {
      const forged =
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
        'eyJzdWIiOiIwMDAwMDAwMC0wMDAwLTQwMDAtODAwMC0wMDAwMDAwMDAwMDAiLCJyb2xlIjoic3VwZXJfYWRtaW4ifQ.' +
        'ZmFrZXNpZ25hdHVyZQ';

      await request(server).get('/api/admin/auth/me').set(bearer(forged)).expect(401);
    });

    it('stops working the moment the account is deactivated', async () => {
      const session = await login(server);

      await request(server).get('/api/admin/auth/me').set(bearer(session.accessToken)).expect(200);

      await context.db
        .getRepository(AdminUser)
        .update({ id: session.adminId }, { isActive: false });

      await request(server).get('/api/admin/auth/me').set(bearer(session.accessToken)).expect(401);
    });

    it('reflects a role change without waiting for expiry', async () => {
      await seedAdmin(context.db, 'approver', 'demoted@verdure.test');
      const session = await login(server, 'demoted@verdure.test');
      const approve = `/api/admin/approvals/${randomUUID()}/approve`;

      // Approving is for approvers only: past the role check, the made-up request is simply not found.
      await request(server).post(approve).set(bearer(session.accessToken)).send({ note: 'Role check probe' }).expect(404);

      await context.db
        .getRepository(AdminUser)
        .update({ id: session.adminId }, { role: 'operations' });

      await request(server).post(approve).set(bearer(session.accessToken)).send({ note: 'Role check probe' }).expect(403);
    });
  });

  describe('two-step verification', () => {
    it('answers the password step with a challenge only', async () => {
      const response = await post('/login')
        .send({ email: TEST_ADMIN.email, password: TEST_ADMIN.password })
        .expect(200);

      expect(response.body).toEqual({ twoFactorRequired: true, challengeToken: expect.any(String) });
      expect(response.headers['set-cookie']).toBeUndefined();
    });

    it('does not accept the challenge token as an access token', async () => {
      const challengeToken = await passwordStep();

      await request(server).get('/api/admin/auth/me').set(bearer(challengeToken)).expect(401);
    });

    it('rejects a wrong code', async () => {
      const challengeToken = await passwordStep();
      const wrong = totpCode() === '000000' ? '111111' : '000000';

      await post('/login/two-factor').send({ challengeToken, code: wrong }).expect(401);
    });

    it('refuses to reuse a code that was already accepted', async () => {
      const code = totpCode();

      const firstChallenge = await passwordStep();
      await post('/login/two-factor').send({ challengeToken: firstChallenge, code }).expect(200);

      const secondChallenge = await passwordStep();
      await post('/login/two-factor').send({ challengeToken: secondChallenge, code }).expect(401);
    });

    it('keeps an admin without it out of the console until they set it up', async () => {
      await seedAdmin(context.db, 'operations', 'fresh@verdure.test', { twoFactor: false });

      const first = await post('/login')
        .send({ email: 'fresh@verdure.test', password: TEST_ADMIN.password })
        .expect(200);
      const token = first.body.accessToken as string;

      const blocked = await request(server)
        .get('/api/admin/products')
        .set(bearer(token))
        .expect(403);
      expect(blocked.body.code).toBe('two_factor_required');

      const setup = await post('/two-factor/setup').set(bearer(token)).send({}).expect(200);
      const secret = setup.body.secret as string;
      expect(base32Decode(secret).length).toBeGreaterThanOrEqual(20);

      const enabled = await post('/two-factor/enable')
        .set(bearer(token))
        .send({ code: totpAt(secret, currentTimeStep()) })
        .expect(200);
      const recoveryCodes = enabled.body.recoveryCodes as string[];
      expect(recoveryCodes).toHaveLength(10);

      const challengeToken = await passwordStep('fresh@verdure.test');
      const session = await post('/login/two-factor')
        .send({ challengeToken, code: recoveryCodes[0] })
        .expect(200);

      await request(server)
        .get('/api/admin/products')
        .set(bearer(session.body.accessToken as string))
        .expect(200);

      const again = await passwordStep('fresh@verdure.test');
      await post('/login/two-factor')
        .send({ challengeToken: again, code: recoveryCodes[0] })
        .expect(401);
    });

    it('lets only a super admin reset someone else', async () => {
      const operatorId = await seedAdmin(context.db, 'operations', 'ops@verdure.test');
      const operator = await login(server, 'ops@verdure.test');
      const owner = await login(server);

      await request(server)
        .post(`/api/admin/users/${owner.adminId}/two-factor/reset`)
        .set(bearer(operator.accessToken))
        .expect(403);

      const reset = await request(server)
        .post(`/api/admin/users/${operatorId}/two-factor/reset`)
        .set(bearer(owner.accessToken))
        .expect(200);
      expect(reset.body.twoFactorEnabled).toBe(false);

      await post('/refresh').send({ refreshToken: operator.refreshToken }).expect(401);
    });
  });

  describe('refresh', () => {
    it('rotates the token and issues a new access token', async () => {
      const session = await login(server);

      const response = await post('/refresh')
        .set('cookie', `${REFRESH_COOKIE}=${session.refreshToken}`)
        .send({})
        .expect(200);

      expect(response.body.accessToken).toEqual(expect.any(String));
      expect(readRefreshCookie(response)).not.toBe(session.refreshToken);
    });

    it('accepts the token in the body, for clients that cannot use cookies', async () => {
      const session = await login(server);

      await post('/refresh').send({ refreshToken: session.refreshToken }).expect(200);
    });

    it('rejects a refresh with no token at all', async () => {
      await post('/refresh').send({}).expect(401);
    });

    it('rejects an unknown token', async () => {
      await post('/refresh').send({ refreshToken: 'nope-not-a-real-token' }).expect(401);
    });

    it('rejects a token that has already been exchanged', async () => {
      const session = await login(server);

      await post('/refresh').send({ refreshToken: session.refreshToken }).expect(200);
      await post('/refresh').send({ refreshToken: session.refreshToken }).expect(401);
    });

    it('treats reuse as a leak and revokes every session for that admin', async () => {
      const session = await login(server);

      const rotated = await post('/refresh').send({ refreshToken: session.refreshToken }).expect(200);
      const current = readRefreshCookie(rotated);

      await post('/refresh').send({ refreshToken: session.refreshToken }).expect(401);

      await post('/refresh').send({ refreshToken: current }).expect(401);
    });

    it('stops refreshing once the account is deactivated', async () => {
      const session = await login(server);

      await context.db
        .getRepository(AdminUser)
        .update({ id: session.adminId }, { isActive: false });

      await post('/refresh').send({ refreshToken: session.refreshToken }).expect(401);
    });
  });

  describe('logout', () => {
    it('revokes the presented token and clears the cookie', async () => {
      const session = await login(server);

      const response = await post('/logout')
        .send({ refreshToken: session.refreshToken })
        .expect(204);

      expect(refreshCookieAttributes(response)).toMatch(/vpi_refresh_token=;|Expires=Thu, 01 Jan 1970/);

      await post('/refresh').send({ refreshToken: session.refreshToken }).expect(401);
    });

    it('is harmless when called with no token', async () => {
      await post('/logout').send({}).expect(204);
    });

    it('logout-all revokes every session, not just the one presented', async () => {
      const first = await login(server);
      const second = await login(server);

      await post('/logout-all').set(bearer(second.accessToken)).expect(204);

      await post('/refresh').send({ refreshToken: first.refreshToken }).expect(401);
      await post('/refresh').send({ refreshToken: second.refreshToken }).expect(401);
    });

    it('logout-all requires authentication', async () => {
      await post('/logout-all').expect(401);
    });
  });

  describe('changing your own password', () => {
    const changePassword = (token: string, body: object) =>
      request(server).post('/api/admin/users/me/password').set(bearer(token)).send(body);

    it('rejects a wrong current password', async () => {
      const session = await login(server);

      await changePassword(session.accessToken, {
        currentPassword: 'not-the-password',
        newPassword: 'a-brand-new-password-1',
      }).expect(400);

      await login(server);
    });

    it('rejects a new password that is too short', async () => {
      const session = await login(server);

      await changePassword(session.accessToken, {
        currentPassword: TEST_ADMIN.password,
        newPassword: 'short',
      }).expect(400);
    });

    it('replaces the password and ends every existing session', async () => {
      const session = await login(server);

      await changePassword(session.accessToken, {
        currentPassword: TEST_ADMIN.password,
        newPassword: 'a-brand-new-password-1',
      }).expect(204);

      await post('/login')
        .send({ email: TEST_ADMIN.email, password: TEST_ADMIN.password })
        .expect(401);
      await post('/login')
        .send({ email: TEST_ADMIN.email, password: 'a-brand-new-password-1' })
        .expect(200);

      await post('/refresh').send({ refreshToken: session.refreshToken }).expect(401);
    });

    it('requires authentication', async () => {
      await request(server)
        .post('/api/admin/users/me/password')
        .send({ currentPassword: TEST_ADMIN.password, newPassword: 'a-brand-new-password-1' })
        .expect(401);
    });
  });
});
