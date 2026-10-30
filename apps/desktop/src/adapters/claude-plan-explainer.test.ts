import { localPasswordPlan, passwordReviewTurns } from "@talos/core";
import { describe, expect, it, vi } from "vitest";
import { MACOS_CATALOG, buildChatInstructions, buildCheckupInstructions, buildEmailReviewInstructions, buildExplainerSystemPrompt, chatTurns, checkupTurns, claudePromptFor, emailReviewTurns, explainTurns } from "@talos/core";
import type { Checkup, ChatResult, Explanation, SecurityBriefingInput } from "@talos/core";
import type { StreamEvent } from "./apple-explainer";
import { ClaudePlanExplainerAdapter, LIMIT_TTL_MS, mapClaudePlanError } from "./claude-plan-explainer";
import { TEST_CHAT_CALL, TEST_CHECKUP_INPUT, TEST_CONTEXT, TEST_REPORT, VALID_ANSWER, VALID_CHAT, VALID_CHECKUP, VALID_EXPLANATION, VALID_PRIORITISATION } from "./test-fixtures";

const NOW = "2026-10-16T12:00:00.000Z";

interface Generated {
  id: string;
  task: string;
  instructions: string;
  prompt: string;
}

/** A fake ai:stream bus: the test emits events for the id the adapter sent to claude_generate or claude_chat_turn. */
function bus(script: (id: string, emit: (e: Omit<StreamEvent, "id">) => void) => void | Promise<void>, status: unknown = { state: "available", until: null }, clock: () => string = () => NOW, reportSource: () => Promise<typeof TEST_REPORT | null> = async () => TEST_REPORT) {
  let handler: ((e: StreamEvent) => void) | null = null;
  const requests: Generated[] = [];
  const commands: string[] = [];
  const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>): Promise<unknown> => {
    if (cmd === "ai_provider_status") return status;
    if (cmd === "claude_generate" || cmd === "claude_chat_turn") {
      const request = args?.["request"] as Generated;
      requests.push(request);
      commands.push(cmd);
      const emit = (e: Omit<StreamEvent, "id">) => handler?.({ id: request.id, ...e });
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
  const adapter = new ClaudePlanExplainerAdapter({ reportSource, invoke, listen, now: clock });
  return { adapter, invoke, listen, requests, commands, emit: (e: StreamEvent) => handler?.(e) };
}

/** The command names invoke saw, in order. */
function invoked(b: ReturnType<typeof bus>): string[] {
  return b.invoke.mock.calls.map((c) => c[0]);
}

const explainInput = { context: TEST_CONTEXT, ruleId: "TL-MAC-001" as const };
/** TEST_CONTEXT with 001 marked as left alone by the person. */
const ACCEPTED_CONTEXT = { ...TEST_CONTEXT, findings: TEST_CONTEXT.findings.map((f) => (f.ruleId === "TL-MAC-001" ? { ...f, accepted: true } : f)) };
const PRIORITISATION_WITHOUT_001 = { order: ["TL-MAC-002", "TL-MAC-023"], reasons: [{ ruleId: "TL-MAC-002", reason: "The firewall is quick." }], startWith: ["TL-MAC-002"] } as const;

describe("ClaudePlanExplainerAdapter", () => {
  it("runs security briefing as a separate aggregate-only task with validated final output", async () => {
    const input: SecurityBriefingInput = { observations: [
      { source: "settings", state: "attention", counts: { needsReview: 1, unknownChecks: 0 } },
      { source: "files", state: "current", counts: { pendingAlerts: 0, unretainedMatches: 0 } },
      { source: "software", state: "current", counts: { advisoryMatches: 0 } },
      { source: "watch", state: "off", counts: { observedChanges: null, unavailableProbes: null } },
    ] };
    const reportSource = vi.fn(async () => null);
    const b = bus((_id, emit) => {
      emit({ kind: "partial", json: { summary: "The computer is safe", sources: ["settings"] } });
      emit({ kind: "done", json: { summary: "Some checks need review.", sources: ["settings"] } });
    }, undefined, undefined, reportSource);
    const partials: unknown[] = [];
    expect(await b.adapter.briefSecurity(input, { onPartial: value => partials.push(value) })).toEqual({ ok: true, value: { summary: "Some checks need review.", sources: ["settings"] } });
    expect(reportSource).not.toHaveBeenCalled();
    expect(partials).toEqual([{ summary: "Some checks need review.", sources: ["settings"] }]);
    expect(b.requests[0]?.task).toBe("security_briefing");
    expect(JSON.parse(b.requests[0]?.prompt ?? "{}")).toEqual({ turns: [{ role: "user", content: JSON.stringify({ task: "security_briefing", observations: input.observations }) }] });
  });

  it("runs email review as a separate report-free native task and only publishes validated output", async () => {
    const selected = { subject: "Urgent", sender: "desk@example.test", dateReceived: "today", body: "Restore access at https://example.test" };
    const reportSource = vi.fn(async () => null);
    const raw = { status: "needs_review", summary: "It creates urgency and directs the reader to a link.", evidence: [{ field: "body", quote: "Restore access" }] };
    const b = bus((_id, emit) => emit({ kind: "done", json: raw }), undefined, undefined, reportSource);
    expect(await b.adapter.reviewEmail(selected)).toEqual({ ok: true, value: { status: raw.status, summary: raw.summary, evidence: [{ id: "e1", field: "body", excerpt: "Restore access" }] } });
    expect(reportSource).not.toHaveBeenCalled();
    expect(b.requests[0]?.task).toBe("email_review");
    expect(b.requests[0]?.instructions).toBe(buildEmailReviewInstructions());
    expect(b.requests[0]?.prompt).toBe(claudePromptFor(emailReviewTurns(selected)!));
  });

  it("sends the frozen instructions and the core envelope on claude_generate, never a flag or a program", async () => {
    const b = bus((_id, emit) => emit({ kind: "done", json: VALID_EXPLANATION }));
    expect(await b.adapter.explain(explainInput)).toEqual({ ok: true, value: VALID_EXPLANATION });
    expect(b.requests).toHaveLength(1);
    const request = b.requests[0] as Generated;
    expect(request.id).toMatch(/^[a-z0-9]{1,16}$/);
    expect(request.task).toBe("explain");
    expect(request.instructions).toBe(buildExplainerSystemPrompt(MACOS_CATALOG));
    expect(request.prompt).toBe(claudePromptFor(explainTurns(explainInput)));
    expect(Object.keys(request).sort()).toEqual(["id", "instructions", "prompt", "task"]);
    expect(request.prompt).not.toContain("--");
    expect(request.prompt).not.toContain("Why it matters:");
    expect(b.listen).toHaveBeenCalledWith("ai:stream", expect.any(Function));
    // Listening started before the command was sent.
    expect(b.listen.mock.invocationCallOrder[0]).toBeLessThan(b.invoke.mock.invocationCallOrder.find((_, i) => b.invoke.mock.calls[i]?.[0] === "claude_generate") ?? 0);
  });

  it("forwards partial snapshots and validates done per task", async () => {
    const b = bus((_id, emit) => {
      emit({ kind: "partial", json: { whyItMattersForYou: "Anyone" } });
      emit({ kind: "partial", json: { whyItMattersForYou: "Anyone who picks", whatCouldHappen: "A" } });
      emit({ kind: "done", json: VALID_EXPLANATION });
    });
    const partials: Partial<Explanation>[] = [];
    expect(await b.adapter.explain(explainInput, { onPartial: (p) => partials.push(p) })).toEqual({ ok: true, value: VALID_EXPLANATION });
    expect(partials).toEqual([{ whyItMattersForYou: "Anyone" }, { whyItMattersForYou: "Anyone who picks", whatCouldHappen: "A" }]);
    const p = bus((_id, emit) => emit({ kind: "done", json: VALID_PRIORITISATION }));
    expect(await p.adapter.prioritise({ context: TEST_CONTEXT })).toEqual({ ok: true, value: VALID_PRIORITISATION });
    expect(p.requests[0]?.task).toBe("prioritise");
    const short = bus((_id, emit) => emit({ kind: "done", json: { ...VALID_PRIORITISATION, order: ["TL-MAC-001"] } }));
    expect((await short.adapter.prioritise({ context: TEST_CONTEXT })).ok).toBe(false);
    const a = bus((_id, emit) => emit({ kind: "done", json: VALID_ANSWER }));
    expect(await a.adapter.ask({ context: TEST_CONTEXT, history: [], question: "What first?" })).toEqual({ ok: true, value: VALID_ANSWER });
    expect(a.requests[0]?.task).toBe("ask");
  });

  it("a command-like partial cancels and yields rejected_output; a wrong done is rejected", async () => {
    const b = bus((_id, emit) => {
      emit({ kind: "partial", json: { whyItMattersForYou: "sudo rm -rf / now" } });
      emit({ kind: "done", json: VALID_EXPLANATION });
    });
    expect(await b.adapter.explain(explainInput)).toEqual({ ok: false, reason: "rejected_output" });
    expect(b.invoke).toHaveBeenCalledWith("claude_cancel", { id: b.requests[0]?.id });
    const wrong = bus((_id, emit) => emit({ kind: "done", json: { ...VALID_EXPLANATION, ruleId: "TL-MAC-999" } }));
    expect((await wrong.adapter.explain(explainInput)).ok).toBe(false);
  });

  it("an abort sends claude_cancel and maps to cancelled; later events for the id are ignored", async () => {
    let release: () => void = () => undefined;
    const b = bus(() => new Promise<void>((r) => { release = r; }));
    const controller = new AbortController();
    const partials: unknown[] = [];
    const pending = b.adapter.explain(explainInput, { signal: controller.signal, onPartial: (p) => partials.push(p) });
    await vi.waitFor(() => expect(b.requests.length).toBe(1));
    b.emit({ id: "other", kind: "partial", json: { whyItMattersForYou: "x" } });
    controller.abort();
    expect(await pending).toEqual({ ok: false, reason: "cancelled" });
    expect(b.invoke).toHaveBeenCalledWith("claude_cancel", { id: b.requests[0]?.id });
    b.emit({ id: b.requests[0]?.id ?? "", kind: "done", json: VALID_EXPLANATION });
    expect(partials).toEqual([]);
    release();
    const already = bus(() => undefined);
    const aborted = new AbortController();
    aborted.abort();
    expect(await already.adapter.explain(explainInput, { signal: aborted.signal })).toEqual({ ok: false, reason: "cancelled" });
    expect(already.requests).toHaveLength(0);
  });

  it("maps every stream error code and caches the provider states with until", async () => {
    expect(mapClaudePlanError("needs_sign_in")).toBe("needs_sign_in");
    expect(mapClaudePlanError("limit_reached")).toBe("limit_reached");
    expect(mapClaudePlanError("provider_unavailable")).toBe("provider_unavailable");
    expect(mapClaudePlanError("plan_not_eligible")).toBe("provider_unavailable");
    expect(mapClaudePlanError("rejected_output")).toBe("rejected_output");
    expect(mapClaudePlanError("timeout")).toBe("timeout");
    expect(mapClaudePlanError("cancelled")).toBe("cancelled");
    expect(mapClaudePlanError("busy")).toBe("busy");
    expect(mapClaudePlanError("internal")).toBe("unknown");
    expect(mapClaudePlanError(undefined)).toBe("unknown");
    expect(mapClaudePlanError("whatever")).toBe("unknown");

    const limit = bus((_id, emit) => emit({ kind: "error", code: "limit_reached", until: "2026-10-16T18:00:00.000Z" }));
    expect(await limit.adapter.explain(explainInput)).toEqual({ ok: false, reason: "limit_reached" });
    expect(await limit.adapter.availabilityDetail()).toEqual({ state: "limit_reached", until: "2026-10-16T18:00:00.000Z" });
    expect(limit.invoke).not.toHaveBeenCalledWith("ai_provider_status", expect.anything());
    // A fresh probe (Disconnect, a new sign-in) drops the reset time too and takes Rust's answer.
    expect(await limit.adapter.availabilityDetail(true)).toEqual({ state: "available", until: null });
    expect(limit.invoke).toHaveBeenLastCalledWith("ai_provider_status", { provider: "claude_plan", fresh: true });

    // The allowance comes back on its own: past `until` a cached probe falls through to Rust, which keeps its own TTL.
    let t = Date.parse(NOW);
    const expiring = bus((_id, emit) => emit({ kind: "error", code: "limit_reached", until: "2026-10-16T18:00:00.000Z" }), { state: "available", until: null }, () => new Date(t).toISOString());
    expect(await expiring.adapter.explain(explainInput)).toEqual({ ok: false, reason: "limit_reached" });
    t = Date.parse("2026-10-16T17:59:59.000Z");
    expect(await expiring.adapter.availabilityDetail()).toEqual({ state: "limit_reached", until: "2026-10-16T18:00:00.000Z" });
    expect(expiring.invoke).not.toHaveBeenCalledWith("ai_provider_status", expect.anything());
    t = Date.parse("2026-10-16T18:00:01.000Z");
    expect(await expiring.adapter.availabilityDetail()).toEqual({ state: "available", until: null });
    expect(expiring.invoke).toHaveBeenLastCalledWith("ai_provider_status", { provider: "claude_plan", fresh: false });
    // With no time from the provider the cached limit lasts the TTL.
    t = Date.parse(NOW);
    const bare = bus((_id, emit) => emit({ kind: "error", code: "limit_reached" }), { state: "available", until: null }, () => new Date(t).toISOString());
    expect(await bare.adapter.explain(explainInput)).toEqual({ ok: false, reason: "limit_reached" });
    t += LIMIT_TTL_MS - 1;
    expect(await bare.adapter.availabilityDetail()).toEqual({ state: "limit_reached", until: null });
    t += 1;
    expect(await bare.adapter.availabilityDetail()).toEqual({ state: "available", until: null });

    const signedOut = bus((_id, emit) => emit({ kind: "error", code: "needs_sign_in" }));
    expect(await signedOut.adapter.explain(explainInput)).toEqual({ ok: false, reason: "needs_sign_in" });
    expect(await signedOut.adapter.availability()).toBe("needs_sign_in");
    expect(await signedOut.adapter.availability(true)).toBe("available");

    const plan = bus((_id, emit) => emit({ kind: "error", code: "plan_not_eligible" }));
    expect(await plan.adapter.explain(explainInput)).toEqual({ ok: false, reason: "provider_unavailable" });
    expect(await plan.adapter.availability()).toBe("plan_not_eligible");
    expect(await plan.adapter.availability(true)).toBe("available");

    const down = bus((_id, emit) => emit({ kind: "error", code: "provider_unavailable" }));
    expect(await down.adapter.explain(explainInput)).toEqual({ ok: false, reason: "provider_unavailable" });
    expect(await down.adapter.availability()).toBe("provider_unavailable");
    expect(await down.adapter.availability(true)).toBe("available");
  });

  it("maps a rejected claude_generate", async () => {
    for (const [code, reason] of [["busy", "busy"], ["not_connected", "not_configured"], ["not_offered", "not_configured"], ["prompt_too_long", "unknown"]] as const) {
      const b = bus(() => undefined);
      b.invoke.mockImplementation(async (cmd) => {
        if (cmd === "claude_generate") throw code;
        return undefined;
      });
      expect(await b.adapter.explain(explainInput), code).toEqual({ ok: false, reason });
    }
  });

  it("availability asks ai_provider_status for claude_plan and tolerates bad answers", async () => {
    const b = bus(() => undefined, { state: "not_connected", until: null });
    expect(await b.adapter.availability()).toBe("not_connected");
    expect(b.invoke).toHaveBeenCalledWith("ai_provider_status", { provider: "claude_plan", fresh: false });
    const bad = bus(() => undefined, "nonsense");
    expect(await bad.adapter.availability(true)).toBe("provider_unavailable");
    const dead = bus(() => undefined);
    dead.invoke.mockRejectedValue("boom");
    expect(await dead.adapter.availability()).toBe("provider_unavailable");
    expect(ClaudePlanExplainerAdapter.shared(async () => null)).toBe(ClaudePlanExplainerAdapter.shared(async () => null));
    expect(ClaudePlanExplainerAdapter.shared(async () => null).id).toBe("claude_plan");
  });
});

describe("ClaudePlanExplainerAdapter chat", () => {
  it("sends the chat instructions and the chat envelope as task chat, forwards whole partials and validates the intents", async () => {
    const b = bus((_id, emit) => {
      emit({ kind: "partial", json: { reply: "Your disk" } });
      emit({ kind: "done", json: VALID_CHAT });
    });
    const partials: Partial<ChatResult>[] = [];
    expect(await b.adapter.chat(TEST_CHAT_CALL, { onPartial: (p) => partials.push(p) })).toEqual({ ok: true, value: { ...VALID_CHAT, locked: [] } });
    const request = b.requests[0] as Generated;
    expect(request.task).toBe("chat");
    expect(request.instructions).toBe(buildChatInstructions(MACOS_CATALOG));
    expect(request.prompt).toBe(claudePromptFor(chatTurns(TEST_CHAT_CALL.input)));
    expect(request.prompt).not.toContain("Why it matters:");
    expect(partials).toEqual([{ reply: "Your disk" }]);
    const other = bus((_id, emit) => emit({ kind: "done", json: VALID_EXPLANATION }));
    await other.adapter.explain(explainInput);
    expect((other.requests[0] as Generated).instructions).toBe(buildExplainerSystemPrompt(MACOS_CATALOG));
  });

  it("chat goes through claude_chat_turn with the chat instructions and the same envelope; explain, prioritise and ask stay on claude_generate", async () => {
    const b = bus((_id, emit) => emit({ kind: "done", json: VALID_CHAT }));
    expect(await b.adapter.chat(TEST_CHAT_CALL)).toEqual({ ok: true, value: { ...VALID_CHAT, locked: [] } });
    expect(b.commands).toEqual(["claude_chat_turn"]);
    const request = b.requests[0] as Generated;
    expect(Object.keys(request).sort()).toEqual(["id", "instructions", "prompt", "task"]);
    expect(request.instructions).toBe(buildChatInstructions(MACOS_CATALOG));
    expect(request.prompt).toBe(claudePromptFor(chatTurns(TEST_CHAT_CALL.input)));
    expect(b.invoke).toHaveBeenCalledWith("claude_chat_turn", { request });
    expect(b.invoke).not.toHaveBeenCalledWith("claude_generate", expect.anything());

    const e = bus((_id, emit) => emit({ kind: "done", json: VALID_EXPLANATION }));
    await e.adapter.explain(explainInput);
    const p = bus((_id, emit) => emit({ kind: "done", json: VALID_PRIORITISATION }));
    await p.adapter.prioritise({ context: TEST_CONTEXT });
    const a = bus((_id, emit) => emit({ kind: "done", json: VALID_ANSWER }));
    await a.adapter.ask({ context: TEST_CONTEXT, history: [], question: "What first?" });
    for (const other of [e, p, a]) {
      expect(other.commands).toEqual(["claude_generate"]);
      expect(invoked(other)).not.toContain("claude_chat_warm");
    }
  });

  it("a settled chat turn warms the next session", async () => {
    const done = bus((_id, emit) => emit({ kind: "done", json: VALID_CHAT }));
    await done.adapter.chat(TEST_CHAT_CALL);
    await vi.waitFor(() => expect(invoked(done)).toContain("claude_chat_warm"));
    const order = invoked(done);
    expect(order.indexOf("claude_chat_warm")).toBeGreaterThan(order.indexOf("claude_chat_turn"));
    expect(done.invoke).toHaveBeenCalledWith("claude_chat_warm", { request: { instructions: buildChatInstructions(MACOS_CATALOG) } });

    const failed = bus((_id, emit) => emit({ kind: "error", code: "provider_unavailable" }));
    expect(await failed.adapter.chat(TEST_CHAT_CALL)).toEqual({ ok: false, reason: "provider_unavailable" });
    await vi.waitFor(() => expect(invoked(failed)).toContain("claude_chat_warm"));

    const rejected = bus((_id, emit) => {
      emit({ kind: "partial", json: { reply: "Done. I have turned" } });
      emit({ kind: "done", json: VALID_CHAT });
    });
    expect(await rejected.adapter.chat(TEST_CHAT_CALL)).toEqual({ ok: false, reason: "rejected_output" });
    expect(rejected.invoke).toHaveBeenCalledWith("claude_cancel", { id: (rejected.requests[0] as Generated).id });
    await vi.waitFor(() => expect(invoked(rejected)).toContain("claude_chat_warm"));

    const busy = bus(() => undefined);
    busy.invoke.mockImplementation(async (cmd) => {
      if (cmd === "claude_chat_turn") throw "busy";
      return undefined;
    });
    expect(await busy.adapter.chat(TEST_CHAT_CALL)).toEqual({ ok: false, reason: "busy" });
    await vi.waitFor(() => expect(invoked(busy)).toContain("claude_chat_warm"));
  });

  it("warmChat sends the chat instructions to claude_chat_warm and swallows a rejection", async () => {
    const b = bus(() => undefined);
    await expect(b.adapter.warmChat()).resolves.toBeUndefined();
    expect(b.invoke).toHaveBeenCalledWith("claude_chat_warm", { request: { instructions: buildChatInstructions(MACOS_CATALOG) } });
    expect(b.invoke).toHaveBeenCalledTimes(1);
    const refused = bus(() => undefined);
    refused.invoke.mockRejectedValue("not_connected");
    await expect(refused.adapter.warmChat()).resolves.toBeUndefined();
    await expect(refused.adapter.warm()).resolves.toBeUndefined();
    expect(await refused.adapter.availability()).toBe("provider_unavailable");
  });

  it("endChat calls claude_chat_end", async () => {
    const b = bus(() => undefined);
    await expect(b.adapter.endChat()).resolves.toBeUndefined();
    expect(b.invoke).toHaveBeenCalledWith("claude_chat_end");
    expect(b.invoke).toHaveBeenCalledTimes(1);
    await b.adapter.reset();
    expect(invoked(b)).toEqual(["claude_chat_end", "claude_chat_end", "claude_chat_warm"]);
    const dead = bus(() => undefined);
    dead.invoke.mockRejectedValue("boom");
    await expect(dead.adapter.endChat()).resolves.toBeUndefined();
    await expect(dead.adapter.reset()).resolves.toBeUndefined();
  });

  it("off ends the session without warming the next one", async () => {
    const b = bus(() => undefined);
    await expect(b.adapter.off()).resolves.toBeUndefined();
    expect(invoked(b)).toEqual(["claude_chat_end"]);
    const dead = bus(() => undefined);
    dead.invoke.mockRejectedValue("boom");
    await expect(dead.adapter.off()).resolves.toBeUndefined();
  });

  it("off during a streaming turn: the turn settles as cancelled and nothing warms until the port's warm or reset", async () => {
    let release: () => void = () => undefined;
    const b = bus(() => new Promise<void>((r) => { release = r; }));
    const pending = b.adapter.chat(TEST_CHAT_CALL);
    await vi.waitFor(() => expect(b.requests.length).toBe(1));
    const id = (b.requests[0] as Generated).id;
    await b.adapter.off();
    // Rust's end_chat cancels the turn in flight; the stream reports it.
    b.emit({ id, kind: "error", code: "cancelled" });
    release();
    expect(await pending).toEqual({ ok: false, reason: "cancelled" });
    await new Promise((r) => setTimeout(r, 0));
    expect(invoked(b)).toEqual(["claude_chat_turn", "claude_chat_end"]);
    await b.adapter.warm();
    expect(invoked(b)).toEqual(["claude_chat_turn", "claude_chat_end", "claude_chat_warm"]);
    // Back on: a settled turn warms again.
    const again = bus((_id, emit) => emit({ kind: "done", json: VALID_CHAT }));
    await again.adapter.off();
    await again.adapter.reset();
    await again.adapter.chat(TEST_CHAT_CALL);
    await vi.waitFor(() => expect(invoked(again)).toEqual(["claude_chat_end", "claude_chat_end", "claude_chat_warm", "claude_chat_turn", "claude_chat_warm"]));
  });

  it("an app-voice partial cancels the request as rejected_output and records the cancel", async () => {
    const b = bus((_id, emit) => {
      emit({ kind: "partial", json: { reply: "Done. I have turned" } });
      emit({ kind: "done", json: VALID_CHAT });
    });
    const partials: unknown[] = [];
    expect(await b.adapter.chat(TEST_CHAT_CALL, { onPartial: (p) => partials.push(p) })).toEqual({ ok: false, reason: "rejected_output" });
    expect(b.invoke).toHaveBeenCalledWith("claude_cancel", { id: (b.requests[0] as Generated).id });
    expect(partials).toEqual([]);
    const foreign = bus((_id, emit) => emit({ kind: "done", json: { ...VALID_CHAT, intents: [{ kind: "fix_rule", ruleId: "TL-MAC-999" }] } }));
    expect(await foreign.adapter.chat(TEST_CHAT_CALL)).toEqual({ ok: true, value: { ...VALID_CHAT, intents: [], locked: [] } });
  });
});

describe("ClaudePlanExplainerAdapter and the rules the person chose to leave", () => {
  it("rejects an order that names an accepted rule, accepts one without it, and never shows the accepted row", async () => {
    const named = bus((_id, emit) => emit({ kind: "done", json: VALID_PRIORITISATION }));
    expect(await named.adapter.prioritise({ context: ACCEPTED_CONTEXT })).toEqual({ ok: false, reason: "rejected_output" });
    expect(named.requests[0]?.instructions).toContain("A finding marked accepted");
    expect(named.requests[0]?.prompt).not.toContain("TL-MAC-001");
    const without = bus((_id, emit) => emit({ kind: "done", json: PRIORITISATION_WITHOUT_001 }));
    expect(await without.adapter.prioritise({ context: ACCEPTED_CONTEXT })).toEqual({ ok: true, value: PRIORITISATION_WITHOUT_001 });
  });
});

describe("ClaudePlanExplainerAdapter checkup", () => {
  it("sends task checkup with the checkup instructions and envelope on claude_generate, forwards partials and validates done", async () => {
    const b = bus((_id, emit) => {
      emit({ kind: "partial", json: { summary: "Your Mac" } });
      emit({ kind: "done", json: VALID_CHECKUP });
    });
    const partials: Partial<Checkup>[] = [];
    expect(await b.adapter.checkup(TEST_CHECKUP_INPUT, { onPartial: (p) => partials.push(p) })).toEqual({ ok: true, value: VALID_CHECKUP });
    expect(partials).toEqual([{ summary: "Your Mac" }]);
    expect(b.commands).toEqual(["claude_generate"]);
    const request = b.requests[0] as Generated;
    expect(request.task).toBe("checkup");
    expect(request.instructions).toBe(buildCheckupInstructions(MACOS_CATALOG));
    expect(request.prompt).toBe(claudePromptFor(checkupTurns(TEST_CHECKUP_INPUT)));
    expect(Object.keys(request).sort()).toEqual(["id", "instructions", "prompt", "task"]);
    expect(request.prompt).not.toContain("Why it matters:");
  });

  it("a done that claims a change with no surviving line is rejected_output; a command-like partial cancels", async () => {
    const bad = bus((_id, emit) => emit({ kind: "done", json: { summary: "The app has turned your firewall on.", stepLines: [] } }));
    expect(await bad.adapter.checkup(TEST_CHECKUP_INPUT)).toEqual({ ok: false, reason: "rejected_output" });
    const fenced = bus((_id, emit) => {
      emit({ kind: "partial", json: { summary: "Run this:\n```\nls" } });
      emit({ kind: "done", json: VALID_CHECKUP });
    });
    expect(await fenced.adapter.checkup(TEST_CHECKUP_INPUT)).toEqual({ ok: false, reason: "rejected_output" });
    expect(invoked(fenced)).toContain("claude_cancel");
  });

  it("a limit_reached error is remembered for availability", async () => {
    const b = bus((_id, emit) => emit({ kind: "error", code: "limit_reached", until: "2026-10-16T13:00:00.000Z" }));
    expect(await b.adapter.checkup(TEST_CHECKUP_INPUT)).toEqual({ ok: false, reason: "limit_reached" });
    expect(await b.adapter.availabilityDetail()).toEqual({ state: "limit_reached", until: "2026-10-16T13:00:00.000Z" });
  });
});


it("reviews password metadata through Claude without a report or machine context", async () => {
  const input = { totalAccounts: 1, sites: [{ id: "s1", host: "example.test", accounts: 1, weak: 1, reused: 0, exposed: 0, checked: 0, conflicts: 0 }] };
  const plan = localPasswordPlan(input);
  const b = bus((_id, emit) => emit({ kind: "done", json: plan }), undefined, undefined, async () => null);
  expect(await b.adapter.reviewPasswords(input)).toEqual({ ok: true, value: plan });
  expect(b.requests[0]?.task).toBe("password_review");
  expect(b.requests[0]?.prompt).toBe(claudePromptFor(passwordReviewTurns(input)!));
});
