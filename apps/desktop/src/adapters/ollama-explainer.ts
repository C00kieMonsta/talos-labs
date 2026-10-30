import { PASSWORD_AI_SCHEMA, PASSWORD_AI_INSTRUCTIONS, passwordReviewTurns, validatePasswordAiPlan, type PasswordAiInput, type PasswordAiPlan } from "@talos/core";
import {
  ANSWER_JSON_SCHEMA,
  CHAT_JSON_SCHEMA,
  CHECKUP_JSON_SCHEMA,
  EMAIL_AI_REVIEW_SCHEMA,
  SECURITY_BRIEFING_AI_SCHEMA,
  EXPLANATION_JSON_SCHEMA,
  MACOS_CATALOG,
  PRIORITISATION_JSON_SCHEMA,
  buildChatInstructions,
  buildCheckupInstructions,
  buildEmailReviewInstructions,
  buildSecurityBriefingInstructions,
  buildExplainerSystemPrompt,
  validateAnswer,
  validateEmailAiReview,
  securityBriefingTurns,
  validateSecurityBriefing,
  validateExplanation,
  explainerEligibleRuleIds,

  validatePrioritisation,
  type AiAvailability,
  type Answer,
  type AskInput,
  type ExplainInput,
  type ExplainOptions,
  type ExplainerPort,
  type EmailAiReview,
  type EmailAiReviewInput,
  type SecurityBriefingAI,
  type SecurityBriefingInput,
  type ChatCall,
  type ChatResult,
  type Checkup,
  type CheckupInput,
  type ExplainerResult,
  type Explanation,
  type PrioritiseInput,
  type Prioritisation,
  type ScanReport,
} from "@talos/core";
import {
  acceptedIds,
  askTurns,
  chatTurns,
  chatValidator,
  checkupTurns,
  emailReviewTurns,
  checkupValidator,
  explainTurns,
  failure,
  parseJson,
  prioritiseTurns,
  resolveModel,
  type ChatTurn,
  type ReportSource,
} from "./explainer-shared";

export const DEFAULT_OLLAMA_MODEL = "llama3.1";
export const OLLAMA_MODEL_PATTERN = /^[a-z0-9._:-]+$/;
/** Fixed so the CSP stays static. */
export const OLLAMA_CHAT_URL = "http://127.0.0.1:11434/api/chat";
const OLLAMA_MODELS_URL = "http://127.0.0.1:11434/api/tags";

const REQUEST_TIMEOUT_MS = 60_000;
const AVAILABILITY_TIMEOUT_MS = 3000;
const MAX_METADATA_BYTES = 1024 * 1024;
const MAX_REPLY_BYTES = 1024 * 1024;

export interface OllamaExplainerOptions {
  readonly reportSource: ReportSource;
  readonly model?: string;
  readonly systemPrompt?: string;
  readonly fetchImpl?: typeof fetch;
}

type Validator<T> = (raw: unknown, report: ScanReport) => ExplainerResult<T>;

export class OllamaExplainerAdapter implements ExplainerPort {
  readonly id = "ollama" as const;
  readonly model: string;
  private readonly reportSource: ReportSource;
  private readonly systemPrompt: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OllamaExplainerOptions) {
    this.reportSource = options.reportSource;
    this.model = resolveModel(options.model, OLLAMA_MODEL_PATTERN, DEFAULT_OLLAMA_MODEL);
    this.systemPrompt = options.systemPrompt ?? buildExplainerSystemPrompt(MACOS_CATALOG);
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  /** Checks the server and the selected model without loading weights or starting a download. */
  async availability(_fresh?: boolean): Promise<AiAvailability> {
    return (await this.selectedModelIsLocal()) ? "available" : "provider_unavailable";
  }

  explain(input: ExplainInput, options?: ExplainOptions<Explanation>): Promise<ExplainerResult<Explanation>> {
    return this.request(explainTurns(input), EXPLANATION_JSON_SCHEMA, validateExplanation, options);
  }

  prioritise(input: PrioritiseInput, options?: ExplainOptions<Prioritisation>): Promise<ExplainerResult<Prioritisation>> {
    return this.request(prioritiseTurns(input), PRIORITISATION_JSON_SCHEMA, validatePrioritisationFor(input), options);
  }

  ask(input: AskInput, options?: ExplainOptions<Answer>): Promise<ExplainerResult<Answer>> {
    return this.request(askTurns(input), ANSWER_JSON_SCHEMA, validateAnswer, options);
  }

  /** One answer, shown as one partial; the chat block and the plain names replace the explainer prompt for this task. */
  chat(call: ChatCall, options?: ExplainOptions<ChatResult>): Promise<ExplainerResult<ChatResult>> {
    return this.request(chatTurns(call.input), CHAT_JSON_SCHEMA, chatValidator(call), options, buildChatInstructions(MACOS_CATALOG));
  }

  /** The checkup under its schema; the checkup block and the plain names replace the explainer prompt for this task. */
  checkup(input: CheckupInput, options?: ExplainOptions<Checkup>): Promise<ExplainerResult<Checkup>> {
    return this.request(checkupTurns(input), CHECKUP_JSON_SCHEMA, checkupValidator(input), options, buildCheckupInstructions(MACOS_CATALOG));
  }

  reviewPasswords(input: PasswordAiInput, options?: ExplainOptions<PasswordAiPlan>): Promise<ExplainerResult<PasswordAiPlan>> {
    const turns = passwordReviewTurns(input);
    if (turns === null) return Promise.resolve(failure("rejected_output"));
    return this.request(turns, PASSWORD_AI_SCHEMA, () => failure("rejected_output"), options, PASSWORD_AI_INSTRUCTIONS, raw => validatePasswordAiPlan(raw, input));
  }

  reviewEmail(input: EmailAiReviewInput, options?: ExplainOptions<EmailAiReview>): Promise<ExplainerResult<EmailAiReview>> {
    const turns = emailReviewTurns(input);
    if (turns === null) return Promise.resolve(failure("too_long"));
    return this.request(turns, EMAIL_AI_REVIEW_SCHEMA, () => failure("rejected_output"), options, buildEmailReviewInstructions(), raw => validateEmailAiReview(raw, input));
  }

  briefSecurity(input: SecurityBriefingInput, options?: ExplainOptions<SecurityBriefingAI>): Promise<ExplainerResult<SecurityBriefingAI>> {
    const turns = securityBriefingTurns(input);
    if (turns === null) return Promise.resolve(failure("rejected_output"));
    return this.request(turns, SECURITY_BRIEFING_AI_SCHEMA, () => failure("rejected_output"), options, buildSecurityBriefingInstructions(), raw => validateSecurityBriefing(raw, input));
  }

  private async request<T>(
    turns: readonly ChatTurn[],
    schema: Record<string, unknown>,
    validate: Validator<T>,
    options: ExplainOptions<T> | undefined,
    system: string = this.systemPrompt,
    validateWithoutReport?: (raw: unknown) => ExplainerResult<T>,
  ): Promise<ExplainerResult<T>> {
    const signal = options?.signal;
    const report = validateWithoutReport === undefined ? await this.reportSource() : null;
    if (validateWithoutReport === undefined && report === null) return failure("unknown");

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
    const onAbort = () => controller.abort();
    if (signal?.aborted) controller.abort();
    signal?.addEventListener("abort", onAbort);

    const body = {
      model: this.model,
      stream: false,
      format: schema,
      messages: [{ role: "system", content: system }, ...turns],
    };

    let text: string;
    try {
      const local = await this.selectedModelIsLocal(controller.signal);
      if (!local) {
        return failure(timedOut ? "timeout" : signal?.aborted ? "network" : "provider_unavailable");
      }
      if (controller.signal.aborted) return failure(timedOut ? "timeout" : "network");
      const response = await this.fetchImpl(OLLAMA_CHAT_URL, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) return failure("unknown");
      const json: unknown = await boundedJson(response, MAX_REPLY_BYTES);
      const content = (json as { message?: { content?: unknown } } | null)?.message?.content;
      if (typeof content !== "string") return failure("rejected_output");
      text = content;
    } catch {
      return failure(timedOut ? "timeout" : "network");
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }

    const parsed = parseJson(text);
    if (!parsed.ok) return failure("rejected_output");
    const result = validateWithoutReport?.(parsed.value) ?? (report === null ? failure<T>("unknown") : validate(parsed.value, report));
    // A non-streaming provider shows its whole answer as one partial.
    if (result.ok) options?.onPartial?.(result.value);
    return result;
  }

  private async selectedModelIsLocal(parentSignal?: AbortSignal): Promise<boolean> {
    if (hasCloudTag(this.model) || parentSignal?.aborted) return false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AVAILABILITY_TIMEOUT_MS);
    const onAbort = () => controller.abort();
    parentSignal?.addEventListener("abort", onAbort);
    try {
      const response = await this.fetchImpl(OLLAMA_MODELS_URL, {
        method: "GET",
        redirect: "error",
        signal: controller.signal,
      });
      if (!response.ok) return false;
      const raw = await boundedJson(response, MAX_METADATA_BYTES);
      if (!isRecord(raw) || !Array.isArray(raw.models)) return false;
      const selected = taggedModel(this.model);
      const matches = raw.models.filter((row: unknown): row is Record<string, unknown> => {
        if (!isRecord(row)) return false;
        const names = [row.model, row.name].filter((name): name is string => typeof name === "string");
        return names.some((name) => taggedModel(name) === selected);
      });
      if (controller.signal.aborted || parentSignal?.aborted) return false;
      return matches.length > 0 && matches.every((row) => {
        const names = [row.model, row.name].filter((name): name is string => typeof name === "string");
        return names.some((name) => taggedModel(name) === selected)
          && !names.some(hasCloudTag)
          && !advertisesRemote(row);
      });
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
      parentSignal?.removeEventListener("abort", onAbort);
    }
  }
}

/** Ollama assigns :latest when the model name has no tag. */
function taggedModel(model: string): string {
  return model.includes(":") ? model : `${model}:latest`;
}

/** Ollama cloud tags include values such as `cloud` and `480b-cloud`. */
function hasCloudTag(model: string): boolean {
  const tag = model.includes(":") ? model.slice(model.lastIndexOf(":") + 1) : "";
  return /(?:^|-)cloud(?:-|$)/i.test(tag);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function advertisesRemote(model: Record<string, unknown>): boolean {
  return ["remote_model", "remote_host"].some((key) => {
    if (!(key in model)) return false;
    const value = model[key];
    return typeof value !== "string" || value.trim().length > 0;
  });
}

async function boundedJson(response: Response, limit: number): Promise<unknown> {
  const declaredLength = response.headers.get("content-length");
  if (declaredLength !== null && Number.isFinite(Number(declaredLength)) && Number(declaredLength) > limit) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error("response limit");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("response body missing");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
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
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}

/** The order may only name rules the prompt showed: every eligible rule less the ones the person chose to leave. */
function validatePrioritisationFor(input: PrioritiseInput): Validator<Prioritisation> {
  return (raw, report) => validatePrioritisation(raw, report, explainerEligibleRuleIds(report, acceptedIds(input.context)));
}
