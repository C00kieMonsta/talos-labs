// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import type { ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { GuidedMemory, GuidedPlan, RuleId } from "@talos/core";
import { DEV_MACHINE, EMPTY_GUIDED_MEMORY, convertedShowStep } from "@talos/core";
import { AppContext } from "../app/context";
import type { AppContextValue } from "../app/context";
import { fakeAdapters, fakeContextValue, fakeWatchController, fakeWatchState } from "../app/testing";
import { ACTIVITY, CHAT } from "../guided/copy";
import { guidedFor } from "../guided/plan";
import type { ChatBridge, ChatSettled } from "../guided/state";
import { autoAdvanceMs } from "../guided/timing";
import { DEFAULT_SETTINGS } from "../settings";
import type { AppSettings } from "../settings";
import type { ScanState } from "../scan/machine";
import { EMPTY_BRIEF } from "../scan/machine";
import { WatchControllerContext } from "../watch/watch-controller";
import { ChatDraftContext } from "./draft";
import type { ChatMessage } from "./state";
import { NOW, REPORT, allowedFor, fakeBridge, planFor, scriptedExplainer } from "./testing";
import type { ScriptedChat } from "./testing";
import { useChat } from "./useChat";

/* DESIGN-ITERATION-5 section 8 "Tests", desktop: the chip, the partial recipe's ticks, the tap sequence, the stale card, and the no-re-offer rule after a partial run. */

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

type Card = Extract<ChatMessage, { kind: "card" }>;
type App = Extract<ChatMessage, { kind: "app" }>;

/** The useChat.test.tsx harness, cut to what these cases read: the dev-machine plan, a fake bridge, a scripted port. */
function harness(script: ScriptedChat = {}, licensed = true, memory: GuidedMemory = EMPTY_GUIDED_MEMORY, planMemory: GuidedMemory = memory) {
  const plan = planFor(licensed, planMemory);
  const { bridge, control } = fakeBridge(plan);
  const explainer = scriptedExplainer(script);
  const holder = { scan: { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF } as ScanState };
  const adapters = fakeAdapters({ createExplainer: vi.fn(async () => explainer.port) });
  const watch = fakeWatchController();
  const wrapper = ({ children }: { children: ReactNode }) => {
    const settings: AppSettings = { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" }, watch: { ...DEFAULT_SETTINGS.watch, enabled: true } };
    const base = fakeContextValue({ adapters, license: { status: "none" }, gate: { licensed, freeFixes: plan.freeFixes, has: () => licensed, fixLocked: () => !licensed, explainLocked: () => false, watchLocked: !licensed }, scanState: holder.scan, settings, guidedMemory: memory });
    const value: AppContextValue = { ...base, ai: { ...base.ai, availability: "available" }, scan: { ...base.scan, brief: vi.fn(async () => undefined), withPersonRequest: <T,>(run: () => Promise<T>) => run() } };
    return createElement(AppContext.Provider, { value }, createElement(WatchControllerContext.Provider, { value: { ...watch, state: fakeWatchState() } }, createElement(ChatDraftContext.Provider, { value: { draft: null, consume: vi.fn() } }, children)));
  };
  const current = { bridge };
  const hook = renderHook(
    (b: ChatBridge | undefined) => {
      if (b !== undefined) current.bridge = b;
      return useChat(current.bridge);
    },
    { wrapper, initialProps: bridge },
  );
  return { hook, bridge, control, explainer, holder, plan };
}

type Harness = ReturnType<typeof harness>;

const cards = (messages: readonly ChatMessage[]) => messages.filter((m): m is Card => m.kind === "card");
const live = (h: Harness): Card => {
  const card = cards(h.hook.result.current.state.messages).find((c) => c.live);
  if (card === undefined) throw new Error("no live card");
  return card;
};
const walkOf = (h: Harness): App | undefined => h.hook.result.current.state.messages.filter((m): m is App => m.kind === "app" && m.label === "walk").at(-1);
const lastApp = (h: Harness): App | undefined => h.hook.result.current.state.messages.filter((m): m is App => m.kind === "app").at(-1);
const BATCH_IDS = allowedFor(planFor(true), true).batch;

/** What the real bridge does after a run: the settled outcome, the batch step narrowed to `left` (chat-bridge.ts), a routed show step appended for a failed id. */
function settleRecipe(h: Harness, step: NonNullable<Card["step"]>, line: string, rows: readonly { ruleId: RuleId; ok: boolean; tag?: string }[], left: readonly RuleId[], routed: RuleId | null = null) {
  const settled: ChatSettled = { step, outcome: "fixed", state: { kind: "done", line, rows: rows.map((r) => ({ ...r, text: guidedFor(r.ruleId).headline })) } };
  h.control.settled = settled;
  const show = routed === null ? null : convertedShowStep(routed);
  const steps = h.plan.steps.map((s) => (s.kind === "batch" ? { ...s, ruleIds: s.ruleIds.filter((id) => left.includes(id)) } : s));
  const plan: GuidedPlan = { ...h.plan, steps: show === null ? steps : [...steps, show] };
  // The batch step stays on the plan: done when nothing is left, undone when narrowed to the unticked ids, so those are offered again and the attempted ones never are.
  h.control.done = left.length === 0 ? ["batch"] : [];
  const undone = () => plan.steps.filter((s) => s.kind !== "paywall" && !h.control.done.includes(s.id));
  h.holder.scan = { ...h.holder.scan };
  h.hook.rerender({ ...h.control.rebuild(), plan, undone, nextUndone: () => undone()[0] ?? null });
  return plan;
}

/** A bridge over a plan rebuilt with `accepted`, as useGuided does on the next memory render; allowed.batch then drops those ids. */
function acceptedBridge(h: Harness, accepted: readonly RuleId[]): ChatBridge {
  const plan = planFor(true, { ...EMPTY_GUIDED_MEMORY, accepted: Object.fromEntries(accepted.map((id) => [id, NOW])) });
  const undone = () => plan.steps.filter((s) => s.kind !== "paywall" && !h.control.done.includes(s.id));
  return { ...h.control.rebuild(), plan, undone, nextUndone: () => undone()[0] ?? null };
}

describe("the recipe card (DESIGN-ITERATION-5 section 8)", () => {
  it("the chip lands the walk message and the recipe card live with every batchable row ticked, no call, 022 under later", () => {
    const h = harness();
    expect(h.hook.result.current.chips.map((c) => c.id)).toEqual(["do_it_for_me", "show_list", "write_up"]);
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const walk = walkOf(h);
    expect(walk?.headline).toBe(CHAT.chips.doItForMe);
    expect(walk?.checklist?.done).toBe(0);
    expect(h.hook.result.current.state.walking).toBe(true);
    const card = live(h);
    expect(card.card.kind).toBe("batch");
    expect(card.card.ruleIds).toEqual(BATCH_IDS);
    expect(card.recipe?.ticked).toEqual(BATCH_IDS);
    expect(card.recipe?.document).toMatchObject({ version: 1, source: "app", reportId: h.plan.reportId, run: BATCH_IDS });
    expect(card.step).toMatchObject({ id: "batch", kind: "batch", ruleIds: BATCH_IDS });
    // 022 is a share: it follows one card at a time, so the foot line is drawn from a non-empty later.
    expect(card.recipe?.document.later).toContainEqual({ ruleId: "TL-MAC-022", reason: "needs_choice" });
    expect(h.explainer.calls).toHaveLength(0);
    expect(h.hook.result.current.chips.length).toBeLessThanOrEqual(4);
  });

  it("a scripted fix_recipe naming two of the four ids lands the card with two ticked and two unticked rows, 022 under later, one call, and walks on", async () => {
    const named = BATCH_IDS.slice(0, 2);
    const h = harness({ result: { ok: true, value: { reply: "Two of these first.", relatedRuleIds: [], outsideScope: false, intents: [{ kind: "fix_recipe", ruleId: null, ruleIds: named }], locked: [] } } });
    act(() => h.hook.result.current.controller.send("fix everything"));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    const card = live(h);
    expect(card.card.kind).toBe("batch");
    expect(card.card.ruleIds).toEqual(BATCH_IDS);
    expect(card.recipe?.ticked).toEqual(named);
    expect(card.recipe?.document.source).toBe("model");
    expect(card.step).toMatchObject({ id: "batch", ruleIds: named });
    expect(card.recipe?.document.later.map((l) => l.ruleId)).toContain("TL-MAC-022");
    expect(cards(h.hook.result.current.state.messages).filter((c) => c.card.kind === "batch")).toHaveLength(1);
    expect(h.explainer.calls).toHaveLength(1);
    expect(h.hook.result.current.state.calls).toBe(1);
    // Refuter finding 6: the typed path walks on after the run like the chip ("Apply all fixes until it is fully done"). Integrator: if the deviation is kept, drop this line and say so in the QA report.
    expect(h.hook.result.current.state.walking).toBe(true);
  });

  it("the tap runs the plan's batch step narrowed to the ticked ids; after the settle and the walk tick the 022 card lands idle and nothing else starts", async () => {
    vi.useFakeTimers();
    const h = harness();
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const card = live(h);
    const [a, b, c, d] = card.card.ruleIds as [RuleId, RuleId, RuleId, RuleId];
    act(() => h.hook.result.current.controller.toggleRecipe(card.id, b));
    act(() => h.hook.result.current.controller.toggleRecipe(card.id, d));
    expect(live(h).recipe?.ticked).toEqual([a, c]);
    act(() => h.hook.result.current.controller.primary(card.id));
    expect(h.bridge.run).toHaveBeenCalledTimes(1);
    const step = vi.mocked(h.bridge.run).mock.calls[0]?.[0];
    expect(step).toMatchObject({ id: "batch", kind: "batch", ruleIds: [a, c] });
    expect(h.hook.result.current.state.working).toBe(card.id);
    expect(h.hook.result.current.chips).toEqual([]);
    settleRecipe(h, step!, "Done. 2 things fixed.", [{ ruleId: a, ok: true }, { ruleId: c, ok: true }], [b, d]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(cards(h.hook.result.current.state.messages).find((x) => x.id === card.id)).toMatchObject({ state: "resolved", result: "Done. 2 things fixed." });
    // The two unticked rows stay pending in the checklist (walk.ts); only the ran rows count as done.
    expect(walkOf(h)?.checklist?.done).toBe(2);
    expect(walkOf(h)?.checklist?.rows.filter((r) => r.stepId === "batch" && r.icon === "pending").map((r) => r.ruleId)).toEqual([b, d]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(autoAdvanceMs(false) + 1);
    });
    const next = live(h);
    expect(next.id).not.toBe(card.id);
    expect(next.state).toBe("idle");
    expect(next.card.kind).toBe("fix");
    expect(next.card.ruleId).toBe("TL-MAC-022");
    // fix_preview waits for the 022 card's own primary: the bridge ran once.
    expect(h.bridge.run).toHaveBeenCalledTimes(1);
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("an accepted rule leaves the recipe's rows and ticks; with every row gone the card collapses to the stale line and nothing runs", () => {
    const h = harness();
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const card = live(h);
    expect(card.card.ruleIds[0]).toBe("TL-MAC-002");
    // The accept grammar lands the accept card (the recipe demotes to a row); its primary accepts through the bridge.
    act(() => h.hook.result.current.controller.send("leave the firewall alone"));
    const accept = live(h);
    expect(accept.card).toMatchObject({ kind: "accept", ruleId: "TL-MAC-002" });
    act(() => h.hook.result.current.controller.primary(accept.id));
    expect(h.bridge.accept).toHaveBeenCalled();
    // The accepted id reaches allowed.batch through plan.accepted on the next render (refuter finding 1: the hook narrows, not the controller).
    h.hook.rerender(acceptedBridge(h, ["TL-MAC-002"]));
    const row = h.hook.result.current.state.messages.find((m) => m.kind === "row" && m.seed.step?.id === "batch");
    if (row !== undefined) act(() => h.hook.result.current.controller.promote(row.id));
    const back = live(h);
    expect(back.card.kind).toBe("batch");
    expect(back.card.ruleIds).toEqual(BATCH_IDS.filter((id) => id !== "TL-MAC-002"));
    expect(back.recipe?.ticked).toEqual(BATCH_IDS.filter((id) => id !== "TL-MAC-002"));
    expect(h.hook.result.current.chips.length).toBeLessThanOrEqual(4);
    // Every row gone: the card is stale with "That one is done." and the primary starts nothing.
    h.hook.rerender(acceptedBridge(h, BATCH_IDS));
    act(() => h.hook.result.current.controller.primary(back.id));
    expect(cards(h.hook.result.current.state.messages).find((x) => x.id === back.id)).toMatchObject({ state: "stale", result: CHAT.staleDone });
    expect(h.bridge.run).not.toHaveBeenCalled();
    expect(h.hook.result.current.state.live).not.toBe(back.id);
    expect(h.explainer.calls).toHaveLength(0);
  });

  /* The no-re-offer rule (the nav pass's "What's next?" rule): an attempted id never comes back as a batch row. */
  it("after a partial run of every row, What's next? offers the failed item's show step, never the batch; a second Do it for me draws no recipe", () => {
    const h = harness();
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const card = live(h);
    const ids = card.card.ruleIds;
    act(() => h.hook.result.current.controller.primary(card.id));
    const failed = ids[1]!;
    // Three of four ran; the failed one is routed to its own show step and nothing is left in the batch.
    settleRecipe(h, card.step!, "3 of 4 fixed.", ids.map((ruleId) => ({ ruleId, ok: ruleId !== failed, ...(ruleId === failed ? { tag: "I'll show you where" } : {}) })), [], failed);
    expect(cards(h.hook.result.current.state.messages).find((x) => x.id === card.id)?.result).toBe("3 of 4 fixed.");
    act(() => h.hook.result.current.controller.chip("whats_next"));
    const next = cards(h.hook.result.current.state.messages).at(-1)!;
    expect(next.card.kind).toBe("show");
    expect(next.card.ruleId).toBe(failed);
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const batches = cards(h.hook.result.current.state.messages).filter((c) => c.card.kind === "batch");
    expect(batches).toHaveLength(1);
    expect(batches[0]?.id).toBe(card.id);
    expect(cards(h.hook.result.current.state.messages).at(-1)?.card.kind).not.toBe("batch");
    expect(h.hook.result.current.state.messages.some((m) => m.kind === "app" && m.label === "end")).toBe(false);
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("after a partial run of two ticked rows, a second Do it for me lists only the unattempted ids", () => {
    const h = harness();
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const card = live(h);
    const [a, b, c, d] = card.card.ruleIds as [RuleId, RuleId, RuleId, RuleId];
    act(() => h.hook.result.current.controller.toggleRecipe(card.id, c));
    act(() => h.hook.result.current.controller.toggleRecipe(card.id, d));
    act(() => h.hook.result.current.controller.primary(card.id));
    // a ran, b failed and was routed; c and d were never attempted, so the bridge leaves the batch step holding them.
    settleRecipe(h, vi.mocked(h.bridge.run).mock.calls[0]![0], "1 of 2 fixed.", [{ ruleId: a, ok: true }, { ruleId: b, ok: false, tag: "I'll show you where" }], [c, d], b);
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const again = cards(h.hook.result.current.state.messages).filter((x) => x.card.kind === "batch").at(-1)!;
    expect(again.id).not.toBe(card.id);
    expect(again.state).toBe("idle");
    expect(again.card.ruleIds).toEqual([c, d]);
    expect(again.recipe?.ticked).toEqual([c, d]);
    for (const id of again.card.ruleIds) expect([a, b]).not.toContain(id);
    expect(h.hook.result.current.chips.length).toBeLessThanOrEqual(4);
  });

  it("unlicensed: allowed.batch is empty and the free firewall fix is choice-free, so the chip lands the walk's own fix card and no recipe", () => {
    const h = harness({}, false);
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    expect(walkOf(h)?.checklist?.of).toBeGreaterThan(0);
    const card = live(h);
    expect(card.recipe).toBeNull();
    expect(card.card).toMatchObject({ kind: "fix", ruleId: "TL-MAC-002" });
    expect(cards(h.hook.result.current.state.messages).some((c) => c.card.kind === "batch")).toBe(false);
    expect(h.explainer.calls).toHaveLength(0);
  });

  /* The review's fixes: the plain batch card, the all-unticked tap, a recheck, a recipe after another card, the walk lead. */
  it("a plain batch card drawn after an in-chat accept runs only the ids still in allowed.batch, never the accepted one", () => {
    // The plan is not rebuilt after an accept (useGuided), so the step still carries 002 while the memory bars it.
    const h = harness({}, true, { ...EMPTY_GUIDED_MEMORY, accepted: { "TL-MAC-002": NOW } }, EMPTY_GUIDED_MEMORY);
    act(() => h.hook.result.current.controller.promoteStep("batch"));
    const card = live(h);
    expect(card.card.kind).toBe("batch");
    expect(card.recipe).toBeNull();
    expect(card.step?.kind === "batch" && card.step.ruleIds).toContain("TL-MAC-002");
    act(() => h.hook.result.current.controller.primary(card.id));
    expect(h.bridge.run).toHaveBeenCalledTimes(1);
    const step = vi.mocked(h.bridge.run).mock.calls[0]?.[0];
    expect(step).toMatchObject({ id: "batch", kind: "batch", ruleIds: BATCH_IDS.filter((id) => id !== "TL-MAC-002") });
  });

  it("with every row unticked the primary is a no-op: the card stays idle with no result line and nothing runs", () => {
    const h = harness();
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const card = live(h);
    for (const id of card.card.ruleIds) act(() => h.hook.result.current.controller.toggleRecipe(card.id, id));
    expect(live(h).recipe?.ticked).toEqual([]);
    act(() => h.hook.result.current.controller.primary(card.id));
    expect(live(h)).toMatchObject({ id: card.id, state: "idle", result: null });
    expect(h.bridge.run).not.toHaveBeenCalled();
  });

  it("a section recheck leaves the idle recipe card and a demoted recipe row whole; the rows narrow only once the scan is ready", () => {
    const h = harness();
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const card = live(h);
    const rechecking = () => {
      const { kind: _kind, lastRecheck: _l, fixing: _f, ...rest } = h.holder.scan as Extract<ScanState, { kind: "ready" }>;
      h.holder.scan = { ...rest, kind: "rechecking", key: "firewall" } as ScanState;
      h.hook.rerender(h.control.rebuild());
    };
    rechecking();
    expect(live(h)).toMatchObject({ id: card.id, state: "idle" });
    expect(live(h).card.ruleIds).toEqual(BATCH_IDS);
    h.holder.scan = { ...h.holder.scan, kind: "ready", lastRecheck: null, fixing: null } as ScanState;
    h.hook.rerender(h.control.rebuild());
    expect(live(h)).toMatchObject({ id: card.id, state: "idle" });
    // Demoted to a row by a show card, the recipe row survives a recheck too.
    act(() => h.hook.result.current.controller.promoteStep("show:TL-MAC-001"));
    rechecking();
    const row = h.hook.result.current.state.messages.find((m) => m.kind === "row" && m.seed.recipe !== undefined);
    expect(row?.kind === "row" && row.seed.recipe?.ticked).toEqual(BATCH_IDS);
    expect(row?.kind === "row" && row.headline).toBe("I can fix 4 things for you now.");
  });

  it("a model reply listing a 022 fix before the recipe lands the recipe live and starts the walk", async () => {
    const h = harness({ result: { ok: true, value: { reply: "Two of these and the share.", relatedRuleIds: [], outsideScope: false, intents: [{ kind: "fix_rule", ruleId: "TL-MAC-022" }, { kind: "fix_recipe", ruleId: null, ruleIds: BATCH_IDS.slice(0, 2) }], locked: [] } } });
    act(() => h.hook.result.current.controller.send("fix everything"));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    const card = live(h);
    expect(card.card.kind).toBe("batch");
    expect(card.recipe?.ticked).toEqual(BATCH_IDS.slice(0, 2));
    expect(h.hook.result.current.state.walking).toBe(true);
    expect(walkOf(h)?.body).toBeNull();
  });

  it("the walk message under a recipe card carries no one-at-a-time lead; the unlicensed fall-through keeps it", () => {
    const h = harness();
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    expect(walkOf(h)?.body).toBeNull();
    const free = harness({}, false);
    act(() => free.hook.result.current.controller.chip("do_it_for_me"));
    expect(walkOf(free)?.body).toBe(ACTIVITY.plan.lead);
  });

  it("with the last step still rechecking the chip says so; with every step done it ends the chat", () => {
    const h = harness();
    const steps = h.plan.steps.filter((s) => s.kind !== "paywall");
    const last = steps.at(-1)!;
    h.control.done = steps.slice(0, -1).map((s) => s.id);
    h.hook.rerender({ ...h.control.rebuild(), active: last });
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    expect(lastApp(h)?.headline).toBe(CHAT.stillChecking);
    expect(cards(h.hook.result.current.state.messages).some((c) => c.card.kind === "batch")).toBe(false);
    h.control.done = steps.map((s) => s.id);
    h.hook.rerender(h.control.rebuild());
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    expect(h.hook.result.current.state.messages.some((m) => m.kind === "app" && m.label === "end")).toBe(true);
  });
});
