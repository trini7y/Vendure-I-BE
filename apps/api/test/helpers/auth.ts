import request from 'supertest';
import type { Server } from 'node:http';
import { REFRESH_COOKIE } from '../../src/modules/auth/auth.cookies';
import { AdminUser } from '../../src/db/entities';
import { currentTimeStep, totpAt } from '../../src/common/security/totp';
import { TEST_ADMIN, testDb } from './app';

export const totpCode = (offset = 0): string =>
  totpAt(TEST_ADMIN.totpSecret, currentTimeStep() + offset);

export interface Session {
  accessToken: string;
  refreshToken: string;
  adminId: string;
}

export function readRefreshCookie(response: request.Response): string {
  const header = response.headers['set-cookie'];
  const cookies = Array.isArray(header) ? header : [header].filter(Boolean);
  const cookie = cookies.find((value) => String(value).startsWith(`${REFRESH_COOKIE}=`));

  if (!cookie) throw new Error('No refresh cookie was set');

  return decodeURIComponent(String(cookie).split('=')[1].split(';')[0]);
}

export function refreshCookieAttributes(response: request.Response): string {
  const header = response.headers['set-cookie'];
  const cookies = Array.isArray(header) ? header : [header].filter(Boolean);
  return String(cookies.find((value) => String(value).startsWith(`${REFRESH_COOKIE}=`)) ?? '');
}

export async function login(
  server: Server,
  email: string = TEST_ADMIN.email,
  password: string = TEST_ADMIN.password,
): Promise<Session> {
  const challenge = await request(server)
    .post('/api/admin/auth/login')
    .send({ email, password })
    .expect(200);

  if (!challenge.body.twoFactorRequired) {
    throw new Error('Expected a two-step challenge for a seeded admin');
  }

  await testDb()
    .getRepository(AdminUser)
    .update({ email: email.toLowerCase() }, { twoFactorLastStep: null });

  const response = await request(server)
    .post('/api/admin/auth/login/two-factor')
    .send({ challengeToken: challenge.body.challengeToken, code: totpCode() })
    .expect(200);

  return {
    accessToken: response.body.accessToken as string,
    refreshToken: readRefreshCookie(response),
    adminId: response.body.admin.id as string,
  };
}

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
