// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import type { ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ExplainerProfile, GuidedMemory, GuidedPlan, RuleId } from "@talos/core";
import { BATCH_MACHINE, EMPTY_GUIDED_MEMORY, convertedShowStep } from "@talos/core";
import { AppContext } from "../app/context";
import { HOME } from "../app/router";
import type { Route } from "../app/router";
import type { AppContextValue } from "../app/context";
import { fakeAdapters, fakeContextValue, fakeWatchController, fakeWatchState } from "../app/testing";
import { ACTIVITY, BATCH, CHAT } from "../guided/copy";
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
import { BATCH_REPORT, NOW, PROFILE, allowedForBatch, fakeBridge, planForBatch, scriptedExplainer } from "./testing";
import { panelViewOf } from "../checkup/derive";
import { settledOf } from "../checkup/rows";
import { chatTally } from "../checkup/tally";
import type { ScriptedChat } from "./testing";
import { useChat } from "./useChat";
import { stubGate } from "../app/gate.testing";

/* DESIGN-ITERATION-5 section 8 "Tests", desktop: the chip, the partial recipe's ticks, the tap sequence, the stale card, and the no-re-offer rule after a partial run. */

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

type Card = Extract<ChatMessage, { kind: "card" }>;
type App = Extract<ChatMessage, { kind: "app" }>;

/** The useChat.test.tsx harness, cut to what these cases read: the batch machine's plan (the dev machine has no batch), a fake bridge, a scripted port. */
function harness(script: ScriptedChat = {}, licensed = true, memory: GuidedMemory = EMPTY_GUIDED_MEMORY, planMemory: GuidedMemory = memory, profile: ExplainerProfile = PROFILE) {
  const plan = planForBatch(licensed, planMemory, profile);
  const { bridge, control } = fakeBridge(plan);
  const explainer = scriptedExplainer(script);
  const holder = { scan: { kind: "ready", report: BATCH_REPORT, state: BATCH_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF } as ScanState, route: HOME as Route };
  const adapters = fakeAdapters({ createExplainer: vi.fn(async () => explainer.port) });
  const watch = fakeWatchController();
  const wrapper = ({ children }: { children: ReactNode }) => {
    const settings: AppSettings = { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" }, watch: { ...DEFAULT_SETTINGS.watch, enabled: true } };
    const base = fakeContextValue({ adapters, license: { status: "none" }, gate: stubGate(licensed), scanState: holder.scan, settings, guidedMemory: memory });
    const value: AppContextValue = { ...base, router: { ...base.router, route: holder.route }, ai: { ...base.ai, availability: "available" }, scan: { ...base.scan, brief: vi.fn(async () => undefined), withPersonRequest: <T,>(run: () => Promise<T>) => run() } };
    return createElement(AppContext.Provider, { value }, createElement(WatchControllerContext.Provider, { value: { ...watch, state: fakeWatchState() } }, createElement(ChatDraftContext.Provider, { value: { draft: null, consume: vi.fn() } }, children)));
  };
  const current = { bridge };
  const scrollToRow = vi.fn();
  const hook = renderHook(
    (b: ChatBridge | undefined) => {
      if (b !== undefined) current.bridge = b;
      return useChat(current.bridge, undefined, { scrollToRow });
    },
    { wrapper, initialProps: bridge },
  );
  /** A second mount over the same bridge and store, as the home does after a detour. */
  const remount = () => renderHook(() => useChat(current.bridge, undefined, { scrollToRow }), { wrapper });
  return { hook, bridge, control, explainer, holder, plan, profile, scrollToRow, remount };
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
/** [TL-MAC-013, TL-MAC-032]: the screen saver and AirDrop. */
const BATCH_IDS = allowedForBatch(planForBatch(true), true).batch;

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
  const plan = planForBatch(true, { ...EMPTY_GUIDED_MEMORY, accepted: Object.fromEntries(accepted.map((id) => [id, NOW])) }, h.profile);
  const undone = () => plan.steps.filter((s) => s.kind !== "paywall" && !h.control.done.includes(s.id));
  return { ...h.control.rebuild(), plan, undone, nextUndone: () => undone()[0] ?? null };
}

describe("the recipe card (DESIGN-ITERATION-5 section 8)", () => {
  it("the chip lands the walk message and the recipe card live with every batchable row ticked, no call, 022 under later as a pane", () => {
    const h = harness();
    // "Do it for me" is a typed form now (TYPED_ONLY): the chip row reads the result's three; the controller's chip path still lands the recipe.
    expect(h.hook.result.current.chips.map((c) => c.id)).toEqual(["what_is_urgent", "what_checked", "write_up"]);
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const walk = walkOf(h);
    expect(walk?.headline).toBe("Let’s review your security");
    expect(walk?.checklist?.done).toBe(0);
    expect(h.hook.result.current.state.walking).toBe(true);
    const card = live(h);
    expect(card.card.kind).toBe("batch");
    expect(card.card.ruleIds).toEqual(BATCH_IDS);
    expect(card.recipe?.ticked).toEqual(BATCH_IDS);
    expect(card.recipe?.document).toMatchObject({ version: 1, source: "app", reportId: h.plan.reportId, run: BATCH_IDS });
    expect(card.step).toMatchObject({ id: "batch", kind: "batch", ruleIds: BATCH_IDS });
    // 022 opens its pane: it follows one card at a time, so the foot line is drawn from a non-empty later.
    expect(card.recipe?.document.later).toContainEqual({ ruleId: "TL-MAC-022", reason: "settings_link" });
    expect(h.explainer.calls).toHaveLength(0);
    expect(h.hook.result.current.chips.length).toBeLessThanOrEqual(4);
  });

  it("a scripted fix_recipe naming one of the two ids lands the card with one ticked and one unticked row, 022 under later, one call; the panel lists them, so it is the link form and no walk starts", async () => {
    const named = BATCH_IDS.slice(0, 1);
    const h = harness({ result: { ok: true, value: { reply: "This one first.", relatedRuleIds: [], outsideScope: false, intents: [{ kind: "fix_recipe", ruleId: null, ruleIds: named }], locked: [] } } });
    // "fix everything" is the result card's typed form now (DESIGN-SIMPLE section 3), so the model turn asks another way.
    act(() => h.hook.result.current.controller.send("sort out the network ones"));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    const card = cards(h.hook.result.current.state.messages).filter((c) => c.card.kind === "batch").at(-1)!;
    expect(card.live).toBe(false);
    expect(h.hook.result.current.state.walking).toBe(false);
    expect(card.card.kind).toBe("batch");
    expect(card.card.ruleIds).toEqual(BATCH_IDS);
    expect(card.recipe?.ticked).toEqual(named);
    expect(card.recipe?.document.source).toBe("model");
    expect(card.step).toMatchObject({ id: "batch", ruleIds: named });
    expect(card.recipe?.document.later.map((l) => l.ruleId)).toContain("TL-MAC-022");
    expect(cards(h.hook.result.current.state.messages).filter((c) => c.card.kind === "batch")).toHaveLength(1);
    expect(h.explainer.calls).toHaveLength(1);
    expect(h.hook.result.current.state.calls).toBe(1);
    // The panel's result card is the list while it is idle (DESIGN-HOME-V2 section 3): the model's recipe is a link into it, so no walk starts here.
    expect(h.hook.result.current.state.walking).toBe(false);
  });

  it("the tap runs the plan's batch step narrowed to the ticked ids; after the settle and the walk tick the firewall's card lands idle and nothing else starts", async () => {
    vi.useFakeTimers();
    const h = harness();
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const card = live(h);
    const [a, b] = card.card.ruleIds as [RuleId, RuleId];
    act(() => h.hook.result.current.controller.toggleRecipe(card.id, b));
    expect(live(h).recipe?.ticked).toEqual([a]);
    act(() => h.hook.result.current.controller.primary(card.id));
    expect(h.bridge.run).toHaveBeenCalledTimes(1);
    const step = vi.mocked(h.bridge.run).mock.calls[0]?.[0];
    expect(step).toMatchObject({ id: "batch", kind: "batch", ruleIds: [a] });
    expect(h.hook.result.current.state.working).toBe(card.id);
    expect(h.hook.result.current.chips).toEqual([]);
    settleRecipe(h, step!, "Done. 1 thing fixed.", [{ ruleId: a, ok: true }], [b]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(cards(h.hook.result.current.state.messages).find((x) => x.id === card.id)).toMatchObject({ state: "resolved", result: "Done. 1 thing fixed." });
    // The unticked row stays pending in the checklist (walk.ts); only the ran row counts as done.
    expect(walkOf(h)?.checklist?.done).toBe(1);
    expect(walkOf(h)?.checklist?.rows.filter((r) => r.stepId === "batch" && r.icon === "pending").map((r) => r.ruleId)).toEqual([b]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(autoAdvanceMs(false) + 1);
    });
    const next = live(h);
    expect(next.id).not.toBe(card.id);
    expect(next.state).toBe("idle");
    expect(next.card.kind).toBe("show");
    expect(next.card.ruleId).toBe("TL-MAC-002");
    // The firewall's pane waits for its card's own primary: the bridge ran once.
    expect(h.bridge.run).toHaveBeenCalledTimes(1);
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("an accepted rule leaves the recipe's rows and ticks; with every row gone the card collapses to the stale line and nothing runs", () => {
    // The technical profile adds 030, so one accept still leaves a batch of two.
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { ...PROFILE, technical: "high" });
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const card = live(h);
    const ids = card.card.ruleIds;
    expect(ids).toEqual(["TL-MAC-013", "TL-MAC-030", "TL-MAC-032"]);
    // The accept grammar lands the accept card (the recipe demotes to a row); its primary accepts through the bridge.
    act(() => h.hook.result.current.controller.send("leave the screen saver alone"));
    const accept = live(h);
    expect(accept.card).toMatchObject({ kind: "accept", ruleId: "TL-MAC-013" });
    act(() => h.hook.result.current.controller.primary(accept.id));
    expect(h.bridge.accept).toHaveBeenCalled();
    // The accepted id reaches allowed.batch through plan.accepted on the next render (refuter finding 1: the hook narrows, not the controller).
    h.hook.rerender(acceptedBridge(h, ["TL-MAC-013"]));
    const row = h.hook.result.current.state.messages.find((m) => m.kind === "row" && m.seed.step?.id === "batch");
    if (row !== undefined) act(() => h.hook.result.current.controller.promote(row.id));
    const back = live(h);
    expect(back.card.kind).toBe("batch");
    expect(back.card.ruleIds).toEqual(ids.filter((id) => id !== "TL-MAC-013"));
    expect(back.recipe?.ticked).toEqual(ids.filter((id) => id !== "TL-MAC-013"));
    expect(h.hook.result.current.chips.length).toBeLessThanOrEqual(4);
    // Every row gone: the card is stale with "That one is done." and the primary starts nothing.
    h.hook.rerender(acceptedBridge(h, ids));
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
    // One of two ran; the failed one is routed to its own show step and nothing is left in the batch.
    settleRecipe(h, card.step!, "1 of 2 fixed.", ids.map((ruleId) => ({ ruleId, ok: ruleId !== failed, ...(ruleId === failed ? { tag: "I'll show you where" } : {}) })), [], failed);
    expect(cards(h.hook.result.current.state.messages).find((x) => x.id === card.id)?.result).toBe("1 of 2 fixed.");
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

  it("after a partial run of one ticked row, a second Do it for me lists only the unattempted id", () => {
    const h = harness();
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const card = live(h);
    const [a, b] = card.card.ruleIds as [RuleId, RuleId];
    act(() => h.hook.result.current.controller.toggleRecipe(card.id, b));
    act(() => h.hook.result.current.controller.primary(card.id));
    // a failed and was routed; b was never attempted, so the bridge leaves the batch step holding it.
    settleRecipe(h, vi.mocked(h.bridge.run).mock.calls[0]![0], "That did not work.", [{ ruleId: a, ok: false, tag: "I'll show you where" }], [b], a);
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const again = cards(h.hook.result.current.state.messages).filter((x) => x.card.kind === "batch").at(-1)!;
    expect(again.id).not.toBe(card.id);
    expect(again.state).toBe("idle");
    expect(again.card.ruleIds).toEqual([b]);
    expect(again.recipe?.ticked).toEqual([b]);
    expect(again.card.ruleIds).not.toContain(a);
    expect(h.hook.result.current.chips.length).toBeLessThanOrEqual(4);
  });

  it("unlicensed: allowed.batch and allowed.fix are empty, so the chip lands the walk's own show card for the disk and no recipe", () => {
    const h = harness({}, false);
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    expect(walkOf(h)?.checklist?.of).toBeGreaterThan(0);
    const card = live(h);
    expect(card.recipe).toBeNull();
    expect(card.card).toMatchObject({ kind: "show", ruleId: "TL-MAC-001" });
    expect(cards(h.hook.result.current.state.messages).some((c) => c.card.kind === "batch")).toBe(false);
    expect(h.explainer.calls).toHaveLength(0);
  });

  /* The review's fixes: the plain batch card, the all-unticked tap, a recheck, a recipe after another card, the walk lead. */
  it("a plain batch card drawn after an in-chat accept runs only the ids still in allowed.batch, never the accepted one", () => {
    // The plan is not rebuilt after an accept (useGuided), so the step still carries 013 while the memory bars it.
    const h = harness({}, true, { ...EMPTY_GUIDED_MEMORY, accepted: { "TL-MAC-013": NOW } }, EMPTY_GUIDED_MEMORY);
    act(() => h.hook.result.current.controller.promoteStep("batch"));
    const card = live(h);
    expect(card.card.kind).toBe("batch");
    expect(card.recipe).toBeNull();
    expect(card.step?.kind === "batch" && card.step.ruleIds).toContain("TL-MAC-013");
    act(() => h.hook.result.current.controller.primary(card.id));
    expect(h.bridge.run).toHaveBeenCalledTimes(1);
    const step = vi.mocked(h.bridge.run).mock.calls[0]?.[0];
    expect(step).toMatchObject({ id: "batch", kind: "batch", ruleIds: BATCH_IDS.filter((id) => id !== "TL-MAC-013") });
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
    expect(row?.kind === "row" && row.headline).toBe("I can fix 2 things for you now.");
  });

  it("a model reply listing the 022 pane before the recipe lands the recipe first as the link form while the panel is idle, and no walk starts", async () => {
    const h = harness({ result: { ok: true, value: { reply: "This one and the share.", relatedRuleIds: [], outsideScope: false, intents: [{ kind: "show_where", ruleId: "TL-MAC-022" }, { kind: "fix_recipe", ruleId: null, ruleIds: BATCH_IDS.slice(0, 1) }], locked: [] } } });
    act(() => h.hook.result.current.controller.send("sort out the share and the network ones"));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    const card = cards(h.hook.result.current.state.messages).filter((c) => c.card.kind === "batch").at(-1)!;
    expect(card.recipe?.ticked).toEqual(BATCH_IDS.slice(0, 1));
    expect(card.live).toBe(false);
    expect(h.hook.result.current.state.walking).toBe(false);
    expect(walkOf(h)).toBeUndefined();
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

/* CHECKUP region (DESIGN-SIMPLE section 3, re-targeted on the panel): the result card the opening lands, its ticks, its rows and its typed form. */
describe("the result card on the panel", () => {
  const result = (h: Harness): Card => {
    const card = cards(h.hook.result.current.state.messages).find((c) => c.card.kind === "result");
    if (card === undefined) throw new Error("no result card");
    return card;
  };

  it("the opening lands the result card in the panel slot, live, with every row ticked, and no other card; no call", () => {
    const h = harness();
    const all = cards(h.hook.result.current.state.messages);
    expect(all).toHaveLength(1);
    expect(result(h)).toMatchObject({ slot: "panel", state: "idle", live: true });
    expect(result(h).recipe?.ticked).toEqual(BATCH_IDS);
    expect(result(h).recipe?.tickedLater).toEqual(["TL-MAC-002", "TL-MAC-022", "TL-MAC-026", "TL-MAC-003", "TL-MAC-001", "TL-MAC-010"]);
    expect(h.hook.result.current.state.live).toBe(result(h).id);
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("Show me where on the permission line runs the plan's permission step through the bridge, never while a card works; Quit and reopen calls the bridge's reopen; neither touches the result card", () => {
    const h = harness();
    const before = result(h);
    const step = h.plan.steps.find((s) => s.kind === "permission");
    expect(step).toBeDefined();
    act(() => h.hook.result.current.controller.permission());
    expect(h.bridge.run).toHaveBeenCalledTimes(1);
    expect(h.bridge.run).toHaveBeenCalledWith(step);
    act(() => h.hook.result.current.controller.reopen());
    expect(h.bridge.reopen).toHaveBeenCalledTimes(1);
    expect(result(h)).toBe(before);
    expect(h.explainer.calls).toHaveLength(0);
    act(() => h.hook.result.current.controller.primary(before.id));
    expect(result(h).state).toBe("working");
    act(() => h.hook.result.current.controller.permission());
    expect(h.bridge.run).toHaveBeenCalledTimes(2);
    expect(h.bridge.run).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "batch" }), undefined);
  });

  it("unticking a run row drops it from the batch the primary runs; an unticked noted row is left out of the walk filter", () => {
    const h = harness();
    const card = result(h);
    act(() => h.hook.result.current.controller.toggleRecipe(card.id, "TL-MAC-032"));
    act(() => h.hook.result.current.controller.toggleRecipe(card.id, "TL-MAC-026"));
    expect(result(h).recipe?.ticked).toEqual(BATCH_IDS.filter((id) => id !== "TL-MAC-032"));
    expect(result(h).recipe?.tickedLater).toEqual(["TL-MAC-002", "TL-MAC-022", "TL-MAC-003", "TL-MAC-001", "TL-MAC-010"]);
    act(() => h.hook.result.current.controller.primary(card.id));
    expect(h.bridge.run).toHaveBeenCalledTimes(1);
    expect(vi.mocked(h.bridge.run).mock.calls[0]?.[0]).toMatchObject({ id: "batch", kind: "batch", ruleIds: BATCH_IDS.filter((id) => id !== "TL-MAC-032") });
    expect(h.hook.result.current.state.working).toBe(card.id);
    expect(h.hook.result.current.state.walkFilter).toEqual(["TL-MAC-002", "TL-MAC-022", "TL-MAC-003", "TL-MAC-001", "TL-MAC-010"]);
    expect(h.hook.result.current.state.walking).toBe(true);
    expect(h.bridge.setWalking).toHaveBeenCalledWith(true);
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("Leave it alone on a row lands the accept card in the panel with no call; its primary accepts and removes the row; its link leaves the row unticked", () => {
    const h = harness();
    const card = result(h);
    act(() => h.hook.result.current.controller.toggleRecipe(card.id, "TL-MAC-026"));
    act(() => h.hook.result.current.controller.leaveAloneRow(card.id, "TL-MAC-026"));
    const accept = live(h);
    expect(accept.card).toMatchObject({ kind: "accept", ruleId: "TL-MAC-026" });
    expect(accept.slot).toBe("panel");
    expect(result(h)).toMatchObject({ state: "idle", live: false });
    expect(h.explainer.calls).toHaveLength(0);
    act(() => h.hook.result.current.controller.primary(accept.id));
    expect(h.bridge.accept).toHaveBeenCalledWith(["TL-MAC-026"]);
    expect(result(h).card.ruleIds).not.toContain("TL-MAC-026");
    expect(result(h).card.ruleIds).toHaveLength(8);
    expect(cards(h.hook.result.current.state.messages).some((c) => c.card.kind === "accept")).toBe(false);
    // The link: the accept card resolves, the row stays, unticked.
    act(() => h.hook.result.current.controller.toggleRecipe(card.id, "TL-MAC-001"));
    act(() => h.hook.result.current.controller.leaveAloneRow(card.id, "TL-MAC-001"));
    const second = live(h);
    act(() => h.hook.result.current.controller.link(second.id));
    expect(cards(h.hook.result.current.state.messages).find((c) => c.id === second.id)).toMatchObject({ state: "resolved", outcome: "stale" });
    expect(result(h).card.ruleIds).toContain("TL-MAC-001");
    expect(result(h).recipe?.tickedLater).not.toContain("TL-MAC-001");
    expect(h.bridge.accept).toHaveBeenCalledTimes(1);
    expect(h.bridge.run).not.toHaveBeenCalled();
  });
  it("the typed accept form lands its card in the log, live, with the panel's card idle; its primary accepts and removes the row from the idle result card too", () => {
    const h = harness();
    const card = result(h);
    act(() => h.hook.result.current.controller.send("leave the disk alone"));
    const accept = live(h);
    expect(accept.card).toMatchObject({ kind: "accept", ruleId: "TL-MAC-001" });
    expect(accept.slot).toBe("log");
    expect(h.explainer.calls).toHaveLength(0);
    act(() => h.hook.result.current.controller.primary(accept.id));
    expect(h.bridge.accept).toHaveBeenCalledWith(["TL-MAC-001"]);
    expect(result(h).id).toBe(card.id);
    expect(result(h).card.ruleIds).not.toContain("TL-MAC-001");
    expect(result(h).card.ruleIds).toHaveLength(8);
    expect(h.bridge.run).not.toHaveBeenCalled();
  });

  it("typed do it for me and fix everything tick every row with no call and no run, answer one line and scroll the list; the sentence goes to the model once the card is gone", async () => {
    const h = harness();
    const card = result(h);
    act(() => h.hook.result.current.controller.toggleRecipe(card.id, "TL-MAC-032"));
    act(() => h.hook.result.current.controller.toggleRecipe(card.id, "TL-MAC-022"));
    act(() => h.hook.result.current.controller.send("do it for me"));
    expect(result(h).recipe?.ticked).toEqual(BATCH_IDS);
    expect(result(h).recipe?.tickedLater).toEqual(["TL-MAC-002", "TL-MAC-022", "TL-MAC-026", "TL-MAC-003", "TL-MAC-001", "TL-MAC-010"]);
    expect(h.explainer.calls).toHaveLength(0);
    expect(h.bridge.run).not.toHaveBeenCalled();
    // The person bubble, then the one zero-call line; the panel scrolls to the top row of the list.
    expect(h.hook.result.current.state.messages.at(-2)).toMatchObject({ kind: "person", source: "chip" });
    expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "app", label: "result", headline: null, body: CHAT.lines.ticked.replace("{button}", BATCH.button) });
    expect(h.hook.result.current.chips.map((c) => c.id)).toEqual(["whats_next", "check_again"]);
    expect(h.scrollToRow).toHaveBeenCalledTimes(1);
    expect(h.scrollToRow).toHaveBeenCalledWith("TL-MAC-001");
    // Everything ticked already: the other line, still no call and no run.
    act(() => h.hook.result.current.controller.send("fix everything"));
    expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "app", label: "result", body: CHAT.lines.tickedAlready.replace("{button}", BATCH.button) });
    expect(h.scrollToRow).toHaveBeenCalledTimes(2);
    expect(h.explainer.calls).toHaveLength(0);
    expect(h.bridge.run).not.toHaveBeenCalled();
    act(() => h.hook.result.current.controller.primary(card.id));
    act(() => h.hook.result.current.controller.send("fix everything"));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    expect(h.explainer.calls).toHaveLength(1);
  });

  it("Try again after a batch that did not run sends the same ticks again: a second run with the same ids, the card working, no call", () => {
    const h = harness();
    const card = result(h);
    act(() => h.hook.result.current.controller.primary(card.id));
    expect(h.bridge.run).toHaveBeenCalledTimes(1);
    const step = vi.mocked(h.bridge.run).mock.calls[0]![0];
    // The Mac did not answer: nothing ran, the card fails with Try again.
    h.control.settled = { step, outcome: "did_not_change", state: { kind: "failed", error: "timeout", step: null, batch: true } };
    h.holder.scan = { ...h.holder.scan };
    h.hook.rerender(h.control.rebuild());
    expect(result(h)).toMatchObject({ state: "failed", failure: { error: "timeout", batch: true } });
    expect(h.hook.result.current.state.working).toBeNull();
    act(() => h.hook.result.current.controller.primary(card.id));
    expect(h.bridge.run).toHaveBeenCalledTimes(2);
    expect(vi.mocked(h.bridge.run).mock.calls[1]![0]).toMatchObject({ id: "batch", kind: "batch", ruleIds: step.kind === "batch" ? step.ruleIds : [] });
    expect(result(h).state).toBe("working");
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("the primary with a log card already working runs nothing and sets no walk; the walk starts only with the batch", () => {
    const h = harness();
    const card = result(h);
    // A promoted step carries the primary (a chip's card would take the link form while the panel lists it).
    act(() => h.hook.result.current.controller.promoteStep("show:TL-MAC-001"));
    const urgent = live(h);
    expect(urgent.card).toMatchObject({ kind: "show", ruleId: "TL-MAC-001" });
    act(() => h.hook.result.current.controller.primary(urgent.id));
    expect(h.bridge.run).toHaveBeenCalledTimes(1);
    act(() => h.hook.result.current.controller.primary(card.id));
    expect(h.bridge.run).toHaveBeenCalledTimes(1);
    expect(h.hook.result.current.state.walking).toBe(false);
    expect(h.hook.result.current.state.walkFilter).toBeNull();
    expect(h.bridge.setWalking).not.toHaveBeenCalled();
    expect(result(h).state).toBe("idle");
  });

  it("Show me where on the permission line: a grant settles the step the bridge pinned; a pane left alone puts it off; a chip then reads the plan, not a stale active step", () => {
    const h = harness();
    const step = h.plan.steps.find((s) => s.kind === "permission")!;
    act(() => h.hook.result.current.controller.permission());
    expect(h.bridge.run).toHaveBeenCalledWith(step);
    // The real bridge keeps the step active until something settles it; no card does here.
    h.hook.rerender({ ...h.control.rebuild(), active: step, permission: "granted" });
    expect(h.bridge.settle).toHaveBeenCalled();
    expect(h.bridge.later).not.toHaveBeenCalled();
    h.hook.rerender({ ...h.control.rebuild(), active: step, permission: "not_granted" });
    expect(h.bridge.later).toHaveBeenCalledWith(step);
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("with only pane rows ticked the primary lands the first pane step in the panel slot, resolves the result card and starts the walk over the ticked rows", () => {
    const h = harness();
    const card = result(h);
    // Every later row on this plan is a pane, so unticking the batch leaves only panes.
    for (const id of BATCH_IDS) act(() => h.hook.result.current.controller.toggleRecipe(card.id, id));
    expect(result(h).recipe?.ticked).toEqual([]);
    act(() => h.hook.result.current.controller.primary(card.id));
    expect(h.bridge.run).not.toHaveBeenCalled();
    const next = live(h);
    expect(next.card).toMatchObject({ kind: "show", ruleId: "TL-MAC-002" });
    expect(next.slot).toBe("panel");
    expect(result(h)).toMatchObject({ state: "resolved", outcome: "checked" });
    expect(h.hook.result.current.state.walkFilter).toEqual(["TL-MAC-002", "TL-MAC-022", "TL-MAC-026", "TL-MAC-003", "TL-MAC-001", "TL-MAC-010"]);
    expect(h.hook.result.current.state.walking).toBe(true);
  });

  it("Unlock opens the field; a valid key removes the locks, ticks the new rows and narrows the batch step to them", () => {
    const h = harness({}, false);
    const card = result(h);
    expect(card.recipe?.document.locked).toHaveLength(8);
    expect(card.recipe?.tickedLater).toEqual(["TL-MAC-001"]);
    act(() => h.hook.result.current.controller.unlockToggle(card.id));
    expect(h.hook.result.current.state.unlockOpen).toBe(true);
    const licensedPlan = planForBatch(true);
    const locked = card.recipe!.document.locked;
    const unlocked = licensedPlan.steps.filter((s) => s.kind === "batch" || ((s.kind === "fix" || s.kind === "show") && locked.includes(s.ruleId)));
    h.hook.rerender({ ...h.control.rebuild(), unlock: vi.fn(() => unlocked) });
    act(() => h.hook.result.current.controller.licenceAccepted(card.id));
    const after = result(h);
    expect(after.recipe?.document.locked).toEqual([]);
    expect(after.recipe?.ticked).toEqual(BATCH_IDS);
    // The disk's row stays first; the unlocked later rows follow in step order, the restart pane 010 last.
    expect(after.recipe?.tickedLater).toEqual(["TL-MAC-001", "TL-MAC-002", "TL-MAC-022", "TL-MAC-026", "TL-MAC-003", "TL-MAC-010"]);
    // 011 has no step after the key: it is a by-hand row, drawn with its steps link and never ticked.
    expect(after.recipe?.document.later).toContainEqual({ ruleId: "TL-MAC-011", reason: "by_hand" });
    expect(after.card.ruleIds).toContain("TL-MAC-011");
    expect(after.card.ruleIds).toHaveLength(9);
    expect(after.step).toMatchObject({ kind: "batch", ruleIds: BATCH_IDS });
    expect(h.hook.result.current.state.unlockOpen).toBe(false);
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("Check again typed unlicensed answers the full-version line with the Settings link and never rescans", () => {
    const h = harness({}, false);
    act(() => h.hook.result.current.controller.chip("check_again"));
    expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "notice", text: ACTIVITY.refuse.full_version_recheck, wayOut: { kind: "link", route: { name: "settings" } } });
    expect(h.bridge.rescan).not.toHaveBeenCalled();
    const paid = harness();
    act(() => paid.hook.result.current.controller.chip("check_again"));
    expect(paid.bridge.rescan).toHaveBeenCalledTimes(1);
  });
});

/* WALK region (DESIGN-HOME-V2 section 2, stage 3): after the batch the walk runs the ticked noted rows in the panel, one card at a time, then the closing line. */
describe("the walk on the panel", () => {
  const result = (h: Harness): Card => {
    const card = cards(h.hook.result.current.state.messages).find((c) => c.card.kind === "result");
    if (card === undefined) throw new Error("no result card");
    return card;
  };
  const panelCards = (h: Harness) => cards(h.hook.result.current.state.messages).filter((c) => c.slot === "panel" && c.card.kind !== "result");
  const stepFor = (h: Harness, ruleId: RuleId) => h.plan.steps.find((s) => (s.kind === "fix" || s.kind === "show") && s.ruleId === ruleId)!;
  const tick = async () => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(autoAdvanceMs(false) + 1);
    });
  };
  /** The batch run and settled with every row fixed: the working line, then the done line and the filter. */
  async function runBatch(h: Harness, rows: readonly { ruleId: RuleId; ok: boolean }[] = BATCH_IDS.map((ruleId) => ({ ruleId, ok: true })), routed: RuleId | null = null) {
    const card = result(h);
    act(() => h.hook.result.current.controller.primary(card.id));
    expect(lastApp(h)?.body).toBe(CHAT.lines.working);
    const step = vi.mocked(h.bridge.run).mock.calls[0]![0];
    h.control.fixed = rows.filter((r) => r.ok).map((r) => r.ruleId);
    settleRecipe(h, step, "Done.", rows, [], routed);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    return card;
  }

  it("runs the noted rows in plan order: each lands in the panel slot after the tick, Do this later moves on, and the closing line carries the counts", async () => {
    vi.useFakeTimers();
    const h = harness();
    const later = result(h).recipe!.tickedLater;
    const order = h.plan.steps.flatMap((s) => ((s.kind === "fix" || s.kind === "show") && later.includes(s.ruleId) ? [s.ruleId] : []));
    await runBatch(h);
    expect(result(h).state).toBe("resolved");
    expect(h.hook.result.current.state.walkFilter).toEqual(later);
    expect(lastApp(h)).toMatchObject({ label: "phase", body: CHAT.lines.done.replace("{n}", "2") });
    expect(h.hook.result.current.state.messages.some((m) => m.kind === "app" && m.label === "walk")).toBe(false);
    for (const ruleId of order) {
      await tick();
      const live = panelCards(h).at(-1)!;
      expect(live).toMatchObject({ slot: "panel", state: "idle", live: true });
      expect(live.card.ruleId).toBe(ruleId);
      expect(h.hook.result.current.state.live).toBe(live.id);
      h.control.done = [...h.control.done, stepFor(h, ruleId).id];
      act(() => h.hook.result.current.controller.link(live.id));
      expect(cards(h.hook.result.current.state.messages).find((c) => c.id === live.id)?.outcome).toBe("snoozed");
    }
    await tick();
    // Every noted row was put off and the permission step is not an item; the by-hand 011 has no step, so it is the one still open.
    expect(h.bridge.undone().map((s) => s.kind)).toEqual(["permission"]);
    expect(lastApp(h)).toMatchObject({ label: "end", headline: null, body: expect.stringMatching(/^2 fixed, 1 still open\. /) });
    expect(h.hook.result.current.state.walking).toBe(false);
    expect(h.hook.result.current.state.walkFilter).toBeNull();
    expect(h.bridge.run).toHaveBeenCalledTimes(1);
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("a walk tick while Settings is open lands nothing; back on the home the next card lands at once", async () => {
    vi.useFakeTimers();
    const h = harness();
    const later = result(h).recipe!.tickedLater;
    const first = h.plan.steps.flatMap((s) => ((s.kind === "fix" || s.kind === "show") && later.includes(s.ruleId) ? [s.ruleId] : []))[0];
    await runBatch(h);
    h.holder.route = { name: "settings" };
    h.hook.rerender();
    await tick();
    expect(panelCards(h)).toHaveLength(0);
    expect(h.hook.result.current.state.walking).toBe(true);
    h.holder.route = HOME;
    h.hook.rerender();
    expect(panelCards(h).at(-1)?.card.ruleId).toBe(first);
    expect(h.hook.result.current.promoted).toBe(1);
  });

  it("a bare typed reminder with the walk's card the one open card, under a write-up that names nothing, reminds the walk's item at zero calls", async () => {
    vi.useFakeTimers();
    const h = harness();
    await runBatch(h);
    await tick();
    const open = panelCards(h).at(-1)!;
    act(() => h.hook.result.current.controller.chip("write_up"));
    act(() => void h.hook.result.current.controller.send("ask me on Sunday"));
    expect(h.bridge.remind).toHaveBeenCalledWith(open.step, "sunday");
    expect(cards(h.hook.result.current.state.messages).find((c) => c.id === open.id)?.outcome).toBe("snoozed");
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("What's next? and What is urgent? while the walk's card is idle in the panel land no second card: one idle card, the panel's, and the next tick lands nothing new", async () => {
    vi.useFakeTimers();
    const h = harness();
    await runBatch(h);
    await tick();
    const onPanel = panelCards(h).at(-1)!;
    expect(onPanel).toMatchObject({ state: "idle", live: true });
    expect(onPanel.card.ruleId).toBe("TL-MAC-002");
    // The done chips do not offer What's next? while the card waits; the typed form still answers.
    expect(h.hook.result.current.chips.map((c) => c.id)).toEqual(["check_again", "what_checked"]);
    act(() => h.hook.result.current.controller.chip("whats_next"));
    expect(lastApp(h)).toMatchObject({ headline: CHAT.nextLead, body: CHAT.lines.nextInPanel });
    act(() => h.hook.result.current.controller.chip("what_is_urgent"));
    // The urgent step (the disk) is not the panel's card, so it lands as a row, never a second primary.
    expect(h.hook.result.current.state.messages.at(-2)).toMatchObject({ kind: "row" });
    const idle = cards(h.hook.result.current.state.messages).filter((c) => c.card.kind !== "result" && c.state === "idle");
    expect(idle).toHaveLength(1);
    expect(idle[0]?.id).toBe(onPanel.id);
    expect(h.hook.result.current.state.live).toBe(onPanel.id);
    await tick();
    expect(panelCards(h)).toHaveLength(1);
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("a third Do this later asks nothing: the walk goes on to the next ticked row and the closing line still arrives; a typed accept mid-walk resumes it on No, keep asking", async () => {
    vi.useFakeTimers();
    const h = harness();
    // The real bridge returns the rule once laterCount reaches the ask threshold; the chat no longer lands the accept card for it.
    const snooze = vi.mocked(h.bridge.later).getMockImplementation();
    vi.mocked(h.bridge.later).mockImplementation((step) => {
      snooze?.(step);
      return step.kind === "fix" || step.kind === "show" ? [step.ruleId] : [];
    });
    await runBatch(h);
    await tick();
    const first = panelCards(h).at(-1)!;
    h.control.done = [...h.control.done, first.step!.id];
    act(() => h.hook.result.current.controller.link(first.id));
    expect(cards(h.hook.result.current.state.messages).some((c) => c.card.kind === "accept")).toBe(false);
    await tick();
    const second = panelCards(h).at(-1)!;
    expect(second.id).not.toBe(first.id);
    expect(second).toMatchObject({ slot: "panel", state: "idle" });
    // A typed accept for a later row lands in the log live; "No, keep asking" resolves it and the walk goes on from the panel's card.
    act(() => h.hook.result.current.controller.send("leave the disk alone"));
    const accept = live(h);
    expect(accept.card).toMatchObject({ kind: "accept", ruleId: "TL-MAC-001" });
    act(() => h.hook.result.current.controller.link(accept.id));
    expect(cards(h.hook.result.current.state.messages).filter((c) => c.card.kind !== "result" && c.state === "idle")).toHaveLength(1);
    for (const card of [second]) {
      h.control.done = [...h.control.done, card.step!.id];
      act(() => h.hook.result.current.controller.link(card.id));
      await tick();
    }
    while (panelCards(h).at(-1)?.state === "idle") {
      const card = panelCards(h).at(-1)!;
      h.control.done = [...h.control.done, card.step!.id];
      act(() => h.hook.result.current.controller.link(card.id));
      await tick();
    }
    // Every noted row was put off (the backup question's No included); the by-hand 011 is the one still open.
    expect(lastApp(h)).toMatchObject({ label: "end", headline: null, body: expect.stringMatching(/^2 fixed, 1 still open\. /) });
    expect(h.hook.result.current.state.walking).toBe(false);
  });

  it("a detour in the gap after the batch, then back: the restored transcript resumes the walk over the still-open ticked rows and lands the next card", async () => {
    vi.useFakeTimers();
    const h = harness();
    await runBatch(h);
    expect(panelCards(h)).toHaveLength(0);
    h.hook.unmount();
    // The cleanup waits one microtask, then ends the walk for the store.
    await act(async () => {
      await Promise.resolve();
    });
    expect(h.bridge.transcript.read(h.plan.reportId)?.walking).toBe(false);
    const again = h.remount();
    expect(again.result.current.state.messages.some((m) => m.kind === "app" && m.label === "opening")).toBe(true);
    expect(again.result.current.state.walkFilter).toEqual(["TL-MAC-002", "TL-MAC-022", "TL-MAC-026", "TL-MAC-003", "TL-MAC-001", "TL-MAC-010"]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(autoAdvanceMs(false) + 1);
    });
    const next = cards(again.result.current.state.messages).filter((c) => c.slot === "panel" && c.card.kind !== "result").at(-1)!;
    expect(next).toMatchObject({ slot: "panel", state: "idle", live: true });
    expect(next.card.ruleId).toBe("TL-MAC-002");
    expect(h.bridge.run).toHaveBeenCalledTimes(1);
    again.unmount();
  });

  it("skips an unticked noted row: the walk lands the next ticked one and the unticked row counts as still open at the end", async () => {
    vi.useFakeTimers();
    const h = harness();
    const card = result(h);
    const later = card.recipe!.tickedLater;
    for (const id of later.slice(1)) act(() => h.hook.result.current.controller.toggleRecipe(card.id, id));
    expect(result(h).recipe?.tickedLater).toEqual([later[0]]);
    await runBatch(h);
    expect(h.hook.result.current.state.walkFilter).toEqual([later[0]]);
    await tick();
    expect(panelCards(h)).toHaveLength(1);
    expect(panelCards(h)[0]?.card.ruleId).toBe(later[0]);
    h.control.done = [...h.control.done, stepFor(h, later[0]!).id];
    act(() => h.hook.result.current.controller.link(panelCards(h)[0]!.id));
    await tick();
    expect(panelCards(h)).toHaveLength(1);
    // The five unticked rows and the by-hand 011 stay open; the permission step is still undone but is not an item, so it does not count.
    expect(lastApp(h)).toMatchObject({ label: "end", headline: null, body: expect.stringMatching(/^2 fixed, 6 still open\. /) });
    expect(h.bridge.undone().length).toBe(6);
    // The band reads the same title from the same state (N4: both files use the same forms).
    const tally = chatTally(h.bridge, BATCH_REPORT, true, PROFILE, h.hook.result.current.state, NOW);
    const band = panelViewOf({ kind: "chat", plan: h.plan, diff: null, active: null, walking: false, reminders: [] }, h.hook.result.current.state, h.holder.scan, true, { fixed: 2, undone: 6, watchOn: true, tally, settledIds: settledOf(h.bridge) });
    expect(band.kind).toBe("closing");
    expect(lastApp(h)?.body?.startsWith(band.band.title)).toBe(true);
  });

  it("a batch row that did not change and has a pane becomes a show card first in the walk, even with nothing else ticked; a left-alone row is removed and not counted", async () => {
    vi.useFakeTimers();
    const h = harness();
    const card = result(h);
    const later = card.recipe!.tickedLater;
    for (const id of later) act(() => h.hook.result.current.controller.toggleRecipe(card.id, id));
    // Leave the first noted row alone: the accept card lands in the panel, its primary removes the row and the bridge accepts it.
    act(() => h.hook.result.current.controller.leaveAloneRow(card.id, later[0]!));
    const accept = live(h);
    act(() => h.hook.result.current.controller.primary(accept.id));
    expect(result(h).card.ruleIds).not.toContain(later[0]);
    // The real bridge settles the accepted step; the fake needs telling.
    h.control.done = [stepFor(h, later[0]!).id];
    const failed = BATCH_IDS[1]!;
    await runBatch(h, BATCH_IDS.map((ruleId) => ({ ruleId, ok: ruleId !== failed })), failed);
    h.control.done = [stepFor(h, later[0]!).id, "batch"];
    expect(h.hook.result.current.state.walkFilter).toEqual([]);
    expect(lastApp(h)).toMatchObject({ label: "phase", body: CHAT.lines.done.replace("{n}", "1") });
    await tick();
    const show = panelCards(h).at(-1)!;
    expect(show.card).toMatchObject({ kind: "show", ruleId: failed });
    expect(show.slot).toBe("panel");
    h.control.done = [...h.control.done, "batch", show.step!.id];
    act(() => h.hook.result.current.controller.link(show.id));
    await tick();
    // 1 fixed; the five unticked noted rows and the by-hand 011 stay open; the pane put off and the left-alone row are not counted, nor is the permission step.
    expect(lastApp(h)).toMatchObject({ label: "end", headline: null, body: expect.stringMatching(/^1 fixed, 6 still open\. /) });
    expect(h.bridge.undone().some((s) => (s.kind === "fix" || s.kind === "show") && s.ruleId === later[0])).toBe(false);
  });
});
