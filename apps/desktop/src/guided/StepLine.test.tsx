// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import type { Checkup } from "@talos/core";
import { DEV_MACHINE, MACOS_CATALOG, evaluate } from "@talos/core";
import { AppContext } from "../app/context";
import type { AppContextValue } from "../app/context";
import { AI_BADGES } from "../app/labels";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { EMPTY_BRIEF } from "../scan/machine";
import type { BriefSlot } from "../scan/machine";
import { DEFAULT_SETTINGS } from "../settings";
import { StepLine } from "./StepLine";

afterEach(cleanup);

const REPORT = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: "2026-10-16T10:00:00.000Z", os: "macos" });
const CHECKUP: Checkup = { summary: "Your Mac goes out with you.", stepLines: [{ ruleId: "TL-MAC-002", line: "You work from cafés, so this is the one strangers on the same Wi-Fi can reach." }] };
const READY: BriefSlot = { key: "k1", kind: "ready", value: CHECKUP, provider: "claude_plan", reason: null, fromFile: false };
const GATE = { licensed: true, freeFixes: [], has: () => true, fixLocked: () => false, explainLocked: () => false, watchLocked: false };

function valueWith(plan: BriefSlot | null, aiEnabled = true): AppContextValue {
  const base = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: GATE, scanState: { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: { ...EMPTY_BRIEF, plan } }, settings: { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, aiEnabled } } });
  return { ...base, ai: { ...base.ai, availability: "available" } };
}

describe("StepLine", () => {
  it("draws the cached line for the rule as div.guided-model.guided-step-line with the badge, and nothing for a rule without one", () => {
    const { container } = render(createElement(AppContext.Provider, { value: valueWith(READY) }, createElement(StepLine, { ruleId: "TL-MAC-002" })));
    const block = container.querySelector("div.guided-model.guided-step-line");
    expect(block?.querySelector(".model-text p")?.textContent).toBe(CHECKUP.stepLines[0]?.line);
    expect(block?.querySelector("p.chat-badge")?.textContent).toBe(AI_BADGES.claude_plan);
    cleanup();
    const none = render(createElement(AppContext.Provider, { value: valueWith(READY) }, createElement(StepLine, { ruleId: "TL-MAC-001" })));
    expect(none.container.querySelector(".guided-model")).toBeNull();
  });

  it("captures the line at mount: one that lands while the step is on view waits for the next step", () => {
    const { container, rerender } = render(createElement(AppContext.Provider, { value: valueWith(null) }, createElement(StepLine, { ruleId: "TL-MAC-002" })));
    expect(container.querySelector(".guided-model")).toBeNull();
    rerender(createElement(AppContext.Provider, { value: valueWith(READY) }, createElement(StepLine, { ruleId: "TL-MAC-002" })));
    expect(container.querySelector(".guided-model")).toBeNull();
  });

  it("goes when the reading goes: AI switched off after the mount", () => {
    const { container, rerender } = render(createElement(AppContext.Provider, { value: valueWith(READY) }, createElement(StepLine, { ruleId: "TL-MAC-002" })));
    expect(container.querySelector(".guided-model")).not.toBeNull();
    rerender(createElement(AppContext.Provider, { value: valueWith(READY, false) }, createElement(StepLine, { ruleId: "TL-MAC-002" })));
    expect(container.querySelector(".guided-model")).toBeNull();
  });
});
