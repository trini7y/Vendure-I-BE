import type { Policy } from '../../db/entities';
import type { PolicyDocumentView } from '../policies/policy-documents.service';

export interface CustomerPolicyView {
  id: string;
  policyNumber: string | null;
  status: Policy['status'];
  product: { slug: string; title: string };
  insurer: string | null;
  /** What the policy covers, in a line: the vehicle, the property, the plan. */
  covered: string | null;
  startDate: string | null;
  endDate: string | null;
  issuedAt: Date | null;
  orderReference: string | null;
  /** The premium for the whole term, before any instalment charge. */
  premiumMinor: number | null;
  months: number | null;
  payPlan: string | null;
  schedule: { label: string; value: string }[];
  documents: PolicyDocumentView[];
  createdAt: Date;
}

const lagosDay = (d: Date | null) => (d ? d.toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }) : null);

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const int = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * A policy as its holder sees it. The answers, contact details and storage keys it was issued with stay on the
 * server: only the schedule the insurer issued is shown.
 */
export function customerPolicyView(p: Policy, documents: PolicyDocumentView[] = []): CustomerPolicyView {
  const d = p.details ?? {};
  const summary = str(d.summary);
  const title = p.product?.title ?? 'Insurance policy';
  const schedule = Array.isArray(d.schedule)
    ? (d.schedule as unknown[]).flatMap((r) => {
        const row = r as { label?: unknown; value?: unknown };
        return typeof row?.label === 'string' && typeof row?.value === 'string' ? [{ label: row.label, value: row.value }] : [];
      })
    : [];

  return {
    id: p.id,
    policyNumber: p.policyNumber,
    status: p.status,
    product: { slug: p.product?.slug ?? '', title },
    insurer: p.partner?.name ?? p.product?.partner?.name ?? null,
    covered: summary ? summary.replace(new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*`), '') : null,
    startDate: lagosDay(p.startsAt),
    endDate: lagosDay(p.endsAt),
    issuedAt: p.issuedAt,
    orderReference: str(d.orderReference),
    premiumMinor: int(d.premiumMinor),
    months: int(d.months),
    payPlan: str(d.payPlan),
    schedule,
    documents,
    createdAt: p.createdAt,
  };
}
