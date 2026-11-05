import type { DailyPort, ReportDiff, ReportStorePort, ScanReport } from "@talos/core";

/**
 * The module registry between the guided core and the daily port (docs/design/DESIGN-DAILY.md section 11).
 * landed() cannot reach the adapters, so both adapter factories bind the port here. Every record
 * call is a no-op until bound, swallows its rejection and never logs: the file is a convenience,
 * not the report. After each call settles the version bumps and every listener fires, so the
 * screens reload after the landing write and the first day's card appears.
 */

let port: DailyPort | null = null;
let version = 0;
const listeners = new Set<() => void>();

export function bindDailyPort(next: DailyPort | null): void {
  port = next;
}

export function boundDailyPort(): DailyPort | null {
  return port;
}

/** Bumps after every record call settles, fulfilled or rejected. */
export function dailyVersion(): number {
  return version;
}

export function subscribeDaily(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function settled(): void {
  version += 1;
  for (const listener of listeners) listener();
}

async function record(call: (bound: DailyPort) => Promise<void>): Promise<void> {
  const bound = port;
  if (bound === null) return;
  try {
    await call(bound);
  } catch {
    // The daily file is a convenience; a failed write changes nothing the person sees.
  } finally {
    settled();
  }
}

/** One row per landed(): the score, the grade and the three diff lengths. Counts only. */
export function recordDailyLanding(report: ScanReport, diff: ReportDiff): Promise<void> {
  return record((bound) =>
    bound.recordLanding({
      score: report.score.value,
      grade: report.score.grade,
      fixed: diff.fixed.length,
      appeared: diff.appeared.length,
      unreadable: diff.unreadable.length,
    }),
  );
}

/** fixedByApp + count. Bound and tested; wired to markFixed once the owner grants core.ts. */
export function recordDailyFix(count: number): Promise<void> {
  return record((bound) => bound.recordFix({ count }));
}

/**
 * The report store with recordScore after every successful saveLast, so the day's last score is
 * right (present, recheck, fix, batch). A Proxy: every other member is the real store's, bound to
 * it, so FileReportStore.current() keeps its private state.
 */
export function withDailyScore<T extends ReportStorePort>(store: T, daily: DailyPort): T {
  return new Proxy(store, {
    get(target, property) {
      if (property === "saveLast") {
        return async (report: ScanReport): Promise<void> => {
          await target.saveLast(report);
          void daily
            .recordScore({ score: report.score.value, grade: report.score.grade })
            .catch(() => undefined)
            .finally(settled);
        };
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}
