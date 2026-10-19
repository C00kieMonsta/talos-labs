import type { RuleId } from "../domain/finding";
import type { ScanReport } from "../domain/report";
import { MACOS_CATALOG } from "../rules/macos/index";
import type { GuidedPlan } from "./plan";

/** Why a failing item is not on the home panel's list. */
export type SetAsideReason = "later" | "accepted" | "leftAlone" | "technical";

/**
 * One count for every surface (the owner's report of 2026-10-19): toFix is what the panel lists,
 * setAside is every other failing item grouped by why; together they are every failing item.
 */
export interface Tally {
  /** The panel's rows: the rules of the plan's batch, fix and show steps, then the locked rules. */
  readonly toFix: readonly RuleId[];
  readonly setAside: Readonly<Record<SetAsideReason, readonly RuleId[]>>;
  /** Every rule whose result is fail; toFix plus every setAside group equals it. */
  readonly failing: readonly RuleId[];
  /** The critical failing rules that are set aside while the score is capped by a critical; empty otherwise. */
  readonly capHeldBy: readonly RuleId[];
}

const SEVERITY = new Map(MACOS_CATALOG.rules.map((rule) => [rule.id, rule.severity]));

/** Builds the tally from the plan the panel was drawn from and the report it was built over. */
export function tallyOf(plan: GuidedPlan, report: ScanReport): Tally {
  const toFix: RuleId[] = [];
  const add = (id: RuleId) => {
    if (!toFix.includes(id)) toFix.push(id);
  };
  for (const step of plan.steps) {
    if (step.kind === "batch") step.ruleIds.forEach(add);
    else if (step.kind === "fix" || step.kind === "show") add(step.ruleId);
  }
  plan.locked.forEach(add);
  const failing = report.results.filter((result) => result.status === "fail").map((result) => result.ruleId);
  const failingSet = new Set(failing);
  const only = (ids: readonly RuleId[]) => ids.filter((id) => failingSet.has(id) && !toFix.includes(id));
  const setAside: Record<SetAsideReason, readonly RuleId[]> = {
    later: only(plan.later),
    accepted: only(plan.accepted),
    leftAlone: only(plan.leftAlone),
    technical: only(plan.technical),
  };
  const aside = new Set(Object.values(setAside).flat());
  const capHeldBy = report.score.cappedByCritical ? [...aside].filter((id) => SEVERITY.get(id) === "critical") : [];
  return { toFix, setAside, failing, capHeldBy };
}

/** The number of set-aside items, every reason together. */
export function setAsideCount(tally: Tally): number {
  return Object.values(tally.setAside).reduce((sum, ids) => sum + ids.length, 0);
}
