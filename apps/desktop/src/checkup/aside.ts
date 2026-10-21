import type { GuidedMemory, GuidedPlan, RuleId, ScanReport, SetAsideReason, SettingsPane, Severity, Tally } from "@talos/core";
import { MACOS_CATALOG, convertedShowStep } from "@talos/core";
import { guidedFor, severityFor } from "../guided/plan";
import { setAsideRows } from "../screens/SetAside";
import { orderRows } from "./rows";

/** One set-aside item on the home (the owner's report of 2026-10-20): the headline, the Full check-up's reason line, and "Do it now" on a put-off row. */
export interface AsideRow {
  readonly ruleId: RuleId;
  readonly text: string;
  readonly severity: Severity;
  readonly reason: SetAsideReason;
  /** TALLY_COPY's reason line, the date filled in for a put-off row. */
  readonly note: string;
  /** A put-off row whose rule has a step for this person: "Do it now". */
  readonly doNow: boolean;
  /** The do-it-yourself link (DESIGN-TIERS 1.2): "pane" opens System Settings, "steps" opens the finding; null draws none. */
  readonly route: "pane" | "steps" | null;
  /** The pane "Show me where" opens; null unless route is "pane". */
  readonly pane: SettingsPane | null;
}

/** The reasons the home draws as rows; the technical ones are the hidden line's. */
const DRAWN: readonly SetAsideReason[] = ["later", "accepted", "leftAlone"];

const RULES = new Map(MACOS_CATALOG.rules.map((rule) => [rule.id, rule] as const));

/** True when "Do it now" can plan a step for this rule: licensed, any rule but a manual one; free, a critical rule with a pane. */
function hasStep(ruleId: RuleId, licensed: boolean): boolean {
  if (!licensed) return severityFor(ruleId) === "critical" && convertedShowStep(ruleId) !== null;
  return RULES.get(ruleId)?.fix.apply.kind !== "manual";
}

/** The rows by reason in the Full check-up's order, severity first inside a reason; the free version's hidden items are a count line, never rows. */
export function asideRows(tally: Tally, report: ScanReport, memory: GuidedMemory, now: string, licensed = true): AsideRow[] {
  const notes = new Map(setAsideRows(tally, report, memory, now).map((row) => [row.finding.ruleId, row.note] as const));
  const out: AsideRow[] = [];
  for (const reason of DRAWN) {
    for (const ruleId of orderRows(tally.setAside[reason])) {
      const note = notes.get(ruleId);
      if (note === undefined || tally.hidden.includes(ruleId)) continue;
      const show = convertedShowStep(ruleId);
      const pane = show?.kind === "show" ? show.pane : null;
      const doNow = reason === "later" && hasStep(ruleId, licensed);
      // A put-off row with no step, and a chosen critical row, carry the route the person takes themselves.
      const route = reason === "later" && !doNow ? "steps" : reason === "accepted" && severityFor(ruleId) === "critical" ? (pane === null ? "steps" : "pane") : null;
      out.push({ ruleId, text: guidedFor(ruleId).headline, severity: severityFor(ruleId), reason, note, doNow, route, pane: route === "pane" ? pane : null });
    }
  }
  return out;
}

/** The hidden items among the set-aside ones: the free version's count line under the set-aside rows. */
export function asideHiddenCount(tally: Tally): number {
  return Object.values(tally.setAside).flat().filter((id) => tally.hidden.includes(id)).length;
}

/** The unknown results as the Full check-up counts them; 0 when the drawn permission line already names every one. */
export function unreadableCount(report: ScanReport, plan: GuidedPlan | null, granted: boolean): number {
  const unknown = report.findings.filter((f) => f.status === "unknown").map((f) => f.ruleId);
  const step = plan?.steps.find((s) => s.kind === "permission");
  const covered = new Set<RuleId>(step?.kind === "permission" && !granted ? step.unlocks : []);
  return unknown.some((id) => !covered.has(id)) ? unknown.length : 0;
}
