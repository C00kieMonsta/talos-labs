import { describe, expect, it } from "vitest";
import { DAILY_CASES, DAILY_CASES_TODAY as TODAY, calmRow, replay } from "../../src/daily/index";
import { emptyRow, parseDailyHistory, recordCycle, recordFix, recordLanding, recordScore } from "../../src/daily/history";
import { DAILY_LIMITS, EMPTY_DAILY_HISTORY, type DailyHistory, type DayRow } from "../../src/daily/types";
import { shiftDayKey } from "../../src/daily/day";

const YESTERDAY = shiftDayKey(TODAY, -1);

function caseNamed(name: string) {
  const found = DAILY_CASES.reducers.find((c) => c.name === name);
  if (found === undefined) {
    throw new Error(`no reducer case ${name}`);
  }
  return found;
}

function only(history: DailyHistory): DayRow {
  const row = history.days[0];
  if (row === undefined || history.days.length !== 1) {
    throw new Error("expected one row");
  }
  return row;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.freeze(value);
    for (const inner of Object.values(value)) {
      deepFreeze(inner);
    }
  }
  return value;
}

describe("the reducers (spec section 8)", () => {
  it("a cycle on a new day creates the row", () => {
    const row = only(caseNamed("cycle-on-a-new-day-creates-the-row").expected);
    expect(row).toEqual({ ...emptyRow(TODAY), cycles: 1 });
  });

  it("three cycles sum to 3", () => {
    expect(only(caseNamed("three-cycles-sum-to-3").expected).cycles).toBe(3);
  });

  it("worst keeps act_now after a calm cycle", () => {
    const row = only(caseNamed("worst-keeps-act-now-after-a-calm-cycle").expected);
    expect(row.worst).toBe("act_now");
    expect(row.cycles).toBe(2);
    expect(row.changes).toBe(1);
  });

  it("a landing sets the score and grade, adds one to checkups and sums fixed and appeared; unreadable is replaced", () => {
    const row = only(caseNamed("landing-sets-score-adds-a-checkup-and-sums-fixed").expected);
    expect(row.score).toBe(72);
    expect(row.grade).toBe("fair");
    expect(row.checkups).toBe(2);
    expect(row.fixed).toBe(2);
    expect(row.appeared).toBe(3);
    expect(row.unreadable).toBe(1);
  });

  it("a score on the same day replaces the score and adds nothing to checkups", () => {
    const row = only(caseNamed("score-replaces-the-score-and-adds-no-checkup").expected);
    expect(row.score).toBe(76);
    expect(row.checkups).toBe(1);
  });

  it("a fix adds to fixedByApp", () => {
    const row = only(caseNamed("fix-adds-to-fixed-by-app").expected);
    expect(row.fixedByApp).toBe(3);
    expect(row.fixed).toBe(0);
  });

  it("the 91st day drops the oldest", () => {
    const c = caseNamed("the-91st-day-drops-the-oldest");
    expect(c.start.days).toHaveLength(DAILY_LIMITS.maxDays);
    expect(c.expected.days).toHaveLength(DAILY_LIMITS.maxDays);
    expect(c.expected.days[0]?.date).toBe(shiftDayKey(c.start.days[0]?.date ?? "", 1));
    expect(c.expected.days.at(-1)?.date).toBe(TODAY);
  });

  it("an earlier date is upserted in place", () => {
    const c = caseNamed("an-earlier-date-is-upserted-in-place");
    expect(c.expected.days.map((r) => r.date)).toEqual(c.start.days.map((r) => r.date));
    expect(c.expected.days[1]?.cycles).toBe(25);
    expect(c.expected.days[1]?.worst).toBe("keep_an_eye");
    expect(c.expected.days[1]?.changes).toBe(1);
  });

  it("a new earlier date is sorted in", () => {
    const c = caseNamed("a-new-earlier-date-is-sorted-in");
    expect(c.expected.days.map((r) => r.date)).toEqual([shiftDayKey(TODAY, -3), YESTERDAY, TODAY]);
  });

  it("unavailableMax keeps the largest", () => {
    expect(only(caseNamed("unavailable-max-keeps-the-largest").expected).unavailableMax).toBe(DAILY_CASES.fogUnavailable);
  });

  it("every reducer case replays to its expected history", () => {
    for (const c of DAILY_CASES.reducers) {
      expect(replay(c.start, c.steps), c.name).toEqual(c.expected);
    }
  });
});

describe("immutability", () => {
  it("every reducer returns a new object and leaves its input untouched", () => {
    const start = deepFreeze({ version: 1, days: [calmRow(YESTERDAY), calmRow(TODAY)] } as DailyHistory);
    const before = JSON.stringify(start);
    const a = recordLanding(start, { date: TODAY, score: 80, grade: "good", fixed: 1, appeared: 0, unreadable: 0 });
    const b = recordScore(start, { date: TODAY, score: 60, grade: "poor" });
    const c = recordFix(start, { date: TODAY, count: 1 });
    const d = recordCycle(start, { date: TODAY, rating: "act_now", changed: true, unavailable: 3 });
    expect(JSON.stringify(start)).toBe(before);
    for (const next of [a, b, c, d]) {
      expect(next).not.toBe(start);
      expect(next.days).not.toBe(start.days);
      expect(next.days[0]).toBe(start.days[0]);
    }
    expect(a.days[1]?.score).toBe(80);
    expect(b.days[1]?.score).toBe(60);
    expect(c.days[1]?.fixedByApp).toBe(1);
    expect(d.days[1]?.worst).toBe("act_now");
  });

  it("emptyRow is calm with nothing counted", () => {
    expect(emptyRow(TODAY)).toEqual({ date: TODAY, score: null, grade: null, checkups: 0, fixed: 0, fixedByApp: 0, appeared: 0, unreadable: 0, cycles: 0, changes: 0, worst: "calm", unavailableMax: 0 });
  });
});

describe("parseDailyHistory", () => {
  it("every parse case equals its expected history", () => {
    for (const c of DAILY_CASES.parse) {
      expect(parseDailyHistory(c.raw), c.name).toEqual(c.expected);
    }
  });

  it("a wrong version, a non-object or missing days give the empty history", () => {
    expect(parseDailyHistory({ version: 2, days: [calmRow(TODAY)] })).toBe(EMPTY_DAILY_HISTORY);
    expect(parseDailyHistory("nope")).toBe(EMPTY_DAILY_HISTORY);
    expect(parseDailyHistory(null)).toBe(EMPTY_DAILY_HISTORY);
    expect(parseDailyHistory([])).toBe(EMPTY_DAILY_HISTORY);
    expect(parseDailyHistory({ version: 1 })).toBe(EMPTY_DAILY_HISTORY);
  });

  it("a row with a bad date, a non-integer count, a score outside 0..100, an unknown grade or rating is dropped", () => {
    const bad: unknown[] = [
      calmRow("2026-02-30"),
      calmRow("yesterday"),
      calmRow(TODAY, { cycles: 1.5 }),
      calmRow(TODAY, { fixed: -1 }),
      calmRow(TODAY, { score: 101 }),
      calmRow(TODAY, { score: -1 }),
      calmRow(TODAY, { score: 72.5 }),
      calmRow(TODAY, { grade: "great" as DayRow["grade"] }),
      calmRow(TODAY, { worst: "panic" as DayRow["worst"] }),
      { ...calmRow(TODAY), checkups: "1" },
      "row",
    ];
    for (const row of bad) {
      expect(parseDailyHistory({ version: 1, days: [row] }), JSON.stringify(row)).toEqual(EMPTY_DAILY_HISTORY);
    }
    expect(parseDailyHistory({ version: 1, days: [calmRow(YESTERDAY), calmRow("2026-02-30")] }).days.map((r) => r.date)).toEqual([YESTERDAY]);
  });

  it("duplicates keep the last, rows are sorted and capped to the newest 90", () => {
    const dupes = parseDailyHistory({ version: 1, days: [calmRow(TODAY, { cycles: 1 }), calmRow(TODAY, { cycles: 5 })] });
    expect(dupes.days).toHaveLength(1);
    expect(dupes.days[0]?.cycles).toBe(5);
    const sorted = parseDailyHistory({ version: 1, days: [calmRow(TODAY), calmRow(shiftDayKey(TODAY, -2)), calmRow(YESTERDAY)] });
    expect(sorted.days.map((r) => r.date)).toEqual([shiftDayKey(TODAY, -2), YESTERDAY, TODAY]);
    const many = Array.from({ length: 95 }, (_, i) => calmRow(shiftDayKey(TODAY, i - 94)));
    const capped = parseDailyHistory({ version: 1, days: many });
    expect(capped.days).toHaveLength(DAILY_LIMITS.maxDays);
    expect(capped.days[0]?.date).toBe(shiftDayKey(TODAY, -89));
    expect(capped.days.at(-1)?.date).toBe(TODAY);
  });

  it("keeps a null score with a null grade and drops unknown fields", () => {
    const parsed = parseDailyHistory({ version: 1, days: [{ ...calmRow(TODAY, { score: null, grade: null }), note: "text" }] });
    expect(parsed.days[0]).toEqual(calmRow(TODAY, { score: null, grade: null }));
    expect(Object.keys(parsed.days[0] ?? {})).not.toContain("note");
  });
});
