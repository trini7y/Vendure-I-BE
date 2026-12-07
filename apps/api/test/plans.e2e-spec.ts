import request from 'supertest';
import type { Server } from 'node:http';
import { Product, SubscriptionPlan } from '../src/db/entities';
import { createTestApp, resetDatabase, seedAdmin, type TestContext } from './helpers/app';
import { bearer, login } from './helpers/auth';
import { seedSubscriptionPurchase } from './helpers/fixtures';

describe('Subscription plans', () => {
  let context: TestContext;
  let server: Server;
  let token: string;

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
    token = (await login(server)).accessToken;
  });

  const standard = {
    name: 'Standard',
    priceMinor: 1_200_000,
    durationValue: 6,
    durationUnit: 'month',
  };

  async function subscriptionProduct(): Promise<string> {
    const response = await request(server)
      .post('/api/admin/products')
      .set(bearer(token))
      .send({
        title: 'Crop Weather Index',
        fulfilmentType: 'subscription',
        shortDescription: 'Parametric weather cover.',
        ctaType: 'subscribe',
      })
      .expect(201);

    return response.body.id as string;
  }

  async function oneOffProduct(): Promise<string> {
    const response = await request(server)
      .post('/api/admin/products')
      .set(bearer(token))
      .send({
        title: 'Motor Comprehensive',
        fulfilmentType: 'one_off_policy',
        priceMinor: 4_500_000,
        shortDescription: 'Comprehensive motor cover.',
      })
      .expect(201);

    return response.body.id as string;
  }

  const addPlan = (productId: string, body: object) =>
    request(server)
      .post(`/api/admin/products/${productId}/plans`)
      .set(bearer(token))
      .send(body);

  const patchPlan = (planId: string, body: object) =>
    request(server).patch(`/api/admin/plans/${planId}`).set(bearer(token)).send(body);

  const removePlan = (planId: string) =>
    request(server).delete(`/api/admin/plans/${planId}`).set(bearer(token));

  describe('creation', () => {
    it('adds a plan to a subscription product', async () => {
      const productId = await subscriptionProduct();

      const response = await addPlan(productId, standard).expect(201);

      expect(response.body).toMatchObject({
        name: 'Standard',
        priceMinor: 1_200_000,
        durationValue: 6,
        durationUnit: 'month',
        isActive: true,
      });
      expect(response.body.currency).toBe('NGN');
    });

    it('refuses a plan on a one-off policy product', async () => {
      const productId = await oneOffProduct();

      const response = await addPlan(productId, standard).expect(400);
      expect(response.body.message).toMatch(/one_off_policy product/i);
    });

    it('refuses a plan on an external-link product', async () => {
      const product = await request(server)
        .post('/api/admin/products')
        .set(bearer(token))
        .send({
          title: 'Link Out',
          fulfilmentType: 'external_link',
          ctaDestination: 'https://example.ng',
        })
        .expect(201);

      await addPlan(product.body.id, standard).expect(400);
    });

    it('refuses a duplicate name on the same product', async () => {
      const productId = await subscriptionProduct();
      await addPlan(productId, standard).expect(201);

      const response = await addPlan(productId, { ...standard, priceMinor: 1 }).expect(409);
      expect(response.body.message).toMatch(/already has a plan named/i);
    });

    it('allows the same plan name on a different product', async () => {
      const first = await subscriptionProduct();
      await addPlan(first, standard).expect(201);

      const second = await request(server)
        .post('/api/admin/products')
        .set(bearer(token))
        .send({
          title: 'Livestock Index',
          fulfilmentType: 'subscription',
          shortDescription: 'Parametric livestock cover.',
        })
        .expect(201);

      await addPlan(second.body.id, standard).expect(201);
    });

    it('refuses an invalid duration', async () => {
      const productId = await subscriptionProduct();

      await addPlan(productId, { ...standard, durationValue: 0 }).expect(400);
      await addPlan(productId, { ...standard, durationValue: -3 }).expect(400);
      await addPlan(productId, { ...standard, durationUnit: 'fortnight' }).expect(400);
    });

    it('refuses a fractional or negative price', async () => {
      const productId = await subscriptionProduct();

      await addPlan(productId, { ...standard, priceMinor: 1500.75 }).expect(400);
      await addPlan(productId, { ...standard, priceMinor: -1 }).expect(400);
    });

    it('returns 404 for a product that does not exist', async () => {
      await addPlan('00000000-0000-4000-8000-000000000000', standard).expect(404);
    });
  });

  describe('the catalogue', () => {
    it('carries active plans and hides inactive ones', async () => {
      const productId = await subscriptionProduct();
      await addPlan(productId, standard).expect(201);
      const premium = await addPlan(productId, {
        name: 'Premium',
        priceMinor: 2_000_000,
        durationValue: 1,
        durationUnit: 'year',
      }).expect(201);

      await request(server)
        .post(`/api/admin/products/${productId}/publish`)
        .set(bearer(token))
        .expect(201);

      const withBoth = await request(server)
        .get('/api/catalogue/products/crop-weather-index')
        .expect(200);

      expect(withBoth.body.plans.map((plan: SubscriptionPlan) => plan.name).sort()).toEqual([
        'Premium',
        'Standard',
      ]);

      await patchPlan(premium.body.id, { isActive: false }).expect(200);

      const withOne = await request(server)
        .get('/api/catalogue/products/crop-weather-index')
        .expect(200);

      expect(withOne.body.plans.map((plan: SubscriptionPlan) => plan.name)).toEqual(['Standard']);
    });

    it('reflects an edited name, price and duration', async () => {
      const productId = await subscriptionProduct();
      const plan = await addPlan(productId, standard).expect(201);
      await request(server)
        .post(`/api/admin/products/${productId}/publish`)
        .set(bearer(token))
        .expect(201);

      await patchPlan(plan.body.id, {
        name: 'Starter',
        priceMinor: 650_000,
        durationValue: 4,
        durationUnit: 'month',
      }).expect(200);

      const item = (
        await request(server).get('/api/catalogue/products/crop-weather-index').expect(200)
      ).body;

      expect(item.plans).toEqual([
        expect.objectContaining({
          name: 'Starter',
          priceMinor: 650_000,
          durationValue: 4,
          durationUnit: 'month',
        }),
      ]);
    });
  });

  describe('the last active plan of a published product', () => {
    async function publishedWithOnePlan() {
      const productId = await subscriptionProduct();
      const plan = await addPlan(productId, standard).expect(201);
      await request(server)
        .post(`/api/admin/products/${productId}/publish`)
        .set(bearer(token))
        .expect(201);

      return { productId, planId: plan.body.id as string };
    }

    it('cannot be deactivated', async () => {
      const { planId } = await publishedWithOnePlan();

      const response = await patchPlan(planId, { isActive: false }).expect(409);
      expect(response.body.message).toMatch(/only active plan/i);
    });

    it('cannot be deleted', async () => {
      const { planId } = await publishedWithOnePlan();

      await removePlan(planId).expect(409);
    });

    it('can be removed once the product is unpublished', async () => {
      const { productId, planId } = await publishedWithOnePlan();

      await request(server)
        .post(`/api/admin/products/${productId}/unpublish`)
        .set(bearer(token))
        .expect(201);

      await patchPlan(planId, { isActive: false }).expect(200);
    });

    it('can be removed while another active plan remains', async () => {
      const { productId, planId } = await publishedWithOnePlan();
      await addPlan(productId, {
        name: 'Premium',
        priceMinor: 2_000_000,
        durationValue: 1,
        durationUnit: 'year',
      }).expect(201);

      await removePlan(planId).expect(200);
    });

    it('leaves the product unpublishable until a plan is active again', async () => {
      const { productId, planId } = await publishedWithOnePlan();

      await request(server)
        .post(`/api/admin/products/${productId}/unpublish`)
        .set(bearer(token))
        .expect(201);
      await patchPlan(planId, { isActive: false }).expect(200);

      await request(server)
        .post(`/api/admin/products/${productId}/publish`)
        .set(bearer(token))
        .expect(400);

      await patchPlan(planId, { isActive: true }).expect(200);
      await request(server)
        .post(`/api/admin/products/${productId}/publish`)
        .set(bearer(token))
        .expect(201);
    });
  });

  describe('removal', () => {
    it('deletes a plan nothing was ever sold under', async () => {
      const productId = await subscriptionProduct();
      const plan = await addPlan(productId, standard).expect(201);

      const response = await removePlan(plan.body.id).expect(200);

      expect(response.body).toEqual({ action: 'deleted', plan: null });
      expect(
        await context.db.getRepository(SubscriptionPlan).existsBy({ id: plan.body.id }),
      ).toBe(false);
    });

    it('deactivates a plan that has subscriptions behind it, rather than deleting it', async () => {
      const { plan, product } = await seedSubscriptionPurchase(context.db);

      await addPlan(product.id, {
        name: 'Premium',
        priceMinor: 2_000_000,
        durationValue: 1,
        durationUnit: 'year',
      }).expect(201);

      const response = await removePlan(plan.id).expect(200);

      expect(response.body.action).toBe('deactivated');
      expect(response.body.plan.isActive).toBe(false);

      expect(await context.db.getRepository(SubscriptionPlan).existsBy({ id: plan.id })).toBe(true);
    });

    it('returns 404 for a plan that does not exist', async () => {
      await removePlan('00000000-0000-4000-8000-000000000000').expect(404);
    });
  });

  describe('a price change does not rewrite history', () => {
    it('leaves the sold subscription and its transaction untouched', async () => {
      const { plan, subscription, transaction } = await seedSubscriptionPurchase(context.db);
      const soldAmount = transaction.amountMinor;

      await patchPlan(plan.id, { priceMinor: 9_999_000 }).expect(200);

      const unchanged = await context.db
        .getRepository('Transaction')
        .findOneByOrFail({ id: transaction.id });

      expect(Number((unchanged as { amountMinor: number }).amountMinor)).toBe(soldAmount);

      const period = await context.db
        .getRepository('Subscription')
        .findOneByOrFail({ id: subscription.id });

      expect(period).toBeTruthy();
    });
  });

  describe('products with no plans', () => {
    it('lists an empty array rather than failing', async () => {
      const productId = await subscriptionProduct();

      const response = await request(server)
        .get(`/api/admin/products/${productId}/plans`)
        .set(bearer(token))
        .expect(200);

      expect(response.body).toEqual([]);
    });
  });
});
