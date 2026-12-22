import request from 'supertest';
import type { Server } from 'node:http';
import { Product, Transaction } from '../src/db/entities';
import { createTestApp, resetDatabase, seedAdmin, type TestContext } from './helpers/app';
import { bearer, login } from './helpers/auth';
import { seedSubscriptionPurchase } from './helpers/fixtures';
import { JPEG_1X1, NOT_AN_IMAGE, PNG_1X1 } from './helpers/images';

describe('Products', () => {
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

  const create = (body: object) =>
    request(server).post('/api/admin/products').set(bearer(token)).send(body);

  const draft = {
    title: 'Motor Comprehensive Cover',
    fulfilmentType: 'one_off_policy',
    priceMinor: 4_500_000,
    shortDescription: 'Comprehensive motor cover for private vehicles.',
    coveragePeriodValue: 12,
    coveragePeriodUnit: 'month',
  };

  describe('creation', () => {
    it('derives a slug from the title', async () => {
      const response = await create(draft).expect(201);
      expect(response.body.slug).toBe('motor-comprehensive-cover');
      expect(response.body.status).toBe('draft');
    });

    it('deduplicates a colliding slug rather than failing', async () => {
      await create(draft).expect(201);
      const second = await create(draft).expect(201);

      expect(second.body.slug).toBe('motor-comprehensive-cover-2');
    });

    it('honours an explicit slug', async () => {
      const response = await create({ ...draft, slug: 'motor-cover-2026' }).expect(201);
      expect(response.body.slug).toBe('motor-cover-2026');
    });

    it('refuses a one-off policy product with no price', async () => {
      const { priceMinor: _priceMinor, ...withoutPrice } = draft;
      await create(withoutPrice).expect(400);
    });

    it('refuses a link-out product with nowhere to go', async () => {
      await create({ title: 'Link Out', fulfilmentType: 'external_link' }).expect(400);
    });

    it('refuses a fractional price', async () => {
      await create({ ...draft, priceMinor: 1500.75 }).expect(400);
    });

    it('refuses a negative price', async () => {
      await create({ ...draft, priceMinor: -1 }).expect(400);
    });

    it('refuses an unknown fulfilment type or coverage unit', async () => {
      await create({ ...draft, fulfilmentType: 'barter' }).expect(400);
      await create({ ...draft, coveragePeriodUnit: 'fortnight' }).expect(400);
    });

    it('refuses lookups that do not exist', async () => {
      const absent = '00000000-0000-4000-8000-000000000000';

      await create({ ...draft, categoryId: absent }).expect(400);
      await create({ ...draft, sectorId: absent }).expect(400);
      await create({ ...draft, partnerId: absent }).expect(400);
    });
  });

  describe('publish gating', () => {
    const publish = (id: string) =>
      request(server).post(`/api/admin/products/${id}/publish`).set(bearer(token));

    it('refuses to publish without a short description', async () => {
      const { shortDescription: _omitted, ...bare } = draft;
      const product = await create(bare).expect(201);

      const response = await publish(product.body.id).expect(400);
      expect(response.body.message).toMatch(/short description/i);
    });

    it('refuses to publish a subscription product with no plan', async () => {
      const product = await create({
        title: 'Crop Weather Index',
        fulfilmentType: 'subscription',
        shortDescription: 'Parametric weather cover.',
        ctaType: 'subscribe',
      }).expect(201);

      const response = await publish(product.body.id).expect(400);
      expect(response.body.message).toMatch(/active subscription plan/i);
    });

    it('publishes a complete product and puts it on the catalogue', async () => {
      const product = await create(draft).expect(201);

      const published = await publish(product.body.id).expect(201);
      expect(published.body.status).toBe('published');
      expect(published.body.publishedAt).toBeTruthy();

      const catalogue = await request(server)
        .get('/api/catalogue/products/motor-comprehensive-cover')
        .expect(200);

      expect(catalogue.body).toMatchObject({ title: draft.title, priceMinor: draft.priceMinor });
    });

    it('a draft is invisible to the public, by slug and by search', async () => {
      await create({ ...draft, title: 'Secret Draft' }).expect(201);

      await request(server).get('/api/catalogue/products/secret-draft').expect(404);

      const listing = await request(server)
        .get('/api/catalogue/products')
        .query({ search: 'Secret' })
        .expect(200);

      expect(listing.body.total).toBe(0);
    });

    it('does not leak audit or draft-only fields to the public', async () => {
      const product = await create(draft).expect(201);
      await publish(product.body.id).expect(201);

      const item = (
        await request(server).get('/api/catalogue/products/motor-comprehensive-cover').expect(200)
      ).body;

      for (const field of ['status', 'createdByAdminId', 'createdAt', 'updatedAt', 'imageKey']) {
        expect(item).not.toHaveProperty(field);
      }
    });
  });

  describe('unpublishing, archiving and restoring', () => {
    const publish = (id: string) =>
      request(server).post(`/api/admin/products/${id}/publish`).set(bearer(token));

    async function published() {
      const product = await create(draft).expect(201);
      await publish(product.body.id).expect(201);
      return product.body.id as string;
    }

    it('unpublishing returns it to draft and removes it from the catalogue', async () => {
      const id = await published();

      const response = await request(server)
        .post(`/api/admin/products/${id}/unpublish`)
        .set(bearer(token))
        .expect(201);

      expect(response.body.status).toBe('draft');
      await request(server).get('/api/catalogue/products/motor-comprehensive-cover').expect(404);
    });

    it('DELETE archives rather than removing, so history survives', async () => {
      const id = await published();

      const response = await request(server)
        .delete(`/api/admin/products/${id}`)
        .set(bearer(token))
        .expect(200);

      expect(response.body.status).toBe('archived');

      expect(await context.db.getRepository(Product).existsBy({ id })).toBe(true);
      await request(server).get('/api/catalogue/products/motor-comprehensive-cover').expect(404);
    });

    it('an archived product cannot be published without being restored first', async () => {
      const id = await published();
      await request(server).delete(`/api/admin/products/${id}`).set(bearer(token)).expect(200);

      await publish(id).expect(400);
    });

    it('restores an archived product to draft', async () => {
      const id = await published();
      await request(server).delete(`/api/admin/products/${id}`).set(bearer(token)).expect(200);

      const restored = await request(server)
        .post(`/api/admin/products/${id}/restore`)
        .set(bearer(token))
        .expect(201);

      expect(restored.body.status).toBe('draft');
    });

    it('refuses to restore something that was never archived', async () => {
      const product = await create(draft).expect(201);

      await request(server)
        .post(`/api/admin/products/${product.body.id}/restore`)
        .set(bearer(token))
        .expect(400);
    });
  });

  describe('editing', () => {
    it('price and coverage period are editable, and the catalogue follows', async () => {
      const product = await create(draft).expect(201);
      await request(server)
        .post(`/api/admin/products/${product.body.id}/publish`)
        .set(bearer(token))
        .expect(201);

      await request(server)
        .patch(`/api/admin/products/${product.body.id}`)
        .set(bearer(token))
        .send({ priceMinor: 5_250_000, coveragePeriodValue: 6 })
        .expect(200);

      const item = (
        await request(server).get('/api/catalogue/products/motor-comprehensive-cover').expect(200)
      ).body;

      expect(item).toMatchObject({ priceMinor: 5_250_000, coveragePeriodValue: 6 });
    });

    it('freezes the fulfilment type once something has been sold', async () => {
      const { product } = await seedSubscriptionPurchase(context.db);

      const response = await request(server)
        .patch(`/api/admin/products/${product.id}`)
        .set(bearer(token))
        .send({ fulfilmentType: 'one_off_policy', priceMinor: 1000 })
        .expect(409);

      expect(response.body.message).toMatch(/already has transactions/i);
    });

    it('allows the fulfilment type to change while nothing has been sold', async () => {
      const product = await create(draft).expect(201);

      await request(server)
        .patch(`/api/admin/products/${product.body.id}`)
        .set(bearer(token))
        .send({ fulfilmentType: 'subscription' })
        .expect(200);
    });

    it('returns 404 for a product that does not exist', async () => {
      await request(server)
        .get('/api/admin/products/00000000-0000-4000-8000-000000000000')
        .set(bearer(token))
        .expect(404);
    });
  });

  describe('images', () => {
    const upload = (id: string, buffer: Buffer, filename: string, contentType: string) =>
      request(server)
        .post(`/api/admin/products/${id}/image`)
        .set(bearer(token))
        .attach('image', buffer, { filename, contentType });

    it('accepts a real PNG and a real JPEG', async () => {
      const product = await create(draft).expect(201);

      const png = await upload(product.body.id, PNG_1X1, 'cover.png', 'image/png').expect(201);
      expect(png.body.imageKey).toMatch(/^products\/.+\.png$/);
      expect(png.body.imageUrl).toContain(png.body.imageKey);

      const jpeg = await upload(product.body.id, JPEG_1X1, 'cover.jpg', 'image/jpeg').expect(201);
      expect(jpeg.body.imageKey).toMatch(/\.jpg$/);
    });

    it('rejects a non-image whatever it claims to be', async () => {
      const product = await create(draft).expect(201);

      const response = await upload(
        product.body.id,
        NOT_AN_IMAGE,
        'cover.png',
        'image/png',
      ).expect(400);

      expect(response.body.message).toMatch(/not a jpeg, png or webp/i);

      const after = await context.db
        .getRepository(Product)
        .findOneByOrFail({ id: product.body.id });
      expect(after.imageKey).toBeNull();
    });

    it('rejects an unsupported declared type before reading the bytes', async () => {
      const product = await create(draft).expect(201);

      const response = await upload(product.body.id, PNG_1X1, 'cover.gif', 'image/gif').expect(400);
      expect(response.body.message).toMatch(/unsupported image type/i);
    });

    it('rejects a request with no file', async () => {
      const product = await create(draft).expect(201);

      await request(server)
        .post(`/api/admin/products/${product.body.id}/image`)
        .set(bearer(token))
        .expect(400);
    });

    it('replacing an image changes the key', async () => {
      const product = await create(draft).expect(201);

      const first = await upload(product.body.id, PNG_1X1, 'a.png', 'image/png').expect(201);
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      const second = await upload(product.body.id, PNG_1X1, 'b.png', 'image/png').expect(201);

      expect(second.body.imageKey).not.toBe(first.body.imageKey);
    });

    it('removes an image', async () => {
      const product = await create(draft).expect(201);
      await upload(product.body.id, PNG_1X1, 'a.png', 'image/png').expect(201);

      const response = await request(server)
        .delete(`/api/admin/products/${product.body.id}/image`)
        .set(bearer(token))
        .expect(200);

      expect(response.body.imageKey).toBeNull();
      expect(response.body.imageUrl).toBeNull();
    });
  });

  describe('filters', () => {
    it('narrows by status, fulfilment type and search', async () => {
      await create(draft).expect(201);
      const other = await create({
        title: 'Crop Weather Index',
        fulfilmentType: 'subscription',
        shortDescription: 'Parametric weather cover.',
      }).expect(201);

      const byType = await request(server)
        .get('/api/admin/products')
        .query({ fulfilmentType: 'subscription' })
        .set(bearer(token))
        .expect(200);

      expect(byType.body.items.map((item: Product) => item.id)).toEqual([other.body.id]);

      const bySearch = await request(server)
        .get('/api/admin/products')
        .query({ search: 'motor' })
        .set(bearer(token))
        .expect(200);

      expect(bySearch.body.total).toBe(1);

      const byStatus = await request(server)
        .get('/api/admin/products')
        .query({ status: 'published' })
        .set(bearer(token))
        .expect(200);

      expect(byStatus.body.total).toBe(0);
    });
  });

  describe('product page content', () => {
    const content = {
      overview: ['Cover for your car against accident, fire and theft.'],
      covered: ['Accident damage', 'Theft'],
      notCovered: ['Racing'],
      needs: ['Vehicle licence'],
      steps: ['Get a quote', 'Pay', 'Receive your certificate'],
      faqs: [{ q: 'Is towing included?', a: 'Yes, up to 50 km.' }],
    };

    it('stores the page content, disclosures and price rule', async () => {
      const { body } = await create(draft).expect(201);

      const saved = await request(server)
        .patch(`/api/admin/products/${body.id as string}`)
        .set(bearer(token))
        .send({
          content,
          disclosures: [{ id: 'd1', title: 'Key facts and exclusions', signedOff: true, ref: 'SGN-2026-0041' }],
          priceRule: '₦45,000 a year',
          priceTerm: '12 months',
          approvalReference: 'APR-2026-0214',
        })
        .expect(200);

      expect(saved.body).toMatchObject({ content, priceRule: '₦45,000 a year', approvalReference: 'APR-2026-0214' });
      expect(saved.body.disclosures).toHaveLength(1);
    });

    it('refuses malformed content and references', async () => {
      const { body } = await create(draft).expect(201);
      const patch = (b: object) =>
        request(server).patch(`/api/admin/products/${body.id as string}`).set(bearer(token)).send(b);

      await patch({ content: { ...content, faqs: [{ q: 'Q?' }] } }).expect(400);
      await patch({ content: { ...content, covered: 'Everything' } }).expect(400);
      await patch({ approvalReference: 'approved' }).expect(400);
      await patch({ disclosures: [{ id: 'd1', title: 'Key facts', signedOff: true, ref: 'yes' }] }).expect(400);
    });

    it('lets a quote product exist and publish without a fixed price', async () => {
      const { priceMinor: _priceMinor, ...quote } = draft;
      const { body } = await create({ ...quote, ctaType: 'request_quote' }).expect(201);
      expect(body.priceMinor).toBeNull();

      await request(server).post(`/api/admin/products/${body.id as string}/publish`).set(bearer(token)).expect(201);
    });
  });
});
