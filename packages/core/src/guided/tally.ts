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
  /** The panel's rows in the panel's order: the step rules and the manual rules most severe first, then the locked rules the same way. */
  readonly toFix: readonly RuleId[];
  readonly setAside: Readonly<Record<SetAsideReason, readonly RuleId[]>>;
  /** Every rule whose result is fail; toFix plus every setAside group equals it. */
  readonly failing: readonly RuleId[];
  /** The critical failing rules that are set aside while the score is capped by a critical; empty otherwise. */
  readonly capHeldBy: readonly RuleId[];
  /** The toFix and setAside ids drawn only as a count: plan.hidden that still fail. Empty when licensed. */
  readonly hidden: readonly RuleId[];
}

const SEVERITY = new Map(MACOS_CATALOG.rules.map((rule) => [rule.id, rule.severity]));
const RANK = { critical: 4, high: 3, medium: 2, low: 1, info: 0 } as const;
const INDEX = new Map(MACOS_CATALOG.rules.map((rule, index) => [rule.id, index]));

/** The one order for a list of things to fix: most severe first, the catalogue's order inside a severity. */
export function bySeverity(ids: readonly RuleId[]): RuleId[] {
  const rank = (id: RuleId) => RANK[SEVERITY.get(id) ?? "info"];
  return [...ids].sort((a, b) => rank(b) - rank(a) || (INDEX.get(a) ?? 0) - (INDEX.get(b) ?? 0));
}

/** Builds the tally from the plan the panel was drawn from and the report it was built over. */
export function tallyOf(plan: GuidedPlan, report: ScanReport): Tally {
  const stepIds: RuleId[] = [];
  for (const step of plan.steps) {
    if (step.kind === "batch") stepIds.push(...step.ruleIds);
    else if (step.kind === "fix" || step.kind === "show") stepIds.push(step.ruleId);
  }
  const open = bySeverity([...new Set([...stepIds, ...plan.manual])]);
  const toFix: RuleId[] = [...open, ...bySeverity(plan.locked.filter((id) => !open.includes(id)))];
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
  const hidden = plan.hidden.filter((id) => failingSet.has(id));
  return { toFix, setAside, failing, capHeldBy, hidden };
}

/** The ids a surface draws by name, order kept. */
export function drawnIds(ids: readonly RuleId[], tally: Tally): RuleId[] {
  return ids.filter((id) => !tally.hidden.includes(id));
}

/** How many of the ids are drawn only as a count. */
export function hiddenCount(ids: readonly RuleId[], tally: Tally): number {
  return ids.filter((id) => tally.hidden.includes(id)).length;
}

/** The number of set-aside items, every reason together. */
export function setAsideCount(tally: Tally): number {
  return Object.values(tally.setAside).reduce((sum, ids) => sum + ids.length, 0);
}
