import type { DurationUnit } from '@vpi/shared';

export function addDuration(start: Date, value: number, unit: DurationUnit): Date {
  const result = new Date(start.getTime());

  switch (unit) {
    case 'day':
      result.setUTCDate(result.getUTCDate() + value);
      return result;
    case 'week':
      result.setUTCDate(result.getUTCDate() + value * 7);
      return result;
    case 'month':
      return addMonths(result, value);
    case 'year':
      return addMonths(result, value * 12);
  }
}

function addMonths(date: Date, months: number): Date {
  const dayOfMonth = date.getUTCDate();
  const result = new Date(date.getTime());

  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);

  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();

  result.setUTCDate(Math.min(dayOfMonth, lastDay));
  return result;
}
