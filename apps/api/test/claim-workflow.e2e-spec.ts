import request from 'supertest';
import type { Server } from 'node:http';
import { Claim, ClaimEvent } from '../src/db/entities';
import { createTestApp, resetDatabase, seedAdmin, TEST_ADMIN, type TestContext } from './helpers/app';
import { seedIssuedPolicy } from './helpers/fixtures';

describe('Claim status workflow', () => {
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

  async function signIn(
    role: 'super_admin' | 'operations' | 'viewer' = 'super_admin',
    email = TEST_ADMIN.email,
  ): Promise<string> {
    await seedAdmin(context.db, role, email);

    const response = await request(server)
      .post('/api/admin/auth/login')
      .send({ email, password: TEST_ADMIN.password });

    return response.body.accessToken as string;
  }

  async function submitClaim(policyNumber: string): Promise<string> {
    const response = await request(server).post('/api/claims').send({
      policyNumber,
      description: 'A description of what happened, long enough to pass validation.',
      claimantName: 'Test Claimant',
      claimantEmail: 'claimant@example.ng',
    });

    expect(response.status).toBe(201);

    const row = await context.db
      .getRepository(Claim)
      .findOneByOrFail({ reference: response.body.reference as string });

    return row.id;
  }

  const move = (token: string, id: string, status: string, note?: string) =>
    request(server)
      .patch(`/api/admin/claims/${id}/status`)
      .set('authorization', `Bearer ${token}`)
      .send({ status, note });

  describe('submission', () => {
    it('accepts a claim whose policy number is not in the system', async () => {
      const response = await request(server).post('/api/claims').send({
        policyNumber: 'LEGACY/INSURER/2019/88421',
        description: 'Storm damage, policy issued directly by the insurer before VPI.',
        claimantEmail: 'legacy@example.ng',
      });

      expect(response.status).toBe(201);
      expect(response.body.status).toBe('received');

      const [row] = await context.db.getRepository(Claim).find();
      expect(row.policyId).toBeNull();
      expect(row.partnerId).toBeNull();
    });

    it('links a claim to a known policy and inherits its partner', async () => {
      const { policy, partner } = await seedIssuedPolicy(context.db);

      await submitClaim(policy.policyNumber!);

      const [row] = await context.db.getRepository(Claim).find();
      expect(row.policyId).toBe(policy.id);
      expect(row.partnerId).toBe(partner.id);
    });

    it('opens the timeline with the submission', async () => {
      const { policy } = await seedIssuedPolicy(context.db);
      const id = await submitClaim(policy.policyNumber!);

      const events = await context.db.getRepository(ClaimEvent).findBy({ claimId: id });

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ fromStatus: null, toStatus: 'received' });
    });

    it('does not leak internal state back to the claimant', async () => {
      const { policy } = await seedIssuedPolicy(context.db);

      const response = await request(server).post('/api/claims').send({
        policyNumber: policy.policyNumber,
        description: 'A description of what happened, long enough to pass validation.',
      });

      expect(Object.keys(response.body).sort()).toEqual(
        ['message', 'reference', 'status', 'submittedAt'].sort(),
      );
    });
  });

  describe('legal and illegal transitions', () => {
    it('walks the documented path', async () => {
      const token = await signIn();
      const { policy } = await seedIssuedPolicy(context.db);
      const id = await submitClaim(policy.policyNumber!);

      expect((await move(token, id, 'routed')).status).toBe(200);
      expect((await move(token, id, 'in_review')).status).toBe(200);
      expect((await move(token, id, 'approved')).status).toBe(200);

      const closed = await move(token, id, 'closed');
      expect(closed.status).toBe(200);
      expect(closed.body.status).toBe('closed');
      expect(closed.body.closedAt).toBeTruthy();
    });

    it('refuses a skip from received to approved', async () => {
      const token = await signIn();
      const { policy } = await seedIssuedPolicy(context.db);
      const id = await submitClaim(policy.policyNumber!);

      const response = await move(token, id, 'approved');

      expect(response.status).toBe(409);
      expect(response.body.message).toMatch(/can only move to/);
    });

    it('refuses a move backwards', async () => {
      const token = await signIn();
      const { policy } = await seedIssuedPolicy(context.db);
      const id = await submitClaim(policy.policyNumber!);

      await move(token, id, 'routed');
      const response = await move(token, id, 'received');

      expect(response.status).toBe(409);
    });

    it('refuses a move to the status it is already in', async () => {
      const token = await signIn();
      const { policy } = await seedIssuedPolicy(context.db);
      const id = await submitClaim(policy.policyNumber!);

      const response = await move(token, id, 'received');

      expect(response.status).toBe(409);
      expect(response.body.message).toMatch(/already/);
    });

    it('treats closed as final', async () => {
      const token = await signIn();
      const { policy } = await seedIssuedPolicy(context.db);
      const id = await submitClaim(policy.policyNumber!);

      await move(token, id, 'closed');

      for (const status of ['received', 'routed', 'in_review', 'approved']) {
        const response = await move(token, id, status);
        expect(response.status).toBe(409);
        expect(response.body.message).toMatch(/final status/);
      }
    });

    it('allows rejecting straight from received', async () => {
      const token = await signIn();
      const { policy } = await seedIssuedPolicy(context.db);
      const id = await submitClaim(policy.policyNumber!);

      expect((await move(token, id, 'rejected')).status).toBe(200);
    });

    it('refuses an unknown status', async () => {
      const token = await signIn();
      const { policy } = await seedIssuedPolicy(context.db);
      const id = await submitClaim(policy.policyNumber!);

      expect((await move(token, id, 'under-consideration')).status).toBe(400);
    });
  });

  describe('the partner rule', () => {
    it('refuses review when no partner is set', async () => {
      const token = await signIn();
      const id = await submitClaim('LEGACY/NO/PARTNER/1');

      const response = await move(token, id, 'in_review');

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch(/no insurance partner/i);
    });

    it('allows review once the claim has been routed', async () => {
      const token = await signIn();
      const { partner } = await seedIssuedPolicy(context.db);
      const id = await submitClaim('LEGACY/NO/PARTNER/2');

      const routed = await request(server)
        .post(`/api/admin/claims/${id}/route`)
        .set('authorization', `Bearer ${token}`)
        .send({ partnerId: partner.id });

      expect(routed.status).toBe(201);
      expect(routed.body.status).toBe('routed');
      expect(routed.body.flaggedAt).toBeTruthy();

      expect((await move(token, id, 'in_review')).status).toBe(200);
    });
  });

  describe('the timeline', () => {
    it('records every move with its actor and note', async () => {
      const token = await signIn();
      const { policy } = await seedIssuedPolicy(context.db);
      const id = await submitClaim(policy.policyNumber!);

      await move(token, id, 'routed', 'Sending to the underwriter');
      await move(token, id, 'in_review', 'Assessor assigned');

      const detail = await request(server)
        .get(`/api/admin/claims/${id}`)
        .set('authorization', `Bearer ${token}`);

      const timeline = detail.body.timeline as {
        fromStatus: string | null;
        toStatus: string;
        note: string | null;
        actorName: string | null;
      }[];

      expect(timeline).toHaveLength(3);
      expect(timeline[0]).toMatchObject({ fromStatus: null, toStatus: 'received' });
      expect(timeline[1]).toMatchObject({
        fromStatus: 'received',
        toStatus: 'routed',
        note: 'Sending to the underwriter',
        actorName: TEST_ADMIN.name,
      });
      expect(timeline[2]).toMatchObject({ fromStatus: 'routed', toStatus: 'in_review' });
    });

    it('records nothing when a transition is refused', async () => {
      const token = await signIn();
      const { policy } = await seedIssuedPolicy(context.db);
      const id = await submitClaim(policy.policyNumber!);

      await move(token, id, 'approved');

      const events = await context.db.getRepository(ClaimEvent).findBy({ claimId: id });

      expect(events).toHaveLength(1);

      const row = await context.db.getRepository(Claim).findOneByOrFail({ id });
      expect(row.status).toBe('received');
    });
  });

  describe('who may move a claim', () => {
    it('lets operations move claims', async () => {
      const token = await signIn('operations', 'ops@verdure.test');
      const { policy } = await seedIssuedPolicy(context.db);
      const id = await submitClaim(policy.policyNumber!);

      expect((await move(token, id, 'routed')).status).toBe(200);
    });

    it('does not let a viewer move claims', async () => {
      const viewer = await signIn('viewer', 'viewer@verdure.test');
      const { policy } = await seedIssuedPolicy(context.db);
      const id = await submitClaim(policy.policyNumber!);

      const response = await move(viewer, id, 'routed');

      expect(response.status).toBe(403);

      const row = await context.db.getRepository(Claim).findOneByOrFail({ id });
      expect(row.status).toBe('received');
    });

    it('requires authentication', async () => {
      const { policy } = await seedIssuedPolicy(context.db);
      const id = await submitClaim(policy.policyNumber!);

      const response = await request(server)
        .patch(`/api/admin/claims/${id}/status`)
        .send({ status: 'routed' });

      expect(response.status).toBe(401);
    });
  });
});
