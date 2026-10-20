import type { GuidedMemory, GuidedPlan, RuleId, ScanReport, SetAsideReason, Severity, Tally } from "@talos/core";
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
  readonly doNow: boolean;
}

/** The reasons the home draws as rows; the technical ones are the hidden line's. */
const DRAWN: readonly SetAsideReason[] = ["later", "accepted", "leftAlone"];

/** The rows by reason in the Full check-up's order, severity first inside a reason. */
export function asideRows(tally: Tally, report: ScanReport, memory: GuidedMemory, now: string): AsideRow[] {
  const notes = new Map(setAsideRows(tally, report, memory, now).map((row) => [row.finding.ruleId, row.note] as const));
  const out: AsideRow[] = [];
  for (const reason of DRAWN) {
    for (const ruleId of orderRows(tally.setAside[reason])) {
      const note = notes.get(ruleId);
      if (note !== undefined) out.push({ ruleId, text: guidedFor(ruleId).headline, severity: severityFor(ruleId), reason, note, doNow: reason === "later" });
    }
  }
  return out;
}

/** The unknown results as the Full check-up counts them; 0 when the drawn permission line already names every one. */
export function unreadableCount(report: ScanReport, plan: GuidedPlan | null, granted: boolean): number {
  const unknown = report.findings.filter((f) => f.status === "unknown").map((f) => f.ruleId);
  const step = plan?.steps.find((s) => s.kind === "permission");
  const covered = new Set<RuleId>(step?.kind === "permission" && !granted ? step.unlocks : []);
  return unknown.some((id) => !covered.has(id)) ? unknown.length : 0;
}
