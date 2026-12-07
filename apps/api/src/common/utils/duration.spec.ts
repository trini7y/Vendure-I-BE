import { addDuration } from './duration';

describe('addDuration', () => {
  const at = (iso: string) => new Date(iso);
  const iso = (date: Date) => date.toISOString().slice(0, 10);

  it('adds days and weeks', () => {
    expect(iso(addDuration(at('2026-01-01T00:00:00Z'), 30, 'day'))).toBe('2026-01-31');
    expect(iso(addDuration(at('2026-01-01T00:00:00Z'), 2, 'week'))).toBe('2026-01-15');
  });

  it('adds months by the calendar, not by 30 days', () => {
    expect(iso(addDuration(at('2026-01-15T00:00:00Z'), 1, 'month'))).toBe('2026-02-15');
    expect(iso(addDuration(at('2026-01-15T00:00:00Z'), 6, 'month'))).toBe('2026-07-15');
  });

  it('clamps to the last day when the target month is shorter', () => {
    expect(iso(addDuration(at('2026-01-31T00:00:00Z'), 1, 'month'))).toBe('2026-02-28');
    expect(iso(addDuration(at('2024-01-31T00:00:00Z'), 1, 'month'))).toBe('2024-02-29');
    expect(iso(addDuration(at('2026-03-31T00:00:00Z'), 1, 'month'))).toBe('2026-04-30');
  });

  it('rolls over the year', () => {
    expect(iso(addDuration(at('2026-11-15T00:00:00Z'), 3, 'month'))).toBe('2027-02-15');
    expect(iso(addDuration(at('2024-02-29T00:00:00Z'), 1, 'year'))).toBe('2025-02-28');
  });

  it('keeps the time of day', () => {
    const result = addDuration(at('2026-01-15T09:30:00Z'), 1, 'month');
    expect(result.toISOString()).toBe('2026-02-15T09:30:00.000Z');
  });

  it('never produces a date before the start', () => {
    const start = at('2026-01-31T00:00:00Z');
    for (const months of [1, 2, 3, 6, 12, 18]) {
      expect(addDuration(start, months, 'month').getTime()).toBeGreaterThan(start.getTime());
    }
  });
});
