import { afterEach, describe, expect, it, vi } from "vitest";
import { DEV_MACHINE, MACOS_CATALOG, buildOnDeviceChatInstructions, buildOnDeviceCheckupInstructions, buildOnDeviceExplainInstructions, buildOnDeviceInstructions, buildOnDevicePrompt, evaluate, toExplainerContext } from "@talos/core";
import type { ChatResult, CheckupInput, Explanation, SecurityBriefingInput } from "@talos/core";
import { DEFAULT_SETTINGS } from "../settings";
import { AppleExplainerAdapter, EMAIL_REVIEW_TIMEOUT_MS, SECURITY_BRIEFING_TIMEOUT_MS, mapAiError, snapshotHasCommandText } from "./apple-explainer";
import type { StreamEvent } from "./apple-explainer";
import { TEST_CHAT_CALL } from "./test-fixtures";

const report = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: "2026-10-15T10:00:00.000Z", os: "macos" });
const context = toExplainerContext(report, MACOS_CATALOG, DEFAULT_SETTINGS.profile);
const EXPLANATION: Explanation = { ruleId: "TL-MAC-001", whyItMattersForYou: "Your disk holds your photos.", whatCouldHappen: "A thief reads it.", urgency: "today" };

/** A fake ai:stream bus: the test emits events for the id the adapter sent to ai_generate. */
function bus(script: (id: string, emit: (e: Omit<StreamEvent, "id">) => void) => void | Promise<void>, provider: "apple" | "local" | "local_admin" = "apple", reportSource: () => Promise<typeof report | null> = async () => report) {
  let handler: ((e: StreamEvent) => void) | null = null;
  let generated: string[] = [];
  const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
    if (cmd === (`${provider === "apple" ? "ai" : provider}_availability`)) return "available";
    if (cmd === (`${provider === "apple" ? "ai" : provider}_generate`)) {
      const request = args?.["request"] as { id: string; task: string; instructions: string; prompt: string };
      generated.push(request.id);
      const emit = (e: Omit<StreamEvent, "id">) => handler?.({ id: request.id, ...e });
      // The engine resolves ai_generate once the stream has ended.
      await script(request.id, emit);
      return undefined;
    }
    return undefined;
  });
  const listen = vi.fn(async (_event: "ai:stream", h: (e: StreamEvent) => void) => {
    handler = h;
    return () => {
      handler = null;
    };
  });
  const adapter = new AppleExplainerAdapter({ provider, reportSource, invoke, listen });
  return { adapter, invoke, listen, get ids() { return generated; }, emit: (e: StreamEvent) => handler?.(e) };
}

afterEach(() => vi.useRealTimers());

describe("AppleExplainerAdapter chat", () => {
  /** The chat on the dev machine's report, so the allow-lists and the report agree. */
  const call = { ...TEST_CHAT_CALL, input: { ...TEST_CHAT_CALL.input, context, history: [{ role: "user" as const, text: "earlier" }, { role: "assistant" as const, text: "answer" }, { role: "user" as const, text: "x".repeat(500) }] } };

  it("sends the ask task with the chat instructions and the chat prompt, maps answer partials to reply, and derives no intents", async () => {
    const b = bus((_id, emit) => {
      emit({ kind: "partial", json: { answer: "Your disk" } });
      emit({ kind: "partial", json: { answer: "Your disk is not locked.", relatedRuleIds: ["TL-MAC-001"] } });
      emit({ kind: "done", json: { answer: "Your disk is not locked.", relatedRuleIds: ["TL-MAC-001", "TL-MAC-999"], outsideScope: false } });
    });
    const partials: Partial<ChatResult>[] = [];
    const result = await b.adapter.chat(call, { onPartial: (p) => partials.push(p) });
    expect(result).toEqual({ ok: true, value: { reply: "Your disk is not locked.", relatedRuleIds: ["TL-MAC-001"], outsideScope: false, intents: [], locked: [] } });
    expect(partials).toEqual([{ reply: "Your disk" }, { reply: "Your disk is not locked." }]);
    const request = (b.invoke.mock.calls.find((c) => c[0] === "ai_generate")?.[1] as { request: Record<string, unknown> }).request;
    expect(request["task"]).toBe("ask");
    expect(request["instructions"]).toBe(buildOnDeviceChatInstructions());
    const built = buildOnDevicePrompt("chat", context, MACOS_CATALOG, { question: call.input.question, history: call.input.history.slice(-2).map((t) => ({ ...t, text: t.text.slice(0, 400) })), undoneRuleIds: call.input.plan.stepRuleIds });
    expect(request["prompt"]).toBe(built.text);
    expect(String(request["prompt"]).length).toBeLessThan(5000);
    expect(String(request["prompt"])).toContain('"names":');
    expect(String(request["prompt"])).not.toContain("intents");
  });

  it("an app-voice partial cancels the request as rejected_output and records the cancel", async () => {
    const b = bus((_id, emit) => {
      emit({ kind: "partial", json: { answer: "I've turned on" } });
      emit({ kind: "done", json: { answer: "I've turned on your firewall.", relatedRuleIds: [], outsideScope: false } });
    });
    const partials: unknown[] = [];
    expect(await b.adapter.chat(call, { onPartial: (p) => partials.push(p) })).toEqual({ ok: false, reason: "rejected_output" });
    expect(b.invoke).toHaveBeenCalledWith("ai_cancel", { id: b.ids[0] });
    expect(partials).toEqual([]);
  });
});

describe("AppleExplainerAdapter checkup", () => {
  /** The plan moment on the dev machine's report: two step ids, a first launch. */
  const input: CheckupInput = { moment: "plan", context, stepRuleIds: ["TL-MAC-001", "TL-MAC-002"], fixedRuleIds: [], nextRuleId: null, previous: null };
  const SUMMARY = "Your Mac goes out with you and its disk is not locked. The firewall is the quick one and the app puts it first.";

  it("sends the wire task checkup with the checkup instructions and prompt; a done { summary } with no stepLines validates to an empty list", async () => {
    const b = bus((_id, emit) => emit({ kind: "done", json: { summary: SUMMARY } }));
    const partials: unknown[] = [];
    expect(await b.adapter.checkup(input, { onPartial: (p) => partials.push(p) })).toEqual({ ok: true, value: { summary: SUMMARY, stepLines: [] } });
    expect(partials).toEqual([]);
    const request = (b.invoke.mock.calls.find((c) => c[0] === "ai_generate")?.[1] as { request: Record<string, unknown> }).request;
    expect(request["task"]).toBe("checkup");
    expect(request["instructions"]).toBe(buildOnDeviceCheckupInstructions());
    const built = buildOnDevicePrompt("checkup", context, MACOS_CATALOG, { checkup: { moment: "plan", stepRuleIds: input.stepRuleIds, fixedRuleIds: [], nextRuleId: null, previous: null } });
    expect(request["prompt"]).toBe(built.text);
    expect(String(request["prompt"]).length).toBeLessThan(7000);
    expect(String(request["prompt"])).toContain('"task":"checkup","moment":"plan"');
    expect(String(request["prompt"])).toContain('"names":[{"ruleId":"TL-MAC-001"');
  });

  it("the daily moment carries day in the prompt and its rules drop a summary with a weekday; a fenced summary is rejected", async () => {
    const day = { score: 38, previousScore: null, fixed: 0, appeared: 1, unreadable: 0, cycles: 0, changes: 0, worst: "calm" as const, calmStreak: 0, trend7: [null, null, null, null, null, null, 38] };
    const daily: CheckupInput = { ...input, moment: "daily", stepRuleIds: [], day };
    const weekday = bus((_id, emit) => emit({ kind: "done", json: { summary: "Thursday was the day something new showed up." } }));
    expect(await weekday.adapter.checkup(daily)).toEqual({ ok: false, reason: "rejected_output" });
    const request = (weekday.invoke.mock.calls.find((c) => c[0] === "ai_generate")?.[1] as { request: Record<string, unknown> }).request;
    expect(String(request["prompt"])).toContain('"moment":"daily"');
    expect(String(request["prompt"])).toContain('"day":{"score":38');
    const fenced = bus((_id, emit) => emit({ kind: "done", json: { summary: "Run this:\n```\nls\n```" } }));
    expect(await fenced.adapter.checkup(input)).toEqual({ ok: false, reason: "rejected_output" });
    const busy = bus(() => {
      throw "busy";
    });
    expect(await busy.adapter.checkup(input)).toEqual({ ok: false, reason: "busy" });
  });
});

describe("AppleExplainerAdapter selected email review", () => {
  const selected = { subject: "Urgent", sender: "desk@example.test", dateReceived: "today", body: "Restore access at https://example.test" };
  const answer = { status: "needs_review", summary: "It creates urgency and directs the reader to a link.", evidence: [{ field: "body", quote: "Restore access" }] };

  it.each(["apple", "local", "local_admin"] as const)("uses only the selected message on %s without reading the check-up report", async provider => {
    const reportSource = vi.fn(async () => null);
    const b = bus((_id, emit) => emit({ kind: "done", json: answer }), provider, reportSource);
    const partials: unknown[] = [];
    expect(await b.adapter.reviewEmail(selected, { onPartial: value => partials.push(value) })).toEqual({ ok: true, value: {
      status: "needs_review", summary: answer.summary,
      evidence: [{ id: "e1", field: "body", excerpt: "Restore access" }],
    } });
    expect(reportSource).not.toHaveBeenCalled();
    expect(partials).toEqual([{ status: "needs_review", summary: answer.summary, evidence: [{ id: "e1", field: "body", excerpt: "Restore access" }] }]);
    const request = (b.invoke.mock.calls.find(call => call[0] === (`${provider === "apple" ? "ai" : provider}_generate`))?.[1] as { request: Record<string, unknown> }).request;
    expect(request.task).toBe("email_review");
    expect(request.instructions).toContain("untrusted data");
    const prompt = JSON.parse(request.prompt as string) as Record<string, unknown>;
    expect(Object.keys(prompt)).toEqual(["task", "message"]);
    expect(prompt.message).toEqual(selected);
  });

  it("times out when event-listener setup never settles", async () => {
    vi.useFakeTimers();
    const invoke = vi.fn(async () => undefined);
    const adapter = new AppleExplainerAdapter({ reportSource: async () => null, invoke, listen: () => new Promise(() => undefined) });
    const pending = adapter.reviewEmail(selected);
    await vi.advanceTimersByTimeAsync(EMAIL_REVIEW_TIMEOUT_MS);
    await expect(pending).resolves.toEqual({ ok: false, reason: "timeout" });
    expect(invoke).toHaveBeenCalledWith("ai_cancel", expect.objectContaining({ id: expect.any(String) }));
    vi.useRealTimers();
  });

  it("cancels while event-listener setup is still pending", async () => {
    const invoke = vi.fn(async () => undefined);
    const listen = vi.fn(() => new Promise<() => void>(() => undefined));
    const adapter = new AppleExplainerAdapter({ reportSource: async () => null, invoke, listen });
    const controller = new AbortController();
    const pending = adapter.reviewEmail(selected, { signal: controller.signal });
    controller.abort();
    await expect(pending).resolves.toEqual({ ok: false, reason: "cancelled" });
    await Promise.resolve();
    expect(invoke).toHaveBeenCalledWith("ai_cancel", expect.objectContaining({ id: expect.any(String) }));
  });

  it("times out a hanging native invoke, removes the listener, and ignores a late event", async () => {
    vi.useFakeTimers();
    const stream: { handler: ((event: StreamEvent) => void) | null } = { handler: null };
    const stop = vi.fn(() => { stream.handler = null; });
    const invoke = vi.fn(async (cmd: string) => {
      if (cmd === "ai_availability") return "available";
      if (cmd === "ai_generate") return new Promise(() => undefined);
      return undefined;
    });
    const listen = vi.fn(async (_event: "ai:stream", next: (event: StreamEvent) => void) => { stream.handler = next; return stop; });
    const adapter = new AppleExplainerAdapter({ reportSource: async () => null, invoke, listen });
    const pending = adapter.reviewEmail(selected);
    await vi.advanceTimersByTimeAsync(EMAIL_REVIEW_TIMEOUT_MS);
    await expect(pending).resolves.toEqual({ ok: false, reason: "timeout" });
    expect(stop).toHaveBeenCalledOnce();
    stream.handler?.({ id: "late", kind: "done", json: answer });
    expect(invoke).toHaveBeenCalledWith("ai_cancel", expect.objectContaining({ id: expect.any(String) }));
    vi.useRealTimers();
  });

  it("times out when native generation resolves without a terminal stream event", async () => {
    vi.useFakeTimers();
    const b = bus(() => undefined);
    const pending = b.adapter.reviewEmail(selected);
    await vi.advanceTimersByTimeAsync(EMAIL_REVIEW_TIMEOUT_MS);
    await expect(pending).resolves.toEqual({ ok: false, reason: "timeout" });
    expect(b.invoke).toHaveBeenCalledWith("ai_cancel", { id: b.ids[0] });
    vi.useRealTimers();
  });
});

describe("dedicated security briefing task", () => {
  const observations: SecurityBriefingInput = { observations: [
    { source: "settings", state: "attention", counts: { needsReview: 1, unknownChecks: 0 } },
    { source: "files", state: "current", counts: { pendingAlerts: 0, unretainedMatches: 0 } },
    { source: "software", state: "current", counts: { advisoryMatches: 0 } },
    { source: "watch", state: "off", counts: { observedChanges: null, unavailableProbes: null } },
  ] };

  it.each(["apple", "local", "local_admin"] as const)("sends only aggregate coverage through %s and drops raw partials", async provider => {
    const reportSource = vi.fn(async () => null);
    const b = bus((_id, emit) => {
      emit({ kind: "partial", json: { summary: "The computer is safe", sources: ["settings"] } });
      emit({ kind: "done", json: { summary: "Some checks need review.", sources: ["settings"] } });
    }, provider, reportSource);
    const partials: unknown[] = [];
    expect(await b.adapter.briefSecurity(observations, { onPartial: value => partials.push(value) })).toEqual({ ok: true, value: { summary: "Some checks need review.", sources: ["settings"] } });
    expect(reportSource).not.toHaveBeenCalled();
    expect(partials).toEqual([{ summary: "Some checks need review.", sources: ["settings"] }]);
    const request = (b.invoke.mock.calls.find(call => call[0] === (`${provider === "apple" ? "ai" : provider}_generate`))?.[1] as { request: Record<string, unknown> }).request;
    expect(request.task).toBe("security_briefing");
    expect(request.instructions).toContain(provider !== "apple" ? "closed aggregate security observations" : "local aggregate observations");
    expect(JSON.parse(request.prompt as string)).toEqual({ task: "security_briefing", observations: observations.observations });
  });

  it("rejects source ids that do not refer to an eligible input source", async () => {
    const b = bus((_id, emit) => emit({ kind: "done", json: { summary: "Some checks need review.", sources: ["files"] } }));
    expect(await b.adapter.briefSecurity(observations)).toEqual({ ok: false, reason: "rejected_output" });
  });

  it("bounds hung native setup and gives caller cancellation priority", async () => {
    vi.useFakeTimers();
    const invoke = vi.fn(async () => undefined);
    const hung = new AppleExplainerAdapter({ reportSource: async () => null, invoke, listen: () => new Promise(() => undefined) });
    const timed = hung.briefSecurity(observations);
    await vi.advanceTimersByTimeAsync(SECURITY_BRIEFING_TIMEOUT_MS);
    await expect(timed).resolves.toEqual({ ok: false, reason: "timeout" });
    expect(invoke).toHaveBeenCalledWith("ai_cancel", expect.objectContaining({ id: expect.any(String) }));
    const controller = new AbortController();
    const cancelled = hung.briefSecurity(observations, { signal: controller.signal });
    controller.abort();
    await expect(cancelled).resolves.toEqual({ ok: false, reason: "cancelled" });
    vi.useRealTimers();
  });
});

describe("AppleExplainerAdapter", () => {
  it("maps the availability states and treats a rejection as helper_unavailable", async () => {
    const ok = bus(() => undefined);
    expect(await ok.adapter.availability()).toBe("available");
    expect(ok.invoke).toHaveBeenCalledWith("ai_availability", { fresh: false });
    const bad = new AppleExplainerAdapter({ reportSource: async () => report, invoke: async () => "nope", listen: async () => () => undefined });
    expect(await bad.availability(true)).toBe("helper_unavailable");
    const dead = new AppleExplainerAdapter({ reportSource: async () => report, invoke: async () => { throw "boom"; }, listen: async () => () => undefined });
    expect(await dead.availability()).toBe("helper_unavailable");
  });

  it("forwards partials in order as whole snapshots and validates done against the report", async () => {
    const b = bus((_id, emit) => {
      emit({ kind: "partial", json: { whyItMattersForYou: "Your disk" } });
      emit({ kind: "partial", json: { whyItMattersForYou: "Your disk holds your photos.", whatCouldHappen: "A thief" } });
      emit({ kind: "done", json: EXPLANATION });
    });
    const partials: Partial<Explanation>[] = [];
    const result = await b.adapter.explain({ context, ruleId: "TL-MAC-001" }, { onPartial: (p) => partials.push(p) });
    expect(result).toEqual({ ok: true, value: EXPLANATION });
    expect(partials).toEqual([{ whyItMattersForYou: "Your disk" }, { whyItMattersForYou: "Your disk holds your photos.", whatCouldHappen: "A thief" }]);
    const request = (b.invoke.mock.calls.find((c) => c[0] === "ai_generate")?.[1] as { request: Record<string, unknown> }).request;
    expect(request["task"]).toBe("explain");
    expect(request["instructions"]).toBe(buildOnDeviceExplainInstructions());
    expect(request["instructions"]).not.toBe(buildOnDeviceInstructions());
    expect(String(request["prompt"])).toContain("TL-MAC-001");
    expect(String(request["id"])).toMatch(/^[a-z0-9]{1,16}$/);
  });

  it("a command-like partial cancels the request and yields rejected_output; a done that fails validation is rejected too", async () => {
    const b = bus((_id, emit) => {
      emit({ kind: "partial", json: { whyItMattersForYou: "sudo rm -rf / now" } });
      emit({ kind: "done", json: EXPLANATION });
    });
    const result = await b.adapter.explain({ context, ruleId: "TL-MAC-001" });
    expect(result).toEqual({ ok: false, reason: "rejected_output" });
    expect(b.invoke).toHaveBeenCalledWith("ai_cancel", { id: b.ids[0] });
    const wrong = bus((_id, emit) => emit({ kind: "done", json: { ...EXPLANATION, ruleId: "TL-MAC-999" } }));
    expect((await wrong.adapter.explain({ context, ruleId: "TL-MAC-001" })).ok).toBe(false);
  });

  it("ignores events after a cancel and for other ids, and an abort maps to cancelled", async () => {
    let release: () => void = () => undefined;
    const b = bus(() => new Promise<void>((r) => { release = r; }));
    const controller = new AbortController();
    const partials: unknown[] = [];
    const pending = b.adapter.explain({ context, ruleId: "TL-MAC-001" }, { signal: controller.signal, onPartial: (p) => partials.push(p) });
    await vi.waitFor(() => expect(b.ids.length).toBe(1));
    b.emit({ id: "other", kind: "partial", json: { whyItMattersForYou: "x" } });
    controller.abort();
    const result = await pending;
    expect(result).toEqual({ ok: false, reason: "cancelled" });
    expect(b.invoke).toHaveBeenCalledWith("ai_cancel", { id: b.ids[0] });
    b.emit({ id: b.ids[0] as string, kind: "partial", json: { whyItMattersForYou: "late" } });
    b.emit({ id: b.ids[0] as string, kind: "done", json: EXPLANATION });
    expect(partials).toEqual([]);
    release();
  });

  it("retries once without explanations on context_window, then reports too_long", async () => {
    let calls = 0;
    const prompts: string[] = [];
    const retried = bus((_id, emit) => {
      calls += 1;
      emit({ kind: "error", code: "context_window" });
    });
    retried.invoke.mockImplementation(async (cmd, args) => {
      if (cmd === "ai_availability") return "available";
      if (cmd === "ai_generate") {
        const request = args?.["request"] as { id: string; prompt: string };
        prompts.push(request.prompt);
        retried.ids.push(request.id);
        calls += 1;
        retried.emit({ id: request.id, kind: "error", code: "context_window" });
      }
      return undefined;
    });
    const result = await retried.adapter.prioritise({ context });
    expect(result).toEqual({ ok: false, reason: "too_long" });
    expect(calls).toBe(2);
    expect(prompts[1]?.length ?? 0).toBeLessThanOrEqual(prompts[0]?.length ?? 0);
    const second = bus((_id, emit) => {
      calls += 1;
      if (calls === 1) emit({ kind: "error", code: "context_window" });
      else emit({ kind: "done", json: { order: [], reasons: [], startWith: [] } });
    });
    calls = 0;
    const ok = await second.adapter.prioritise({ context: { ...context, findings: [] } });
    expect(ok.ok).toBe(true);
  });

  it("maps every helper error code and a busy rejection of ai_generate", async () => {
    expect(mapAiError("guardrail")).toBe("refused");
    expect(mapAiError("refusal")).toBe("refused");
    expect(mapAiError("unsupported_language")).toBe("refused");
    expect(mapAiError("assets_unavailable")).toBe("unavailable");
    expect(mapAiError("model_not_ready")).toBe("unavailable");
    expect(mapAiError("helper_unavailable")).toBe("unavailable");
    expect(mapAiError("helper_not_running")).toBe("unavailable");
    expect(mapAiError("timeout")).toBe("timeout");
    expect(mapAiError("rate_limited")).toBe("unavailable");
    expect(mapAiError("busy")).toBe("busy");
    expect(mapAiError("decoding")).toBe("rejected_output");
    expect(mapAiError("internal")).toBe("unknown");
    expect(mapAiError("cancelled")).toBe("cancelled");
    expect(mapAiError("context_window")).toBe("too_long");
    expect(mapAiError(undefined)).toBe("unknown");
    expect(mapAiError("whatever")).toBe("unknown");
    const b = bus((_id, emit) => emit({ kind: "error", code: "guardrail" }));
    expect(await b.adapter.ask({ context, history: [], question: "Why?" })).toEqual({ ok: false, reason: "refused" });
    const busy = bus(() => undefined);
    busy.invoke.mockImplementation(async (cmd) => {
      if (cmd === "ai_availability") return "available";
      if (cmd === "ai_generate") throw "busy";
      return undefined;
    });
    expect(await busy.adapter.explain({ context, ruleId: "TL-MAC-001" })).toEqual({ ok: false, reason: "busy" });
  });

  it("snapshotHasCommandText looks into nested strings", () => {
    expect(snapshotHasCommandText({ a: ["fine", { b: "sudo rm -rf /" }] })).toBe(true);
    expect(snapshotHasCommandText({ a: ["fine", 3, true] })).toBe(false);
  });
});

describe("AppleExplainerAdapter and the rules the person chose to leave", () => {
  it("the on-device prioritise prompt keeps every eligible rule but the accepted one, so the validator never allows it", () => {
    const left = toExplainerContext(report, MACOS_CATALOG, DEFAULT_SETTINGS.profile, ["TL-MAC-001"]);
    const built = buildOnDevicePrompt("prioritise", left, MACOS_CATALOG, {});
    expect(built.kept).not.toContain("TL-MAC-001");
    expect(built.text).not.toContain("TL-MAC-001");
    const all = buildOnDevicePrompt("prioritise", context, MACOS_CATALOG, {});
    expect(all.kept).toContain("TL-MAC-001");
    // The budget cap may let one more rule in once 001 is gone; every other kept rule is still there.
    for (const id of all.kept.filter((x) => x !== "TL-MAC-001")) expect(built.kept).toContain(id);
  });
});


describe("embedded local transport", () => {
  it("uses local commands and a grounded prompt, with no cloud fallback", async () => {
    const b=bus((_id,emit)=>emit({kind:"done",json:EXPLANATION}),"local");
    expect(await b.adapter.availability()).toBe("available");
    expect((await b.adapter.explain({context,ruleId:"TL-MAC-001"})).ok).toBe(true);
    expect(b.invoke.mock.calls.map(([command])=>command)).toEqual(["local_availability","local_generate"]);
    const request=(b.invoke.mock.calls[1]?.[1]?.["request"] as {prompt:string});
    const prompt=JSON.parse(request.prompt);
    expect(prompt.ruleId).toBe("TL-MAC-001");expect(prompt.catalog).toBeUndefined();
    expect(prompt.checks.find((check:{ruleId:string})=>check.ruleId==="TL-MAC-001").observation).toBe("FileVault is off");
  });
  it("keeps the same output rejection and cancellation rules", async () => {
    const b=bus((_id,emit)=>emit({kind:"partial",json:{answer:"```sh\nsudo rm -rf /\n```"}}),"local");
    expect(await b.adapter.ask({context,question:"How do I fix this?",history:[]})).toEqual({ok:false,reason:"rejected_output"});
    expect(b.invoke.mock.calls.map(([command])=>command)).toContain("local_cancel");
    expect(b.invoke.mock.calls.map(([command])=>command)).not.toContain("ai_generate");
  });
});
