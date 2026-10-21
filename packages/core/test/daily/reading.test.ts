import { describe, expect, it } from "vitest";
import { DAILY_CASES_TODAY as TODAY, calmRow } from "../../src/daily/index";
import { shiftDayKey } from "../../src/daily/day";
import { FOG_UNAVAILABLE, buildDayDocument } from "../../src/daily/document";
import { dayInputFor, readingFor, trendLabel } from "../../src/daily/reading";
import { EMPTY_DAILY_HISTORY, type DailyCopy, type DailyHistory, type DayRow } from "../../src/daily/types";
import { evaluate } from "../../src/engine/evaluate";
import { DEV_MACHINE } from "../../src/fixtures/dev-machine";
import { ALL_UNAVAILABLE } from "../../src/fixtures/index";
import type { WatchItem, WatchState } from "../../src/ports/watch-port";
import { MACOS_CATALOG } from "../../src/rules/macos/index";
import { WATCH_HEADLINES, baseState } from "../../src/watch/cases";
import { ctxFor } from "../helpers";

/** The desktop's DAILY strings (DESIGN-DAILY section 6), the parts readingFor reads. */
const COPY: DailyCopy = {
  word: { calm: "Calm.", look: "Worth a look.", act: "Act now.", fog: "Couldn't check.", checked: "Checked." },
  rowWord: { calm: "Calm", look: "Worth a look", act: "Act now", checked: "·" },
  clause: {
    calm: "No change today.",
    streak: "Day {n} of nothing changed.",
    actHandled: "An act now, handled.",
    changedOne: "The watch saw 1 change today.",
    changed: "The watch saw {n} changes today.",
    checked: "The watch didn't run.",
    checkedFree: "I read it when you opened me.",
    first: "First check-up.",
    lookOne: "The watch flagged one thing.",
    look: "The watch flagged {n} things.",
    lookNone: "The watch saw a change.",
    fog: "Nothing I could read today.",
  },
  held: "{n} of {m} checks held.",
  noCheckup: "No check-up today.",
  score: "{score}, {grade}.",
  up: "Up {n} since last time.",
  down: "Down {n} since last time.",
  couldNotCheck: "I couldn't check {n} areas.",
  fixedOne: "1 thing got fixed",
  fixed: "{n} things got fixed",
  changeOne: "1 change",
  changes: "{n} changes",
  trendLabel: "Scores over the last {n} days: {values}.",
  trendNull: "no check-up",
  grade: { good: "Good", fair: "Fair", poor: "Poor", at_risk: "At risk" },
  actHeadline: WATCH_HEADLINES,
};

const REPORT = evaluate(DEV_MACHINE, MACOS_CATALOG, ctxFor(DEV_MACHINE));
const UNSCORED = evaluate(ALL_UNAVAILABLE, MACOS_CATALOG, ctxFor(ALL_UNAVAILABLE));
const NOON = new Date(`${TODAY}T12:00:00.000Z`);
const YESTERDAY = shiftDayKey(TODAY, -1);

function history(...days: readonly DayRow[]): DailyHistory {
  return { version: 1, days };
}

function doc(h: DailyHistory) {
  return buildDayDocument(h, NOON, "UTC");
}

function item(kind: WatchItem["kind"]): WatchItem {
  return { signalId: "sig.persistence_new", kind, severity: "high", points: 6, change: "changed", changedAt: null, gated: false, snoozedUntil: null, hasStartupEntry: true, isListener: false, actionIds: [], modelSentence: null, modelProvider: null };
}

function live(over: Partial<WatchState> = {}): WatchState {
  return baseState(over);
}

function calmRows(n: number, last: string = TODAY): readonly DayRow[] {
  return Array.from({ length: n }, (_, i) => calmRow(shiftDayKey(last, i - (n - 1))));
}

function must<T>(value: T | null): T {
  if (value === null) {
    throw new Error("expected a reading");
  }
  return value;
}

describe("readingFor", () => {
  it("is null before the first row", () => {
    expect(readingFor(doc(EMPTY_DAILY_HISTORY), live(), REPORT, COPY, true)).toBeNull();
  });

  it("calm with a streak of 30 reads the streak clause; the word carries no digit", () => {
    const r = must(readingFor(doc(history(...calmRows(30))), live(), REPORT, COPY, true));
    expect(r.kind).toBe("calm");
    expect(r.word).toBe("Calm.");
    expect(r.clause).toBe("Day 30 of nothing changed.");
    expect(r.streak).toBe(30);
    expect(r.word).not.toMatch(/\d/);
    expect(r.scoreLine).toBe("72, Fair.");
    expect(r.moveLine).toBeNull();
    expect(r.fogLine).toBeNull();
    expect(r.showMe).toBeNull();
  });

  it("calm under two days reads the calm clause; one row ever reads the first clause", () => {
    expect(must(readingFor(doc(history(calmRow(YESTERDAY, { appeared: 1 }), calmRow(TODAY))), live(), REPORT, COPY, true)).clause).toBe("No change today.");
    expect(must(readingFor(doc(history(calmRow(TODAY))), live(), REPORT, COPY, true)).clause).toBe("First check-up.");
    expect(must(readingFor(doc(history(calmRow(TODAY, { cycles: 0 }))), null, REPORT, COPY, true)).clause).toBe("First check-up.");
  });

  it("none, with rows but none today, keeps the reading with an empty word and clause and no link", () => {
    for (const watch of [null, live(), live({ enabled: false }), live({ licensed: false, rating: "keep_an_eye" })]) {
      const r = must(readingFor(doc(history(calmRow(YESTERDAY))), watch, REPORT, COPY, true));
      expect(r.kind).toBe("none");
      expect(r.word).toBe("");
      expect(r.clause).toBe("");
      expect(r.held).toBe("No check-up today.");
      expect(r.showMe).toBeNull();
      expect(r.scoreLine).toBeNull();
    }
  });

  it("checked reads the watch clause without a live cycle today", () => {
    const r = must(readingFor(doc(history(calmRow(YESTERDAY), calmRow(TODAY, { cycles: 0 }))), live(), REPORT, COPY, true));
    expect(r.kind).toBe("checked");
    expect(r.word).toBe("Checked.");
    expect(r.clause).toBe("The watch didn't run.");
    expect(r.showMe).toBeNull();
  });

  it("checked reads the free clause unlicensed on day two, and the watch clause licensed with the watch off", () => {
    const h = history(calmRow(YESTERDAY), calmRow(TODAY, { cycles: 0 }));
    const free = must(readingFor(doc(h), null, REPORT, COPY, false));
    expect(free.kind).toBe("checked");
    expect(free.clause).toBe("I read it when you opened me.");
    const off = must(readingFor(doc(h), live({ enabled: false }), REPORT, COPY, true));
    expect(off.kind).toBe("checked");
    expect(off.clause).toBe("The watch didn't run.");
    // Day one reads the first check-up in both versions.
    expect(must(readingFor(doc(history(calmRow(TODAY, { cycles: 0 }))), null, REPORT, COPY, false)).clause).toBe("First check-up.");
  });

  it("calm reads today's change count, the one the menu bar window shows, before the streak", () => {
    const calmWith = (changes: number) => must(readingFor(doc(history(calmRow(shiftDayKey(TODAY, -2)), calmRow(YESTERDAY), calmRow(TODAY, { changes }))), live(), REPORT, COPY, true));
    expect(calmWith(0).clause).toBe("Day 3 of nothing changed.");
    expect(calmWith(1).clause).toBe("The watch saw 1 change today.");
    expect(calmWith(2).kind).toBe("calm");
    expect(calmWith(2).clause).toBe("The watch saw 2 changes today.");
  });

  it("calm live over an act_now row with cycles today reads actHandled", () => {
    const r = must(readingFor(doc(history(calmRow(YESTERDAY), calmRow(TODAY, { worst: "act_now", changes: 3 }))), live(), REPORT, COPY, true));
    expect(r.kind).toBe("calm");
    expect(r.clause).toBe("An act now, handled.");
  });

  it("look counts the live items: zero reads lookNone, one lookOne, many look", () => {
    const h = history(calmRow(YESTERDAY), calmRow(TODAY));
    expect(must(readingFor(doc(h), live({ rating: "keep_an_eye", items: [item("persistence")] }), REPORT, COPY, true)).clause).toBe("The watch flagged one thing.");
    expect(must(readingFor(doc(h), live({ rating: "keep_an_eye", items: [item("persistence"), item("listener"), item("dns")] }), REPORT, COPY, true)).clause).toBe("The watch flagged 3 things.");
    const none = must(readingFor(doc(h), live({ rating: "keep_an_eye", items: [] }), REPORT, COPY, true));
    expect(none.clause).toBe("The watch saw a change.");
    expect(none.showMe).toBe("look");
  });

  it("a stale look row with the watch off reads look with no items and no link", () => {
    const r = must(readingFor(doc(history(calmRow(TODAY, { worst: "keep_an_eye" }))), live({ enabled: false, rating: "keep_an_eye", items: [item("listener")] }), REPORT, COPY, true));
    expect(r.kind).toBe("look");
    expect(r.clause).toBe("The watch saw a change.");
    expect(r.showMe).toBeNull();
  });

  it("act reads the top item's headline with a full stop and offers Show me", () => {
    const r = must(readingFor(doc(history(calmRow(TODAY))), live({ rating: "act_now", items: [item("listener"), item("persistence")] }), REPORT, COPY, true));
    expect(r.kind).toBe("act");
    expect(r.word).toBe("Act now.");
    expect(r.clause).toBe("A new program is waiting for calls from the network.");
    expect(r.showMe).toBe("act");
  });

  it("act with no item falls back to the look clause", () => {
    const r = must(readingFor(doc(history(calmRow(TODAY))), live({ rating: "act_now", items: [] }), REPORT, COPY, true));
    expect(r.kind).toBe("act");
    expect(r.clause).toBe("The watch saw a change.");
  });

  it("the act word never appears without a live watch", () => {
    const h = history(calmRow(YESTERDAY), calmRow(TODAY, { worst: "act_now", changes: 3 }));
    for (const watch of [null, live({ rating: "act_now", enabled: false }), live({ rating: "act_now", licensed: false }), live({ rating: "act_now", firstRun: true })]) {
      const r = must(readingFor(doc(h), watch, REPORT, COPY, true));
      expect(r.kind).not.toBe("act");
      expect(r.word).not.toBe("Act now.");
      expect(r.showMe).toBeNull();
    }
  });

  it("showMe is act for a live act, look for a live look, null otherwise", () => {
    const h = history(calmRow(TODAY));
    expect(must(readingFor(doc(h), live({ rating: "act_now" }), REPORT, COPY, true)).showMe).toBe("act");
    expect(must(readingFor(doc(h), live({ rating: "keep_an_eye" }), REPORT, COPY, true)).showMe).toBe("look");
    expect(must(readingFor(doc(h), live(), REPORT, COPY, true)).showMe).toBeNull();
    expect(must(readingFor(doc(h), null, REPORT, COPY, true)).showMe).toBeNull();
    expect(must(readingFor(doc(h), live({ rating: "keep_an_eye", enabled: false }), REPORT, COPY, true)).showMe).toBeNull();
  });

  it("showMe follows the word: a fog day over a live look or act has no link", () => {
    const h = history(calmRow(YESTERDAY), calmRow(TODAY, { score: null, grade: null, cycles: 0 }));
    for (const rating of ["keep_an_eye", "act_now"] as const) {
      const r = must(readingFor(doc(h), live({ rating, items: [item("listener")] }), REPORT, COPY, true));
      expect(r.kind).toBe("fog");
      expect(r.showMe).toBeNull();
    }
  });

  it("the held line reads the report when today has a check-up, else No check-up today", () => {
    const pass = REPORT.score.counts.pass;
    const total = REPORT.results.length - REPORT.score.counts.not_applicable;
    expect(must(readingFor(doc(history(calmRow(TODAY))), live(), REPORT, COPY, true)).held).toBe(`${pass} of ${total} checks held.`);
    expect(must(readingFor(doc(history(calmRow(TODAY))), live(), null, COPY, true)).held).toBe("No check-up today.");
    expect(must(readingFor(doc(history(calmRow(TODAY, { checkups: 0 }))), live(), REPORT, COPY, true)).held).toBe("No check-up today.");
    expect(must(readingFor(doc(history(calmRow(YESTERDAY))), live({ rating: "keep_an_eye" }), REPORT, COPY, true)).held).toBe("No check-up today.");
  });

  it("the held line is null on a check-up that ran unscored: neither 0 of n nor No check-up today", () => {
    expect(UNSCORED.score.value).toBeNull();
    const r = must(readingFor(doc(history(calmRow(YESTERDAY), calmRow(TODAY, { score: null, grade: null, cycles: 0 }))), live(), UNSCORED, COPY, true));
    expect(r.kind).toBe("fog");
    expect(r.held).toBeNull();
  });

  it("the score line and the move line", () => {
    const up = must(readingFor(doc(history(calmRow(YESTERDAY, { score: 68, grade: "poor" }), calmRow(TODAY))), live(), REPORT, COPY, true));
    expect(up.scoreLine).toBe("72, Fair.");
    expect(up.moveLine).toBe("Up 4 since last time.");
    const down = must(readingFor(doc(history(calmRow(YESTERDAY, { score: 76, grade: "fair" }), calmRow(TODAY))), live(), REPORT, COPY, true));
    expect(down.moveLine).toBe("Down 4 since last time.");
    const equal = must(readingFor(doc(history(calmRow(YESTERDAY), calmRow(TODAY))), live(), REPORT, COPY, true));
    expect(equal.moveLine).toBeNull();
    const first = must(readingFor(doc(history(calmRow(TODAY))), live(), REPORT, COPY, true));
    expect(first.moveLine).toBeNull();
  });

  it("the move skips null days back to the previous scored row", () => {
    const h = history(calmRow(shiftDayKey(TODAY, -4), { score: 68, grade: "poor" }), calmRow(shiftDayKey(TODAY, -3), { score: null, grade: null, checkups: 0 }), calmRow(TODAY));
    expect(must(readingFor(doc(h), live(), REPORT, COPY, true)).moveLine).toBe("Up 4 since last time.");
  });

  it("an unscored day has no score line and no move", () => {
    const r = must(readingFor(doc(history(calmRow(YESTERDAY), calmRow(TODAY, { score: null, grade: null, checkups: 0 }))), live(), REPORT, COPY, true));
    expect(r.scoreLine).toBeNull();
    expect(r.moveLine).toBeNull();
    expect(r.kind).toBe("calm");
  });

  it("fog reads the fog clause; fogLine only with unavailableMax above 0", () => {
    const fog = must(readingFor(doc(history(calmRow(YESTERDAY), calmRow(TODAY, { checkups: 0, score: null, grade: null, cycles: 4, unavailableMax: FOG_UNAVAILABLE }))), live(), REPORT, COPY, true));
    expect(fog.kind).toBe("fog");
    expect(fog.word).toBe("Couldn't check.");
    expect(fog.clause).toBe("Nothing I could read today.");
    expect(fog.fogLine).toBe("I couldn't check 27 areas.");
    expect(fog.held).toBe("No check-up today.");
    const unscored = must(readingFor(doc(history(calmRow(YESTERDAY), calmRow(TODAY, { score: null, grade: null, cycles: 0 }))), live(), REPORT, COPY, true));
    expect(unscored.kind).toBe("fog");
    expect(unscored.fogLine).toBeNull();
    const calm = must(readingFor(doc(history(calmRow(TODAY, { unavailableMax: 3 }))), live(), REPORT, COPY, true));
    expect(calm.fogLine).toBeNull();
  });

  it("dayRows come from the week with the row word, the score text and a note, fixed before changes", () => {
    const h = history(
      calmRow(shiftDayKey(TODAY, -3), { score: 68, grade: "poor" }),
      calmRow(shiftDayKey(TODAY, -2), { fixed: 1 }),
      calmRow(YESTERDAY, { worst: "act_now", changes: 3, fixedByApp: 2, fixed: 1 }),
      calmRow(TODAY, { cycles: 0, score: null, grade: null, changes: 0 }),
    );
    const r = must(readingFor(doc(h), null, REPORT, COPY, true));
    expect(r.dayRows).toEqual([
      { date: shiftDayKey(TODAY, -3), word: "Calm", score: "68", note: null },
      { date: shiftDayKey(TODAY, -2), word: "Calm", score: "72", note: "1 thing got fixed" },
      { date: YESTERDAY, word: "Act now", score: "72", note: "3 things got fixed" },
      { date: TODAY, word: "·", score: "no check-up", note: null },
    ]);
    const changes = must(readingFor(doc(history(calmRow(YESTERDAY, { worst: "keep_an_eye", changes: 1 }), calmRow(TODAY, { worst: "keep_an_eye", changes: 2 }))), null, REPORT, COPY, true));
    expect(changes.dayRows.map((row) => [row.word, row.note])).toEqual([
      ["Worth a look", "1 change"],
      ["Worth a look", "2 changes"],
    ]);
  });

  it("dayRows never reach past the week", () => {
    const r = must(readingFor(doc(history(...calmRows(30))), live(), REPORT, COPY, true));
    expect(r.dayRows).toHaveLength(7);
    expect(r.dayRows.at(-1)?.date).toBe(TODAY);
  });
});

describe("trendLabel", () => {
  it("lists the seven scores with no check-up for a null", () => {
    const h = history(
      calmRow(shiftDayKey(TODAY, -6), { score: 68, grade: "poor" }),
      calmRow(shiftDayKey(TODAY, -5), { score: 68, grade: "poor" }),
      calmRow(shiftDayKey(TODAY, -4), { score: 70, grade: "fair" }),
      calmRow(shiftDayKey(TODAY, -2)),
      calmRow(YESTERDAY),
      calmRow(TODAY),
    );
    expect(trendLabel(doc(h), COPY, 7)).toBe("Scores over the last 7 days: 68, 68, 70, no check-up, 72, 72, 72.");
    expect(trendLabel(doc(h), COPY, 30)).toMatch(/^Scores over the last 30 days: no check-up, /);
    expect(trendLabel(doc(h), COPY, 30).split(", ")).toHaveLength(30);
  });
});

describe("dayInputFor (section 4 plug-in, uncalled)", () => {
  it("carries numbers, one enum and nulls from the document", () => {
    const h = history(calmRow(YESTERDAY, { score: 68, grade: "poor" }), calmRow(TODAY, { fixed: 1, fixedByApp: 2, appeared: 1, unreadable: 3, changes: 2, worst: "keep_an_eye" }));
    const d = doc(h);
    expect(dayInputFor(d)).toEqual({ score: 72, previousScore: 68, fixed: 3, appeared: 1, unreadable: 3, cycles: 24, changes: 2, worst: "keep_an_eye", calmStreak: 0, trend7: d.trend7 });
    expect(Object.keys(dayInputFor(d))).not.toContain("date");
  });

  it("is all zero and null with no row today", () => {
    expect(dayInputFor(doc(EMPTY_DAILY_HISTORY))).toEqual({ score: null, previousScore: null, fixed: 0, appeared: 0, unreadable: 0, cycles: 0, changes: 0, worst: "calm", calmStreak: 0, trend7: [null, null, null, null, null, null, null] });
  });
});
