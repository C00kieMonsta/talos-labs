import { PASSWORD_AI_INSTRUCTIONS, passwordReviewTurns, validatePasswordAiPlan, type PasswordAiInput, type PasswordAiPlan } from "@talos/core";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import {
  MACOS_CATALOG,
  PROVIDER_STATES,
  buildChatInstructions,
  buildCheckupInstructions,
  buildEmailReviewInstructions,
  buildSecurityBriefingInstructions,
  buildExplainerSystemPrompt,
  completeJsonPrefix,
  explainerEligibleRuleIds,
  parseResponsesError,
  parseResponsesEvent,
  responsesRequestBody,
  splitSseEvents,
  emailReviewTurns,
  securityBriefingTurns,
  validateSecurityBriefing,
  validateEmailAiReview,
  validateAnswer,
  validateExplanation,
  validatePrioritisation,
} from "@talos/core";
import type {
  AiAvailability,
  AiAvailabilityDetail,
  Answer,
  AskInput,
  ExplainInput,
  ExplainOptions,
  ExplainerFailure,
  ExplainerPort,
  EmailAiReview,
  EmailAiReviewInput,
  SecurityBriefingAI,
  SecurityBriefingInput,
  ChatCall,
  ChatResult,
  Checkup,
  CheckupInput,
  ExplainerResult,
  Explanation,
  PrioritiseInput,
  Prioritisation,
  RemoteTask,
  RemoteTurn,
  RuleCatalog,
  ScanReport,
} from "@talos/core";
import type { InvokeFn } from "./apple-explainer";
import { snapshotHasCommandText } from "./apple-explainer";
import { nativeChatGptFetch } from "./chatgpt-http";
import {
  acceptedIds,
  askTurns,
  chatEitherValidator,
  chatPartialOptions,
  chatPartialRejected,
  chatTurns,
  checkupTurns,
  checkupValidator,
  explainTurns,
  failure,
  parseJson,
  prioritiseTurns,
  type ReportSource,
} from "./explainer-shared";

/** Fixed so the CSP stays static. */
export const CHATGPT_RESPONSES_URL = "https://api.openai.com/v1/responses";
export const CHATGPT_MODELS_URL = "https://api.openai.com/v1/models";
export const CHATGPT_REQUEST_TIMEOUT_MS = 90_000;
/** Bound provider-controlled response bodies before parsing or retaining them in the webview. */
export const CHATGPT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
/** Partial snapshots are forwarded at most this often. */
export const CHATGPT_PARTIAL_EVERY_MS = 80;

/** The 400 code that means the account rejects reasoning or the schema format. */
const UNSUPPORTED_CAPABILITY = "subscription_sharing_unsupported_capability";
/** The response.failed code for a used-up plan allowance; cached as limit_reached for LIMIT_TTL_MS. */
const USAGE_LIMIT_EXCEEDED = "subscription_sharing_usage_limit_exceeded";
const MAX_MODEL_ATTEMPTS = 3;
const RETRY_STREAM = Symbol("retry_stream");
const TRANSIENT_STREAM_CODES = new Set(["server_error", "internal_error", "internal_server_error", "service_unavailable", "temporarily_unavailable", "overloaded"]);

/** One short retry, inside the original deadline. Never replay a partially delivered answer. */
function retryPause(signal: AbortSignal, delay = 350): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(!signal.aborted); };
    const timer = setTimeout(done, delay);
    signal.addEventListener("abort", done, { once: true });
  });
}

function tokenWithinDeadline(pending: Promise<unknown>, signal: AbortSignal): Promise<unknown> {
  return new Promise((resolve,reject) => {
    const stop=()=>{signal.removeEventListener("abort",stop);reject(new DOMException("Stopped","AbortError"));};
    signal.addEventListener("abort",stop,{once:true});
    pending.then(value=>{signal.removeEventListener("abort",stop);resolve(value);},error=>{signal.removeEventListener("abort",stop);reject(error);});
    if(signal.aborted) stop();
  });
}

export interface ChatGptExplainerOptions {
  readonly reportSource: ReportSource;
  /** Developer-mode override; empty means the account's model from chatgpt_token. */
  readonly model?: string;
  readonly catalog?: RuleCatalog;
  readonly invoke?: InvokeFn;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => string;
}

interface ChatGptToken {
  readonly accessToken: string;
  readonly expiresAt: string;
  readonly model: string;
}

type TokenResult = { readonly ok: true; readonly token: ChatGptToken } | { readonly ok: false; readonly reason: ExplainerFailure };

type Validator<T> = (raw: unknown, report: ScanReport) => ExplainerResult<T>;

/** What the adapter remembers between calls, so availability answers without the network. */
interface Cache {
  limitUntil: string | null;
  limitReached: boolean;
  /** When the limit was seen, for a limit the provider gave no reset time for. */
  limitAt: string | null;
  needsSignIn: boolean;
  unavailable: boolean;
  planNotEligible: boolean;
}

/** A limit with no reset time is forgotten after this long, the same TTL as the Rust cache; Rust answers from then on. */
export const LIMIT_TTL_MS = 300_000;

/** True while the cached limit still applies: until its reset time, or for the TTL when the provider gave none. */
function limitStillApplies(c: Cache, now: string): boolean {
  if (!c.limitReached) return false;
  const at = Date.parse(now);
  if (c.limitUntil !== null) return Date.parse(c.limitUntil) > at;
  return c.limitAt !== null && at - Date.parse(c.limitAt) < LIMIT_TTL_MS;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Diagnostic identifiers only. Never log messages, response text, prompts or credentials. */
function diagnosticId(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9_.:/-]{1,160}$/.test(value) ? value : null;
}

function errorDetails(text: string): { param: string | null; shape: "error" | "detail" | "other" } {
  const parsed = parseJson(text);
  if (!parsed.ok || !isRecord(parsed.value)) return { param: null, shape: "other" };
  const error = parsed.value["error"];
  if (isRecord(error)) return { param: diagnosticId(error["param"]), shape: "error" };
  return { param: diagnosticId(parsed.value["param"]), shape: "detail" in parsed.value ? "detail" : "other" };
}

function logFailure(
  phase: "token" | "http" | "stream" | "models",
  task: RemoteTask,
  model: string,
  status: number | null,
  code: string | null,
  response?: Response,
  details?: ReturnType<typeof errorDetails>,
): void {
  if (!import.meta.env.DEV) return;
  console.warn("[talos:chatgpt]", {
    phase, task, model: diagnosticId(model), status, code: diagnosticId(code),
    param: details?.param ?? null,
    requestId: diagnosticId(response?.headers.get("x-request-id")),
    shape: details?.shape ?? null,
  });
}

function modelRefused(status: number, code: string | null, param: string | null): boolean {
  if (![400, 403, 404].includes(status)) return false;
  return code === "model_not_found" || code === "model_not_available" || code === "model_access_denied" || code === "unsupported_model" || (code === UNSUPPORTED_CAPABILITY && param === "model");
}

/** Preserve the account catalog's order and skip hidden models and duplicate ids. */
function modelSlugs(raw: unknown): string[] {
  if (!isRecord(raw)) return [];
  const list = raw["models"] ?? raw["data"];
  if (!Array.isArray(list)) return [];
  return [...new Set(list.flatMap((entry: unknown) => {
    if (!isRecord(entry) || (entry["visibility"] !== undefined && entry["visibility"] !== "list")) return [];
    const slug = entry["slug"] ?? entry["id"];
    return typeof slug === "string" && slug.trim().length > 0 ? [slug] : [];
  }))];
}

function toToken(value: unknown): ChatGptToken | null {
  if (!isRecord(value)) return null;
  const { accessToken, expiresAt, model } = value;
  if (typeof accessToken !== "string" || accessToken.length === 0) return null;
  return { accessToken, expiresAt: typeof expiresAt === "string" ? expiresAt : "", model: typeof model === "string" ? model : "" };
}

function toDetail(value: unknown): AiAvailabilityDetail | null {
  if (!isRecord(value)) return null;
  const { state, until } = value;
  if (typeof state !== "string" || !(PROVIDER_STATES as readonly string[]).includes(state)) return null;
  return { state: state as AiAvailability, until: typeof until === "string" ? until : null };
}

/**
 * Streams from the Responses API with the person's own ChatGPT plan. Rust owns the sign-in and
 * the tokens; this adapter asks for an access token per call, holds it in a local, and drops it
 * when the request ends. Core builds the body and validates the answer.
 */
export class ChatGptExplainerAdapter implements ExplainerPort {
  readonly id = "chatgpt" as const;
  private static instance: ChatGptExplainerAdapter | null = null;
  private readonly reportSource: ReportSource;
  private readonly model: string;
  private readonly instructions: string;
  /** The chat task's instructions: the frozen prompt, the chat block and the plain names. */
  private readonly chatInstructions: string;
  /** The checkup task's instructions: the explainer prompt, the checkup block and the plain names. */
  private readonly checkupInstructions: string;
  private readonly invoke: InvokeFn;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => string;
  /** Set once the account answered 400 unsupported_capability; the session then sends plain requests. */
  private plainOutput = false;
  private readonly cache: Cache = { limitUntil: null, limitReached: false, limitAt: null, needsSignIn: false, unavailable: false, planNotEligible: false };

  constructor(options: ChatGptExplainerOptions) {
    this.reportSource = options.reportSource;
    this.model = options.model?.trim() ?? "";
    this.instructions = buildExplainerSystemPrompt(options.catalog ?? MACOS_CATALOG);
    this.chatInstructions = buildChatInstructions(options.catalog ?? MACOS_CATALOG);
    this.checkupInstructions = buildCheckupInstructions(options.catalog ?? MACOS_CATALOG);
    this.invoke = options.invoke ?? ((cmd, args) => tauriInvoke<unknown>(cmd, args));
    this.fetchImpl = options.fetchImpl ?? nativeChatGptFetch;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  /** One adapter per app so the cached state survives re-creation of the explainer. */
  static shared(options: ChatGptExplainerOptions): ChatGptExplainerAdapter {
    const current = ChatGptExplainerAdapter.instance;
    if (current !== null && current.model === (options.model?.trim() ?? "")) return current;
    ChatGptExplainerAdapter.instance = new ChatGptExplainerAdapter(options);
    return ChatGptExplainerAdapter.instance;
  }

  async availability(fresh = false): Promise<AiAvailability> {
    return (await this.availabilityDetail(fresh)).state;
  }

  async availabilityDetail(fresh = false): Promise<AiAvailabilityDetail> {
    const c = this.cache;
    // A fresh probe (Try again, Disconnect, after a sign-in) forgets what this session saw, the reset time
    // included, and takes Rust's answer; Rust reports the limit again when it is still real.
    if (fresh) {
      c.limitUntil = null;
      c.limitReached = false;
      c.limitAt = null;
      c.unavailable = false;
      c.needsSignIn = false;
      c.planNotEligible = false;
    }
    if (limitStillApplies(c, this.now())) return { state: "limit_reached", until: c.limitUntil };
    // The reset time or the TTL has passed: the allowance comes back on its own, so Rust answers from here.
    c.limitReached = false;
    c.limitUntil = null;
    c.limitAt = null;
    if (c.unavailable) return { state: "provider_unavailable", until: null };
    if (c.needsSignIn) return { state: "needs_sign_in", until: null };
    if (c.planNotEligible) return { state: "plan_not_eligible", until: null };
    try {
      const detail = toDetail(await this.invoke("ai_provider_status", { provider: "chatgpt", fresh }));
      if (detail === null) return { state: "provider_unavailable", until: null };
      if (detail.state === "plan_not_eligible") c.planNotEligible = true;
      return detail;
    } catch {
      return { state: "provider_unavailable", until: null };
    }
  }

  explain(input: ExplainInput, options?: ExplainOptions<Explanation>): Promise<ExplainerResult<Explanation>> {
    return this.request("explain", explainTurns(input), validateExplanation, options);
  }

  prioritise(input: PrioritiseInput, options?: ExplainOptions<Prioritisation>): Promise<ExplainerResult<Prioritisation>> {
    return this.request("prioritise", prioritiseTurns(input), validatePrioritisationFor(input), options);
  }

  ask(input: AskInput, options?: ExplainOptions<Answer>): Promise<ExplainerResult<Answer>> {
    return this.request("ask", askTurns(input), validateAnswer, options);
  }

  /** The chat shape under the strict schema; the ask shape once the session fell back to plainOutput. */
  chat(call: ChatCall, options?: ExplainOptions<ChatResult>): Promise<ExplainerResult<ChatResult>> {
    const turns = chatTurns(call.input, this.plainOutput ? "ask" : "chat");
    return this.request("chat", turns, chatEitherValidator(call), chatPartialOptions(options) as ExplainOptions<ChatResult>, this.chatInstructions);
  }

  /** The checkup schema and validator still apply when plainOutput omits the wire schema. */
  checkup(input: CheckupInput, options?: ExplainOptions<Checkup>): Promise<ExplainerResult<Checkup>> {
    return this.request("checkup", checkupTurns(input), checkupValidator(input), options, this.checkupInstructions);
  }

  reviewPasswords(input: PasswordAiInput, options?: ExplainOptions<PasswordAiPlan>): Promise<ExplainerResult<PasswordAiPlan>> {
    const turns = passwordReviewTurns(input);
    if (turns === null) return Promise.resolve(failure("rejected_output"));
    return this.request("password_review", turns, () => failure("rejected_output"), options, PASSWORD_AI_INSTRUCTIONS, raw => validatePasswordAiPlan(raw, input));
  }

  reviewEmail(input: EmailAiReviewInput, options?: ExplainOptions<EmailAiReview>): Promise<ExplainerResult<EmailAiReview>> {
    const turns = emailReviewTurns(input);
    if (turns === null) return Promise.resolve(failure("too_long"));
    return this.request("email_review", turns, () => failure("rejected_output"), options, buildEmailReviewInstructions(), raw => validateEmailAiReview(raw, input));
  }

  briefSecurity(input: SecurityBriefingInput, options?: ExplainOptions<SecurityBriefingAI>): Promise<ExplainerResult<SecurityBriefingAI>> {
    const turns = securityBriefingTurns(input);
    if (turns === null) return Promise.resolve(failure("rejected_output"));
    return this.request("security_briefing", turns, () => failure("rejected_output"), options, buildSecurityBriefingInstructions(), raw => validateSecurityBriefing(raw, input));
  }

  private async token(forceRefresh: boolean, task: RemoteTask, signal: AbortSignal): Promise<TokenResult> {
    let raw: unknown;
    try {
      raw = await tokenWithinDeadline(this.invoke("chatgpt_token", { forceRefresh }),signal);
    } catch (error) {
      if(signal.aborted) return {ok:false,reason:"cancelled"};
      const code = typeof error === "string" ? error : "";
      const knownCode = ["not_connected", "not_offered", "needs_sign_in", "provider_unavailable"].includes(code) ? code : "token_unavailable";
      logFailure("token", task, this.model, null, knownCode);
      if (code === "not_connected" || code === "not_offered") return { ok: false, reason: "not_configured" };
      if (code === "needs_sign_in") {
        this.cache.needsSignIn = true;
        return { ok: false, reason: "needs_sign_in" };
      }
      // Renewal or private storage can fail temporarily. Do not latch the whole provider off.
      if(code === "provider_unavailable") return {ok:false,reason:"network"};
      this.cache.unavailable = true;
      return { ok: false, reason: "provider_unavailable" };
    }
    const token = toToken(raw);
    if (token === null) {
      logFailure("token", task, this.model, null, "invalid_token_reply");
      this.cache.unavailable = true;
      return { ok: false, reason: "provider_unavailable" };
    }
    return { ok: true, token };
  }

  private async request<T>(
    task: RemoteTask,
    turns: readonly RemoteTurn[],
    validate: Validator<T>,
    options: ExplainOptions<T> | undefined,
    instructions: string = this.instructions,
    validateWithoutReport?: (raw: unknown) => ExplainerResult<T>,
  ): Promise<ExplainerResult<T>> {
    const signal = options?.signal;
    if (signal?.aborted) return failure("cancelled");
    const report = validateWithoutReport === undefined ? await this.reportSource() : null;
    if (signal?.aborted) return failure("cancelled");
    if (validateWithoutReport === undefined && report === null) return failure("unknown");
    const validateOutput = report === null ? validateWithoutReport! : (raw: unknown) => validate(raw, report);

    const controller = new AbortController();
    const clock = { timedOut: false };
    const timer = setTimeout(() => {
      clock.timedOut = true;
      controller.abort();
    }, CHATGPT_REQUEST_TIMEOUT_MS);
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort);
    if (signal?.aborted) onAbort();

    try {
      let tokenResult = await this.token(false, task, controller.signal);
      if (!tokenResult.ok) return failure(clock.timedOut ? "timeout" : tokenResult.reason);
      let retried = false;
      let transientRetries = 0;
      const retryTransient = async (response?: Response) => {
        if (transientRetries >= 1 || controller.signal.aborted) return false;
        const after = response?.headers.get("retry-after");
        const delay = after === null || after === undefined ? 350 : /^\d+$/.test(after) ? Number(after) * 1000 : Infinity;
        if (delay > 2000) return false;
        transientRetries += 1;
        return retryPause(controller.signal, delay);
      };
      let model = this.model.length > 0 ? this.model : tokenResult.token.model;
      const attemptedModels = new Set<string>();
      let alternatives: string[] | null = null;
      // One auth/capability retry and at most three distinct models, within the same deadline.
      for (;;) {
        if (signal?.aborted) return failure("cancelled");
        if (clock.timedOut) return failure("timeout");
        // Rust returns "" when the account's model list did not parse at connect time; never send an empty id.
        if (model.length === 0) {
          logFailure("http", task, model, null, "no_model");
          return failure("provider_unavailable");
        }
        attemptedModels.add(model);
        const body = JSON.stringify(responsesRequestBody(task, model, instructions, turns, { plainOutput: this.plainOutput }));
        let response: Response;
        try {
          response = await this.fetchImpl(CHATGPT_RESPONSES_URL, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${tokenResult.token.accessToken}`,
              "Content-Type": "application/json",
              Accept: "text/event-stream",
            },
            body,
            signal: controller.signal,
          });
        } catch (caught) {
          if (signal?.aborted) return failure("cancelled");
          if (clock.timedOut) return failure("timeout");
          logFailure("http", task, model, null, "network_error");
          const code = caught instanceof Error ? caught.message : caught;
          if (code === "needs_sign_in" || code === "not_connected") { this.cache.needsSignIn = true; return failure("needs_sign_in"); }
          if (code === "busy") return failure("busy");
          if (await retryTransient()) continue;
          if (signal?.aborted) return failure("cancelled");
          if (clock.timedOut) return failure("timeout");
          return failure(code === "timeout" ? "timeout" : "network");
        }
        if (response.ok) {
          const result = await this.stream(task, model, response, controller, clock, validateOutput, options);
          if (result !== RETRY_STREAM) return result;
          if (await retryTransient()) continue;
          if (signal?.aborted) return failure("cancelled");
          return failure(clock.timedOut ? "timeout" : "network");
        }

        const text = await boundedResponseText(response).catch(() => "");
        const status = response.status;
        const error = parseResponsesError(text, this.now());
        const details = errorDetails(text);
        logFailure("http", task, model, status, error.code, response, details);
        if ([408, 409, 500, 502, 503, 504].includes(status)) {
          if (await retryTransient(response)) continue;
          if (signal?.aborted) return failure("cancelled");
          return failure(clock.timedOut ? "timeout" : "network");
        }
        if (modelRefused(status, error.code, details.param) && attemptedModels.size < MAX_MODEL_ATTEMPTS) {
          alternatives ??= (await this.models(tokenResult.token.accessToken, controller.signal, task, model)).filter((slug) => !attemptedModels.has(slug));
          const next = alternatives.shift();
          if (next !== undefined) {
            model = next;
            continue;
          }
        }
        if (signal?.aborted) return failure("cancelled");
        if (clock.timedOut) return failure("timeout");
        if (status === 401 && !retried) {
          retried = true;
          tokenResult = await this.token(true, task, controller.signal);
          if (!tokenResult.ok) return failure(clock.timedOut ? "timeout" : tokenResult.reason);
          continue;
        }
        if (status === 401) {
          this.cache.needsSignIn = true;
          return failure("needs_sign_in");
        }
        if (status === 403 && error.code === "subscription_sharing_user_not_eligible") {
          this.cache.planNotEligible = true;
          return failure("provider_unavailable");
        }
        if (status === 429) {
          this.cache.limitReached = true;
          this.cache.limitUntil = error.until;
          this.cache.limitAt = this.now();
          return failure("limit_reached");
        }
        if (status === 400 && !retried && !this.plainOutput && error.code === UNSUPPORTED_CAPABILITY && details.param !== "model") {
          retried = true;
          this.plainOutput = true;
          continue;
        }
        this.cache.unavailable = true;
        return failure("provider_unavailable");
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  private async models(accessToken: string, signal: AbortSignal, task: RemoteTask, model: string): Promise<string[]> {
    try {
      const response = await this.fetchImpl(CHATGPT_MODELS_URL, {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
        signal,
      });
      if (!response.ok) {
        const text = await boundedResponseText(response).catch(() => "");
        logFailure("models", task, model, response.status, parseResponsesError(text, this.now()).code, response, errorDetails(text));
        return [];
      }
      const text = await boundedResponseText(response);
      return modelSlugs(JSON.parse(text) as unknown);
    } catch {
      if (!signal.aborted) logFailure("models", task, model, null, "catalog_unavailable");
      return [];
    }
  }

  private async stream<T>(
    task: RemoteTask,
    model: string,
    response: Response,
    controller: AbortController,
    clock: { readonly timedOut: boolean },
    validate: (raw: unknown) => ExplainerResult<T>,
    options: ExplainOptions<T> | undefined,
  ): Promise<ExplainerResult<T> | typeof RETRY_STREAM> {
    const reader = response.body?.getReader();
    if (reader === undefined) {
      logFailure("stream", task, model, response.status, "missing_body", response);
      return RETRY_STREAM;
    }
    const decoder = new TextDecoder();
    let rest = "";
    let text = "";
    let receivedBytes = 0;
    let completed: string | null = null;
    let lastPartialAt = 0;
    let pendingPartial: unknown = null;

    const forward = (force: boolean) => {
      if (task === "email_review" || (task === "security_briefing" || task === "password_review")) return;
      if (pendingPartial === null) return;
      const at = Date.parse(this.now());
      if (!force && at - lastPartialAt < CHATGPT_PARTIAL_EVERY_MS) return;
      lastPartialAt = at;
      const snapshot = pendingPartial;
      pendingPartial = null;
      options?.onPartial?.(snapshot as Partial<T>);
    };

    try {
      reading: for (;;) {
        const { done, value } = await reader.read();
        if (!done) {
          receivedBytes += value.byteLength;
          if (receivedBytes > CHATGPT_MAX_RESPONSE_BYTES) {
            controller.abort();
            return failure("rejected_output");
          }
        }
        const chunk = done ? "" : decoder.decode(value, { stream: true });
        const split = splitSseEvents(rest + chunk + (done ? "\n\n" : ""));
        rest = split.rest;
        for (const block of split.events) {
          const event = parseResponsesEvent(block);
          if (event === null || event.type === "other") continue;
          if (event.type === "failed") {
            logFailure("stream", task, model, response.status, event.code, response);
            if (TRANSIENT_STREAM_CODES.has(event.code)) return text.length === 0 ? RETRY_STREAM : failure("network");
            return this.failed(event.code);
          }
          if (event.type === "completed") {
            completed = event.text.length > 0 ? event.text : text;
            break reading;
          }
          text += event.delta;
          const snapshot = completeJsonPrefix(text);
          if (!isRecord(snapshot)) continue;
          if ((task !== "email_review" && task !== "security_briefing" && task !== "password_review" && snapshotHasCommandText(snapshot)) || (task === "chat" && chatPartialRejected(snapshot))) {
            controller.abort();
            return failure("rejected_output");
          }
          pendingPartial = snapshot;
          forward(false);
        }
        if (done) break;
      }
    } catch {
      if (options?.signal?.aborted) return failure("cancelled");
      if (clock.timedOut) return failure("timeout");
      logFailure("stream", task, model, response.status, "stream_interrupted", response);
      return text.length === 0 ? RETRY_STREAM : failure("network");
    } finally {
      // Completion is the protocol boundary. A later socket stall cannot invalidate a completed reply.
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }

    if (completed === null) {
      if (options?.signal?.aborted) return failure("cancelled");
      if (clock.timedOut) return failure("timeout");
      logFailure("stream", task, model, response.status, "missing_completed", response);
      return text.length === 0 ? RETRY_STREAM : failure("network");
    }
    forward(true);
    const parsed = parseJson(completed);
    if (!parsed.ok) return failure("rejected_output");
    if (task !== "email_review" && task !== "security_briefing" && task !== "password_review" && snapshotHasCommandText(parsed.value)) return failure("rejected_output");
    const result = validate(parsed.value);
    if ((task === "email_review" || (task === "security_briefing" || task === "password_review")) && result.ok) options?.onPartial?.(result.value);
    return result;
  }

  /** A stream that ended on an error: a cut-off reply is the model's fault, a used-up allowance is a limit, the rest is the provider. */
  private failed<T>(code: string): ExplainerResult<T> {
    if (code === "incomplete") return failure("rejected_output");
    if (code === USAGE_LIMIT_EXCEEDED) {
      this.cache.limitReached = true;
      this.cache.limitUntil = null;
      this.cache.limitAt = this.now();
      return failure("limit_reached");
    }
    this.cache.unavailable = true;
    return failure("provider_unavailable");
  }
}

async function boundedResponseText(response: Response): Promise<string> {
  const declaredLength = response.headers.get("content-length");
  if (declaredLength !== null && Number.isFinite(Number(declaredLength)) && Number(declaredLength) > CHATGPT_MAX_RESPONSE_BYTES) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error("response limit");
  }
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > CHATGPT_MAX_RESPONSE_BYTES) {
        void reader.cancel().catch(() => undefined);
        throw new Error("response limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

/** The order may only name rules the prompt showed: every eligible rule less the ones the person chose to leave. */
function validatePrioritisationFor(input: PrioritiseInput): Validator<Prioritisation> {
  return (raw, report) => validatePrioritisation(raw, report, explainerEligibleRuleIds(report, acceptedIds(input.context)));
}
