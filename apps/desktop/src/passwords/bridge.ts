import { invoke, isTauri } from "@tauri-apps/api/core";
import type {
  PasswordExportResult,
  PasswordExportTarget,
  PasswordHelpTopic,
  PasswordReviewReport,
  PasswordSource,
  PasswordWorkflow,
  PasswordBrowserStatus,
} from "./types";

/** Password values never cross this bridge. Native code owns every imported secret. */
export const passwordReviewAvailable = isTauri();
export const passwordReviewPreview = !passwordReviewAvailable;

const EMPTY_PREVIEW: PasswordReviewReport = {
  revision: 0,
  sources: [],
  accounts: [],
  summary: { accounts: 0, entries: 0, duplicates: 0, conflicts: 0, weak: 0, reused: 0 },
};
let previewRevision = 0;
let previewSources: PasswordSource[] = [];
let previewChoices: Record<string, string | null> = {};
let previewWork: Record<string, { workflow: PasswordWorkflow; hasReplacement: boolean }> = {};
let previewScreened = false;

function sampleReport(): PasswordReviewReport {
  const sources = [...previewSources];
  if (sources.length === 0) return { ...EMPTY_PREVIEW, revision: previewRevision };
  if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("passwords") === "500") return largeSampleReport(sources);
  const a: PasswordSource[] = sources;
  const accounts = [
    {
      id: "preview-example-1", title: "Example account", url: "https://accounts.example.test/", username: "avery@example.test",
      variants: [
        { id: "preview-example-1-apple", sources: a.includes("apple") ? ["apple" as const] : [], weak: true, reuseCount: 1 },
        { id: "preview-example-1-chrome", sources: a.includes("chrome") ? ["chrome" as const] : [], weak: false, reuseCount: 0 },
      ].filter(variant => variant.sources.length > 0),
      selectedVariantId: previewChoices["preview-example-1"] ?? (sources.length === 1 ? (sources[0] === "apple" ? "preview-example-1-apple" : "preview-example-1-chrome") : null),
    },
    {
      id: "preview-example-2", title: "Docs example", url: "https://docs.example.test/login", username: "avery@example.test",
      variants: [{ id: "preview-example-2-shared", sources: a, weak: false, reuseCount: 0 }], selectedVariantId: "preview-example-2-shared",
    },
    ...(a.includes("apple") ? [{
      id: "preview-example-3", title: "Community example", url: "https://community.example.test/", username: "reader@example.test",
      variants: [{ id: "preview-example-3-apple", sources: ["apple" as const], weak: true, reuseCount: 0 }], selectedVariantId: "preview-example-3-apple",
    }] : []),
  ];
  const entries = sources.reduce((sum, source) => sum + (source === "apple" ? 3 : 2), 0);
  return {
    revision: previewRevision,
    sources: sources.map(source => ({ source, count: source === "apple" ? 3 : 2, skipped: 0 })),
    accounts: accounts.map(account => ({ ...account, ...previewWork[account.id], variants: account.variants.map(variant => ({ ...variant, exposure: { status: previewScreened ? variant.id === "preview-example-1-apple" ? "exposed" as const : "not_found" as const : "not_checked" as const, count: previewScreened ? variant.id === "preview-example-1-apple" ? 123 : 0 : null } })) })),
    summary: { exposed: previewScreened && a.includes("apple") ? 1 : 0, breachChecked: previewScreened ? accounts.length : 0, selfConfirmed: Object.values(previewWork).filter(w => w.workflow === "self_confirmed").length, accounts: accounts.length, entries, duplicates: sources.length === 2 ? 1 : 0, conflicts: accounts.filter(account => account.variants.length > 1).length, weak: accounts.filter(account => account.variants.some(variant => variant.weak)).length, reused: accounts.filter(account => account.variants.some(variant => variant.reuseCount > 0)).length },
  };
}

function largeSampleReport(sources: PasswordSource[]): PasswordReviewReport {
  const accounts = Array.from({ length: 500 }, (_, i) => {
    const id = `preview-large-${i}`;
    const conflict = sources.length === 2 && i % 10 === 0;
    const variants = conflict ? sources.map(source => ({ id: `${id}-${source}`, sources: [source], weak: source === "apple", reuseCount: i < 50 ? 49 : 0 })) : [{ id: `${id}-shared`, sources, weak: i % 2 === 0, reuseCount: i < 50 ? 49 : 0 }];
    return { id, title: `Example service ${i % 100}`, url: `https://service${i % 100}.example.test`, username: `user${i}@example.test`, variants: variants.map(variant => ({ ...variant, exposure: { status: previewScreened ? i % 17 === 0 ? "exposed" as const : "not_found" as const : "not_checked" as const, count: previewScreened ? i % 17 === 0 ? 123 : 0 : null } })), selectedVariantId: previewChoices[id] ?? (conflict ? null : variants[0]!.id), ...previewWork[id] };
  });
  const entries = 500 * sources.length;
  return { revision: previewRevision, sources: sources.map(source => ({ source, count: 500, skipped: 0 })), accounts, summary: { accounts: 500, entries, duplicates: entries - accounts.reduce((sum, account) => sum + account.variants.length, 0), conflicts: accounts.filter(account => account.variants.length > 1).length, weak: accounts.filter(account => account.variants.some(v => v.weak)).length, reused: 50, exposed: previewScreened ? accounts.filter((_, i) => i % 17 === 0).length : 0, breachChecked: previewScreened ? 500 : 0, selfConfirmed: accounts.filter(account => account.workflow === "self_confirmed").length } };
}

function copyPreview(): PasswordReviewReport {
  return structuredClone(sampleReport());
}

function requireNative(): void {
  if (!passwordReviewAvailable) {
    throw new Error("Password review runs in the Talos Mac app. This preview has no access to password exports.");
  }
}

export async function passwordReviewStatus(): Promise<PasswordReviewReport> {
  if (passwordReviewPreview) return copyPreview();
  return invoke<PasswordReviewReport>("password_review_status");
}

export async function importPasswordSource(source: PasswordSource): Promise<PasswordReviewReport | null> {
  if (passwordReviewPreview) {
    if (!previewSources.includes(source)) previewSources.push(source);
    previewChoices = {};
    previewWork = {}; previewScreened = false;
    ++previewRevision;
    return copyPreview();
  }
  return invoke<PasswordReviewReport | null>("password_review_import", { source });
}

export async function choosePasswordVariant(
  revision: number,
  accountId: string,
  variantId: string,
): Promise<PasswordReviewReport> {
  if (passwordReviewPreview) {
    if (revision !== previewRevision) throw new Error("The example review changed. Reload it and try again.");
    previewChoices = { ...previewChoices, [accountId]: variantId };
    ++previewRevision;
    return copyPreview();
  }
  return invoke<PasswordReviewReport>("password_review_choose", { revision, accountId, variantId });
}

export async function exportPasswordReview(
  revision: number,
  target: PasswordExportTarget,
  acknowledgedPlaintext: boolean,
): Promise<PasswordExportResult> {
  if (passwordReviewPreview) throw new Error("CSV export is available in the Talos Mac app. This example contains no passwords.");
  requireNative();
  return invoke<PasswordExportResult>("password_review_export", { revision, target, acknowledgedPlaintext });
}

export async function openPasswordAccount(revision: number, accountId: string): Promise<void> {
  if (passwordReviewPreview) return;
  return invoke<void>("password_review_open_account", { revision, accountId });
}

export async function openPasswordHelp(topic: PasswordHelpTopic): Promise<void> {
  if (passwordReviewPreview) throw new Error("Export guides open in the Talos Mac app.");
  return invoke<void>("password_review_open_help", { topic });
}

export async function clearPasswordReview(): Promise<PasswordReviewReport> {
  if (passwordReviewPreview) {
    previewSources = [];
    previewChoices = {};
    previewWork = {}; previewScreened = false;
    ++previewRevision;
    return copyPreview();
  }
  return invoke<PasswordReviewReport>("password_review_clear");
}


export async function preferPasswordSource(revision: number, source: PasswordSource): Promise<PasswordReviewReport> {
  if (passwordReviewPreview) {
    for (const account of sampleReport().accounts) {
      const options = account.variants.filter(variant => variant.sources.includes(source));
      if (options.length === 1 && options[0]) previewChoices[account.id] = options[0].id;
    }
    ++previewRevision; return copyPreview();
  }
  return invoke("password_review_prefer_source", { revision, source, confirmed: true });
}
export async function checkPasswordBreaches(revision: number): Promise<PasswordReviewReport> {
  if (passwordReviewPreview) { previewScreened = true; ++previewRevision; return copyPreview(); }
  return invoke("password_review_check_breaches", { revision, consent: true });
}
export async function cancelPasswordBreaches(): Promise<void> { if (!passwordReviewPreview) await invoke("password_review_cancel_breaches"); }
export async function generatePasswordReplacement(revision: number, accountId: string): Promise<PasswordReviewReport> {
  if (passwordReviewPreview) { previewWork[accountId] = { workflow: "prepared", hasReplacement: true }; ++previewRevision; return copyPreview(); }
  return invoke("password_review_generate", { revision, accountId });
}
export async function copyPasswordReplacement(revision: number, accountId: string): Promise<void> { requireNative(); return invoke("password_review_copy_replacement", { revision, accountId }); }
export async function setPasswordProgress(revision: number, accountId: string, status: PasswordWorkflow, confirmed = false, usedReplacement = false): Promise<PasswordReviewReport> {
  if (passwordReviewPreview) { previewWork[accountId] = { workflow: status, hasReplacement: status === "self_confirmed" && !usedReplacement ? false : previewWork[accountId]?.hasReplacement ?? false }; ++previewRevision; return copyPreview(); }
  return invoke("password_review_progress", { revision, accountId, status, confirmed, usedReplacement });
}
export async function openPasswordChange(revision: number, accountId: string): Promise<PasswordReviewReport> {
  if (passwordReviewPreview) { previewWork[accountId] = { workflow: "opened", hasReplacement: previewWork[accountId]?.hasReplacement ?? false }; ++previewRevision; return copyPreview(); }
  return invoke("password_review_open_change", { revision, accountId });
}
export async function passwordBrowserStatus(): Promise<PasswordBrowserStatus> {
  if (passwordReviewPreview) return { running: false, connected: false, preparedOrigin: null, fills: 0, extensionId: "preview" };
  return invoke("password_review_browser_status");
}
export async function pairPasswordBrowser(): Promise<PasswordBrowserStatus> { requireNative(); return invoke("password_review_browser_pair"); }
export async function preparePasswordBrowser(revision: number, accountId: string): Promise<PasswordReviewReport> { requireNative(); return invoke("password_review_browser_prepare", { revision, accountId, confirmed: true }); }
export async function openPasswordCompanionFolder(): Promise<void> { requireNative(); return invoke("password_review_browser_folder"); }
