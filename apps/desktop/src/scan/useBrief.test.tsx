// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import type { ReactNode } from "react";
import { cleanup, renderHook } from "@testing-library/react";
import type { AiAvailability, Checkup } from "@talos/core";
import { DEV_MACHINE, MACOS_CATALOG, evaluate } from "@talos/core";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { DEFAULT_SETTINGS } from "../settings";
import { EMPTY_BRIEF } from "./machine";
import type { BriefSlot, BriefState, ScanState } from "./machine";
import { stepLineFor, useBrief } from "./useBrief";

afterEach(cleanup);

const REPORT = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: "2026-10-16T10:00:00.000Z", os: "macos" });
const CHECKUP: Checkup = { summary: "Your Mac goes out with you.", stepLines: [{ ruleId: "TL-MAC-001", line: "This one matters most." }] };
const READY: BriefSlot = { key: "k1", kind: "ready", value: CHECKUP, provider: "chatgpt", reason: null, fromFile: false };
const GATE = { licensed: true, freeFixes: [], has: () => true, fixLocked: () => false, explainLocked: () => false, watchLocked: false };

function mount(input: { brief?: Partial<BriefState>; availability?: AiAvailability | null; aiEnabled?: boolean; scan?: ScanState; moment?: "plan" | "end" | "daily" }) {
  const brief: BriefState = { ...EMPTY_BRIEF, ...input.brief };
  const scanState: ScanState = input.scan ?? { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief };
  const probe = vi.fn(async () => "available" as const);
  const base = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: GATE, scanState, settings: { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, aiEnabled: input.aiEnabled ?? true } } });
  const value = { ...base, ai: { ...base.ai, availability: input.availability === undefined ? "available" : input.availability, probe } };
  const wrapper = ({ children }: { children: ReactNode }) => createElement(AppContext.Provider, { value }, children);
  return { ...renderHook(() => useBrief(input.moment ?? "plan"), { wrapper }), probe };
}

describe("useBrief", () => {
  it("reads the slot's kind: ready with the value, the provider and the key; writing; failed", () => {
    expect(mount({ brief: { plan: READY } }).result.current).toEqual({ kind: "ready", value: CHECKUP, provider: "chatgpt", key: "k1" });
    expect(mount({ brief: { plan: { ...READY, kind: "writing", value: null } } }).result.current).toEqual({ kind: "writing" });
    expect(mount({ brief: { plan: { ...READY, kind: "failed", value: null, reason: "timeout" } } }).result.current).toEqual({ kind: "failed" });
    expect(mount({ brief: { daily: READY }, moment: "daily" }).result.current.kind).toBe("ready");
    expect(mount({ brief: { daily: READY }, moment: "end" }).result.current.kind).toBe("hidden");
  });

  it("is hidden when AI is off, the provider is not available, the slot is null or no report is held; a recheck keeps it", () => {
    expect(mount({ brief: { plan: READY }, aiEnabled: false }).result.current).toEqual({ kind: "hidden" });
    expect(mount({ brief: { plan: READY }, availability: "limit_reached" }).result.current).toEqual({ kind: "hidden" });
    expect(mount({}).result.current).toEqual({ kind: "hidden" });
    expect(mount({ scan: { kind: "idle", last: REPORT } }).result.current).toEqual({ kind: "hidden" });
    const rechecking: ScanState = { kind: "rechecking", report: REPORT, state: DEV_MACHINE, key: "firewall", explain: { kind: "off" }, watching: null, brief: { ...EMPTY_BRIEF, plan: READY } };
    expect(mount({ scan: rechecking }).result.current.kind).toBe("ready");
  });

  it("asks for the probe once when a slot exists before anything probed, and never with AI off", () => {
    const cold = mount({ brief: { plan: READY }, availability: null });
    expect(cold.result.current).toEqual({ kind: "hidden" });
    expect(cold.probe).toHaveBeenCalledTimes(1);
    expect(mount({ brief: { plan: READY }, availability: null, aiEnabled: false }).probe).not.toHaveBeenCalled();
    expect(mount({ availability: null }).probe).not.toHaveBeenCalled();
  });

  it("stepLineFor finds the line for a rule in a ready view and null otherwise", () => {
    const view = mount({ brief: { plan: READY } }).result.current;
    expect(stepLineFor(view, "TL-MAC-001")).toEqual({ ruleId: "TL-MAC-001", line: "This one matters most." });
    expect(stepLineFor(view, "TL-MAC-002")).toBeNull();
    expect(stepLineFor(view, null)).toBeNull();
    expect(stepLineFor({ kind: "writing" }, "TL-MAC-001")).toBeNull();
  });
});
