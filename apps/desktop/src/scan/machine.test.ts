import { describe, expect, it } from "vitest";
import type { Explanation, Prioritisation, RuleId, ScanReport, SystemState } from "@talos/core";
import { DEV_MACHINE, HARDENED, SECTION_KEYS } from "@talos/core";
import type { Checkup } from "@talos/core";
import { BRIEF_CAPS, briefCallAllowed, explainFrom, heldState, initialScanState, lastReport, reduce, replaceSection, survivingExplanations, survivingPriority, survivingStepLines } from "./machine";
import { EMPTY_BRIEF } from "./machine";
import { fakeBatchPlan } from "../app/testing";
import type { BriefState, ScanState } from "./machine";

function fakeReport(id: string): ScanReport {
  const sections = {} as Record<(typeof SECTION_KEYS)[number], { status: "ok" }>;
  for (const key of SECTION_KEYS) sections[key] = { status: "ok" };
  return {
    schemaVersion: 1,
    reportId: id,
    scannedAt: "2026-10-15T10:00:00.000Z",
    collectedAt: DEV_MACHINE.collectedAt,
    coreVersion: "0.1.0",
    catalogVersion: "0.1.0",
    cisEdition: "test",
    platform: DEV_MACHINE.host,
    sections,
    score: {
      value: 38,
      grade: "at_risk",
      deducted: 62,
      cappedByCritical: false,
      complete: false,
      counts: { pass: 17, fail: 9, review: 3, unknown: 1, not_applicable: 1 },
    },
    results: [],
    findings: [],
  };
}

const REPORT_A = fakeReport("a");
const REPORT_B = fakeReport("b");
const STARTED = "2026-10-15T10:00:00.000Z";

function collecting(): ScanState {
  return reduce(initialScanState, { type: "scan_started", startedAt: STARTED });
}

function ready(state: SystemState = DEV_MACHINE, report: ScanReport = REPORT_A): ScanState {
  const evaluating = reduce(collecting(), { type: "collected", state });
  return reduce(reduce(evaluating, { type: "evaluated", report }), { type: "presented" });
}

const EMPTY = { byRule: {}, order: null, priority: null };

const EXPLANATION: Explanation = {
  ruleId: "TL-MAC-001",
  whyItMattersForYou: "why",
  whatCouldHappen: "what",
  urgency: "today",
};

describe("scan reducer", () => {
  it("starts idle with no last report", () => {
    expect(initialScanState).toEqual({ kind: "idle", last: null });
  });

  it("idle: last_loaded stores the report; ignored elsewhere", () => {
    expect(reduce(initialScanState, { type: "last_loaded", report: REPORT_A })).toEqual({ kind: "idle", last: REPORT_A });
    const busy = collecting();
    expect(reduce(busy, { type: "last_loaded", report: REPORT_A })).toBe(busy);
  });

  it("keeps the last completed report visible while a replacement check runs", () => {
    const initial = reduce(initialScanState, { type: "last_loaded", report: REPORT_A });
    const collecting = reduce(initial, { type: "scan_started", startedAt: STARTED });
    expect(lastReport(collecting)).toBe(REPORT_A);
    const evaluating = reduce(collecting, { type: "collected", state: DEV_MACHINE });
    expect(lastReport(evaluating)).toBe(REPORT_A);
    const presenting = reduce(evaluating, { type: "evaluated", report: REPORT_B });
    expect(lastReport(presenting)).toBe(REPORT_A);
    expect(reduce(presenting, { type: "presentation_cancelled" })).toEqual({ kind: "idle", last: REPORT_A });
  });

  it("idle -> collecting on scan_started with every section pending", () => {
    const state = collecting();
    expect(state.kind).toBe("collecting");
    if (state.kind !== "collecting") return;
    expect(state.startedAt).toBe(STARTED);
    expect(Object.keys(state.sections).sort()).toEqual([...SECTION_KEYS].sort());
    expect(Object.values(state.sections).every((s) => s === "pending")).toBe(true);
  });

  it("collecting: section_progress tracks started, ok and unavailable areas", () => {
    let state = collecting();
    state = reduce(state, { type: "section_progress", key: "firewall", status: "started" });
    expect(state.kind === "collecting" && state.sections.firewall).toBe("started");
    state = reduce(state, { type: "section_progress", key: "firewall", status: "ok" });
    state = reduce(state, { type: "section_progress", key: "browsers", status: "unavailable" });
    expect(state.kind).toBe("collecting");
    if (state.kind !== "collecting") return;
    expect(state.sections.firewall).toBe("ok");
    expect(state.sections.browsers).toBe("unavailable");
    expect(state.sections.ssh).toBe("pending");
  });

  it("section_progress outside collecting is ignored", () => {
    const state = ready();
    expect(reduce(state, { type: "section_progress", key: "firewall", status: "ok" })).toBe(state);
  });

  it("collecting -> evaluating on collected", () => {
    const state = reduce(collecting(), { type: "collected", state: DEV_MACHINE });
    expect(state).toEqual({ kind: "evaluating", state: DEV_MACHINE, previous: null });
  });

  it("evaluating -> presenting -> ready with explain off and no fix or watch", () => {
    const state = ready();
    expect(state).toEqual({ kind: "ready", report: REPORT_A, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF });
  });

  it("collecting -> failed on collect_failed and keeps the last report", () => {
    const state = reduce(collecting(), { type: "collect_failed", error: "collector_crashed", last: REPORT_A });
    expect(state).toEqual({ kind: "failed", error: "collector_crashed", last: REPORT_A });
  });

  it("cancel: collecting -> failed with cancelled", () => {
    const state = reduce(collecting(), { type: "collect_failed", error: "cancelled", last: null });
    expect(state).toEqual({ kind: "failed", error: "cancelled", last: null });
  });

  it("collect_failed outside collecting is ignored", () => {
    const state = ready();
    expect(reduce(state, { type: "collect_failed", error: "timeout", last: null })).toBe(state);
  });

  it("ready -> collecting on rescan", () => {
    const state = reduce(ready(), { type: "scan_started", startedAt: STARTED });
    expect(state.kind).toBe("collecting");
  });

  it("failed -> collecting on rescan", () => {
    const failed = reduce(collecting(), { type: "collect_failed", error: "cancelled", last: REPORT_A });
    const state = reduce(failed, { type: "scan_started", startedAt: STARTED });
    expect(state.kind).toBe("collecting");
  });

  it("scan_started is ignored while collecting or evaluating", () => {
    const c = collecting();
    expect(reduce(c, { type: "scan_started", startedAt: STARTED })).toBe(c);
    const e = reduce(c, { type: "collected", state: DEV_MACHINE });
    expect(reduce(e, { type: "scan_started", startedAt: STARTED })).toBe(e);
  });

  it("rechecking -> collecting on rescan, so a hung recheck cannot block a new scan", () => {
    const r = reduce(ready(), { type: "recheck_started", key: "firewall" });
    const state = reduce(r, { type: "scan_started", startedAt: STARTED });
    expect(state.kind).toBe("collecting");
    expect(reduce(state, { type: "recheck_done", state: DEV_MACHINE, report: REPORT_B, byRule: {} })).toBe(state);
    expect(reduce(state, { type: "recheck_failed", byRule: {}, order: null })).toBe(state);
  });

  it("a rescan remembers the ready state it interrupts, and a cancel goes back to it", () => {
    const before = reduce(ready(), { type: "explain_ready", byRule: { "TL-MAC-001": EXPLANATION }, order: ["TL-MAC-001"] });
    const collecting = reduce(before, { type: "scan_started", startedAt: STARTED });
    expect(collecting.kind === "collecting" && collecting.previous).toEqual(before);
    const back = reduce(collecting, { type: "collect_failed", error: "cancelled", last: REPORT_A });
    expect(back).toEqual(before);
    expect(heldState(back)).toBe(DEV_MACHINE);
  });

  it("a cancelled rescan drops an explanation that was still running", () => {
    const running = reduce(ready(), { type: "explain_started", target: "TL-MAC-001" });
    const collecting = reduce(running, { type: "scan_started", startedAt: STARTED });
    const back = reduce(collecting, { type: "collect_failed", error: "cancelled", last: REPORT_A });
    expect(back.kind === "ready" && back.explain).toEqual({ kind: "off" });
  });

  it("a rescan started during a recheck goes back to the pre-recheck report when cancelled", () => {
    const rechecking = reduce(ready(), { type: "recheck_started", key: "firewall" });
    const collecting = reduce(rechecking, { type: "scan_started", startedAt: STARTED });
    const back = reduce(collecting, { type: "collect_failed", error: "cancelled", last: REPORT_A });
    expect(back).toEqual({ kind: "ready", report: REPORT_A, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF });
  });

  it("only a cancel goes back; any other failure of a rescan still lands in failed", () => {
    const collecting = reduce(ready(), { type: "scan_started", startedAt: STARTED });
    for (const error of ["timeout", "collector_crashed", "schema_mismatch"] as const) {
      expect(reduce(collecting, { type: "collect_failed", error, last: REPORT_A })).toEqual({ kind: "failed", error, last: REPORT_A });
    }
  });

  it("a cancel with nothing to go back to lands in failed", () => {
    const fromIdle = reduce({ kind: "idle", last: REPORT_A }, { type: "scan_started", startedAt: STARTED });
    expect(fromIdle.kind === "collecting" && fromIdle.previous).toBeNull();
    expect(reduce(fromIdle, { type: "collect_failed", error: "cancelled", last: REPORT_A })).toEqual({ kind: "failed", error: "cancelled", last: REPORT_A });
  });

  it("failed -> idle on failure_dismissed, keeping the last report; ignored elsewhere", () => {
    const failed = reduce(collecting(), { type: "collect_failed", error: "cancelled", last: REPORT_A });
    expect(reduce(failed, { type: "failure_dismissed" })).toEqual({ kind: "idle", last: REPORT_A });
    const none = reduce(collecting(), { type: "collect_failed", error: "timeout", last: null });
    expect(reduce(none, { type: "failure_dismissed" })).toEqual({ kind: "idle", last: null });
    const r = ready();
    expect(reduce(r, { type: "failure_dismissed" })).toBe(r);
  });

  it("ready -> rechecking on recheck_started, keeping report and state", () => {
    const state = reduce(ready(), { type: "recheck_started", key: "firewall" });
    expect(state).toEqual({ kind: "rechecking", report: REPORT_A, state: DEV_MACHINE, key: "firewall", explain: { kind: "off" }, watching: null, brief: EMPTY_BRIEF });
  });

  it("recheck_started keeps an explanation on screen and drops one still running", () => {
    const shown = reduce(ready(), { type: "explain_ready", byRule: { "TL-MAC-001": EXPLANATION }, order: null });
    const rechecking = reduce(shown, { type: "recheck_started", key: "firewall" });
    expect(rechecking.kind === "rechecking" && rechecking.explain).toEqual({ kind: "ready", byRule: { "TL-MAC-001": EXPLANATION }, order: null, priority: null });
    const running = reduce(ready(), { type: "explain_started", target: "TL-MAC-001" });
    const r2 = reduce(running, { type: "recheck_started", key: "firewall" });
    expect(r2.kind === "rechecking" && r2.explain).toEqual({ kind: "off" });
  });

  it("recheck_started outside ready is ignored", () => {
    const c = collecting();
    expect(reduce(c, { type: "recheck_started", key: "firewall" })).toBe(c);
  });

  it("rechecking -> ready on recheck_done with the new state and report", () => {
    const rechecking = reduce(ready(), { type: "recheck_started", key: "firewall" });
    const next = replaceSection(DEV_MACHINE, "firewall", HARDENED.sections.firewall);
    const state = reduce(rechecking, { type: "recheck_done", state: next, report: REPORT_B, byRule: {} });
    expect(state).toEqual({
      kind: "ready",
      report: REPORT_B,
      state: next,
      explain: { kind: "off" },
      lastRecheck: { key: "firewall", at: REPORT_B.scannedAt },
      fixing: null,
      watching: null,
      brief: EMPTY_BRIEF,
    });
  });

  it("rechecking -> ready on recheck_failed with the previous report and no recheck record", () => {
    const rechecking = reduce(ready(), { type: "recheck_started", key: "firewall" });
    const state = reduce(rechecking, { type: "recheck_failed", byRule: {}, order: null });
    expect(state).toEqual({ kind: "ready", report: REPORT_A, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF });
  });

  it("recheck_failed hands back the explanations and order, since the report did not change", () => {
    const rechecking = reduce(ready(), { type: "recheck_started", key: "firewall" });
    const order: RuleId[] = ["TL-MAC-001"];
    const state = reduce(rechecking, { type: "recheck_failed", byRule: { "TL-MAC-001": EXPLANATION }, order });
    expect(state.kind === "ready" && state.explain).toEqual({ kind: "ready", byRule: { "TL-MAC-001": EXPLANATION }, order, priority: null });
  });

  it("a rescan drops the recheck record", () => {
    const rechecking = reduce(ready(), { type: "recheck_started", key: "firewall" });
    let state = reduce(rechecking, { type: "recheck_done", state: DEV_MACHINE, report: REPORT_B, byRule: {} });
    expect(state.kind === "ready" && state.lastRecheck).not.toBeNull();
    state = reduce(state, { type: "scan_started", startedAt: STARTED });
    state = reduce(state, { type: "collected", state: DEV_MACHINE });
    state = reduce(state, { type: "evaluated", report: REPORT_A });
    state = reduce(state, { type: "presented" });
    expect(state.kind === "ready" && state.lastRecheck).toBeNull();
  });

  it("recheck_done outside rechecking is ignored", () => {
    const state = ready();
    expect(reduce(state, { type: "recheck_done", state: DEV_MACHINE, report: REPORT_B, byRule: {} })).toBe(state);
  });

  it("replaceSection swaps one section and leaves the rest", () => {
    const next = replaceSection(DEV_MACHINE, "firewall", HARDENED.sections.firewall);
    expect(next.sections.firewall).toBe(HARDENED.sections.firewall);
    expect(next.sections.ssh).toBe(DEV_MACHINE.sections.ssh);
    expect(next.host).toBe(DEV_MACHINE.host);
    expect(DEV_MACHINE.sections.firewall).not.toBe(HARDENED.sections.firewall);
  });

  it("explain: ready -> running -> ready with byRule and order", () => {
    let state = reduce(ready(), { type: "explain_started", target: "TL-MAC-001" });
    // toMatchObject: the running state may carry an empty `queued` list (the Explain queue, 2026-10-18).
    expect(state.kind === "ready" && state.explain).toMatchObject({ kind: "running", target: "TL-MAC-001", partial: null, from: EMPTY });
    const order: RuleId[] = ["TL-MAC-001", "TL-MAC-002"];
    state = reduce(state, { type: "explain_ready", byRule: { "TL-MAC-001": EXPLANATION }, order });
    expect(state.kind === "ready" && state.explain).toEqual({
      kind: "ready",
      byRule: { "TL-MAC-001": EXPLANATION },
      order,
      priority: null,
    });
    expect(state.kind === "ready" && state.report).toBe(REPORT_A);
  });

  it("explain: prioritise target and failure", () => {
    let state = reduce(ready(), { type: "explain_started", target: "prioritise" });
    expect(state.kind === "ready" && state.explain).toMatchObject({ kind: "running", target: "prioritise", partial: null, from: EMPTY });
    state = reduce(state, { type: "explain_failed", reason: "no_api_key", target: "prioritise", byRule: {}, order: null });
    expect(state.kind === "ready" && state.explain).toEqual({
      kind: "failed",
      reason: "no_api_key",
      target: "prioritise",
      byRule: {},
      order: null,
      priority: null,
    });
  });

  it("explain_failed keeps the explanations and order already shown", () => {
    const order: RuleId[] = ["TL-MAC-001"];
    let state = reduce(ready(), { type: "explain_ready", byRule: { "TL-MAC-001": EXPLANATION }, order });
    state = reduce(state, { type: "explain_started", target: "TL-MAC-002" });
    state = reduce(state, { type: "explain_failed", reason: "timeout", target: "TL-MAC-002", byRule: { "TL-MAC-001": EXPLANATION }, order });
    expect(state.kind === "ready" && state.explain).toEqual({
      kind: "failed",
      reason: "timeout",
      target: "TL-MAC-002",
      byRule: { "TL-MAC-001": EXPLANATION },
      order,
      priority: null,
    });
  });

  it("explain actions outside ready are ignored", () => {
    const c = collecting();
    expect(reduce(c, { type: "explain_started", target: "prioritise" })).toBe(c);
    expect(reduce(c, { type: "explain_ready", byRule: {}, order: null })).toBe(c);
    expect(reduce(c, { type: "explain_failed", reason: "unknown", target: "prioritise", byRule: {}, order: null })).toBe(c);
  });

  it("a recheck keeps the explanations the hook says survive and always drops the order", () => {
    let state = reduce(ready(), { type: "explain_ready", byRule: { "TL-MAC-001": EXPLANATION }, order: ["TL-MAC-001"] });
    state = reduce(state, { type: "recheck_started", key: "firewall" });
    state = reduce(state, { type: "recheck_done", state: DEV_MACHINE, report: REPORT_B, byRule: { "TL-MAC-001": EXPLANATION } });
    expect(state.kind === "ready" && state.explain).toEqual({ kind: "ready", byRule: { "TL-MAC-001": EXPLANATION }, order: null, priority: null });
    state = reduce(state, { type: "recheck_started", key: "diskEncryption" });
    state = reduce(state, { type: "recheck_done", state: DEV_MACHINE, report: REPORT_B, byRule: {} });
    expect(state.kind === "ready" && state.explain).toEqual({ kind: "off" });
  });

  it("explainFrom is off only when nothing is cached", () => {
    expect(explainFrom({}, null)).toEqual({ kind: "off" });
    expect(explainFrom({ "TL-MAC-001": EXPLANATION }, null)).toEqual({ kind: "ready", byRule: { "TL-MAC-001": EXPLANATION }, order: null, priority: null });
    expect(explainFrom({}, ["TL-MAC-001"])).toEqual({ kind: "ready", byRule: {}, order: ["TL-MAC-001"], priority: null });
  });

  it("survivingExplanations drops rules that depend on the rechecked section or left the report", () => {
    const finding = (ruleId: RuleId, requires: readonly (typeof SECTION_KEYS)[number][]) => ({
      ruleId,
      title: "t",
      headline: "h",
      severity: "high" as const,
      category: "network" as const,
      cis: null,
      requires,
      status: "fail" as const,
      evidence: [],
      unknownReason: null,
      points: 8,
      explanation: "x",
      guided: { headline: "Fix this", why: "It matters.", verb: "Fix it for me", done: "Done. Fixed.", where: null },
      fix: { summary: "x", settingsPath: null, settingsPane: null, commands: [], steps: [], verify: null, effort: "two_minutes" as const, sideEffects: "none" as const, apply: { kind: "manual" as const, watch: [], watchEvery: 0, reveal: null } },
    });
    const report: ScanReport = { ...REPORT_A, findings: [finding("TL-MAC-001", ["diskEncryption"]), finding("TL-MAC-002", ["firewall"])] };
    const other: Explanation = { ...EXPLANATION, ruleId: "TL-MAC-002" };
    const gone: Explanation = { ...EXPLANATION, ruleId: "TL-MAC-004" };
    const byRule = { "TL-MAC-001": EXPLANATION, "TL-MAC-002": other, "TL-MAC-004": gone };
    expect(survivingExplanations(byRule, report, "firewall")).toEqual({ "TL-MAC-001": EXPLANATION });
    expect(survivingExplanations(byRule, report, "ssh")).toEqual({ "TL-MAC-001": EXPLANATION, "TL-MAC-002": other });
  });

  it("lastReport and heldState read every kind", () => {
    expect(lastReport(initialScanState)).toBeNull();
    expect(lastReport({ kind: "idle", last: REPORT_A })).toBe(REPORT_A);
    expect(lastReport(collecting())).toBeNull();
    expect(lastReport(reduce(collecting(), { type: "collected", state: DEV_MACHINE }))).toBeNull();
    expect(lastReport(ready())).toBe(REPORT_A);
    expect(lastReport(reduce(ready(), { type: "recheck_started", key: "ssh" }))).toBe(REPORT_A);
    expect(lastReport({ kind: "failed", error: "cancelled", last: REPORT_B })).toBe(REPORT_B);
    expect(heldState(ready())).toBe(DEV_MACHINE);
    expect(heldState(initialScanState)).toBeNull();
  });
});

/* AI presence region (DESIGN-AI-PRESENCE section 7, "Desktop reducer"): the brief slice. */
describe("scan reducer: the brief", () => {
  const CHECKUP: Checkup = { summary: "Your Mac goes out with you.", stepLines: [{ ruleId: "TL-MAC-001", line: "This is the one that matters most." }, { ruleId: "TL-MAC-002", line: "The quick one." }] };
  const briefOf = (state: ScanState): BriefState => (state.kind === "ready" || state.kind === "rechecking" ? state.brief : EMPTY_BRIEF);
  const started = (state: ScanState, moment: "plan" | "end" | "daily", key: string) => reduce(state, { type: "brief_started", moment, key, provider: "chatgpt" });

  it("brief_started, brief_ready and brief_failed on each moment, counting the call", () => {
    for (const moment of ["plan", "end", "daily"] as const) {
      const writing = started(ready(), moment, "k1");
      expect(briefOf(writing)[moment]).toEqual({ key: "k1", kind: "writing", value: null, provider: "chatgpt", reason: null, fromFile: false });
      expect(briefOf(writing).calls[moment]).toBe(1);
      const done = reduce(writing, { type: "brief_ready", moment, key: "k1", value: CHECKUP, provider: "chatgpt", fromFile: false });
      expect(briefOf(done)[moment]).toEqual({ key: "k1", kind: "ready", value: CHECKUP, provider: "chatgpt", reason: null, fromFile: false });
      const failed = reduce(writing, { type: "brief_failed", moment, key: "k1", reason: "limit_reached" });
      expect(briefOf(failed)[moment]).toEqual({ key: "k1", kind: "failed", value: null, provider: "chatgpt", reason: "limit_reached", fromFile: false });
    }
  });

  it("a brief_ready or brief_failed with a stale key is ignored while another key writes; a file-served slot needs no call", () => {
    const writing = started(ready(), "plan", "k2");
    expect(reduce(writing, { type: "brief_ready", moment: "plan", key: "k1", value: CHECKUP, provider: "chatgpt", fromFile: false })).toBe(writing);
    expect(reduce(writing, { type: "brief_failed", moment: "plan", key: "k1", reason: "timeout" })).toBe(writing);
    const fromFile = reduce(ready(), { type: "brief_ready", moment: "plan", key: "k1", value: CHECKUP, provider: "chatgpt", fromFile: true });
    expect(briefOf(fromFile).plan?.fromFile).toBe(true);
    expect(briefOf(fromFile).calls.plan).toBe(0);
  });

  it("recheck_done filters the step lines by section; recheck_failed, fix_done, batch_done and watch_tick carry the brief", () => {
    const report = { ...REPORT_B, findings: [{ ruleId: "TL-MAC-001", requires: ["diskEncryption"] }, { ruleId: "TL-MAC-002", requires: ["firewall"] }] as never };
    const withPlan = reduce(ready(), { type: "brief_ready", moment: "plan", key: "k1", value: CHECKUP, provider: "chatgpt", fromFile: false });
    const rechecking = reduce(withPlan, { type: "recheck_started", key: "firewall" });
    expect(briefOf(rechecking).plan?.value).toEqual(CHECKUP);
    const done = reduce(rechecking, { type: "recheck_done", state: DEV_MACHINE, report, byRule: {} });
    expect(briefOf(done).plan?.value?.stepLines).toEqual([{ ruleId: "TL-MAC-001", line: "This is the one that matters most." }]);
    const failed = reduce(rechecking, { type: "recheck_failed", byRule: {}, order: null });
    expect(briefOf(failed)).toEqual(briefOf(withPlan));
    const watching = reduce(withPlan, { type: "watch_started", ruleId: "TL-MAC-001", sections: ["firewall"], everyMs: 3000, startedAt: STARTED });
    expect(briefOf(reduce(watching, { type: "watch_tick", state: DEV_MACHINE, report: REPORT_B, at: STARTED, byRule: {} }))).toEqual(briefOf(withPlan));
    expect(survivingStepLines(CHECKUP.stepLines, report, "diskEncryption")).toEqual([{ ruleId: "TL-MAC-002", line: "The quick one." }]);
  });

  it("presented resets the brief; brief_cleared empties the slots in ready and during a recheck but keeps the call counter", () => {
    const withPlan = reduce(started(ready(), "plan", "k1"), { type: "brief_ready", moment: "plan", key: "k1", value: CHECKUP, provider: "chatgpt", fromFile: false });
    const spent = { plan: 1, end: 0, daily: 0 };
    expect(briefOf(reduce(withPlan, { type: "brief_cleared" }))).toEqual({ ...EMPTY_BRIEF, calls: spent });
    const rechecking = reduce(withPlan, { type: "recheck_started", key: "firewall" });
    expect(briefOf(reduce(rechecking, { type: "brief_cleared" }))).toEqual({ ...EMPTY_BRIEF, calls: spent });
    const rescanned = reduce(reduce(reduce(withPlan, { type: "scan_started", startedAt: STARTED }), { type: "collected", state: DEV_MACHINE }), { type: "evaluated", report: REPORT_B });
    expect(briefOf(reduce(rescanned, { type: "presented" }))).toEqual(EMPTY_BRIEF);
  });

  it("briefCallAllowed caps plan at 1, daily at 1, end at 2 and the total at 4", () => {
    expect(BRIEF_CAPS).toEqual({ plan: 1, end: 2, daily: 1, total: 4 });
    expect(briefCallAllowed(EMPTY_BRIEF, "plan")).toBe(true);
    expect(briefCallAllowed({ ...EMPTY_BRIEF, calls: { plan: 1, end: 0, daily: 0 } }, "plan")).toBe(false);
    expect(briefCallAllowed({ ...EMPTY_BRIEF, calls: { plan: 0, end: 1, daily: 0 } }, "end")).toBe(true);
    expect(briefCallAllowed({ ...EMPTY_BRIEF, calls: { plan: 0, end: 2, daily: 0 } }, "end")).toBe(false);
    expect(briefCallAllowed({ ...EMPTY_BRIEF, calls: { plan: 1, end: 2, daily: 0 } }, "daily")).toBe(true);
    expect(briefCallAllowed({ ...EMPTY_BRIEF, calls: { plan: 1, end: 2, daily: 1 } }, "end")).toBe(false);
    let state = ready();
    for (const [moment, key] of [["plan", "p"], ["daily", "d"], ["end", "e1"], ["end", "e2"]] as const) state = started(state, moment, key);
    expect(briefOf(state).calls).toEqual({ plan: 1, end: 2, daily: 1 });
    expect(briefCallAllowed(briefOf(state), "end")).toBe(false);
  });
});

/* Busy slots and "later" (2026-10-18): the Explain queue on the running slot (meeting point 3, `queued` optional on the type). */
describe("scan reducer: the Explain queue", () => {
  const queued = (state: ScanState): readonly string[] => (state.kind === "ready" && state.explain.kind === "running" ? (state.explain.queued ?? []) : []);
  const running = () => reduce(ready(), { type: "explain_started", target: "TL-MAC-001" });

  it("explain_queued appends targets in tap order and explain_dequeued removes one; the running target and partial are untouched", () => {
    let state = reduce(running(), { type: "explain_queued", target: "TL-MAC-002" });
    state = reduce(state, { type: "explain_queued", target: "TL-MAC-010" });
    expect(queued(state)).toEqual(["TL-MAC-002", "TL-MAC-010"]);
    expect(state.kind === "ready" && state.explain).toMatchObject({ kind: "running", target: "TL-MAC-001", partial: null });
    state = reduce(state, { type: "explain_partial", target: "TL-MAC-001", partial: { whyItMattersForYou: "Anyone" } });
    expect(queued(state)).toEqual(["TL-MAC-002", "TL-MAC-010"]);
    state = reduce(state, { type: "explain_dequeued", target: "TL-MAC-002" });
    expect(queued(state)).toEqual(["TL-MAC-010"]);
    expect(queued(reduce(state, { type: "explain_dequeued", target: "TL-MAC-026" }))).toEqual(["TL-MAC-010"]);
  });

  it("a queue event outside a running slot changes nothing", () => {
    const r = ready();
    expect(reduce(r, { type: "explain_queued", target: "TL-MAC-002" })).toBe(r);
    const c = collecting();
    expect(reduce(c, { type: "explain_queued", target: "TL-MAC-002" })).toBe(c);
  });

  it("the queue is gone once the slot settles, on a section recheck, a rescan and a new landing", () => {
    const withQueue = reduce(running(), { type: "explain_queued", target: "TL-MAC-002" });
    const settled = reduce(withQueue, { type: "explain_ready", byRule: { "TL-MAC-001": EXPLANATION }, order: null });
    expect(settled.kind === "ready" && settled.explain.kind).toBe("ready");
    expect(queued(settled)).toEqual([]);
    const failed = reduce(withQueue, { type: "explain_failed", reason: "timeout", target: "TL-MAC-001", byRule: {}, order: null });
    expect(failed.kind === "ready" && failed.explain.kind).toBe("failed");
    const cancelled = reduce(withQueue, { type: "explain_cancelled" });
    expect(cancelled.kind === "ready" && cancelled.explain).toEqual({ kind: "off" });
    const rechecking = reduce(withQueue, { type: "recheck_started", key: "firewall" });
    expect(rechecking.kind === "rechecking" && rechecking.explain).toEqual({ kind: "off" });
    const rescanned = reduce(withQueue, { type: "scan_started", startedAt: STARTED });
    expect(rescanned.kind === "collecting" && rescanned.previous?.explain).toEqual({ kind: "off" });
    const landed = reduce(reduce(reduce(rescanned, { type: "collected", state: DEV_MACHINE }), { type: "evaluated", report: REPORT_B }), { type: "presented" });
    expect(landed.kind === "ready" && landed.explain).toEqual({ kind: "off" });
  });
});

/* AI presence moment 5: the suggested order survives a recheck for the rules it did not touch. */
describe("survivingPriority", () => {
  type Key = (typeof SECTION_KEYS)[number];
  const finding = (ruleId: RuleId, requires: readonly Key[], status: "fail" | "review" | "unknown" = "fail") => ({
    ruleId,
    title: "t",
    headline: "h",
    severity: "high" as const,
    category: "network" as const,
    cis: null,
    requires,
    status,
    evidence: [],
    unknownReason: null,
    points: 8,
    explanation: "x",
    guided: { headline: "Fix this", why: "It matters.", verb: "Fix it for me", done: "Done. Fixed.", where: null },
    fix: { summary: "x", settingsPath: null, settingsPane: null, commands: [], steps: [], verify: null, effort: "two_minutes" as const, sideEffects: "none" as const, apply: { kind: "manual" as const, watch: [], watchEvery: 0, reveal: null } },
  });
  const priority: Prioritisation = {
    order: ["TL-MAC-002", "TL-MAC-001", "TL-MAC-003"],
    reasons: [
      { ruleId: "TL-MAC-002", reason: "Two first." },
      { ruleId: "TL-MAC-001", reason: "One second." },
      { ruleId: "TL-MAC-003", reason: "Three third." },
    ],
    startWith: ["TL-MAC-002", "TL-MAC-001"],
  };
  const order: RuleId[] = ["TL-MAC-002", "TL-MAC-001", "TL-MAC-003", "TL-MAC-004"];

  it("keeps an untouched rule's rank and reason and drops a touched one", () => {
    const report: ScanReport = {
      ...REPORT_A,
      findings: [finding("TL-MAC-001", ["diskEncryption"]), finding("TL-MAC-002", ["firewall"]), finding("TL-MAC-003", ["ssh"]), finding("TL-MAC-004", ["fileSharing"])],
    };
    const kept = survivingPriority(order, priority, report, ["firewall"]);
    // 002 depends on the re-read section, so it loses its rank and goes to the end with the omitted findings.
    expect(kept.order).toEqual(["TL-MAC-001", "TL-MAC-003", "TL-MAC-004", "TL-MAC-002"]);
    expect(kept.priority).toEqual({
      order: ["TL-MAC-001", "TL-MAC-003"],
      reasons: [
        { ruleId: "TL-MAC-001", reason: "One second." },
        { ruleId: "TL-MAC-003", reason: "Three third." },
      ],
      startWith: ["TL-MAC-001"],
    });
  });

  it("drops a fixed rule and appends a new failing rule from the touched section", () => {
    const report: ScanReport = {
      ...REPORT_A,
      findings: [finding("TL-MAC-001", ["diskEncryption"]), finding("TL-MAC-003", ["ssh"]), finding("TL-MAC-009", ["firewall"]), finding("TL-MAC-010", ["firewall"], "unknown")],
    };
    const kept = survivingPriority(order, priority, report, ["firewall"]);
    expect(kept.order).toEqual(["TL-MAC-001", "TL-MAC-003", "TL-MAC-009"]);
    expect(kept.priority?.order).toEqual(["TL-MAC-001", "TL-MAC-003"]);
    expect(kept.priority?.startWith).toEqual(["TL-MAC-001"]);
  });

  it("gives null when no model id survives, or when there was no order", () => {
    const report: ScanReport = { ...REPORT_A, findings: [finding("TL-MAC-001", ["firewall"]), finding("TL-MAC-004", ["fileSharing"])] };
    expect(survivingPriority(order, priority, report, ["firewall"])).toEqual({ order: null, priority: null });
    expect(survivingPriority(null, null, report, ["firewall"])).toEqual({ order: null, priority: null });
  });

  it("recheck_done, fix_done, batch_done and watch_tick carry the kept order", () => {
    const kept = { order: ["TL-MAC-001"] as RuleId[], priority: { order: ["TL-MAC-001"] as RuleId[], reasons: [], startWith: [] } };
    const rechecking = reduce(ready(), { type: "recheck_started", key: "ssh" });
    const done = reduce(rechecking, { type: "recheck_done", state: DEV_MACHINE, report: REPORT_B, byRule: {}, ...kept });
    expect(done.kind === "ready" && done.explain).toEqual({ kind: "ready", byRule: {}, ...kept });
    const plan = { planId: "p", ruleId: "TL-MAC-001" as RuleId, lines: [], needsPassphrase: false, recheck: [], reversible: null, previous: null, expiresAt: "" };
    const fixing = reduce(ready(), { type: "fix_previewed", plan });
    const fixed = reduce(fixing, { type: "fix_done", state: DEV_MACHINE, report: REPORT_B, result: "pass", byRule: {}, ...kept });
    expect(fixed.kind === "ready" && fixed.explain).toEqual({ kind: "ready", byRule: {}, ...kept });
    const watching = reduce(ready(), { type: "watch_started", ruleId: "TL-MAC-001", sections: ["ssh"], everyMs: 1000, startedAt: STARTED });
    const ticked = reduce(watching, { type: "watch_tick", state: DEV_MACHINE, report: REPORT_B, at: STARTED, byRule: {}, ...kept });
    expect(ticked.kind === "ready" && ticked.explain).toEqual({ kind: "ready", byRule: {}, ...kept });
    const batching = reduce(ready(), { type: "batch_previewed", plan: fakeBatchPlan() });
    const outcome = { ok: true, items: [], error: null };
    const batched = reduce(batching, { type: "batch_done", state: DEV_MACHINE, report: REPORT_B, outcome, byRule: {}, verdicts: {}, ...kept });
    expect(batched.kind === "ready" && batched.explain).toEqual({ kind: "ready", byRule: {}, ...kept });
    // Without the fields the order is dropped, as before.
    const plain = reduce(watching, { type: "watch_tick", state: DEV_MACHINE, report: REPORT_B, at: STARTED, byRule: {} });
    expect(plain.kind === "ready" && plain.explain).toEqual({ kind: "off" });
  });
});
