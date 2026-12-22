import request from 'supertest';
import type { Server } from 'node:http';
import type { AdminRole } from '@vpi/shared';
import { AdminUser, Product } from '../src/db/entities';
import { createTestApp, resetDatabase, seedAdmin, TEST_ADMIN, type TestContext } from './helpers/app';
import { bearer, login } from './helpers/auth';
import { seedSubscriptionPurchase } from './helpers/fixtures';

describe('Authorisation', () => {
  let context: TestContext;
  let server: Server;

  const ROLES: AdminRole[] = ['super_admin', 'approver', 'operations', 'insurer'];
  const STAFF: AdminRole[] = ['super_admin', 'approver', 'operations'];
  const tokens = new Map<AdminRole, string>();
  let productId: string;
  let subscriptionId: string;
  let planId: string;

  beforeAll(async () => {
    context = await createTestApp();
    server = context.app.getHttpServer() as Server;
  });

  afterAll(async () => {
    await context.close();
  });

  beforeEach(async () => {
    await resetDatabase(context.db);
    tokens.clear();

    for (const role of ROLES) {
      await seedAdmin(context.db, role, `${role}@verdure.test`);
      const session = await login(server, `${role}@verdure.test`);
      tokens.set(role, session.accessToken);
    }

    const seeded = await seedSubscriptionPurchase(context.db);
    productId = seeded.product.id;
    subscriptionId = seeded.subscription.id;
    planId = seeded.plan.id;
  });

  const token = (role: AdminRole): string => tokens.get(role)!;

  interface Case {
    name: string;
    call: (auth?: Record<string, string>) => request.Test;
    allowed: AdminRole[];
    isPublic?: boolean;
  }

  const cases = (): Case[] => [
    {
      name: 'GET  /admin/products',
      call: (auth) => request(server).get('/api/admin/products').set(auth ?? {}),
      allowed: STAFF,
    },
    {
      name: 'POST /admin/products',
      call: (auth) =>
        request(server)
          .post('/api/admin/products')
          .set(auth ?? {})
          .send({ title: 'Probe Product', fulfilmentType: 'one_off_policy', priceMinor: 1000 }),
      allowed: STAFF,
    },
    {
      name: 'POST /admin/products/:id/publish',
      call: (auth) =>
        request(server)
          .post(`/api/admin/products/${productId}/publish`)
          .set(auth ?? {}),
      allowed: ['super_admin', 'approver'],
    },
    {
      name: 'DELETE /admin/products/:id',
      call: (auth) =>
        request(server)
          .delete(`/api/admin/products/${productId}`)
          .set(auth ?? {}),
      // The seeded product is live, and taking a live product down needs an approver.
      allowed: ['super_admin', 'approver'],
    },
    {
      name: 'POST /admin/products/:id/plans',
      call: (auth) =>
        request(server)
          .post(`/api/admin/products/${productId}/plans`)
          .set(auth ?? {})
          .send({ name: 'Probe', priceMinor: 1000, durationValue: 1, durationUnit: 'month' }),
      // A new active plan changes a live product's prices, which needs an approver.
      allowed: ['super_admin', 'approver'],
    },
    {
      name: 'POST /admin/partners',
      call: (auth) =>
        request(server)
          .post('/api/admin/partners')
          .set(auth ?? {})
          .send({ name: 'Probe Underwriters' }),
      allowed: STAFF,
    },
    {
      name: 'POST /admin/categories',
      call: (auth) =>
        request(server)
          .post('/api/admin/categories')
          .set(auth ?? {})
          .send({ name: 'Probe Category' }),
      allowed: STAFF,
    },
    {
      name: 'GET  /admin/users',
      call: (auth) => request(server).get('/api/admin/users').set(auth ?? {}),
      allowed: STAFF,
    },
    {
      name: 'POST /admin/users',
      call: (auth) =>
        request(server)
          .post('/api/admin/users')
          .set(auth ?? {})
          .send({
            email: `probe-${Date.now()}@verdure.test`,
            name: 'Probe User',
            password: 'a-probe-password-1',
            role: 'operations',
          }),
      allowed: ['super_admin'],
    },
    {
      name: 'GET  /admin/claims',
      call: (auth) => request(server).get('/api/admin/claims').set(auth ?? {}),
      allowed: STAFF,
    },
    {
      name: 'GET  /admin/transactions',
      call: (auth) => request(server).get('/api/admin/transactions').set(auth ?? {}),
      allowed: STAFF,
    },
    {
      name: 'GET  /admin/customers',
      call: (auth) => request(server).get('/api/admin/customers').set(auth ?? {}),
      allowed: STAFF,
    },
    {
      name: 'GET  /admin/dashboard/overview',
      call: (auth) => request(server).get('/api/admin/dashboard/overview').set(auth ?? {}),
      allowed: STAFF,
    },
    {
      name: 'POST /admin/subscriptions/:id/retry-activation',
      call: (auth) =>
        request(server)
          .post(`/api/admin/subscriptions/${subscriptionId}/retry-activation`)
          .set(auth ?? {}),
      allowed: STAFF,
    },
    {
      name: 'GET  /catalogue/products',
      call: (auth) => request(server).get('/api/catalogue/products').set(auth ?? {}),
      allowed: ROLES,
      isPublic: true,
    },
    {
      name: 'GET  /health',
      call: (auth) => request(server).get('/api/health').set(auth ?? {}),
      allowed: ROLES,
      isPublic: true,
    },
  ];

  describe('every role against every guarded endpoint', () => {
    for (const role of ROLES) {
      it(`${role} reaches exactly what it should`, async () => {
        const refused: string[] = [];
        const leaked: string[] = [];

        for (const probe of cases()) {
          const response = await probe.call(bearer(token(role)));
          const shouldAllow = probe.allowed.includes(role);

          if (shouldAllow && response.status === 403) refused.push(probe.name);
          if (!shouldAllow && response.status !== 403) {
            leaked.push(`${probe.name} -> ${response.status}`);
          }
        }

        expect({ refused, leaked }).toEqual({ refused: [], leaked: [] });
      });
    }
  });

  describe('without a token', () => {
    it('admin endpoints answer 401 and public ones do not', async () => {
      const wrongly: string[] = [];

      for (const probe of cases()) {
        const response = await probe.call();

        if (probe.isPublic && response.status === 401) {
          wrongly.push(`${probe.name} should be public but answered 401`);
        }

        if (!probe.isPublic && response.status !== 401) {
          wrongly.push(`${probe.name} should require auth but answered ${response.status}`);
        }
      }

      expect(wrongly).toEqual([]);
    });
  });

  describe('privilege escalation', () => {
    it('an insurer account cannot promote itself', async () => {
      const insurer = await context.db
        .getRepository(AdminUser)
        .findOneByOrFail({ email: 'insurer@verdure.test' });

      await request(server)
        .patch(`/api/admin/users/${insurer.id}`)
        .set(bearer(token('insurer')))
        .send({ role: 'super_admin' })
        .expect(403);

      const after = await context.db
        .getRepository(AdminUser)
        .findOneByOrFail({ id: insurer.id });
      expect(after.role).toBe('insurer');
    });

    it('an insurer account cannot reset anyone\'s password', async () => {
      const target = await context.db
        .getRepository(AdminUser)
        .findOneByOrFail({ email: 'super_admin@verdure.test' });

      await request(server)
        .post(`/api/admin/users/${target.id}/password`)
        .set(bearer(token('insurer')))
        .send({ newPassword: 'a-stolen-password-1' })
        .expect(403);

      await login(server, 'super_admin@verdure.test');
    });

    it('an operations user cannot create admins', async () => {
      await request(server)
        .post('/api/admin/users')
        .set(bearer(token('operations')))
        .send({
          email: 'sneaky@verdure.test',
          name: 'Sneaky User',
          password: 'a-sneaky-password-1',
          role: 'super_admin',
        })
        .expect(403);

      expect(
        await context.db.getRepository(AdminUser).existsBy({ email: 'sneaky@verdure.test' }),
      ).toBe(false);
    });

    it('a 403 does not perform the action it refused', async () => {
      await request(server)
        .post(`/api/admin/products/${productId}/publish`)
        .set(bearer(token('insurer')))
        .expect(403);

      const product = await context.db
        .getRepository(Product)
        .findOneByOrFail({ id: productId });

      expect(product.status).toBe('published');
      await request(server)
        .delete(`/api/admin/products/${productId}`)
        .set(bearer(token('insurer')))
        .expect(403);

      const afterDelete = await context.db
        .getRepository(Product)
        .findOneByOrFail({ id: productId });
      expect(afterDelete.status).not.toBe('archived');
    });
  });

  describe('lockout guards', () => {
    it('an admin cannot deactivate themselves', async () => {
      const self = await context.db
        .getRepository(AdminUser)
        .findOneByOrFail({ email: 'super_admin@verdure.test' });

      await request(server)
        .patch(`/api/admin/users/${self.id}`)
        .set(bearer(token('super_admin')))
        .send({ isActive: false })
        .expect(400);
    });

    it('an admin cannot change their own role', async () => {
      const self = await context.db
        .getRepository(AdminUser)
        .findOneByOrFail({ email: 'super_admin@verdure.test' });

      await request(server)
        .patch(`/api/admin/users/${self.id}`)
        .set(bearer(token('super_admin')))
        .send({ role: 'operations' })
        .expect(400);
    });

    it('the last active super admin cannot be demoted', async () => {
      const admins = context.db.getRepository(AdminUser);
      const first = await admins.findOneByOrFail({ email: 'super_admin@verdure.test' });

      await seedAdmin(context.db, 'super_admin', 'second-super@verdure.test');
      const second = await admins.findOneByOrFail({ email: 'second-super@verdure.test' });
      const session = await login(server, 'second-super@verdure.test');

      await request(server)
        .patch(`/api/admin/users/${first.id}`)
        .set(bearer(session.accessToken))
        .send({ role: 'approver' })
        .expect(200);

      await seedAdmin(context.db, 'approver', 'plain-admin@verdure.test');

      await request(server)
        .patch(`/api/admin/users/${second.id}`)
        .set(bearer(session.accessToken))
        .send({ role: 'operations' })
        .expect(400);
    });
  });

  describe('live prices', () => {
    it('operations cannot change the price of a published product\'s plan', async () => {
      const response = await request(server)
        .patch(`/api/admin/plans/${planId}`)
        .set(bearer(token('operations')))
        .send({ priceMinor: 123_400 })
        .expect(403);

      expect(response.body.code).toBe('approval_required');
    });

    it('operations can still edit the wording', async () => {
      await request(server)
        .patch(`/api/admin/plans/${planId}`)
        .set(bearer(token('operations')))
        .send({ name: 'Renamed plan' })
        .expect(200);
    });

    it('operations cannot take a live product down', async () => {
      const response = await request(server)
        .delete(`/api/admin/products/${productId}`)
        .set(bearer(token('operations')))
        .expect(403);

      expect(response.body.code).toBe('approval_required');
    });

    it('operations cannot change a live product\'s price rule', async () => {
      await request(server)
        .patch(`/api/admin/products/${productId}`)
        .set(bearer(token('operations')))
        .send({ priceRule: 'From ₦60,000 a year' })
        .expect(403);
    });

    it('operations can edit a live product\'s page content', async () => {
      await request(server)
        .patch(`/api/admin/products/${productId}`)
        .set(bearer(token('operations')))
        .send({
          content: { overview: ['Cover for your phone.'], covered: ['Theft'], notCovered: [], needs: [], steps: [], faqs: [] },
        })
        .expect(200);
    });

    it('an approver can change the price', async () => {
      await request(server)
        .patch(`/api/admin/plans/${planId}`)
        .set(bearer(token('approver')))
        .send({ priceMinor: 123_400 })
        .expect(200);
    });
  });

  describe('cross-account access', () => {
    it('a token cannot be used to act as another admin', async () => {
      const other = await context.db
        .getRepository(AdminUser)
        .findOneByOrFail({ email: 'super_admin@verdure.test' });

      const response = await request(server)
        .get('/api/admin/auth/me')
        .set(bearer(token('insurer')))
        .query({ id: other.id })
        .expect(200);

      expect(response.body.email).toBe('insurer@verdure.test');
    });

    it('changing a password changes your own, not the one in the path', async () => {
      await request(server)
        .post('/api/admin/users/me/password')
        .set(bearer(token('insurer')))
        .send({ currentPassword: TEST_ADMIN.password, newPassword: 'insurer-new-password-1' })
        .expect(204);

      await login(server, 'insurer@verdure.test', 'insurer-new-password-1');
      await login(server, 'super_admin@verdure.test', TEST_ADMIN.password);
    });
  });
});
