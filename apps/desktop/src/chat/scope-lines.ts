import type { ScopeDocument, WatchState } from "@talos/core";
import { JOURNAL_LIMITS, SECTION_KEYS } from "@talos/core";
import { formatDate, formatTime } from "../app/labels";
import { COVERAGE, JOURNAL } from "../guided/copy";
import { lastFullCheck } from "../journal/scope";
import type { ScopeLines } from "./state";

/**
 * The lines of the "What did you check?" answer (docs/design/DESIGN-JOURNAL.md section 5), authored from the scope
 * document's counts and labels; never model text. The day comparison uses the document's own clock, `window.to`.
 * The watch line counts calendar days in local time, and its change count is the watch's own count of today
 * (WatchState.recentCount), the one the menu bar window and the daily line read.
 */

export interface ScopeLinesOptions {
  /** The switch, the licence and the published watch state all say active. */
  readonly watchOn: boolean;
  /** The published watch state; its recentCount is used only when its last check falls on the log's day. */
  readonly watch?: Pick<WatchState, "recentCount" | "lastCheckAt"> | null;
}

export interface ScopeAnswer {
  readonly headline: string | null;
  readonly scope: ScopeLines;
}

function unit(n: number, pair: readonly [string, string]): string {
  return n === 1 ? pair[0] : pair[1];
}

function sameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function whenOf(at: string, now: Date): string {
  return sameLocalDay(new Date(at), now) ? JOURNAL.todayAt.replace("{time}", formatTime(at)) : formatDate(at);
}

/** A journal with nothing read, watched, fixed or asked: a fresh install, or just cleared, whatever marker lines it holds. */
export function scopeEmpty(doc: ScopeDocument): boolean {
  if (doc.window.lines === 0) return true;
  return lastFullCheck(doc) === null && (doc.watch === null || doc.watch.cycles === 0) && doc.fixes.length === 0 && doc.modelCalls.length === 0;
}

function checkupLine(doc: ScopeDocument, now: Date): string {
  const last = lastFullCheck(doc);
  if (last === null) return JOURNAL.checkupNone;
  return JOURNAL.checkup.replace("{when}", whenOf(last.at, now)).replace("{n}", String(last.read)).replace("{of}", String(last.of));
}

/** The local calendar days the log covers, both ends counted, from its oldest line to its clock. */
export function calendarDays(doc: ScopeDocument): number {
  if (doc.window.from === null) return 1;
  const day = (iso: string) => {
    const d = new Date(iso);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  // Rounded, so a daylight-saving day of 23 or 25 hours still counts as one.
  return Math.round((day(doc.window.to) - day(doc.window.from)) / 86_400_000) + 1;
}

/** Today's real changes as the watch counts them, or null when its last check was not on the log's day. */
export function changesToday(doc: ScopeDocument, watch: Pick<WatchState, "recentCount" | "lastCheckAt"> | null | undefined): number | null {
  if (watch === null || watch === undefined || watch.lastCheckAt === null) return null;
  return sameLocalDay(new Date(watch.lastCheckAt), new Date(doc.window.to)) ? watch.recentCount : null;
}

/** The live switch alone says whether the watch is on; the journal's flag can lag it by a cache window. */
function watchLine(doc: ScopeDocument, watchOn: boolean, changes: number | null): string {
  const cycles = doc.watch?.cycles ?? 0;
  if (!watchOn && cycles === 0) return JOURNAL.watchOff;
  // The cycles count the last 30 days, so the calendar days are clamped to the same window.
  const days = Math.min(JOURNAL_LIMITS.watchWindowDays, Math.max(1, calendarDays(doc)));
  const template = watchOn ? (changes === null ? JOURNAL.watchNoCount : JOURNAL.watch) : changes === null ? JOURNAL.watchOffRanNoCount : JOURNAL.watchOffRan;
  return template
    .replace("{n}", String(cycles))
    .replace("{times}", unit(cycles, JOURNAL.units.time))
    .replace("{d}", String(days))
    .replace("{days}", unit(days, JOURNAL.units.day))
    .replace("{c}", String(changes ?? 0))
    .replace("{changes}", unit(changes ?? 0, JOURNAL.units.change));
}

/** The fixes that held, then one line for the attempts that did not. */
function fixLines(doc: ScopeDocument): string[] {
  const fixed = doc.fixes.filter((fix) => fix.outcome === "fixed").length;
  const notHeld = doc.fixes.length - fixed;
  const lines = [fixed === 0 ? JOURNAL.fixesNone : JOURNAL.fixes.replace("{n}", String(fixed))];
  if (notHeld > 0) lines.push(JOURNAL.fixesNotHeld.replace("{n}", String(notHeld)));
  return lines;
}

function callsLine(doc: ScopeDocument): string {
  const n = doc.modelCalls.reduce((sum, row) => sum + row.ok + row.failed, 0);
  if (n === 0) return JOURNAL.callsNone;
  const count = (task: ScopeDocument["modelCalls"][number]["task"]) => doc.modelCalls.filter((row) => row.task === task).reduce((sum, row) => sum + row.ok + row.failed, 0);
  const w = count("watch");
  const c = count("chat");
  // The rest are the readings and the explanations asked about the check-up, so the four figures always add up.
  return JOURNAL.calls
    .replace("{n}", String(n))
    .replace("{times}", unit(n, JOURNAL.units.time))
    .replace("{w}", String(w))
    .replace("{c}", String(c))
    .replace("{k}", String(n - w - c));
}

export function scopeLines(doc: ScopeDocument, options: ScopeLinesOptions): ScopeAnswer {
  if (scopeEmpty(doc)) return { headline: null, scope: { lines: [JOURNAL.empty], gaps: [], hint: null } };
  const now = new Date(doc.window.to);
  const lines: string[] = [JOURNAL.source, checkupLine(doc, now)];
  const unreadable = SECTION_KEYS.filter((key) => doc.sections[key].freshness === "unavailable").map((key) => JOURNAL.areas[key]);
  if (unreadable.length > 0) lines.push(JOURNAL.unreadable.replace("{list}", unreadable.join(", ")));
  lines.push(watchLine(doc, options.watchOn, changesToday(doc, options.watch)));
  lines.push(...fixLines(doc));
  lines.push(callsLine(doc));
  const gaps = doc.cannotSee.map((key) => COVERAGE.gaps[key][0]);
  if (gaps.length > 0) lines.push(JOURNAL.gapsLead);
  return { headline: JOURNAL.lead, scope: { lines, gaps, hint: JOURNAL.exportHint } };
}
