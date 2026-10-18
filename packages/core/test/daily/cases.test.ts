import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DAILY_CASES, dailyCasesJson, replay } from "../../src/daily/cases";
import { daysBetween, isDayKey, localDayKey } from "../../src/daily/day";
import { FOG_UNAVAILABLE, buildDayDocument } from "../../src/daily/document";
import { parseDailyHistory } from "../../src/daily/history";
import { DAILY_LIMITS } from "../../src/daily/types";
import { PROBE_IDS } from "../../src/ports/watch-port";

const DIR = join(__dirname, "..", "..", "fixtures");

describe("packages/core/fixtures/daily-cases.json", () => {
  it("equals dailyCasesJson() (run pnpm fixtures:emit otherwise)", () => {
    const text = readFileSync(join(DIR, "daily-cases.json"), "utf8");
    expect(text).toBe(dailyCasesJson());
    expect(text.endsWith("\n")).toBe(true);
    expect(Object.keys(JSON.parse(text) as object)).toEqual(["limits", "fogUnavailable", "dayKeys", "daysBetween", "reducers", "parse", "documents"]);
  });

  it("pins the limits and the fog threshold", () => {
    expect(DAILY_CASES.limits).toEqual({ maxDays: 90, maxCount: 64 });
    expect(DAILY_CASES.limits).toBe(DAILY_LIMITS);
    expect(DAILY_CASES.fogUnavailable).toBe(FOG_UNAVAILABLE);
    expect(DAILY_CASES.fogUnavailable).toBe(PROBE_IDS.length);
  });

  it("every day key case reproduces through the zone and through the fixed offset Rust uses", () => {
    expect(DAILY_CASES.dayKeys.length).toBeGreaterThanOrEqual(5);
    for (const c of DAILY_CASES.dayKeys) {
      expect(isDayKey(c.key), c.name).toBe(true);
      expect(localDayKey(new Date(c.instant), c.zone), c.name).toBe(c.key);
      const shifted = new Date(new Date(c.instant).getTime() + c.offsetMinutes * 60_000);
      expect(localDayKey(shifted, "UTC"), `${c.name} via offset`).toBe(c.key);
    }
  });

  it("every daysBetween case reproduces", () => {
    for (const c of DAILY_CASES.daysBetween) {
      expect(daysBetween(c.a, c.b), `${c.a} to ${c.b}`).toBe(c.days);
    }
  });

  it("every reducer case replays to its expected history, sorted and within the cap", () => {
    for (const c of DAILY_CASES.reducers) {
      expect(replay(c.start, c.steps), c.name).toEqual(c.expected);
      expect(c.expected.days.length, c.name).toBeLessThanOrEqual(DAILY_LIMITS.maxDays);
      const dates = c.expected.days.map((row) => row.date);
      expect([...dates].sort(), c.name).toEqual(dates);
      expect(new Set(dates).size, c.name).toBe(dates.length);
    }
    const names = DAILY_CASES.reducers.map((c) => c.name);
    expect(names).toContain("the-91st-day-drops-the-oldest");
    expect(names).toContain("an-earlier-date-is-upserted-in-place");
    expect(names).toContain("worst-keeps-act-now-after-a-calm-cycle");
  });

  it("every parse case reproduces", () => {
    for (const c of DAILY_CASES.parse) {
      expect(parseDailyHistory(c.raw), c.name).toEqual(c.expected);
    }
    expect(DAILY_CASES.parse.map((c) => c.name)).toContain("a-bad-date-row-is-dropped");
  });

  it("every document case reproduces through buildDayDocument", () => {
    for (const c of DAILY_CASES.documents) {
      const doc = buildDayDocument(c.history, new Date(`${c.today}T12:00:00.000Z`), "UTC");
      expect(doc.calmStreak, c.name).toBe(c.calmStreak);
      expect(doc.fog, c.name).toBe(c.fog);
      expect(doc.previous?.score ?? null, c.name).toBe(c.previousScore);
      expect(doc.trend7, c.name).toEqual(c.trend7);
    }
    const byName = new Map(DAILY_CASES.documents.map((c) => [c.name, c]));
    expect(byName.get("five-calm-rows-ending-yesterday")?.calmStreak).toBe(5);
    expect(byName.get("appeared-today-ends-the-streak")?.calmStreak).toBe(0);
    expect(byName.get("cycles-zero-today-is-zero")?.calmStreak).toBe(0);
    expect(byName.get("fog-false-at-unavailable-2")?.fog).toBe(false);
    expect(byName.get("fog-true-at-every-probe")?.fog).toBe(true);
    expect(byName.get("fog-true-for-an-unscored-checkup-with-no-cycle")?.fog).toBe(true);
  });
});
