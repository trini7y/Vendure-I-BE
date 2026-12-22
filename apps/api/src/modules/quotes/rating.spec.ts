import { addDays, checkAnswers } from './answers';
import { insurerPriced, instalments, proposalRows, rate } from './rating';

const TODAY = '2026-12-17';

const lifeAnswers = {
  plan: 'lw1000',
  marital: 'Married',
  smoking: 'Never',
  existing: 'None',
  beneficiary: 'Chiamaka Okafor',
  relationship: 'Spouse',
  beneficiaryPhone: '0803 123 4567',
  start: addDays(TODAY, 3),
};

describe('quote rating', () => {
  it('checks answers and prices individual life from the plan table', () => {
    const checked = checkAnswers(
      'individual-life',
      { lifeAssured: 'me', hazardous: 'no' },
      { ...lifeAnswers, unasked: 'dropped' },
      TODAY,
    );

    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.answers).not.toHaveProperty('unasked');
    expect(checked.notOnline).toBe(false);

    const rating = rate('individual-life', 'Leadway', checked.eligibility, checked.answers, null);
    expect(rating.result).toBe('quote');
    if (rating.result !== 'quote') return;
    expect(rating.quote.lengths).toEqual([{ months: 12, amount: 10_000 }]);
  });

  it('refuses answers that are missing or out of range', () => {
    const checked = checkAnswers(
      'individual-life',
      { lifeAssured: 'me', hazardous: 'maybe' },
      { ...lifeAnswers, plan: '', start: TODAY },
      TODAY,
    );

    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(Object.keys(checked.errors).sort()).toEqual(['hazardous', 'plan', 'start']);
  });

  it('marks cover for someone else as not sold online', () => {
    const checked = checkAnswers(
      'individual-life',
      { lifeAssured: 'other', hazardous: 'no' },
      lifeAnswers,
      TODAY,
    );
    expect(checked.ok && checked.notOnline).toBe(true);
  });

  it('sends hazardous activities to the insurer to price', () => {
    const rating = rate('individual-life', 'Leadway', { lifeAssured: 'me', hazardous: 'yes' }, lifeAnswers, null);
    expect(rating.result).toBe('review');
  });

  it('declines products with no question set', () => {
    expect(checkAnswers('unknown-product', {}, {}, TODAY).ok).toBe(false);
  });

  it('works out instalments in kobo, rounded to whole naira steps', () => {
    expect(instalments(1_000_000, 'once')).toEqual({
      count: 1,
      each: 1_000_000,
      total: 1_000_000,
      extra: 0,
      today: 1_000_000,
    });

    const half = instalments(1_000_000, 'half');
    expect(half.count).toBe(2);
    expect(half.each % 10_000).toBe(0);
    expect(half.total).toBe(half.each * 2);
    expect(half.today).toBe(half.each);

    const monthly = instalments(1_000_000, 'monthly');
    expect(monthly.count).toBe(10);
    expect(monthly.each % 2_500).toBe(0);
    expect(monthly.total).toBeGreaterThan(1_000_000);
  });

  it('builds a 12-month, pay-at-once quote at the insurer\'s price', () => {
    const priced = insurerPriced(
      'property',
      { address: '12 Bode Thomas St, Surulere', cover: 'Fire and special perils', building: '45000000', contents: '6000000', extras: 'money|bi' },
      null,
      'Fire and special perils · 12 Bode Thomas St',
      185_000,
      25_000,
    );

    expect(priced.lengths).toEqual([{ months: 12, amount: 185_000 }]);
    expect(priced.payPlans).toEqual(['once']);
    expect(priced.excess).toBe(25_000);
    expect(priced.details).toEqual(
      expect.arrayContaining([
        { label: 'Building', value: 'NGN 45,000,000' },
        { label: 'Extra covers', value: 'Money, Business interruption' },
      ]),
    );
  });

  it('lists the proposal as the insurer reads it, with choice labels', () => {
    const rows = proposalRows('individual-life', { lifeAssured: 'me', hazardous: 'yes' }, lifeAnswers);

    expect(rows).toEqual(
      expect.arrayContaining([
        { label: 'Do you take part in hazardous activities?', value: 'Yes' },
        expect.objectContaining({ value: 'Chiamaka Okafor' }),
      ]),
    );
  });
});
