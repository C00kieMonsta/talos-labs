// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, render, waitFor } from "@testing-library/react";
import type { Checkup, DailyHistory } from "@talos/core";
import { DEV_MACHINE, MACOS_CATALOG, calmRow, evaluate } from "@talos/core";
import { AppContext } from "../app/context";
import type { AppContextValue } from "../app/context";
import { AI_BADGES } from "../app/labels";
import { fakeAdapters, fakeContextValue, fakeDailyPort } from "../app/testing";
import { EMPTY_BRIEF } from "../scan/machine";
import type { BriefSlot } from "../scan/machine";
import { INERT_WATCH, WatchControllerContext } from "../watch/watch-controller";
import { Overview } from "./Overview";

afterEach(() => {
  cleanup();
  delete window.__talosDemoToday;
});

const NOW = "2026-10-17T10:00:00.000Z";
const TODAY = "2026-10-17";
const REPORT = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" });
const CHECKUP: Checkup = { summary: "The thing you fixed closes the door most attacks on a home network try first.", stepLines: [] };
const GATE = { licensed: true, freeFixes: [], has: () => true, fixLocked: () => false, explainLocked: () => false, watchLocked: false };
const WEEK: DailyHistory = { version: 1, days: [calmRow("2026-10-15"), calmRow("2026-10-16"), calmRow(TODAY, { fixedByApp: 1 })] };

function slot(key: string): BriefSlot {
  return { key, kind: "ready", value: CHECKUP, provider: "apple", reason: null, fromFile: true };
}

function renderOverview(daily: BriefSlot | null): ReturnType<typeof render> {
  window.__talosDemoToday = TODAY;
  const port = fakeDailyPort({ load: vi.fn(async () => WEEK) });
  const base = fakeContextValue({ adapters: fakeAdapters({ daily: port }), license: { status: "none" }, gate: GATE, scanState: { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: { ...EMPTY_BRIEF, daily } } });
  const value: AppContextValue = { ...base, ai: { ...base.ai, availability: "available" } };
  return render(createElement(AppContext.Provider, { value }, createElement(WatchControllerContext.Provider, { value: INERT_WATCH }, createElement(Overview))));
}

describe("Overview: the day's paragraph", () => {
  it("draws the paragraph inside the daily card, under everything authored, with the badge, when the slot holds today", async () => {
    const { container } = renderOverview(slot(TODAY));
    await waitFor(() => expect(container.querySelector(".daily-card .daily-model div.guided-model.daily-brief")).not.toBeNull());
    const block = container.querySelector(".daily-model .guided-model") as HTMLElement;
    expect(block.querySelector(".model-text p")?.textContent).toBe(CHECKUP.summary);
    expect(block.querySelector("p.chat-badge")?.textContent).toBe(AI_BADGES.apple);
    const bars = container.querySelector(".daily-card .daily-week") as HTMLElement;
    expect(bars.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector(".daily-word-line .guided-model")).toBeNull();
    expect(container.querySelectorAll(".guided-model").length).toBe(1);
  });

  it("draws nothing on another day's key or with no slot", async () => {
    const stale = renderOverview(slot("2026-10-16"));
    await waitFor(() => expect(stale.container.querySelector(".daily-card")).not.toBeNull());
    expect(stale.container.querySelector(".guided-model")).toBeNull();
    cleanup();
    const none = renderOverview(null);
    await waitFor(() => expect(none.container.querySelector(".daily-card")).not.toBeNull());
    expect(none.container.querySelector(".guided-model")).toBeNull();
  });
});
