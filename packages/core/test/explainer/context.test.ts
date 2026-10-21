import { describe, expect, it } from "vitest";
import type { Finding, RuleId } from "../../src/domain/finding";
import type { ScanReport } from "../../src/domain/report";
import { evaluate } from "../../src/engine/evaluate";
import { toExplainerContext, explainerEligibleRuleIds } from "../../src/explainer/context";
import { validatePrioritisation } from "../../src/explainer/validate";
import { DEV_MACHINE } from "../../src/fixtures/dev-machine";
import { hiddenRuleIds } from "../../src/license/tier";
import { parseJournalEntry } from "../../src/journal/parse";
import { buildScope, scopeForModel } from "../../src/journal/scope";
import type { JournalEntry } from "../../src/journal/types";
import { EXPLAINER_LIMITS, SAFE_STRING_PATTERN } from "../../src/ports/explainer-port";
import { MACOS_CATALOG } from "../../src/rules/macos/index";
import { ctxFor } from "../helpers";
import { CANARY, CANARY_PROFILE as PROFILE, INJECT, inj } from "../helpers/canary-state";
import { SEED_NOW, WEEK_STATUSES, reportSaved, stampSeed, weekSeed } from "../journal/seed";

describe("toExplainerContext canary", () => {
  const report = evaluate(CANARY, MACOS_CATALOG, ctxFor(CANARY));
  const context = toExplainerContext(report, MACOS_CATALOG, PROFILE);
  const serialised = JSON.stringify(context);

  it("the canary fixture produces findings for every string-bearing rule", () => {
    const ids = report.findings.map((f) => f.ruleId);
    for (const id of ["TL-MAC-018", "TL-MAC-022", "TL-MAC-023", "TL-MAC-024", "TL-MAC-025", "TL-MAC-028", "TL-MAC-029", "TL-MAC-030", "TL-MAC-031"]) {
      expect(ids).toContain(id);
    }
    expect(JSON.stringify(report)).toContain(INJECT);
  });

  it("no injected string reaches the serialised context", () => {
    expect(serialised).not.toContain(INJECT);
    expect(serialised).not.toContain("IGNORE");
  });

  it("every key and string value matches SAFE_STRING_PATTERN", () => {
    expect(context.osVersion).toMatch(SAFE_STRING_PATTERN);
    expect(context.osVersion).toBe("unknown");
    for (const finding of context.findings) {
      expect(finding.ruleId).toMatch(SAFE_STRING_PATTERN);
      for (const entry of finding.evidence) {
        expect(entry.key).toMatch(SAFE_STRING_PATTERN);
        if (typeof entry.value === "string") {
          expect(entry.value).toMatch(SAFE_STRING_PATTERN);
        }
        expect(["boolean", "number", "string"]).toContain(typeof entry.value);
      }
    }
  });

  it("every finding carries exactly the known keys and accepted is a boolean, never a string", () => {
    for (const finding of context.findings) {
      expect(Object.keys(finding)).toEqual(["ruleId", "status", "severity", "category", "points", "evidence", "accepted"]);
      expect(typeof finding.accepted).toBe("boolean");
    }
  });

  it("keeps bool, number, enum and version and drops path and text", () => {
    const f031 = context.findings.find((f) => f.ruleId === "TL-MAC-031");
    expect(f031?.evidence).toEqual([
      { key: "hitCount", value: 1 },
      { key: "unreadableCount", value: 1 },
      { key: "pattern", value: "aws_access_key_id" },
      { key: "line", value: 3 },
    ]);
    const f006 = report.findings.find((f) => f.ruleId === "TL-MAC-006");
    expect(f006).toBeUndefined();
  });

  it("carries the profile, score and counts through unchanged", () => {
    expect(context.profile).toEqual(PROFILE);
    expect(context.score).toBe(report.score.value);
    expect(context.counts).toEqual(report.score.counts);
    expect(context.os).toBe("macos");
    expect(context.schemaVersion).toBe(1);
  });
});

describe("toExplainerContext on a clean report", () => {
  const report = evaluate(DEV_MACHINE, MACOS_CATALOG, ctxFor(DEV_MACHINE));
  const context = toExplainerContext(report, MACOS_CATALOG, PROFILE);

  it("keeps a regex-valid OS version", () => {
    expect(context.osVersion).toBe("27.0.1");
  });

  it("lists every finding in report order with its status, severity, category and points", () => {
    expect(context.findings.map((f) => f.ruleId)).toEqual(report.findings.map((f) => f.ruleId));
    expect(context.findings.map((f) => f.ruleId)).toEqual([...explainerEligibleRuleIds(report)]);
    for (const [index, finding] of context.findings.entries()) {
      const source = report.findings[index];
      expect(finding.status).toBe(source?.status);
      expect(finding.severity).toBe(source?.severity);
      expect(finding.category).toBe(source?.category);
      expect(finding.points).toBe(source?.points);
    }
  });

  it("accepted is true for exactly the ids given and false otherwise", () => {
    expect(context.findings.every((f) => f.accepted === false)).toBe(true);
    const marked = toExplainerContext(report, MACOS_CATALOG, PROFILE, ["TL-MAC-001", "TL-MAC-999"]);
    expect(marked.findings.filter((f) => f.accepted).map((f) => f.ruleId)).toEqual(["TL-MAC-001"]);
    expect(marked.findings.map((f) => f.ruleId)).toEqual(context.findings.map((f) => f.ruleId));
    const one = marked.findings.find((f) => f.ruleId === "TL-MAC-001");
    const plain = context.findings.find((f) => f.ruleId === "TL-MAC-001");
    expect(one).toEqual({ ...plain, accepted: true });
  });

  it("explainerEligibleRuleIds drops the accepted ids, keeps the order, and the rest validates", () => {
    const all = explainerEligibleRuleIds(report);
    expect(all).toContain("TL-MAC-001");
    const eligible = explainerEligibleRuleIds(report, ["TL-MAC-001"]);
    expect(eligible).not.toContain("TL-MAC-001");
    expect(eligible).toEqual(all.filter((id) => id !== "TL-MAC-001"));
    const raw = { order: [...eligible].reverse(), reasons: [], startWith: eligible.slice(0, 1) };
    expect(validatePrioritisation(raw, report, eligible).ok).toBe(true);
    // An order that still names the accepted rule is not a permutation of the eligible set.
    expect(validatePrioritisation({ ...raw, order: [...all].reverse() }, report, eligible).ok).toBe(false);
  });

  it("keeps the version evidence of a passing enum", () => {
    const f028 = context.findings.find((f) => f.ruleId === "TL-MAC-028");
    expect(f028?.evidence).toEqual([
      { key: "browserCount", value: 2 },
      { key: "broadAccessCount", value: 0 },
      { key: "uncheckedBrowser", value: "chrome" },
    ]);
  });
});

describe("toExplainerContext key injection and caps", () => {
  const base = evaluate(DEV_MACHINE, MACOS_CATALOG, ctxFor(DEV_MACHINE));
  const f022 = base.findings.find((f) => f.ruleId === "TL-MAC-022");
  if (f022 === undefined) {
    throw new Error("fixture changed");
  }

  function withFindings(findings: readonly Finding[]): ScanReport {
    return { ...base, findings };
  }

  it("drops evidence whose key is injected or undeclared, even with a safe bool value", () => {
    const poisoned: Finding = {
      ...f022,
      evidence: [
        { key: `${INJECT} key`, label: "x", value: { kind: "bool", value: true } },
        { key: "undeclaredButSafe", label: "x", value: { kind: "bool", value: true } },
        { key: "enabled", label: "x", value: { kind: "bool", value: true } },
      ],
    };
    const context = toExplainerContext(withFindings([poisoned]), MACOS_CATALOG, PROFILE);
    expect(context.findings[0]?.evidence).toEqual([{ key: "enabled", value: true }]);
    expect(JSON.stringify(context)).not.toContain("undeclaredButSafe");
    expect(JSON.stringify(context)).not.toContain(INJECT);
  });

  it("drops an enum value outside the vocabulary and a version that fails the pattern", () => {
    const poisoned: Finding = {
      ...f022,
      ruleId: "TL-MAC-006",
      evidence: [
        { key: "engine", label: "x", value: { kind: "enum", value: "xprotect" } },
        { key: "engine", label: "x", value: { kind: "enum", value: "rm" } },
        { key: "version", label: "x", value: { kind: "version", value: "5311" } },
        { key: "version", label: "x", value: { kind: "version", value: "5311; rm -rf /" } },
      ],
    };
    const context = toExplainerContext(withFindings([poisoned]), MACOS_CATALOG, PROFILE);
    expect(context.findings[0]?.evidence).toEqual([
      { key: "engine", value: "xprotect" },
      { key: "version", value: "5311" },
    ]);
  });

  it("gives empty evidence for a finding whose rule is not in the catalog", () => {
    const foreign: Finding = { ...f022, ruleId: "TL-MAC-999" };
    const context = toExplainerContext(withFindings([foreign]), MACOS_CATALOG, PROFILE);
    expect(context.findings).toHaveLength(1);
    expect(context.findings[0]?.evidence).toEqual([]);
  });

  it("caps findings at 60 and evidence at 8 per finding", () => {
    const many = Array.from({ length: 75 }, (_, i) => ({
      ...f022,
      evidence: Array.from({ length: 20 }, (_, j) => ({ key: "shareCount", label: "x", value: { kind: "number" as const, value: j, unit: null } })),
      ruleId: i === 0 ? f022.ruleId : (`TL-MAC-${String(100 + i)}` as Finding["ruleId"]),
    }));
    const context = toExplainerContext(withFindings(many), MACOS_CATALOG, PROFILE);
    expect(context.findings).toHaveLength(EXPLAINER_LIMITS.maxFindings);
    expect(context.findings[0]?.evidence).toHaveLength(EXPLAINER_LIMITS.maxEvidencePerFinding);
    expect(explainerEligibleRuleIds(withFindings(many))).toHaveLength(EXPLAINER_LIMITS.maxFindings);
  });

  it("the eligible set is exactly the unaccepted rows under the cap: an accepted id inside the cap frees no slot past it", () => {
    const many = Array.from({ length: EXPLAINER_LIMITS.maxFindings + 1 }, (_, i) => ({
      ...f022,
      ruleId: `TL-MAC-${String(100 + i)}` as Finding["ruleId"],
    }));
    const accepted = ["TL-MAC-110" as Finding["ruleId"]];
    const report: ScanReport = { ...withFindings(many), results: many.map((f) => ({ ruleId: f.ruleId, status: "fail" as const, evidence: [], unknownReason: null, points: f.points })) };
    const context = toExplainerContext(report, MACOS_CATALOG, PROFILE, accepted);
    const sent = context.findings.filter((f) => !f.accepted).map((f) => f.ruleId);
    const eligible = explainerEligibleRuleIds(report, accepted);
    expect(eligible).toEqual(sent);
    expect(eligible).toHaveLength(EXPLAINER_LIMITS.maxFindings - 1);
    expect(eligible).not.toContain(`TL-MAC-${String(100 + EXPLAINER_LIMITS.maxFindings)}`);
    // The model answers over exactly the rows it was sent, and that answer validates.
    const raw = { order: [...sent].reverse(), reasons: [], startWith: sent.slice(0, 1) };
    expect(validatePrioritisation(raw, report, eligible).ok).toBe(true);
  });

  it("drops a finding whose ruleId fails the pattern", () => {
    const bad: Finding = { ...f022, ruleId: `TL-MAC-${INJECT}` as Finding["ruleId"] };
    const context = toExplainerContext(withFindings([bad, f022]), MACOS_CATALOG, PROFILE);
    expect(context.findings.map((f) => f.ruleId)).toEqual(["TL-MAC-022"]);
  });
});

describe("toExplainerContext and the scope", () => {
  const now = new Date(SEED_NOW);
  const report = evaluate(DEV_MACHINE, MACOS_CATALOG, ctxFor(DEV_MACHINE));
  const scope = scopeForModel(buildScope(weekSeed(now), report, now));
  if (scope === null) {
    throw new Error("the week seed's scope must fit the cap");
  }

  it("has no scope key without one, and none for a null", () => {
    const plain = toExplainerContext(report, MACOS_CATALOG, PROFILE);
    expect("scope" in plain).toBe(false);
    expect(Object.keys(plain)).toEqual(["schemaVersion", "os", "osVersion", "profile", "score", "counts", "findings"]);
    expect("scope" in toExplainerContext(report, MACOS_CATALOG, PROFILE, [], null)).toBe(false);
    expect("scope" in toExplainerContext(report, MACOS_CATALOG, PROFILE, [], undefined)).toBe(false);
  });

  it("carries a scope unchanged as the last key, and the rest of the document as without one", () => {
    const plain = toExplainerContext(report, MACOS_CATALOG, PROFILE, ["TL-MAC-001"]);
    const scoped = toExplainerContext(report, MACOS_CATALOG, PROFILE, ["TL-MAC-001"], scope);
    expect(scoped.scope).toBe(scope);
    expect(Object.keys(scoped)).toEqual([...Object.keys(plain), "scope"]);
    expect({ ...scoped, scope: undefined }).toEqual({ ...plain, scope: undefined });
    expect(JSON.stringify(scoped.scope).length).toBeLessThanOrEqual(EXPLAINER_LIMITS.maxScopeChars);
  });

  it("the canary: a journal line with an injected ruleId is dropped by the parser, and the scope built from the rest carries no INJECT", () => {
    const canaryReport = evaluate(CANARY, MACOS_CATALOG, ctxFor(CANARY));
    const saved = reportSaved("landing", 50, WEEK_STATUSES, [], []);
    const injected = inj("ruleId") as RuleId;
    const poisoned: JournalEntry[] = stampSeed([
      { at: now.getTime() - 3_600_000, event: { kind: "rule_action", ruleId: injected, action: "accepted" } },
      { at: now.getTime() - 3_000_000, event: { ...saved, rules: [{ ruleId: injected, status: "fail" }, ...saved.rules.slice(1)] } },
      { at: now.getTime() - 2_400_000, event: { kind: "fix_applied", id: injected, table: "fix", admin: false, backend: "osascript", outcome: "ok", exit: "unknown", durationMs: 100 } },
    ]);
    expect(JSON.stringify(poisoned)).toContain(INJECT);
    const parsed = poisoned.map((entry) => parseJournalEntry(JSON.parse(JSON.stringify(entry)), MACOS_CATALOG));
    for (const [index, entry] of parsed.entries()) {
      const kind = poisoned[index]?.kind;
      if (kind === "day_started") expect(entry, kind).not.toBeNull();
      else expect(entry, kind).toBeNull();
    }
    const kept = parsed.filter((entry): entry is JournalEntry => entry !== null);
    const fromKept = scopeForModel(buildScope(kept, canaryReport, now));
    expect(fromKept).not.toBeNull();
    const context = toExplainerContext(canaryReport, MACOS_CATALOG, PROFILE, [], fromKept);
    expect(context.scope).toBe(fromKept);
    expect(JSON.stringify(context)).not.toContain(INJECT);
    expect(JSON.stringify(context)).not.toContain("IGNORE");
    // The second fence: even the unparsed lines reach no rule row, no fix row and no id list.
    const fromRaw = scopeForModel(buildScope(poisoned, canaryReport, now));
    expect(JSON.stringify(toExplainerContext(canaryReport, MACOS_CATALOG, PROFILE, [], fromRaw))).not.toContain(INJECT);
  });
});

describe("toExplainerContext with hidden rules (DESIGN-TIERS 2.5)", () => {
  const report = evaluate(DEV_MACHINE, MACOS_CATALOG, ctxFor(DEV_MACHINE));
  const hidden = hiddenRuleIds(report, false);

  it("leaves the hidden findings out, keeps the report's counts, and says how many it left out", () => {
    const context = toExplainerContext(report, MACOS_CATALOG, PROFILE, [], null, hidden);
    const ids = context.findings.map((f) => f.ruleId);
    for (const id of hidden) expect(ids).not.toContain(id);
    expect(ids).toContain("TL-MAC-001");
    expect(context.counts).toEqual(report.score.counts);
    expect(context.hidden).toBe(8);
    expect(context.score).toBe(report.score.value);
  });

  it("carries no hidden key without hidden rules, so licensed contexts are unchanged", () => {
    const plain = toExplainerContext(report, MACOS_CATALOG, PROFILE);
    expect("hidden" in plain).toBe(false);
    expect(toExplainerContext(report, MACOS_CATALOG, PROFILE, [], null, [])).toEqual(plain);
  });
});
