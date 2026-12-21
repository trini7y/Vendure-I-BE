import { COMPREHENSIVE_RATE, GROUP_LIFE_MIN_MULTIPLE, PA_PLANS, TERM_LIFE_PLANS, fieldShown, questionsFor, vehicleOf, type PaPlan } from './questions';

/**
 * The rating rules for products priced online, worked out on the server from checked answers. Amounts here are
 * whole naira, as the insurers publish them; the quote stores them in kobo. Motor uses the insurers' published
 * rates (third-party fixed per vehicle type; comprehensive 5% of the vehicle's value).
 */

export type PayPlan = 'once' | 'half' | 'monthly';
export const PAY_PLANS: readonly PayPlan[] = ['once', 'half', 'monthly'];

export type Priced = {
  lengths: { months: 12 | 6 | 3; amount: number }[];
  months: 12 | 6 | 3;
  payPlans: PayPlan[];
  excess: number | null;
  details: { label: string; value: string }[];
  summary: string;
};

export type Rating =
  | { result: 'quote'; quote: Priced }
  | { result: 'review'; reason: string; summary: string }
  | { result: 'declined'; reason: string };

export const QUOTE_HOLD_MS = 2 * 24 * 60 * 60_000;

const TERMS_VERSION: Record<string, number> = { motor: 4 };
export const currentTerms = (productKey: string) => TERMS_VERSION[productKey] ?? 1;

const round = (n: number, to = 100) => Math.round(n / to) * to;

/** What one instalment and the total come to, in the same unit as `amount`. Instalments are rounded in naira. */
export function instalments(amountMinor: number, pay: PayPlan) {
  const naira = amountMinor / 100;
  if (pay === 'half') {
    const each = round((naira * 1.016) / 2) * 100;
    return { count: 2, each, total: each * 2, extra: each * 2 - amountMinor, today: each };
  }
  if (pay === 'monthly') {
    const each = round((naira * 1.03) / 10, 25) * 100;
    return { count: 10, each, total: each * 10, extra: each * 10 - amountMinor, today: each };
  }
  return { count: 1, each: amountMinor, total: amountMinor, extra: 0, today: amountMinor };
}

const num = (v: string | undefined) => Number(String(v ?? '').replace(/[^\d]/g, '')) || 0;
const ngn = (n: number) => `NGN ${n.toLocaleString('en-NG')}`;

export function rate(
  productKey: string,
  insurer: string,
  eligibility: Record<string, string>,
  answers: Record<string, string>,
  contactName: string | null,
): Rating {
  const set = questionsFor(productKey);
  const review = set?.eligibility.questions.find((q) => q.review?.includes(eligibility[q.id]));

  if (productKey === 'motor') {
    const summary = motorSummary(answers);
    if (eligibility.use === 'hire') return { result: 'review', reason: `${insurer} prices vehicles used for hire or reward from your answers.`, summary };
    if (review) return { result: 'review', reason: `${insurer} checks past claims before it prices this vehicle.`, summary };
    if (answers.cover === 'tpft') return { result: 'review', reason: `${insurer} prices third-party, fire and theft cover from your answers.`, summary };
    const vehicle = vehicleOf(answers);
    const details = motorDetails(answers, contactName);
    if (answers.cover === 'third_party') {
      return { result: 'quote', quote: { lengths: [{ months: 12, amount: vehicle.thirdParty }], months: 12, payPlans: ['once'], excess: null, details, summary } };
    }
    const value = num(answers.value);
    if (value > 60_000_000) return { result: 'declined', reason: `${insurer} does not cover vehicles worth over NGN 60,000,000 online.` };
    return {
      result: 'quote',
      quote: { lengths: [{ months: 12, amount: round(value * COMPREHENSIVE_RATE) }], months: 12, payPlans: ['once', 'half', 'monthly'], excess: 15_000, details, summary },
    };
  }

  if (productKey === 'hmii') {
    const sum = num(answers.sumInsured);
    const summary = `${answers.crop} · ${answers.hectares} ha · ${answers.farmName}`;
    if (review || answers.refused === 'yes') return { result: 'review', reason: `${insurer} looks at past losses and refusals before it prices this crop.`, summary };
    const r = 0.035 + (answers.irrigation === 'no' ? 0.01 : 0) + (['Flood', 'Drought'].includes(answers.threat) ? 0.005 : 0);
    return {
      result: 'quote',
      quote: {
        lengths: [{ months: 6, amount: Math.max(10_000, round(sum * r)) }],
        months: 6,
        payPlans: ['once'],
        excess: round(sum * 0.2, 500),
        details: [
          { label: 'Crop', value: `${answers.crop}, ${answers.hectares} ha` },
          { label: 'Farm', value: `${answers.farmName}, ${answers.farmAddress}` },
          { label: 'Season', value: `${answers.planting} to ${answers.harvest}` },
          { label: 'Amount insured', value: ngn(sum) },
        ],
        summary,
      },
    };
  }

  if (productKey === 'individual-life') {
    const plan = TERM_LIFE_PLANS[answers.plan as keyof typeof TERM_LIFE_PLANS];
    if (!plan) return { result: 'declined', reason: `${insurer} does not offer that plan online.` };
    const cover = ngn(plan.cover);
    const summary = `${cover} term life · 1 year`;
    if (review) return { result: 'review', reason: `${insurer} looks at hazardous activities before it confirms this cover.`, summary };
    return {
      result: 'quote',
      quote: {
        lengths: [{ months: 12, amount: plan.premium }],
        months: 12,
        payPlans: ['once'],
        excess: null,
        details: [
          { label: 'Cover', value: `${cover} on death during the year` },
          { label: 'Beneficiary', value: `${answers.beneficiary} (${answers.relationship})` },
          { label: 'Renewal', value: 'Yearly, at the price then in force' },
        ],
        summary,
      },
    };
  }

  if (productKey === 'personal-accident') {
    const plan = PA_PLANS[answers.plan as PaPlan];
    if (!plan) return { result: 'declined', reason: `${insurer} does not offer that plan online.` };
    const cover = ngn(plan.cover);
    const summary = `${plan.label} · up to ${cover}`;
    if (review || answers.medical === 'yes') return { result: 'review', reason: `${insurer} looks at your work, activities and health before it prices this cover.`, summary };
    return {
      result: 'quote',
      quote: {
        lengths: [{ months: 12, amount: plan.premium }],
        months: 12,
        payPlans: ['once'],
        excess: null,
        details: [
          { label: 'Cover', value: `Up to ${cover} for accidental death or permanent disability, and medical expenses after an accident` },
          { label: 'Beneficiary', value: `${answers.beneficiary} (${answers.relationship})` },
        ],
        summary,
      },
    };
  }

  if (productKey === 'property') {
    return { result: 'review', reason: `${insurer} prices each property from its details.`, summary: `${eligibility.type === 'commercial' ? 'Business premises · ' : ''}${answers.cover} · ${answers.address}` };
  }

  if (productKey === 'group-life') {
    const multiple = answers.basis === 'higher' ? Math.max(GROUP_LIFE_MIN_MULTIPLE, num(answers.multiple)) : GROUP_LIFE_MIN_MULTIPLE;
    return { result: 'review', reason: `${insurer} prices group life from its group rate and your register.`, summary: `${num(answers.registerEmployees)} employees · ${multiple} times annual pay` };
  }

  return { result: 'declined', reason: `${insurer} does not price this cover online yet. Speak to an advisor instead.` };
}

const COVER_LABELS: Record<string, string> = { third_party: 'Third-party', tpft: 'Third-party, fire and theft', comprehensive: 'Comprehensive' };

function motorSummary(a: Record<string, string>) {
  return `${a.model || a.make || vehicleOf(a).label} ${num(a.year) || ''} · ${String(a.plate ?? '').toUpperCase()}`.replace('  ', ' ');
}

function motorDetails(a: Record<string, string>, contactName: string | null) {
  const vehicle = vehicleOf(a);
  const value = num(a.value);
  const cover =
    a.cover === 'third_party'
      ? `Third-party, up to ${ngn(vehicle.damage)} property damage`
      : a.cover === 'comprehensive'
        ? `Comprehensive, 5% of ${ngn(value)}`
        : `${COVER_LABELS[a.cover] ?? 'Motor'}${value ? ` on ${ngn(value)}` : ''}`;
  return [
    { label: 'Vehicle', value: `${vehicle.label} · ${motorSummary(a)}` },
    { label: 'Cover', value: cover },
    ...(a.lender ? [{ label: 'Interest noted', value: a.lender }] : []),
    { label: 'Main driver', value: a.driver === 'other' ? a.driverName || 'Someone else' : (contactName ?? 'You') },
  ];
}

const EXTRA_LABELS: Record<string, string> = { money: 'Money', fidelity: 'Fidelity guarantee', bi: 'Business interruption', git: 'Goods in transit' };

function groupLifeCover(a: Record<string, string>) {
  const multiple = a.basis === 'higher' ? Math.max(GROUP_LIFE_MIN_MULTIPLE, num(a.multiple)) : GROUP_LIFE_MIN_MULTIPLE;
  const pay = num(a.registerPay);
  return { multiple, employees: num(a.registerEmployees), sumAssured: pay * multiple };
}

/**
 * The schedule for a price an insurer sent back on a proposal it reviewed: one 12-month term, paid at once, at the
 * insurer's amount. Amounts are whole naira, like the rest of this file.
 */
export function insurerPriced(
  productKey: string,
  answers: Record<string, string>,
  contactName: string | null,
  summary: string,
  amount: number,
  excess: number | null,
): Priced {
  const details =
    productKey === 'motor'
      ? motorDetails(answers, contactName)
      : productKey === 'group-life'
        ? (() => {
            const c = groupLifeCover(answers);
            return [
              { label: 'Employees', value: String(c.employees) },
              { label: 'Cover', value: `${c.multiple} times each employee’s annual pay` },
              { label: 'Total sum assured', value: ngn(c.sumAssured) },
            ];
          })()
        : productKey === 'property'
          ? [
              { label: 'Property', value: answers.address },
              { label: 'Cover', value: answers.cover },
              ...(num(answers.building) ? [{ label: 'Building', value: ngn(num(answers.building)) }] : []),
              { label: 'Contents', value: ngn(num(answers.contents)) },
              ...(answers.extras
                ? [{ label: 'Extra covers', value: answers.extras.split('|').map((x) => EXTRA_LABELS[x] ?? x).join(', ') }]
                : []),
            ]
          : [];
  return {
    lengths: [{ months: 12, amount }],
    months: 12,
    payPlans: ['once'],
    excess,
    details: details.filter((d) => d.value),
    summary,
  };
}

/** The proposal as the insurer reads it: each question asked, with the answer given. */
export function proposalRows(
  productKey: string,
  eligibility: Record<string, string>,
  answers: Record<string, string>,
): { label: string; value: string }[] {
  const set = questionsFor(productKey);
  if (!set) return [];
  const seen = { ...eligibility, ...answers };
  const asked = set.eligibility.questions
    .filter((q) => eligibility[q.id])
    .map((q) => ({ label: q.label, value: q.choices.find((c) => c.value === eligibility[q.id])?.label ?? eligibility[q.id] }));
  const given = set.application.sections
    .flatMap((s) =>
      s.fields.map((f) =>
        s.title === 'Beneficiary'
          ? { ...f, label: `Beneficiary: ${f.label.replace(/ to you$/, '').replace(/^Their /, '').toLowerCase()}` }
          : f,
      ),
    )
    .filter((f) => fieldShown(f, seen) && answers[f.id])
    .map((f) => {
      const v = answers[f.id];
      const label = (x: string) => (f.kind === 'choice' || f.kind === 'multi' ? (f.choices.find((c) => c.value === x)?.label ?? x) : x);
      const value =
        f.kind === 'multi'
          ? v.split('|').map(label).join(', ')
          : f.kind === 'money'
            ? ngn(num(v))
            : label(v);
      return { label: f.label, value };
    });
  if (productKey === 'group-life' && answers.registerEmployees) {
    const c = groupLifeCover(answers);
    given.push({ label: 'Total sum assured', value: `${ngn(c.sumAssured)} (${c.multiple} times annual pay)` });
  }
  return [...asked, ...given];
}
