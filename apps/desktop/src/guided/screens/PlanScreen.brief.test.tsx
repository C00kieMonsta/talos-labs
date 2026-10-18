// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import type { Checkup, GuidedPlan } from "@talos/core";
import { DEV_MACHINE, EMPTY_GUIDED_MEMORY, MACOS_CATALOG, buildGuidedPlan, evaluate } from "@talos/core";
import { AppContext } from "../../app/context";
import type { AppContextValue } from "../../app/context";
import { AI_BADGES } from "../../app/labels";
import { fakeAdapters, fakeContextValue, fakeDailyPort } from "../../app/testing";
import { EMPTY_BRIEF } from "../../scan/machine";
import type { BriefSlot } from "../../scan/machine";
import { DEFAULT_SETTINGS } from "../../settings";
import { INERT_WATCH, WatchControllerContext } from "../../watch/watch-controller";
import { PlanScreen } from "./PlanScreen";

afterEach(cleanup);

const NOW = "2026-10-17T10:00:00.000Z";
const REPORT = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" });
const GATE = { licensed: true, freeFixes: [], has: () => true, fixLocked: () => false, explainLocked: () => false, watchLocked: false };
const PLAN: GuidedPlan = buildGuidedPlan(REPORT, { freeFixes: [], licensed: true }, DEFAULT_SETTINGS.profile, EMPTY_GUIDED_MEMORY, NOW);
const CHECKUP: Checkup = { summary: "Your Mac goes out with you and its disk is not locked, so a lost bag means lost photos.", stepLines: [] };
const READY: BriefSlot = { key: "k1", kind: "ready", value: CHECKUP, provider: "chatgpt", reason: null, fromFile: false };

function valueWith(plan: BriefSlot | null, over: { availability?: "available" | null; aiEnabled?: boolean } = {}): AppContextValue {
  const daily = fakeDailyPort({ load: vi.fn(async () => ({ version: 1 as const, days: [] })) });
  const base = fakeContextValue({ adapters: fakeAdapters({ daily }), license: { status: "none" }, gate: GATE, scanState: { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: { ...EMPTY_BRIEF, plan } }, settings: { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, aiEnabled: over.aiEnabled ?? true } } });
  return { ...base, ai: { ...base.ai, availability: over.availability === undefined ? "available" : over.availability } };
}

function tree(value: AppContextValue) {
  return createElement(AppContext.Provider, { value }, createElement(WatchControllerContext.Provider, { value: INERT_WATCH }, createElement(PlanScreen, { plan: PLAN, listOpen: false, same: false, progress: { done: 0, of: PLAN.steps.length }, onGo: vi.fn(), onToggleList: vi.fn() })));
}

describe("PlanScreen: the reading", () => {
  it("draws the block below the link with the badge when ready, with one primary and one link on the screen", () => {
    const { container } = render(tree(valueWith(READY)));
    const block = container.querySelector("div.guided-model.guided-plan-brief") as HTMLElement;
    expect(block.querySelector(".model-text p")?.textContent).toBe(CHECKUP.summary);
    expect(block.querySelector("p.chat-badge")?.textContent).toBe(AI_BADGES.chatgpt);
    const primary = container.querySelector(".button-primary") as HTMLElement;
    const link = container.querySelector(".guided-link") as HTMLElement;
    expect(primary.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(link.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelectorAll(".button-primary").length).toBe(1);
    expect(container.querySelectorAll(".guided-link").length).toBe(1);
    expect(block.querySelector("button")).toBeNull();
  });

  it("draws nothing in writing, failed and hidden, and a null summary", () => {
    for (const value of [valueWith({ ...READY, kind: "writing", value: null }), valueWith({ ...READY, kind: "failed", value: null, reason: "limit_reached" }), valueWith(null), valueWith(READY, { availability: null }), valueWith(READY, { aiEnabled: false }), valueWith({ ...READY, value: { summary: null, stepLines: [] } })]) {
      const { container } = render(tree(value));
      expect(container.querySelector(".guided-model")).toBeNull();
      expect(container.querySelectorAll(".button-primary").length).toBe(1);
      cleanup();
    }
  });

  it("may appear while mounted: the block lands when the slot turns ready", () => {
    const { container, rerender } = render(tree(valueWith({ ...READY, kind: "writing", value: null })));
    expect(container.querySelector(".guided-model")).toBeNull();
    rerender(tree(valueWith(READY)));
    expect(container.querySelector("div.guided-model.guided-plan-brief")).not.toBeNull();
  });
});
