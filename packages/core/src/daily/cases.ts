import { daysBetween, localDayKey, shiftDayKey } from "./day";
import { buildDayDocument, FOG_UNAVAILABLE } from "./document";
import { emptyRow, parseDailyHistory, recordCycle, recordFix, recordLanding, recordScore, type CycleInput, type FixInput, type LandingInput, type ScoreInput } from "./history";
import { DAILY_LIMITS, EMPTY_DAILY_HISTORY, type DailyHistory, type DayRow } from "./types";

/**
 * The parity cases written to packages/core/fixtures/daily-cases.json. The inputs are hand-written;
 * every expected value is computed by the TypeScript functions so the Rust mirror
 * (apps/desktop/src-tauri/src/daily.rs) is pinned to this file, not to a second opinion.
 */

export const TODAY = "2026-10-17";

export interface DayKeyCase {
  readonly name: string;
  readonly instant: string;
  readonly zone: string;
  readonly offsetMinutes: number;
  readonly key: string;
}

export interface DaysBetweenCase {
  readonly a: string;
  readonly b: string;
  readonly days: number;
}

export type ReducerStep =
  | ({ readonly kind: "landing" } & LandingInput)
  | ({ readonly kind: "score" } & ScoreInput)
  | ({ readonly kind: "fix" } & FixInput)
  | ({ readonly kind: "cycle" } & CycleInput);

export interface ReducerCase {
  readonly name: string;
  readonly start: DailyHistory;
  readonly steps: readonly ReducerStep[];
  readonly expected: DailyHistory;
}

export interface ParseCase {
  readonly name: string;
  readonly raw: unknown;
  readonly expected: DailyHistory;
}

export interface DocumentCase {
  readonly name: string;
  readonly history: DailyHistory;
  /** The day key the document is built for. */
  readonly today: string;
  readonly calmStreak: number;
  readonly fog: boolean;
  readonly previousScore: number | null;
  readonly trend7: readonly (number | null)[];
}

export interface DailyCases {
  readonly limits: typeof DAILY_LIMITS;
  readonly fogUnavailable: number;
  readonly dayKeys: readonly DayKeyCase[];
  readonly daysBetween: readonly DaysBetweenCase[];
  readonly reducers: readonly ReducerCase[];
  readonly parse: readonly ParseCase[];
  readonly documents: readonly DocumentCase[];
}

function dayKeyCase(name: string, instant: string, zone: string, offsetMinutes: number): DayKeyCase {
  return { name, instant, zone, offsetMinutes, key: localDayKey(new Date(instant), zone) };
}

function daysBetweenCase(a: string, b: string): DaysBetweenCase {
  return { a, b, days: daysBetween(a, b) };
}

/** A calm row with one hourly watch and one scored check-up. */
export function calmRow(date: string, over: Partial<DayRow> = {}): DayRow {
  return { ...emptyRow(date), score: 72, grade: "fair", checkups: 1, cycles: 24, ...over };
}

function history(...days: readonly DayRow[]): DailyHistory {
  return { version: 1, days };
}

/** `n` calm rows ending on `last`, oldest first. */
function calmRows(last: string, n: number): readonly DayRow[] {
  const out: DayRow[] = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    out.push(calmRow(shiftDayKey(last, -i)));
  }
  return out;
}

/** Replays the steps through the reducers. */
export function replay(start: DailyHistory, steps: readonly ReducerStep[]): DailyHistory {
  let current = start;
  for (const step of steps) {
    switch (step.kind) {
      case "landing":
        current = recordLanding(current, step);
        break;
      case "score":
        current = recordScore(current, step);
        break;
      case "fix":
        current = recordFix(current, step);
        break;
      case "cycle":
        current = recordCycle(current, step);
        break;
    }
  }
  return current;
}

function reducerCase(name: string, start: DailyHistory, steps: readonly ReducerStep[]): ReducerCase {
  return { name, start, steps, expected: replay(start, steps) };
}

function cycle(date: string, rating: CycleInput["rating"] = "calm", changed = false, unavailable = 0): ReducerStep {
  return { kind: "cycle", date, rating, changed, unavailable };
}

function landing(date: string, over: Partial<Omit<LandingInput, "date">> = {}): ReducerStep {
  return { kind: "landing", date, score: 72, grade: "fair", fixed: 0, appeared: 0, unreadable: 0, ...over };
}

function parseCase(name: string, raw: unknown): ParseCase {
  return { name, raw, expected: parseDailyHistory(raw) };
}

function documentCase(name: string, h: DailyHistory, today: string = TODAY): DocumentCase {
  const doc = buildDayDocument(h, new Date(`${today}T12:00:00.000Z`), "UTC");
  return { name, history: h, today, calmStreak: doc.calmStreak, fog: doc.fog, previousScore: doc.previous?.score ?? null, trend7: doc.trend7 };
}

const YESTERDAY = shiftDayKey(TODAY, -1);
const TWO_AGO = shiftDayKey(TODAY, -2);
const THREE_AGO = shiftDayKey(TODAY, -3);

/** Ninety rows ending yesterday, so the next day is the 91st. */
const NINETY = history(...calmRows(YESTERDAY, DAILY_LIMITS.maxDays));

export const DAILY_CASES: DailyCases = {
  limits: DAILY_LIMITS,
  fogUnavailable: FOG_UNAVAILABLE,
  dayKeys: [
    // The UK goes back on 2026-10-25 at 01:00 UTC; both instants fall on the 25-hour day.
    dayKeyCase("london-before-clock-change", "2026-10-24T23:30:00.000Z", "Europe/London", 60),
    dayKeyCase("london-after-midnight", "2026-10-25T00:30:00.000Z", "Europe/London", 60),
    dayKeyCase("london-after-clock-change", "2026-10-25T02:30:00.000Z", "Europe/London", 0),
    dayKeyCase("london-noon", "2026-10-17T11:30:00.000Z", "Europe/London", 60),
    dayKeyCase("auckland-same-instant", "2026-10-17T11:30:00.000Z", "Pacific/Auckland", 780),
    dayKeyCase("london-just-before-midnight", "2026-10-17T22:59:00.000Z", "Europe/London", 60),
    dayKeyCase("london-just-after-midnight", "2026-10-17T23:01:00.000Z", "Europe/London", 60),
    dayKeyCase("utc-midnight", "2026-10-17T00:00:00.000Z", "UTC", 0),
  ],
  daysBetween: [daysBetweenCase("2026-10-24", "2026-10-26"), daysBetweenCase("2026-03-28", "2026-03-30"), daysBetweenCase(TODAY, TODAY), daysBetweenCase(TODAY, YESTERDAY), daysBetweenCase("2025-12-31", "2026-01-01"), daysBetweenCase("2026-02-28", "2026-03-01")],
  reducers: [
    reducerCase("cycle-on-a-new-day-creates-the-row", EMPTY_DAILY_HISTORY, [cycle(TODAY)]),
    reducerCase("three-cycles-sum-to-3", EMPTY_DAILY_HISTORY, [cycle(TODAY), cycle(TODAY), cycle(TODAY)]),
    reducerCase("worst-keeps-act-now-after-a-calm-cycle", EMPTY_DAILY_HISTORY, [cycle(TODAY, "act_now", true), cycle(TODAY, "calm")]),
    reducerCase("worst-rises-from-look-to-act", EMPTY_DAILY_HISTORY, [cycle(TODAY, "keep_an_eye", true), cycle(TODAY, "act_now", true)]),
    reducerCase("changes-count-the-changed-cycles", EMPTY_DAILY_HISTORY, [cycle(TODAY, "calm", true), cycle(TODAY, "calm", false), cycle(TODAY, "keep_an_eye", true)]),
    reducerCase("unavailable-max-keeps-the-largest", EMPTY_DAILY_HISTORY, [cycle(TODAY, "calm", false, 2), cycle(TODAY, "calm", false, FOG_UNAVAILABLE), cycle(TODAY, "calm", false, 1)]),
    reducerCase("landing-sets-score-adds-a-checkup-and-sums-fixed", EMPTY_DAILY_HISTORY, [landing(TODAY, { score: 68, grade: "poor", fixed: 1, appeared: 2, unreadable: 3 }), landing(TODAY, { score: 72, grade: "fair", fixed: 1, appeared: 1, unreadable: 1 })]),
    reducerCase("unscored-landing", EMPTY_DAILY_HISTORY, [landing(TODAY, { score: null, grade: null })]),
    reducerCase("score-replaces-the-score-and-adds-no-checkup", EMPTY_DAILY_HISTORY, [landing(TODAY), { kind: "score", date: TODAY, score: 76, grade: "fair" }]),
    reducerCase("score-on-a-day-without-a-landing", EMPTY_DAILY_HISTORY, [{ kind: "score", date: TODAY, score: 80, grade: "good" }]),
    reducerCase("fix-adds-to-fixed-by-app", EMPTY_DAILY_HISTORY, [{ kind: "fix", date: TODAY, count: 2 }, { kind: "fix", date: TODAY, count: 1 }]),
    reducerCase("landing-and-cycles-share-the-row", EMPTY_DAILY_HISTORY, [cycle(TODAY), landing(TODAY), cycle(TODAY, "keep_an_eye", true)]),
    reducerCase("the-91st-day-drops-the-oldest", NINETY, [cycle(TODAY)]),
    reducerCase("an-earlier-date-is-upserted-in-place", history(calmRow(TWO_AGO), calmRow(YESTERDAY), calmRow(TODAY)), [cycle(YESTERDAY, "keep_an_eye", true)]),
    reducerCase("a-new-earlier-date-is-sorted-in", history(calmRow(YESTERDAY), calmRow(TODAY)), [cycle(THREE_AGO)]),
  ],
  parse: [
    parseCase("a-bad-date-row-is-dropped", { version: 1, days: [calmRow(YESTERDAY), calmRow("2026-02-30"), calmRow("yesterday"), calmRow(TODAY)] }),
    parseCase("a-wrong-version-is-empty", { version: 2, days: [calmRow(TODAY)] }),
    parseCase("a-non-object-is-empty", "nope"),
    parseCase("missing-days-is-empty", { version: 1 }),
    parseCase("a-score-above-100-is-dropped", { version: 1, days: [calmRow(YESTERDAY), calmRow(TODAY, { score: 101 })] }),
    parseCase("a-negative-score-is-dropped", { version: 1, days: [calmRow(TODAY, { score: -1 })] }),
    parseCase("an-unknown-grade-is-dropped", { version: 1, days: [calmRow(TODAY, { grade: "great" as DayRow["grade"] })] }),
    parseCase("an-unknown-rating-is-dropped", { version: 1, days: [calmRow(TODAY, { worst: "panic" as DayRow["worst"] })] }),
    parseCase("a-non-integer-count-is-dropped", { version: 1, days: [calmRow(TODAY, { cycles: 1.5 })] }),
    parseCase("a-negative-count-is-dropped", { version: 1, days: [calmRow(TODAY, { fixed: -1 })] }),
    parseCase("a-missing-count-is-dropped", { version: 1, days: [{ date: TODAY, score: 72, grade: "fair", checkups: 1 }] }),
    parseCase("null-score-and-grade-are-kept", { version: 1, days: [calmRow(TODAY, { score: null, grade: null })] }),
    parseCase("duplicates-keep-the-last", { version: 1, days: [calmRow(TODAY, { cycles: 1 }), calmRow(TODAY, { cycles: 5 })] }),
    parseCase("rows-are-sorted", { version: 1, days: [calmRow(TODAY), calmRow(TWO_AGO), calmRow(YESTERDAY)] }),
    parseCase("rows-are-capped-to-the-newest-90", { version: 1, days: calmRows(TODAY, DAILY_LIMITS.maxDays + 5) }),
    parseCase("extra-fields-are-ignored", { version: 1, days: [{ ...calmRow(TODAY), note: "text" }] }),
  ],
  documents: [
    documentCase("empty", EMPTY_DAILY_HISTORY),
    documentCase("five-calm-rows-ending-yesterday", history(...calmRows(YESTERDAY, 5))),
    documentCase("thirty-calm-rows-ending-today", history(...calmRows(TODAY, 30))),
    documentCase("appeared-today-ends-the-streak", history(calmRow(TWO_AGO), calmRow(YESTERDAY), calmRow(TODAY, { appeared: 1 }))),
    documentCase("appeared-yesterday-leaves-one", history(calmRow(TWO_AGO), calmRow(YESTERDAY, { appeared: 1 }), calmRow(TODAY))),
    documentCase("a-change-today-ends-the-streak", history(calmRow(TWO_AGO), calmRow(YESTERDAY), calmRow(TODAY, { changes: 1 }))),
    documentCase("a-change-yesterday-leaves-one", history(calmRow(TWO_AGO), calmRow(YESTERDAY, { changes: 2 }), calmRow(TODAY))),
    documentCase("cycles-zero-today-is-zero", history(calmRow(TWO_AGO), calmRow(YESTERDAY), calmRow(TODAY, { cycles: 0 }))),
    documentCase("cycles-zero-yesterday-leaves-one", history(calmRow(TWO_AGO), calmRow(YESTERDAY, { cycles: 0 }), calmRow(TODAY))),
    documentCase("a-missing-day-ends-the-streak", history(calmRow(THREE_AGO), calmRow(YESTERDAY), calmRow(TODAY))),
    documentCase("an-act-now-row-ends-the-streak", history(calmRow(TWO_AGO), calmRow(YESTERDAY, { worst: "act_now", changes: 3 }), calmRow(TODAY))),
    documentCase("fog-false-at-unavailable-2", history(calmRow(YESTERDAY), calmRow(TODAY, { checkups: 0, score: null, grade: null, cycles: 4, unavailableMax: 2 }))),
    documentCase("fog-true-at-every-probe", history(calmRow(YESTERDAY), calmRow(TODAY, { checkups: 0, score: null, grade: null, cycles: 4, unavailableMax: FOG_UNAVAILABLE }))),
    documentCase("fog-false-with-a-checkup-at-every-probe", history(calmRow(YESTERDAY), calmRow(TODAY, { cycles: 4, unavailableMax: FOG_UNAVAILABLE }))),
    documentCase("fog-true-for-an-unscored-checkup-with-no-cycle", history(calmRow(YESTERDAY), calmRow(TODAY, { score: null, grade: null, cycles: 0 }))),
    documentCase("previous-skips-null-days", history(calmRow(THREE_AGO, { score: 68, grade: "poor" }), calmRow(TWO_AGO, { score: null, grade: null, checkups: 0 }), calmRow(TODAY))),
    documentCase("previous-is-null-with-one-row", history(calmRow(TODAY))),
    documentCase("today-unscored-keeps-previous", history(calmRow(YESTERDAY, { score: 68, grade: "poor" }), calmRow(TODAY, { score: null, grade: null, checkups: 0 }))),
  ],
};

export function dailyCasesJson(): string {
  return `${JSON.stringify(DAILY_CASES, null, 2)}\n`;
}
