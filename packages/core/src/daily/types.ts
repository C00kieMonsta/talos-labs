import type { Grade } from "../domain/report";
import type { FishyKind, Rating } from "../ports/watch-port";

/**
 * The daily unit (docs/design/DESIGN-DAILY.md section 2). Rust owns the file; core derives the reading.
 * A row holds counts, a score, a grade, two closed enums and one local date. No rule id, no
 * signal id, no text, no digest.
 */

export interface DayRow {
  /** YYYY-MM-DD, local calendar day. */
  readonly date: string;
  /** The last saved report of the day; null when none or unscored. */
  readonly score: number | null;
  readonly grade: Grade | null;
  /** Landings that day, one per landed(). */
  readonly checkups: number;
  /** diffReports.fixed.length summed over the day's landings. */
  readonly fixed: number;
  /** Fixes completed in Talos that day; always 0 in this build (markFixed is not wired). */
  readonly fixedByApp: number;
  /** diffReports.appeared.length summed over landings. */
  readonly appeared: number;
  /** diffReports.unreadable.length of the last landing. */
  readonly unreadable: number;
  /** Watch cycles kept that day. */
  readonly cycles: number;
  /** Cycles whose sweep moved baseline.last_change_at. */
  readonly changes: number;
  /** The highest rating of the day's cycles; "calm" when none ran. */
  readonly worst: Rating;
  /** The largest unavailable[] length seen that day. */
  readonly unavailableMax: number;
}

/** Ascending by date, at most DAILY_LIMITS.maxDays rows. */
export interface DailyHistory {
  readonly version: 1;
  readonly days: readonly DayRow[];
}

export const EMPTY_DAILY_HISTORY: DailyHistory = { version: 1, days: [] };

export const DAILY_LIMITS = { maxDays: 90, maxCount: 64 } as const;

/** Derived at read time by buildDayDocument, never stored. */
export interface DayDocument {
  /** The row for localDayKey(now), null before the first event of the day. */
  readonly today: DayRow | null;
  /** The most recent earlier row with a score. */
  readonly previous: DayRow | null;
  /** Consecutive calm rows with cycles ending today, or yesterday when today has no row. */
  readonly calmStreak: number;
  /** One slot per day, oldest first, null for a day without a score. */
  readonly trend7: readonly (number | null)[];
  readonly trend30: readonly (number | null)[];
  /** Nothing readable today; see document.ts. */
  readonly fog: boolean;
  /** localDayKey(now). */
  readonly todayKey: string;
  /** history.days.length. */
  readonly dayCount: number;
  /** Seven slots, oldest first, ending today; null for a missing day. */
  readonly week: readonly (DayRow | null)[];
  /** Thirty slots, oldest first, ending today; null for a missing day. */
  readonly month: readonly (DayRow | null)[];
}

export type DailyWord = "calm" | "look" | "act" | "fog" | "checked" | "none";
export const DAILY_WORDS: readonly DailyWord[] = ["calm", "look", "act", "fog", "checked", "none"];

/** The word of a day row: "checked" when no cycle ran, else by worst. */
export type DayRowWord = "calm" | "look" | "act" | "checked";

/**
 * DESIGN-DAILY section 4: the checkup task's `day` field reads this; nothing calls it yet.
 * Numbers, one enum and nulls. No date, no weekday, no zone, no signal id.
 */
export interface DayInput {
  readonly score: number | null;
  readonly previousScore: number | null;
  /** fixed + fixedByApp, one count for the model. */
  readonly fixed: number;
  readonly appeared: number;
  readonly unreadable: number;
  readonly cycles: number;
  readonly changes: number;
  readonly worst: Rating;
  readonly calmStreak: number;
  readonly trend7: readonly (number | null)[];
}

/** The strings readingFor reads; the desktop's DAILY copy satisfies it. Templates use {n}, {m}, {score}, {grade} and {values}. */
export interface DailyCopy {
  readonly word: Readonly<Record<Exclude<DailyWord, "none">, string>>;
  readonly rowWord: Readonly<Record<DayRowWord, string>>;
  readonly clause: {
    readonly calm: string;
    readonly streak: string;
    readonly actHandled: string;
    /** A calm day whose watch saw a real change: the count the menu bar window shows too. */
    readonly changedOne: string;
    readonly changed: string;
    readonly checked: string;
    /** The checked clause while unlicensed: the watch is in the full version, so its not running is no news. */
    readonly checkedFree: string;
    readonly first: string;
    /** A look day with no live item. */
    readonly lookNone: string;
    readonly lookOne: string;
    readonly look: string;
    readonly fog: string;
  };
  readonly held: string;
  /** The desktop's open line when only put-off items are left; readingFor never reads it. */
  readonly putOff?: string;
  readonly noCheckup: string;
  readonly score: string;
  readonly up: string;
  readonly down: string;
  readonly couldNotCheck: string;
  readonly fixedOne: string;
  readonly fixed: string;
  readonly changeOne: string;
  readonly changes: string;
  readonly trendLabel: string;
  readonly trendNull: string;
  readonly grade: Readonly<Record<Grade, string>>;
  readonly actHeadline: Readonly<Record<FishyKind, string>>;
}

export interface DayRowReading {
  readonly date: string;
  readonly word: string;
  readonly score: string;
  readonly note: string | null;
}

export interface DailyReading {
  readonly kind: DailyWord;
  readonly word: string;
  readonly clause: string;
  /** Null when a check-up ran unscored: neither "n of m held" nor "No check-up today." is true. */
  readonly held: string | null;
  readonly scoreLine: string | null;
  readonly moveLine: string | null;
  readonly fogLine: string | null;
  readonly showMe: "act" | "look" | null;
  readonly streak: number;
  readonly dayRows: readonly DayRowReading[];
}
