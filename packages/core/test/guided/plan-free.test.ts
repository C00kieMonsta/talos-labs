import { describe, expect, it, vi } from "vitest";
import { evaluate } from "../../src/engine/evaluate";
import { DEV_MACHINE } from "../../src/fixtures/dev-machine";
import { EMPTY_GUIDED_MEMORY } from "../../src/guided/memory";
import { buildGuidedPlan, planLocked, WATCH_EVERY_MS } from "../../src/guided/plan";
import { drawnIds, hiddenCount, tallyOf } from "../../src/guided/tally";
import type { ExplainerProfile } from "../../src/ports/explainer-port";
import { MACOS_CATALOG } from "../../src/rules/macos/index";
import { ctxFor, NOW } from "../helpers";

// 032 (in-app, pane airdrop), 011 (manual, no pane) and 029 (in-app, developer, no pane) read as critical (DESIGN-TIERS 5.2).
vi.mock("../../src/rules/macos/index", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/rules/macos/index")>();
  const critical = new Set(["TL-MAC-011", "TL-MAC-029", "TL-MAC-032"]);
  return { ...real, MACOS_CATALOG: { ...real.MACOS_CATALOG, rules: real.MACOS_CATALOG.rules.map((rule) => (critical.has(rule.id) ? { ...rule, severity: "critical" as const } : rule)) } };
});

const LOW: ExplainerProfile = { role: "individual", technical: "low", handlesClientData: false, laptopLeavesHome: true };
const DEV = evaluate(DEV_MACHINE, MACOS_CATALOG, ctxFor(DEV_MACHINE));

describe("the free plan with critical in-app rules", () => {
  it("plans a critical in-app rule with a pane as a show step watching its recheck sections", () => {
    const plan = buildGuidedPlan(DEV, { licensed: false }, LOW, EMPTY_GUIDED_MEMORY, NOW);
    const step = plan.steps.find((s) => s.kind === "show" && s.ruleId === "TL-MAC-032");
    expect(step?.kind === "show" && [step.pane, step.watch, step.watchEvery]).toEqual(["airdrop", ["remoteAccess"], WATCH_EVERY_MS]);
    expect(plan.steps.filter((s) => s.kind === "fix" || s.kind === "batch")).toEqual([]);
  });

  it("puts a critical in-app rule with no pane in manual beside the manual rule, and the tally draws both by name", () => {
    const plan = buildGuidedPlan(DEV, { licensed: false }, LOW, EMPTY_GUIDED_MEMORY, NOW);
    expect(plan.manual).toEqual(["TL-MAC-011", "TL-MAC-029"]);
    expect(plan.steps.some((s) => (s.kind === "show" || s.kind === "fix") && (s.ruleId === "TL-MAC-011" || s.ruleId === "TL-MAC-029"))).toBe(false);
    const tally = tallyOf(plan, DEV);
    expect(tally.toFix).toEqual(expect.arrayContaining(["TL-MAC-001", "TL-MAC-011", "TL-MAC-029", "TL-MAC-032"]));
    expect(drawnIds(tally.toFix, tally)).toEqual(["TL-MAC-001", "TL-MAC-011", "TL-MAC-029", "TL-MAC-032"]);
    expect(hiddenCount(tally.toFix, tally)).toBe(tally.toFix.length - 4);
    for (const id of ["TL-MAC-001", "TL-MAC-011", "TL-MAC-029", "TL-MAC-032"]) expect(tally.hidden).not.toContain(id);
  });

  it("never puts a critical developer rule in technical, at any level", () => {
    for (const licensed of [true, false]) {
      const plan = buildGuidedPlan(DEV, { licensed }, LOW, EMPTY_GUIDED_MEMORY, NOW);
      expect(plan.technical).not.toContain("TL-MAC-029");
    }
  });

  it("licensed, the same in-app rules are fixed in the app and only the manual rule stays by hand", () => {
    const plan = buildGuidedPlan(DEV, { licensed: true }, LOW, EMPTY_GUIDED_MEMORY, NOW);
    expect(plan.manual).toEqual(["TL-MAC-011"]);
    expect(plan.hidden).toEqual([]);
    const fixes = plan.steps.filter((s) => s.kind === "fix").map((s) => s.id);
    expect(fixes).toEqual(["fix:TL-MAC-032", "fix:TL-MAC-029:/Users/alice/.ssh/id_ed25519", "fix:TL-MAC-029:/Users/alice/.ssh/aws-eu-west-1.pem"]);
  });

  it("planLocked unlicensed gives the show step for 032 and nothing for the by-hand rules", () => {
    const steps = planLocked(DEV, ["TL-MAC-032", "TL-MAC-011", "TL-MAC-029", "TL-MAC-003"], { licensed: false }, LOW, EMPTY_GUIDED_MEMORY, NOW);
    expect(steps.map((s) => s.id)).toEqual(["show:TL-MAC-032"]);
  });
});
