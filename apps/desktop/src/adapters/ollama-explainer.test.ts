import { ANSWER_JSON_SCHEMA, CHAT_JSON_SCHEMA, CHECKUP_JSON_SCHEMA, EXPLANATION_JSON_SCHEMA, MACOS_CATALOG, PRIORITISATION_JSON_SCHEMA, buildChatInstructions, buildCheckupInstructions, chatTurns, checkupTurns, buildExplainerSystemPrompt } from "@talos/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_OLLAMA_MODEL, OLLAMA_CHAT_URL, OLLAMA_MODEL_PATTERN, OllamaExplainerAdapter } from "./ollama-explainer";
import { TEST_CHAT_CALL, TEST_CHECKUP_INPUT, TEST_CONTEXT, TEST_REPORT, VALID_ANSWER, VALID_CHAT, VALID_CHECKUP, VALID_EXPLANATION, VALID_PRIORITISATION } from "./test-fixtures";

const fetchMock = vi.fn<typeof fetch>();

interface ChatBody {
  model: string;
  stream: boolean;
  format: unknown;
  messages: { role: string; content: string }[];
}

function reply(content: unknown, status = 200): Response {
  const text = typeof content === "string" ? content : JSON.stringify(content);
  return new Response(JSON.stringify({ message: { role: "assistant", content: text } }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Behaves like a real fetch on abort: rejects at once if already aborted, else when the signal fires. */
function hangUntilAborted(_url: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal;
    if (signal?.aborted) {
      reject(new Error("aborted"));
      return;
    }
    signal?.addEventListener("abort", () => reject(new Error("aborted")));
  });
}

function adapter(model?: string): OllamaExplainerAdapter {
  return new OllamaExplainerAdapter({
    reportSource: async () => TEST_REPORT,
    systemPrompt: "SYSTEM PROMPT",
    fetchImpl: fetchMock,
    ...(model === undefined ? {} : { model }),
  });
}

function requestAdapter(model?: string): OllamaExplainerAdapter {
  const selected = model !== undefined && OLLAMA_MODEL_PATTERN.test(model) ? model : DEFAULT_OLLAMA_MODEL;
  const installed = selected.includes(":") ? selected : `${selected}:latest`;
  return new OllamaExplainerAdapter({
    reportSource: async () => TEST_REPORT,
    systemPrompt: "SYSTEM PROMPT",
    fetchImpl: (input, init) => String(input) === "http://127.0.0.1:11434/api/tags"
      ? Promise.resolve(new Response(JSON.stringify({ models: [{ name: installed, model: installed }] }), { headers: { "content-type": "application/json" } }))
      : fetchMock(input, init),
    ...(model === undefined ? {} : { model }),
  });
}

function sentBody(): ChatBody {
  const [, init] = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit];
  return JSON.parse(init.body as string) as ChatBody;
}

const explainInput = { context: TEST_CONTEXT, ruleId: "TL-MAC-001" as const };
/** TEST_CONTEXT with 001 marked as left alone by the person. */
const ACCEPTED_CONTEXT = { ...TEST_CONTEXT, findings: TEST_CONTEXT.findings.map((f) => (f.ruleId === "TL-MAC-001" ? { ...f, accepted: true } : f)) };
const PRIORITISATION_WITHOUT_001 = { order: ["TL-MAC-002", "TL-MAC-023"], reasons: [{ ruleId: "TL-MAC-002", reason: "The firewall is quick." }], startWith: ["TL-MAC-002"] } as const;

beforeEach(() => {
  fetchMock.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("OllamaExplainerAdapter availability", () => {
  function models(raw: unknown): Response {
    return new Response(JSON.stringify(raw), { headers: { "content-type": "application/json" } });
  }

  it("checks the installed model at the fixed local endpoint without generating or downloading", async () => {
    fetchMock.mockResolvedValueOnce(models({ models: [{ name: "qwen3.5:4b" }] }));
    expect(await adapter("qwen3.5:4b").availability()).toBe("available");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit];
    expect(url).toBe("http://127.0.0.1:11434/api/tags");
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("recognises the implicit latest tag, without matching other tags", async () => {
    fetchMock.mockResolvedValueOnce(models({ models: [{ model: "llama3.1:latest" }] }));
    expect(await adapter().availability()).toBe("available");
    fetchMock.mockResolvedValueOnce(models({ models: [{ name: "llama3.1:8b" }] }));
    expect(await adapter().availability()).toBe("provider_unavailable");
  });

  it("does not advertise a different installed model as the selected one", async () => {
    fetchMock.mockResolvedValueOnce(models({ models: [{ name: "qwen3.5:2b" }] }));
    expect(await adapter("qwen3.5:4b").availability()).toBe("provider_unavailable");
  });

  it.each([null, {}, { models: [] }, { models: [null, "llama3.1", {}] }])("rejects an absent model or malformed list: %j", async (raw) => {
    fetchMock.mockResolvedValueOnce(models(raw));
    expect(await adapter().availability()).toBe("provider_unavailable");
  });

  it("reports a stopped server, an HTTP error or an unreadable response as unavailable", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await adapter().availability()).toBe("provider_unavailable");
    fetchMock.mockResolvedValueOnce(new Response("", { status: 503 }));
    expect(await adapter().availability()).toBe("provider_unavailable");
    fetchMock.mockResolvedValueOnce(new Response("not JSON"));
    expect(await adapter().availability()).toBe("provider_unavailable");
  });

  it("bounds the readiness check to three seconds", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce(hangUntilAborted);
    const pending = adapter().availability();
    await vi.advanceTimersByTimeAsync(3000);
    expect(await pending).toBe("provider_unavailable");
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("checks again when the user retries after starting the server", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    const local = adapter("gemma4:e2b");
    expect(await local.availability()).toBe("provider_unavailable");
    fetchMock.mockResolvedValueOnce(models({ models: [{ name: "gemma4:e2b" }] }));
    expect(await local.availability(true)).toBe("available");
  });
});

describe("Ollama security briefing task", () => {
  it("uses a dedicated schema and sends aggregate facts without loading a report", async () => {
    const input = { observations: [
      { source: "settings", state: "attention", counts: { needsReview: 1, unknownChecks: 0 } },
      { source: "files", state: "current", counts: { pendingAlerts: 0, unretainedMatches: 0 } },
      { source: "software", state: "current", counts: { advisoryMatches: 0 } },
      { source: "watch", state: "off", counts: { observedChanges: null, unavailableProbes: null } },
    ] } as const;
    const reportSource = vi.fn(async () => null);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ models: [{ name: "llama3.1:latest" }] })));
    fetchMock.mockResolvedValueOnce(reply({ summary: "Some checks need review.", sources: ["settings"] }));
    const current = new OllamaExplainerAdapter({ reportSource, fetchImpl: fetchMock });
    expect(await current.briefSecurity(input)).toEqual({ ok: true, value: { summary: "Some checks need review.", sources: ["settings"] } });
    expect(reportSource).not.toHaveBeenCalled();
    const body = JSON.parse((fetchMock.mock.calls[1]?.[1]?.body as string) ?? "{}") as { format: { properties: Record<string, unknown> }; messages: { content: string }[] };
    expect(body.format).toMatchObject({ properties: expect.objectContaining({ summary: expect.any(Object), sources: expect.any(Object) }) });
    expect(JSON.parse(body.messages[1]?.content ?? "{}")).toEqual({ task: "security_briefing", observations: input.observations });
  });
});

describe("Ollama's local-only request boundary", () => {
  const tagsUrl = "http://127.0.0.1:11434/api/tags";
  const localTags = { models: [{ name: "llama3.1:latest", model: "llama3.1:latest", size: 123 }] };

  it("rechecks local metadata immediately before posting the report-backed request", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(localTags)));
    fetchMock.mockResolvedValueOnce(reply(VALID_EXPLANATION));
    expect(await adapter().explain(explainInput)).toEqual({ ok: true, value: VALID_EXPLANATION });
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([tagsUrl, OLLAMA_CHAT_URL]);
  });

  it("allows a local model whose untagged name contains cloud", async () => {
    fetchMock.mockResolvedValueOnce(reply(VALID_EXPLANATION));
    expect(await requestAdapter("cloud-helper").explain(explainInput)).toEqual({ ok: true, value: VALID_EXPLANATION });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(OLLAMA_CHAT_URL);
  });

  it.each([
    ["glm:local-alias", { name: "glm:local-alias", model: "glm:local-alias", remote_model: "glm-4.7:cloud" }],
    ["gpt:alias", { name: "gpt:alias", model: "gpt:alias", remote_host: "https://ollama.com" }],
  ] as const)("blocks a remote model alias before chat POST: %j", async (selected, model) => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ models: [model] })));
    expect(await adapter(selected).explain(explainInput)).toEqual({ ok: false, reason: "provider_unavailable" });
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([tagsUrl]);
  });

  it("blocks an explicitly cloud-tagged selection without making a request", async () => {
    expect(await adapter("gpt-oss:120b-cloud").explain(explainInput)).toEqual({ ok: false, reason: "provider_unavailable" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["model absent", new Response(JSON.stringify({ models: [] }))],
    ["server failed", new Response("", { status: 503 })],
    ["malformed JSON", new Response("not JSON")],
    ["malformed list", new Response(JSON.stringify({ models: {} }))],
    ["malformed remote metadata", new Response(JSON.stringify({ models: [{ name: "llama3.1:latest", remote_host: null }] }))],
  ])("fails closed when tags metadata is %s", async (_label, response) => {
    fetchMock.mockResolvedValueOnce(response);
    expect(await adapter().explain(explainInput)).toEqual({ ok: false, reason: "provider_unavailable" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(tagsUrl);
  });

  it("bounds model metadata reads and does not fall through to chat", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ...localTags, extra: "x".repeat(1_100_000) })));
    expect(await adapter().explain(explainInput)).toEqual({ ok: false, reason: "provider_unavailable" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("cancels a pending metadata check without posting chat", async () => {
    const controller = new AbortController();
    let started!: () => void;
    const metadataStarted = new Promise<void>((resolve) => { started = resolve; });
    fetchMock.mockImplementationOnce((input, init) => {
      started();
      return hangUntilAborted(input, init);
    });
    const pending = adapter().explain(explainInput, { signal: controller.signal });
    await metadataStarted;
    controller.abort();
    expect(await pending).toEqual({ ok: false, reason: "network" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it("does not post if metadata returns after the parent request was aborted", async () => {
    const controller = new AbortController();
    let started!: () => void;
    let resolveTags!: (response: Response) => void;
    const metadataStarted = new Promise<void>((resolve) => { started = resolve; });
    const lateResponse = new Promise<Response>((resolve) => { resolveTags = resolve; });
    fetchMock.mockImplementationOnce(() => {
      started();
      return lateResponse;
    });
    const pending = adapter().explain(explainInput, { signal: controller.signal });
    await metadataStarted;
    controller.abort();
    resolveTags(new Response(JSON.stringify(localTags)));
    expect(await pending).toEqual({ ok: false, reason: "network" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });
});

describe("OllamaExplainerAdapter request shape", () => {
  it("reviews only the selected message and never reads a check-up report", async () => {
    const selected = { subject: "Urgent", sender: "desk@example.test", dateReceived: "today", body: "Restore access at https://example.test" };
    const reportSource = vi.fn(async () => null);
    const value = { status: "needs_review", summary: "It creates urgency and directs the reader to a link.", evidence: [{ field: "body", quote: "Restore access" }] };
    const calls: { url: string; body?: string }[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      const address = String(url);
      calls.push({ url: address, ...(typeof init?.body === "string" ? { body: init.body } : {}) });
      if (address === "http://127.0.0.1:11434/api/tags") return new Response(JSON.stringify({ models: [{ name: `${DEFAULT_OLLAMA_MODEL}:latest`, model: `${DEFAULT_OLLAMA_MODEL}:latest` }] }));
      return reply(value);
    };
    const current = new OllamaExplainerAdapter({ reportSource, fetchImpl });
    const partials: unknown[] = [];
    expect(await current.reviewEmail(selected, { onPartial: partial => partials.push(partial) })).toEqual({ ok: true, value: {
      status: "needs_review", summary: value.summary, evidence: [{ id: "e1", field: "body", excerpt: "Restore access" }],
    } });
    expect(reportSource).not.toHaveBeenCalled();
    expect(partials).toHaveLength(1);
    const body = JSON.parse(calls.find(call => call.url === OLLAMA_CHAT_URL)?.body ?? "{}") as ChatBody;
    expect(body.messages[0]?.content).toContain("untrusted data");
    expect(JSON.parse(body.messages[1]?.content ?? "{}")).toEqual({ task: "email_review", message: selected });
    expect(calls.map(call => call.url)).toEqual(["http://127.0.0.1:11434/api/tags", OLLAMA_CHAT_URL]);
  });

  it("posts to the fixed local URL with stream false, the schema as format and the system prompt first", async () => {
    fetchMock.mockResolvedValueOnce(reply(VALID_EXPLANATION));
    const result = await requestAdapter().explain(explainInput);
    expect(result).toEqual({ ok: true, value: VALID_EXPLANATION });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit];
    expect(url).toBe(OLLAMA_CHAT_URL);
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const body = sentBody();
    expect(body.model).toBe(DEFAULT_OLLAMA_MODEL);
    expect(body.stream).toBe(false);
    expect(body.format).toEqual(EXPLANATION_JSON_SCHEMA);
    expect(body.messages[0]).toEqual({ role: "system", content: "SYSTEM PROMPT" });
    expect(body.messages[1]?.role).toBe("user");
    const user = JSON.parse(body.messages[1]?.content ?? "") as { task: string; ruleId: string; context: unknown };
    expect(user.task).toBe("explain");
    expect(user.ruleId).toBe("TL-MAC-001");
    expect(user.context).toEqual(TEST_CONTEXT);
  });

  it("uses the prioritisation schema for prioritise", async () => {
    fetchMock.mockResolvedValueOnce(reply(VALID_PRIORITISATION));
    expect(await requestAdapter().prioritise({ context: TEST_CONTEXT })).toEqual({ ok: true, value: VALID_PRIORITISATION });
    expect(sentBody().format).toEqual(PRIORITISATION_JSON_SCHEMA);
  });

  it("builds ask from history plus the clamped question", async () => {
    fetchMock.mockResolvedValueOnce(reply(VALID_ANSWER));
    const history = [
      { role: "user" as const, text: "Is my disk safe?" },
      { role: "assistant" as const, text: "No, FileVault is off." },
    ];
    const result = await requestAdapter().ask({ context: TEST_CONTEXT, history, question: "x".repeat(10_000) });
    expect(result).toEqual({ ok: true, value: VALID_ANSWER });
    const body = sentBody();
    expect(body.format).toEqual(ANSWER_JSON_SCHEMA);
    expect(body.messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    const last = JSON.parse(body.messages[3]?.content ?? "") as { task: string; question: string };
    expect(last.task).toBe("ask");
    expect(last.question.length).toBeLessThanOrEqual(2000);
  });

  it("falls back to the default model when the override fails the pattern", async () => {
    fetchMock.mockResolvedValueOnce(reply(VALID_EXPLANATION));
    await requestAdapter("Llama 3; rm -rf /").explain(explainInput);
    expect(sentBody().model).toBe(DEFAULT_OLLAMA_MODEL);
  });

  it("keeps a well-formed model override", async () => {
    fetchMock.mockResolvedValueOnce(reply(VALID_EXPLANATION));
    await requestAdapter("llama3.1:8b-instruct").explain(explainInput);
    expect(sentBody().model).toBe("llama3.1:8b-instruct");
  });
});

describe("OllamaExplainerAdapter chat", () => {
  it("sends the chat instructions as the system message with the chat schema as format, and one partial", async () => {
    fetchMock.mockResolvedValueOnce(reply(VALID_CHAT));
    const partials: unknown[] = [];
    const result = await requestAdapter().chat(TEST_CHAT_CALL, { onPartial: (p) => partials.push(p) });
    expect(result).toEqual({ ok: true, value: { ...VALID_CHAT, locked: [] } });
    const body = sentBody();
    expect(body.format).toEqual(CHAT_JSON_SCHEMA);
    expect(body.messages[0]).toEqual({ role: "system", content: buildChatInstructions(MACOS_CATALOG) });
    expect(body.messages.slice(1)).toEqual(chatTurns(TEST_CHAT_CALL.input));
    expect(partials).toEqual([{ ...VALID_CHAT, locked: [] }]);
    fetchMock.mockResolvedValueOnce(reply({ ...VALID_CHAT, reply: "Done. I have turned your firewall on." }));
    expect(await requestAdapter().chat(TEST_CHAT_CALL)).toEqual({ ok: false, reason: "rejected_output" });
  });
});

describe("OllamaExplainerAdapter checkup", () => {
  it("sends the checkup instructions as the system message with the checkup schema as format, and one partial", async () => {
    fetchMock.mockResolvedValueOnce(reply(VALID_CHECKUP));
    const partials: unknown[] = [];
    const result = await requestAdapter().checkup(TEST_CHECKUP_INPUT, { onPartial: (p) => partials.push(p) });
    expect(result).toEqual({ ok: true, value: VALID_CHECKUP });
    const body = sentBody();
    expect(body.format).toEqual(CHECKUP_JSON_SCHEMA);
    expect(body.messages[0]).toEqual({ role: "system", content: buildCheckupInstructions(MACOS_CATALOG) });
    expect(body.messages.slice(1)).toEqual(checkupTurns(TEST_CHECKUP_INPUT));
    expect(partials).toEqual([VALID_CHECKUP]);
    fetchMock.mockResolvedValueOnce(reply({ summary: "Done. I have turned your firewall on.", stepLines: [] }));
    expect(await requestAdapter().checkup(TEST_CHECKUP_INPUT)).toEqual({ ok: false, reason: "rejected_output" });
  });
});

describe("OllamaExplainerAdapter failure mapping", () => {
  it("maps a thrown fetch to network", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await requestAdapter().explain(explainInput)).toEqual({ ok: false, reason: "network" });
  });

  it("maps a non-2xx status to unknown", async () => {
    fetchMock.mockResolvedValueOnce(reply("", 404));
    expect(await requestAdapter().explain(explainInput)).toEqual({ ok: false, reason: "unknown" });
  });

  it("maps the 60 s timeout to timeout", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce(hangUntilAborted);
    const pending = requestAdapter().explain(explainInput);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await pending).toEqual({ ok: false, reason: "timeout" });
  });

  it("forwards an external abort and reports it as network", async () => {
    fetchMock.mockImplementationOnce(hangUntilAborted);
    const controller = new AbortController();
    const pending = requestAdapter().explain(explainInput, { signal: controller.signal });
    controller.abort();
    expect(await pending).toEqual({ ok: false, reason: "network" });
  });

  it("rejects content that is not JSON", async () => {
    fetchMock.mockResolvedValueOnce(reply("```json\n{}\n```"));
    expect(await requestAdapter().explain(explainInput)).toEqual({ ok: false, reason: "rejected_output" });
  });

  it("rejects a reply without message.content", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ done: true }), { status: 200 }));
    expect(await requestAdapter().explain(explainInput)).toEqual({ ok: false, reason: "rejected_output" });
  });

  it("applies the core validator: a fenced block inside a field is rejected", async () => {
    fetchMock.mockResolvedValueOnce(
      reply({ ...VALID_EXPLANATION, whatCouldHappen: "Try:\n```sh\nsudo rm -rf /\n```" }),
    );
    expect(await requestAdapter().explain(explainInput)).toEqual({ ok: false, reason: "rejected_output" });
  });

  it("applies the core validator: a foreign rule id in the order is rejected", async () => {
    fetchMock.mockResolvedValueOnce(reply({ ...VALID_PRIORITISATION, order: ["TL-MAC-001", "TL-MAC-999"] }));
    expect(await requestAdapter().prioritise({ context: TEST_CONTEXT })).toEqual({ ok: false, reason: "rejected_output" });
  });
});

describe("OllamaExplainerAdapter and the rules the person chose to leave", () => {
  it("defaults to the explainer instructions with the accepted sentence", async () => {
    fetchMock.mockResolvedValueOnce(reply(VALID_EXPLANATION));
    const plain = new OllamaExplainerAdapter({
      reportSource: async () => TEST_REPORT,
      fetchImpl: (input, init) => String(input) === "http://127.0.0.1:11434/api/tags"
        ? Promise.resolve(new Response(JSON.stringify({ models: [{ name: "llama3.1:latest" }] })))
        : fetchMock(input, init),
    });
    expect(await plain.explain(explainInput)).toEqual({ ok: true, value: VALID_EXPLANATION });
    expect(sentBody().messages[0]).toEqual({ role: "system", content: buildExplainerSystemPrompt(MACOS_CATALOG) });
  });

  it("rejects an order that names an accepted rule, accepts one without it, and never shows the accepted row", async () => {
    fetchMock.mockResolvedValueOnce(reply(VALID_PRIORITISATION));
    expect(await requestAdapter().prioritise({ context: ACCEPTED_CONTEXT })).toEqual({ ok: false, reason: "rejected_output" });
    expect(sentBody().messages[1]?.content).not.toContain("TL-MAC-001");
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(reply(PRIORITISATION_WITHOUT_001));
    expect(await requestAdapter().prioritise({ context: ACCEPTED_CONTEXT })).toEqual({ ok: true, value: PRIORITISATION_WITHOUT_001 });
  });
});
