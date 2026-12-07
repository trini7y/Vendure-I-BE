import { CLAIM_STATUSES, type ClaimStatus } from '@vpi/shared';
import {
  canTransition,
  CLAIM_TRANSITIONS,
  describeTransitionFailure,
  OPEN_CLAIM_STATUSES,
} from './claim-workflow';

describe('claim status workflow', () => {
  it('covers every declared status', () => {
    expect(Object.keys(CLAIM_TRANSITIONS).sort()).toEqual([...CLAIM_STATUSES].sort());
  });

  it('allows the documented path: received -> routed -> in_review', () => {
    expect(canTransition('received', 'routed')).toBe(true);
    expect(canTransition('routed', 'in_review')).toBe(true);
    expect(canTransition('in_review', 'approved')).toBe(true);
    expect(canTransition('approved', 'closed')).toBe(true);
  });

  it('allows rejecting a claim without routing it first', () => {
    expect(canTransition('received', 'rejected')).toBe(true);
  });

  it('never moves backwards', () => {
    const order: ClaimStatus[] = ['received', 'routed', 'in_review'];

    for (let index = 1; index < order.length; index += 1) {
      for (let earlier = 0; earlier < index; earlier += 1) {
        expect(canTransition(order[index], order[earlier])).toBe(false);
      }
    }

    expect(canTransition('approved', 'in_review')).toBe(false);
    expect(canTransition('rejected', 'received')).toBe(false);
  });

  it('treats closed as final', () => {
    expect(CLAIM_TRANSITIONS.closed).toHaveLength(0);

    for (const status of CLAIM_STATUSES) {
      expect(canTransition('closed', status)).toBe(false);
    }
  });

  it('refuses a transition to the same status', () => {
    for (const status of CLAIM_STATUSES) {
      expect(canTransition(status, status)).toBe(false);
    }
  });

  it('lets every status reach closed, so nothing can be stranded', () => {
    for (const status of CLAIM_STATUSES) {
      if (status === 'closed') continue;
      expect(canTransition(status, 'closed')).toBe(true);
    }
  });

  it('counts only the pre-outcome statuses as open', () => {
    expect([...OPEN_CLAIM_STATUSES]).toEqual(['received', 'routed', 'in_review']);
    expect(OPEN_CLAIM_STATUSES).not.toContain('approved');
    expect(OPEN_CLAIM_STATUSES).not.toContain('closed');
  });

  describe('failure messages', () => {
    it('says when a claim is already in that status', () => {
      expect(describeTransitionFailure('received', 'received')).toMatch(/already "received"/);
    });

    it('says when a status is final', () => {
      expect(describeTransitionFailure('closed', 'in_review')).toMatch(/final status/);
    });

    it('otherwise lists what is allowed', () => {
      const message = describeTransitionFailure('received', 'approved');
      expect(message).toContain('routed');
      expect(message).toContain('in_review');
      expect(message).not.toContain('approved,');
    });
  });
});
