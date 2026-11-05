import type { Grade } from "../domain/report";
import { PROBE_IDS, type WatchState } from "../ports/watch-port";
import { localDayKey, shiftDayKey } from "./day";
import type { DailyHistory, DailyWord, DayDocument, DayRow, DayRowWord } from "./types";

/**
 * The day document and the words (docs/design/DESIGN-DAILY.md section 2). Pure: history in, document
 * out; the live WatchState enters only in todayWord.
 */

/** A day the watch read nothing: every probe unavailable. */
export const FOG_UNAVAILABLE: number = PROBE_IDS.length;

export interface TrendRow {
  readonly date: string;
  readonly score: number | null;
  readonly grade: Grade | null;
}

function rowFor(history: DailyHistory, date: string): DayRow | null {
  return history.days.find((row) => row.date === date) ?? null;
}

/** A day of "nothing changed": the watch ran, stayed calm, saw no real change and no rule appeared. */
function isCalmRow(row: DayRow): boolean {
  return row.cycles > 0 && row.worst === "calm" && row.changes === 0 && row.appeared === 0;
}

/**
 * Consecutive calm rows with cycles ending today, or yesterday when today has no row yet.
 * A row with cycles === 0, a real change, an appeared rule or a missing day ends it.
 */
export function calmStreak(history: DailyHistory, todayKey: string): number {
  let key = rowFor(history, todayKey) === null ? shiftDayKey(todayKey, -1) : todayKey;
  let streak = 0;
  for (;;) {
    const row = rowFor(history, key);
    if (row === null || !isCalmRow(row)) {
      return streak;
    }
    streak += 1;
    key = shiftDayKey(key, -1);
  }
}

/** One slot per day ending today, oldest first; null for a missing day. */
function slots(history: DailyHistory, todayKey: string, n: number): readonly (DayRow | null)[] {
  const out: (DayRow | null)[] = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    out.push(rowFor(history, shiftDayKey(todayKey, -i)));
  }
  return out;
}

/** One row per day ending today; a missing or unscored day has a null score. */
export function trendRows(history: DailyHistory, todayKey: string, n: number): readonly TrendRow[] {
  return slots(history, todayKey, n).map((row, i) => ({ date: shiftDayKey(todayKey, i - (n - 1)), score: row?.score ?? null, grade: row?.grade ?? null }));
}

/** The chart's input: one score or null per day ending today. */
export function trend(history: DailyHistory, todayKey: string, n: number): readonly (number | null)[] {
  return trendRows(history, todayKey, n).map((row) => row.score);
}

function previousScored(history: DailyHistory, todayKey: string): DayRow | null {
  for (let i = history.days.length - 1; i >= 0; i -= 1) {
    const row = history.days[i];
    if (row !== undefined && row.date < todayKey && row.score !== null) {
      return row;
    }
  }
  return null;
}

export function buildDayDocument(history: DailyHistory, now: Date, timeZone?: string): DayDocument {
  const todayKey = localDayKey(now, timeZone);
  const today = rowFor(history, todayKey);
  const fog = today !== null && ((today.checkups === 0 && today.cycles > 0 && today.unavailableMax >= FOG_UNAVAILABLE) || (today.checkups > 0 && today.score === null));
  return {
    today,
    previous: previousScored(history, todayKey),
    calmStreak: calmStreak(history, todayKey),
    trend7: trend(history, todayKey, 7),
    trend30: trend(history, todayKey, 30),
    fog,
    todayKey,
    dayCount: history.days.length,
    week: slots(history, todayKey, 7),
    month: slots(history, todayKey, 30),
  };
}

/** The word of a day row: "checked" when no cycle ran, else by worst. */
export function dailyWord(row: DayRow): DayRowWord {
  if (row.cycles === 0) {
    return "checked";
  }
  return row.worst === "act_now" ? "act" : row.worst === "keep_an_eye" ? "look" : "calm";
}

/** The watch is licensed; a state that is not enabled, not licensed or still on its first run carries no live rating. */
export function isWatchLive(watch: WatchState | null): boolean {
  return watch !== null && watch.licensed && watch.enabled && !watch.firstRun;
}

/**
 * Today's word. Deviation from section 2's "live rating whenever present", recorded in
 * DESIGN-DAILY section 11: a live calm watch that has not cycled today reads "checked", and a
 * watch that cycled today and was then switched off keeps its row's word (never "act" from a row).
 */
export function todayWord(doc: DayDocument, watch: WatchState | null): DailyWord {
  if (doc.fog) {
    return "fog";
  }
  const cycledToday = doc.today !== null && doc.today.cycles > 0;
  if (watch !== null && isWatchLive(watch) && (watch.rating !== "calm" || cycledToday)) {
    return watch.rating === "act_now" ? "act" : watch.rating === "keep_an_eye" ? "look" : "calm";
  }
  if (doc.today !== null && cycledToday) {
    return doc.today.worst === "calm" ? "calm" : "look";
  }
  if (doc.today !== null) {
    return "checked";
  }
  return "none";
}
