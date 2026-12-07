import type { ClaimStatus } from '@vpi/shared';

export const CLAIM_TRANSITIONS: Record<ClaimStatus, readonly ClaimStatus[]> = {
  received: ['routed', 'in_review', 'rejected', 'closed'],
  routed: ['in_review', 'approved', 'rejected', 'closed'],
  in_review: ['approved', 'rejected', 'closed'],
  approved: ['closed'],
  rejected: ['closed'],
  closed: [],
};

export function canTransition(from: ClaimStatus, to: ClaimStatus): boolean {
  return CLAIM_TRANSITIONS[from].includes(to);
}

export const OPEN_CLAIM_STATUSES: readonly ClaimStatus[] = ['received', 'routed', 'in_review'];

export function describeTransitionFailure(from: ClaimStatus, to: ClaimStatus): string {
  if (from === to) {
    return `This claim is already "${from}".`;
  }

  const allowed = CLAIM_TRANSITIONS[from];

  if (allowed.length === 0) {
    return `"${from}" is a final status; this claim can no longer be moved.`;
  }

  return `A claim that is "${from}" can only move to: ${allowed.join(', ')}.`;
}
