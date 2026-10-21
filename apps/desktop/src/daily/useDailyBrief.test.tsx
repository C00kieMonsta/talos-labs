// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { StrictMode, createElement } from "react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { DailyHistory, DayInput, ExplainerContext } from "@talos/core";
import { DEV_MACHINE, EMPTY_GUIDED_MEMORY, MACOS_CATALOG, calmRow, evaluate, hiddenRuleIds } from "@talos/core";
import { fakeAdapters, fakeBriefStore, fakeDailyPort, fakeScanController } from "../app/testing";
import { EMPTY_BRIEF } from "../scan/machine";
import type { BriefSlot, BriefState, ScanState } from "../scan/machine";
import { DEFAULT_SETTINGS } from "../settings";
import { bindDailyPort, recordDailyLanding } from "./record";
import { dayIsEmpty, useDailyBrief } from "./useDailyBrief";

afterEach(() => {
  cleanup();
  bindDailyPort(null);
  delete window.__talosDemoToday;
});

const REPORT = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: "2026-10-17T10:00:00.000Z", os: "macos" });
const TODAY = "2026-10-17";
const CALM: DayInput = { score: 72, previousScore: 72, fixed: 0, appeared: 0, unreadable: 0, cycles: 24, changes: 0, worst: "calm", calmStreak: 3, trend7: [] };
const PLAN_READY: BriefSlot = { key: "p", kind: "ready", value: { summary: "s", stepLines: [] }, provider: "chatgpt", reason: null, fromFile: false };

/** A week with a fix on today's row, as the landing writes it. */
function fixWeek(today = calmRow(TODAY, { fixed: 1, score: 72 })): DailyHistory {
  return { version: 1, days: [calmRow("2026-10-15", { score: 68 }), calmRow("2026-10-16", { score: 68 }), today] };
}

function Probe({ deps }: { deps: Parameters<typeof useDailyBrief>[0] }) {
  useDailyBrief(deps);
  return null;
}

function mount(input: { history?: DailyHistory; brief?: Partial<BriefState>; aiEnabled?: boolean; persists?: boolean; scan?: ScanState; licensed?: boolean }) {
  window.__talosDemoToday = TODAY;
  const daily = fakeDailyPort({ load: vi.fn(async () => input.history ?? fixWeek()) });
  const briefs = Object.assign(fakeBriefStore(), input.persists === false ? { persists: false } : {});
  const adapters = fakeAdapters({ daily, briefs });
  const scanState: ScanState = input.scan ?? { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: { ...EMPTY_BRIEF, ...input.brief } };
  const scan = fakeScanController(scanState);
  const settings = { ...DEFAULT_SETTINGS, explainer: { ...DEFAULT_SETTINGS.explainer, aiEnabled: input.aiEnabled ?? true } };
  const deps = { scan, adapters, settings, memory: EMPTY_GUIDED_MEMORY, ...(input.licensed === undefined ? {} : { licensed: input.licensed }) };
  const view = render(createElement(StrictMode, null, createElement(Probe, { deps })));
  const rerender = (next: Partial<typeof deps>) => view.rerender(createElement(StrictMode, null, createElement(Probe, { deps: { ...deps, ...next } })));
  return { scan, daily, briefs, rerender, deps };
}

describe("dayIsEmpty", () => {
  it("is true only with nothing fixed, appeared or unreadable, no change, a calm worst and the same score", () => {
    expect(dayIsEmpty(CALM)).toBe(true);
    expect(dayIsEmpty({ ...CALM, fixed: 1 })).toBe(false);
    expect(dayIsEmpty({ ...CALM, appeared: 1 })).toBe(false);
    expect(dayIsEmpty({ ...CALM, unreadable: 1 })).toBe(false);
    expect(dayIsEmpty({ ...CALM, changes: 1 })).toBe(false);
    expect(dayIsEmpty({ ...CALM, worst: "keep_an_eye" })).toBe(false);
    expect(dayIsEmpty({ ...CALM, previousScore: 68 })).toBe(false);
    expect(dayIsEmpty({ ...CALM, score: null, previousScore: null })).toBe(true);
  });
});

describe("useDailyBrief", () => {
  it("unlicensed, leaves the hidden items out of the context and says how many; without the dep it reads as licensed", async () => {
    const contextOf = async (licensed?: boolean) => {
      const { scan } = mount({ brief: { plan: PLAN_READY }, ...(licensed === undefined ? {} : { licensed }) });
      await waitFor(() => expect(scan.brief).toHaveBeenCalledTimes(1));
      const [, input] = (scan.brief as ReturnType<typeof vi.fn>).mock.calls[0] as [string, { context: ExplainerContext }];
      cleanup();
      return input.context;
    };
    const hidden = hiddenRuleIds(REPORT, false);
    expect(hidden.length).toBe(8);
    const free = await contextOf(false);
    expect(free.findings.some((f) => hidden.includes(f.ruleId))).toBe(false);
    expect(free.hidden).toBe(8);
    expect(free.counts.fail).toBe(REPORT.score.counts.fail);
    const full = await contextOf();
    expect(hidden.every((id) => full.findings.some((f) => f.ruleId === id))).toBe(true);
    expect(full.hidden ?? 0).toBe(0);
  });

  it("asks for the daily brief once per day under StrictMode, with the day input and today's key, after the plan brief settled", async () => {
    const { scan, daily } = mount({ brief: { plan: PLAN_READY } });
    await waitFor(() => expect(scan.brief).toHaveBeenCalledTimes(1));
    expect(daily.load).toHaveBeenCalled();
    const [moment, input, key] = (scan.brief as ReturnType<typeof vi.fn>).mock.calls[0] as [string, { moment: string; day?: DayInput; stepRuleIds: unknown[] }, string];
    expect(moment).toBe("daily");
    expect(input.moment).toBe("daily");
    expect(input.stepRuleIds).toEqual([]);
    expect(input.day?.fixed).toBe(1);
    expect(input.day?.previousScore).toBe(68);
    expect(key).toBe(TODAY);
    await act(async () => undefined);
    expect(scan.brief).toHaveBeenCalledTimes(1);
  });

  it("waits while the plan brief writes and asks once it settles; with no plan slot it asks at once", async () => {
    const writing = mount({ brief: { plan: { ...PLAN_READY, kind: "writing", value: null } } });
    await waitFor(() => expect(writing.daily.load).toHaveBeenCalled());
    await act(async () => undefined);
    expect(writing.scan.brief).not.toHaveBeenCalled();
    const settled = fakeScanController({ ...(writing.scan.scan as Extract<ScanState, { kind: "ready" }>), brief: { ...EMPTY_BRIEF, plan: { ...PLAN_READY, kind: "failed", value: null, reason: "timeout" } } });
    writing.rerender({ scan: settled });
    await waitFor(() => expect(settled.brief).toHaveBeenCalledTimes(1));
    cleanup();
    const none = mount({});
    await waitFor(() => expect(none.scan.brief).toHaveBeenCalledTimes(1));
  });

  it("makes no call before today's row exists, on an empty day, when the daily slot already holds today, with AI off, when the store cannot persist, or with no ready report", async () => {
    const noRow = mount({ history: { version: 1, days: [calmRow("2026-10-16")] } });
    await waitFor(() => expect(noRow.daily.load).toHaveBeenCalled());
    await act(async () => undefined);
    expect(noRow.scan.brief).not.toHaveBeenCalled();
    cleanup();
    const empty = mount({ history: { version: 1, days: [calmRow("2026-10-16"), calmRow(TODAY)] } });
    await waitFor(() => expect(empty.daily.load).toHaveBeenCalled());
    await act(async () => undefined);
    expect(empty.scan.brief).not.toHaveBeenCalled();
    cleanup();
    const held = mount({ brief: { daily: { ...PLAN_READY, key: TODAY } } });
    await waitFor(() => expect(held.daily.load).toHaveBeenCalled());
    await act(async () => undefined);
    expect(held.scan.brief).not.toHaveBeenCalled();
    cleanup();
    const off = mount({ aiEnabled: false });
    await waitFor(() => expect(off.daily.load).toHaveBeenCalled());
    await act(async () => undefined);
    expect(off.scan.brief).not.toHaveBeenCalled();
    cleanup();
    const unkept = mount({ persists: false });
    await waitFor(() => expect(unkept.daily.load).toHaveBeenCalled());
    await act(async () => undefined);
    expect(unkept.scan.brief).not.toHaveBeenCalled();
    cleanup();
    const idle = mount({ scan: { kind: "idle", last: REPORT } });
    await act(async () => undefined);
    expect(idle.scan.brief).not.toHaveBeenCalled();
  });

  it("reloads after the landing write settles, so the row written by landed() is what it reads", async () => {
    const daily = fakeDailyPort({ load: vi.fn(async () => ({ version: 1 as const, days: [calmRow("2026-10-16", { score: 68 })] })) });
    bindDailyPort(daily);
    window.__talosDemoToday = TODAY;
    const briefs = fakeBriefStore();
    const adapters = fakeAdapters({ daily, briefs });
    const scan = fakeScanController({ kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF });
    render(createElement(Probe, { deps: { scan, adapters, settings: DEFAULT_SETTINGS, memory: EMPTY_GUIDED_MEMORY } }));
    await waitFor(() => expect(daily.load).toHaveBeenCalledTimes(1));
    expect(scan.brief).not.toHaveBeenCalled();
    vi.mocked(daily.load).mockResolvedValue(fixWeek());
    await act(async () => {
      await recordDailyLanding(REPORT, { fixed: ["TL-MAC-002"], appeared: [], unreadable: [] });
    });
    await waitFor(() => expect(scan.brief).toHaveBeenCalledTimes(1));
  });
});
