// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { DailyHistory } from "@talos/core";
import { DEV_MACHINE, MACOS_CATALOG, calmRow, evaluate } from "@talos/core";
import { AppContext } from "../app/context";
import { buildGate } from "../app/gate";
import { GRADE_SUMMARY } from "../app/labels";
import { fakeAdapters, fakeContextValue, fakeDailyPort, fakeWatchState } from "../app/testing";
import { DAILY } from "../guided/copy";
import { INERT_WATCH, WatchControllerContext } from "../watch/watch-controller";
import { Overview } from "./Overview";

afterEach(() => {
  cleanup();
  delete window.__talosDemoToday;
});

const NOW = "2026-10-17T10:00:00.000Z";
const TODAY = "2026-10-17";
const REPORT = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" });
const CALM: DailyHistory = { version: 1, days: [calmRow("2026-10-16"), calmRow(TODAY)] };

function renderOverview(history: DailyHistory) {
  window.__talosDemoToday = TODAY;
  const daily = fakeDailyPort({ load: vi.fn(async () => history) });
  const value = fakeContextValue({ adapters: fakeAdapters({ daily }), license: { status: "none" }, gate: buildGate(REPORT, { status: "none" }), scanState: { kind: "idle", last: REPORT } });
  const view = render(createElement(AppContext.Provider, { value }, createElement(WatchControllerContext.Provider, { value: { ...INERT_WATCH, state: fakeWatchState() } }, createElement(Overview))));
  return { ...view, value, daily };
}

describe("Overview daily card", () => {
  it("draws the card as the first child of the grid, before the score card, and Your week navigates to the week route", async () => {
    const { container, value } = renderOverview(CALM);
    await waitFor(() => expect(container.querySelector(".daily-card")).not.toBeNull());
    const grid = container.querySelector(".expert-grid") as HTMLElement;
    const card = container.querySelector("section.card.daily-card") as HTMLElement;
    const score = container.querySelector(".score-card") as HTMLElement;
    expect(grid.children[0]).toBe(card);
    expect(grid.children[1]).toBe(score);
    const summary = GRADE_SUMMARY[REPORT.score.grade ?? "fair"];
    expect(score.textContent).toContain(summary);
    expect(card.textContent).not.toContain(summary);
    fireEvent.click(card.querySelector("button.link-button") as HTMLButtonElement);
    expect(value.router.navigate).toHaveBeenCalledWith({ name: "week", returnTo: { name: "overview" } });
    expect(card.querySelector("span.daily-word")?.textContent).toBe(DAILY.word.calm);
  });

  it("is absent with an empty history: the grid starts at the score card", async () => {
    const { container, daily } = renderOverview({ version: 1, days: [] });
    await waitFor(() => expect(daily.load).toHaveBeenCalled());
    await waitFor(() => expect(container.querySelector(".score-card")).not.toBeNull());
    expect(container.querySelector(".daily-card")).toBeNull();
    const grid = container.querySelector(".expert-grid") as HTMLElement;
    expect(grid.children[0]?.classList.contains("score-card")).toBe(true);
  });
});
