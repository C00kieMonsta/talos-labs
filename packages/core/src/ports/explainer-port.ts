import type { PasswordAiInput, PasswordAiPlan } from "../password-review/ai";
import type { Category, RuleId, RuleStatus, Severity } from "../domain/finding";
import type { Os } from "../domain/system-state";
import type { AbortSignalLike } from "./system-state-port";
import type { Allowed } from "../chat/allowed";
import type { ChatInput, ChatResult } from "../chat/input";
import type { DayInput } from "../daily/types";
import type { ModelScope } from "../journal/types";
import type { EmailAiReview, EmailAiReviewInput } from "../email-review/ai";
import type { SecurityBriefingAI, SecurityBriefingInput } from "../security-briefing/ai";

/** chatgpt and claude_plan are the person's own subscriptions; claude is the Developer-mode API key. */
export type ExplainerId = "apple" | "chatgpt" | "claude_plan" | "claude" | "ollama" | "local" | "local_admin" | "local_server" | "none";

/**
 * What the provider reports before a request. The four Apple states come from the
 * on-device helper; the seven provider states from ChatGPT and Claude; off means the
 * user switched AI off. Ollama checks that the server lists the selected model;
 * the Developer-mode Claude API adapter checks availability when a request runs.
 */
export type AiAvailability =
  | "available"
  | "device_not_eligible"
  | "apple_intelligence_not_enabled"
  | "model_not_ready"
  | "helper_unavailable"
  | "not_connected"
  | "connecting"
  | "needs_sign_in"
  | "limit_reached"
  | "plan_not_eligible"
  | "provider_unavailable"
  | "not_offered"
  | "off";

/** The states a ChatGPT or Claude provider can report; mirrored by the Rust ProviderState enum. */
export const PROVIDER_STATES: readonly AiAvailability[] = [
  "available",
  "not_connected",
  "connecting",
  "needs_sign_in",
  "limit_reached",
  "plan_not_eligible",
  "provider_unavailable",
  "not_offered",
];

/** States a re-probe schedule stops on: nothing will change by waiting. */
export const AI_TERMINAL_STATES: readonly AiAvailability[] = ["available", "device_not_eligible", "not_offered", "plan_not_eligible", "off"];

/** The state plus, for limit_reached, when the provider says the allowance comes back. */
export interface AiAvailabilityDetail {
  readonly state: AiAvailability;
  /** ISO, or null when the provider gave no time. */
  readonly until: string | null;
}

/** Onboarding radio buttons. Never free text. */
export interface ExplainerProfile {
  readonly role: "individual" | "freelancer" | "small_business";
  readonly technical: "low" | "medium" | "high";
  readonly handlesClientData: boolean;
  readonly laptopLeavesHome: boolean;
}

/**
 * key must match SAFE_STRING_PATTERN and be listed in the rule's evidenceKeys.
 * String values must match SAFE_STRING_PATTERN (enum or version).
 * toExplainerContext drops anything else.
 */
export interface SafeEvidence {
  readonly key: string;
  readonly value: boolean | number | string;
}

export const SAFE_STRING_PATTERN = /^[A-Za-z0-9._-]{1,32}$/;

export interface ExplainerFinding {
  readonly ruleId: RuleId;
  readonly status: "fail" | "review" | "unknown";
  readonly severity: Severity;
  readonly category: Category;
  readonly points: number;
  readonly evidence: readonly SafeEvidence[];
  /** True when the person chose to leave this check alone; the model never proposes it. */
  readonly accepted: boolean;
}

/**
 * The only document the model receives in the user message.
 * Catalog text lives in the system prompt. No field can hold a machine-originated string.
 */
export interface ExplainerContext {
  /** Aggregate local software evidence only. No product names, paths or source text. */
  readonly software?: { readonly products: number; readonly matches: number; readonly coverage: "not_checked" | "partial" | "checked" };
  readonly schemaVersion: 1;
  readonly os: Os;
  /** Regex-validated. */
  readonly osVersion: string;
  readonly profile: ExplainerProfile;
  readonly score: number | null;
  readonly counts: Readonly<Record<RuleStatus, number>>;
  readonly findings: readonly ExplainerFinding[];
  /** The chat task on a remote provider only (DESIGN-JOURNAL section 5); null or absent means none, and every other serialiser strips it. */
  readonly scope?: ModelScope | null;
  /** How many failing items the free version left out of findings; absent or 0 means none (DESIGN-TIERS 2.5). */
  readonly hidden?: number;
}

export const EXPLAINER_LIMITS = {
  maxFindings: 60,
  maxEvidencePerFinding: 8,
  maxQuestionChars: 2000,
  maxHistoryTurns: 10,
  maxOutputStringChars: 1200,
  /** The two explain fields, at most two short sentences each (owner decision, 2026-10-18). */
  maxExplainFieldChars: 240,
  maxOutputListItems: 10,
  /** Pinned equal to JOURNAL_LIMITS.maxModelScopeChars by a test. */
  maxScopeChars: 3000,
} as const;

export interface ExplainInput {
  readonly context: ExplainerContext;
  readonly ruleId: RuleId;
}

export interface PrioritiseInput {
  readonly context: ExplainerContext;
}

export interface Turn {
  readonly role: "user" | "assistant";
  /** Assistant turns are previously validated outputs, never raw model text. */
  readonly text: string;
}

export interface AskInput {
  readonly context: ExplainerContext;
  readonly history: readonly Turn[];
  readonly question: string;
}

/** The model explains. It never writes fix steps; those come from the catalog. */
export interface Explanation {
  readonly ruleId: RuleId;
  readonly whyItMattersForYou: string;
  readonly whatCouldHappen: string;
  readonly urgency: "today" | "this_week" | "when_convenient";
}

export interface Prioritisation {
  /** A permutation of the input finding ids. */
  readonly order: readonly RuleId[];
  readonly reasons: readonly { readonly ruleId: RuleId; readonly reason: string }[];
  readonly startWith: readonly RuleId[];
}

export interface Answer {
  readonly answer: string;
  readonly relatedRuleIds: readonly RuleId[];
  readonly outsideScope: boolean;
}

export type CheckupMoment = "plan" | "step" | "end" | "daily";

/** The diff and the previous score the plan moment carries; null on a first launch. */
export interface CheckupPrevious {
  readonly score: number | null;
  readonly fixed: readonly RuleId[];
  readonly appeared: readonly RuleId[];
  readonly unreadable: readonly RuleId[];
}

/** The checkup task's input (docs/design/DESIGN-AI-PRESENCE.md section 6, DESIGN-DAILY section 4). */
export interface CheckupInput {
  readonly moment: CheckupMoment;
  readonly context: ExplainerContext;
  /** One id per batch, fix or show step in step order, at most 10; empty for end and daily. "step" is reserved and never sent in this build. */
  readonly stepRuleIds: readonly RuleId[];
  /** The rules fixed this check-up for the end moment, which this build never sends; empty otherwise. */
  readonly fixedRuleIds: readonly RuleId[];
  /** nextAction(plan, report).ruleId for the end moment, else null. */
  readonly nextRuleId: RuleId | null;
  readonly previous: CheckupPrevious | null;
  /** The daily moment only: dayInputFor(doc). */
  readonly day?: DayInput;
}

export interface CheckupStepLine {
  readonly ruleId: RuleId;
  readonly line: string;
}

/** The validated output; summary null when dropped, stepLines empty on every moment but plan. */
export interface Checkup {
  readonly summary: string | null;
  readonly stepLines: readonly CheckupStepLine[];
}

export const CHECKUP_LIMITS = {
  /** The prompts ask for 240; the validator keeps the Swift guide's 300 so no on-device summary is dropped. */
  maxSummaryChars: 300,
  maxStepLineChars: 160,
  maxStepLines: 10,
  maxStepRuleIds: 10,
  /** The Swift guide on summary (sidecar Outputs.swift). */
  onDeviceSummaryChars: 300,
  /** Request maxTokens on the remote providers; Rust's MAX_TOKENS covers On this Mac. */
  maxOutputTokens: 600,
} as const;

/**
 * unavailable: the model cannot answer right now; the UI re-probes availability.
 * too_long: the request did not fit the on-device window even without explanations.
 * cancelled: the request was stopped before it finished.
 * busy: another request is still running.
 * needs_sign_in, limit_reached, provider_unavailable: the provider's state changed mid-stream;
 * the adapter caches the matching availability so the UI can re-probe without a network call.
 */
export type ExplainerFailure =
  | "not_configured"
  | "no_api_key"
  | "network"
  | "auth"
  | "timeout"
  | "rejected_output"
  | "refused"
  | "unknown"
  | "unavailable"
  | "too_long"
  | "cancelled"
  | "busy"
  | "needs_sign_in"
  | "limit_reached"
  | "provider_unavailable";

export type ExplainerResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: ExplainerFailure };

export interface ExplainOptions<T> {
  readonly signal?: AbortSignalLike;
  /** Local audit attribution only. Adapters never serialize this option to a provider. */
  readonly startedBy?: "app" | "person";
  /** Called with the whole value so far, never a delta. Non-streaming providers call it once. */
  readonly onPartial?: (partial: Partial<T>) => void;
}

export interface ExplainerPort {
  readonly id: ExplainerId;
  /** fresh bypasses the provider's cache. */
  availability(fresh?: boolean): Promise<AiAvailability>;
  /** Like availability, with the limit_reached time when the provider reports one. */
  availabilityDetail?(fresh?: boolean): Promise<AiAvailabilityDetail>;
  explain(input: ExplainInput, options?: ExplainOptions<Explanation>): Promise<ExplainerResult<Explanation>>;
  prioritise(input: PrioritiseInput, options?: ExplainOptions<Prioritisation>): Promise<ExplainerResult<Prioritisation>>;
  ask(input: AskInput, options?: ExplainOptions<Answer>): Promise<ExplainerResult<Answer>>;
  /** Streams the whole reply so far through options.onPartial as { reply }; intents are read from the final value only. */
  chat(call: ChatCall, options?: ExplainOptions<ChatResult>): Promise<ExplainerResult<ChatResult>>;
  /** The plan, end and daily readings; onPartial carries the snapshot so far and the UI ignores it. */
  checkup(input: CheckupInput, options?: ExplainOptions<Checkup>): Promise<ExplainerResult<Checkup>>;
  /** Optional, explicitly selected-message task. It receives no check-up, journal or chat context. */
  reviewPasswords?(input: PasswordAiInput, options?: ExplainOptions<PasswordAiPlan>): Promise<ExplainerResult<PasswordAiPlan>>;
  reviewEmail?(input: EmailAiReviewInput, options?: ExplainOptions<EmailAiReview>): Promise<ExplainerResult<EmailAiReview>>;
  /** A privacy-bounded annotation over authored local source states and aggregate counts. */
  briefSecurity?(input: SecurityBriefingInput, options?: ExplainOptions<SecurityBriefingAI>): Promise<ExplainerResult<SecurityBriefingAI>>;
  /** Starts the resident chat process when the provider keeps one (Claude): at mount and when the provider is chosen. Never throws. */
  warm?(): Promise<void>;
  /** A new chat: the resident process and its transcript go, and the next one starts. Never throws. */
  reset?(): Promise<void>;
  /** The AI switch went off or another provider was chosen: the resident process goes and nothing restarts it. Never throws. */
  off?(): Promise<void>;
}

/** One chat turn: only input is serialised (chatTurns); allowed and locked go to validateChat and never leave the Mac. */
export interface ChatCall {
  readonly input: ChatInput;
  readonly allowed: Allowed;
  readonly locked: readonly RuleId[];
}
