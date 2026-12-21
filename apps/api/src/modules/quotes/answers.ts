import { fieldShown, questionsFor, type Field, type QuestionSet } from './questions';

export function isDay(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export const lagosToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const digits = (v: string) => v.replace(/[^\d]/g, '');

/** One answer against its field, as the web checks it: the value to keep, or an error. */
export function checkField(f: Field, raw: string, today: string): { value: string; error?: string } {
  const v = raw.trim();
  if (!v) return 'optional' in f && f.optional ? { value: '' } : { value: '', error: f.error };
  switch (f.kind) {
    case 'multi': {
      const picked = [...new Set(v.split('|'))].filter((x) => f.choices.some((c) => c.value === x));
      return picked.length ? { value: picked.join('|') } : { value: '', error: f.error };
    }
    case 'file':
      // The file itself stays with the website and goes to the insurer with the proposal; only its name is kept.
      return { value: v.slice(0, 120) };
    case 'text': {
      const value = v.slice(0, f.max ?? 120);
      if (f.pattern && !new RegExp(f.pattern).test(value)) return { value, error: f.error };
      return { value: f.id === 'plate' ? value.toUpperCase() : value };
    }
    case 'select':
      return f.options.includes(v) ? { value: v } : { value: '', error: f.error };
    case 'choice':
      return f.choices.some((c) => c.value === v) ? { value: v } : { value: '', error: f.error };
    case 'number': {
      const value = v.slice(0, 8);
      const n = /^\d+$/.test(value) ? Number(value) : NaN;
      return n >= f.min && n <= f.max ? { value: String(n) } : { value, error: f.error };
    }
    case 'money': {
      const d = digits(v).slice(0, 13);
      const n = d ? Number(d) : NaN;
      if (!d || !/^(NGN)?\s*[\d,\s]+$/i.test(v)) return { value: v.slice(0, 24), error: f.error };
      return n >= f.min && n <= f.max ? { value: String(n) } : { value: v.slice(0, 24), error: f.error };
    }
    case 'date': {
      const value = v.slice(0, 10);
      if (!isDay(value)) return { value, error: f.error };
      if (f.startDate && (value < addDays(today, 2) || value > addDays(today, 60))) return { value, error: f.error };
      if (f.future && (value < today || value > addDays(today, 3_660))) return { value, error: f.error };
      return { value };
    }
  }
}

export type CheckedAnswers =
  | { ok: true; set: QuestionSet; eligibility: Record<string, string>; answers: Record<string, string>; notOnline: boolean }
  | { ok: false; errors: Record<string, string> };

/**
 * Every eligibility and application answer for a product, checked against its question set. Answers to questions
 * that are not asked are dropped, so nothing unchecked reaches the price or the insurer.
 */
export function checkAnswers(
  productKey: string,
  eligibilityIn: Record<string, unknown>,
  answersIn: Record<string, unknown>,
  today = lagosToday(),
): CheckedAnswers {
  const set = questionsFor(productKey);
  if (!set) return { ok: false, errors: { product: 'This cover cannot be priced online.' } };

  const errors: Record<string, string> = {};
  const eligibility: Record<string, string> = {};
  let notOnline = false;
  for (const q of set.eligibility.questions) {
    const v = String(eligibilityIn[q.id] ?? '');
    if (!q.choices.some((c) => c.value === v)) errors[q.id] = 'Choose an answer.';
    else {
      eligibility[q.id] = v;
      if (q.notOnline?.includes(v)) notOnline = true;
    }
  }

  const answers: Record<string, string> = {};
  const fields = set.application.sections.flatMap((s) => s.fields);
  const chosen: Record<string, string> = { ...eligibility };
  for (const f of fields) if (f.kind !== 'file') chosen[f.id] = String(answersIn[f.id] ?? '');
  for (const f of fields) {
    if (!fieldShown(f, chosen)) continue;
    const r = checkField(f, String(answersIn[f.id] ?? '').slice(0, 2000), today);
    if (r.error) errors[f.id] = r.error;
    else if (r.value) answers[f.id] = r.value;
    if (f.kind === 'file') {
      // The website reads the uploaded register; its head count and pay total come with it.
      for (const extra of ['Employees', 'Pay']) {
        const v = digits(String(answersIn[`${f.id}${extra}`] ?? '')).slice(0, 13);
        if (v) answers[`${f.id}${extra}`] = v;
      }
    }
  }

  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, set, eligibility, answers, notOnline };
}
