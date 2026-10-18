// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, render, waitFor } from "@testing-library/react";
import type { DailyHistory, GuidedPlan, WatchState } from "@talos/core";
import { DEV_MACHINE, EMPTY_GUIDED_MEMORY, MACOS_CATALOG, buildGuidedPlan, calmRow, evaluate } from "@talos/core";
import { AppContext } from "../../app/context";
import { fakeAdapters, fakeContextValue, fakeDailyPort, fakeWatchState } from "../../app/testing";
import { DEFAULT_SETTINGS } from "../../settings";
import { INERT_WATCH, WatchControllerContext } from "../../watch/watch-controller";
import { PlanScreen } from "./PlanScreen";

afterEach(() => {
  cleanup();
  delete window.__talosDemoToday;
});

const NOW = "2026-10-17T10:00:00.000Z";
const TODAY = "2026-10-17";
const REPORT = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" });
const GATE = { licensed: true, freeFixes: [], has: () => true, fixLocked: () => false, explainLocked: () => false, watchLocked: false };
const PLAN: GuidedPlan = buildGuidedPlan(REPORT, { freeFixes: [], licensed: true }, DEFAULT_SETTINGS.profile, EMPTY_GUIDED_MEMORY, NOW);
const CALM: DailyHistory = { version: 1, days: [calmRow("2026-10-15"), calmRow("2026-10-16"), calmRow(TODAY)] };

/** The harness's assertGuidedScreen: exactly one primary and at most one guided link. */
function assertGuidedScreen(container: HTMLElement): void {
  expect(container.querySelectorAll(".button-primary").length).toBe(1);
  expect(container.querySelectorAll(".guided-link").length).toBeLessThanOrEqual(1);
}

function renderPlan(input: { history?: DailyHistory; watch?: WatchState | null } = {}) {
  window.__talosDemoToday = TODAY;
  const daily = fakeDailyPort({ load: vi.fn(async () => input.history ?? CALM) });
  const value = fakeContextValue({ adapters: fakeAdapters({ daily }), license: { status: "none" }, gate: GATE, scanState: { kind: "idle", last: REPORT } });
  const watch = { ...INERT_WATCH, state: input.watch === undefined ? fakeWatchState() : input.watch };
  const view = render(createElement(AppContext.Provider, { value }, createElement(WatchControllerContext.Provider, { value: watch }, createElement(PlanScreen, { plan: PLAN, listOpen: false, same: false, progress: { done: 0, of: PLAN.steps.length }, onGo: vi.fn(), onToggleList: vi.fn() }))));
  return { ...view, daily };
}

describe("PlanScreen daily line", () => {
  it("draws the line as the first child after the body, not a link, with one primary and one link on the screen", async () => {
    const { container } = renderPlan();
    await waitFor(() => expect(container.querySelector("p.guided-daily")).not.toBeNull());
    const line = container.querySelector("p.guided-daily") as HTMLElement;
    const body = container.querySelector(".guided-body") as HTMLElement;
    expect(body.nextElementSibling).toBe(line);
    expect(line.classList.contains("guided-link")).toBe(false);
    expect(line.querySelector("button")).toBeNull();
    expect(line.querySelector("svg")).not.toBeNull();
    expect(line.querySelector("span.daily-word")?.textContent).toBe("Calm.");
    expect(line.querySelector("span.daily-clause")?.textContent).toBe("Day 3 of nothing changed.");
    expect(line.textContent).not.toMatch(/\d+, (Good|Fair|Poor|At risk)/);
    // The primary and the link come after the line.
    const primary = container.querySelector(".button-primary") as HTMLElement;
    expect(line.compareDocumentPosition(primary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    assertGuidedScreen(container);
  });

  it("is absent on a live act now, whose path is the fishy flow", async () => {
    const { container, daily } = renderPlan({ watch: fakeWatchState({ rating: "act_now" }) });
    await waitFor(() => expect(daily.load).toHaveBeenCalled());
    await waitFor(() => expect(container.querySelector(".daily-card, .guided-daily")).toBeNull());
    expect(container.querySelector("p.guided-daily")).toBeNull();
    assertGuidedScreen(container);
  });

  it("is absent with no rows, and reads Checked when the watch did not run today", async () => {
    const empty = renderPlan({ history: { version: 1, days: [] } });
    await waitFor(() => expect(empty.daily.load).toHaveBeenCalled());
    expect(empty.container.querySelector("p.guided-daily")).toBeNull();
    assertGuidedScreen(empty.container);
    cleanup();
    const checked = renderPlan({ history: { version: 1, days: [calmRow("2026-10-16"), calmRow(TODAY, { cycles: 0 })] } });
    await waitFor(() => expect(checked.container.querySelector("p.guided-daily")).not.toBeNull());
    expect(checked.container.querySelector("span.daily-word")?.textContent).toBe("Checked.");
    expect(checked.container.querySelector("span.daily-clause")?.textContent).toBe("The watch didn't run.");
  });

  it("is absent with rows but none today (kind none): no icon over two empty spans", async () => {
    for (const watch of [null, fakeWatchState({ enabled: false })]) {
      const { container, daily } = renderPlan({ history: { version: 1, days: [calmRow("2026-10-15"), calmRow("2026-10-16")] }, watch });
      await waitFor(() => expect(daily.load).toHaveBeenCalled());
      await (daily.load as ReturnType<typeof vi.fn>).mock.results[0]?.value;
      await waitFor(() => expect(container.querySelector(".button-primary")).not.toBeNull());
      expect(container.querySelector("p.guided-daily")).toBeNull();
      expect(container.querySelector(".daily-word-icon")).toBeNull();
      assertGuidedScreen(container);
      cleanup();
    }
  });
});
