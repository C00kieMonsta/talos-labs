export type PasswordSource = "apple" | "chrome";
export type PasswordExportTarget = PasswordSource;
export type PasswordHelpTopic = "apple_export" | "chrome_export" | "icloud_extension";

export interface PasswordSourceImport {
  readonly source: PasswordSource;
  readonly count: number;
  readonly skipped: number;
  readonly unsupportedRows?: number;
  readonly importedAt?: string;
}

export interface PasswordVariant {
  readonly id: string;
  readonly sources: readonly PasswordSource[];
  readonly weak: boolean;
  readonly exposure?: { readonly status: "not_checked" | "exposed" | "not_found" | "unavailable"; readonly count: number | null };
  /** Number of other distinct accounts that use this exact secret. */
  readonly reuseCount: number;
  /** Countable flags only. Native code must never return any field contents. */
  readonly unsupportedFields?: readonly string[];
}

export interface PasswordAccount {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly username: string;
  readonly variants: readonly PasswordVariant[];
  readonly selectedVariantId: string | null;
  readonly workflow?: PasswordWorkflow;
  readonly hasReplacement?: boolean;
  readonly fillOrigins?: readonly string[];
}

export interface PasswordReviewSummary {
  readonly accounts: number;
  readonly entries: number;
  /** Entries merged into an identical credential across sources. */
  readonly duplicates: number;
  /** Account records with more than one distinct saved password. */
  readonly conflicts: number;
  readonly weak: number;
  /** Accounts whose chosen credential is reused on another account. */
  readonly reused: number;
  readonly unsupported?: number;
  readonly exposed?: number;
  readonly breachChecked?: number;
  readonly selfConfirmed?: number;
}

export interface PasswordReviewReport {
  readonly revision: number;
  readonly sources: readonly PasswordSourceImport[];
  readonly accounts: readonly PasswordAccount[];
  readonly summary: PasswordReviewSummary;
}

export interface PasswordExportResult {
  readonly saved: boolean;
  readonly count: number;
}

export type PasswordWorkflow = "ready" | "prepared" | "opened" | "self_confirmed" | "deferred";
export interface PasswordBrowserStatus { readonly running: boolean; readonly connected: boolean; readonly preparedOrigin: string | null; readonly fills: number; readonly extensionId: string }
