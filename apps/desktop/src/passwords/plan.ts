import type { PasswordAiInput, PasswordAiPlan, PasswordSiteFacts } from "@talos/core";
import type { PasswordAccount, PasswordReviewReport } from "./types";

/** Explicit projection. Titles, usernames, paths and secret-looking extra properties are discarded. */
export function passwordPlanInput(report: PasswordReviewReport): PasswordAiInput {
  const grouped = new Map<string, PasswordSiteFacts>();
  for (const account of report.accounts) {
    let host: string;
    try { host = new URL(account.url).hostname.toLowerCase(); } catch { continue; }
    if (!/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(host)) continue;
    if (!grouped.has(host) && grouped.size >= 500) continue;
    const prior = grouped.get(host) ?? { id: `s${grouped.size + 1}`, host, accounts: 0, weak: 0, reused: 0, exposed: 0, conflicts: 0, checked: 0 };
    grouped.set(host, {
      id: prior.id, host,
      accounts: prior.accounts + 1,
      weak: prior.weak + Number(account.variants.some(v => v.weak)),
      reused: prior.reused + Number(account.variants.some(v => v.reuseCount > 0)),
      exposed: prior.exposed + Number(account.variants.some(v => v.exposure?.status === "exposed")),
      conflicts: prior.conflicts + Number(account.selectedVariantId === null),
      checked: prior.checked + Number(account.variants.every(v => ["exposed", "not_found"].includes(v.exposure?.status ?? "not_checked"))),
    });
  }
  const sites = [...grouped.values()];
  return { sites, totalAccounts: sites.reduce((sum, site) => sum + site.accounts, 0) };
}

export function passwordQueue(report: PasswordReviewReport, input: PasswordAiInput, plan: PasswordAiPlan | null): readonly PasswordAccount[] {
  const order = new Map<string | undefined, number>();
  plan?.priorities.forEach((priority, index) => { const host = input.sites.find(site => site.id === priority.siteId)?.host; if (!order.has(host)) order.set(host, index); });
  const score = (account: PasswordAccount) => {
    const exposure = account.variants.some(v => v.exposure?.status === "exposed");
    const reuse = account.variants.some(v => v.reuseCount > 0);
    const weak = account.variants.some(v => v.weak);
    return exposure ? 0 : reuse ? 1 : weak ? 2 : 3;
  };
  const host = (account: PasswordAccount) => { try { return new URL(account.url).hostname; } catch { return ""; } };
  return [...report.accounts].sort((a, b) => Number(a.workflow === "self_confirmed" || a.workflow === "deferred") - Number(b.workflow === "self_confirmed" || b.workflow === "deferred") || (order.get(host(a)) ?? 99) - (order.get(host(b)) ?? 99) || score(a) - score(b) || a.title.localeCompare(b.title));
}
