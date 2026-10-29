import type { ExplainerFailure, ExplainerResult } from "../ports/explainer-port";
import { claimsAction, claimsAppIdentity, containsMachineText, containsReassurance } from "../explainer/prose";
import { containsCommandText } from "../explainer/validate";

export const SECURITY_BRIEFING_SOURCES = ["settings", "files", "software", "watch"] as const;
export type SecurityBriefingSource = (typeof SECURITY_BRIEFING_SOURCES)[number];
export const SECURITY_BRIEFING_STATES = ["current", "attention", "partial", "stale", "not_checked", "unavailable", "off", "checking"] as const;
export type SecurityBriefingState = (typeof SECURITY_BRIEFING_STATES)[number];
const MAX_COUNT = 1_000_000;
export const SECURITY_BRIEFING_MAX_SUMMARY_CHARS = 320;

export type SecurityBriefingObservation =
  | { readonly source: "settings"; readonly state: SecurityBriefingState; readonly counts: { readonly needsReview: number | null; readonly unknownChecks: number | null } }
  | { readonly source: "files"; readonly state: SecurityBriefingState; readonly counts: { readonly pendingAlerts: number | null; readonly unretainedMatches: number | null } }
  | { readonly source: "software"; readonly state: SecurityBriefingState; readonly counts: { readonly advisoryMatches: number | null } }
  | { readonly source: "watch"; readonly state: SecurityBriefingState; readonly counts: { readonly observedChanges: number | null; readonly unavailableProbes: number | null } };

/** Closed local facts only. No report, profile, history, names, timestamps or free text. */
export interface SecurityBriefingInput { readonly observations: readonly SecurityBriefingObservation[] }
export interface SecurityBriefingAI { readonly summary: string; readonly sources: readonly SecurityBriefingSource[] }

export const SECURITY_BRIEFING_AI_SCHEMA = {
  type: "object", additionalProperties: false, required: ["summary", "sources"],
  properties: {
    summary: { type: "string", maxLength: SECURITY_BRIEFING_MAX_SUMMARY_CHARS },
    sources: { type: "array", maxItems: 4, items: { type: "string", enum: SECURITY_BRIEFING_SOURCES } },
  },
} as const;

export const SECURITY_BRIEFING_AI_INSTRUCTIONS = [
  "Write a short, cautious security briefing from the provided local aggregate observations only.",
  "The observations are closed source names, coverage states and counts. They contain no personal profile, product names, file names, paths, messages or history.",
  "Do not invent a cause, product, threat, file, setting, action, link, command or exact number. Do not say or imply that the computer is safe, clean or protected.",
  "Do not give steps, recommendations or instructions. Talos presents authored actions separately.",
  "Return one or two short plain sentences, with no numbers, links, markdown or identity claims. Include only source ids from the input that support the sentence. Empty sources means no specific source supports a useful interpretation.",
  "Coverage gaps and missing counts must remain uncertain. A zero count means only that this check observed none in its own scope.",
].join(" ");

const COUNT_KEYS: Readonly<Record<SecurityBriefingSource, readonly string[]>> = {
  settings: ["needsReview", "unknownChecks"],
  files: ["pendingAlerts", "unretainedMatches"],
  software: ["advisoryMatches"],
  watch: ["observedChanges", "unavailableProbes"],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function hasExactOwnKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Reflect.ownKeys(value);
  return own.length === keys.length && own.every(key => typeof key === "string" && keys.includes(key)
    && Object.prototype.propertyIsEnumerable.call(value, key))
    && keys.every(key => Object.prototype.hasOwnProperty.call(value, key));
}
function isSource(value: unknown): value is SecurityBriefingSource {
  return typeof value === "string" && (SECURITY_BRIEFING_SOURCES as readonly string[]).includes(value);
}
function isState(value: unknown): value is SecurityBriefingState {
  return typeof value === "string" && (SECURITY_BRIEFING_STATES as readonly string[]).includes(value);
}
function validCount(value: unknown): value is number | null {
  return value === null || Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= MAX_COUNT;
}

export function validSecurityBriefingInput(input: unknown): input is SecurityBriefingInput {
  if (!isRecord(input) || !hasExactOwnKeys(input, ["observations"]) || !Array.isArray(input["observations"]) || input["observations"].length !== SECURITY_BRIEFING_SOURCES.length) return false;
  const seen = new Set<SecurityBriefingSource>();
  for (const row of input["observations"]) {
    if (!isRecord(row) || !hasExactOwnKeys(row, ["source", "state", "counts"]) || !isSource(row["source"]) || !isState(row["state"]) || !isRecord(row["counts"])) return false;
    const source = row["source"];
    const counts = row["counts"];
    if (seen.has(source) || !hasExactOwnKeys(counts, COUNT_KEYS[source])) return false;
    seen.add(source);
    if (COUNT_KEYS[source].some(key => !Object.prototype.hasOwnProperty.call(counts, key) || !validCount(counts[key]))) return false;
  }
  return seen.size === SECURITY_BRIEFING_SOURCES.length;
}

/** Only enum/count facts enter the model envelope. */
export function securityBriefingTurns(input: SecurityBriefingInput): readonly { readonly role: "user"; readonly content: string }[] | null {
  if (!validSecurityBriefingInput(input)) return null;
  const observations = input.observations.map(row => ({
    source: row.source,
    state: row.state,
    counts: Object.fromEntries(COUNT_KEYS[row.source].map(key => [key, row.counts[key as keyof typeof row.counts]])),
  }));
  return [{ role: "user", content: JSON.stringify({ task: "security_briefing", observations }) }];
}

function outputTextRejected(text: string): boolean {
  return text.length === 0 || text.length > SECURITY_BRIEFING_MAX_SUMMARY_CHARS
    || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069<>`]/u.test(text)
    || /(?:https?:\/\/|www\.)/iu.test(text)
    || /\d|\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|dozen|score)\b/iu.test(text)
    || /(?:^|[.!?]\s*)(?:click|open|run|copy|paste|send|reply|visit|go to|disable|enable|turn on|turn off|install|remove|change|set up|contact|call)\b/iu.test(text)
    || containsCommandText(text) || containsMachineText(text) || claimsAction(text) || claimsAppIdentity(text) || containsReassurance(text);
}

/** Source citations are closed IDs tied to input observations; output prose must stay non-actionable. */
export function validateSecurityBriefing(raw: unknown, input: SecurityBriefingInput): ExplainerResult<SecurityBriefingAI> {
  if (!validSecurityBriefingInput(input) || !isRecord(raw) || !hasExactOwnKeys(raw, ["summary", "sources"])) return { ok: false, reason: "rejected_output" };
  const summary = raw["summary"];
  const sources = raw["sources"];
  if (typeof summary !== "string" || outputTextRejected(summary) || !Array.isArray(sources) || sources.length > 4) return { ok: false, reason: "rejected_output" };
  const present = new Map(input.observations.map(row => [row.source, row]));
  const cited = new Set<SecurityBriefingSource>();
  for (const source of sources) {
    if (!isSource(source) || cited.has(source)) return { ok: false, reason: "rejected_output" };
    const row = present.get(source);
    if (row === undefined || row.state === "current" || row.state === "off") return { ok: false, reason: "rejected_output" };
    cited.add(source);
  }
  if (cited.size === 0 && summary.trim().length > 180) return { ok: false, reason: "rejected_output" };
  return { ok: true, value: { summary: summary.trim(), sources: [...cited] } };
}

export function securityBriefingFailure(reason: ExplainerFailure): ExplainerResult<SecurityBriefingAI> {
  return { ok: false, reason };
}
