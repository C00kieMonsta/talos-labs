import type { Finding, RuleId } from "../domain/finding";
import type { ScanReport } from "../domain/report";
import { LEFT_ALONE } from "../guided/plan";
import type { ExplainerId } from "../ports/explainer-port";

/** F2 and F3: unlicensed, a failing rule is shown in full only when it is critical or in LEFT_ALONE (the full version adds no fix for those); every other status is always shown. */
export function shownInFull(finding: Pick<Finding, "ruleId" | "status" | "severity">, licensed: boolean): boolean {
  if (licensed || finding.status !== "fail") return true;
  return finding.severity === "critical" || LEFT_ALONE.includes(finding.ruleId);
}

/** The failing rules the free version shows only as a count, in report order. Empty when licensed. Never holds a critical or LEFT_ALONE rule. */
export function hiddenRuleIds(report: ScanReport, licensed: boolean): readonly RuleId[] {
  if (licensed) return [];
  return report.findings.filter((finding) => !shownInFull(finding, false)).map((finding) => finding.ruleId);
}

/** F4: On this Mac, Local Admin and the person's own local model server need no licence; chatgpt, claude_plan, claude and ollama need remote_ai. */
export function providerEntitled(provider: Exclude<ExplainerId, "none">, licensed: boolean): boolean {
  return provider === "apple" || provider === "local_admin" || provider === "local_server" || licensed;
}
