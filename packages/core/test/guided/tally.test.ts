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
import { setAsideCount, tallyOf } from "../../src/guided/tally";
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
