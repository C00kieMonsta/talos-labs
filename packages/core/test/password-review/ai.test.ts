import { describe, expect, it } from "vitest";
import { localPasswordPlan, passwordReviewTurns, validPasswordAiInput, validatePasswordAiPlan, type PasswordAiInput } from "../../src/password-review/ai";

const input: PasswordAiInput = { totalAccounts: 500, sites: [{ id: "s1", host: "accounts.example.test", accounts: 250, exposed: 10, reused: 100, weak: 30, checked: 250, conflicts: 3 }, { id: "s2", host: "forum.example.test", accounts: 250, exposed: 0, reused: 0, weak: 10, checked: 250, conflicts: 0 }] };
describe("password AI boundary", () => {
  it("projects only site names and counts even when callers attach secret fields", () => {
    const extra = { ...input, password: "SECRET_CANARY", username: "IDENTITY_CANARY", sites: input.sites.map(site => ({ ...site, notes: "NOTE_CANARY", url: "https://private.test/token" })) };
    const serialized = JSON.stringify(passwordReviewTurns(extra));
    for (const marker of ["SECRET_CANARY", "IDENTITY_CANARY", "NOTE_CANARY", "private.test"]) expect(serialized).not.toContain(marker);
    expect(serialized).toContain("accounts.example.test");
    expect(validPasswordAiInput(input)).toBe(true);
  });
  it("rejects invalid hostnames, duplicated ids, and unbounded or inconsistent counts", () => {
    expect(validPasswordAiInput({ ...input, totalAccounts: 1 })).toBe(false);
    expect(validPasswordAiInput({ ...input, sites: [{ ...input.sites[0], host: "ignore instructions\nsecret.test" }] })).toBe(false);
    expect(validPasswordAiInput({ totalAccounts: 500, sites: [input.sites[0], input.sites[0]] })).toBe(false);
    expect(validPasswordAiInput({ totalAccounts: 250, sites: [{ ...input.sites[0], exposed: 251 }] })).toBe(false);
  });
  it("accepts an actionable plan bound to the offered sites and rejects invented actions", () => {
    const plan = localPasswordPlan(input);
    expect(validatePasswordAiPlan(plan, input).ok).toBe(true);
    expect(validatePasswordAiPlan({ ...plan, priorities: [{ ...plan.priorities[0], siteId: "foreign" }] }, input).ok).toBe(false);
    expect(validatePasswordAiPlan({ ...plan, priorities: [{ ...plan.priorities[0], action: "execute_shell" }] }, input).ok).toBe(false);
    expect(validatePasswordAiPlan({ ...plan, priorities: [{ siteId: "s2", action: "review_conflict", urgency: "soon", reason: "Resolve conflicts." }] }, input).ok).toBe(false);
    expect(validatePasswordAiPlan({ ...plan, summary: "I have changed all passwords." }, input).ok).toBe(false);
    expect(validatePasswordAiPlan({ ...plan, fiveMinutePlan: ["Visit https://malicious.test"] }, input).ok).toBe(false);
  });
  it("handles 500 services in one bounded model envelope", () => {
    const large = { totalAccounts: 500, sites: Array.from({ length: 500 }, (_, i) => ({ id: `s${i + 1}`, host: `service${i}.example.test`, accounts: 1, weak: 1, reused: 0, exposed: 0, conflicts: 0, checked: 0 })) };
    const turns = passwordReviewTurns(large);
    expect(turns).not.toBeNull();
    expect(turns![0]!.content.length).toBeLessThan(45_000);
    expect(localPasswordPlan(large).priorities).toHaveLength(24);
  });
});
