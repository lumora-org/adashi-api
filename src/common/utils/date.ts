const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Parse a YYYY-MM-DD string as a UTC date. Throws on invalid input. */
export function parseDateOnly(value: string): Date {
  if (!DATE_ONLY_RE.test(value)) {
    throw new Error(`Invalid date-only string: ${value}`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date-only string: ${value}`);
  }
  return date;
}

/** Format a Date as YYYY-MM-DD in UTC. */
export function toDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Add whole days to a YYYY-MM-DD string (UTC). */
export function addDays(dateOnly: string, days: number): string {
  const date = parseDateOnly(dateOnly);
  date.setUTCDate(date.getUTCDate() + days);
  return toDateOnly(date);
}

/** Add whole months to a YYYY-MM-DD string (UTC, clamping day-of-month). */
export function addMonths(dateOnly: string, months: number): string {
  const date = parseDateOnly(dateOnly);
  const originalDay = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const daysInMonth = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  ).getUTCDate();
  date.setUTCDate(Math.min(originalDay, daysInMonth));
  return toDateOnly(date);
}

/** End-of-day timestamp (UTC) for a YYYY-MM-DD due date. */
export function endOfDayUtc(dateOnly: string): Date {
  const date = parseDateOnly(dateOnly);
  date.setUTCHours(23, 59, 59, 999);
  return date;
}
