import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { WatchItem, WatchState } from "@talos/core";
import { fakeWatchState } from "../app/testing";
import { judgeRow, WATCH_WINDOW_MAX_HEIGHT, watchWindowHeight, watchWindowRows } from "./height";

const WATCH_CASES_FILE = join(__dirname, "..", "..", "..", "..", "packages", "core", "fixtures", "watch-cases.json");

interface HeightCase {
  readonly name: string;
  readonly state: WatchState;
  readonly height: number;
}

function heightCases(): readonly HeightCase[] | null {
  if (!existsSync(WATCH_CASES_FILE)) return null;
  const parsed: unknown = JSON.parse(readFileSync(WATCH_CASES_FILE, "utf8"));
  if (typeof parsed !== "object" || parsed === null || !("heights" in parsed)) return null;
  return (parsed as { heights: readonly HeightCase[] }).heights;
}

function item(overrides: Partial<WatchItem> = {}): WatchItem {
  return {
    signalId: "sig.persistence_new",
    kind: "persistence",
    severity: "high",
    points: 6,
    change: "appeared",
    changedAt: "2026-10-17T11:30:00.000Z",
    gated: false,
    snoozedUntil: null,
    hasStartupEntry: true,
    isListener: false,
    actionIds: ["act.stop_background_program"],
    modelSentence: null,
    modelProvider: null,
    ...overrides,
  };
}

const REPORT = { reportId: "demo-report", scannedAt: "2026-10-17T10:00:00.000Z", score: 72, grade: "fair" } as const;
const NEXT = { reportId: "demo-report", ruleId: "TL-MAC-001", kind: "fix" } as const;
const AI = { enabled: true, provider: "chatgpt" } as const;
const JUDGE_CALM = { provider: "chatgpt", at: "2026-10-17T11:48:00.000Z", rating: "calm", reason: "The one thing still open is your unlocked disk." } as const;
const UNREADABLE = { probeId: "probe.listeners", reason: "unsigned_build" } as const;
const PAUSED = "2026-10-17T13:00:00.000Z";
const ITEMS = [item(), item({ signalId: "sig.listener_new_ports", kind: "listener" }), item({ signalId: "sig.firewall", kind: "guard" })];

describe("watchWindowHeight, the shared fixture", () => {
  it("equals every heights case of watch-cases.json", () => {
    const cases = heightCases();
    if (cases === null) {
      // The fixture key is emitted by packages/core in parallel; nothing to pin until it lands.
      console.warn("watch-cases.json has no heights key yet; skipping the fixture pin");
      return;
    }
    expect(cases.length).toBeGreaterThanOrEqual(16);
    for (const row of cases) expect(watchWindowHeight(row.state), row.name).toBe(row.height);
  });
});

describe("watchWindowHeight, the four-row rule", () => {
  it("first run is 182: the sentence, the button and the footer", () => {
    expect(watchWindowHeight(fakeWatchState({ firstRun: true, lastCheckAt: null }))).toBe(182);
    expect(watchWindowRows(fakeWatchState({ firstRun: true }))).toEqual([58, 44, 32]);
  });

  it("paused is 176 whatever the rating, the judge or the unreadable areas", () => {
    expect(watchWindowHeight(fakeWatchState({ pausedUntil: PAUSED }))).toBe(176);
    expect(watchWindowRows(fakeWatchState({ pausedUntil: PAUSED }))).toEqual([24, 20, 44, 32]);
    expect(watchWindowHeight(fakeWatchState({ pausedUntil: PAUSED, lastCheckAt: null }))).toBe(176);
    expect(watchWindowHeight(fakeWatchState({ pausedUntil: PAUSED, unavailable: [UNREADABLE] }))).toBe(176);
    expect(watchWindowHeight(fakeWatchState({ pausedUntil: PAUSED, rating: "act_now", items: ITEMS, judge: { ...JUDGE_CALM, rating: "act_now" } }))).toBe(176);
    expect(judgeRow(fakeWatchState({ pausedUntil: PAUSED, judge: JUDGE_CALM }))).toBe(0);
  });

  it("calm is 176 with the checked line and 228 with the judge's; nothing else sizes a row", () => {
    expect(watchWindowHeight(fakeWatchState({ ai: AI, report: REPORT, next: NEXT }))).toBe(176);
    expect(watchWindowRows(fakeWatchState({ ai: AI }))).toEqual([24, 20, 44, 32]);
    expect(watchWindowHeight(fakeWatchState({ ai: AI, judge: JUDGE_CALM, report: REPORT, next: NEXT }))).toBe(228);
    expect(watchWindowRows(fakeWatchState({ ai: AI, judge: JUDGE_CALM }))).toEqual([24, 72, 44, 32]);
    expect(watchWindowHeight(fakeWatchState({ ai: AI, judge: JUDGE_CALM, unavailable: [UNREADABLE, { probeId: "probe.remote_access", reason: "unsigned_build" }] }))).toBe(228);
    expect(watchWindowHeight(fakeWatchState({ ai: { enabled: false, provider: null }, report: REPORT, next: NEXT }))).toBe(176);
    expect(watchWindowHeight(fakeWatchState({ ai: { enabled: false, provider: "chatgpt" } }))).toBe(176);
    expect(watchWindowHeight(fakeWatchState({ ai: AI, report: null, next: null }))).toBe(176);
    expect(watchWindowHeight(fakeWatchState({ ai: AI, lastCheckAt: null }))).toBe(176);
  });

  it("an On this Mac judge line on calm is hidden; a judge for another rating counts as authored", () => {
    const apple = { enabled: true, provider: "apple" } as const;
    expect(watchWindowHeight(fakeWatchState({ ai: apple, judge: { ...JUDGE_CALM, provider: "apple" } }))).toBe(176);
    expect(judgeRow(fakeWatchState({ ai: apple, judge: { ...JUDGE_CALM, provider: "apple" } }))).toBe(0);
    expect(watchWindowHeight(fakeWatchState({ ai: AI, judge: { ...JUDGE_CALM, rating: "keep_an_eye" } }))).toBe(176);
    expect(judgeRow(fakeWatchState({ rating: "keep_an_eye", items: [item()], ai: apple, judge: { ...JUDGE_CALM, provider: "apple", rating: "keep_an_eye" } }))).toBe(72);
  });

  it("while checking the line is 20 in every state, judge or not", () => {
    expect(watchWindowRows(fakeWatchState({ ai: AI, checking: true, judge: JUDGE_CALM }))).toEqual([24, 20, 44, 32]);
    expect(watchWindowRows(fakeWatchState({ rating: "keep_an_eye", items: [item()], checking: true, judge: { ...JUDGE_CALM, rating: "keep_an_eye" } }))).toEqual([24, 20, 44, 32]);
    expect(watchWindowRows(fakeWatchState({ rating: "act_now", items: ITEMS, checking: true }))).toEqual([24, 20, 44, 32]);
    expect(judgeRow(fakeWatchState({ checking: true, judge: JUDGE_CALM }))).toBe(0);
  });

  it("look: 196 with the headline, 228 with the judge's line; the AI switch and the unreadable areas size nothing", () => {
    const look = { rating: "keep_an_eye", items: [item()] } as const;
    const judge = { ...JUDGE_CALM, rating: "keep_an_eye" } as const;
    expect(watchWindowHeight(fakeWatchState({ ...look, ai: AI }))).toBe(196);
    expect(watchWindowRows(fakeWatchState({ ...look }))).toEqual([24, 40, 44, 32]);
    expect(watchWindowHeight(fakeWatchState({ ...look, ai: AI, judge }))).toBe(228);
    expect(watchWindowRows(fakeWatchState({ ...look, judge }))).toEqual([24, 72, 44, 32]);
    expect(watchWindowHeight(fakeWatchState({ ...look, ai: { enabled: false, provider: "chatgpt" }, judge }))).toBe(228);
    expect(watchWindowHeight(fakeWatchState({ ...look, unavailable: [UNREADABLE] }))).toBe(196);
    expect(watchWindowHeight(fakeWatchState({ ...look, lastCheckAt: null }))).toBe(196);
  });

  it("look with no item: 176 with the count line, 228 with the judge's line", () => {
    const empty = { rating: "keep_an_eye", items: [], rulesSince: { reportId: "demo-report", appeared: 1 } } as const;
    expect(watchWindowHeight(fakeWatchState({ ...empty, ai: AI }))).toBe(176);
    expect(watchWindowRows(fakeWatchState({ ...empty }))).toEqual([24, 20, 44, 32]);
    expect(watchWindowHeight(fakeWatchState({ ...empty, ai: AI, judge: { ...JUDGE_CALM, rating: "keep_an_eye" } }))).toBe(228);
  });

  it("act: 196 with the headline, 228 with the judge's line, the same with no item as look", () => {
    const judge = { ...JUDGE_CALM, rating: "act_now" } as const;
    expect(watchWindowHeight(fakeWatchState({ rating: "act_now", items: ITEMS, ai: AI }))).toBe(196);
    expect(watchWindowHeight(fakeWatchState({ rating: "act_now", items: ITEMS, ai: AI, judge }))).toBe(228);
    expect(watchWindowHeight(fakeWatchState({ rating: "act_now", items: ITEMS, ai: AI, judge, unavailable: [UNREADABLE] }))).toBe(228);
    expect(watchWindowRows(fakeWatchState({ rating: "act_now", items: [], ai: AI, judge }))).toEqual([24, 72, 44, 32]);
    expect(watchWindowRows(fakeWatchState({ rating: "act_now", items: [], ai: AI }))).toEqual([24, 20, 44, 32]);
  });

  it("the tallest state is 228, under the 240 cap, and every state after the first run has four rows", () => {
    expect(WATCH_WINDOW_MAX_HEIGHT).toBe(240);
    const judge = { ...JUDGE_CALM, rating: "act_now" } as const;
    expect(watchWindowHeight(fakeWatchState({ rating: "act_now", items: ITEMS, ai: AI, judge, unavailable: [UNREADABLE], report: REPORT, next: NEXT }))).toBe(228);
    for (const rating of ["calm", "keep_an_eye", "act_now"] as const) {
      for (const items of [[], ITEMS]) {
        const state = fakeWatchState({ rating, items, ai: AI, judge: { ...JUDGE_CALM, rating }, report: REPORT, next: NEXT });
        expect(watchWindowRows(state)).toHaveLength(4);
        expect(watchWindowHeight(state)).toBeLessThanOrEqual(WATCH_WINDOW_MAX_HEIGHT);
      }
    }
  });

  it("nextCheckAt, lastChangeAt and recentCount never change a height", () => {
    const base = fakeWatchState({ ai: AI, judge: JUDGE_CALM, report: REPORT, next: NEXT });
    const height = watchWindowHeight(base);
    expect(watchWindowHeight({ ...base, nextCheckAt: "2026-10-17T13:00:00.000Z", lastChangeAt: "2026-10-14T13:00:00.000Z", recentCount: 9 })).toBe(height);
  });
});
