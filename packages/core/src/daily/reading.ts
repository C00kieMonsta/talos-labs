import type { ScanReport } from "../domain/report";
import type { WatchItem, WatchState } from "../ports/watch-port";
import { dailyWord, isWatchLive, todayWord } from "./document";
import type { DailyCopy, DailyReading, DailyWord, DayDocument, DayInput, DayRow, DayRowReading } from "./types";

/**
 * The authored reading (docs/design/DESIGN-DAILY.md section 3): one word, one clause, what held, the
 * score and its move, every string from the copy table. No model call; the open line is the
 * desktop's because guidedFor lives there.
 */

function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  let out = template;
  for (const [key, value] of Object.entries(values)) {
    out = out.replace(`{${key}}`, String(value));
  }
  return out;
}

function lookClause(copy: DailyCopy, items: readonly WatchItem[]): string {
  const n = items.length;
  if (n === 0) {
    return copy.clause.lookNone;
  }
  return n === 1 ? copy.clause.lookOne : fill(copy.clause.look, { n });
}

function clauseFor(kind: DailyWord, doc: DayDocument, items: readonly WatchItem[], copy: DailyCopy, licensed: boolean): string {
  switch (kind) {
    case "calm":
      if (doc.today !== null && doc.today.worst === "act_now") {
        return copy.clause.actHandled;
      }
      // Rust's one count of real changes; never "No change today" over a day that had one.
      if (doc.today !== null && doc.today.changes > 0) {
        return doc.today.changes === 1 ? copy.clause.changedOne : fill(copy.clause.changed, { n: doc.today.changes });
      }
      if (doc.calmStreak >= 2) {
        return fill(copy.clause.streak, { n: doc.calmStreak });
      }
      return doc.dayCount === 1 ? copy.clause.first : copy.clause.calm;
    case "checked":
      if (doc.dayCount === 1) {
        return copy.clause.first;
      }
      return licensed ? copy.clause.checked : copy.clause.checkedFree;
    case "look":
      return lookClause(copy, items);
    case "act": {
      const top = items[0];
      return top === undefined ? lookClause(copy, items) : `${copy.actHeadline[top.kind]}.`;
    }
    case "fog":
      return copy.clause.fog;
    case "none":
      return "";
  }
}

function heldLine(today: DayRow | null, report: ScanReport | null, copy: DailyCopy): string | null {
  if (today === null || today.checkups === 0 || report === null) {
    return copy.noCheckup;
  }
  // A check-up ran but read nothing: "0 of 36 checks held." and "No check-up today." are both false.
  if (report.score.value === null) {
    return null;
  }
  return fill(copy.held, { n: report.score.counts.pass, m: report.results.length - report.score.counts.not_applicable });
}

function scoreText(row: DayRow, copy: DailyCopy): string | null {
  if (row.score === null || row.grade === null) {
    return null;
  }
  return fill(copy.score, { score: row.score, grade: copy.grade[row.grade] });
}

function moveLine(today: DayRow | null, previous: DayRow | null, copy: DailyCopy): string | null {
  if (today === null || today.score === null || previous === null || previous.score === null || today.score === previous.score) {
    return null;
  }
  const delta = today.score - previous.score;
  return delta > 0 ? fill(copy.up, { n: delta }) : fill(copy.down, { n: -delta });
}

function noteFor(row: DayRow, copy: DailyCopy): string | null {
  const fixed = row.fixed + row.fixedByApp;
  if (fixed > 0) {
    return fixed === 1 ? copy.fixedOne : fill(copy.fixed, { n: fixed });
  }
  if (row.changes > 0) {
    return row.changes === 1 ? copy.changeOne : fill(copy.changes, { n: row.changes });
  }
  return null;
}

function dayRowReading(row: DayRow, copy: DailyCopy): DayRowReading {
  return { date: row.date, word: copy.rowWord[dailyWord(row)], score: row.score === null ? copy.trendNull : String(row.score), note: noteFor(row, copy) };
}

/** Null before the first row: the card is drawn nowhere. Kind "none" (rows, but none today) carries an empty word and clause. `licensed` picks the checked clause (DESIGN-TIERS 1.8). */
export function readingFor(doc: DayDocument, watch: WatchState | null, report: ScanReport | null, copy: DailyCopy, licensed: boolean): DailyReading | null {
  if (doc.dayCount === 0) {
    return null;
  }
  const kind = todayWord(doc, watch);
  const live = watch !== null && isWatchLive(watch);
  const items = live ? watch.items : [];
  const today = doc.today;
  const fogLine = kind === "fog" && today !== null && today.unavailableMax > 0 ? fill(copy.couldNotCheck, { n: today.unavailableMax }) : null;
  // The link follows the word, not the rating alone: a fog word over a live look or act has no link.
  const showMe = kind === "act" ? "act" : kind === "look" && live ? "look" : null;
  return {
    kind,
    word: kind === "none" ? "" : copy.word[kind],
    clause: clauseFor(kind, doc, items, copy, licensed),
    held: heldLine(today, report, copy),
    scoreLine: today === null ? null : scoreText(today, copy),
    moveLine: moveLine(today, doc.previous, copy),
    fogLine,
    showMe,
    streak: doc.calmStreak,
    dayRows: doc.week.flatMap((row) => (row === null ? [] : [dayRowReading(row, copy)])),
  };
}

/** The bars' aria-label: "Scores over the last 7 days: 68, 68, 70, no check-up, 72, 72, 72." */
export function trendLabel(doc: DayDocument, copy: DailyCopy, n: 7 | 30): string {
  const values = (n === 7 ? doc.trend7 : doc.trend30).map((score) => (score === null ? copy.trendNull : String(score))).join(", ");
  return fill(copy.trendLabel, { n, values });
}

/** DESIGN-DAILY section 4: the checkup task's `day` field reads this; nothing calls it yet. */
export function dayInputFor(doc: DayDocument): DayInput {
  const today = doc.today;
  return {
    score: today?.score ?? null,
    previousScore: doc.previous?.score ?? null,
    fixed: today === null ? 0 : today.fixed + today.fixedByApp,
    appeared: today?.appeared ?? 0,
    unreadable: today?.unreadable ?? 0,
    cycles: today?.cycles ?? 0,
    changes: today?.changes ?? 0,
    worst: today?.worst ?? "calm",
    calmStreak: doc.calmStreak,
    trend7: doc.trend7,
  };
}
