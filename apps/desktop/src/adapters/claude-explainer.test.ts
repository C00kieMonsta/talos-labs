import Anthropic from "@anthropic-ai/sdk";
import { ANSWER_JSON_SCHEMA, CHAT_JSON_SCHEMA, CHECKUP_JSON_SCHEMA, EXPLANATION_JSON_SCHEMA, MACOS_CATALOG, PRIORITISATION_JSON_SCHEMA, buildChatInstructions, buildCheckupInstructions, buildExplainerSystemPrompt, chatTurns, checkupTurns, type SecretStorePort } from "@talos/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeExplainerAdapter, DEFAULT_CLAUDE_MODEL } from "./claude-explainer";
import { TEST_CHAT_CALL, TEST_CHECKUP_INPUT, TEST_CONTEXT, TEST_REPORT, VALID_ANSWER, VALID_CHAT, VALID_CHECKUP, VALID_EXPLANATION, VALID_PRIORITISATION } from "./test-fixtures";

const { createMock } = vi.hoisted(() => ({ createMock: vi.fn() }));

vi.mock("@anthropic-ai/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@anthropic-ai/sdk")>();
  class MockAnthropic extends actual.Anthropic {
    override messages = { create: createMock } as unknown as InstanceType<typeof actual.Anthropic>["messages"];
  }
  return { ...actual, default: MockAnthropic, Anthropic: MockAnthropic };
});

function textResponse(payload: unknown, stopReason: Anthropic.StopReason = "end_turn"): Anthropic.Message {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: DEFAULT_CLAUDE_MODEL,
    stop_reason: stopReason,
    stop_sequence: null,
    stop_details: null,
    container: null,
    diagnostics: null,
    content: [{ type: "text", text: typeof payload === "string" ? payload : JSON.stringify(payload), citations: null }],
    usage: {
      input_tokens: 1,
      output_tokens: 1,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
      cache_creation: null,
      server_tool_use: null,
      service_tier: null,
      inference_geo: null,
      iterations: null,
      speed: null,
      output_tokens_details: null,
    } as unknown as Anthropic.Usage,
  } as unknown as Anthropic.Message;
}

function secrets(key: string | null): SecretStorePort {
  return { get: vi.fn(async () => key), set: vi.fn(async () => undefined), delete: vi.fn(async () => undefined) };
}

function adapter(key: string | null = "sk-ant-test", model?: string): ClaudeExplainerAdapter {
  return new ClaudeExplainerAdapter({
    secrets: secrets(key),
    reportSource: async () => TEST_REPORT,
    systemPrompt: "SYSTEM PROMPT",
    ...(model === undefined ? {} : { model }),
  });
}

const explainInput = { context: TEST_CONTEXT, ruleId: "TL-MAC-001" as const };
/** TEST_CONTEXT with 001 marked as left alone by the person. */
const ACCEPTED_CONTEXT = { ...TEST_CONTEXT, findings: TEST_CONTEXT.findings.map((f) => (f.ruleId === "TL-MAC-001" ? { ...f, accepted: true } : f)) };
const PRIORITISATION_WITHOUT_001 = { order: ["TL-MAC-002", "TL-MAC-023"], reasons: [{ ruleId: "TL-MAC-002", reason: "The firewall is quick." }], startWith: ["TL-MAC-002"] } as const;

beforeEach(() => {
  createMock.mockReset();
});

describe("ClaudeExplainerAdapter request shape", () => {
  it("reviews one selected message with its separate schema and no report context", async () => {
    const selected = { subject: "Urgent", sender: "desk@example.test", dateReceived: "today", body: "Restore access at https://example.test" };
    createMock.mockResolvedValueOnce(textResponse({ status: "needs_review", summary: "It creates urgency and directs the reader to a link.", evidence: [{ field: "body", quote: "Restore access" }] }));
    const reportSource = vi.fn(async () => null);
    const current = new ClaudeExplainerAdapter({ secrets: secrets("sk-ant-test"), reportSource });
    expect(await current.reviewEmail(selected)).toEqual({ ok: true, value: {
      status: "needs_review", summary: "It creates urgency and directs the reader to a link.",
      evidence: [{ id: "e1", field: "body", excerpt: "Restore access" }],
    } });
    expect(reportSource).not.toHaveBeenCalled();
    const [params] = createMock.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
    expect(params.system?.[0]).toMatchObject({ text: expect.stringContaining("untrusted data") });
    expect(params.output_config?.format?.type).toBe("json_schema");
    expect(params.messages).toHaveLength(1);
    const envelope = JSON.parse(params.messages[0]?.content as string) as Record<string, unknown>;
    expect(envelope).toEqual({ task: "email_review", message: selected });
    expect(params).not.toHaveProperty("tools");
  });

  it("runs the dedicated security briefing from aggregate observations only", async () => {
    const input = { observations: [
      { source: "settings", state: "attention", counts: { needsReview: 1, unknownChecks: 0 } },
      { source: "files", state: "current", counts: { pendingAlerts: 0, unretainedMatches: 0 } },
      { source: "software", state: "current", counts: { advisoryMatches: 0 } },
      { source: "watch", state: "off", counts: { observedChanges: null, unavailableProbes: null } },
    ] } as const;
    const reportSource = vi.fn(async () => null);
    createMock.mockResolvedValueOnce(textResponse({ summary: "Some checks need review.", sources: ["settings"] }));
    const current = new ClaudeExplainerAdapter({ secrets: secrets("sk-ant-test"), reportSource });
    expect(await current.briefSecurity(input)).toEqual({ ok: true, value: { summary: "Some checks need review.", sources: ["settings"] } });
    expect(reportSource).not.toHaveBeenCalled();
    const [params] = createMock.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
    expect(params.system?.[0]).toMatchObject({ text: expect.stringContaining("local aggregate observations") });
    expect(params.output_config?.format?.type).toBe("json_schema");
    expect(params.messages).toHaveLength(1);
    expect(JSON.parse(params.messages[0]?.content as string)).toEqual({ task: "security_briefing", observations: input.observations });
    expect(params).not.toHaveProperty("tools");
  });

  it("sends the system prompt first with cache_control and a json_schema output format", async () => {
    createMock.mockResolvedValueOnce(textResponse(VALID_EXPLANATION));
    const result = await adapter().explain(explainInput);
    expect(result).toEqual({ ok: true, value: VALID_EXPLANATION });

    expect(createMock).toHaveBeenCalledTimes(1);
    const [params, options] = createMock.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming, { signal?: unknown }];
    expect(params.model).toBe(DEFAULT_CLAUDE_MODEL);
    expect(params.max_tokens).toBe(16000);
    expect(params.system).toEqual([{ type: "text", text: "SYSTEM PROMPT", cache_control: { type: "ephemeral" } }]);
    expect(params.output_config).toEqual({ effort: "low", format: { type: "json_schema", schema: EXPLANATION_JSON_SCHEMA } });
    expect(params).not.toHaveProperty("thinking");
    expect(params).not.toHaveProperty("tools");
    expect(params.messages).toHaveLength(1);
    expect(params.messages[0]?.role).toBe("user");
    const body = JSON.parse(params.messages[0]?.content as string) as { task: string; ruleId: string; context: unknown };
    expect(body.task).toBe("explain");
    expect(body.ruleId).toBe("TL-MAC-001");
    expect(body.context).toEqual(TEST_CONTEXT);
    expect(options).toHaveProperty("signal");
  });

  it("uses the prioritisation schema for prioritise", async () => {
    createMock.mockResolvedValueOnce(textResponse(VALID_PRIORITISATION));
    const result = await adapter().prioritise({ context: TEST_CONTEXT });
    expect(result).toEqual({ ok: true, value: VALID_PRIORITISATION });
    const [params] = createMock.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
    expect(params.output_config?.format).toEqual({ type: "json_schema", schema: PRIORITISATION_JSON_SCHEMA });
  });

  it("builds ask from clamped history plus the question, ending on a user turn", async () => {
    createMock.mockResolvedValueOnce(textResponse(VALID_ANSWER));
    const history = [
      { role: "user" as const, text: "Is my disk safe?" },
      { role: "assistant" as const, text: "No, FileVault is off." },
    ];
    const result = await adapter().ask({ context: TEST_CONTEXT, history, question: "What should I do first?" });
    expect(result).toEqual({ ok: true, value: VALID_ANSWER });
    const [params] = createMock.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
    expect(params.output_config).toEqual({ effort: "medium", format: { type: "json_schema", schema: ANSWER_JSON_SCHEMA } });
    expect(params.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(params.messages[0]?.content).toBe("Is my disk safe?");
    expect(params.messages[1]?.content).toBe("No, FileVault is off.");
    const last = JSON.parse(params.messages[2]?.content as string) as { task: string; question: string };
    expect(last.task).toBe("ask");
    expect(last.question).toBe("What should I do first?");
  });

  it("clamps a 10 kB question to the limit", async () => {
    createMock.mockResolvedValueOnce(textResponse(VALID_ANSWER));
    await adapter().ask({ context: TEST_CONTEXT, history: [], question: "x".repeat(10_000) });
    const [params] = createMock.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
    const last = JSON.parse(params.messages[0]?.content as string) as { question: string };
    expect(last.question.length).toBeLessThanOrEqual(2000);
  });

  it("falls back to the default model when the override is malformed", async () => {
    createMock.mockResolvedValueOnce(textResponse(VALID_EXPLANATION));
    await adapter("sk-ant-test", "gpt-4; rm -rf").explain(explainInput);
    const [params] = createMock.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
    expect(params.model).toBe(DEFAULT_CLAUDE_MODEL);
  });

  it("keeps a well-formed model override", async () => {
    createMock.mockResolvedValueOnce(textResponse(VALID_EXPLANATION));
    await adapter("sk-ant-test", "claude-sonnet-5").explain(explainInput);
    const [params] = createMock.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
    expect(params.model).toBe("claude-sonnet-5");
  });
});

describe("ClaudeExplainerAdapter chat", () => {
  it("sends the chat instructions as the system text with the chat schema at medium effort, and one partial", async () => {
    createMock.mockResolvedValueOnce(textResponse(VALID_CHAT));
    const partials: unknown[] = [];
    const result = await adapter().chat(TEST_CHAT_CALL, { onPartial: (p) => partials.push(p) });
    expect(result).toEqual({ ok: true, value: { ...VALID_CHAT, locked: [] } });
    const [params] = createMock.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
    expect(params.system).toEqual([{ type: "text", text: buildChatInstructions(MACOS_CATALOG), cache_control: { type: "ephemeral" } }]);
    expect(params.output_config).toEqual({ effort: "medium", format: { type: "json_schema", schema: CHAT_JSON_SCHEMA } });
    expect(params.messages).toEqual(chatTurns(TEST_CHAT_CALL.input).map((t) => ({ role: t.role, content: t.content })));
    expect(partials).toEqual([{ ...VALID_CHAT, locked: [] }]);
    createMock.mockResolvedValueOnce(textResponse({ ...VALID_CHAT, reply: "I've turned on your firewall" }));
    expect(await adapter().chat(TEST_CHAT_CALL)).toEqual({ ok: false, reason: "rejected_output" });
  });
});

describe("ClaudeExplainerAdapter checkup", () => {
  it("sends the checkup instructions as the system text with the checkup schema at low effort, and one partial", async () => {
    createMock.mockResolvedValueOnce(textResponse(VALID_CHECKUP));
    const partials: unknown[] = [];
    const result = await adapter().checkup(TEST_CHECKUP_INPUT, { onPartial: (p) => partials.push(p) });
    expect(result).toEqual({ ok: true, value: VALID_CHECKUP });
    const [params] = createMock.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
    expect(params.system).toEqual([{ type: "text", text: buildCheckupInstructions(MACOS_CATALOG), cache_control: { type: "ephemeral" } }]);
    expect(params.output_config).toEqual({ effort: "low", format: { type: "json_schema", schema: CHECKUP_JSON_SCHEMA } });
    expect(params.messages).toEqual(checkupTurns(TEST_CHECKUP_INPUT).map((t) => ({ role: t.role, content: t.content })));
    expect(partials).toEqual([VALID_CHECKUP]);
    createMock.mockResolvedValueOnce(textResponse({ summary: "I've turned on your firewall", stepLines: [] }));
    expect(await adapter().checkup(TEST_CHECKUP_INPUT)).toEqual({ ok: false, reason: "rejected_output" });
    expect(await adapter(null).checkup(TEST_CHECKUP_INPUT)).toEqual({ ok: false, reason: "no_api_key" });
  });
});

describe("ClaudeExplainerAdapter failure mapping", () => {
  it("returns no_api_key without calling the API when the keychain is empty", async () => {
    const result = await adapter(null).explain(explainInput);
    expect(result).toEqual({ ok: false, reason: "no_api_key" });
    expect(createMock).not.toHaveBeenCalled();
  });

  it("maps AuthenticationError to auth", async () => {
    createMock.mockRejectedValueOnce(new Anthropic.AuthenticationError(401, { type: "error" }, "invalid x-api-key", new Headers()));
    expect(await adapter().explain(explainInput)).toEqual({ ok: false, reason: "auth" });
  });

  it("maps APIConnectionTimeoutError to timeout", async () => {
    createMock.mockRejectedValueOnce(new Anthropic.APIConnectionTimeoutError());
    expect(await adapter().explain(explainInput)).toEqual({ ok: false, reason: "timeout" });
  });

  it("maps APIConnectionError to network", async () => {
    createMock.mockRejectedValueOnce(new Anthropic.APIConnectionError({ message: "fetch failed" }));
    expect(await adapter().explain(explainInput)).toEqual({ ok: false, reason: "network" });
  });

  it("maps RateLimitError and other APIErrors to unknown", async () => {
    createMock.mockRejectedValueOnce(new Anthropic.RateLimitError(429, { type: "error" }, "slow down", new Headers()));
    expect(await adapter().explain(explainInput)).toEqual({ ok: false, reason: "unknown" });
    createMock.mockRejectedValueOnce(new Anthropic.InternalServerError(500, { type: "error" }, "boom", new Headers()));
    expect(await adapter().explain(explainInput)).toEqual({ ok: false, reason: "unknown" });
  });

  it("maps a refusal stop reason to refused before reading content", async () => {
    createMock.mockResolvedValueOnce(textResponse(VALID_EXPLANATION, "refusal"));
    expect(await adapter().explain(explainInput)).toEqual({ ok: false, reason: "refused" });
  });

  it("rejects text that is not JSON", async () => {
    createMock.mockResolvedValueOnce(textResponse("```json\n{}\n```"));
    expect(await adapter().explain(explainInput)).toEqual({ ok: false, reason: "rejected_output" });
  });

  it("applies the core validator: a fenced block inside a field is rejected", async () => {
    createMock.mockResolvedValueOnce(
      textResponse({ ...VALID_EXPLANATION, whyItMattersForYou: "Run this:\n```sh\nsudo rm -rf /\n```" }),
    );
    expect(await adapter().explain(explainInput)).toEqual({ ok: false, reason: "rejected_output" });
  });

  it("applies the core validator: a non-permutation order is rejected", async () => {
    createMock.mockResolvedValueOnce(textResponse({ ...VALID_PRIORITISATION, order: ["TL-MAC-001", "TL-MAC-999"] }));
    expect(await adapter().prioritise({ context: TEST_CONTEXT })).toEqual({ ok: false, reason: "rejected_output" });
  });

  it("returns rejected_output when the response has no text block", async () => {
    const response = textResponse(VALID_EXPLANATION);
    createMock.mockResolvedValueOnce({ ...response, content: [] });
    expect(await adapter().explain(explainInput)).toEqual({ ok: false, reason: "rejected_output" });
  });
});

describe("ClaudeExplainerAdapter and the rules the person chose to leave", () => {
  it("defaults to the explainer instructions with the accepted sentence", async () => {
    createMock.mockResolvedValueOnce(textResponse(VALID_EXPLANATION));
    const plain = new ClaudeExplainerAdapter({ secrets: secrets("sk-ant-test"), reportSource: async () => TEST_REPORT });
    expect(await plain.explain(explainInput)).toEqual({ ok: true, value: VALID_EXPLANATION });
    const [params] = createMock.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
    expect(params.system).toEqual([{ type: "text", text: buildExplainerSystemPrompt(MACOS_CATALOG), cache_control: { type: "ephemeral" } }]);
  });

  it("rejects an order that names an accepted rule, accepts one without it, and never shows the accepted row", async () => {
    createMock.mockResolvedValueOnce(textResponse(VALID_PRIORITISATION));
    expect(await adapter().prioritise({ context: ACCEPTED_CONTEXT })).toEqual({ ok: false, reason: "rejected_output" });
    const [params] = createMock.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
    expect(params.messages[0]?.content as string).not.toContain("TL-MAC-001");
    createMock.mockResolvedValueOnce(textResponse(PRIORITISATION_WITHOUT_001));
    expect(await adapter().prioritise({ context: ACCEPTED_CONTEXT })).toEqual({ ok: true, value: PRIORITISATION_WITHOUT_001 });
  });
});
