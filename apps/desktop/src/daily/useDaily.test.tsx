// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { StrictMode, createElement } from "react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { DEV_MACHINE, MACOS_CATALOG, calmRow, evaluate } from "@talos/core";
import type { DailyHistory } from "@talos/core";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue, fakeDailyPort, fakeWatchState } from "../app/testing";
import { WatchControllerContext, INERT_WATCH } from "../watch/watch-controller";
import { bindDailyPort, recordDailyLanding } from "./record";
import { useDaily } from "./useDaily";
import type { Daily } from "./useDaily";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  bindDailyPort(null);
  delete window.__talosDemoToday;
});

const REPORT = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: "2026-10-17T10:00:00.000Z", os: "macos" });
const TODAY = "2026-10-17";

function Probe({ onDaily }: { onDaily(daily: Daily): void }) {
  onDaily(useDaily());
  return null;
}

const GATE = { licensed: true, freeFixes: [], has: () => true, fixLocked: () => false, explainLocked: () => false, watchLocked: false };

function renderHook(daily: ReturnType<typeof fakeDailyPort>, reportId = "r-1") {
  window.__talosDemoToday = TODAY;
  const adapters = fakeAdapters({ daily });
  const seen: Daily[] = [];
  const tree = (id: string, cycleIndex = 0) => {
    const value = fakeContextValue({ adapters, license: { status: "valid", payload: { v: 1, lid: "t", product: "talos-desktop", plan: "personal", seats: 1, issuedAt: "2026-01-01", updatesUntil: "2099-12-31", tag: "t" } }, gate: GATE, scanState: { kind: "idle", last: { ...REPORT, reportId: id } } });
    return createElement(StrictMode, null, createElement(AppContext.Provider, { value }, createElement(WatchControllerContext.Provider, { value: { ...INERT_WATCH, state: fakeWatchState({ cycleIndex }) } }, createElement(Probe, { onDaily: (d) => seen.push(d) }))));
  };
  const result = render(tree(reportId));
  return { seen, rerender: (id: string, cycleIndex?: number) => result.rerender(tree(id, cycleIndex)), last: () => seen[seen.length - 1] as Daily };
}

describe("useDaily", () => {
  it("loads once per reportId under StrictMode when nothing is recorded, and builds the reading", async () => {
    const history: DailyHistory = { version: 1, days: [calmRow(TODAY)] };
    const daily = fakeDailyPort({ load: vi.fn(async () => history) });
    const { rerender, last } = renderHook(daily);
    await waitFor(() => expect(last().history).toBe(history));
    expect(daily.load).toHaveBeenCalledTimes(1);
    expect(last().doc.today?.date).toBe(TODAY);
    expect(last().reading?.kind).toBe("calm");
    expect(last().reading?.clause).toBe("First check-up.");
    expect(last().watch?.rating).toBe("calm");
    expect(last().report?.reportId).toBe("r-1");
    rerender("r-2");
    await waitFor(() => expect(daily.load).toHaveBeenCalledTimes(2));
    rerender("r-2");
    await act(async () => undefined);
    expect(daily.load).toHaveBeenCalledTimes(2);
  });

  it("reloads after recordDailyLanding resolves, so the first day's card appears", async () => {
    let history: DailyHistory = { version: 1, days: [] };
    const daily = fakeDailyPort({
      load: vi.fn(async () => history),
      recordLanding: vi.fn(async () => {
        history = { version: 1, days: [calmRow(TODAY, { cycles: 0 })] };
      }),
    });
    bindDailyPort(daily);
    const { last } = renderHook(daily);
    await waitFor(() => expect(daily.load).toHaveBeenCalledTimes(1));
    expect(last().reading).toBeNull();
    await act(async () => {
      await recordDailyLanding(REPORT, { fixed: [], appeared: [], unreadable: [] });
    });
    await waitFor(() => expect(last().reading).not.toBeNull());
    expect(daily.load).toHaveBeenCalledTimes(2);
    expect(last().reading?.kind).toBe("checked");
  });

  it("reloads after a watch cycle, so a calm watch stops reading checked once Rust writes the cycle row", async () => {
    let history: DailyHistory = { version: 1, days: [calmRow(TODAY, { cycles: 0 })] };
    const daily = fakeDailyPort({ load: vi.fn(async () => history) });
    const { rerender, last } = renderHook(daily);
    await waitFor(() => expect(last().reading?.kind).toBe("checked"));
    expect(daily.load).toHaveBeenCalledTimes(1);
    history = { version: 1, days: [calmRow(TODAY, { cycles: 1 })] };
    rerender("r-1", 1);
    await waitFor(() => expect(daily.load).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(last().reading?.kind).toBe("calm"));
    rerender("r-1", 1);
    await act(async () => undefined);
    expect(daily.load).toHaveBeenCalledTimes(2);
  });

  it("the day key rolls over when the window becomes visible on a new day", async () => {
    const history: DailyHistory = { version: 1, days: [calmRow(TODAY)] };
    const daily = fakeDailyPort({ load: vi.fn(async () => history) });
    const { last } = renderHook(daily);
    await waitFor(() => expect(last().history).toBe(history));
    expect(last().doc.todayKey).toBe(TODAY);
    expect(last().reading?.kind).toBe("calm");
    window.__talosDemoToday = "2026-10-18";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(last().doc.todayKey).toBe("2026-10-18");
    expect(last().doc.today).toBeNull();
    expect(last().reading?.kind).toBe("none");
    expect(daily.load).toHaveBeenCalledTimes(1);
  });

  it("the day key rolls over at local midnight while the screen stays mounted", () => {
    vi.useFakeTimers();
    const history: DailyHistory = { version: 1, days: [calmRow(TODAY)] };
    const daily = fakeDailyPort({ load: vi.fn(async () => history) });
    const { last } = renderHook(daily);
    expect(last().doc.todayKey).toBe(TODAY);
    // The pinned demo day is local noon, so the next midnight is twelve hours off.
    window.__talosDemoToday = "2026-10-18";
    act(() => {
      vi.advanceTimersByTime(12 * 60 * 60 * 1000);
    });
    expect(last().doc.todayKey).toBe(TODAY);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(last().doc.todayKey).toBe("2026-10-18");
    vi.useRealTimers();
  });

  it("a rejected load is the empty history and no reading", async () => {
    const daily = fakeDailyPort({ load: vi.fn(async () => Promise.reject(new Error("no"))) });
    const { last } = renderHook(daily);
    await waitFor(() => expect(daily.load).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    expect(last().history.days).toEqual([]);
    expect(last().reading).toBeNull();
    expect(last().doc.dayCount).toBe(0);
  });
});
