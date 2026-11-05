import type { Grade } from "../domain/report";
import { RATING_ORDER, type Rating } from "../ports/watch-port";
import { isDayKey } from "./day";
import { DAILY_LIMITS, EMPTY_DAILY_HISTORY, type DailyHistory, type DayRow } from "./types";

/**
 * The history parser and the four pure reducers (docs/design/DESIGN-DAILY.md section 5). Rust mirrors
 * them in apps/desktop/src-tauri/src/daily.rs; fixtures/daily-cases.json pins both. Every
 * function returns a new object and never mutates its input.
 */

const GRADES: readonly Grade[] = ["good", "fair", "poor", "at_risk"];

export interface LandingInput {
  readonly date: string;
  readonly score: number | null;
  readonly grade: Grade | null;
  readonly fixed: number;
  readonly appeared: number;
  readonly unreadable: number;
}

export interface ScoreInput {
  readonly date: string;
  readonly score: number | null;
  readonly grade: Grade | null;
}

export interface FixInput {
  readonly date: string;
  readonly count: number;
}

export interface CycleInput {
  readonly date: string;
  readonly rating: Rating;
  readonly changed: boolean;
  readonly unavailable: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isScore(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100;
}

function isGrade(value: unknown): value is Grade {
  return typeof value === "string" && (GRADES as readonly string[]).includes(value);
}

function isRating(value: unknown): value is Rating {
  return typeof value === "string" && (RATING_ORDER as readonly string[]).includes(value);
}

function rowOf(value: unknown): DayRow | null {
  if (!isRecord(value)) {
    return null;
  }
  const { date, score, grade, checkups, fixed, fixedByApp, appeared, unreadable, cycles, changes, worst, unavailableMax } = value;
  if (!isDayKey(date)) {
    return null;
  }
  if (!(score === null || isScore(score)) || !(grade === null || isGrade(grade))) {
    return null;
  }
  if (!isCount(checkups) || !isCount(fixed) || !isCount(fixedByApp) || !isCount(appeared) || !isCount(unreadable) || !isCount(cycles) || !isCount(changes) || !isCount(unavailableMax)) {
    return null;
  }
  if (!isRating(worst)) {
    return null;
  }
  return { date, score, grade, checkups, fixed, fixedByApp, appeared, unreadable, cycles, changes, worst, unavailableMax };
}

/** Sorted ascending, duplicates keep the last, capped to the newest maxDays. */
function normalise(rows: readonly DayRow[]): readonly DayRow[] {
  const byDate = new Map<string, DayRow>();
  for (const row of rows) {
    byDate.set(row.date, row);
  }
  const sorted = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return sorted.slice(Math.max(0, sorted.length - DAILY_LIMITS.maxDays));
}

/** Field by field as parseGuidedMemory. A wrong version or a non-object yields the empty history; a bad row is dropped. */
export function parseDailyHistory(raw: unknown): DailyHistory {
  if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.days)) {
    return EMPTY_DAILY_HISTORY;
  }
  const rows: DayRow[] = [];
  for (const entry of raw.days) {
    const row = rowOf(entry);
    if (row !== null) {
      rows.push(row);
    }
  }
  return { version: 1, days: normalise(rows) };
}

export function emptyRow(date: string): DayRow {
  return { date, score: null, grade: null, checkups: 0, fixed: 0, fixedByApp: 0, appeared: 0, unreadable: 0, cycles: 0, changes: 0, worst: "calm", unavailableMax: 0 };
}

function upsert(history: DailyHistory, date: string, update: (row: DayRow) => DayRow): DailyHistory {
  const current = history.days.find((row) => row.date === date) ?? emptyRow(date);
  const rows = history.days.filter((row) => row.date !== date);
  rows.push(update(current));
  return { version: 1, days: normalise(rows) };
}

function rank(rating: Rating): number {
  return RATING_ORDER.indexOf(rating);
}

/** checkups + 1, fixed and appeared summed, unreadable replaced, score and grade taken. */
export function recordLanding(history: DailyHistory, input: LandingInput): DailyHistory {
  return upsert(history, input.date, (row) => ({
    ...row,
    score: input.score,
    grade: input.grade,
    checkups: row.checkups + 1,
    fixed: row.fixed + input.fixed,
    appeared: row.appeared + input.appeared,
    unreadable: input.unreadable,
  }));
}

/** The last score and grade of the day; nothing else moves. */
export function recordScore(history: DailyHistory, input: ScoreInput): DailyHistory {
  return upsert(history, input.date, (row) => ({ ...row, score: input.score, grade: input.grade }));
}

/** fixedByApp + count. */
export function recordFix(history: DailyHistory, input: FixInput): DailyHistory {
  return upsert(history, input.date, (row) => ({ ...row, fixedByApp: row.fixedByApp + input.count }));
}

/** cycles + 1, changes + 1 when changed, worst the maximum by RATING_ORDER, unavailableMax the maximum. */
export function recordCycle(history: DailyHistory, input: CycleInput): DailyHistory {
  return upsert(history, input.date, (row) => ({
    ...row,
    cycles: row.cycles + 1,
    changes: row.changes + (input.changed ? 1 : 0),
    worst: rank(input.rating) > rank(row.worst) ? input.rating : row.worst,
    unavailableMax: Math.max(row.unavailableMax, input.unavailable),
  }));
}
