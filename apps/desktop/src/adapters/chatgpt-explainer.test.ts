import { localPasswordPlan, passwordReviewTurns } from "@talos/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEV_MACHINE, MACOS_CATALOG, buildChatInstructions, buildCheckupInstructions, buildExplainerSystemPrompt, chatTurns, checkupTurns, evaluate, explainTurns, responsesRequestBody, toExplainerContext } from "@talos/core";
import type { Checkup, ChatResult, Explanation, SystemState, SecurityBriefingInput } from "@talos/core";
import { DEFAULT_SETTINGS } from "../settings";
import { CHATGPT_MAX_RESPONSE_BYTES, CHATGPT_MODELS_URL, CHATGPT_PARTIAL_EVERY_MS, CHATGPT_REQUEST_TIMEOUT_MS, CHATGPT_RESPONSES_URL, ChatGptExplainerAdapter, LIMIT_TTL_MS } from "./chatgpt-explainer";
import { TEST_CHAT_CALL, TEST_CHECKUP_INPUT, TEST_CONTEXT, TEST_REPORT, VALID_ANSWER, VALID_CHAT, VALID_CHECKUP, VALID_EXPLANATION, VALID_PRIORITISATION } from "./test-fixtures";

const NOW = "2026-10-16T12:00:00.000Z";
const TOKEN = "eyJ-secret-access-token-7f3a";

/** The sentinel sits in a display-only string that the derived document must drop. */
const SENTINEL = "SENTINEL_LOGIN_ITEM_7f3a";
const SENTINEL_STATE: SystemState = {
  ...DEV_MACHINE,
  sections: { ...DEV_MACHINE.sections, loginItems: { status: "ok", data: { count: 3, names: ["Docker", "Raycast", SENTINEL] } } },
};
const sentinelReport = evaluate(SENTINEL_STATE, MACOS_CATALOG, { now: NOW, os: "macos" });
const sentinelContext = toExplainerContext(sentinelReport, MACOS_CATALOG, DEFAULT_SETTINGS.profile);

function sse(events: readonly string[]): Response {
  const encoder = new TextEncoder();
  const chunks = events.map((e) => encoder.encode(e));
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks[i];
      i += 1;
      if (next === undefined) controller.close();
      else controller.enqueue(next);
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

function delta(text: string): string {
  return `event: response.output_text.delta\ndata: ${JSON.stringify({ type: "response.output_text.delta", delta: text })}\n\n`;
}

function completed(value: unknown): string {
  const text = JSON.stringify(value);
  return `event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: { output: [{ type: "message", content: [{ type: "output_text", text }] }] } })}\n\n`;
}

/** A complete answer streamed in pieces, so the adapter sees partial JSON. */
function streamed(value: unknown, pieces = 3): string[] {
  const text = JSON.stringify(value);
  const size = Math.ceil(text.length / pieces);
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(delta(text.slice(i, i + size)));
  out.push(completed(value));
  return out;
}

function errorResponse(status: number, body: unknown = { error: { code: "x", message: "no" } }): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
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

interface Harness {
  adapter: ChatGptExplainerAdapter;
  fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
  invoke: ReturnType<typeof vi.fn<(cmd: string, args?: Record<string, unknown>) => Promise<unknown>>>;
  sentBodies(): string[];
  sentInit(i?: number): RequestInit;
}

function harness(options: { model?: string; tokenModel?: string; tokenError?: string; status?: string; clock?: () => string } = {}): Harness {
  const fetchMock = vi.fn<typeof fetch>();
  const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>): Promise<unknown> => {
    if (cmd === "chatgpt_token") {
      if (options.tokenError !== undefined) throw options.tokenError;
      void args;
      return { accessToken: TOKEN, expiresAt: "2026-10-16T13:00:00.000Z", model: options.tokenModel ?? "gpt-5-account" };
    }
    if (cmd === "ai_provider_status") return { state: options.status ?? "available", until: null };
    return undefined;
  });
  const adapter = new ChatGptExplainerAdapter({
    reportSource: async () => TEST_REPORT,
    invoke,
    fetchImpl: fetchMock,
    now: options.clock ?? (() => NOW),
    ...(options.model === undefined ? {} : { model: options.model }),
  });
  return {
    adapter,
    fetchMock,
    invoke,
    sentBodies: () => fetchMock.mock.calls.filter((c) => c[1]?.method === "POST").map((c) => String((c[1] as RequestInit).body)),
    sentInit: (i = 0) => fetchMock.mock.calls[i]?.[1] as RequestInit,
  };
}

const explainInput = { context: TEST_CONTEXT, ruleId: "TL-MAC-001" as const };
const instructions = buildExplainerSystemPrompt(MACOS_CATALOG);
/** TEST_CONTEXT with 001 marked as left alone by the person. */
const ACCEPTED_CONTEXT = { ...TEST_CONTEXT, findings: TEST_CONTEXT.findings.map((f) => (f.ruleId === "TL-MAC-001" ? { ...f, accepted: true } : f)) };
const PRIORITISATION_WITHOUT_001 = { order: ["TL-MAC-002", "TL-MAC-023"], reasons: [{ ruleId: "TL-MAC-002", reason: "The firewall is quick." }], startWith: ["TL-MAC-002"] } as const;

describe("ChatGPT request recovery", () => {
  it("runs the dedicated aggregate security task, with no report context or raw partials", async () => {
    const observations: SecurityBriefingInput = { observations: [
      { source: "settings", state: "attention", counts: { needsReview: 1, unknownChecks: 0 } },
      { source: "files", state: "current", counts: { pendingAlerts: 0, unretainedMatches: 0 } },
      { source: "software", state: "current", counts: { advisoryMatches: 0 } },
      { source: "watch", state: "off", counts: { observedChanges: null, unavailableProbes: null } },
    ] };
    const h = harness();
    const reportSource = vi.fn(async () => null);
    h.fetchMock.mockResolvedValueOnce(sse([
      delta(JSON.stringify({ summary: "The computer is safe", sources: ["settings"] })),
      completed({ summary: "Some checks need review.", sources: ["settings"] }),
    ]));
    const adapter = new ChatGptExplainerAdapter({ reportSource, invoke: h.invoke, fetchImpl: h.fetchMock, now: () => NOW });
    const partials: unknown[] = [];
    expect(await adapter.briefSecurity(observations, { onPartial: value => partials.push(value) })).toEqual({ ok: true, value: { summary: "Some checks need review.", sources: ["settings"] } });
    expect(reportSource).not.toHaveBeenCalled();
    expect(partials).toEqual([{ summary: "Some checks need review.", sources: ["settings"] }]);
    const body = JSON.parse(h.sentBodies()[0]!) as { instructions: string; input: { content: string }[]; text: { format: { name: string } } };
    expect(body.text.format.name).toBe("security_briefing");
    expect(JSON.parse(body.input[0]!.content)).toEqual({ task: "security_briefing", observations: observations.observations });
    expect(body.instructions).toContain("no personal profile");
  });

  it("reviews the selected message as a separate task, without reading a report or forwarding raw partials", async () => {
    const selected = { subject: "Urgent", sender: "desk@example.test", dateReceived: "today", body: "Restore access at https://example.test" };
    const reportSource = vi.fn(async () => null);
    const h = harness();
    const adapter = new ChatGptExplainerAdapter({ reportSource, invoke: h.invoke, fetchImpl: h.fetchMock, now: () => NOW });
    const value = { status: "needs_review", summary: "It creates urgency and directs the reader to a link.", evidence: [{ field: "body", quote: "Restore access" }] };
    h.fetchMock.mockResolvedValueOnce(sse(streamed(value)));
    const partials: unknown[] = [];
    expect(await adapter.reviewEmail(selected, { onPartial: partial => partials.push(partial) })).toEqual({ ok: true, value: {
      status: "needs_review", summary: value.summary, evidence: [{ id: "e1", field: "body", excerpt: "Restore access" }],
    } });
    expect(reportSource).not.toHaveBeenCalled();
    expect(partials).toHaveLength(1);
    const body = JSON.parse(h.sentBodies()[0]!) as { instructions: string; input: { content: string }[]; text: { format: { name: string; schema: unknown } } };
    expect(body.instructions).toContain("untrusted data");
    expect(body.text.format.name).toBe("email_review");
    expect(JSON.parse(body.input[0]!.content)).toEqual({ task: "email_review", message: selected });
  });

  it("does not request an account token when cancellation arrives during report loading", async () => {
    let finishReport!: (report: typeof TEST_REPORT | null) => void;
    const report = new Promise<typeof TEST_REPORT | null>((resolve) => { finishReport = resolve; });
    const invoke = vi.fn(async (): Promise<unknown> => ({ accessToken: TOKEN, expiresAt: "", model: "gpt-5" }));
    const fetchMock = vi.fn<typeof fetch>();
    const adapter = new ChatGptExplainerAdapter({ reportSource: () => report, invoke, fetchImpl: fetchMock });
    const abort = new AbortController();
    const pending = adapter.explain(explainInput, { signal: abort.signal });

    abort.abort();
    finishReport(TEST_REPORT);

    expect(await pending).toEqual({ ok: false, reason: "cancelled" });
    expect(invoke).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("bounds an oversized non-success response before parsing provider error details", async () => {
    const h = harness();
    const cancel = vi.fn();
    h.fetchMock.mockResolvedValueOnce(new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(CHATGPT_MAX_RESPONSE_BYTES + 1)); },
      cancel,
    }), { status: 400 }));

    expect(await h.adapter.explain(explainInput)).toEqual({ ok: false, reason: "provider_unavailable" });
    expect(cancel).toHaveBeenCalledOnce();
    expect(h.fetchMock).toHaveBeenCalledOnce();
  });

  it("bounds an oversized model catalog and does not issue a model retry", async () => {
    const h = harness();
    const cancel = vi.fn();
    h.fetchMock
      .mockResolvedValueOnce(errorResponse(404, { error: { code: "model_not_found" } }))
      .mockResolvedValueOnce(new Response(new ReadableStream<Uint8Array>({
        start(controller) { controller.enqueue(new Uint8Array(CHATGPT_MAX_RESPONSE_BYTES + 1)); },
        cancel,
      }), { status: 200 }));

    expect(await h.adapter.explain(explainInput)).toEqual({ ok: false, reason: "provider_unavailable" });
    expect(cancel).toHaveBeenCalledOnce();
    expect(h.fetchMock).toHaveBeenCalledTimes(2);
  });

  it("a failed renewal leaves sign-in usable for a later request", async () => {
    const h=harness();h.invoke.mockRejectedValueOnce("provider_unavailable");
    expect(await h.adapter.explain(explainInput)).toEqual({ok:false,reason:"network"});
    expect(h.fetchMock).not.toHaveBeenCalled();expect(await h.adapter.availability()).toBe("available");
    h.fetchMock.mockResolvedValueOnce(sse(streamed(VALID_EXPLANATION)));
    expect(await h.adapter.explain(explainInput)).toEqual({ok:true,value:VALID_EXPLANATION});
  });
  it("the same deadline and Stop apply while waiting for native sign-in renewal", async () => {
    vi.useFakeTimers();const h=harness();h.invoke.mockImplementationOnce(()=>new Promise(()=>undefined));
    const pending=h.adapter.explain(explainInput);
    await vi.advanceTimersByTimeAsync(CHATGPT_REQUEST_TIMEOUT_MS);
    expect(await pending).toEqual({ok:false,reason:"timeout"});expect(h.fetchMock).not.toHaveBeenCalled();
    const other=harness();other.invoke.mockImplementationOnce(()=>new Promise(()=>undefined));
    const controller=new AbortController();const stopped=other.adapter.explain(explainInput,{signal:controller.signal});
    await vi.advanceTimersByTimeAsync(1);controller.abort();
    expect(await stopped).toEqual({ok:false,reason:"cancelled"});expect(other.fetchMock).not.toHaveBeenCalled();
  });
  it("accepts a completed reply without waiting for the connection to close", async () => {
    const h = harness(); const cancel = vi.fn();
    h.fetchMock.mockResolvedValueOnce(new Response(new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode(streamed(VALID_EXPLANATION).join(""))); }, cancel,
    })));
    expect(await h.adapter.explain(explainInput)).toEqual({ok:true,value:VALID_EXPLANATION});
    expect(cancel).toHaveBeenCalledOnce(); expect(h.fetchMock).toHaveBeenCalledOnce();
  });
  it("retries one transient HTTP failure with the same request and keeps the provider usable", async () => {
    const h = harness();
    h.fetchMock.mockResolvedValueOnce(errorResponse(503)).mockResolvedValueOnce(sse(streamed(VALID_EXPLANATION)));
    expect(await h.adapter.explain(explainInput)).toEqual({ok:true,value:VALID_EXPLANATION});
    expect(h.sentBodies()).toHaveLength(2); expect(h.sentBodies()[0]).toBe(h.sentBodies()[1]);
    expect(await h.adapter.availability()).toBe("available");
  });
  it("retries a connection failure or a server failure only before any output", async () => {
    for (const kind of ["connect","stream"]) {
      const h = harness();
      if(kind === "connect") h.fetchMock.mockRejectedValueOnce(new TypeError("network"));
      else h.fetchMock.mockResolvedValueOnce(sse(['data: {"type":"response.failed","response":{"error":{"code":"server_error"}}}\n\n']));
      h.fetchMock.mockResolvedValueOnce(sse(streamed(VALID_EXPLANATION)));
      expect(await h.adapter.explain(explainInput)).toEqual({ok:true,value:VALID_EXPLANATION});
      expect(h.fetchMock).toHaveBeenCalledTimes(2);
    }
  });
  it("stops after one retry and allows the next request without a sign-in reset", async () => {
    const h = harness(); h.fetchMock.mockImplementation(async () => errorResponse(502));
    expect(await h.adapter.explain(explainInput)).toEqual({ok:false,reason:"network"});
    expect(h.fetchMock).toHaveBeenCalledTimes(2);
    h.fetchMock.mockResolvedValueOnce(sse(streamed(VALID_EXPLANATION)));
    expect(await h.adapter.explain(explainInput)).toEqual({ok:true,value:VALID_EXPLANATION});
  });
  it("respects a longer server retry delay without forcing another request", async () => {
    const h = harness();const response=errorResponse(503);response.headers.set("retry-after","30");
    h.fetchMock.mockResolvedValueOnce(response);
    expect(await h.adapter.explain(explainInput)).toEqual({ok:false,reason:"network"});
    expect(h.fetchMock).toHaveBeenCalledOnce();
  });
  it("cancels during retry backoff without another request", async () => {
    vi.useFakeTimers();const h=harness();const controller=new AbortController();
    h.fetchMock.mockResolvedValueOnce(errorResponse(503));
    const pending=h.adapter.explain(explainInput,{signal:controller.signal});
    await vi.advanceTimersByTimeAsync(1);controller.abort();
    expect(await pending).toEqual({ok:false,reason:"cancelled"});expect(h.fetchMock).toHaveBeenCalledOnce();
  });
});

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("ChatGPT diagnostics and model fallback", () => {
  function catalog(models: readonly unknown[]): Response {
    return errorResponse(200, { models });
  }

  it("logs HTTP identifiers in development without the error message or credentials", async () => {
    const h = harness();
    const response = errorResponse(400, { error: { code: "bad_request", param: "input", message: `Private: ${TOKEN} ${SENTINEL}` } });
    response.headers.set("x-request-id", "req_123");
    h.fetchMock.mockResolvedValueOnce(response);
    await h.adapter.explain(explainInput);
    expect(console.warn).toHaveBeenCalledWith("[talos:chatgpt]", {
      phase: "http", task: "explain", model: "gpt-5-account", status: 400, code: "bad_request", param: "input", requestId: "req_123", shape: "error",
    });
    const logs = JSON.stringify(vi.mocked(console.warn).mock.calls);
    expect(logs).not.toContain(TOKEN);
    expect(logs).not.toContain(SENTINEL);
    expect(logs).not.toContain("Authorization");
  });

  it("records a direct-admission body as detail without treating it as an ineligible plan", async () => {
    const h = harness();
    h.fetchMock.mockResolvedValueOnce(errorResponse(403, { detail: `Private: ${TOKEN}` }));
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: false, reason: "provider_unavailable" });
    expect(console.warn).toHaveBeenCalledWith("[talos:chatgpt]", expect.objectContaining({ status: 403, code: null, shape: "detail" }));
    expect(await h.adapter.availability()).toBe("provider_unavailable");
    expect(h.fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(TOKEN);
  });

  it("does not write diagnostics in a production build", async () => {
    vi.stubEnv("DEV", false);
    const h = harness();
    h.fetchMock.mockImplementation(async () => errorResponse(503));
    await h.adapter.explain(explainInput);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("identifies token failures without logging an arbitrary IPC error", async () => {
    const h = harness({ tokenError: `Private: ${TOKEN}` });
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: false, reason: "provider_unavailable" });
    expect(console.warn).toHaveBeenCalledWith("[talos:chatgpt]", expect.objectContaining({ phase: "token", status: null, code: "token_unavailable" }));
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(TOKEN);
    expect(h.fetchMock).not.toHaveBeenCalled();
  });

  it("records a stream error code and the HTTP status", async () => {
    const h = harness();
    h.fetchMock.mockImplementation(async () => sse([`data: ${JSON.stringify({ type: "response.failed", response: { error: { code: "server_error", message: TOKEN } } })}\n\n`]));
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: false, reason: "network" });
    expect(console.warn).toHaveBeenCalledWith("[talos:chatgpt]", expect.objectContaining({ phase: "stream", status: 200, code: "server_error" }));
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(TOKEN);
    expect(h.fetchMock).toHaveBeenCalledTimes(2);
  });

  it("uses the next visible account model when the selected model is unavailable", async () => {
    const h = harness();
    h.fetchMock
      .mockResolvedValueOnce(errorResponse(404, { error: { code: "model_not_found", param: "model" } }))
      .mockResolvedValueOnce(catalog([{ slug: "hidden", visibility: "hidden" }, { slug: "gpt-5-account", visibility: "list" }, { slug: "gpt-next", visibility: "list" }]))
      .mockResolvedValueOnce(sse(streamed(VALID_EXPLANATION)));
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: true, value: VALID_EXPLANATION });
    expect(h.fetchMock).toHaveBeenNthCalledWith(2, CHATGPT_MODELS_URL, {
      method: "GET", headers: { Authorization: `Bearer ${TOKEN}`, Accept: "application/json" }, signal: h.sentInit().signal,
    });
    const bodies = h.sentBodies().map((text) => JSON.parse(text) as Record<string, unknown>);
    expect(bodies[1]).toEqual({ ...bodies[0], model: "gpt-next" });
    expect(h.invoke.mock.calls.filter(([cmd]) => cmd === "chatgpt_token")).toHaveLength(1);
    expect(await h.adapter.availability()).toBe("available");
  });

  it("changes the model, not the output format, when unsupported_capability names model", async () => {
    const h = harness({ model: "dev-model" });
    h.fetchMock
      .mockResolvedValueOnce(errorResponse(400, { error: { code: "subscription_sharing_unsupported_capability", param: "model" } }))
      .mockResolvedValueOnce(catalog([{ slug: "gpt-next", visibility: "list" }]))
      .mockResolvedValueOnce(sse(streamed(VALID_EXPLANATION)));
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: true, value: VALID_EXPLANATION });
    const bodies = h.sentBodies().map((text) => JSON.parse(text) as Record<string, unknown>);
    expect(bodies[1]).toEqual({ ...bodies[0], model: "gpt-next" });
    expect(bodies[1]).toHaveProperty("reasoning");
  });

  it("tries at most three distinct models, preserving catalog order and skipping duplicates", async () => {
    const h = harness();
    h.fetchMock
      .mockResolvedValueOnce(errorResponse(404, { error: { code: "model_not_found" } }))
      .mockResolvedValueOnce(catalog([{ slug: "gpt-5-account" }, { slug: "" }, { slug: "second" }, { slug: "second" }, { slug: "third" }, { slug: "fourth" }]))
      .mockResolvedValueOnce(errorResponse(403, { error: { code: "model_access_denied" } }))
      .mockResolvedValueOnce(errorResponse(404, { error: { code: "model_not_found" } }));
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: false, reason: "provider_unavailable" });
    expect(h.sentBodies().map((text) => (JSON.parse(text) as { model: string }).model)).toEqual(["gpt-5-account", "second", "third"]);
    expect(h.fetchMock).toHaveBeenCalledTimes(4);
    expect(await h.adapter.availability()).toBe("provider_unavailable");
  });

  it.each([403, 429, 500])("does not switch models for a general HTTP %i failure", async (status) => {
    const h = harness();
    h.fetchMock.mockImplementation(async () => errorResponse(status));
    await h.adapter.explain(explainInput);
    expect(h.fetchMock).toHaveBeenCalledTimes(status === 500 ? 2 : 1);
    expect(h.sentBodies().every(body => (JSON.parse(body) as {model:string}).model === "gpt-5-account")).toBe(true);
  });

  it("stops when the catalog fails and logs its status", async () => {
    const h = harness();
    h.fetchMock
      .mockResolvedValueOnce(errorResponse(404, { error: { code: "model_not_found" } }))
      .mockResolvedValueOnce(errorResponse(503, { error: { code: "subscription_sharing_usage_unavailable" } }));
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: false, reason: "provider_unavailable" });
    expect(h.fetchMock).toHaveBeenCalledTimes(2);
    expect(console.warn).toHaveBeenCalledWith("[talos:chatgpt]", expect.objectContaining({ phase: "models", status: 503, code: "subscription_sharing_usage_unavailable" }));
  });

  it("does not resend an exhausted model when the catalog has no alternatives", async () => {
    const h = harness();
    h.fetchMock
      .mockResolvedValueOnce(errorResponse(404, { error: { code: "model_not_found" } }))
      .mockResolvedValueOnce(catalog([{ slug: "gpt-5-account" }, { slug: "hidden", visibility: "hidden" }]));
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: false, reason: "provider_unavailable" });
    expect(h.fetchMock).toHaveBeenCalledTimes(2);
  });

  it("can refresh once after selecting an alternative and keeps that model on the retry", async () => {
    const h = harness();
    h.fetchMock
      .mockResolvedValueOnce(errorResponse(404, { error: { code: "model_not_found" } }))
      .mockResolvedValueOnce(catalog([{ slug: "second", visibility: "list" }]))
      .mockResolvedValueOnce(errorResponse(401))
      .mockResolvedValueOnce(sse(streamed(VALID_EXPLANATION)));
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: true, value: VALID_EXPLANATION });
    expect(h.sentBodies().map((text) => (JSON.parse(text) as { model: string }).model)).toEqual(["gpt-5-account", "second", "second"]);
    expect(h.invoke).toHaveBeenCalledWith("chatgpt_token", { forceRefresh: true });
  });

  it("cancels while fetching alternatives without sending another inference request", async () => {
    const h = harness();
    const controller = new AbortController();
    h.fetchMock
      .mockResolvedValueOnce(errorResponse(404, { error: { code: "model_not_found" } }))
      .mockImplementationOnce(hangUntilAborted);
    const result = h.adapter.explain(explainInput, { signal: controller.signal });
    await vi.waitFor(() => expect(h.fetchMock).toHaveBeenCalledTimes(2));
    controller.abort();
    expect(await result).toEqual({ ok: false, reason: "cancelled" });
    expect(h.sentBodies()).toHaveLength(1);
  });

  it("keeps the request deadline active until streaming finishes", async () => {
    vi.useFakeTimers();
    const h = harness();
    h.fetchMock.mockImplementationOnce(async (_url, init) => new Response(new ReadableStream({
      start(controller) {
        init?.signal?.addEventListener("abort", () => controller.error(new Error("aborted")));
      },
    }), { status: 200 }));
    const result = h.adapter.explain(explainInput);
    await vi.advanceTimersByTimeAsync(CHATGPT_REQUEST_TIMEOUT_MS);
    expect(await result).toEqual({ ok: false, reason: "timeout" });
  });

  it("uses the same deadline while fetching model alternatives", async () => {
    vi.useFakeTimers();
    const h = harness();
    h.fetchMock
      .mockResolvedValueOnce(errorResponse(404, { error: { code: "model_not_found" } }))
      .mockImplementationOnce(hangUntilAborted);
    const result = h.adapter.explain(explainInput);
    await vi.advanceTimersByTimeAsync(CHATGPT_REQUEST_TIMEOUT_MS);
    expect(await result).toEqual({ ok: false, reason: "timeout" });
    expect(h.fetchMock).toHaveBeenCalledTimes(2);
    expect(h.sentBodies()).toHaveLength(1);
  });
});

describe("ChatGptExplainerAdapter request shape", () => {
  it("posts the core request body byte for byte with the bearer token and SSE accept header", async () => {
    const h = harness();
    h.fetchMock.mockResolvedValueOnce(sse(streamed(VALID_EXPLANATION)));
    const result = await h.adapter.explain(explainInput);
    expect(result).toEqual({ ok: true, value: VALID_EXPLANATION });
    expect(h.fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = h.fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(CHATGPT_RESPONSES_URL);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", Accept: "text/event-stream" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.body).toBe(JSON.stringify(responsesRequestBody("explain", "gpt-5-account", instructions, explainTurns(explainInput))));
    expect(h.invoke).toHaveBeenCalledWith("chatgpt_token", { forceRefresh: false });
  });

  it("uses the Developer-mode model when set, else the account model from the token", async () => {
    const h = harness({ model: "gpt-5-mini" });
    h.fetchMock.mockResolvedValueOnce(sse(streamed(VALID_EXPLANATION)));
    await h.adapter.explain(explainInput);
    expect((JSON.parse(h.sentBodies()[0] ?? "") as { model: string }).model).toBe("gpt-5-mini");
    const blank = harness({ model: "  " });
    blank.fetchMock.mockResolvedValueOnce(sse(streamed(VALID_EXPLANATION)));
    await blank.adapter.explain(explainInput);
    expect((JSON.parse(blank.sentBodies()[0] ?? "") as { model: string }).model).toBe("gpt-5-account");
  });

  it("fails as provider_unavailable without a request when neither the override nor the token names a model", async () => {
    const h = harness({ tokenModel: "" });
    const result = await h.adapter.explain(explainInput);
    expect(result).toEqual({ ok: false, reason: "provider_unavailable" });
    expect(h.fetchMock).not.toHaveBeenCalled();
    const override = harness({ tokenModel: "", model: "gpt-5-mini" });
    override.fetchMock.mockResolvedValueOnce(sse(streamed(VALID_EXPLANATION)));
    await override.adapter.explain(explainInput);
    expect((JSON.parse(override.sentBodies()[0] ?? "") as { model: string }).model).toBe("gpt-5-mini");
  });

  it("sends only the derived document: a sentinel in a login item name never reaches the body", async () => {
    const h = harness();
    expect(JSON.stringify(sentinelReport)).toContain(SENTINEL);
    for (const call of [
      () => h.adapter.explain({ context: sentinelContext, ruleId: "TL-MAC-001" }),
      () => h.adapter.prioritise({ context: sentinelContext }),
      () => h.adapter.ask({ context: sentinelContext, history: [], question: "What first?" }),
    ]) {
      h.fetchMock.mockResolvedValueOnce(sse([completed({})]));
      await call();
    }
    const bodies = h.sentBodies();
    expect(bodies).toHaveLength(3);
    for (const body of bodies) {
      expect(body).not.toContain(SENTINEL);
      expect(body).not.toContain("Docker");
      expect(body).not.toContain(DEV_MACHINE.host.osBuild ?? "no-build");
      const parsed = JSON.parse(body) as { instructions: string; input: { content: string }[] };
      // The catalogue text lives in instructions only.
      expect(parsed.instructions).toBe(instructions);
      expect(JSON.stringify(parsed.input)).not.toContain("Why it matters:");
    }
  });

  it("does not keep the access token on the instance after the request", async () => {
    const h = harness();
    h.fetchMock.mockResolvedValueOnce(sse(streamed(VALID_EXPLANATION)));
    await h.adapter.explain(explainInput);
    expect(JSON.stringify(h.adapter)).not.toContain(TOKEN);
    expect(Object.values(h.adapter).some((v) => typeof v === "string" && v.includes(TOKEN))).toBe(false);
  });
});

describe("ChatGptExplainerAdapter streaming", () => {
  it("rejects and cancels an oversized provider stream before retaining its payload", async () => {
    const h = harness();
    const cancel = vi.fn();
    h.fetchMock.mockResolvedValueOnce(new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(CHATGPT_MAX_RESPONSE_BYTES + 1)); },
      cancel,
    }), { status: 200 }));
    const partials: Partial<Explanation>[] = [];

    expect(await h.adapter.explain(explainInput, { onPartial: (partial) => partials.push(partial) })).toEqual({ ok: false, reason: "rejected_output" });
    expect(h.sentInit().signal?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledOnce();
    expect(partials).toEqual([]);
    expect(h.fetchMock).toHaveBeenCalledOnce();
  });

  it("forwards partial snapshots in order, throttled, and validates the completed text", async () => {
    let t = Date.parse(NOW);
    const h = harness({ clock: () => new Date(t).toISOString() });
    const text = JSON.stringify(VALID_EXPLANATION);
    const cut = text.indexOf("whyItMattersForYou") + 30;
    const pieces = [delta(text.slice(0, cut)), delta(text.slice(cut, cut + 20)), delta(text.slice(cut + 20)), completed(VALID_EXPLANATION)];
    const encoder = new TextEncoder();
    let i = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const next = pieces[i];
        i += 1;
        t += CHATGPT_PARTIAL_EVERY_MS + 1;
        if (next === undefined) controller.close();
        else controller.enqueue(encoder.encode(next));
      },
    });
    h.fetchMock.mockResolvedValueOnce(new Response(body, { status: 200 }));
    const partials: Partial<Explanation>[] = [];
    const result = await h.adapter.explain(explainInput, { onPartial: (p) => partials.push(p) });
    expect(result).toEqual({ ok: true, value: VALID_EXPLANATION });
    expect(partials.length).toBeGreaterThanOrEqual(2);
    expect(partials[0]?.ruleId).toBe("TL-MAC-001");
    expect(String(partials[0]?.whyItMattersForYou)).toMatch(/^Anyone/);
    for (let k = 1; k < partials.length; k += 1) {
      expect(String(partials[k]?.whyItMattersForYou ?? "").length).toBeGreaterThanOrEqual(String(partials[k - 1]?.whyItMattersForYou ?? "").length);
    }
    expect(partials.at(-1)).toEqual(VALID_EXPLANATION);
  });

  it("validates prioritise against the eligible rule ids and ask against the report", async () => {
    const h = harness();
    h.fetchMock.mockResolvedValueOnce(sse(streamed(VALID_PRIORITISATION)));
    expect(await h.adapter.prioritise({ context: TEST_CONTEXT })).toEqual({ ok: true, value: VALID_PRIORITISATION });
    h.fetchMock.mockResolvedValueOnce(sse(streamed({ ...VALID_PRIORITISATION, order: ["TL-MAC-001"] })));
    expect((await h.adapter.prioritise({ context: TEST_CONTEXT })).ok).toBe(false);
    h.fetchMock.mockResolvedValueOnce(sse(streamed(VALID_ANSWER)));
    expect(await h.adapter.ask({ context: TEST_CONTEXT, history: [], question: "What first?" })).toEqual({ ok: true, value: VALID_ANSWER });
    const [, init] = h.fetchMock.mock.calls[0] as [string, RequestInit];
    expect((JSON.parse(String(init.body)) as { text: { format: { name: string } } }).text.format.name).toBe("prioritise");
  });

  it("a command-like partial aborts the stream and yields rejected_output", async () => {
    const h = harness();
    const bad = { ...VALID_EXPLANATION, whyItMattersForYou: "sudo rm -rf / now" };
    const text = JSON.stringify(bad);
    h.fetchMock.mockResolvedValueOnce(sse([delta(text.slice(0, 80)), delta(text.slice(80)), completed(bad)]));
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: false, reason: "rejected_output" });
    expect(h.sentInit().signal?.aborted).toBe(true);
  });

  it("a transient error after partial output is not replayed and does not invalidate sign-in", async () => {
    const h = harness();
    h.fetchMock.mockResolvedValueOnce(sse([delta("{"), 'event: error\ndata: {"type":"error","code":"server_error"}\n\n']));
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: false, reason: "network" });
    expect(h.fetchMock).toHaveBeenCalledTimes(1);
    expect(await h.adapter.availability()).toBe("available");
    expect(await h.adapter.availability(true)).toBe("available");
  });

  it("an abort maps to cancelled", async () => {
    const h = harness();
    h.fetchMock.mockImplementationOnce(hangUntilAborted);
    const controller = new AbortController();
    const pending = h.adapter.explain(explainInput, { signal: controller.signal });
    await vi.waitFor(() => expect(h.fetchMock).toHaveBeenCalledTimes(1));
    controller.abort();
    expect(await pending).toEqual({ ok: false, reason: "cancelled" });
    const already = harness();
    const aborted = new AbortController();
    aborted.abort();
    expect(await already.adapter.explain(explainInput, { signal: aborted.signal })).toEqual({ ok: false, reason: "cancelled" });
    expect(already.fetchMock).not.toHaveBeenCalled();
  });

  it("times out after 90 s", async () => {
    vi.useFakeTimers();
    const h = harness();
    h.fetchMock.mockImplementationOnce(hangUntilAborted);
    const pending = h.adapter.explain(explainInput);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(await pending).toEqual({ ok: false, reason: "timeout" });
  });
});

describe("ChatGptExplainerAdapter chat", () => {
  it("sends the chat instructions and the chat envelope under the chat schema, forwards { reply } partials, validates the intents", async () => {
    const h = harness();
    h.fetchMock.mockResolvedValueOnce(sse(streamed(VALID_CHAT, 4)));
    const partials: Partial<ChatResult>[] = [];
    const result = await h.adapter.chat(TEST_CHAT_CALL, { onPartial: (p) => partials.push(p) });
    expect(result).toEqual({ ok: true, value: { ...VALID_CHAT, locked: [] } });
    expect(h.sentBodies()[0]).toBe(JSON.stringify(responsesRequestBody("chat", "gpt-5-account", buildChatInstructions(MACOS_CATALOG), chatTurns(TEST_CHAT_CALL.input))));
    const body = JSON.parse(h.sentBodies()[0] ?? "{}") as { instructions: string; input: { content: string }[]; text: { format: { name: string } } };
    expect(body.instructions).toContain("For the chat task");
    expect(body.instructions).toContain("TL-MAC-001: FileVault is off");
    expect(body.text.format.name).toBe("chat");
    expect(body.input.at(-1)?.content).toContain('"task":"chat"');
    expect(body.input.at(-1)?.content).not.toContain("locked");
    expect(partials.length).toBeGreaterThan(0);
    for (const partial of partials) expect(Object.keys(partial)).toEqual(["reply"]);
    expect(VALID_CHAT.reply.startsWith(String(partials[0]?.reply))).toBe(true);
  });

  it("an app-voice partial aborts the stream as rejected_output before the text is shown further", async () => {
    const h = harness();
    const bad = { ...VALID_CHAT, reply: "Done. I have turned your firewall on for you." };
    const text = JSON.stringify(bad);
    h.fetchMock.mockResolvedValueOnce(sse([delta(text.slice(0, 20)), delta(text.slice(20)), completed(bad)]));
    const partials: Partial<ChatResult>[] = [];
    expect(await h.adapter.chat(TEST_CHAT_CALL, { onPartial: (p) => partials.push(p) })).toEqual({ ok: false, reason: "rejected_output" });
    expect(h.sentInit().signal?.aborted).toBe(true);
    expect(partials).toEqual([]);
  });

  it("response.incomplete is rejected_output and leaves availability alone; the usage-limit failed event is limit_reached and cached", async () => {
    const h = harness();
    h.fetchMock.mockResolvedValueOnce(sse([delta("{"), 'event: response.incomplete\ndata: {"type":"response.incomplete"}\n\n']));
    expect(await h.adapter.chat(TEST_CHAT_CALL)).toEqual({ ok: false, reason: "rejected_output" });
    // Nothing is cached, so availability asks Rust and gets the live answer.
    expect(await h.adapter.availability()).toBe("available");
    h.fetchMock.mockResolvedValueOnce(sse([delta("{"), 'event: response.failed\ndata: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}\n\n']));
    expect(await h.adapter.chat(TEST_CHAT_CALL)).toEqual({ ok: false, reason: "limit_reached" });
    const probes = h.invoke.mock.calls.filter((c) => c[0] === "ai_provider_status").length;
    expect(await h.adapter.availabilityDetail()).toEqual({ state: "limit_reached", until: null });
    expect(h.invoke.mock.calls.filter((c) => c[0] === "ai_provider_status")).toHaveLength(probes);
  });

  it("in the plainOutput session the chat sends the ask word and reads the ask shape with no intents", async () => {
    const h = harness();
    h.fetchMock
      .mockResolvedValueOnce(errorResponse(400, { error: { code: "subscription_sharing_unsupported_capability", message: "no" } }))
      .mockResolvedValueOnce(sse(streamed(VALID_EXPLANATION)))
      .mockResolvedValueOnce(sse(streamed({ answer: "Your disk is not locked. Use the button below.", relatedRuleIds: ["TL-MAC-001", "TL-MAC-999"], outsideScope: false })));
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: true, value: VALID_EXPLANATION });
    const partials: Partial<ChatResult>[] = [];
    const result = await h.adapter.chat(TEST_CHAT_CALL, { onPartial: (p) => partials.push(p) });
    expect(result).toEqual({ ok: true, value: { reply: "Your disk is not locked. Use the button below.", relatedRuleIds: ["TL-MAC-001"], outsideScope: false, intents: [], locked: [] } });
    const body = JSON.parse(h.sentBodies()[2] ?? "{}") as { instructions: string; input: { content: string }[]; text?: unknown };
    expect(body.text).toBeUndefined();
    expect(body.instructions).toBe(buildChatInstructions(MACOS_CATALOG));
    expect(body.input.at(-1)?.content).toContain('"task":"ask"');
    expect(body.input.at(-1)?.content).toContain('"allowed":');
    expect(partials.length).toBeGreaterThan(0);
    for (const partial of partials) expect(Object.keys(partial)).toEqual(["reply"]);
  });
});

describe("ChatGptExplainerAdapter checkup", () => {
  const checkupInstructions = buildCheckupInstructions(MACOS_CATALOG);

  it("sends the checkup instructions and envelope under the checkup schema without unsupported fields, and validates the reading", async () => {
    const h = harness();
    h.fetchMock.mockResolvedValueOnce(sse(streamed(VALID_CHECKUP, 4)));
    const partials: Partial<Checkup>[] = [];
    const result = await h.adapter.checkup(TEST_CHECKUP_INPUT, { onPartial: (p) => partials.push(p) });
    expect(result).toEqual({ ok: true, value: VALID_CHECKUP });
    expect(h.sentBodies()[0]).toBe(JSON.stringify(responsesRequestBody("checkup", "gpt-5-account", checkupInstructions, checkupTurns(TEST_CHECKUP_INPUT))));
    const body = JSON.parse(h.sentBodies()[0] ?? "{}") as { instructions: string; input: { content: string }[]; text: { format: { name: string } } };
    expect(body).not.toHaveProperty("max_output_tokens");
    expect(body.text.format.name).toBe("checkup");
    expect(body.instructions).toContain("For the checkup task");
    expect(body.instructions).toContain("TL-MAC-001: FileVault is off");
    expect(body.input.at(-1)?.content).toContain('"task":"checkup","moment":"plan"');
    expect(partials.length).toBeGreaterThan(0);
  });

  it("drops a line for an id outside stepRuleIds and a summary with a path, and rejects a reading with nothing left", async () => {
    const h = harness();
    const line = VALID_CHECKUP.stepLines[0];
    h.fetchMock.mockResolvedValueOnce(sse(streamed({ summary: "Look in ~/Library first.", stepLines: [line, { ruleId: "TL-MAC-023", line: "Not a step." }] })));
    expect(await h.adapter.checkup(TEST_CHECKUP_INPUT)).toEqual({ ok: true, value: { summary: null, stepLines: [line] } });
    h.fetchMock.mockResolvedValueOnce(sse(streamed({ summary: "Done. I have turned your firewall on.", stepLines: [] })));
    expect(await h.adapter.checkup(TEST_CHECKUP_INPUT)).toEqual({ ok: false, reason: "rejected_output" });
  });

  it("in the plainOutput session the schema goes, unsupported fields stay absent and the validator still runs", async () => {
    const h = harness();
    h.fetchMock
      .mockResolvedValueOnce(errorResponse(400, { error: { code: "subscription_sharing_unsupported_capability", message: "no" } }))
      .mockResolvedValueOnce(sse(streamed(VALID_CHECKUP)))
      .mockResolvedValueOnce(sse(streamed({ summary: "", stepLines: [] })));
    expect(await h.adapter.checkup(TEST_CHECKUP_INPUT)).toEqual({ ok: true, value: VALID_CHECKUP });
    expect(h.sentBodies()[1]).toBe(JSON.stringify(responsesRequestBody("checkup", "gpt-5-account", checkupInstructions, checkupTurns(TEST_CHECKUP_INPUT), { plainOutput: true })));
    expect(h.sentBodies()[1]).not.toContain('"text"');
    expect(h.sentBodies()[1]).not.toContain('"max_output_tokens"');
    expect(await h.adapter.checkup(TEST_CHECKUP_INPUT)).toEqual({ ok: false, reason: "rejected_output" });
  });

  it("the daily moment carries day and the daily rules drop a summary with a digit", async () => {
    const h = harness();
    const day = { score: 59, previousScore: 60, fixed: 0, appeared: 0, unreadable: 0, cycles: 2, changes: 0, worst: "calm" as const, calmStreak: 1, trend7: [null, null, null, null, null, 60, 59] };
    const daily = { ...TEST_CHECKUP_INPUT, moment: "daily" as const, stepRuleIds: [], day };
    h.fetchMock.mockResolvedValueOnce(sse(streamed({ summary: "Down 1 today, and your disk is still open.", stepLines: [] })));
    expect(await h.adapter.checkup(daily)).toEqual({ ok: false, reason: "rejected_output" });
    const body = JSON.parse(h.sentBodies()[0] ?? "{}") as { input: { content: string }[] };
    expect(body.input.at(-1)?.content).toContain('"moment":"daily"');
    expect(body.input.at(-1)?.content).toContain('"day":{"score":59');
    h.fetchMock.mockResolvedValueOnce(sse(streamed({ summary: "Nothing new showed up today and the one thing still open is your disk.", stepLines: [] })));
    expect(await h.adapter.checkup(daily)).toEqual({ ok: true, value: { summary: "Nothing new showed up today and the one thing still open is your disk.", stepLines: [] } });
  });
});

describe("ChatGptExplainerAdapter HTTP map", () => {
  it("401: one forced refresh and one retry, then needs_sign_in cached", async () => {
    const h = harness();
    h.fetchMock.mockResolvedValueOnce(errorResponse(401)).mockResolvedValueOnce(errorResponse(401));
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: false, reason: "needs_sign_in" });
    expect(h.fetchMock).toHaveBeenCalledTimes(2);
    const tokenCalls = h.invoke.mock.calls.filter((c) => c[0] === "chatgpt_token").map((c) => c[1]);
    expect(tokenCalls).toEqual([{ forceRefresh: false }, { forceRefresh: true }]);
    expect(await h.adapter.availabilityDetail()).toEqual({ state: "needs_sign_in", until: null });
    // A fresh probe clears the cache and asks Rust.
    expect(await h.adapter.availability(true)).toBe("available");
  });

  it("401 then success: the retry carries the refreshed token", async () => {
    const h = harness();
    h.fetchMock.mockResolvedValueOnce(errorResponse(401)).mockResolvedValueOnce(sse(streamed(VALID_EXPLANATION)));
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: true, value: VALID_EXPLANATION });
    expect(h.fetchMock).toHaveBeenCalledTimes(2);
  });

  it("429: limit_reached with until from the body, null when absent", async () => {
    const h = harness();
    h.fetchMock.mockResolvedValueOnce(errorResponse(429, { error: { code: "subscription_sharing_usage_limit_exceeded", message: "Try again in 2h" } }));
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: false, reason: "limit_reached" });
    expect(await h.adapter.availabilityDetail()).toEqual({ state: "limit_reached", until: "2026-10-16T14:00:00.000Z" });
    expect(h.fetchMock).toHaveBeenCalledTimes(1);
    // A fresh probe (Disconnect, a new sign-in) drops the reset time too and takes Rust's answer.
    h.invoke.mockResolvedValueOnce({ state: "not_connected", until: null });
    expect(await h.adapter.availabilityDetail(true)).toEqual({ state: "not_connected", until: null });
    expect(await h.adapter.availabilityDetail()).toEqual({ state: "available", until: null });
    const bare = harness();
    bare.fetchMock.mockResolvedValueOnce(errorResponse(429, { error: { code: "subscription_sharing_usage_limit_exceeded" } }));
    expect(await bare.adapter.explain(explainInput)).toEqual({ ok: false, reason: "limit_reached" });
    expect(await bare.adapter.availabilityDetail()).toEqual({ state: "limit_reached", until: null });
    expect(await bare.adapter.availabilityDetail(true)).toEqual({ state: "available", until: null });
  });

  it("a limit with a time in the past no longer blocks, without a fresh probe", async () => {
    let t = Date.parse(NOW);
    const h = harness({ clock: () => new Date(t).toISOString() });
    h.fetchMock.mockResolvedValueOnce(errorResponse(429, { error: { code: "x", message: "try again in 1m" } }));
    await h.adapter.explain(explainInput);
    expect(await h.adapter.availabilityDetail()).toEqual({ state: "limit_reached", until: "2026-10-16T12:01:00.000Z" });
    expect(h.invoke).not.toHaveBeenCalledWith("ai_provider_status", expect.anything());
    t += 59_000;
    expect((await h.adapter.availabilityDetail()).state).toBe("limit_reached");
    // The allowance comes back on its own: once the reset time has passed a cached probe asks Rust.
    t += 2_000;
    expect(await h.adapter.availabilityDetail()).toEqual({ state: "available", until: null });
    expect(h.invoke).toHaveBeenLastCalledWith("ai_provider_status", { provider: "chatgpt", fresh: false });
    expect(await h.adapter.availabilityDetail()).toEqual({ state: "available", until: null });
  });

  it("a limit with no reset time is forgotten after the TTL, like the Rust cache", async () => {
    let t = Date.parse(NOW);
    const h = harness({ clock: () => new Date(t).toISOString() });
    h.fetchMock.mockResolvedValueOnce(errorResponse(429, { error: { code: "subscription_sharing_usage_limit_exceeded" } }));
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: false, reason: "limit_reached" });
    t += LIMIT_TTL_MS - 1;
    expect(await h.adapter.availabilityDetail()).toEqual({ state: "limit_reached", until: null });
    expect(h.invoke).not.toHaveBeenCalledWith("ai_provider_status", expect.anything());
    t += 1;
    expect(await h.adapter.availabilityDetail()).toEqual({ state: "available", until: null });
    expect(h.invoke).toHaveBeenLastCalledWith("ai_provider_status", { provider: "chatgpt", fresh: false });
  });

  it("403: plan_not_eligible cached, the call reads as provider_unavailable", async () => {
    const h = harness();
    h.fetchMock.mockResolvedValueOnce(errorResponse(403, { error: { code: "subscription_sharing_user_not_eligible" } }));
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: false, reason: "provider_unavailable" });
    expect(await h.adapter.availability()).toBe("plan_not_eligible");
    expect(h.invoke).not.toHaveBeenCalledWith("ai_provider_status", expect.anything());
    // A fresh probe takes Rust's answer, so a Disconnect is seen.
    h.invoke.mockResolvedValueOnce({ state: "plan_not_eligible", until: null });
    expect(await h.adapter.availability(true)).toBe("plan_not_eligible");
    expect(await h.adapter.availability()).toBe("plan_not_eligible");
    expect(await h.adapter.availability(true)).toBe("available");
  });

  it("400 unsupported_capability: one plain retry and plain bodies for the rest of the session", async () => {
    const h = harness();
    h.fetchMock
      .mockResolvedValueOnce(errorResponse(400, { error: { code: "subscription_sharing_unsupported_capability", message: "no" } }))
      .mockResolvedValueOnce(sse(streamed(VALID_EXPLANATION)))
      .mockResolvedValueOnce(sse(streamed(VALID_EXPLANATION)));
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: true, value: VALID_EXPLANATION });
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: true, value: VALID_EXPLANATION });
    const bodies = h.sentBodies();
    expect(bodies).toHaveLength(3);
    expect(bodies[0]).toContain('"reasoning"');
    expect(bodies[1]).toBe(JSON.stringify(responsesRequestBody("explain", "gpt-5-account", instructions, explainTurns(explainInput), { plainOutput: true })));
    expect(bodies[2]).toBe(bodies[1]);
    // Once plain, a second 400 is not retried again.
    h.fetchMock.mockResolvedValueOnce(errorResponse(400, { error: { code: "subscription_sharing_unsupported_capability" } }));
    expect(await h.adapter.explain(explainInput)).toEqual({ ok: false, reason: "provider_unavailable" });
    expect(h.fetchMock).toHaveBeenCalledTimes(4);
  });

  it("nontransient 4xx errors require a fresh probe; network failures do not invalidate sign-in", async () => {
    for (const make of [() => errorResponse(418), () => errorResponse(400, { error: { code: "bad_request" } })]) {
      const h = harness();
      h.fetchMock.mockResolvedValueOnce(make());
      expect(await h.adapter.explain(explainInput)).toEqual({ ok: false, reason: "provider_unavailable" });
      expect(h.fetchMock).toHaveBeenCalledTimes(1);
      expect(await h.adapter.availability()).toBe("provider_unavailable");
      expect(await h.adapter.availability(true)).toBe("available");
    }
    const net = harness();
    net.fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await net.adapter.explain(explainInput)).toEqual({ ok: false, reason: "network" });
    expect(net.fetchMock).toHaveBeenCalledTimes(2);
    expect(await net.adapter.availability()).toBe("available");
  });

  it("maps the chatgpt_token errors", async () => {
    expect(await harness({ tokenError: "not_connected" }).adapter.explain(explainInput)).toEqual({ ok: false, reason: "not_configured" });
    expect(await harness({ tokenError: "not_offered" }).adapter.explain(explainInput)).toEqual({ ok: false, reason: "not_configured" });
    const signedOut = harness({ tokenError: "needs_sign_in" });
    expect(await signedOut.adapter.explain(explainInput)).toEqual({ ok: false, reason: "needs_sign_in" });
    expect(await signedOut.adapter.availability()).toBe("needs_sign_in");
    const down = harness({ tokenError: "provider_unavailable" });
    expect(await down.adapter.explain(explainInput)).toEqual({ ok: false, reason: "network" });
    expect(await down.adapter.availability()).toBe("available");
    expect(signedOut.fetchMock).not.toHaveBeenCalled();
  });
});

describe("ChatGptExplainerAdapter availability", () => {
  it("asks ai_provider_status with the provider and fresh flag and passes until through", async () => {
    const h = harness({ status: "not_connected" });
    expect(await h.adapter.availability()).toBe("not_connected");
    expect(h.invoke).toHaveBeenCalledWith("ai_provider_status", { provider: "chatgpt", fresh: false });
    await h.adapter.availability(true);
    expect(h.invoke).toHaveBeenLastCalledWith("ai_provider_status", { provider: "chatgpt", fresh: true });
    h.invoke.mockResolvedValueOnce({ state: "limit_reached", until: "2026-10-16T18:00:00.000Z" });
    expect(await h.adapter.availabilityDetail()).toEqual({ state: "limit_reached", until: "2026-10-16T18:00:00.000Z" });
    h.invoke.mockResolvedValueOnce("nonsense");
    expect(await h.adapter.availability()).toBe("provider_unavailable");
    h.invoke.mockRejectedValueOnce("boom");
    expect(await h.adapter.availability()).toBe("provider_unavailable");
  });

  it("shared() returns one instance per model override", () => {
    const a = ChatGptExplainerAdapter.shared({ reportSource: async () => null, model: "" });
    const b = ChatGptExplainerAdapter.shared({ reportSource: async () => null, model: "" });
    const c = ChatGptExplainerAdapter.shared({ reportSource: async () => null, model: "gpt-5" });
    expect(a).toBe(b);
    expect(c).not.toBe(a);
    expect(c.id).toBe("chatgpt");
  });
});

describe("ChatGptExplainerAdapter and the rules the person chose to leave", () => {
  it("sends the explainer instructions with the accepted sentence, rejects an order that names an accepted rule and accepts one without it", async () => {
    const h = harness();
    h.fetchMock.mockResolvedValueOnce(sse(streamed(VALID_PRIORITISATION)));
    expect(await h.adapter.prioritise({ context: ACCEPTED_CONTEXT })).toEqual({ ok: false, reason: "rejected_output" });
    const [, init] = h.fetchMock.mock.calls[0] as [string, RequestInit];
    const sent = JSON.parse(String(init.body)) as { instructions: string; input: unknown };
    expect(sent.instructions).toBe(buildExplainerSystemPrompt(MACOS_CATALOG));
    expect(sent.instructions).toContain("A finding marked accepted");
    // The document the model saw carries no accepted row at all.
    expect(JSON.stringify(sent.input)).not.toContain("TL-MAC-001");
    h.fetchMock.mockResolvedValueOnce(sse(streamed(PRIORITISATION_WITHOUT_001)));
    expect(await h.adapter.prioritise({ context: ACCEPTED_CONTEXT })).toEqual({ ok: true, value: PRIORITISATION_WITHOUT_001 });
  });
});


it("reviews password metadata using the dedicated OpenAI schema", async () => {
  const input = { totalAccounts: 1, sites: [{ id: "s1", host: "example.test", accounts: 1, weak: 1, reused: 0, exposed: 0, checked: 0, conflicts: 0 }] };
  const h = harness(); const plan = localPasswordPlan(input);
  h.fetchMock.mockResolvedValueOnce(sse(streamed(plan)));
  expect(await h.adapter.reviewPasswords(input)).toEqual({ ok: true, value: plan });
  const body = JSON.parse(h.sentBodies()[0]!);
  expect(body.text.format.name).toBe("password_review");
  expect(body.input).toEqual(passwordReviewTurns(input));
  expect(h.sentBodies()[0]).not.toContain("TL-MAC");
});
