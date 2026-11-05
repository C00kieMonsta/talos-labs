/**
 * The clock the daily reading keys on (docs/design/DESIGN-DAILY.md section 2). In the demo, ?today=
 * pins the day through window.__talosDemoToday so the shots are stable; the Tauri build never sets it.
 */
export function dailyNow(): Date {
  if (typeof window !== "undefined" && typeof window.__talosDemoToday === "string") {
    const [y, m, d] = window.__talosDemoToday.split("-").map(Number);
    if (y !== undefined && m !== undefined && d !== undefined && Number.isInteger(y) && Number.isInteger(m) && Number.isInteger(d)) {
      // Local noon: the same key in every zone and clear of a clock change.
      return new Date(y, m - 1, d, 12, 0, 0, 0);
    }
  }
  return new Date();
}

/** Milliseconds from `now` to one second past the next local midnight, at least one second. */
export function msUntilNextLocalMidnight(now: Date): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1, 0);
  return Math.max(1000, next.getTime() - now.getTime());
}
