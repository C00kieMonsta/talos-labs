// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import type { Checkup, GuidedPlan, RuleId, ScanReport } from "@talos/core";
import { DEV_MACHINE, MACOS_CATALOG, evaluate } from "@talos/core";
import { AppContext } from "../app/context";
import type { AppContextValue } from "../app/context";
import { AI_BADGES } from "../app/labels";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { EMPTY_BRIEF } from "../scan/machine";
import type { BriefSlot } from "../scan/machine";
import { DEFAULT_SETTINGS } from "../settings";
import { INERT_WATCH, WatchControllerContext } from "../watch/watch-controller";
import { EndScreen } from "./EndScreen";
import { END } from "./copy";
import { FishyContext, INERT_FISHY } from "./fishy/controller";

afterEach(cleanup);

const REPORT: ScanReport = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: "2026-10-16T10:00:00.000Z", os: "macos" });
const CHECKUP: Checkup = { summary: "Today's fixes closed the doors a stranger on the same network could have used.", stepLines: [] };
const GATE = { licensed: true, freeFixes: [], has: () => true, fixLocked: () => false, explainLocked: () => false, watchLocked: false };

function plan(overrides: Partial<GuidedPlan> = {}): GuidedPlan {
  return { reportId: "r1", freeFixes: [], steps: [], leftAlone: [], worthALook: [], technical: [], later: [], locked: [], accepted: [], unreadable: 0, ...overrides };
}

/** The end slot keyed as EndScreen keys it: the plan slot's key (or the reportId) plus the fixed ids. */
function endSlot(fixed: readonly RuleId[], planKey = "r1"): BriefSlot {
  return { key: `${planKey}|${fixed.join(",")}`, kind: "ready", value: CHECKUP, provider: "chatgpt", reason: null, fromFile: false };
}

function valueWith(end: BriefSlot | null, over: { aiEnabled?: boolean; report?: ScanReport | null } = {}): AppContextValue {
  const base = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: GATE, scanState: over.report === null ? { kind: "idle", last: null } : { kind: "ready", report: over.report ?? REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: { ...EMPTY_BRIEF, end } }, settings: { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, aiEnabled: over.aiEnabled ?? true } } });
  return { ...base, ai: { ...base.ai, availability: "available" } };
}

function tree(value: AppContextValue, p: GuidedPlan, fixed: readonly RuleId[]) {
  return createElement(AppContext.Provider, { value }, createElement(WatchControllerContext.Provider, { value: INERT_WATCH }, createElement(FishyContext.Provider, { value: INERT_FISHY }, createElement(EndScreen, { plan: p, fixed, onCheckAgain: vi.fn(), onNext: vi.fn() }))));
}

describe("EndScreen: the close", () => {
  it("asks for the end brief once with the fixed ids and the next rule, keyed on the fixed list, and refreshes once when the list changes", () => {
    const value = valueWith(null);
    const { rerender } = render(tree(value, plan({ later: ["TL-MAC-001"] }), ["TL-MAC-002"]));
    expect(value.scan.brief).toHaveBeenCalledTimes(1);
    const [moment, input, key] = (value.scan.brief as ReturnType<typeof vi.fn>).mock.calls[0] as [string, { moment: string; fixedRuleIds: RuleId[]; nextRuleId: RuleId | null; stepRuleIds: RuleId[] }, string];
    expect(moment).toBe("end");
    expect(input.moment).toBe("end");
    expect(input.fixedRuleIds).toEqual(["TL-MAC-002"]);
    expect(input.nextRuleId).toBe("TL-MAC-001");
    expect(input.stepRuleIds).toEqual([]);
    expect(key).toBe("r1|TL-MAC-002");
    rerender(tree(value, plan({ later: ["TL-MAC-001"] }), ["TL-MAC-002"]));
    expect(value.scan.brief).toHaveBeenCalledTimes(1);
    rerender(tree(value, plan(), ["TL-MAC-002", "TL-MAC-001"]));
    expect(value.scan.brief).toHaveBeenCalledTimes(2);
    expect((value.scan.brief as ReturnType<typeof vi.fn>).mock.calls[1]?.[2]).toBe("r1|TL-MAC-002,TL-MAC-001");
  });

  it("never asks without fixes, with AI off, or on a title that is not all done or safer", () => {
    const none = valueWith(null);
    render(tree(none, plan({ later: ["TL-MAC-001"] }), []));
    expect(none.scan.brief).not.toHaveBeenCalled();
    cleanup();
    const off = valueWith(null, { aiEnabled: false });
    render(tree(off, plan(), ["TL-MAC-002"]));
    expect(off.scan.brief).not.toHaveBeenCalled();
    cleanup();
    const unread = valueWith(null);
    render(tree(unread, plan({ unreadable: 40 }), []));
    expect(unread.scan.brief).not.toHaveBeenCalled();
  });

  it("draws the block under the next card and before the groups, with the badge, when the slot holds this fixed list", () => {
    const fixed: RuleId[] = ["TL-MAC-002"];
    const { container } = render(tree(valueWith(endSlot(fixed)), plan({ later: ["TL-MAC-001"], locked: ["TL-MAC-003"] }), fixed));
    const block = container.querySelector(".guided-summary div.guided-model.guided-end-brief") as HTMLElement;
    expect(block.querySelector(".model-text p")?.textContent).toBe(CHECKUP.summary);
    expect(block.querySelector("p.chat-badge")?.textContent).toBe(AI_BADGES.chatgpt);
    const card = container.querySelector(".guided-next-card") as HTMLElement;
    const group = container.querySelector(".guided-end-group:not(.guided-next)") as HTMLElement;
    expect(card.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(block.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelectorAll(".button-primary").length).toBe(1);
  });

  it("draws the block on the all-done end with no card and no group, and never without fixes or on a stale key", () => {
    const fixed: RuleId[] = ["TL-MAC-002"];
    const { container } = render(tree(valueWith(endSlot(fixed)), plan(), fixed));
    expect(container.querySelector("h1")?.textContent).toBe(END.allDone);
    expect(container.querySelector(".guided-next-card")).toBeNull();
    expect(container.querySelector(".guided-summary div.guided-model.guided-end-brief")).not.toBeNull();
    cleanup();
    const noFixes = render(tree(valueWith(endSlot([])), plan(), []));
    expect(noFixes.container.querySelector(".guided-model")).toBeNull();
    cleanup();
    const stale = render(tree(valueWith(endSlot(["TL-MAC-001"])), plan(), fixed));
    expect(stale.container.querySelector(".guided-model")).toBeNull();
  });
});
