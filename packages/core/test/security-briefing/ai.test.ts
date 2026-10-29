import { describe, expect, it } from "vitest";
import { SECURITY_BRIEFING_AI_INSTRUCTIONS, securityBriefingTurns, validSecurityBriefingInput, validateSecurityBriefing } from "../../src/security-briefing/ai";
import type { SecurityBriefingInput } from "../../src/security-briefing/ai";

const input: SecurityBriefingInput = { observations: [
  { source: "settings", state: "attention", counts: { needsReview: 2, unknownChecks: 0 } },
  { source: "files", state: "partial", counts: { pendingAlerts: 1, unretainedMatches: 1 } },
  { source: "software", state: "current", counts: { advisoryMatches: 0 } },
  { source: "watch", state: "unavailable", counts: { observedChanges: null, unavailableProbes: null } },
] };

describe("dedicated security briefing AI task", () => {
  it("accepts only closed source, state, and source-specific bounded counts", () => {
    expect(validSecurityBriefingInput(input)).toBe(true);
    expect(validSecurityBriefingInput({ ...input, report: "private" })).toBe(false);
    expect(validSecurityBriefingInput({ observations: [{ ...input.observations[0], productName: "private" }, ...input.observations.slice(1)] })).toBe(false);
    expect(validSecurityBriefingInput({ observations: [{ ...input.observations[0], counts: { needsReview: 1_000_001, unknownChecks: 0 } }, ...input.observations.slice(1)] })).toBe(false);
    expect(validSecurityBriefingInput({ observations: [{ ...input.observations[0], counts: { needsReview: -1, unknownChecks: 0 } }, ...input.observations.slice(1)] })).toBe(false);
    expect(validSecurityBriefingInput({ observations: [{ ...input.observations[0], counts: { needsReview: "0", unknownChecks: 0 } }, ...input.observations.slice(1)] })).toBe(false);
    expect(validSecurityBriefingInput({ observations: [{ ...input.observations[0], state: "current", counts: { needsReview: null, unknownChecks: null } }, ...input.observations.slice(1)] })).toBe(true);
  });

  it("requires own exact keys at every privacy boundary", () => {
    const inheritedSource = Object.assign(Object.create({ source: "settings" }), {
      state: "attention", counts: { needsReview: 1, unknownChecks: 0 }, unexpected: "private",
    });
    const rows = [inheritedSource, ...input.observations.slice(1)];
    expect(validSecurityBriefingInput({ observations: rows })).toBe(false);
    const inheritedObservation = Object.assign(Object.create({ observations: input.observations }), { extra: "private" });
    expect(validSecurityBriefingInput(inheritedObservation)).toBe(false);
    const inheritedCount = Object.assign(Object.create({ needsReview: 1 }), { unknownChecks: 0 });
    expect(validSecurityBriefingInput({ observations: [
      { source: "settings", state: "attention", counts: inheritedCount }, ...input.observations.slice(1),
    ] })).toBe(false);
    expect(validateSecurityBriefing(Object.assign(Object.create({ summary: "Some checks need review." }), { sources: [] }), input)).toEqual({ ok: false, reason: "rejected_output" });
  });

  it("sends one JSON turn containing only the approved aggregates", () => {
    const turns = securityBriefingTurns(input);
    expect(turns).toHaveLength(1);
    const document = JSON.parse(turns?.[0]?.content ?? "{}") as Record<string, unknown>;
    expect(Object.keys(document)).toEqual(["task", "observations"]);
    expect(document.task).toBe("security_briefing");
    expect(document.observations).toEqual(input.observations);
    expect(JSON.stringify(turns)).not.toContain("private");
    expect(SECURITY_BRIEFING_AI_INSTRUCTIONS).toContain("no personal profile, product names, file names, paths, messages or history");
  });

  it("keeps a short grounded summary and only cites non-current input sources", () => {
    expect(validateSecurityBriefing({ summary: "Some saved checks need review, and file coverage remains incomplete.", sources: ["settings", "files"] }, input)).toEqual({ ok: true, value: { summary: "Some saved checks need review, and file coverage remains incomplete.", sources: ["settings", "files"] } });
    expect(validateSecurityBriefing({ summary: "The saved checks show a concern.", sources: ["software"] }, input).ok).toBe(false);
    expect(validateSecurityBriefing({ summary: "Some saved checks need review.", sources: ["not_a_source"] }, input).ok).toBe(false);
    expect(validateSecurityBriefing({ summary: "No source supports a useful extra detail.", sources: [] }, input).ok).toBe(true);
  });

  it.each([
    "The computer is safe and protected.",
    "Open the file review now.",
    "I have checked these settings for you.",
    "Two checks need review.",
    "The file is at /Users/alice/Desktop/item.",
    "Visit https://example.test for details.",
    "Talos has fixed the issue.",
  ])("rejects unsupported or actionable prose: %s", summary => {
    expect(validateSecurityBriefing({ summary, sources: ["settings"] }, input)).toEqual({ ok: false, reason: "rejected_output" });
  });
});
