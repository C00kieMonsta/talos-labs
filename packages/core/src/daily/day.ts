/**
 * The local calendar day (docs/design/DESIGN-DAILY.md section 2). A day key is YYYY-MM-DD in the
 * person's zone; differences run over the UTC calendar so a 23 or 25 hour day is still one day.
 */

export const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const DAY_MS = 86_400_000;

function partsOf(key: string): { readonly y: number; readonly m: number; readonly d: number } {
  return { y: Number(key.slice(0, 4)), m: Number(key.slice(5, 7)), d: Number(key.slice(8, 10)) };
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function keyOfUtc(ms: number): string {
  const date = new Date(ms);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** The YYYY-MM-DD of `now` in the system zone, or in `timeZone` when given. en-CA is the one locale whose default order is ISO. */
export function localDayKey(now: Date, timeZone?: string): string {
  const options: Intl.DateTimeFormatOptions = { year: "numeric", month: "2-digit", day: "2-digit" };
  if (timeZone !== undefined) {
    options.timeZone = timeZone;
  }
  return new Intl.DateTimeFormat("en-CA", options).format(now);
}

/** The regex and a real date: 2026-02-30 is refused. */
export function isDayKey(value: unknown): value is string {
  if (typeof value !== "string" || !DAY_KEY_PATTERN.test(value)) {
    return false;
  }
  const { y, m, d } = partsOf(value);
  if (m < 1 || m > 12 || d < 1) {
    return false;
  }
  return keyOfUtc(Date.UTC(y, m - 1, d)) === value;
}

/** Whole days from `a` to `b` over the UTC calendar; negative when `b` is earlier. */
export function daysBetween(a: string, b: string): number {
  const pa = partsOf(a);
  const pb = partsOf(b);
  return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / DAY_MS);
}

/** The key `delta` days from `key`, by UTC arithmetic. */
export function shiftDayKey(key: string, delta: number): string {
  const { y, m, d } = partsOf(key);
  return keyOfUtc(Date.UTC(y, m - 1, d) + delta * DAY_MS);
}
