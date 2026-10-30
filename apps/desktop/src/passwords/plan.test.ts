import { expect, it } from "vitest";
import { localPasswordPlan, passwordReviewTurns } from "@talos/core";
import { passwordPlanInput, passwordQueue } from "./plan";
import type { PasswordReviewReport } from "./types";

function inventory(count = 500): PasswordReviewReport {
  const accounts = Array.from({ length: count }, (_, index) => ({ id: `id${index}`, title: "PRIVATE_TITLE", url: `https://service${index % 5}.example.test/secret-path?token=PRIVATE_TOKEN`, username: "PRIVATE_USERNAME", variants: [{ id: `v${index}`, sources: ["apple" as const], weak: index % 2 === 0, reuseCount: index % 3 === 0 ? 1 : 0, exposure: { status: index === 4 ? "exposed" as const : "not_found" as const, count: index === 4 ? 3 : 0 } }], selectedVariantId: `v${index}` }));
  return { revision: 1, sources: [], accounts, summary: { accounts: count, entries: count, duplicates: 0, weak: 250, reused: 167, conflicts: 0 } };
}
it("reviews 500 accounts while excluding all private metadata from model input", () => {
  const input = passwordPlanInput(inventory());
  expect(input.totalAccounts).toBe(500); expect(input.sites).toHaveLength(5);
  const text = JSON.stringify(passwordReviewTurns(input));
  for (const marker of ["PRIVATE_TITLE", "PRIVATE_TOKEN", "PRIVATE_USERNAME", "secret-path"]) expect(text).not.toContain(marker);
  expect(input.sites.find(site => site.host === "service4.example.test")?.exposed).toBe(1);
});
it("uses model-bound service order and puts user-confirmed accounts at the end", () => {
  const report = inventory(10); const input = passwordPlanInput(report); const plan = localPasswordPlan(input);
  const first = passwordQueue(report, input, plan)[0]!;
  const next = passwordQueue({ ...report, accounts: report.accounts.map(account => account.id === first.id ? { ...account, workflow: "self_confirmed" } : account) }, input, plan);
  expect(next[next.length - 1]?.id).toBe(first.id);
});
