import { invoke, isTauri } from "@tauri-apps/api/core";
import type {
  PasswordExportResult,
  PasswordExportTarget,
  PasswordHelpTopic,
  PasswordReviewReport,
  PasswordSource,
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

function sampleReport(): PasswordReviewReport {
  const sources = [...previewSources];
  if (sources.length === 0) return { ...EMPTY_PREVIEW, revision: previewRevision };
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
    accounts,
    summary: { accounts: accounts.length, entries, duplicates: sources.length === 2 ? 1 : 0, conflicts: accounts.filter(account => account.variants.length > 1).length, weak: accounts.filter(account => account.variants.some(variant => variant.weak)).length, reused: accounts.filter(account => account.variants.some(variant => variant.reuseCount > 0)).length },
  };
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
    ++previewRevision;
    return copyPreview();
  }
  return invoke<PasswordReviewReport>("password_review_clear");
}
