import request from 'supertest';
import type { Server } from 'node:http';
import { AdminUser } from '../src/db/entities';
import { REFRESH_COOKIE } from '../src/modules/auth/auth.cookies';
import { createTestApp, resetDatabase, seedAdmin, TEST_ADMIN, type TestContext } from './helpers/app';
import { bearer, login, readRefreshCookie, refreshCookieAttributes } from './helpers/auth';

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

  describe('login', () => {
    it('returns an access token and the admin, and never the refresh token', async () => {
      const response = await post('/login')
        .send({ email: TEST_ADMIN.email, password: TEST_ADMIN.password })
        .expect(200);

      expect(response.body.accessToken).toEqual(expect.any(String));
      expect(response.body.admin).toMatchObject({ email: TEST_ADMIN.email, role: 'super_admin' });

      expect(JSON.stringify(response.body)).not.toContain(readRefreshCookie(response));
      expect(response.body.refreshToken).toBeUndefined();
    });

    it('sets the refresh cookie httpOnly and scoped to the auth routes', async () => {
      const response = await post('/login')
        .send({ email: TEST_ADMIN.email, password: TEST_ADMIN.password })
        .expect(200);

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
      await seedAdmin(context.db, 'admin', 'demoted@verdure.test');
      const session = await login(server, 'demoted@verdure.test');

      await request(server)
        .get('/api/admin/users')
        .set(bearer(session.accessToken))
        .expect(200);

      await context.db
        .getRepository(AdminUser)
        .update({ id: session.adminId }, { role: 'viewer' });

      await request(server)
        .get('/api/admin/users')
        .set(bearer(session.accessToken))
        .expect(403);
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
