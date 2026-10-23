import { guidedFor } from "../guided/plan";
import { MACOS_CATALOG, type RuleId, type OnDeviceTask } from "@talos/core";
const RULE_IDS: ReadonlySet<string> = new Set(MACOS_CATALOG.rules.map((rule) => rule.id));
/** The small model sees observed problems, rather than positive check titles beside a fail flag. */
export function localPrompt(text: string): string {
  const input = JSON.parse(text) as { task: string; context: { profile: unknown; findings: { ruleId: string; status: string; evidence: unknown; accepted?: boolean }[] }; catalog?: { ruleId: string; explanation?: string }[]; [key: string]: unknown };
  const checks = input.context.findings.filter((finding) => RULE_IDS.has(finding.ruleId)).map((finding) => ({
    ruleId: finding.ruleId,
    observation: finding.status === "fail" ? guidedFor(finding.ruleId as RuleId).headline : finding.status === "unknown" ? "Could not check this setting." : "This setting needs review.",
    evidence: finding.evidence,
    leftAloneByUser: finding.accepted === true,
    whyItMatters: input.catalog?.find((rule) => rule.ruleId === finding.ruleId)?.explanation,
  }));
  const { context: _context, catalog: _catalog, names: _names, ...task } = input;
  return JSON.stringify({ ...task, profile: input.context.profile, checks });
}
export function localInstructions(task: OnDeviceTask): string {
  const common = "You explain Mac security settings. The input contains observed facts, not desired settings. Use those facts exactly. Write plain British English with short sentences. Never say a setting was changed. No commands, links, markdown or fix steps. Do not add facts about checks that are not listed. Explain risk without claiming the Mac is safe or free of malware. ";
  switch (task) {
    case "chat": case "ask": return common + "Answer the question in one or two sentences, at most 500 characters. Mac security questions are inside scope, so outsideScope is false. relatedRuleIds contains only ids from checks. Answer a greeting with one friendly sentence and an empty relatedRuleIds list. For unrelated questions set outsideScope true and say you cover Mac security.";
    case "explain": return common + "Explain only the requested ruleId. Copy that id exactly into ruleId. whyItMattersForYou explains why this problem matters. whatCouldHappen explains a possible loss. For an unlocked disk set urgency to today. Use at most two short sentences in each text field.";
    case "checkup": return common + "Summarise the observed problems in one or two short sentences, at most 500 characters. Output only summary. Do not write stepLines, actions or directions.";
    case "prioritise": return common + "Order the provided failed checks, most urgent first. order is a permutation of their rule ids. reasons gives one short reason per id. startWith contains at most three of those ids.";
  }
}
