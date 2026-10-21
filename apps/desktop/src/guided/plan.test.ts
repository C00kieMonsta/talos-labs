import { describe, expect, it } from "vitest";
import type { GuidedPlan, GuidedStep, ScanReport } from "@talos/core";
import { BATCH_MACHINE, DEV_MACHINE, EMPTY_GUIDED_MEMORY, MACOS_CATALOG, buildGuidedPlan, evaluate } from "@talos/core";
import { mergePlan, planCounts, planText, ruleIdsOf, withoutAccepted } from "./plan";

const NOW = "2026-10-16T10:00:00.000Z";
const PROFILE = { role: "individual" as const, technical: "low" as const, handlesClientData: false, laptopLeavesHome: true };
const report: ScanReport = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" });

function plan(licensed: boolean): GuidedPlan {
  return buildGuidedPlan(report, { licensed }, PROFILE, EMPTY_GUIDED_MEMORY, NOW);
}

// The dev machine's plan has no batch; the batch machine's is [013, 032], and [013, 030, 032] at the medium level.
const batchReport: ScanReport = evaluate(BATCH_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" });
const MEDIUM = { ...PROFILE, technical: "medium" as const };

function batchPlan(profile: typeof PROFILE | typeof MEDIUM = PROFILE): GuidedPlan {
  return buildGuidedPlan(batchReport, { licensed: true }, profile, EMPTY_GUIDED_MEMORY, NOW);
}

describe("plan helpers", () => {
  it("counts rules, not steps, for the plan sentences", () => {
    // Unlicensed, the plan holds the disk's pane alone (DESIGN-TIERS 2.3).
    expect(planCounts(plan(false))).toEqual({ total: 1, forYou: 0, showWhere: 1 });
    expect(planText(plan(false), false)).toEqual({ title: "I found 1 thing to fix.", body: "I'll show you where." });
    expect(planText(plan(false), true).body).toBe("Same 1 thing as last time.");
    // Licensed: 032 in the app and six panes; 011 is fixed by hand and has no step.
    expect(planCounts(plan(true))).toEqual({ total: 7, forYou: 1, showWhere: 6 });
    expect(planText(plan(true), false).title).toBe("I found 7 things to fix.");
  });

  it("says what follows when only a permission or paywall step is left", () => {
    const only: GuidedPlan = { ...plan(false), steps: plan(false).steps.filter((s) => s.kind === "permission") };
    expect(planText(only, false).title).toBe("I found nothing to fix myself.");
  });

  it("keeps passed steps, merges fresh ones and appends extras without moving the person", () => {
    const old = batchPlan();
    const batch = old.steps[0] as Extract<GuidedStep, { kind: "batch" }>;
    expect(batch.kind).toBe("batch");
    const extra: GuidedStep = { id: "show:TL-MAC-013", kind: "show", ruleId: "TL-MAC-013", pane: "lock_screen", watch: ["screenLock"], watchEvery: 3000, restart: false, question: null };
    const merged = mergePlan({ old, index: 1, pinCurrent: false, fresh: old, report: batchReport, extras: [extra], leftAlone: new Set(["TL-MAC-022"]) });
    expect(merged.steps[0]).toBe(batch);
    expect(merged.steps.map((s) => s.id)).not.toContain("show:TL-MAC-022");
    expect(merged.steps[merged.steps.length - 1]).toEqual(extra);
    expect(merged.leftAlone).toContain("TL-MAC-022");
  });

  it("drops an extra step and a left-alone rule the person chose to leave, so neither is proposed or listed twice", () => {
    const old = plan(true);
    const extra: GuidedStep = { id: "show:TL-MAC-002", kind: "show", ruleId: "TL-MAC-002", pane: "firewall", watch: ["firewall"], watchEvery: 3000, restart: false, question: null };
    const fresh: GuidedPlan = { ...old, accepted: ["TL-MAC-002", "TL-MAC-022"], steps: old.steps.filter((s) => !ruleIdsOf(s).includes("TL-MAC-002")) };
    const merged = mergePlan({ old, index: 0, pinCurrent: false, fresh, report, extras: [extra], leftAlone: new Set(["TL-MAC-022", "TL-MAC-014"]) });
    expect(merged.steps.map((s) => s.id)).not.toContain("show:TL-MAC-002");
    expect(merged.leftAlone).not.toContain("TL-MAC-022");
    expect(merged.leftAlone).toContain("TL-MAC-014");
    expect(merged.accepted).toEqual(["TL-MAC-002", "TL-MAC-022"]);
  });

  it("withoutAccepted shrinks a batch, converts one left to a single fix, and drops a step whose rule is accepted", () => {
    const batch = batchPlan(MEDIUM).steps[0] as Extract<GuidedStep, { kind: "batch" }>;
    expect(batch.ruleIds).toEqual(["TL-MAC-013", "TL-MAC-030", "TL-MAC-032"]);
    expect(withoutAccepted(batch, [])).toBe(batch);
    expect(withoutAccepted(batch, ["TL-MAC-030"])).toEqual({ ...batch, ruleIds: ["TL-MAC-013", "TL-MAC-032"] });
    expect(withoutAccepted(batch, ["TL-MAC-030", "TL-MAC-032"])).toMatchObject({ id: "fix:TL-MAC-013", kind: "fix", ruleId: "TL-MAC-013" });
    expect(withoutAccepted(batch, ["TL-MAC-013", "TL-MAC-030", "TL-MAC-032"])).toBeNull();
    const show: GuidedStep = { id: "show:TL-MAC-001", kind: "show", ruleId: "TL-MAC-001", pane: "filevault", watch: ["diskEncryption"], watchEvery: 3000, restart: false, question: null };
    expect(withoutAccepted(show, ["TL-MAC-001"])).toBeNull();
    expect(withoutAccepted(show, ["TL-MAC-002"])).toBe(show);
    const paywall: GuidedStep = { id: "paywall", kind: "paywall", lockedRuleIds: ["TL-MAC-022"] };
    expect(withoutAccepted(paywall, ["TL-MAC-022"])).toBe(paywall);
  });

  it("drops a batch extra whose one unaccepted rule was already passed under the re-keyed single fix id", () => {
    const base = batchPlan(MEDIUM);
    const single: GuidedStep = { id: "fix:TL-MAC-013", kind: "fix", ruleId: "TL-MAC-013", choice: { kind: "none" }, passphrase: false };
    const old: GuidedPlan = { ...base, steps: [single, ...base.steps.filter((s) => s.id !== "batch")] };
    const fresh: GuidedPlan = { ...base, accepted: ["TL-MAC-022"], steps: base.steps.filter((s) => !ruleIdsOf(s).includes("TL-MAC-022")) };
    const batch: GuidedStep = { id: "batch", kind: "batch", ruleIds: ["TL-MAC-022", "TL-MAC-013"] };
    const merged = mergePlan({ old, index: 1, pinCurrent: false, fresh, report: batchReport, extras: [batch], leftAlone: new Set() });
    expect(merged.steps.filter((s) => s.id === "fix:TL-MAC-013")).toEqual([single]);
    // The fresh plan's own batch stays, shrunk past the passed rule; the extra is not appended as a second fix:TL-MAC-013.
    expect(merged.steps.find((s) => s.id === "batch")).toMatchObject({ ruleIds: ["TL-MAC-030", "TL-MAC-032"] });
    expect(merged.steps.filter((s) => s.kind === "batch")).toHaveLength(1);
    // A passed paywall keeps its id and loses the accepted rule, so "Unlock" at the end lists only what is still proposed.
    const paywall: GuidedStep = { id: "paywall", kind: "paywall", lockedRuleIds: ["TL-MAC-022", "TL-MAC-026"] };
    const walked: GuidedPlan = { ...base, steps: [paywall] };
    const refreshed = mergePlan({ old: walked, index: 1, pinCurrent: false, fresh, report: batchReport, extras: [], leftAlone: new Set() });
    expect(refreshed.steps[0]).toEqual({ ...paywall, lockedRuleIds: ["TL-MAC-026"] });
  });

  it("turns a batch left with one rule into a single fix step", () => {
    const old = batchPlan();
    const extras: GuidedStep[] = [{ id: "show:TL-MAC-032", kind: "show", ruleId: "TL-MAC-032", pane: "airdrop", watch: ["remoteAccess"], watchEvery: 3000, restart: false, question: null }];
    const merged = mergePlan({ old, index: 0, pinCurrent: false, fresh: old, report: batchReport, extras, leftAlone: new Set() });
    const first = merged.steps[0];
    expect(first?.kind).toBe("fix");
    expect(ruleIdsOf(first as GuidedStep)).toEqual(["TL-MAC-013"]);
  });
});
