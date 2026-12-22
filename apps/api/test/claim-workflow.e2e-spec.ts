import request from 'supertest';
import type { Server } from 'node:http';
import { Claim, ClaimEvent } from '../src/db/entities';
import { createTestApp, resetDatabase, seedAdmin, TEST_ADMIN, type TestContext } from './helpers/app';
import { seedIssuedPolicy } from './helpers/fixtures';
import { login } from './helpers/auth';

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
    role: 'super_admin' | 'operations' | 'insurer' = 'super_admin',
    email = TEST_ADMIN.email,
  ): Promise<string> {
    await seedAdmin(context.db, role, email);
    return (await login(server, email)).accessToken;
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

    it('does not let an insurer account move claims', async () => {
      const viewer = await signIn('insurer', 'insurer@verdure.test');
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

  describe('claims desk', () => {
    const post = (token: string, path: string, body: object = {}) =>
      request(server).post(`/api/admin/claims/${path}`).set('authorization', `Bearer ${token}`).send(body);

    async function routedClaim(token: string): Promise<string> {
      const { policy, partner } = await seedIssuedPolicy(context.db);
      const id = await submitClaim(policy.policyNumber!);
      await post(token, `${id}/route`, { partnerId: partner.id }).expect(201);
      return id;
    }

    it('records the handoff, the insurer acknowledgement and the decision', async () => {
      const token = await signIn();
      const id = await routedClaim(token);

      const routed = await request(server)
        .get(`/api/admin/claims/${id}`)
        .set('authorization', `Bearer ${token}`)
        .expect(200);
      expect(routed.body.handoffAttempts).toHaveLength(1);
      expect(routed.body.handoffAttempts[0]).toMatchObject({ channel: 'email', result: 'Sent, waiting for acknowledgement' });

      await post(token, `${id}/decision`, { outcome: 'approved', note: 'Approved before acknowledgement' }).expect(409);

      const acknowledged = await post(token, `${id}/acknowledged`, { insurerReference: 'LW-CLM-20931' }).expect(200);
      expect(acknowledged.body).toMatchObject({ status: 'in_review', insurerReference: 'LW-CLM-20931' });

      const decided = await post(token, `${id}/decision`, {
        outcome: 'partly_approved',
        note: 'Repairs approved; the courtesy car is not covered.',
      }).expect(200);
      expect(decided.body).toMatchObject({ status: 'approved', decisionOutcome: 'partly_approved' });

      const byReference = await request(server)
        .get(`/api/admin/claims/by-reference/${decided.body.reference as string}`)
        .set('authorization', `Bearer ${token}`)
        .expect(200);
      expect(byReference.body.id).toBe(id);
    });

    it('keeps internal notes and customer messages apart, and records evidence requests', async () => {
      const token = await signIn();
      const id = await routedClaim(token);

      await post(token, `${id}/messages`, { kind: 'note', body: 'Called the insurer liaison.' }).expect(200);
      await post(token, `${id}/messages`, { kind: 'staff', body: 'We have sent your claim to the insurer.' }).expect(200);

      const due = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
      const requested = await post(token, `${id}/evidence-requests`, {
        items: ['Police report', 'Repair estimate'],
        dueDate: due,
      }).expect(200);

      expect(requested.body.messages.map((m: { kind: string }) => m.kind)).toEqual(['note', 'staff', 'staff']);
      expect(requested.body.evidenceRequests[0]).toMatchObject({ items: ['Police report', 'Repair estimate'], dueDate: due });
      expect(requested.body.evidenceRequested).toBe(true);

      await post(token, `${id}/evidence-requests`, { items: ['Police report'], dueDate: '2000-01-01' }).expect(400);
    });

    it('does not escalate before the agreed acknowledgement time', async () => {
      const token = await signIn();
      const id = await routedClaim(token);

      await post(token, `${id}/handoff/retry`, { channel: 'email' }).expect(200);
      await post(token, `${id}/handoff/escalate`).expect(409);

      await context.db
        .getRepository(Claim)
        .update({ id }, { flaggedAt: new Date(Date.now() - 30 * 3_600_000) });

      const escalated = await post(token, `${id}/handoff/escalate`).expect(200);
      expect(escalated.body.escalatedAt).toEqual(expect.any(String));
      expect(escalated.body.handoffAttempts).toHaveLength(2);
    });

    it('an insurer account cannot work the desk', async () => {
      const owner = await signIn();
      const id = await routedClaim(owner);
      const insurer = await signIn('insurer', 'insurer@verdure.test');

      await post(insurer, `${id}/messages`, { kind: 'note', body: 'Should not be stored.' }).expect(403);
    });
  });
});
