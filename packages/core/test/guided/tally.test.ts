import { describe, expect, it } from "vitest";
import type { RuleId } from "../../src/domain/finding";
import type { ScanReport } from "../../src/domain/report";
import { evaluate } from "../../src/engine/evaluate";
import { ALL_UNAVAILABLE } from "../../src/fixtures/all-unavailable";
import { DEV_MACHINE } from "../../src/fixtures/dev-machine";
import { FRESH_INSTALL } from "../../src/fixtures/fresh-install";
import { HARDENED } from "../../src/fixtures/hardened";
import { EMPTY_GUIDED_MEMORY, type GuidedMemory } from "../../src/guided/memory";
import { buildGuidedPlan } from "../../src/guided/plan";
import { bySeverity, setAsideCount, tallyOf } from "../../src/guided/tally";
import { freeFixRuleIds } from "../../src/license/entitled";
import type { ExplainerProfile } from "../../src/ports/explainer-port";
import { MACOS_CATALOG } from "../../src/rules/macos/index";
import { ctxFor, NOW } from "../helpers";

const LOW: ExplainerProfile = { role: "individual", technical: "low", handlesClientData: false, laptopLeavesHome: true };
const HIGH: ExplainerProfile = { ...LOW, technical: "high" };
const LATER = "2099-01-01T00:00:00.000Z";

const REPORTS: ReadonlyArray<readonly [string, ScanReport]> = [DEV_MACHINE, FRESH_INSTALL, HARDENED, ALL_UNAVAILABLE].map(
  (state, i) => [["dev-machine", "fresh-install", "hardened", "all-unavailable"][i] ?? "", evaluate(state, MACOS_CATALOG, ctxFor(state))] as const,
);

function failingIds(report: ScanReport): RuleId[] {
  return report.results.filter((r) => r.status === "fail").map((r) => r.ruleId);
}

function memoryWith(report: ScanReport): GuidedMemory {
  // Put off the first failing item, accept the second, so every group can be reached.
  const [first, second] = failingIds(report);
  return {
    ...EMPTY_GUIDED_MEMORY,
    snoozed: first === undefined ? {} : { [first]: LATER },
    accepted: second === undefined ? {} : { [second]: NOW },
  };
}

describe("tallyOf: every failing item is counted once", () => {
  for (const [name, report] of REPORTS) {
    for (const licensed of [true, false]) {
      for (const [label, profile, memory] of [
        ["no memory, low", LOW, EMPTY_GUIDED_MEMORY],
        ["no memory, high", HIGH, EMPTY_GUIDED_MEMORY],
        ["put off and accepted", LOW, memoryWith(report)],
      ] as const) {
        it(`${name}, ${licensed ? "licensed" : "unlicensed"}, ${label}`, () => {
          const plan = buildGuidedPlan(report, { freeFixes: freeFixRuleIds(report), licensed }, profile, memory, NOW);
          const tally = tallyOf(plan, report);
          const aside = Object.values(tally.setAside).flat();
          // Disjoint groups whose union is exactly the failing set, and the score agrees.
          expect([...tally.toFix, ...aside].sort()).toEqual([...failingIds(report)].sort());
          expect(new Set([...tally.toFix, ...aside]).size).toBe(tally.toFix.length + aside.length);
          expect(tally.toFix.length + setAsideCount(tally)).toBe(report.score.counts.fail);
          expect(tally.failing).toEqual(failingIds(report));
        });
      }
    }
  }
});

describe("tallyOf: the owner's state", () => {
  it("one row on the panel while three others are set aside, all still failing", () => {
    const report = REPORTS.find(([name]) => name === "fresh-install")?.[1];
    if (report === undefined) throw new Error("fixture missing");
    const memory: GuidedMemory = {
      ...EMPTY_GUIDED_MEMORY,
      snoozed: { "TL-MAC-001": LATER, "TL-MAC-002": LATER },
      accepted: { "TL-MAC-003": NOW },
    };
    const plan = buildGuidedPlan(report, { freeFixes: freeFixRuleIds(report), licensed: true }, LOW, memory, NOW);
    const tally = tallyOf(plan, report);
    expect(tally.setAside.later).toEqual(expect.arrayContaining(["TL-MAC-001", "TL-MAC-002"]));
    expect(tally.setAside.accepted).toContain("TL-MAC-003");
    for (const id of ["TL-MAC-001", "TL-MAC-002", "TL-MAC-003"]) expect(tally.toFix).not.toContain(id);
    expect(tally.toFix.length + setAsideCount(tally)).toBe(report.score.counts.fail);
  });

  it("names a set-aside critical item as holding the grade only while the score is capped", () => {
    for (const [, report] of REPORTS) {
      const plan = buildGuidedPlan(report, { freeFixes: freeFixRuleIds(report), licensed: true }, LOW, memoryWith(report), NOW);
      const tally = tallyOf(plan, report);
      if (!report.score.cappedByCritical) expect(tally.capHeldBy).toEqual([]);
      for (const id of tally.capHeldBy) {
        expect(Object.values(tally.setAside).flat()).toContain(id);
        expect(MACOS_CATALOG.rules.find((r) => r.id === id)?.severity).toBe("critical");
      }
    }
  });
});

function reportOf(name: string): ScanReport {
  const report = REPORTS.find(([n]) => n === name)?.[1];
  if (report === undefined) throw new Error(`fixture ${name} missing`);
  return report;
}

/** The rule ids of the plan's batch, fix and show steps, in step order, each once. */
function stepRuleIds(plan: ReturnType<typeof buildGuidedPlan>): RuleId[] {
  const ids: RuleId[] = [];
  for (const step of plan.steps) {
    const own = step.kind === "batch" ? step.ruleIds : step.kind === "fix" || step.kind === "show" ? [step.ruleId] : [];
    for (const id of own) if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

describe("tallyOf: memory, locks and order", () => {
  it("puts a rule the watcher is still waiting on under later", () => {
    const report = reportOf("fresh-install");
    const plan1 = buildGuidedPlan(report, { freeFixes: freeFixRuleIds(report), licensed: true }, LOW, EMPTY_GUIDED_MEMORY, NOW);
    const [waited] = tallyOf(plan1, report).toFix;
    if (waited === undefined) throw new Error("no rule to wait on");
    const memory: GuidedMemory = { ...EMPTY_GUIDED_MEMORY, waiting: { [waited]: LATER } };
    const tally = tallyOf(buildGuidedPlan(report, { freeFixes: freeFixRuleIds(report), licensed: true }, LOW, memory, NOW), report);
    expect(tally.setAside.later).toContain(waited);
    expect(tally.toFix).not.toContain(waited);
    expect(tally.toFix.length + setAsideCount(tally)).toBe(report.score.counts.fail);
  });

  it("puts the locked rules last, after the step rules, each part most severe first, when unlicensed", () => {
    for (const name of ["dev-machine", "fresh-install"]) {
      const report = reportOf(name);
      const plan = buildGuidedPlan(report, { freeFixes: freeFixRuleIds(report), licensed: false }, LOW, EMPTY_GUIDED_MEMORY, NOW);
      expect(plan.locked.length).toBeGreaterThan(0);
      const tally = tallyOf(plan, report);
      expect(tally.toFix).toEqual([...bySeverity(stepRuleIds(plan)), ...bySeverity(plan.locked)]);
      expect(tally.toFix.slice(-plan.locked.length)).toEqual(bySeverity(plan.locked));
    }
  });

  it("orders the step rules then the locked rules most severe first for every fixture, licence and profile", () => {
    for (const [, report] of REPORTS) {
      for (const licensed of [true, false]) {
        for (const profile of [LOW, HIGH]) {
          const plan = buildGuidedPlan(report, { freeFixes: freeFixRuleIds(report), licensed }, profile, memoryWith(report), NOW);
          expect(tallyOf(plan, report).toFix).toEqual([...bySeverity(stepRuleIds(plan)), ...bySeverity(plan.locked)]);
        }
      }
    }
  });

  it("counts no rule for the permission or paywall steps", () => {
    const report = reportOf("dev-machine");
    const plan = buildGuidedPlan(report, { freeFixes: freeFixRuleIds(report), licensed: false }, LOW, EMPTY_GUIDED_MEMORY, NOW);
    const permission = plan.steps.find((step) => step.kind === "permission");
    expect(permission).toBeDefined();
    const tally = tallyOf(plan, report);
    if (permission?.kind === "permission") for (const id of permission.unlocks) expect(tally.toFix).not.toContain(id);
    expect(new Set(tally.toFix).size).toBe(tally.toFix.length);
    expect(tally.toFix.length + setAsideCount(tally)).toBe(report.score.counts.fail);
  });

  it("moves the landing plan's locked rules into the steps once licensed, with no lock left", () => {
    const report = reportOf("dev-machine");
    const landing = buildGuidedPlan(report, { freeFixes: freeFixRuleIds(report), licensed: false }, LOW, EMPTY_GUIDED_MEMORY, NOW);
    const licensed = buildGuidedPlan(report, { freeFixes: landing.freeFixes, licensed: true }, LOW, EMPTY_GUIDED_MEMORY, NOW);
    expect(licensed.locked).toEqual([]);
    const tally = tallyOf(licensed, report);
    expect([...tally.toFix].sort()).toEqual([...tallyOf(landing, report).toFix].sort());
    expect(tally.toFix).toEqual(bySeverity(stepRuleIds(licensed)));
  });

  it("keeps the frozen free fixes when a free rule passes on a recheck, and promotes no fourth rule", () => {
    const report1 = reportOf("dev-machine");
    const plan1 = buildGuidedPlan(report1, { freeFixes: freeFixRuleIds(report1), licensed: false }, LOW, EMPTY_GUIDED_MEMORY, NOW);
    const [fixedId] = stepRuleIds(plan1);
    if (fixedId === undefined) throw new Error("no free step");
    const report2: ScanReport = {
      ...report1,
      results: report1.results.map((result) => (result.ruleId === fixedId ? { ...result, status: "pass" as const } : result)),
    };
    const plan2 = buildGuidedPlan(report2, { freeFixes: plan1.freeFixes, licensed: false }, LOW, EMPTY_GUIDED_MEMORY, NOW);
    const tally = tallyOf(plan2, report2);
    const aside = Object.values(tally.setAside).flat();
    expect([...tally.toFix, ...aside].sort()).toEqual([...failingIds(report2)].sort());
    expect(tally.toFix).not.toContain(fixedId);
    // The steps only shrink: no rule outside the landing steps joins them.
    for (const id of stepRuleIds(plan2)) expect(stepRuleIds(plan1)).toContain(id);
    expect(plan2.locked).toEqual(plan1.locked);
  });
});

describe("tallyOf: one order with the home panel", () => {
  it("puts a critical item first even when the plan runs the batch first (the dev machine's disk)", () => {
    const report = reportOf("dev-machine");
    const plan = buildGuidedPlan(report, { freeFixes: freeFixRuleIds(report), licensed: true }, LOW, EMPTY_GUIDED_MEMORY, NOW);
    const [first] = tallyOf(plan, report).toFix;
    expect(MACOS_CATALOG.rules.find((r) => r.id === first)?.severity).toBe("critical");
  });
});
