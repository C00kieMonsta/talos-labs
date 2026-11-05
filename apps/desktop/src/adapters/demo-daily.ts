import type { DailyFixInput, DailyHistory, DailyLandingInput, DailyPort, DailyScoreInput, DayRow } from "@talos/core";
import { EMPTY_DAILY_HISTORY, PROBE_IDS, emptyRow, localDayKey, recordFix, recordLanding, recordScore, shiftDayKey } from "@talos/core";
import { dailyNow } from "../daily/clock";
import { recordDemoCall } from "./demo-shared";

/**
 * The seeded daily history for the demo (docs/design/DESIGN-DAILY.md section 5, "Demo"). The ?daily=
 * param picks the seed; ?today= pins the end date through dailyNow(). The port keeps the history
 * in memory and applies the core reducers on each record, as Rust does, so a landing in the walk
 * adds today's check-up the way the real file would.
 */

export type DailyDemoState = "calm" | "fix" | "act" | "fog" | "first" | "checked" | "none";
export const DAILY_DEMO_STATES: readonly DailyDemoState[] = ["calm", "fix", "act", "fog", "first", "checked", "none"];

export interface DailyDemoFlags {
  /** ?daily= picks the seed; null is calm. */
  readonly daily: DailyDemoState | null;
  /** ?today= as YYYY-MM-DD; null is the real local date. */
  readonly today: string | null;
}

export const DEFAULT_DAILY_DEMO: DailyDemoFlags = { daily: null, today: null };

/** A calm, scored, watched day. */
function calmRow(date: string, score: number, over: Partial<DayRow> = {}): DayRow {
  return { ...emptyRow(date), score, grade: "fair", checkups: 1, cycles: 24, ...over };
}

/** `count` rows ending on `todayKey`, oldest first, each built from its index (0 is the oldest). */
function rows(todayKey: string, count: number, build: (date: string, index: number) => DayRow): DayRow[] {
  return Array.from({ length: count }, (_, index) => build(shiftDayKey(todayKey, index - (count - 1)), index));
}

export function seedDailyHistory(state: DailyDemoState, todayKey: string): DailyHistory {
  switch (state) {
    case "calm":
      return { version: 1, days: rows(todayKey, 30, (date) => calmRow(date, 72)) };
    case "fix":
      // Days 1 to 3 at 68, day 4 at 72 with the fix, then 72.
      return { version: 1, days: rows(todayKey, 7, (date, index) => (index < 3 ? calmRow(date, 68) : index === 3 ? calmRow(date, 72, { fixedByApp: 1 }) : calmRow(date, 72))) };
    case "act":
      // Day 5 held an act now with three changes; days 6 and 7 are worth a look, one change on day 6.
      return {
        version: 1,
        days: rows(todayKey, 7, (date, index) => (index === 4 ? calmRow(date, 72, { worst: "act_now", changes: 3 }) : index === 5 ? calmRow(date, 72, { worst: "keep_an_eye", changes: 1 }) : index === 6 ? calmRow(date, 72, { worst: "keep_an_eye" }) : calmRow(date, 72))),
      };
    case "fog":
      return { version: 1, days: [...rows(shiftDayKey(todayKey, -1), 30, (date) => calmRow(date, 72)), { ...emptyRow(todayKey), cycles: 4, unavailableMax: PROBE_IDS.length }] };
    case "first":
      return { version: 1, days: [calmRow(todayKey, 72, { cycles: 4 })] };
    case "checked":
      return { version: 1, days: [...rows(shiftDayKey(todayKey, -1), 6, (date) => calmRow(date, 72)), calmRow(todayKey, 72, { cycles: 0 })] };
    case "none":
      return EMPTY_DAILY_HISTORY;
  }
}

export class DemoDaily implements DailyPort {
  private history: DailyHistory;
  private readonly inert: boolean;

  constructor(flags: DailyDemoFlags) {
    const state = flags.daily ?? "calm";
    this.inert = state === "none";
    this.history = seedDailyHistory(state, localDayKey(dailyNow()));
  }

  async load(): Promise<DailyHistory> {
    return this.history;
  }

  async recordLanding(input: DailyLandingInput): Promise<void> {
    if (this.inert) return;
    recordDemoCall({ kind: "dailyRecordLanding", ...(input.score === null ? {} : { arg: input.score }) });
    this.history = recordLanding(this.history, { date: localDayKey(dailyNow()), ...input });
  }

  async recordScore(input: DailyScoreInput): Promise<void> {
    if (this.inert) return;
    recordDemoCall({ kind: "dailyRecordScore", ...(input.score === null ? {} : { arg: input.score }) });
    this.history = recordScore(this.history, { date: localDayKey(dailyNow()), ...input });
  }

  async recordFix(input: DailyFixInput): Promise<void> {
    if (this.inert) return;
    recordDemoCall({ kind: "dailyRecordFix", arg: input.count });
    this.history = recordFix(this.history, { date: localDayKey(dailyNow()), count: input.count });
  }

  async clear(): Promise<void> {
    this.history = EMPTY_DAILY_HISTORY;
  }
}
