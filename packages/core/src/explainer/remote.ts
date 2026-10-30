import { PASSWORD_AI_SCHEMA } from "../password-review/ai";
import type { AllowedInput, ChatEventInput, ChatInput, ChatPlanInput, ChatWatchInput } from "../chat/input";
import type { RuleCatalog } from "../domain/rule";
import type { AskInput, CheckupInput, CheckupPrevious, ExplainInput, ExplainerContext, PrioritiseInput, Turn } from "../ports/explainer-port";
import { EMAIL_AI_REVIEW_SCHEMA, EMAIL_AI_REVIEW_INSTRUCTIONS, emailAiReviewTurns as buildEmailAiTurns, type EmailAiReviewInput } from "../email-review/ai";
import { SECURITY_BRIEFING_AI_SCHEMA, SECURITY_BRIEFING_AI_INSTRUCTIONS, securityBriefingTurns as buildSecurityBriefingTurns, type SecurityBriefingInput } from "../security-briefing/ai";
import type { DayInput } from "../daily/types";
import type { WatchContext } from "../ports/watch-port";
import { MODEL_PROBE_IDS } from "../ports/watch-port";
import { MACOS_CATALOG } from "../rules/macos/index";
import { withoutScope } from "./context";
import { clampChatHistory, clampChatQuestion, clampHistory, clampQuestion } from "./limits";
import { ANSWER_JSON_SCHEMA, CHAT_JSON_SCHEMA, CHECKUP_JSON_SCHEMA, EXPLANATION_JSON_SCHEMA, PRIORITISATION_JSON_SCHEMA, WATCH_JSON_SCHEMA } from "./schemas";
import { CHECKUP_SENTENCES, buildExplainerSystemPrompt, buildSystemPrompt } from "./system-prompt";

/**
 * Request bodies for the remote providers (ChatGPT over the Responses API, Claude through
 * Claude Code). Built here so the canary test covers the literal bytes that leave the Mac.
 * Dependency-free: the desktop adapters only add the transport.
 */

export type RemoteTask = "explain" | "prioritise" | "ask" | "watch" | "chat" | "checkup" | "email_review" | "security_briefing" | "password_review";

export interface RemoteTurn {
  readonly role: "user" | "assistant";
  readonly content: string;
}

interface TaskEnvelope {
  readonly task: RemoteTask;
  readonly context?: ExplainerContext | WatchContext;
  readonly message?: EmailAiReviewInput;
  readonly observations?: SecurityBriefingInput["observations"];
  readonly ruleId?: string;
  readonly question?: string;
  readonly plan?: ChatPlanInput;
  readonly allowed?: AllowedInput;
  readonly events?: readonly ChatEventInput[];
  readonly watch?: ChatWatchInput;
  readonly moment?: CheckupInput["moment"];
  readonly stepRuleIds?: readonly string[];
  readonly fixedRuleIds?: readonly string[];
  readonly nextRuleId?: string | null;
  readonly previous?: CheckupPrevious | null;
  readonly day?: DayInput;
}

/** One explicitly selected message and no application, journal or chat context. */
export function emailReviewTurns(input: EmailAiReviewInput): readonly RemoteTurn[] | null {
  return buildEmailAiTurns(input);
}

/** Dedicated task instructions. The pasted message remains untrusted user data. */
export function buildEmailReviewInstructions(): string {
  return EMAIL_AI_REVIEW_INSTRUCTIONS;
}

/** Closed count-and-coverage observations only, with no machine or personal context. */
export function securityBriefingTurns(input: SecurityBriefingInput): readonly RemoteTurn[] | null {
  return buildSecurityBriefingTurns(input);
}

export function buildSecurityBriefingInstructions(): string {
  return SECURITY_BRIEFING_AI_INSTRUCTIONS;
}

function envelope(e: TaskEnvelope): string {
  return JSON.stringify(e);
}

/** Only the chat task carries the scope; the explain, ask, prioritise and checkup envelopes strip it. */
export function explainTurns(input: ExplainInput): readonly RemoteTurn[] {
  return [{ role: "user", content: envelope({ task: "explain", ruleId: input.ruleId, context: withoutScope(input.context) }) }];
}

/** Accepted findings leave the document before the model sees it; a proposal about them is never asked for. */
export function prioritiseTurns(input: PrioritiseInput): readonly RemoteTurn[] {
  const context: ExplainerContext = { ...withoutScope(input.context), findings: input.context.findings.filter((f) => !f.accepted) };
  return [{ role: "user", content: envelope({ task: "prioritise", context }) }];
}

/** Validated history first, the clamped question last, never an assistant turn at the end. */
export function askTurns(input: AskInput): readonly RemoteTurn[] {
  const turns = usableTurns(clampHistory(input.history));
  turns.push({
    role: "user",
    content: envelope({ task: "ask", context: withoutScope(input.context), question: clampQuestion(input.question) }),
  });
  return turns;
}

/** The chat's context as sent: the scope stays when it is a document, and a null or missing one leaves no key. */
function chatContext(context: ExplainerContext): ExplainerContext {
  return context.scope === undefined || context.scope === null ? withoutScope(context) : context;
}

/** Leading assistant turns are dropped so the conversation never opens on the model. */
function usableTurns(history: readonly Turn[]): RemoteTurn[] {
  const firstUser = history.findIndex((t) => t.role === "user");
  const usable = firstUser === -1 ? [] : history.slice(firstUser);
  return usable.map((t) => ({ role: t.role, content: t.text }));
}

/**
 * The chat turn: the clamped history first, then one user turn with the envelope
 * { task, context, question, plan, allowed, events, watch }. The task word is "ask" on the
 * ChatGPT plainOutput path, which answers in the ask shape; the envelope is otherwise the same.
 * The context keeps its scope here and nowhere else.
 */
export function chatTurns(input: ChatInput, task: "chat" | "ask" = "chat"): readonly RemoteTurn[] {
  const turns = usableTurns(clampChatHistory(input.history, "remote"));
  turns.push({
    role: "user",
    content: envelope({
      task,
      context: chatContext(input.context),
      question: clampChatQuestion(input.question),
      plan: input.plan,
      allowed: input.allowed,
      events: input.events,
      watch: input.watch,
    }),
  });
  return turns;
}

/** One user turn: { task: "watch", context }. The watch context is the only document the model receives. */
export function watchTurns(context: WatchContext): readonly RemoteTurn[] {
  return [{ role: "user", content: envelope({ task: "watch", context }) }];
}

/** One user turn: { task: "checkup", moment, context, stepRuleIds, fixedRuleIds, nextRuleId, previous, day? }; day only on the daily moment. */
export function checkupTurns(input: CheckupInput): readonly RemoteTurn[] {
  const e: TaskEnvelope = {
    task: "checkup",
    moment: input.moment,
    context: withoutScope(input.context),
    stepRuleIds: input.stepRuleIds,
    fixedRuleIds: input.fixedRuleIds,
    nextRuleId: input.nextRuleId,
    previous: input.previous,
    ...(input.moment === "daily" && input.day !== undefined ? { day: input.day } : {}),
  };
  return [{ role: "user", content: envelope(e) }];
}

/** The one block the watch task adds to the frozen system prompt. */
/**
 * The watch block. It names where each id list comes from, so a rule id never lands in basedOn
 * (the 2026-10-20 rejections); it still ends with the vocabulary sentence.
 */
export const WATCH_INSTRUCTIONS_BLOCK = [
  "For the watch task the context holds signals, rules, recent, probesAvailable and actionsAvailable.",
  "basedOn lists the signals your rating rests on: signalId values from context.signals only, each once, never a ruleId.",
  "probes takes probeId values from probesAvailable only, and actions takes actionId values from actionsAvailable only, each once.",
  "Leave a list empty when nothing fits.",
  "You rate, and choose probes and actions by id. You cannot run anything. The ids are the only vocabulary.",
].join(" ");

/** The frozen system prompt plus the watch block. Rust reads the same text from fixtures/watch-instructions.txt. */
export function buildWatchInstructions(): string {
  return `${buildSystemPrompt(MACOS_CATALOG)}\n\n${WATCH_INSTRUCTIONS_BLOCK}`;
}

/** The chat task's block, verbatim from DESIGN-CHAT "The system prompt". */
export const CHAT_INSTRUCTIONS_BLOCK = [
  "For the chat task: answer the person in plain British English and plain words.",
  "software holds aggregate version-match counts from local software checks. These are leads for review, not proof of compromise. Never infer products, affected versions or fixes from counts; source evidence is in the Software view.",
  'You may speak as yourself in the first person, but you are not Talos Labs: call it "the app".',
  "Never say that you did, will do, are doing, or have changed anything on the Mac: you cannot change anything, the app draws the buttons and the person decides.",
  "Answer a greeting with one friendly sentence and then what you can help with.",
  "Answer in at most two short sentences unless the person asks for more; when you write more, use paragraphs of at most three sentences with a blank line between them, and never more than 500 characters in all.",
  "Never write what to click, type or run; never name a command, a file path or a setting's menu path.",
  "Name actions only in `intents`, as ids from `allowed`, at most three, most useful first; leave `intents` empty when nothing in `allowed` fits.",
  "To fix several things at once, name one fix_recipe intent with ruleIds from allowed.batch and say in one short line each why you chose them; name no order.",
  "Other tasks have no `intents` field.",
  "When the person asks to leave something alone, use `accept_rule`.",
  "investigate names one thing the app may re-read, close_watch asks the app to check more often for an hour, remind_rule carries when as tomorrow or sunday, write_up asks for a plain summary, what_if asks what leaving one item costs; name them only when the person asked for that.",
  "When the person asks about something the check-up does not cover, set `outsideScope` to true and say so in one sentence.",
  "Leave `relatedRuleIds` empty for a greeting or small talk.",
  "`scope` says what the app has read and done lately: which areas and probes it checked, what was unreadable, which fixes ran and whether they held, how often the menu bar watch ran, and what it cannot see (sockets: programs talking to the internet; browsers: add-ons without Full Disk Access; btm: background items that need an administrator tool; realtime: file and network activity; privacy: camera and microphone grants); answer questions about coverage from it and never claim to have checked what it does not list.",
].join(" ");

/** Every rule's guided headline by id, so the model can say "your disk is not locked" rather than an id. */
export function plainNamesBlock(catalog: RuleCatalog = MACOS_CATALOG): string {
  const lines = ['Plain names, so you can say "your disk is not locked" rather than an id:'];
  for (const rule of catalog.rules) lines.push(`${rule.id}: ${rule.guided.headline}`);
  return lines.join("\n");
}

/** The frozen system prompt plus the chat block and the plain names; the chat task's instructions only. */
export function buildChatInstructions(catalog: RuleCatalog = MACOS_CATALOG): string {
  return `${buildSystemPrompt(catalog)}\n\n${CHAT_INSTRUCTIONS_BLOCK}\n\n${plainNamesBlock(catalog)}`;
}

/** The checkup task's block: CHECKUP_SENTENCES joined. */
export const CHECKUP_INSTRUCTIONS_BLOCK = CHECKUP_SENTENCES.join(" ");

/** The frozen prompt plus the accepted block, the checkup block and the plain names; buildSystemPrompt stays byte-identical. */
export function buildCheckupInstructions(catalog: RuleCatalog = MACOS_CATALOG): string {
  return `${buildExplainerSystemPrompt(catalog)}\n\n${CHECKUP_INSTRUCTIONS_BLOCK}\n\n${plainNamesBlock(catalog)}`;
}

/** The whole conversation as one JSON document, written to Claude Code's stdin. */
export function claudePromptFor(turns: readonly RemoteTurn[]): string {
  return JSON.stringify({ turns });
}

const UNSUPPORTED_IN_STRICT = new Set(["minLength", "maxLength", "minItems", "maxItems", "minimum", "maximum", "pattern", "format"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function walk(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(walk);
  if (isRecord(value)) return strip(value);
  return value;
}

function strip(schema: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (UNSUPPORTED_IN_STRICT.has(key)) continue;
    if (key === "properties" && isRecord(value)) {
      // Property names are not keywords; only their schemas are stripped.
      const props: Record<string, unknown> = {};
      for (const [name, sub] of Object.entries(value)) props[name] = walk(sub);
      out[key] = props;
      continue;
    }
    out[key] = walk(value);
  }
  return out;
}

/** The schema without the keywords OpenAI's strict mode rejects; required and additionalProperties stay. */
export function strictSchema(schema: Record<string, unknown>): Record<string, unknown> {
  return strip(schema);
}

const SCHEMAS: Readonly<Record<RemoteTask, Record<string, unknown>>> = {
  explain: EXPLANATION_JSON_SCHEMA,
  prioritise: PRIORITISATION_JSON_SCHEMA,
  ask: ANSWER_JSON_SCHEMA,
  watch: WATCH_JSON_SCHEMA,
  chat: CHAT_JSON_SCHEMA,
  checkup: CHECKUP_JSON_SCHEMA,
  email_review: EMAIL_AI_REVIEW_SCHEMA,
  security_briefing: SECURITY_BRIEFING_AI_SCHEMA,
  password_review: PASSWORD_AI_SCHEMA,
};

export interface ResponsesRequest {
  readonly model: string;
  readonly instructions: string;
  readonly input: readonly RemoteTurn[];
  readonly store: false;
  readonly stream: true;
  readonly reasoning?: { readonly effort: "low" };
  readonly text?: {
    readonly format: {
      readonly type: "json_schema";
      readonly name: RemoteTask;
      readonly schema: Record<string, unknown>;
      readonly strict: true;
    };
  };
}

export interface ResponsesOptions {
  /** Drops reasoning and the schema for accounts that reject them. */
  readonly plainOutput?: boolean;
  /** Replaces the task's schema; the watch narrows its id lists per call. */
  readonly schema?: Record<string, unknown>;
}

/** ChatGPT plan usage requires streaming and rejects max_output_tokens. */
export function responsesRequestBody(
  task: RemoteTask,
  model: string,
  instructions: string,
  turns: readonly RemoteTurn[],
  options: ResponsesOptions = {},
): ResponsesRequest {
  const base = {
    model,
    instructions,
    input: turns,
    store: false as const,
    stream: true as const,
  };
  if (options.plainOutput === true) return base;
  return {
    ...base,
    reasoning: { effort: "low" },
    text: { format: { type: "json_schema", name: task, schema: strictSchema(options.schema ?? SCHEMAS[task]), strict: true } },
  };
}

/** Keeps the enum at `enumPath` inside `list` to the offered ids, in schema order; none offered caps the list at no items. */
function narrowList(list: Record<string, unknown>, enumPath: readonly string[], offered: readonly string[]): Record<string, unknown> {
  const at = (node: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> =>
    keys.reduce<Record<string, unknown>>((n, k) => (n[k] ?? {}) as Record<string, unknown>, node);
  const all = (at(list, enumPath).enum ?? []) as readonly string[];
  const kept = all.filter((id) => offered.includes(id));
  if (kept.length === 0) return { ...list, maxItems: 0 };
  const rebuild = (node: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> => {
    const [head, ...rest] = keys;
    if (head === undefined) return { ...node, enum: kept };
    return { ...node, [head]: rebuild((node[head] ?? {}) as Record<string, unknown>, rest) };
  };
  return rebuild(list, enumPath);
}

/** WATCH_JSON_SCHEMA with each id list narrowed to what the context offers, as Rust's offered_schema does. */
export function offeredWatchSchema(context: WatchContext): Record<string, unknown> {
  const props = WATCH_JSON_SCHEMA.properties as Record<string, Record<string, unknown>>;
  const signals = context.signals.map((s) => s.signalId as string);
  const probes = context.probesAvailable.filter((p) => (MODEL_PROBE_IDS as readonly string[]).includes(p)) as readonly string[];
  const actions = context.actionsAvailable as readonly string[];
  return {
    ...WATCH_JSON_SCHEMA,
    properties: {
      ...props,
      basedOn: narrowList(props.basedOn ?? {}, ["items"], signals),
      probes: narrowList(props.probes ?? {}, ["items", "properties", "probeId"], probes),
      actions: narrowList(props.actions ?? {}, ["items", "properties", "actionId"], actions),
    },
  };
}

/** The watch request Rust sends from ai/chatgpt_watch.rs; the fixture pins both bodies. */
export function watchRequestBody(model: string, instructions: string, context: WatchContext): ResponsesRequest {
  return responsesRequestBody("watch", model, instructions, watchTurns(context), { schema: offeredWatchSchema(context) });
}

export const CHATGPT_MODEL_PATTERN = /^[a-z0-9][a-z0-9.-]{0,63}$/;

/** Empty means the account's first model slug, which Rust returns with every chatgpt_token. */
export const DEFAULT_CHATGPT_MODEL = "";
