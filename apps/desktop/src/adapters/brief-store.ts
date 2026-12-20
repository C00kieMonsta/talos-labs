import type { CheckupStepLine, RuleId } from "@talos/core";
import { CHECKUP_LIMITS, SAFE_STRING_PATTERN } from "@talos/core";
import type { BriefProvider } from "../scan/machine";

/**
 * last-brief.json (docs/design/DESIGN-AI-PRESENCE.md section 3, "Persisting the plan reading"; DESIGN-DAILY section 4):
 * the plan reading keyed on what the model saw and the day's paragraph keyed on the local day. Validated text
 * only; the caller re-validates every string on load, so an edited file is dropped, not shown.
 */

export interface StoredPlanBrief {
  readonly planKey: string;
  readonly provider: BriefProvider;
  readonly summary: string | null;
  readonly stepLines: readonly CheckupStepLine[];
  readonly writtenAt: string;
}

export interface StoredDailyBrief {
  readonly dayKey: string;
  readonly provider: BriefProvider;
  /** null records a failed day so a relaunch does not ask again. */
  readonly summary: string | null;
  readonly writtenAt: string;
}

/** next to last-report.json, mode 0600. */
export interface StoredBrief {
  readonly version: 1;
  readonly plan: StoredPlanBrief | null;
  readonly daily: StoredDailyBrief | null;
}

export interface BriefStore {
  /** False once the store learnt it cannot keep the file (the Rust commands are deferred); absent reads as true. */
  readonly persists?: boolean;
  /** null when absent, unreadable, the wrong version, or a field fails its type check; strings are re-validated by the caller. */
  load(): Promise<StoredBrief | null>;
  save(brief: StoredBrief): Promise<void>;
  clear(): Promise<void>;
}

export const EMPTY_STORED_BRIEF: StoredBrief = { version: 1, plan: null, daily: null };

const PROVIDERS: readonly BriefProvider[] = ["apple", "chatgpt", "claude_plan", "claude", "ollama", "local", "local_admin", "local_server"];
const MAX_KEY_CHARS = 2000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isProvider(value: unknown): value is BriefProvider {
  return typeof value === "string" && (PROVIDERS as readonly string[]).includes(value);
}

function isKey(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_KEY_CHARS;
}

function isSummary(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.length <= CHECKUP_LIMITS.maxSummaryChars);
}

function isDateString(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function readStepLines(value: unknown): readonly CheckupStepLine[] | null {
  if (!Array.isArray(value) || value.length > CHECKUP_LIMITS.maxStepLines) return null;
  const lines: CheckupStepLine[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) return null;
    const ruleId = entry["ruleId"];
    const line = entry["line"];
    if (typeof ruleId !== "string" || !SAFE_STRING_PATTERN.test(ruleId) || typeof line !== "string" || line.length > CHECKUP_LIMITS.maxStepLineChars) return null;
    lines.push({ ruleId: ruleId as RuleId, line });
  }
  return lines;
}

function readPlan(value: unknown): StoredPlanBrief | null {
  if (!isRecord(value)) return null;
  const { planKey, provider, summary, stepLines, writtenAt } = value;
  const lines = readStepLines(stepLines);
  if (!isKey(planKey) || !isProvider(provider) || !isSummary(summary) || lines === null || !isDateString(writtenAt)) return null;
  return { planKey, provider, summary, stepLines: lines, writtenAt };
}

function readDaily(value: unknown): StoredDailyBrief | null {
  if (!isRecord(value)) return null;
  const { dayKey, provider, summary, writtenAt } = value;
  if (!isKey(dayKey) || !isProvider(provider) || !isSummary(summary) || !isDateString(writtenAt)) return null;
  return { dayKey, provider, summary, writtenAt };
}

/** Field by field, as restoreReport: a slot that fails its check reads as absent; a wrong version reads as no file. */
export function parseStoredBrief(raw: unknown): StoredBrief | null {
  if (!isRecord(raw) || raw["version"] !== 1) return null;
  return { version: 1, plan: raw["plan"] === null || raw["plan"] === undefined ? null : readPlan(raw["plan"]), daily: raw["daily"] === null || raw["daily"] === undefined ? null : readDaily(raw["daily"]) };
}
