import { afterEach, describe, expect, it } from "vitest";
import { PROBE_IDS } from "@talos/core";
import { DAILY_DEMO_STATES, DemoDaily, seedDailyHistory } from "./demo-daily";

const TODAY = "2026-10-17";

afterEach(() => {
  delete window.__talosDemoCalls;
  delete window.__talosDemoToday;
});

describe("seedDailyHistory", () => {
  it("seeds the row counts of the contract, ascending and ending today", () => {
    const counts: Record<(typeof DAILY_DEMO_STATES)[number], number> = { calm: 30, fix: 7, act: 7, fog: 31, first: 1, checked: 7, none: 0 };
    for (const state of DAILY_DEMO_STATES) {
      const history = seedDailyHistory(state, TODAY);
      expect(history.days.length, state).toBe(counts[state]);
      if (history.days.length > 0) expect(history.days.at(-1)?.date, state).toBe(TODAY);
      for (let i = 1; i < history.days.length; i += 1) expect(history.days[i - 1]!.date < history.days[i]!.date).toBe(true);
    }
  });

  it("calm is 30 rows at 72, fair, with 24 cycles and one check-up each", () => {
    for (const row of seedDailyHistory("calm", TODAY).days) expect(row).toMatchObject({ score: 72, grade: "fair", cycles: 24, checkups: 1, worst: "calm", fixedByApp: 0 });
  });

  it("fix climbs from 68 to 72 on day 4 with one fix in the app", () => {
    const days = seedDailyHistory("fix", TODAY).days;
    expect(days.map((d) => d.score)).toEqual([68, 68, 68, 72, 72, 72, 72]);
    expect(days.map((d) => d.fixedByApp)).toEqual([0, 0, 0, 1, 0, 0, 0]);
  });

  it("act holds an act now with three changes on day 5, then two look days with one change on day 6", () => {
    const days = seedDailyHistory("act", TODAY).days;
    expect(days.map((d) => d.worst)).toEqual(["calm", "calm", "calm", "calm", "act_now", "keep_an_eye", "keep_an_eye"]);
    expect(days.map((d) => d.changes)).toEqual([0, 0, 0, 0, 3, 1, 0]);
  });

  it("fog's today has cycles but no check-up, no score, and every probe unavailable", () => {
    const today = seedDailyHistory("fog", TODAY).days.at(-1);
    expect(today).toMatchObject({ date: TODAY, cycles: 4, checkups: 0, score: null, grade: null, unavailableMax: PROBE_IDS.length });
  });

  it("checked's today has a check-up and no cycle; first is one row with cycles", () => {
    expect(seedDailyHistory("checked", TODAY).days.at(-1)).toMatchObject({ date: TODAY, cycles: 0, checkups: 1, score: 72 });
    const first = seedDailyHistory("first", TODAY).days;
    expect(first.length).toBe(1);
    expect(first[0]?.cycles).toBeGreaterThan(0);
  });
});

describe("DemoDaily", () => {
  it("applies the reducers on today's key and records each call with its number", async () => {
    window.__talosDemoToday = TODAY;
    const port = new DemoDaily({ daily: "first", today: TODAY });
    await port.recordLanding({ score: 80, grade: "good", fixed: 1, appeared: 0, unreadable: 0 });
    await port.recordScore({ score: 84, grade: "good" });
    await port.recordFix({ count: 2 });
    const today = (await port.load()).days.at(-1);
    expect(today).toMatchObject({ date: TODAY, score: 84, grade: "good", checkups: 2, fixed: 1, fixedByApp: 2 });
    expect(window.__talosDemoCalls).toEqual([
      { kind: "dailyRecordLanding", arg: 80 },
      { kind: "dailyRecordScore", arg: 84 },
      { kind: "dailyRecordFix", arg: 2 },
    ]);
  });

  it("none is empty and inert: nothing recorded, nothing written", async () => {
    window.__talosDemoToday = TODAY;
    const port = new DemoDaily({ daily: "none", today: TODAY });
    await port.recordLanding({ score: 72, grade: "fair", fixed: 0, appeared: 0, unreadable: 0 });
    await port.recordScore({ score: 72, grade: "fair" });
    await port.recordFix({ count: 1 });
    expect((await port.load()).days).toEqual([]);
    expect(window.__talosDemoCalls).toBeUndefined();
  });

  it("defaults to calm, and clear empties the history", async () => {
    window.__talosDemoToday = TODAY;
    const port = new DemoDaily({ daily: null, today: null });
    expect((await port.load()).days.length).toBe(30);
    await port.clear();
    expect((await port.load()).days).toEqual([]);
  });
});
