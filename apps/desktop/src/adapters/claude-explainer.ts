import { PASSWORD_AI_SCHEMA, PASSWORD_AI_INSTRUCTIONS, passwordReviewTurns, validatePasswordAiPlan, type PasswordAiInput, type PasswordAiPlan } from "@talos/core";
import Anthropic from "@anthropic-ai/sdk";
import {
  ANSWER_JSON_SCHEMA,
  CHAT_JSON_SCHEMA,
  CHECKUP_JSON_SCHEMA,
  EMAIL_AI_REVIEW_SCHEMA,
  SECURITY_BRIEFING_AI_SCHEMA,
  buildEmailReviewInstructions,
  buildSecurityBriefingInstructions,
  emailReviewTurns,
  securityBriefingTurns,
  validateEmailAiReview,
  validateSecurityBriefing,
  EXPLANATION_JSON_SCHEMA,
  MACOS_CATALOG,
  PRIORITISATION_JSON_SCHEMA,
  buildChatInstructions,
  buildCheckupInstructions,
  buildExplainerSystemPrompt,
  validateAnswer,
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
  type SecretStorePort,
} from "@talos/core";
import {
  acceptedIds,
  askTurns,
  chatTurns,
  chatValidator,
  checkupTurns,
  checkupValidator,
  explainTurns,
  failure,
  parseJson,
  prioritiseTurns,
  resolveModel,
  toAbortSignal,
  type ChatTurn,
  type ReportSource,
} from "./explainer-shared";

export const DEFAULT_CLAUDE_MODEL = "claude-opus-5";
export const CLAUDE_MODEL_PATTERN = /^claude-[a-z0-9-]+$/;

const REQUEST_TIMEOUT_MS = 60_000;
const MAX_TOKENS = 16_000;
const EMAIL_REVIEW_MAX_TOKENS = 700;
const SECURITY_BRIEFING_MAX_TOKENS = 300;

export interface ClaudeExplainerOptions {
  readonly secrets: SecretStorePort;
  readonly reportSource: ReportSource;
  readonly model?: string;
  readonly systemPrompt?: string;
}

type Effort = NonNullable<Anthropic.OutputConfig["effort"]>;

type Validator<T> = (raw: unknown, report: ScanReport) => ExplainerResult<T>;

export class ClaudeExplainerAdapter implements ExplainerPort {
  readonly id = "claude" as const;
  readonly model: string;
  private readonly secrets: SecretStorePort;
  private readonly reportSource: ReportSource;
  private readonly systemPrompt: string;

  constructor(options: ClaudeExplainerOptions) {
    this.secrets = options.secrets;
    this.reportSource = options.reportSource;
    this.model = resolveModel(options.model, CLAUDE_MODEL_PATTERN, DEFAULT_CLAUDE_MODEL);
    this.systemPrompt = options.systemPrompt ?? buildExplainerSystemPrompt(MACOS_CATALOG);
  }

  /** A configured Developer-mode provider is taken to be reachable; a failed call reports the reason. */
  async availability(_fresh?: boolean): Promise<AiAvailability> {
    return "available";
  }

  explain(input: ExplainInput, options?: ExplainOptions<Explanation>): Promise<ExplainerResult<Explanation>> {
    return this.request(explainTurns(input), EXPLANATION_JSON_SCHEMA, "low", validateExplanation, options);
  }

  prioritise(input: PrioritiseInput, options?: ExplainOptions<Prioritisation>): Promise<ExplainerResult<Prioritisation>> {
    return this.request(prioritiseTurns(input), PRIORITISATION_JSON_SCHEMA, "low", validatePrioritisationFor(input), options);
  }

  ask(input: AskInput, options?: ExplainOptions<Answer>): Promise<ExplainerResult<Answer>> {
    return this.request(askTurns(input), ANSWER_JSON_SCHEMA, "medium", validateAnswer, options);
  }

  /** One answer, shown as one partial; the chat block and the plain names replace the explainer prompt for this task. */
  chat(call: ChatCall, options?: ExplainOptions<ChatResult>): Promise<ExplainerResult<ChatResult>> {
    return this.request(chatTurns(call.input), CHAT_JSON_SCHEMA, "medium", chatValidator(call), options, buildChatInstructions(MACOS_CATALOG));
  }

  /** The checkup under its schema; the checkup block and the plain names replace the explainer prompt for this task. */
  checkup(input: CheckupInput, options?: ExplainOptions<Checkup>): Promise<ExplainerResult<Checkup>> {
    return this.request(checkupTurns(input), CHECKUP_JSON_SCHEMA, "low", checkupValidator(input), options, buildCheckupInstructions(MACOS_CATALOG));
  }

  reviewPasswords(input: PasswordAiInput, options?: ExplainOptions<PasswordAiPlan>): Promise<ExplainerResult<PasswordAiPlan>> {
    const turns = passwordReviewTurns(input);
    if (turns === null) return Promise.resolve(failure("rejected_output"));
    return this.request(turns, PASSWORD_AI_SCHEMA, "low", () => failure("rejected_output"), options, PASSWORD_AI_INSTRUCTIONS, raw => validatePasswordAiPlan(raw, input), 4096);
  }

  reviewEmail(input: EmailAiReviewInput, options?: ExplainOptions<EmailAiReview>): Promise<ExplainerResult<EmailAiReview>> {
    const turns = emailReviewTurns(input);
    if (turns === null) return Promise.resolve(failure("too_long"));
    return this.request(turns, EMAIL_AI_REVIEW_SCHEMA, "low", () => failure("rejected_output"), options, buildEmailReviewInstructions(), raw => validateEmailAiReview(raw, input), EMAIL_REVIEW_MAX_TOKENS);
  }

  briefSecurity(input: SecurityBriefingInput, options?: ExplainOptions<SecurityBriefingAI>): Promise<ExplainerResult<SecurityBriefingAI>> {
    const turns = securityBriefingTurns(input);
    if (turns === null) return Promise.resolve(failure("rejected_output"));
    return this.request(turns, SECURITY_BRIEFING_AI_SCHEMA, "low", () => failure("rejected_output"), options, buildSecurityBriefingInstructions(), raw => validateSecurityBriefing(raw, input), SECURITY_BRIEFING_MAX_TOKENS);
  }

  private async request<T>(
    turns: readonly ChatTurn[],
    schema: Record<string, unknown>,
    effort: Effort,
    validate: Validator<T>,
    options: ExplainOptions<T> | undefined,
    system: string = this.systemPrompt,
    validateWithoutReport?: (raw: unknown) => ExplainerResult<T>,
    maxTokens = MAX_TOKENS,
  ): Promise<ExplainerResult<T>> {
    const signal = options?.signal;
    const apiKey = await this.secrets.get("anthropic_api_key");
    if (apiKey === null || apiKey.length === 0) return failure("no_api_key");

    const report = validateWithoutReport === undefined ? await this.reportSource() : null;
    if (validateWithoutReport === undefined && report === null) return failure("unknown");

    const client = new Anthropic({
      apiKey,
      dangerouslyAllowBrowser: true,
      timeout: REQUEST_TIMEOUT_MS,
      maxRetries: 1,
    });

    let response: Anthropic.Message;
    try {
      response = await client.messages.create(
        {
          model: this.model,
          max_tokens: maxTokens,
          system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
          messages: turns.map((t): Anthropic.MessageParam => ({ role: t.role, content: t.content })),
          output_config: { effort, format: { type: "json_schema", schema } },
        },
        { signal: toAbortSignal(signal) ?? null },
      );
    } catch (error) {
      return failure(mapError(error));
    }

    if (response.stop_reason === "refusal") return failure("refused");

    const text = response.content.find((block): block is Anthropic.TextBlock => block.type === "text");
    if (text === undefined) return failure("rejected_output");

    const parsed = parseJson(text.text);
    if (!parsed.ok) return failure("rejected_output");

    const result = validateWithoutReport?.(parsed.value) ?? (report === null ? failure<T>("unknown") : validate(parsed.value, report));
    // A non-streaming provider shows its whole answer as one partial.
    if (result.ok) options?.onPartial?.(result.value);
    return result;
  }
}

/** Most specific class first. Never string-matches messages. */
function mapError(error: unknown): "auth" | "timeout" | "network" | "unknown" {
  if (error instanceof Anthropic.AuthenticationError) return "auth";
  if (error instanceof Anthropic.APIConnectionTimeoutError) return "timeout";
  if (error instanceof Anthropic.APIConnectionError) return "network";
  return "unknown";
}

/** The order may only name rules the prompt showed: every eligible rule less the ones the person chose to leave. */
function validatePrioritisationFor(input: PrioritiseInput): Validator<Prioritisation> {
  return (raw, report) => validatePrioritisation(raw, report, explainerEligibleRuleIds(report, acceptedIds(input.context)));
}
