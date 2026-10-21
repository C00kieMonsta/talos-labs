import { describe, expect, it } from "vitest";
import type { ScanReport } from "../../src/domain/report";
import { evaluate } from "../../src/engine/evaluate";
import { BATCH_MACHINE } from "../../src/fixtures/batch-machine";
import { DEV_MACHINE } from "../../src/fixtures/dev-machine";
import { EMPTY_GUIDED_MEMORY, type GuidedMemory } from "../../src/guided/memory";
import { buildGuidedPlan, convertedShowStep, planLocked, KEEP_ACCEPTED_THROUGH_PASS, LATER_ASK_COUNT, WATCH_EVERY_MS } from "../../src/guided/plan";
import type { ExplainerProfile } from "../../src/ports/explainer-port";
import { MACOS_CATALOG } from "../../src/rules/macos/index";
import { ctxFor, NOW } from "../helpers";

const PROFILE: ExplainerProfile = { role: "individual", technical: "low", handlesClientData: false, laptopLeavesHome: true };
const DEV = evaluate(DEV_MACHINE, MACOS_CATALOG, ctxFor(DEV_MACHINE));
const BATCH = evaluate(BATCH_MACHINE, MACOS_CATALOG, ctxFor(BATCH_MACHINE));
// The medium profile keeps 030 in the batch machine's batch, so it holds three rules.
const MEDIUM: ExplainerProfile = { ...PROFILE, technical: "medium" };
const LICENSED = { licensed: true };
const FREE = { licensed: false };

function daysFrom(now: string, days: number): string {
  return new Date(Date.parse(now) + days * 24 * 60 * 60 * 1000).toISOString();
}

function ids(memory: GuidedMemory, licensed = true): string[] {
  return buildGuidedPlan(DEV, licensed ? LICENSED : FREE, PROFILE, memory, NOW).steps.map((s) => s.id);
}

describe("buildGuidedPlan and memory", () => {
  it("a snoozed rule is absent and listed under later", () => {
    const memory = { ...EMPTY_GUIDED_MEMORY, snoozed: { "TL-MAC-001": daysFrom(NOW, 7) } };
    expect(ids(memory)).not.toContain("show:TL-MAC-001");
    expect(buildGuidedPlan(DEV, LICENSED, PROFILE, memory, NOW).later).toEqual(["TL-MAC-001"]);
  });

  it("an expired snooze is a step again", () => {
    const memory = { ...EMPTY_GUIDED_MEMORY, snoozed: { "TL-MAC-001": daysFrom(NOW, -1) } };
    expect(ids(memory)).toContain("show:TL-MAC-001");
  });

  it("a thrice-Latered rule is still a step once its snooze passes", () => {
    // The ask screen owns retirement now; the count alone never removes a step.
    expect(ids({ ...EMPTY_GUIDED_MEMORY, laterCount: { "TL-MAC-010": 3 } })).toContain("show:TL-MAC-010");
    expect(ids({ ...EMPTY_GUIDED_MEMORY, laterCount: { "TL-MAC-010": 2 } })).toContain("show:TL-MAC-010");
    expect(LATER_ASK_COUNT).toBe(3);
    expect(KEEP_ACCEPTED_THROUGH_PASS).toEqual(["TL-MAC-027", "TL-MAC-010"]);
  });

  it("a waiting rule is absent", () => {
    const memory = { ...EMPTY_GUIDED_MEMORY, waiting: { "TL-MAC-026": daysFrom(NOW, 1) } };
    expect(ids(memory)).not.toContain("show:TL-MAC-026");
  });

  it("a snoozed batch member shrinks the batch; one left converts to a single fix", () => {
    expect(buildGuidedPlan(BATCH, LICENSED, MEDIUM, EMPTY_GUIDED_MEMORY, NOW).steps[0]).toEqual({ id: "batch", kind: "batch", ruleIds: ["TL-MAC-013", "TL-MAC-030", "TL-MAC-032"] });
    const one = { ...EMPTY_GUIDED_MEMORY, snoozed: { "TL-MAC-030": daysFrom(NOW, 7) } };
    const plan = buildGuidedPlan(BATCH, LICENSED, MEDIUM, one, NOW);
    expect(plan.steps[0]).toEqual({ id: "batch", kind: "batch", ruleIds: ["TL-MAC-013", "TL-MAC-032"] });
    const two = { ...one, snoozed: { ...one.snoozed, "TL-MAC-013": daysFrom(NOW, 7) } };
    expect(buildGuidedPlan(BATCH, LICENSED, MEDIUM, two, NOW).steps[0]).toEqual({
      id: "fix:TL-MAC-032",
      kind: "fix",
      ruleId: "TL-MAC-032",
      choice: { kind: "none" },
      passphrase: false,
    });
  });

  it("permissionAskedAt within 30 days removes the permission step", () => {
    const recent = { ...EMPTY_GUIDED_MEMORY, permissionAskedAt: { full_disk_access: daysFrom(NOW, -29) } };
    expect(ids(recent)).not.toContain("permission:full_disk_access");
    const old = { ...EMPTY_GUIDED_MEMORY, permissionAskedAt: { full_disk_access: daysFrom(NOW, -31) } };
    expect(ids(old)).toContain("permission:full_disk_access");
  });
});

describe("buildGuidedPlan and accepted", () => {
  const AT = "2026-10-10T09:00:00.000Z";

  function accepted(...ruleIds: string[]): GuidedMemory {
    return { ...EMPTY_GUIDED_MEMORY, accepted: Object.fromEntries(ruleIds.map((id) => [id, AT])) };
  }

  it("an accepted rule is absent from steps and listed under accepted, not later", () => {
    const plan = buildGuidedPlan(DEV, LICENSED, PROFILE, accepted("TL-MAC-001"), NOW);
    expect(plan.steps.map((s) => s.id)).not.toContain("show:TL-MAC-001");
    expect(plan.accepted).toEqual(["TL-MAC-001"]);
    expect(plan.later).toEqual([]);
    expect(buildGuidedPlan(DEV, LICENSED, PROFILE, EMPTY_GUIDED_MEMORY, NOW).accepted).toEqual([]);
  });

  it("accepted wins over the left-alone set and the technical check", () => {
    const alone = buildGuidedPlan(DEV, LICENSED, PROFILE, accepted("TL-MAC-014"), NOW);
    expect(alone.accepted).toEqual(["TL-MAC-014"]);
    expect(alone.leftAlone).toEqual([]);
    const technical = buildGuidedPlan(DEV, LICENSED, PROFILE, accepted("TL-MAC-029"), NOW);
    expect(technical.accepted).toEqual(["TL-MAC-029"]);
    expect(technical.technical).toEqual([]);
  });

  it("an accepted batch member shrinks the batch; two leave a single fix", () => {
    const one = buildGuidedPlan(BATCH, LICENSED, MEDIUM, accepted("TL-MAC-030"), NOW);
    expect(one.steps[0]).toEqual({ id: "batch", kind: "batch", ruleIds: ["TL-MAC-013", "TL-MAC-032"] });
    const two = buildGuidedPlan(BATCH, LICENSED, MEDIUM, accepted("TL-MAC-030", "TL-MAC-013"), NOW);
    expect(two.steps[0]).toEqual({ id: "fix:TL-MAC-032", kind: "fix", ruleId: "TL-MAC-032", choice: { kind: "none" }, passphrase: false });
    expect(two.accepted).toEqual(["TL-MAC-013", "TL-MAC-030"]);
  });

  it("an accepted locked rule leaves lockedRuleIds but stays hidden; accepting all seven removes the paywall", () => {
    const one = buildGuidedPlan(DEV, FREE, PROFILE, accepted("TL-MAC-022"), NOW);
    expect(one.locked).toEqual(["TL-MAC-002", "TL-MAC-003", "TL-MAC-010", "TL-MAC-011", "TL-MAC-026", "TL-MAC-032"]);
    const paywall = one.steps.find((s) => s.kind === "paywall");
    expect(paywall?.kind === "paywall" && paywall.lockedRuleIds).toEqual(one.locked);
    expect(one.hidden).toContain("TL-MAC-022");
    const seven = ["TL-MAC-002", "TL-MAC-003", "TL-MAC-010", "TL-MAC-011", "TL-MAC-022", "TL-MAC-026", "TL-MAC-032"] as const;
    const all = buildGuidedPlan(DEV, FREE, PROFILE, accepted(...seven), NOW);
    expect(all.locked).toEqual([]);
    expect(all.steps.map((s) => s.id)).not.toContain("paywall");
    expect(all.accepted).toEqual([...seven]);
  });

  it("accepted lists only failing rules, in catalogue order", () => {
    // 004 passes and 017 is review on the dev machine; neither is listed.
    const plan = buildGuidedPlan(DEV, LICENSED, PROFILE, accepted("TL-MAC-010", "TL-MAC-004", "TL-MAC-017", "TL-MAC-001"), NOW);
    expect(plan.accepted).toEqual(["TL-MAC-001", "TL-MAC-010"]);
  });
});

describe("planLocked", () => {
  it("plans the unlocked rules by the same ordering", () => {
    // 011 is by hand, so it has no step.
    const steps = planLocked(BATCH, ["TL-MAC-022", "TL-MAC-032", "TL-MAC-011", "TL-MAC-026", "TL-MAC-013"], LICENSED, PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    expect(steps.map((s) => s.id)).toEqual(["batch", "show:TL-MAC-022", "show:TL-MAC-026"]);
    expect(steps[0]?.kind === "batch" && steps[0].ruleIds).toEqual(["TL-MAC-013", "TL-MAC-032"]);
  });

  it("ignores rules that are not failing or not eligible", () => {
    const memory = { ...EMPTY_GUIDED_MEMORY, snoozed: { "TL-MAC-026": daysFrom(NOW, 7) } };
    expect(planLocked(DEV, ["TL-MAC-026", "TL-MAC-015", "TL-MAC-014"], LICENSED, PROFILE, memory, NOW)).toEqual([]);
  });

  it("unlicensed, plans a critical rule as its show step and nothing else", () => {
    expect(planLocked(DEV, ["TL-MAC-001", "TL-MAC-002", "TL-MAC-026"], FREE, PROFILE, EMPTY_GUIDED_MEMORY, NOW).map((s) => s.id)).toEqual(["show:TL-MAC-001"]);
    expect(planLocked(DEV, ["TL-MAC-002", "TL-MAC-026"], FREE, PROFILE, EMPTY_GUIDED_MEMORY, NOW)).toEqual([]);
  });
});

describe("the free plan follows the live report", () => {
  function withPassing(report: ScanReport, ruleId: string): ScanReport {
    return {
      ...report,
      results: report.results.map((r) => (r.ruleId === ruleId ? { ...r, status: "pass", points: 0, evidence: [] } : r)),
      findings: report.findings.filter((f) => f.ruleId !== ruleId),
    };
  }

  it("a critical that starts failing after landing is a step on the rebuild; nothing else unlocks", () => {
    const landing = buildGuidedPlan(withPassing(DEV, "TL-MAC-001"), FREE, PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    expect(landing.steps.map((s) => s.id)).not.toContain("show:TL-MAC-001");
    const rebuilt = buildGuidedPlan(DEV, FREE, PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    expect(rebuilt.steps.map((s) => s.id)).toContain("show:TL-MAC-001");
    expect(rebuilt.steps.filter((s) => s.kind === "fix" || s.kind === "batch")).toEqual([]);
    expect(rebuilt.locked).toEqual(landing.locked);
  });
});

describe("convertedShowStep", () => {
  it("an in-app rule with a pane watches its recheck sections every 3 s", () => {
    expect(convertedShowStep("TL-MAC-013")).toEqual({
      id: "show:TL-MAC-013",
      kind: "show",
      ruleId: "TL-MAC-013",
      pane: "lock_screen",
      watch: ["screenLock"],
      watchEvery: WATCH_EVERY_MS,
      restart: false,
      question: null,
    });
  });

  it("a deep link keeps its own pane and watch; a manual rule and an unknown id give null", () => {
    const step = convertedShowStep("TL-MAC-010");
    expect(step?.kind === "show" && [step.pane, step.restart, step.watchEvery]).toEqual(["software_update", true, 10000]);
    expect(convertedShowStep("TL-MAC-028")).toBeNull();
    expect(convertedShowStep("TL-MAC-999")).toBeNull();
  });
});
