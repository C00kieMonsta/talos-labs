import type { RuleId } from "../domain/finding";
import type { SectionKey } from "../domain/system-state";
import type { AbortSignalLike } from "./system-state-port";

/**
 * What the webview sends with a rule id. A path must equal one Rust listed itself
 * at preview time; the plan binds Rust's copy, never this string.
 */
export type FixChoice =
  | { readonly kind: "none" }
  | { readonly kind: "share"; readonly path: string }
  | { readonly kind: "ssh_key"; readonly path: string }
  | { readonly kind: "plist"; readonly path: string }
  | { readonly kind: "file"; readonly path: string }
  /** 025: a login item name; bound only when Rust's own listing has it exactly once. */
  | { readonly kind: "login_item"; readonly name: string }
  /** 017 undo: takes the app's own password minimum out again. Rust reads the rules itself. */
  | { readonly kind: "revert" };

/**
 * One plist 024 moved into the app's quarantine folder, for Developer mode only. The path and the
 * name are machine text: drawn in the expert Developer section, never sent to a model or journaled.
 */
export interface QuarantinedItem {
  /** Where the plist sat before the move; the put-back choice sends it back. */
  readonly path: string;
  readonly name: string;
  readonly scope: "user_agent" | "system_agent" | "system_daemon";
  /** ISO 8601. */
  readonly movedAt: string;
}

export interface FixPlanLine {
  readonly text: string;
  readonly privilege: "user" | "admin";
}

/**
 * 017 only: what the plan will write, from Rust's own read of the password rules. `text` is the
 * exact document with its `sha256`: machine text, shown in the sheet, never stored or sent to a model.
 */
export interface FixPlanPolicy {
  readonly direction: "add" | "remove";
  /** The minimum after the change; null when no length rule is left. */
  readonly minLength: number | null;
  /** The minimum now; null when none is set. */
  readonly currentMinLength: number | null;
  /** Rules other than Apple's default and the app's own, kept as they are. */
  readonly kept: number;
  readonly sha256: string;
  readonly text: string;
}

/** What fix_preview returns. What is shown here is what fix_apply runs. */
export interface FixPlan {
  readonly planId: string;
  readonly ruleId: RuleId;
  readonly lines: readonly FixPlanLine[];
  readonly needsPassword: boolean;
  readonly needsPassphrase: boolean;
  readonly recheck: readonly SectionKey[];
  readonly reversible: string | null;
  /** 013: the idle time before the fix, read at preview; null when unset or when the rule records nothing. */
  readonly previous: string | null;
  /** 017: the document and its numbers; null or absent on every other rule. */
  readonly policy?: FixPlanPolicy | null;
  /** ISO 8601. Five minutes after preview. */
  readonly expiresAt: string;
}

export type FixPhase = "waiting_for_password" | "running";

export interface FixProgress {
  readonly planId: string;
  readonly phase: FixPhase;
  readonly step: number;
  readonly of: number;
  /** Batch only: the user-level item being run. */
  readonly item?: number;
}

/**
 * plan_expired, precondition_changed, not_in_catalog, invalid_choice, invalid_input and busy
 * are found before anything runs. cancelled, wrong_password, command_failed and timeout come from the run.
 */
export type FixError =
  | "cancelled"
  | "wrong_password"
  | "command_failed"
  | "timeout"
  | "plan_expired"
  | "precondition_changed"
  | "not_in_catalog"
  | "invalid_choice"
  | "invalid_input"
  | "busy";

export type FixOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: FixError; readonly step: number | null };

export interface FixApplyInput {
  readonly passphrase?: string;
}

export interface FixApplyOptions {
  readonly signal?: AbortSignalLike;
  readonly onProgress?: (progress: FixProgress) => void;
}

/** One rule inside a batch plan. Bound by the same preview as a single fix. */
export interface BatchPlanItem {
  readonly ruleId: RuleId;
  readonly lines: readonly FixPlanLine[];
  readonly recheck: readonly SectionKey[];
  readonly previous: string | null;
}

/** What fix_preview_batch returns. One password dialog covers every item. */
export interface BatchPlan {
  readonly planId: string;
  readonly items: readonly BatchPlanItem[];
  /** Rules dropped at preview, with the reason. */
  readonly excluded: readonly { readonly ruleId: RuleId; readonly error: FixError }[];
  readonly needsPassword: boolean;
  /** Union of every item's recheck. */
  readonly recheck: readonly SectionKey[];
  /** ISO 8601. Five minutes after preview. */
  readonly expiresAt: string;
}

export type BatchItemStatus = "done" | "failed" | "not_run";

export interface BatchItemOutcome {
  readonly ruleId: RuleId;
  readonly status: BatchItemStatus;
  readonly error: FixError | null;
  readonly step: number | null;
}

/** ok is true only when every item is done. error is the batch-level failure, or null. */
export interface BatchOutcome {
  readonly ok: boolean;
  readonly items: readonly BatchItemOutcome[];
  readonly error: FixError | null;
}

/** Implemented by the desktop app over Tauri commands. The only port that can change the Mac. */
export interface FixPort {
  preview(ruleId: RuleId, choice: FixChoice): Promise<FixPlan>;
  apply(planId: string, input: FixApplyInput, options?: FixApplyOptions): Promise<FixOutcome>;
  /** Finder reveal for 023, 024 and 031 after the same path validation as preview. */
  reveal(ruleId: RuleId, choice: FixChoice): Promise<void>;
  /** Opens the fixed shop URL chosen in Rust. */
  openBuyPage(): Promise<void>;
  /** Plans every batchable rule in the list; the rest land in excluded. */
  previewBatch(ruleIds: readonly RuleId[]): Promise<BatchPlan>;
  /** Runs a batch plan under one administrator dialog. */
  applyBatch(planId: string, options?: FixApplyOptions): Promise<BatchOutcome>;
  /** Developer mode: the plists 024 moved aside, newest first. Absent on ports with no quarantine. */
  listQuarantined?(): Promise<readonly QuarantinedItem[]>;
  /** Developer mode: a plan that moves the newest copy of the plist at `path` back. */
  previewPutBack?(path: string): Promise<FixPlan>;
  /** Runs a put-back plan; the system folders go through macOS's own dialog. */
  applyPutBack?(planId: string, options?: FixApplyOptions): Promise<FixOutcome>;
}
