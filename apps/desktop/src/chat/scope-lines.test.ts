import { describe, expect, it } from "vitest";
import type { JournalEntry } from "@talos/core";
import { DEV_MACHINE, MACOS_CATALOG, buildScope, evaluate } from "@talos/core";
import { cycle, monthSeed, stampSeed, weekSeed } from "../adapters/demo-journal-seed";
import { COVERAGE, JOURNAL } from "../guided/copy";
import { calendarDays, changesToday, scopeEmpty, scopeLines } from "./scope-lines";

/* The sample message of docs/design/DESIGN-JOURNAL.md section 5 on the week seed; a local-time NOW keeps the check-up (NOW - 3 h) on the same local day in every zone. */
const NOW = new Date(2026, 9, 18, 15, 0, 0);
const REPORT = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: "2026-10-18T08:00:00.000Z", os: "macos" });
const DAY = 86_400_000;
const WEEK = buildScope(weekSeed(NOW), REPORT, NOW);
const GAPS = Object.values(COVERAGE.gaps).map((pair) => pair[0]);
const MACHINE = /\/|TL-MAC-|sig\.|probe\.|\{/;

describe("scopeLines", () => {
  it("the week seed gives the section 5 figures, one fix held and two did not, the five gap sentences, the hint and no machine text", () => {
    const { headline, scope } = scopeLines(WEEK, { watchOn: true });
    expect(headline).toBe(JOURNAL.lead);
    expect(scope.lines).toHaveLength(8);
    expect(scope.lines[0]).toBe(JOURNAL.source);
    expect(scope.lines[1]).toMatch(/^Last full check: today at \d\d:\d\d\. I read 15 of 17 areas\.$/);
    expect(scope.lines[2]).toBe("I couldn't read: Login items, Browser add-ons.");
    // The seed starts seven days before NOW, so the log covers eight local dates.
    expect(scope.lines[3]).toBe("The menu bar watch ran 168 times in 8 days.");
    expect(scope.lines[4]).toBe("Fixed in Talos in the last 30 days: 1.");
    expect(scope.lines[5]).toBe("Fix attempts that did not hold: 2.");
    expect(scope.lines[6]).toBe("Your AI was asked 31 times: 24 by the watch, 7 in the chat, 0 about the check-up.");
    expect(scope.lines[7]).toBe(JOURNAL.gapsLead);
    expect(scope.gaps).toEqual(GAPS);
    expect(scope.hint).toBe(JOURNAL.exportHint);
    for (const text of [...scope.lines, ...scope.gaps]) expect(text, text).not.toMatch(MACHINE);
  });

  it("the live switch alone decides the watch line: off with past cycles keeps their count, off with none reads off, and the journal's flag is ignored", () => {
    const { scope } = scopeLines(WEEK, { watchOn: false });
    expect(scope.lines[3]).toBe("The menu bar watch is off now. It ran 168 times in 8 days.");
    expect(scope.lines).toHaveLength(8);
    const noCycles = buildScope(weekSeed(NOW).filter((entry) => entry.kind !== "watch_cycle"), REPORT, NOW);
    expect(scopeLines(noCycles, { watchOn: false }).scope.lines[3]).toBe(JOURNAL.watchOff);
    const off = buildScope(weekSeed(NOW).map((entry) => (entry.kind === "watch_settings" ? { ...entry, enabled: false } : entry)), REPORT, NOW);
    expect(scopeLines(off, { watchOn: true }).scope.lines[3]).toBe("The menu bar watch ran 168 times in 8 days.");
  });

  it("an empty journal, a fresh launch and a cleared log all give the one empty line", () => {
    const launched = stampSeed([{ at: NOW.getTime() - 60_000, event: { kind: "app_opened", how: "launch", hidden: false } }]);
    expect(launched.map((e) => e.kind)).toEqual(["day_started", "app_opened"]);
    const cleared: JournalEntry[] = [{ v: 1, at: NOW.toISOString(), kind: "journal_cleared" }];
    for (const entries of [[], launched, cleared]) {
      const doc = buildScope(entries, REPORT, NOW);
      expect(scopeEmpty(doc)).toBe(true);
      expect(scopeLines(doc, { watchOn: true })).toEqual({ headline: null, scope: { lines: [JOURNAL.empty], gaps: [], hint: null } });
    }
    expect(scopeEmpty(WEEK)).toBe(false);
  });

  it("a journal older than the watch window says 30 days, a one-day journal says 1 day, and the units follow the counts", () => {
    const older: JournalEntry = { v: 1, at: new Date(NOW.getTime() - 40 * DAY).toISOString(), kind: "app_opened", how: "launch", hidden: true };
    const old = scopeLines(buildScope([older, ...weekSeed(NOW)], REPORT, NOW), { watchOn: true });
    expect(old.scope.lines[3]).toBe("The menu bar watch ran 168 times in 30 days.");
    const oneCycle = stampSeed([
      { at: NOW.getTime() - 2 * 3_600_000, event: { kind: "watch_settings", enabled: true, everyMinutes: 60, notify: true, licensed: true, ai: { enabled: false } } },
      { at: NOW.getTime() - 60_000, event: cycle({ index: 1 }) },
    ]);
    const one = scopeLines(buildScope(oneCycle, REPORT, NOW), { watchOn: true });
    expect(one.scope.lines.find((l) => l.startsWith("The menu bar watch"))).toBe("The menu bar watch ran 1 time in 1 day.");
    const oneToday = scopeLines(buildScope(oneCycle, REPORT, NOW), { watchOn: true, watch: { recentCount: 1, lastCheckAt: new Date(NOW.getTime() - 60_000).toISOString() } });
    expect(oneToday.scope.lines.find((l) => l.startsWith("The menu bar watch"))).toBe("The menu bar watch ran 1 time in 1 day and saw 1 real change today.");
  });

  it("the month seed's call figures add up across every task with the readings in their own figure, and a journal with no calls or fixes says so", () => {
    const month = scopeLines(buildScope(monthSeed(NOW), REPORT, NOW), { watchOn: true });
    const line = month.scope.lines.find((l) => l.startsWith("Your AI was asked"));
    const m = /^Your AI was asked (\d+) times: (\d+) by the watch, (\d+) in the chat, (\d+) about the check-up\.$/.exec(line ?? "");
    expect(m).not.toBeNull();
    expect(Number(m?.[1])).toBe(Number(m?.[2]) + Number(m?.[3]) + Number(m?.[4]));
    expect(Number(m?.[3])).toBeGreaterThan(0);
    expect(Number(m?.[4])).toBeGreaterThan(0);
    const quiet = weekSeed(NOW).filter((e) => e.kind !== "model_call" && e.kind !== "fix_applied");
    const { scope } = scopeLines(buildScope(quiet, REPORT, NOW), { watchOn: true });
    expect(scope.lines).toContain(JOURNAL.fixesNone);
    expect(scope.lines).toContain(JOURNAL.callsNone);
  });

  it("with no check-up the first line is checkupNone and nothing is unreadable; a past day reads as a date", () => {
    const noCheckup = weekSeed(NOW).filter((e) => e.kind !== "checkup_finished" && e.kind !== "checkup_started");
    const { scope } = scopeLines(buildScope(noCheckup, REPORT, NOW), { watchOn: true });
    expect(scope.lines[1]).toBe(JOURNAL.checkupNone);
    expect(scope.lines.some((l) => l.startsWith("I couldn't read"))).toBe(false);
    const later = buildScope(weekSeed(NOW), REPORT, new Date(NOW.getTime() + 2 * DAY));
    expect(scopeLines(later, { watchOn: true }).scope.lines[1]).toMatch(/^Last full check: \d{1,2} October\. I read 15 of 17 areas\.$/);
  });

  it("the change count is the watch's own count of today, the one the menu bar window and the daily line read", () => {
    const today = { recentCount: 2, lastCheckAt: new Date(NOW.getTime() - 12 * 60_000).toISOString() };
    expect(scopeLines(WEEK, { watchOn: true, watch: today }).scope.lines[3]).toBe("The menu bar watch ran 168 times in 8 days and saw 2 real changes today.");
    expect(scopeLines(WEEK, { watchOn: false, watch: today }).scope.lines[3]).toBe("The menu bar watch is off now. It ran 168 times in 8 days and saw 2 real changes today.");
    expect(scopeLines(WEEK, { watchOn: true, watch: { ...today, recentCount: 1 } }).scope.lines[3]).toBe("The menu bar watch ran 168 times in 8 days and saw 1 real change today.");
    expect(scopeLines(WEEK, { watchOn: true, watch: { ...today, recentCount: 0 } }).scope.lines[3]).toBe("The menu bar watch ran 168 times in 8 days and saw 0 real changes today.");
  });

  it("a count published on an earlier day, or before any check, is not today's, so the line leaves the count out", () => {
    const yesterday = { recentCount: 3, lastCheckAt: new Date(2026, 9, 17, 23, 50).toISOString() };
    expect(changesToday(WEEK, yesterday)).toBeNull();
    expect(changesToday(WEEK, { recentCount: 3, lastCheckAt: null })).toBeNull();
    expect(changesToday(WEEK, null)).toBeNull();
    expect(changesToday(WEEK, { recentCount: 3, lastCheckAt: new Date(2026, 9, 18, 0, 5).toISOString() })).toBe(3);
    expect(scopeLines(WEEK, { watchOn: false, watch: yesterday }).scope.lines[3]).toBe("The menu bar watch is off now. It ran 168 times in 8 days.");
  });

  it("the days are local calendar dates, both ends counted, not whole 24-hour spans", () => {
    const span = (from: Date, to: Date) => calendarDays({ ...WEEK, window: { ...WEEK.window, from: from.toISOString(), to: to.toISOString() } });
    expect(span(new Date(2026, 9, 17, 23, 30), new Date(2026, 9, 18, 0, 30))).toBe(2);
    expect(span(new Date(2026, 9, 18, 1, 0), new Date(2026, 9, 18, 23, 0))).toBe(1);
    // 25 October 2026 is a daylight-saving change in Europe; the count stays whole.
    expect(span(new Date(2026, 9, 24, 12, 0), new Date(2026, 9, 26, 12, 0))).toBe(3);
    expect(calendarDays({ ...WEEK, window: { ...WEEK.window, from: null } })).toBe(1);
  });
});
