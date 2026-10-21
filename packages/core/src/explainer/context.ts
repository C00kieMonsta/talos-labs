import type { Evidence, Finding, RuleId } from "../domain/finding";
import type { ScanReport } from "../domain/report";
import type { Rule, RuleCatalog } from "../domain/rule";
import type { ModelScope } from "../journal/types";
import {
  EXPLAINER_LIMITS,
  SAFE_STRING_PATTERN,
  type ExplainerContext,
  type ExplainerFinding,
  type ExplainerProfile,
  type SafeEvidence,
} from "../ports/explainer-port";

/** Placeholder when the collected OS version does not pass the pattern. */
export const UNKNOWN_OS_VERSION = "unknown";

function safeValue(entry: Evidence, rule: Rule): SafeEvidence | null {
  const { key, value } = entry;
  if (!SAFE_STRING_PATTERN.test(key) || !rule.evidenceKeys.includes(key)) {
    return null;
  }
  switch (value.kind) {
    case "bool":
      return { key, value: value.value };
    case "number":
      return Number.isFinite(value.value) ? { key, value: value.value } : null;
    case "enum": {
      const allowed = rule.evidenceVocabulary[key] ?? [];
      if (!allowed.includes(value.value) || !SAFE_STRING_PATTERN.test(value.value)) {
        return null;
      }
      return { key, value: value.value };
    }
    case "version":
      return SAFE_STRING_PATTERN.test(value.value) ? { key, value: value.value } : null;
    case "path":
    case "text":
      return null;
  }
}

function safeEvidence(finding: Finding, rule: Rule | undefined): readonly SafeEvidence[] {
  if (rule === undefined) {
    return [];
  }
  const out: SafeEvidence[] = [];
  for (const entry of finding.evidence) {
    const safe = safeValue(entry, rule);
    if (safe !== null) {
      out.push(safe);
      if (out.length >= EXPLAINER_LIMITS.maxEvidencePerFinding) {
        break;
      }
    }
  }
  return out;
}

/** Finding ids the explainer may see, in report order: the capped rows of toExplainerContext minus the accepted ids. */
export function explainerEligibleRuleIds(report: ScanReport, accepted: readonly RuleId[] = []): readonly Finding["ruleId"][] {
  const left = new Set<string>(accepted);
  return report.findings
    .filter((finding) => SAFE_STRING_PATTERN.test(finding.ruleId))
    .slice(0, EXPLAINER_LIMITS.maxFindings)
    .map((finding) => finding.ruleId)
    .filter((ruleId) => !left.has(ruleId));
}

/** The same context without its scope key; every serialiser but the chat's passes through it. */
export function withoutScope(context: ExplainerContext): ExplainerContext {
  if (!("scope" in context)) {
    return context;
  }
  const { scope: _scope, ...rest } = context;
  return rest;
}

/**
 * The single chokepoint between a report and the model. Nothing machine-originated survives it; the scope joins only when the chat passes one.
 * A hidden rule (hiddenRuleIds) is left out of findings, and counts stay the report's real ones (F1).
 */
export function toExplainerContext(
  report: ScanReport,
  catalog: RuleCatalog,
  profile: ExplainerProfile,
  accepted: readonly RuleId[] = [],
  scope?: ModelScope | null,
  hidden: readonly RuleId[] = [],
): ExplainerContext {
  const left = new Set<string>(accepted);
  const away = new Set<string>(hidden);
  const hiddenFailing = report.findings.filter((finding) => finding.status === "fail" && away.has(finding.ruleId)).length;
  const rulesById = new Map(catalog.rules.map((rule) => [rule.id, rule] as const));
  const findings: ExplainerFinding[] = [];
  for (const finding of report.findings) {
    if (!SAFE_STRING_PATTERN.test(finding.ruleId) || away.has(finding.ruleId)) {
      continue;
    }
    if (findings.length >= EXPLAINER_LIMITS.maxFindings) {
      break;
    }
    findings.push({
      ruleId: finding.ruleId,
      status: finding.status,
      severity: finding.severity,
      category: finding.category,
      points: finding.points,
      evidence: safeEvidence(finding, rulesById.get(finding.ruleId)),
      accepted: left.has(finding.ruleId),
    });
  }
  const osVersion = SAFE_STRING_PATTERN.test(report.platform.osVersion)
    ? report.platform.osVersion
    : UNKNOWN_OS_VERSION;
  const context: ExplainerContext = {
    schemaVersion: 1,
    os: report.platform.os,
    osVersion,
    profile: {
      role: profile.role,
      technical: profile.technical,
      handlesClientData: profile.handlesClientData,
      laptopLeavesHome: profile.laptopLeavesHome,
    },
    score: report.score.value,
    counts: { ...report.score.counts },
    findings,
    ...(hiddenFailing > 0 ? { hidden: hiddenFailing } : {}),
  };
  return scope === undefined || scope === null ? context : { ...context, scope };
}
