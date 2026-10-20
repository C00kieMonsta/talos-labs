import { describe, expect, it } from "vitest";
import { DAILY_CASES, DAILY_CASES_TODAY as TODAY, calmRow } from "../../src/daily/index";
import { shiftDayKey } from "../../src/daily/day";
import { FOG_UNAVAILABLE, buildDayDocument, calmStreak, dailyWord, isWatchLive, todayWord, trend, trendRows } from "../../src/daily/document";
import { EMPTY_DAILY_HISTORY, type DailyHistory, type DayRow } from "../../src/daily/types";
import { PROBE_IDS, type WatchState } from "../../src/ports/watch-port";
import { baseState } from "../../src/watch/cases";

const NOON = new Date(`${TODAY}T12:00:00.000Z`);
const YESTERDAY = shiftDayKey(TODAY, -1);

function history(...days: readonly DayRow[]): DailyHistory {
  return { version: 1, days };
}

function doc(h: DailyHistory) {
  return buildDayDocument(h, NOON, "UTC");
}

function live(over: Partial<WatchState> = {}): WatchState {
  return baseState(over);
}

describe("FOG_UNAVAILABLE", () => {
  it("is every probe", () => {
    expect(FOG_UNAVAILABLE).toBe(PROBE_IDS.length);
    expect(FOG_UNAVAILABLE).toBe(27);
  });
});

describe("dailyWord", () => {
  it("checked for a row with no cycle, else by worst", () => {
    expect(dailyWord(calmRow(TODAY, { cycles: 0 }))).toBe("checked");
    expect(dailyWord(calmRow(TODAY, { cycles: 0, worst: "act_now" }))).toBe("checked");
    expect(dailyWord(calmRow(TODAY))).toBe("calm");
    expect(dailyWord(calmRow(TODAY, { worst: "keep_an_eye" }))).toBe("look");
    expect(dailyWord(calmRow(TODAY, { worst: "act_now" }))).toBe("act");
  });
});

describe("calmStreak", () => {
  it("counts consecutive calm rows ending today", () => {
    expect(calmStreak(history(calmRow(shiftDayKey(TODAY, -2)), calmRow(YESTERDAY), calmRow(TODAY)), TODAY)).toBe(3);
  });

  it("is 5 over five calm rows ending yesterday when today has no row", () => {
    const rows = [4, 3, 2, 1, 0].map((i) => calmRow(shiftDayKey(YESTERDAY, -i)));
    expect(calmStreak(history(...rows), TODAY)).toBe(5);
  });

  it("ends at a day the watch saw a real change, though the day stayed calm", () => {
    expect(calmStreak(history(calmRow(YESTERDAY), calmRow(TODAY, { changes: 1 })), TODAY)).toBe(0);
    expect(calmStreak(history(calmRow(shiftDayKey(TODAY, -2)), calmRow(YESTERDAY, { changes: 3 }), calmRow(TODAY)), TODAY)).toBe(1);
  });

  it("is 0 after a day with appeared: 1 and 0 across a row with cycles: 0", () => {
    expect(calmStreak(history(calmRow(YESTERDAY), calmRow(TODAY, { appeared: 1 })), TODAY)).toBe(0);
    expect(calmStreak(history(calmRow(YESTERDAY), calmRow(TODAY, { cycles: 0 })), TODAY)).toBe(0);
    expect(calmStreak(history(calmRow(shiftDayKey(TODAY, -2)), calmRow(YESTERDAY, { cycles: 0 }), calmRow(TODAY)), TODAY)).toBe(1);
  });

  it("a missing day, a look day or an act day ends it", () => {
    expect(calmStreak(history(calmRow(shiftDayKey(TODAY, -3)), calmRow(YESTERDAY), calmRow(TODAY)), TODAY)).toBe(2);
    expect(calmStreak(history(calmRow(YESTERDAY, { worst: "keep_an_eye" }), calmRow(TODAY)), TODAY)).toBe(1);
    expect(calmStreak(history(calmRow(YESTERDAY), calmRow(TODAY, { worst: "act_now" })), TODAY)).toBe(0);
    expect(calmStreak(EMPTY_DAILY_HISTORY, TODAY)).toBe(0);
  });
});

describe("trend and trendRows", () => {
  it("one slot per day ending today, null for a missing or unscored day", () => {
    const h = history(calmRow(shiftDayKey(TODAY, -3), { score: 68, grade: "poor" }), calmRow(YESTERDAY, { score: null, grade: null }), calmRow(TODAY));
    expect(trend(h, TODAY, 7)).toEqual([null, null, null, 68, null, null, 72]);
    const rows = trendRows(h, TODAY, 7);
    expect(rows).toHaveLength(7);
    expect(rows.map((r) => r.date)).toEqual([6, 5, 4, 3, 2, 1, 0].map((i) => shiftDayKey(TODAY, -i)));
    expect(rows[3]).toEqual({ date: shiftDayKey(TODAY, -3), score: 68, grade: "poor" });
    expect(rows[5]).toEqual({ date: YESTERDAY, score: null, grade: null });
    expect(rows[6]?.grade).toBe("fair");
  });
});

describe("buildDayDocument", () => {
  it("every document case of the fixture is reproduced", () => {
    for (const c of DAILY_CASES.documents) {
      const d = buildDayDocument(c.history, new Date(`${c.today}T12:00:00.000Z`), "UTC");
      expect(d.calmStreak, c.name).toBe(c.calmStreak);
      expect(d.fog, c.name).toBe(c.fog);
      expect(d.previous?.score ?? null, c.name).toBe(c.previousScore);
      expect(d.trend7, c.name).toEqual(c.trend7);
      expect(d.todayKey, c.name).toBe(c.today);
      expect(d.dayCount, c.name).toBe(c.history.days.length);
    }
  });

  it("is empty with no rows", () => {
    const d = doc(EMPTY_DAILY_HISTORY);
    expect(d.today).toBeNull();
    expect(d.previous).toBeNull();
    expect(d.calmStreak).toBe(0);
    expect(d.fog).toBe(false);
    expect(d.dayCount).toBe(0);
    expect(d.todayKey).toBe(TODAY);
    expect(d.trend7).toEqual([null, null, null, null, null, null, null]);
    expect(d.trend30).toHaveLength(30);
  });

  it("week has 7 slots and month has 30, oldest first, ending today", () => {
    const d = doc(history(calmRow(shiftDayKey(TODAY, -29)), calmRow(YESTERDAY), calmRow(TODAY)));
    expect(d.week).toHaveLength(7);
    expect(d.month).toHaveLength(30);
    expect(d.week.at(-1)?.date).toBe(TODAY);
    expect(d.week.at(-2)?.date).toBe(YESTERDAY);
    expect(d.week.slice(0, 5).every((row) => row === null)).toBe(true);
    expect(d.month[0]?.date).toBe(shiftDayKey(TODAY, -29));
    expect(d.month.at(-1)).toBe(d.today);
    expect(d.month.filter((row) => row !== null)).toHaveLength(3);
    expect(d.trend30[0]).toBe(72);
  });

  it("previous is the most recent earlier row with a score, skipping null days", () => {
    const d = doc(history(calmRow(shiftDayKey(TODAY, -4), { score: 68, grade: "poor" }), calmRow(shiftDayKey(TODAY, -3), { score: null, grade: null, checkups: 0 }), calmRow(TODAY)));
    expect(d.previous?.score).toBe(68);
    expect(d.previous?.date).toBe(shiftDayKey(TODAY, -4));
    expect(d.today?.score).toBe(72);
  });

  it("previous never points at today or a later row", () => {
    const d = doc(history(calmRow(TODAY), calmRow(shiftDayKey(TODAY, 1), { score: 90, grade: "good" })));
    expect(d.previous).toBeNull();
  });

  it("fog only when nothing was read, or a check-up came back unscored", () => {
    const noRow = doc(history(calmRow(YESTERDAY)));
    expect(noRow.fog).toBe(false);
    expect(doc(history(calmRow(TODAY, { checkups: 0, score: null, grade: null, cycles: 4, unavailableMax: 2 }))).fog).toBe(false);
    expect(doc(history(calmRow(TODAY, { checkups: 0, score: null, grade: null, cycles: 4, unavailableMax: FOG_UNAVAILABLE }))).fog).toBe(true);
    expect(doc(history(calmRow(TODAY, { checkups: 0, score: null, grade: null, cycles: 0, unavailableMax: FOG_UNAVAILABLE }))).fog).toBe(false);
    expect(doc(history(calmRow(TODAY, { cycles: 4, unavailableMax: FOG_UNAVAILABLE }))).fog).toBe(false);
    expect(doc(history(calmRow(TODAY, { score: null, grade: null, cycles: 0 }))).fog).toBe(true);
  });

  it("follows the zone it is given", () => {
    const h = history(calmRow("2026-10-18"));
    const late = new Date("2026-10-17T11:30:00.000Z");
    expect(buildDayDocument(h, late, "Pacific/Auckland").today?.date).toBe("2026-10-18");
    expect(buildDayDocument(h, late, "Europe/London").today).toBeNull();
  });
});

describe("isWatchLive", () => {
  it("needs a state that is licensed, enabled and past its first run", () => {
    expect(isWatchLive(null)).toBe(false);
    expect(isWatchLive(live())).toBe(true);
    expect(isWatchLive(live({ licensed: false }))).toBe(false);
    expect(isWatchLive(live({ enabled: false }))).toBe(false);
    expect(isWatchLive(live({ firstRun: true }))).toBe(false);
  });
});

describe("todayWord", () => {
  const cycled = doc(history(calmRow(YESTERDAY), calmRow(TODAY)));
  const noCycle = doc(history(calmRow(YESTERDAY), calmRow(TODAY, { cycles: 0 })));

  it("none with no rows, and none with rows but nothing today and no live watch", () => {
    expect(todayWord(doc(EMPTY_DAILY_HISTORY), null)).toBe("none");
    expect(todayWord(doc(EMPTY_DAILY_HISTORY), live())).toBe("none");
    expect(todayWord(doc(history(calmRow(YESTERDAY))), null)).toBe("none");
  });

  it("fog first, whatever the watch says", () => {
    const fog = doc(history(calmRow(TODAY, { checkups: 0, score: null, grade: null, cycles: 4, unavailableMax: FOG_UNAVAILABLE })));
    expect(todayWord(fog, null)).toBe("fog");
    expect(todayWord(fog, live({ rating: "act_now" }))).toBe("fog");
  });

  it("a live look or act wins even with no cycle today", () => {
    expect(todayWord(noCycle, live({ rating: "keep_an_eye" }))).toBe("look");
    expect(todayWord(noCycle, live({ rating: "act_now" }))).toBe("act");
    expect(todayWord(doc(history(calmRow(YESTERDAY))), live({ rating: "act_now" }))).toBe("act");
  });

  it("a live calm watch with cycles today gives calm, and over an act_now row with cycles today still gives calm", () => {
    expect(todayWord(cycled, live())).toBe("calm");
    expect(todayWord(doc(history(calmRow(TODAY, { worst: "act_now", changes: 3 }))), live())).toBe("calm");
  });

  it("a live calm watch with cycles: 0 today gives checked (DESIGN-DAILY section 11 deviation)", () => {
    expect(todayWord(noCycle, live())).toBe("checked");
  });

  it("cycles: 24 with the watch null, unlicensed, off or on its first run gives calm from the row", () => {
    expect(todayWord(cycled, null)).toBe("calm");
    expect(todayWord(cycled, live({ licensed: false }))).toBe("calm");
    expect(todayWord(cycled, live({ enabled: false }))).toBe("calm");
    expect(todayWord(cycled, live({ firstRun: true }))).toBe("calm");
    expect(todayWord(cycled, live({ enabled: false, rating: "act_now" }))).toBe("calm");
  });

  it("a stale act_now or keep_an_eye row with the watch off gives look, never act", () => {
    const act = doc(history(calmRow(TODAY, { worst: "act_now", changes: 3 })));
    expect(todayWord(act, null)).toBe("look");
    expect(todayWord(act, live({ enabled: false }))).toBe("look");
    expect(todayWord(act, live({ licensed: false, rating: "act_now" }))).toBe("look");
    expect(todayWord(doc(history(calmRow(TODAY, { worst: "keep_an_eye" }))), null)).toBe("look");
  });

  it("checked for a row with cycles: 0 and no live watch", () => {
    expect(todayWord(noCycle, null)).toBe("checked");
    expect(todayWord(noCycle, live({ enabled: false }))).toBe("checked");
    expect(todayWord(noCycle, live({ licensed: false, rating: "keep_an_eye" }))).toBe("checked");
  });
});
