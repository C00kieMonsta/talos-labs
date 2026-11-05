// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { ReactNode } from "react";
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import type { AiAvailability, ChatResult, DailyPort, ExplainerPort, ExplainerResult, GuidedMemory, JournalPage, JournalPort, WatchActivityEvent, WatchPort, WatchState } from "@talos/core";
import type { ChatBridge } from "../guided/state";
import { BATCH_MACHINE, DEV_MACHINE, EMPTY_GUIDED_MEMORY, REMINDER_HOUR, WATCH_AGENT_PORTS_READY, askWhyQuestion, calmRow, convertedShowStep, localDayKey, reminderDate, validateChat } from "@talos/core";
import { AppContext } from "../app/context";
import { HOME } from "../app/router";
import type { Route } from "../app/router";
import type { AppContextValue } from "../app/context";
import { fakeAdapters, fakeContextValue, fakeDailyPort, fakeJournalPort, fakeWatchController, fakeWatchPort, fakeWatchState } from "../app/testing";
import { AI_OPEN_APPLE_SETTINGS, formatTime } from "../app/labels";
import { weekSeed } from "../adapters/demo-journal-seed";
import { bindJournalPort, notifyJournalChanged } from "../journal/record";
import { invalidateScope, readScope } from "../journal/scope";
import { scopeForModel } from "@talos/core";
import { dailyNow } from "../daily/clock";
import type { GuidedPlan } from "@talos/core";
import { ACTIVITY, CHAT, COVERAGE, EXPLAIN, FISHY, JOURNAL, LATER_FLASH, RESULT, SHOW, WATCH } from "../guided/copy";
import { guidedFor, ruleIdsOf } from "../guided/plan";
import { openingStep } from "./reduce";
import { CHAT_PARTIAL_MS, CHAT_REDUCED_PARTIAL_MS } from "./useChat";
import type { UseChat } from "./useChat";
import { ChatModel } from "./ChatModel";
import { cardContent } from "./cards";
import { autoAdvanceMs } from "../guided/timing";
import { DEFAULT_SETTINGS } from "../settings";
import type { AppSettings } from "../settings";
import type { BriefState, ScanState } from "../scan/machine";
import { EMPTY_BRIEF } from "../scan/machine";
import { WatchControllerContext } from "../watch/watch-controller";
import { ChatDraftContext, bumpWatchCard } from "./draft";
import type { ChatDraft } from "./draft";
import type { ChatMessage } from "./state";
import { ACT_ITEM, BATCH_REPORT, NOW, REPLY, REPORT, allowedFor, fakeBridge, planFor, planForBatch, scriptedExplainer } from "./testing";
import { visibleWalkRows } from "./walk";
import type { ScriptedChat } from "./testing";
import { CHAT_BUSY_RETRY_MS, CHAT_STILL_WAITING_MS, CHAT_WATCH_CHECK_MS, aiUsableFrom, noAiRefusal, roundRating, useChat } from "./useChat";
import { stubGate } from "../app/gate.testing";
import { DemoAdvisories, type AdvisoryPort } from "../advisories/port";
import { DemoProtection, type ProtectionPort } from "../protection/port";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete window.__talosDemoPace;
});

interface Holder {
  scan: ScanState;
  /** Stable across renders, so a test can assert the brief and the person-first wrapper were called. */
  brief: ReturnType<typeof vi.fn<AppContextValue["scan"]["brief"]>>;
  withPersonRequest: ReturnType<typeof vi.fn<(run: () => Promise<unknown>) => void>>;
  availability: AiAvailability | null;
  watch: WatchState | null;
  draft: ChatDraft | null;
  consume: (seq: number) => void;
  licensed: boolean;
  provider: AppSettings["explainer"]["provider"];
  /** The stored provider when it differs from the one in use (DESIGN-TIERS 2.7); absent, the same. */
  stored?: AppSettings["explainer"]["provider"];
  /** The route the chat lives under; the act-now card and the walk wait for the home. */
  route: Route;
}

/** What the tests read of a mounted hook, from renderHook or from the StrictMode mount. */
interface HarnessMount {
  readonly result: { readonly current: UseChat };
  rerender(bridge?: ChatBridge): void;
  unmount(): void;
}

interface HarnessOptions {
  readonly journal?: JournalPort;
  readonly advisories?: AdvisoryPort;
  readonly protection?: ProtectionPort;
  /** Mount through createRoot under React.StrictMode, which double-invokes effects as the dev build does. */
  readonly strict?: boolean;
  readonly provider?: AppSettings["explainer"]["provider"];
  /** Present from the first render, as a watch draft that arrives with the plan. */
  readonly draft?: ChatDraft;
  readonly watch?: WatchState;
  /** Merged over the scripted port: the resident process methods (warm, reset, off) under test. */
  readonly port?: Partial<ExplainerPort>;
  /** The daily history the reading is built from; absent, the empty one. */
  readonly daily?: DailyPort;
  /** Merged over the fake watch port: investigate, closeWatch and onActivity under test. */
  readonly watchPort?: Partial<WatchPort>;
  /** The brief slice the scan holds at mount (the plan reading as the opening's block). */
  readonly brief?: BriefState;
  /** False leaves the log as the opening lands it now: the result card in the panel slot and no step card. */
  readonly openingStep?: boolean;
  /** The batch machine in place of the dev machine, for the cases that need a batch step. */
  readonly batch?: boolean;
}

/** `memory` is what the allow-lists read; `planMemory` is what the plan was built from, so a step can outlive an accept. */
function harness(script: ScriptedChat = {}, licensed = true, memory: GuidedMemory = EMPTY_GUIDED_MEMORY, planMemory: GuidedMemory = memory, options: HarnessOptions = {}) {
  const plan = options.batch === true ? planForBatch(licensed, planMemory) : planFor(licensed, planMemory);
  const { bridge, control } = fakeBridge(plan);
  const explainer = scriptedExplainer(script);
  const port: ExplainerPort = { ...explainer.port, ...options.port };
  const holder: Holder = { scan: { kind: "ready", report: options.batch === true ? BATCH_REPORT : REPORT, state: options.batch === true ? BATCH_MACHINE : DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: options.brief ?? EMPTY_BRIEF }, brief: vi.fn(async () => undefined), withPersonRequest: vi.fn(), availability: "available", watch: options.watch ?? fakeWatchState(), draft: options.draft ?? null, consume: vi.fn(), licensed, provider: options.provider ?? "chatgpt", route: HOME };
  const adapters = fakeAdapters({ createExplainer: vi.fn(async () => port), ...(options.journal === undefined ? {} : { journal: options.journal }), ...(options.daily === undefined ? {} : { daily: options.daily }), ...(options.advisories === undefined ? {} : { advisories: options.advisories }), ...(options.protection === undefined ? {} : { protection: options.protection }), ...(options.watchPort === undefined ? {} : { watch: fakeWatchPort(options.watchPort) }) });
  const watch = fakeWatchController();
  const withPersonRequest = <T,>(run: () => Promise<T>): Promise<T> => {
    holder.withPersonRequest(run);
    return run();
  };
  const wrapper = ({ children }: { children: ReactNode }) => {
    const settings: AppSettings = { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, provider: holder.provider }, watch: { ...DEFAULT_SETTINGS.watch, enabled: true } };
    const base = fakeContextValue({ adapters, license: { status: "none" }, gate: stubGate(holder.licensed), scanState: holder.scan, settings, guidedMemory: memory });
    const value: AppContextValue = { ...base, storedExplainer: { ...settings.explainer, provider: holder.stored ?? holder.provider }, router: { ...base.router, route: holder.route }, ai: { ...base.ai, availability: holder.availability }, scan: { ...base.scan, brief: holder.brief, withPersonRequest } };
    return createElement(AppContext.Provider, { value }, createElement(WatchControllerContext.Provider, { value: { ...watch, state: holder.watch } }, createElement(ChatDraftContext.Provider, { value: { draft: holder.draft, consume: holder.consume } }, children)));
  };
  // `rerender(nextBridge)` hands the hook a new bridge object the way useGuided does; a bare `rerender()` keeps the last one.
  const current = { bridge };
  const mount = (): HarnessMount =>
    renderHook(
      (b: ChatBridge | undefined) => {
        if (b !== undefined) current.bridge = b;
        return useChat(current.bridge);
      },
      { wrapper, initialProps: bridge },
    );
  // renderHook does not double-invoke effects here, so the StrictMode mount goes through createRoot under act.
  const mountStrict = (): HarnessMount => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const result = { current: undefined as unknown as UseChat };
    const Probe = ({ b }: { b: ChatBridge }) => {
      result.current = useChat(b);
      return null;
    };
    const draw = (b: ChatBridge) => act(() => root.render(createElement(StrictMode, null, createElement(wrapper, null, createElement(Probe, { b })))));
    draw(current.bridge);
    return {
      result,
      rerender: (b) => {
        if (b !== undefined) current.bridge = b;
        draw(current.bridge);
      },
      unmount: () =>
        act(() => {
          root.unmount();
          container.remove();
        }),
    };
  };
  const remount = options.strict === true ? mountStrict : mount;
  const hook = remount();
  // CHECKUP region: the opening lands the result card in the panel slot now (DESIGN-SIMPLE section 3); these cases read the log, so the opening step's card is promoted into it as the old opening drew it.
  const last = [...hook.result.current.state.messages].reverse().find((m) => m.kind === "card");
  if (options.openingStep !== false && last?.kind === "card" && last.slot === "panel") {
    const step = openingStep(bridge.undone(), bridge.reminders);
    if (step !== null) act(() => hook.result.current.controller.promoteStep(step.id));
  }
  // The unmount cleanup runs one microtask later (StrictMode guard), so the store is read after it.
  const unmount = async () => {
    hook.unmount();
    await Promise.resolve();
  };
  return { hook, bridge, control, explainer, holder, plan, adapters, watch, unmount, remount };
}

/** The log's kinds: the panel's result card is the check-up panel's, so it is not counted here. */
const kinds = (messages: readonly ChatMessage[]) => messages.filter((m) => !(m.kind === "card" && m.slot === "panel")).map((m) => m.kind);
const cards = (messages: readonly ChatMessage[]) => messages.filter((m): m is Extract<ChatMessage, { kind: "card" }> => m.kind === "card" && m.slot !== "panel");

describe("direct manual-fix review", () => {
  it("opens the current FileVault steps without a model call or setting change, including without a licence", () => {
    for (const licensed of [true, false]) {
      const h = harness({}, licensed, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { openingStep: false });
      let opened = false;
      act(() => { opened = h.hook.result.current.controller.reviewRule("TL-MAC-001"); });
      expect(opened).toBe(true);
      const active = h.hook.result.current.state.messages.find(message => message.kind === "card" && message.id === h.hook.result.current.state.live);
      expect(active).toMatchObject({ kind: "card", slot: "panel", step: { kind: "show", ruleId: "TL-MAC-001" }, state: "idle" });
      expect(h.bridge.run).not.toHaveBeenCalled();
      expect(h.explainer.calls).toHaveLength(0);
      cleanup();
    }
  });
  it("revalidates the live report before opening old FileVault guidance", () => {
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { openingStep: false });
    const action = h.hook.result.current.controller.reviewRule;
    h.holder.scan = { ...h.holder.scan, report: { ...REPORT, results: REPORT.results.map(result => result.ruleId === "TL-MAC-001" ? { ...result, status: "pass" as const } : result) } } as ScanState;
    h.hook.rerender();
    expect(action("TL-MAC-001")).toBe(false);
    expect(h.bridge.run).not.toHaveBeenCalled();
  });
  it("does not revive accepted FileVault findings", () => {
    const memory = { ...EMPTY_GUIDED_MEMORY, accepted: { "TL-MAC-001": NOW } };
    const h = harness({}, true, memory, memory, { openingStep: false });
    expect(h.hook.result.current.controller.reviewRule("TL-MAC-001")).toBe(false);
    expect(h.bridge.run).not.toHaveBeenCalled();
  });
});

describe("roundRating", () => {
  it("act_now gives the act card, keep_an_eye the look card over the top item, calm no card", () => {
    expect(roundRating(fakeWatchState({ rating: "act_now", items: [ACT_ITEM] }))).toEqual({ line: ACTIVITY.investigate.act, item: ACT_ITEM, rating: "act" });
    expect(roundRating(fakeWatchState({ rating: "keep_an_eye", items: [ACT_ITEM] }))).toEqual({ line: ACTIVITY.investigate.lookOne, item: ACT_ITEM, rating: "look" });
    expect(roundRating(fakeWatchState({ rating: "keep_an_eye", items: [] }))).toMatchObject({ item: null, rating: "look" });
    expect(roundRating(fakeWatchState({ rating: "calm", items: [ACT_ITEM] }))).toEqual({ line: ACTIVITY.investigate.calm, item: null, rating: null });
    expect(roundRating(null)).toEqual({ line: ACTIVITY.investigate.calm, item: null, rating: null });
  });
});

describe("useChat", () => {
  it("opens with the two lines, the result card in the panel, no call, and the result row's chips", () => {
    const h = harness({}, true, undefined, undefined, { openingStep: false });
    const { state, chips } = h.hook.result.current;
    expect(kinds(state.messages)).toEqual(["app"]);
    expect(state.messages[0]).toMatchObject({ kind: "app", label: "opening", headline: null });
    expect(state.messages.at(-1)).toMatchObject({ kind: "card", slot: "panel", live: true });
    expect(cards(state.messages)).toHaveLength(0);
    expect(h.explainer.calls).toHaveLength(0);
    // The result row (DESIGN-HOME-V2 section 3): What is urgent?, What did you check?, Write this up with under two days of history.
    expect(chips.map((c) => c.label)).toEqual([CHAT.chips.whatIsUrgent, JOURNAL.chip, ACTIVITY.chips.writeUp]);
    expect(h.hook.result.current.busy).toBe(false);
  });

  it("a typed turn streams into the block, lands the validated cards and records one call with the person's words only", async () => {
    const h = harness({ partials: ["The disk", "The disk matters."], result: { ok: true, value: { reply: "The disk matters.", relatedRuleIds: ["TL-MAC-026"], outsideScope: false, intents: [{ kind: "show_where", ruleId: "TL-MAC-001" }], locked: [] } } });
    act(() => h.hook.result.current.controller.send("Why does the disk matter?"));
    expect(kinds(h.hook.result.current.state.messages).slice(-2)).toEqual(["person", "model"]);
    expect(h.hook.result.current.busy).toBe(true);
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    const { state } = h.hook.result.current;
    const model = state.messages.find((m) => m.kind === "model");
    expect(model?.kind === "model" && model.text).toBe("The disk matters.");
    expect(kinds(state.messages).slice(-3)).toEqual(["model", "card", "row"]);
    // The panel lists the disk row, so the model's card draws "Show me in the list" and holds no primary (DESIGN-HOME-V2 section 3).
    const named = cards(state.messages).at(-1);
    expect(named?.card.ruleId).toBe("TL-MAC-001");
    expect(named?.live).toBe(false);
    expect(state.live).toBeNull();
    expect(state.calls).toBe(1);
    expect(h.explainer.calls).toHaveLength(1);
    const input = h.explainer.calls[0]!.input;
    expect(input.question).toBe("Why does the disk matter?");
    expect(input.history).toEqual([]);
    expect(input.plan.stepRuleIds.length).toBeGreaterThan(0);
    expect(JSON.stringify(input)).not.toContain("/Users");
  });

  it("guides the user's review request through the urgent item without a model call or a setting change", () => {
    const h = harness({}, true, undefined, undefined, { openingStep: false, batch: true });
    h.holder.availability = "model_not_ready";
    h.hook.rerender();
    act(() => void h.hook.result.current.controller.send("help me review all the things to fix"));
    expect(h.hook.result.current.state.walking).toBe(true);
    const active = h.hook.result.current.state.messages.find((m) => m.kind === "card" && m.live);
    expect(active).toMatchObject({ kind: "card", card: { ruleId: "TL-MAC-001" }, state: "idle" });
    expect(h.explainer.calls).toHaveLength(0);
    expect(h.bridge.run).not.toHaveBeenCalled();
  });

  it("sends aggregate software counts to the model and keeps advisory evidence and paths local", async () => {
    const h = harness({}, true, undefined, undefined, { advisories: new DemoAdvisories("node") });
    await act(async () => undefined);
    act(() => void h.hook.result.current.controller.send("Why do software updates matter?"));
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    expect(h.explainer.calls[0]?.input.context.software).toEqual({ products: 1, matches: 13, coverage: "partial" });
    const context = JSON.stringify(h.explainer.calls[0]?.input.context);
    expect(context).not.toContain("/Users");
    expect(context).not.toContain("DEMO-NODE");
    expect(context).not.toContain("Node.js security advisory");
  });

  it("a reply naming a passing rule for Details or Explain draws no card: the reply stands alone", async () => {
    const passing = REPORT.results.find((r) => r.status === "pass")!.ruleId;
    const h = harness({ result: { ok: true, value: { reply: "That one is fine.", relatedRuleIds: [], outsideScope: false, intents: [{ kind: "open_details", ruleId: passing }, { kind: "explain_rule", ruleId: passing }], locked: [] } } });
    const before = cards(h.hook.result.current.state.messages).length;
    act(() => void h.hook.result.current.controller.send("Is my firewall fine?"));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    expect(cards(h.hook.result.current.state.messages)).toHaveLength(before);
    expect(h.hook.result.current.state.messages.filter((m) => m.kind === "row")).toHaveLength(0);
  });

  it("a bare typed reminder with no card in the log asks which one at zero calls, in the chip's words and the grammar's", () => {
    for (const text of ["remind me on Sunday", "ask me tomorrow"]) {
      const h = harness({}, true, undefined, undefined, { openingStep: false });
      const before = h.hook.result.current.state.messages.length;
      act(() => void h.hook.result.current.controller.send(text));
      const added = h.hook.result.current.state.messages.slice(before);
      expect(added.filter((m) => m.kind === "app").map((m) => (m.kind === "app" ? m.body : null)), text).toEqual([CHAT.remindWhich]);
      expect(h.bridge.remind).not.toHaveBeenCalled();
      expect(h.bridge.remindRules).not.toHaveBeenCalled();
      expect(h.explainer.calls).toHaveLength(0);
      cleanup();
    }
  });

  it("a bare typed reminder with exactly one open card puts that card off at zero calls, even when the card's first rule can no longer be reminded", () => {
    const batch = planForBatch(true).steps.find((s) => s.kind === "batch")!;
    const [first, second] = ruleIdsOf(batch);
    // The first rule was left alone after the plan was built, so the grammar's newest rule is not one a reminder can take.
    const h = harness({}, true, { ...EMPTY_GUIDED_MEMORY, accepted: { [first!]: "2026-10-10T09:00:00.000Z" } }, EMPTY_GUIDED_MEMORY, { batch: true });
    act(() => h.hook.result.current.controller.promoteStep(batch.id));
    const open = cards(h.hook.result.current.state.messages).filter((c) => c.state === "idle");
    expect(open.map((c) => c.card.kind)).toEqual(["batch"]);
    act(() => void h.hook.result.current.controller.send("remind me on Sunday"));
    expect(h.bridge.remind).toHaveBeenCalledWith(batch, "sunday");
    const bodies = h.hook.result.current.state.messages.flatMap((m) => (m.kind === "app" ? [m.body] : m.kind === "card" && m.result !== null ? [m.result] : []));
    expect(bodies).not.toContain(CHAT.remindWhich);
    expect(second).toBeDefined();
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("a bare typed reminder after a watch card folded the step card into a row asks which one, at zero calls", () => {
    const h = harness();
    h.holder.watch = fakeWatchState({ rating: "act_now", items: [ACT_ITEM] });
    h.hook.rerender();
    expect(cards(h.hook.result.current.state.messages).filter((c) => c.state === "idle").map((c) => c.card.kind)).toEqual(["watch"]);
    act(() => void h.hook.result.current.controller.send("remind me on Sunday"));
    expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "app", body: CHAT.remindWhich });
    expect(h.bridge.remind).not.toHaveBeenCalled();
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("the still-waiting line fires after eight seconds with no partial and Stop keeps the turn with Send again", async () => {
    vi.useFakeTimers();
    const h = harness({ hold: true });
    act(() => h.hook.result.current.controller.send("Why?"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CHAT_STILL_WAITING_MS + 1);
    });
    const model = h.hook.result.current.state.messages.find((m) => m.kind === "model");
    expect(model?.kind === "model" && model.stillWaiting).toBe(true);
    expect(h.hook.result.current.state.announce.text).toBe(CHAT.stillWaiting.chatgpt);
    act(() => h.hook.result.current.controller.stop());
    const { state } = h.hook.result.current;
    expect(state.messages.some((m) => m.kind === "model")).toBe(false);
    const person = state.messages.find((m) => m.kind === "person");
    expect(person?.kind === "person" && person.stopped && person.resend).toBe(true);
    expect(state.composer.kind).toBe("ready");
    h.explainer.settle();
  });

  it("limit_reached mid-stream removes the partial, appends the notice and disables the field; available re-enables it", async () => {
    const h = harness({ partials: ["The disk"], fail: "limit_reached", failAfter: 1 });
    act(() => h.hook.result.current.controller.send("Why?"));
    await waitFor(() => expect(h.hook.result.current.state.composer.kind).toBe("limit"));
    const { state } = h.hook.result.current;
    expect(state.messages.some((m) => m.kind === "model")).toBe(false);
    const notice = state.messages.at(-1);
    expect(notice?.kind === "notice" && notice.text).toBe(`${EXPLAIN.limit.chatgpt} ${EXPLAIN.limitBack}`);
    expect(state.messages.find((m) => m.kind === "person")?.kind === "person" && (state.messages.find((m) => m.kind === "person") as Extract<ChatMessage, { kind: "person" }>).stopped).toBe(false);
    h.holder.availability = "limit_reached";
    h.hook.rerender();
    h.holder.availability = "available";
    h.hook.rerender();
    expect(h.hook.result.current.state.composer.kind).toBe("ready");
  });

  it("the guard, a typed chip and the accept grammar all answer without a call", () => {
    const h = harness();
    const { controller } = h.hook.result.current;
    act(() => controller.send("leave /Users/alice alone"));
    expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "notice", text: CHAT.guard });
    act(() => controller.send("show me the list"));
    expect(h.hook.result.current.state.messages.at(-1)?.kind).toBe("row");
    act(() => controller.send("I know about the disk"));
    const accept = cards(h.hook.result.current.state.messages).find((c) => c.card.kind === "accept");
    expect(accept?.card.ruleId).toBe("TL-MAC-001");
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("asks which finding and handles its named choice offline, leaving the final confirmation to the person", () => {
    const h=harness();h.holder.availability="provider_unavailable";h.hook.rerender();
    act(()=>h.hook.result.current.controller.send("ignore this one"));
    expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({kind:"app",headline:"Which finding would you like to leave alone?"});
    h.hook.rerender({...h.bridge});
    act(()=>h.hook.result.current.controller.send(guidedFor("TL-MAC-026").headline));
    const accept=cards(h.hook.result.current.state.messages).find(c=>c.card.kind==="accept");
    expect(accept?.card.ruleId).toBe("TL-MAC-026");
    expect(h.bridge.accept).not.toHaveBeenCalled();expect(h.explainer.calls).toHaveLength(0);
    act(()=>h.hook.result.current.controller.primary(accept!.id));
    expect(h.bridge.accept).toHaveBeenCalledWith(["TL-MAC-026"]);
  });

  it("Do it for me lands the recipe card (a batch card); its primary starts the plan's batch step narrowed to the ticked ids through the bridge and the settled outcome lands as the result line", async () => {
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { batch: true });
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live);
    expect(live?.card.kind).toBe("batch");
    act(() => h.hook.result.current.controller.primary(live!.id));
    expect(h.bridge.run).toHaveBeenCalledWith(h.plan.steps[0], undefined);
    expect(h.hook.result.current.state.working).toBe(live!.id);
    expect(h.hook.result.current.chips).toEqual([]);
    h.control.settled = { step: h.plan.steps[0]!, outcome: "fixed", state: { kind: "done", line: "Done. 2 things fixed.", rows: [] } };
    h.holder.scan = { ...h.holder.scan };
    h.hook.rerender();
    await waitFor(() => expect(h.hook.result.current.state.working).toBeNull());
    const done = cards(h.hook.result.current.state.messages).find((c) => c.id === live!.id);
    expect(done?.state).toBe("resolved");
    expect(done?.result).toBe("Done. 2 things fixed.");
    expect(h.hook.result.current.chips.map((c) => c.label)).toContain(CHAT.chips.whatsNext);
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("Do this later snoozes through the bridge and the end message follows the last step", () => {
    const h = harness();
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    h.control.done = h.plan.steps.map((s) => s.id);
    act(() => h.hook.result.current.controller.link(live.id));
    expect(h.bridge.later).toHaveBeenCalledWith(live.step);
    const { messages } = h.hook.result.current.state;
    expect(cards(messages).find((c) => c.id === live.id)?.result).toBe(LATER_FLASH);
    expect(messages.at(-1)).toMatchObject({ kind: "app", label: "end" });
  });

  it("the watch's act-now while the chat is open appends the exchange, demotes the idle card and keeps the draft", () => {
    const h = harness();
    h.holder.draft = { text: "keep", seq: 1 };
    h.hook.rerender();
    h.holder.watch = fakeWatchState({ rating: "act_now", items: [ACT_ITEM] });
    h.hook.rerender();
    const { state, forced } = h.hook.result.current;
    expect(kinds(state.messages)).toEqual(["app", "row", "card"]);
    expect(cards(state.messages)[0]?.card.kind).toBe("watch");
    expect(forced).toBe(1);
    expect(state.draft).toBe("keep");
    h.hook.rerender();
    expect(kinds(h.hook.result.current.state.messages)).toHaveLength(3);
  });

  it("the act-now while Settings is open lands nothing; back on the home the exchange lands once", () => {
    const h = harness();
    h.holder.route = { name: "settings" };
    h.hook.rerender();
    h.holder.watch = fakeWatchState({ rating: "act_now", items: [ACT_ITEM] });
    h.hook.rerender();
    expect(cards(h.hook.result.current.state.messages).filter((c) => c.card.kind === "watch")).toHaveLength(0);
    expect(h.hook.result.current.forced).toBe(0);
    h.holder.route = HOME;
    h.hook.rerender();
    expect(cards(h.hook.result.current.state.messages).filter((c) => c.card.kind === "watch")).toHaveLength(1);
    expect(h.hook.result.current.forced).toBe(1);
    h.hook.rerender();
    expect(cards(h.hook.result.current.state.messages).filter((c) => c.card.kind === "watch")).toHaveLength(1);
  });

  it("another provider chosen while the chat lives on: a turn in flight stops, the transcript starts over and the opening lands again", async () => {
    const h = harness({ hold: true });
    act(() => h.hook.result.current.controller.send("Why does the disk matter?"));
    expect(h.hook.result.current.busy).toBe(true);
    h.holder.provider = "claude_plan";
    h.hook.rerender();
    const { state, busy } = h.hook.result.current;
    expect(busy).toBe(false);
    expect(state.provider).toBe("claude_plan");
    expect(state.messages.some((m) => m.kind === "person")).toBe(false);
    expect(state.messages.filter((m) => m.kind === "app" && m.label === "opening")).toHaveLength(1);
    expect(h.hook.result.current.extras).toEqual({});
  });

  it("a notification tap before the home mounts (the tap from Settings) still lands the look card once the opening has landed; a later mount never replays it", () => {
    bumpWatchCard();
    const watch = fakeWatchState({ rating: "keep_an_eye", items: [ACT_ITEM] });
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { watch });
    const look = cards(h.hook.result.current.state.messages).filter((c) => c.card.kind === "watch");
    expect(look).toHaveLength(1);
    expect(look[0]).toMatchObject({ live: true, rating: "look" });
    expect(h.hook.result.current.state.messages.some((m) => m.kind === "app" && m.label === "watch")).toBe(true);
    h.hook.unmount();
    const again = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { watch });
    expect(cards(again.hook.result.current.state.messages).filter((c) => c.card.kind === "watch")).toHaveLength(0);
  });

  it("a draft equal to the top item's 'Why does ... matter?' sends once; one character off stays a draft with no call", async () => {
    const h = harness();
    h.holder.watch = fakeWatchState({ rating: "act_now", items: [ACT_ITEM] });
    h.hook.rerender();
    const exact = askWhyQuestion(FISHY.noticed.headline.persistence);
    h.holder.draft = { text: `${exact}?`, seq: 1 };
    h.hook.rerender();
    expect(h.hook.result.current.state.draft).toBe(`${exact}?`);
    expect(h.explainer.calls).toHaveLength(0);
    h.holder.draft = { text: exact, seq: 2 };
    h.hook.rerender();
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    expect(h.explainer.calls[0]?.input.question).toBe(exact);
  });

  it("Check now on the watch card draws the row, which the next watch:state resolves, or the 20 s fallback marks couldn't check", async () => {
    vi.useFakeTimers();
    const h = harness({ result: { ok: true, value: { reply: "The watch is on.", relatedRuleIds: [], outsideScope: false, intents: [{ kind: "open_watch", ruleId: null }], locked: [] } } });
    act(() => h.hook.result.current.controller.send("Is the watch on?"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    const watchCard = cards(h.hook.result.current.state.messages).find((c) => c.card.kind === "watch");
    expect(watchCard?.item).toBeNull();
    act(() => h.hook.result.current.controller.primary(watchCard!.id));
    expect(h.watch.checkNow).toHaveBeenCalledTimes(1);
    const row = () => h.hook.result.current.extras[watchCard!.id]?.[0];
    expect(row()?.kind).toBe("watch_check");
    expect(row()?.status).toBe("running");
    expect(h.hook.result.current.state.working).toBe(watchCard!.id);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CHAT_WATCH_CHECK_MS + 1);
    });
    expect(row()?.status).toBe("failed");
    expect(row()?.outcome).toBe("unavailable");
    const first = cards(h.hook.result.current.state.messages).find((c) => c.id === watchCard!.id);
    expect(first?.state).toBe("resolved");
    expect(first?.result).toBe(CHAT.checkFailed);
    // A second check, from a new card, stays running through the state that reads checking and resolves on the one after it.
    act(() => h.hook.result.current.controller.send("Check again please"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    const second = cards(h.hook.result.current.state.messages).filter((c) => c.card.kind === "watch").at(-1);
    expect(second?.id).not.toBe(watchCard!.id);
    act(() => h.hook.result.current.controller.primary(second!.id));
    expect(h.watch.checkNow).toHaveBeenCalledTimes(2);
    const row2 = () => h.hook.result.current.extras[second!.id]?.[0];
    h.holder.watch = fakeWatchState({ checking: true });
    h.hook.rerender();
    expect(row2()?.status).toBe("running");
    h.holder.watch = fakeWatchState({ checking: false });
    h.hook.rerender();
    expect(row2()?.status).toBe("done");
    expect(cards(h.hook.result.current.state.messages).find((c) => c.id === second!.id)?.result).toBe(WATCH.checkedJustNow);
  });
});

/* DESIGN-TIERS 1.3 and 1.10: the free version's chat on the dev machine. */
describe("useChat: the free version", () => {
  // With the disk left by choice nothing is drawn: the seven items to fix are all in the full version.
  const chosen: GuidedMemory = { ...EMPTY_GUIDED_MEMORY, accepted: { "TL-MAC-001": NOW } };

  it("What is urgent? with no urgent step answers Nothing is urgent right now", () => {
    const h = harness({}, false, chosen);
    act(() => h.hook.result.current.controller.chip("what_is_urgent"));
    expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "app", body: CHAT.urgentNone });
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("Show me the list with no drawn row says all 7 are in the full version, with Unlock to Settings", () => {
    const h = harness({}, false, chosen);
    act(() => h.hook.result.current.controller.chip("show_list"));
    expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "notice", text: "All 7 things to fix are in the full version.", wayOut: { kind: "link", label: RESULT.unlock, route: { name: "settings" } } });
  });

  it("typed do it for me with no row to tick answers I fix things for you in the full version and ticks nothing", () => {
    const h = harness({}, false, chosen);
    act(() => h.hook.result.current.controller.send("do it for me"));
    expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "app", body: CHAT.lines.doItFree });
    expect(h.explainer.calls).toHaveLength(0);
    expect(h.bridge.run).not.toHaveBeenCalled();
  });

  it("typed do it for me on the free dev machine ticks the disk and names Show me where", () => {
    const h = harness({}, false);
    act(() => h.hook.result.current.controller.send("do it for me"));
    expect(h.hook.result.current.state.messages.at(-1)?.kind === "app" && (h.hook.result.current.state.messages.at(-1) as Extract<ChatMessage, { kind: "app" }>).body).toMatch(/Tap Show me where\.?/);
  });

  it("a fix card landed under a licence that is gone refuses and runs nothing", () => {
    const h = harness();
    act(() => h.hook.result.current.controller.chip("show_list"));
    // AirDrop is the dev machine's one in-app fix.
    const airdrop = h.hook.result.current.state.messages.find((m) => m.kind === "row" && m.headline === guidedFor("TL-MAC-032").headline)!;
    act(() => h.hook.result.current.controller.promote(airdrop.id));
    const card = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    expect(card.card).toMatchObject({ kind: "fix", ruleId: "TL-MAC-032" });
    h.holder.licensed = false;
    h.hook.rerender();
    act(() => h.hook.result.current.controller.primary(card.id));
    expect(h.bridge.run).not.toHaveBeenCalled();
    expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "app", body: CHAT.lines.doItFree });
  });
});

/* DESIGN-TIERS 2.7 and 1.10: a key pasted or removed relabels the provider in use; the transcript stays. */
describe("useChat: the provider relabel", () => {
  it("does not replay a queued local-history envelope after licence activation", async () => {
    const h = harness({}, false, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { provider: "apple" });
    h.holder.stored = "chatgpt";
    act(() => h.hook.result.current.controller.send("A local-only question"));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    expect(h.explainer.calls).toHaveLength(1);

    h.holder.scan = {
      ...(h.holder.scan as Extract<ScanState, { kind: "ready" }>),
      explain: { kind: "running", target: "TL-MAC-001", partial: null, from: { byRule: {}, order: null, priority: null } },
    };
    h.hook.rerender();
    act(() => h.hook.result.current.controller.send("A queued follow-up"));
    expect(h.hook.result.current.state.stream.kind).toBe("queued");

    h.holder.licensed = true;
    h.holder.provider = "chatgpt";
    h.hook.rerender();
    h.holder.scan = { ...(h.holder.scan as Extract<ScanState, { kind: "ready" }>), explain: { kind: "off" } };
    h.hook.rerender();
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));

    expect(h.explainer.calls).toHaveLength(1);
    expect(h.explainer.calls[0]?.input.history).toEqual([]);
    expect(h.hook.result.current.state.messages.some((message) => message.kind === "person" && message.text === "A local-only question")).toBe(true);
    expect(h.hook.result.current.state.messages.some((message) => message.kind === "person" && message.text === "A queued follow-up" && message.stopped)).toBe(true);
  });

  it("keeps local history private when activation shares its millisecond", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-25T15:00:00Z"));
    try {
      const h = harness({}, false, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { provider: "apple" });
      h.holder.stored = "chatgpt";
      h.hook.rerender();
      act(() => h.hook.result.current.controller.send("Why does my disk matter?"));
      await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
      expect(h.explainer.calls).toHaveLength(1);
      h.holder.licensed = true;
      h.holder.provider = "chatgpt";
      h.hook.rerender();
      act(() => h.hook.result.current.controller.send("And the firewall?"));
      await waitFor(() => expect(h.explainer.calls).toHaveLength(2));
      expect(h.explainer.calls[1]?.input.history).toEqual([]);
    } finally {
      clock.mockRestore();
    }
  });

  it("a key pasted with ChatGPT stored keeps the transcript, says answers now leave this Mac, and the first remote turn carries no earlier history", async () => {
    const h = harness({}, false, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { provider: "apple" });
    h.holder.stored = "chatgpt";
    h.hook.rerender();
    act(() => h.hook.result.current.controller.send("Why does my disk matter?"));
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    const before = h.hook.result.current.state.messages;
    const card = before.find((m) => m.kind === "card" && m.card.kind === "result");
    h.holder.licensed = true;
    h.holder.provider = "chatgpt";
    h.hook.rerender();
    const after = h.hook.result.current.state;
    expect(after.provider).toBe("chatgpt");
    expect(after.messages.slice(0, before.length)).toEqual(before);
    expect(after.messages.at(-1)).toMatchObject({ kind: "notice", text: "Answers now come from ChatGPT. What you ask leaves this Mac." });
    if (card !== undefined) expect(after.messages.some((m) => m.id === card.id)).toBe(true);
    act(() => h.hook.result.current.controller.send("And the firewall?"));
    await waitFor(() => expect(h.explainer.calls).toHaveLength(2));
    expect(h.explainer.calls[1]?.input.history).toEqual([]);
  });

  it("a key removed relabels to On this Mac with no line and keeps the history start", () => {
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { provider: "chatgpt" });
    const before = h.hook.result.current.state.messages.length;
    h.holder.licensed = false;
    h.holder.stored = "chatgpt";
    h.holder.provider = "apple";
    h.hook.rerender();
    expect(h.hook.result.current.state.provider).toBe("apple");
    expect(h.hook.result.current.state.messages).toHaveLength(before);
    expect(h.hook.result.current.state.historyFrom).toBe(0);
  });

  it("another provider chosen still starts the transcript over", () => {
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { provider: "chatgpt" });
    const before = h.hook.result.current.state.messages.map((m) => m.id);
    h.holder.provider = "claude_plan";
    h.hook.rerender();
    expect(h.hook.result.current.state.provider).toBe("claude_plan");
    // The old turns go; the opening lands again as a new message.
    for (const id of before) expect(h.hook.result.current.state.messages.some((m) => m.id === id)).toBe(false);
  });
});

/* DESIGN-TIERS 1.3: unlicensed, On this Mac is the only provider, so a Mac that cannot run it has no AI. */
describe("aiUsableFrom", () => {
  it("does not call any provider until it reports ready", () => {
    for (const state of ["device_not_eligible", "apple_intelligence_not_enabled"] as const) {
      expect(aiUsableFrom(true, state, false)).toBe(false);
      expect(aiUsableFrom(true, state, true)).toBe(false);
    }
    expect(aiUsableFrom(true, "available", false)).toBe(true);
    expect(aiUsableFrom(true, null, false)).toBe(false);
    expect(aiUsableFrom(false, "available", true)).toBe(false);
  });
});

/* DESIGN-TIERS 1.3: unlicensed with no usable AI, the refusal names the route that works. */
describe("noAiRefusal", () => {
  const BOTH = { chatgpt: true, claude_plan: true, apple: false };
  it("keeps readiness and outage reasons in the conversation and offers a recovery action", () => {
    expect(noAiRefusal(true, "available", BOTH, "chatgpt")).toBeNull();
    expect(noAiRefusal(true, "device_not_eligible", BOTH, "apple")?.text).toBe("This Mac cannot run Apple Intelligence.");
    expect(noAiRefusal(true, "provider_unavailable", BOTH, "chatgpt")?.text).toBe("Your AI provider could not be reached.");
    expect(noAiRefusal(true, "needs_sign_in", BOTH, "chatgpt")?.wayOut).toMatchObject({ kind: "link", label: "Sign in again" });
    expect(noAiRefusal(false, "model_not_ready", { ...BOTH, apple: true }, "apple")?.wayOut).toEqual({ kind: "chip", label: "Guide me", action: "do_it_for_me" });
  });

  it("Apple Intelligence off on a Mac that can run it: turn it on, with the pane", () => {
    expect(noAiRefusal(false, "apple_intelligence_not_enabled", { ...BOTH, apple: true }, "chatgpt")).toEqual({ text: "Turn on Apple Intelligence and I can answer that.", wayOut: { kind: "pane", label: AI_OPEN_APPLE_SETTINGS, pane: "apple_intelligence" } });
  });

  it("a Mac that cannot run it: the stored provider, then the offered ones, then none", () => {
    const unlock = { kind: "link", label: RESULT.unlock, route: { name: "settings" } };
    expect(noAiRefusal(false, "device_not_eligible", BOTH, "chatgpt")).toEqual({ text: "I answer with ChatGPT again once you have a licence.", wayOut: unlock });
    expect(noAiRefusal(false, "device_not_eligible", BOTH, "claude_plan")?.text).toBe("I answer with Claude again once you have a licence.");
    expect(noAiRefusal(false, "device_not_eligible", BOTH, "apple")).toEqual({ text: "I can answer that with ChatGPT or Claude in the full version.", wayOut: unlock });
    expect(noAiRefusal(false, "device_not_eligible", { ...BOTH, claude_plan: false }, "apple")?.text).toBe("I can answer that with ChatGPT in the full version.");
    expect(noAiRefusal(false, "device_not_eligible", { chatgpt: false, claude_plan: false, apple: false }, "apple")).toEqual({ text: "I can't answer that on this Mac.", wayOut: null });
  });
});

describe("useChat: the fixes of the review", () => {
  it("an exact draft sends once and is consumed: a plan rebuild adds no call and the field stays empty", async () => {
    const h = harness();
    h.holder.consume = vi.fn((seq: number) => {
      if (h.holder.draft?.seq === seq) h.holder.draft = null;
    });
    h.holder.watch = fakeWatchState({ rating: "act_now", items: [ACT_ITEM] });
    h.hook.rerender();
    const exact = askWhyQuestion(FISHY.noticed.headline.persistence);
    h.holder.draft = { text: exact, seq: 7 };
    h.hook.rerender();
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    expect(h.holder.consume).toHaveBeenCalledWith(7);
    expect(h.hook.result.current.state.draft).toBeNull();
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    (h.bridge as { plan: GuidedPlan }).plan = { ...h.plan };
    h.hook.rerender();
    h.hook.rerender();
    expect(h.explainer.calls).toHaveLength(1);
  });

  it("Try again on the notice resends the typed question, not the chip pressed since", async () => {
    const h = harness({ fail: "timeout" });
    act(() => h.hook.result.current.controller.send("hello there"));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    act(() => h.hook.result.current.controller.chip("show_list"));
    act(() => h.hook.result.current.controller.chip("try_again"));
    await waitFor(() => expect(h.explainer.calls).toHaveLength(2));
    expect(h.explainer.calls[1]?.input.question).toBe("hello there");
  });

  it("an accept card whose rule left the allow-lists goes stale at the tap and writes nothing", () => {
    const h = harness();
    act(() => h.hook.result.current.controller.send("I know about the disk"));
    const accept = cards(h.hook.result.current.state.messages).find((c) => c.card.kind === "accept")!;
    h.control.done = ["show:TL-MAC-001"];
    act(() => h.hook.result.current.controller.primary(accept.id));
    expect(h.bridge.accept).not.toHaveBeenCalled();
    expect(cards(h.hook.result.current.state.messages).find((c) => c.id === accept.id)?.state).toBe("stale");
  });

  it("Do this later on a failed card snoozes once and resolves it; Next on an unreadable failure leaves it alone once", async () => {
    const h = harness();
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    act(() => h.hook.result.current.controller.primary(live.id));
    h.control.settled = { step: live.step!, outcome: "did_not_change", state: { kind: "failed", error: "command_failed", step: null, batch: false } };
    h.holder.scan = { ...h.holder.scan };
    h.hook.rerender();
    await waitFor(() => expect(cards(h.hook.result.current.state.messages).find((c) => c.id === live.id)?.state).toBe("failed"));
    act(() => h.hook.result.current.controller.link(live.id));
    act(() => h.hook.result.current.controller.link(live.id));
    expect(h.bridge.later).toHaveBeenCalledTimes(1);
    const after = cards(h.hook.result.current.state.messages).find((c) => c.id === live.id);
    expect(after?.state).toBe("resolved");
    expect(after?.result).toBe(LATER_FLASH);
    const g = harness();
    const fix = cards(g.hook.result.current.state.messages).find((c) => c.live)!;
    act(() => g.hook.result.current.controller.primary(fix.id));
    g.control.settled = { step: fix.step!, outcome: "could_not_check", state: { kind: "failed", error: "unreadable", step: null, batch: false } };
    g.holder.scan = { ...g.holder.scan };
    g.hook.rerender();
    await waitFor(() => expect(cards(g.hook.result.current.state.messages).find((c) => c.id === fix.id)?.state).toBe("failed"));
    act(() => g.hook.result.current.controller.primary(fix.id));
    act(() => g.hook.result.current.controller.primary(fix.id));
    expect(g.bridge.leaveAlone).toHaveBeenCalledTimes(1);
    expect(cards(g.hook.result.current.state.messages).find((c) => c.id === fix.id)?.state).toBe("resolved");
  });

  it("events age by turns: noted since the last reply reads 0, one turn later 1", async () => {
    const h = harness();
    act(() => h.hook.result.current.controller.send("first"));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    act(() => h.hook.result.current.controller.chip("check_again"));
    act(() => h.hook.result.current.controller.send("second"));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    expect(h.explainer.calls[1]?.input.events[0]?.turnsAgo).toBe(0);
    act(() => h.hook.result.current.controller.send("third"));
    await waitFor(() => expect(h.explainer.calls).toHaveLength(3));
    expect(h.explainer.calls[2]?.input.events[0]?.turnsAgo).toBe(1);
  });

  it("What is urgent? reads as one sentence with the why under it; Why? on a batch card is not offered and asks nothing", () => {
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { batch: true });
    act(() => h.hook.result.current.controller.chip("what_is_urgent"));
    const app = [...h.hook.result.current.state.messages].reverse().find((m) => m.kind === "app");
    expect(app?.kind === "app" && app.headline).toBe(`${CHAT.urgentLead} ${guidedFor("TL-MAC-001").headline}.`);
    expect(app?.kind === "app" && app.body).toBe(guidedFor("TL-MAC-001").why);
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    expect(cards(h.hook.result.current.state.messages).find((c) => c.live)?.card.kind).toBe("batch");
    expect(h.hook.result.current.chips.map((c) => c.id)).not.toContain("why");
    act(() => h.hook.result.current.controller.chip("why"));
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("Show me the list draws one row per rule, no paywall or permission row, and the locked count once: the opening's notice says it, so the list adds no second line", () => {
    const h = harness({}, false);
    act(() => h.hook.result.current.controller.chip("show_list"));
    const { messages } = h.hook.result.current.state;
    const rows = messages.filter((m): m is Extract<ChatMessage, { kind: "row" }> => m.kind === "row");
    expect(rows.every((r) => r.seed.card.kind !== "lock" && r.seed.card.kind !== "permission")).toBe(true);
    expect(rows.some((r) => r.headline.startsWith("There are"))).toBe(false);
    // Unlicensed, the list names the disk alone; the firewall is counted, not named (DESIGN-TIERS 1.3).
    expect(rows.map((r) => r.headline)).toEqual([guidedFor("TL-MAC-001").headline]);
    const list = messages.find((m) => m.kind === "app" && m.label === "list");
    expect(list?.kind === "app" && list.headline).toBe(CHAT.list);
    // The opening carries no count line when a row is drawn, so the list's own body says it once (DESIGN-TIERS 1.3).
    const said = messages.filter((m) => (m.kind === "notice" && /in the full version\.$/.test(m.text)) || (m.kind === "app" && m.body !== null && /in the full version\.$/.test(m.body)));
    expect(said).toHaveLength(1);
    expect(said[0]?.kind).toBe("app");
    expect(said[0]?.kind === "app" && said[0].body).toBe("7 more things to fix in the full version.");
    // The list is open, so its chip is not offered again; What's next? is; Check again is the full version's.
    expect(h.hook.result.current.chips.map((c) => c.id)).toEqual(["whats_next"]);
  });

  it("no lock card lands after the free steps settle: the panel's rows carry the lock, and What's next? closes the chat", async () => {
    const h = harness({}, false);
    act(() => h.hook.result.current.controller.chip("show_list"));
    const row = h.hook.result.current.state.messages.find((m) => m.kind === "row" && m.headline === guidedFor("TL-MAC-001").headline)!;
    act(() => h.hook.result.current.controller.promote(row.id));
    await waitFor(() => expect(h.hook.result.current.state.working).toBeNull());
    const disk = h.plan.steps.find((s) => s.kind === "show" && s.ruleId === "TL-MAC-001")!;
    const diskCard = cards(h.hook.result.current.state.messages).find((c) => c.step?.id === disk.id);
    h.control.done = h.plan.steps.filter((s) => s.kind !== "paywall").map((s) => s.id);
    act(() => h.hook.result.current.controller.link(diskCard?.id ?? ""));
    act(() => h.hook.result.current.controller.afterSettle());
    act(() => h.hook.result.current.controller.chip("whats_next"));
    expect(cards(h.hook.result.current.state.messages).some((c) => c.card.kind === "lock")).toBe(false);
    expect(h.hook.result.current.state.messages.some((m) => m.kind === "app" && m.label === "end")).toBe(true);
  });

  it("the end message after deferring the only step, nothing fixed, says no change today and lists it as still waiting", () => {
    const h = harness();
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    vi.mocked(h.bridge.endPlan).mockReturnValue({ ...h.plan, later: ["TL-MAC-001"] });
    // The by-hand 011 has no step, so it is left alone here: the deferred disk is then the only item.
    h.control.memory = { ...EMPTY_GUIDED_MEMORY, accepted: { "TL-MAC-011": NOW } };
    h.control.done = h.plan.steps.map((s) => s.id);
    act(() => h.hook.result.current.controller.link(live.id));
    const end = h.hook.result.current.state.messages.at(-1);
    // The closing line (DESIGN-HOME-V2 section 2): nothing open with one put off reads the later form; the rows are the panel's, so no groups.
    // The closing lands as one plain body line, like the other state lines; the panel's band draws the bold title.
    expect(end?.kind === "app" && end.headline).toBeNull();
    expect(end?.kind === "app" && end.body).toMatch(/^All done for now\. 1 put off for later\. /);
    expect(end?.kind === "app" && end.body?.startsWith(RESULT.closingLaterOne)).toBe(true);
    expect(end?.kind === "app" && end.groups).toEqual([]);
  });

  it("a Check now stays running through a state that never read checking", async () => {
    vi.useFakeTimers();
    const h = harness({ result: { ok: true, value: { reply: "The watch is on.", relatedRuleIds: [], outsideScope: false, intents: [{ kind: "open_watch", ruleId: null }], locked: [] } } });
    act(() => h.hook.result.current.controller.send("Is the watch on?"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    const watchCard = cards(h.hook.result.current.state.messages).find((c) => c.card.kind === "watch")!;
    act(() => h.hook.result.current.controller.primary(watchCard.id));
    const row = () => h.hook.result.current.extras[watchCard.id]?.[0];
    h.holder.watch = fakeWatchState({ checking: false, nextCheckAt: "2026-10-16T11:00:00.000Z" });
    h.hook.rerender();
    expect(row()?.status).toBe("running");
    h.holder.watch = fakeWatchState({ checking: true });
    h.hook.rerender();
    h.holder.watch = fakeWatchState({ checking: false });
    h.hook.rerender();
    expect(row()?.status).toBe("done");
  });

  it("under reduced motion partials land at most every 400 ms", async () => {
    vi.useFakeTimers();
    window.__talosDemoPace = 0;
    const h = harness({ hold: true });
    act(() => h.hook.result.current.controller.send("Why?"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(h.explainer.calls).toHaveLength(1);
    const text = () => h.hook.result.current.state.messages.find((m) => m.kind === "model")?.kind === "model" && (h.hook.result.current.state.messages.find((m) => m.kind === "model") as Extract<ChatMessage, { kind: "model" }>).text;
    const onPartial = h.explainer.onPartial;
    act(() => onPartial?.({ reply: "a" }));
    expect(text()).toBe("a");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
      onPartial?.({ reply: "ab" });
      await vi.advanceTimersByTimeAsync(100);
      onPartial?.({ reply: "abc" });
    });
    expect(text()).toBe("a");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CHAT_REDUCED_PARTIAL_MS);
    });
    expect(text()).toBe("abc");
    h.explainer.settle();
  });

  it("ten partials 100 ms apart render ten distinct lengths; the block and caret are there from the send, never a badge", async () => {
    vi.useFakeTimers();
    const h = harness({ hold: true });
    act(() => h.hook.result.current.controller.send("Why?"));
    const model = () => h.hook.result.current.state.messages.find((m) => m.kind === "model") as Extract<ChatMessage, { kind: "model" }> | undefined;
    const badges = () => render(createElement(ChatModel, { message: model()! })).container.querySelectorAll(".chat-badge").length;
    // person_sent: the block exists with the caret and no text, no badge ever, and the spiral's writing flag is up.
    expect(model()).toMatchObject({ text: "", streaming: true });
    expect(badges()).toBe(0);
    expect(h.hook.result.current.busy).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(h.explainer.onPartial).not.toBeNull();
    const lengths: number[] = [];
    let reply = "";
    for (let i = 0; i < 10; i += 1) {
      reply += `word${i} `;
      const partial = reply;
      await act(async () => {
        h.explainer.onPartial?.({ reply: partial });
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(model()?.text).toBe(partial);
      lengths.push(model()?.text.length ?? 0);
    }
    expect(new Set(lengths).size).toBe(10);
    expect(badges()).toBe(0);
    expect(model()?.streaming).toBe(true);
    expect(h.hook.result.current.busy).toBe(true);
    h.explainer.settle();
  });
});

describe("useChat: the seamless chat pass", () => {
  it("partials inside one 80 ms window coalesce: the first at once, the rest together at the floor, a trailing one after it", async () => {
    vi.useFakeTimers();
    const h = harness({ hold: true });
    act(() => h.hook.result.current.controller.send("Why?"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const text = () => (h.hook.result.current.state.messages.find((m) => m.kind === "model") as Extract<ChatMessage, { kind: "model" }> | undefined)?.text ?? "";
    const seen = new Set<number>();
    act(() => h.explainer.onPartial?.({ reply: "a" }));
    expect(text()).toBe("a");
    seen.add(text().length);
    await act(async () => {
      for (const reply of ["ab", "abc", "abcd"]) {
        await vi.advanceTimersByTimeAsync(20);
        h.explainer.onPartial?.({ reply });
        seen.add(text().length);
      }
    });
    expect(text()).toBe("a");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CHAT_PARTIAL_MS - 60);
    });
    expect(text()).toBe("abcd");
    seen.add(text().length);
    expect([...seen]).toEqual([1, 4]);
    act(() => h.explainer.onPartial?.({ reply: "abcde" }));
    expect(text()).toBe("abcd");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CHAT_PARTIAL_MS);
    });
    expect(text()).toBe("abcde");
    h.explainer.settle();
  });

  it("a blank validated reply with a pending write-up intent shows the dropped-reply line and lands no card", async () => {
    const h = harness({ result: { ok: true, value: { reply: "  ", intents: [{ kind: "write_up", ruleId: null, signalId: null, when: null }], relatedRuleIds: [], locked: [], outsideScope: false } } });
    act(() => h.hook.result.current.controller.send("hi"));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    const messages = h.hook.result.current.state.messages;
    expect(messages.filter((m) => m.kind === "card" && m.card.kind === "write_up")).toHaveLength(0);
    expect(messages.filter((m) => m.kind === "model")).toHaveLength(0);
    expect(messages.at(-1)).toMatchObject({ kind: "notice", text: CHAT.couldNotUse });
    expect(messages.find((m) => m.kind === "person")).toMatchObject({ resend: true, stopped: false });
    expect(messages.filter((m) => m.kind === "model" && m.text.length === 0)).toHaveLength(0);
    expect(h.hook.result.current.state.stream.kind).toBe("idle");
    expect(h.hook.result.current.state.composer.kind).toBe("ready");
  });
});

/* First-paint pass (docs/archive/QA-HISTORY.md "First paint"): the five invariants and the defects D1 to D4 pinned on the hook. */
describe("useChat: the first-paint pass", () => {
  type Model = Extract<ChatMessage, { kind: "model" }>;
  const QUESTION = "Why does the disk matter?";
  const modelOf = (messages: readonly ChatMessage[]) => messages.find((m) => m.kind === "model") as Model | undefined;
  const personOf = (messages: readonly ChatMessage[]) => messages.find((m) => m.kind === "person") as Extract<ChatMessage, { kind: "person" }> | undefined;

  it("invariant 1: the bubble and the empty streaming block land in the send's own commit, before any call", () => {
    vi.useFakeTimers();
    const h = harness({ hold: true });
    act(() => h.hook.result.current.controller.send(QUESTION));
    const { state, busy } = h.hook.result.current;
    expect(kinds(state.messages).slice(-2)).toEqual(["person", "model"]);
    expect(personOf(state.messages)).toMatchObject({ text: QUESTION, stopped: false, resend: false });
    expect(modelOf(state.messages)).toMatchObject({ text: "", streaming: true, stillWaiting: false });
    expect(busy).toBe(true);
    expect(state.composer.kind).toBe("busy");
    expect(state.messages[0]).toMatchObject({ kind: "app", label: "opening" });
    expect(h.explainer.calls).toHaveLength(0);
    h.explainer.settle();
  });

  it("D1: a bridge rebuilt after mount is read at call time, so the call carries the fixed ids set since", async () => {
    const h = harness();
    h.control.fixed = ["TL-MAC-022"];
    h.hook.rerender(h.control.rebuild());
    act(() => h.hook.result.current.controller.send(QUESTION));
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    expect(h.explainer.calls[0]?.input.plan.fixed).toEqual(["TL-MAC-022"]);
  });

  it("D2: a turn in flight at unmount becomes the stopped person turn in the store, and the same bridge restores it with no second opening", async () => {
    const h = harness({ hold: true });
    const before = h.hook.result.current.state.messages;
    act(() => h.hook.result.current.controller.send(QUESTION));
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    await h.unmount();
    const stored = h.bridge.transcript.read(h.plan.reportId);
    expect(stored).not.toBeNull();
    expect(stored?.messages.some((m) => m.kind === "model")).toBe(false);
    expect(personOf(stored?.messages ?? [])).toMatchObject({ text: QUESTION, stopped: true, resend: true, detour: true });
    expect(stored?.stream.kind).toBe("idle");
    expect(stored?.composer.kind).toBe("ready");
    expect(stored?.messages[0]).toMatchObject({ kind: "app", label: "opening" });
    const again = h.remount();
    expect(again.result.current.state.messages).toEqual(stored?.messages);
    expect(again.result.current.state.messages.filter((m) => m.kind === "app" && m.label === "opening")).toHaveLength(1);
    expect(cards(again.result.current.state.messages)).toHaveLength(cards(before).length);
    expect(h.explainer.calls).toHaveLength(1);
    expect(again.result.current.busy).toBe(false);
    expect(again.result.current.chips.length).toBeGreaterThan(0);
  });

  it("D2: a fresh check-up drops the transcript, so the next mount opens again with no person turn", async () => {
    const h = harness();
    act(() => h.hook.result.current.controller.send(QUESTION));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    await h.unmount();
    expect(personOf(h.bridge.transcript.read(h.plan.reportId)?.messages ?? [])).toBeDefined();
    h.bridge.rescan();
    expect(h.bridge.transcript.read(h.plan.reportId)).toBeNull();
    const again = h.remount();
    expect(again.result.current.state.messages[0]).toMatchObject({ kind: "app", label: "opening" });
    expect(again.result.current.state.messages.some((m) => m.kind === "person")).toBe(false);
  });

  it("D2: a walk in flight at unmount ends, so the restored transcript is not mid-walk", async () => {
    const h = harness();
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    expect(h.hook.result.current.state.walking).toBe(true);
    await h.unmount();
    expect(h.bridge.transcript.read(h.plan.reportId)?.walking).toBe(false);
    expect(h.bridge.setWalking).toHaveBeenLastCalledWith(false);
  });

  it("invariant 3: a new bridge object with the same reportId mid-turn keeps the opening first, the person turn and the waiting stream", async () => {
    const h = harness({ hold: true });
    act(() => h.hook.result.current.controller.send(QUESTION));
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    h.hook.rerender(h.control.rebuild());
    const { state } = h.hook.result.current;
    expect(state.messages[0]).toMatchObject({ kind: "app", label: "opening" });
    expect(state.messages.filter((m) => m.kind === "app" && m.label === "opening")).toHaveLength(1);
    expect(personOf(state.messages)).toMatchObject({ text: QUESTION, stopped: false });
    expect(modelOf(state.messages)).toMatchObject({ text: "", streaming: true });
    expect(state.stream.kind).toBe("waiting");
    expect(h.explainer.calls).toHaveLength(1);
    h.explainer.settle();
  });

  it("D4: with no report the send and the Why? chip are refused: no echo, no block, no call, the draft kept", () => {
    const h = harness();
    h.holder.scan = { kind: "idle", last: null };
    h.hook.rerender();
    let accepted = true;
    act(() => {
      accepted = h.hook.result.current.controller.send(QUESTION);
    });
    expect(accepted).toBe(false);
    act(() => h.hook.result.current.controller.chip("why"));
    const { state } = h.hook.result.current;
    expect(state.messages.some((m) => m.kind === "person" || m.kind === "model")).toBe(false);
    expect(state.stream.kind).toBe("idle");
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("invariant 5: the still-waiting timer re-arms after a partial", async () => {
    vi.useFakeTimers();
    const h = harness({ hold: true });
    act(() => h.hook.result.current.controller.send(QUESTION));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    act(() => h.explainer.onPartial?.({ reply: "The" }));
    const model = () => modelOf(h.hook.result.current.state.messages);
    expect(model()?.text).toBe("The");
    expect(model()?.stillWaiting).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CHAT_STILL_WAITING_MS - 1000);
    });
    // Eight seconds since the send, seven since the partial: not yet.
    expect(model()?.stillWaiting).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1001);
    });
    expect(model()?.stillWaiting).toBe(true);
    expect(h.hook.result.current.state.announce.text).toBe(CHAT.stillWaiting.chatgpt);
    act(() => h.explainer.onPartial?.({ reply: "The disk" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CHAT_PARTIAL_MS);
    });
    expect(model()?.stillWaiting).toBe(false);
    h.explainer.settle();
  });

  it("invariant 5: a provider that cannot be built lands the dropped-reply line, no block, and Send again on the turn", async () => {
    const h = harness();
    vi.mocked(h.adapters.createExplainer).mockRejectedValueOnce(new Error("no provider"));
    act(() => h.hook.result.current.controller.send(QUESTION));
    expect(modelOf(h.hook.result.current.state.messages)).toMatchObject({ text: "", streaming: true });
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    const { state } = h.hook.result.current;
    expect(state.messages.some((m) => m.kind === "model")).toBe(false);
    expect(state.messages.at(-1)).toMatchObject({ kind: "notice", text: CHAT.couldNotUse });
    expect(personOf(state.messages)).toMatchObject({ text: QUESTION, resend: true, stopped: false });
    expect(state.composer.kind).toBe("ready");
    expect(state.announce.text).toBe(CHAT.couldNotUse);
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("invariant 2: the block renders the Writing line until the first word or the still-waiting line, never a badge", async () => {
    vi.useFakeTimers();
    const h = harness({ hold: true });
    act(() => h.hook.result.current.controller.send(QUESTION));
    const view = () => {
      const { container } = render(createElement(ChatModel, { message: modelOf(h.hook.result.current.state.messages)! }));
      return { caret: container.querySelectorAll(".caret").length, dots: container.querySelectorAll(".dots").length, waiting: container.querySelector("p.msg-meta")?.textContent ?? null, badges: container.querySelectorAll(".chat-badge").length };
    };
    // DESIGN-HOME-V2 section 3: the dots until the first word, the caret after it, never a Writing line or a badge.
    expect(view()).toEqual({ caret: 0, dots: 1, waiting: null, badges: 0 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CHAT_STILL_WAITING_MS + 1);
    });
    expect(view()).toEqual({ caret: 0, dots: 1, waiting: CHAT.stillWaiting.chatgpt, badges: 0 });
    act(() => h.explainer.onPartial?.({ reply: "The" }));
    expect(view()).toEqual({ caret: 1, dots: 0, waiting: null, badges: 0 });
    h.explainer.settle();
  });
});

/* AGENT part B region (docs/design/DESIGN-AGENT.md section 6, desktop): reminders, the write-up, the what-if, the walk's checklist, the gated lines. */
describe("useChat: agent", () => {
  const app = (messages: readonly ChatMessage[], label: string) => messages.filter((m): m is Extract<ChatMessage, { kind: "app" }> => m.kind === "app" && m.label === label);
  const clipboard = (ok: boolean) => {
    const writeText = vi.fn(async () => {
      if (!ok) throw new Error("denied");
    });
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    return writeText;
  };

  it("Ask me again tomorrow after Do this later reminds through the bridge, answers the line, and makes no call", () => {
    const h = harness();
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    act(() => h.hook.result.current.controller.link(live.id));
    expect(h.hook.result.current.chips.map((c) => c.label)).toEqual([ACTIVITY.chips.remindTomorrow, ACTIVITY.chips.whatIf, CHAT.chips.whatsNext]);
    // The snooze settled the step, so allowed.remind no longer lists it; the declined card is still the chip's target.
    h.control.done = [live.step!.id];
    act(() => h.hook.result.current.controller.chip("remind_tomorrow"));
    expect(h.bridge.remind).toHaveBeenCalledWith(live.step, "tomorrow");
    const remind = app(h.hook.result.current.state.messages, "remind").at(-1);
    expect(remind?.headline).toBe(ACTIVITY.chips.remindTomorrow);
    expect(remind?.body).toBe(ACTIVITY.remind.tomorrow.replace("{headline}", guidedFor("TL-MAC-001").headline));
    expect(h.explainer.calls).toHaveLength(0);
    const sunday = new Date(reminderDate(new Date(2026, 9, 18, 12).toISOString(), "sunday"));
    expect([sunday.getDate(), sunday.getDay(), sunday.getHours()]).toEqual([25, 0, REMINDER_HOUR]);
  });

  it("the typed Sunday form collapses the live card to the line and names the rule it resolved; a due reminder renders the lead once", () => {
    const h = harness();
    act(() => h.hook.result.current.controller.send("remind me on Sunday about the firewall"));
    const step = h.plan.steps.find((s) => s.id === "show:TL-MAC-002")!;
    expect(h.bridge.remind).toHaveBeenCalledWith(step, "sunday");
    expect(app(h.hook.result.current.state.messages, "remind").at(-1)?.body).toBe(ACTIVITY.remind.sunday.replace("{headline}", guidedFor("TL-MAC-002").headline));
    expect(h.explainer.calls).toHaveLength(0);
    cleanup();
    const plan = planFor(true);
    const { bridge } = fakeBridge(plan, { reminders: ["TL-MAC-002"] });
    const explainer = scriptedExplainer();
    const adapters = fakeAdapters({ createExplainer: vi.fn(async () => explainer.port) });
    const wrapper = ({ children }: { children: ReactNode }) => {
      const base = fakeContextValue({ adapters, license: { status: "none" }, gate: stubGate(true), scanState: { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF }, settings: { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" } } });
      return createElement(AppContext.Provider, { value: base }, createElement(WatchControllerContext.Provider, { value: { ...fakeWatchController(), state: fakeWatchState() } }, children));
    };
    const hook = renderHook(() => useChat(bridge), { wrapper });
    const opening = hook.result.current.state.messages[0];
    expect(opening?.kind === "app" && opening.lead).toBe(ACTIVITY.remind.due.replace("{headline}", guidedFor("TL-MAC-002").headline));
    expect(hook.result.current.state.messages.filter((m) => m.kind === "app" && m.lead !== null)).toHaveLength(1);
  });

  it("Write this up renders authored text with no Where: and no slash; Copy it writes it to the clipboard, and the fallback line appears when it refuses", async () => {
    const writeText = clipboard(true);
    const h = harness();
    act(() => h.hook.result.current.controller.chip("write_up"));
    const card = cards(h.hook.result.current.state.messages).find((c) => c.card.kind === "write_up")!;
    expect(card.live).toBe(true);
    expect(card.writeUpText).toContain("Talos Labs check-up");
    expect(card.writeUpText).toContain(guidedFor("TL-MAC-001").headline);
    expect(card.writeUpText).not.toContain("Where:");
    expect(card.writeUpText).not.toContain("/");
    expect(card.writeUpText).not.toContain("TL-MAC");
    expect(h.explainer.calls).toHaveLength(0);
    act(() => h.hook.result.current.controller.primary(card.id));
    await waitFor(() => expect(cards(h.hook.result.current.state.messages).find((c) => c.id === card.id)?.copiedAt).not.toBeNull());
    expect(writeText).toHaveBeenCalledWith(card.writeUpText);
    expect(h.hook.result.current.state.announce.text).toBe(ACTIVITY.writeUp.copied);
    cleanup();
    clipboard(false);
    const g = harness();
    act(() => g.hook.result.current.controller.send("write this up for my son"));
    const again = cards(g.hook.result.current.state.messages).find((c) => c.card.kind === "write_up")!;
    act(() => g.hook.result.current.controller.primary(again.id));
    await waitFor(() => expect(g.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "notice", text: ACTIVITY.writeUp.copyFailed }));
    expect(g.explainer.calls).toHaveLength(0);
  });

  it("the what-if answer reads what leaving it costs, then the critical line, with no why (the card carries it); lands the step's card and offers Leave it alone", () => {
    const h = harness();
    act(() => h.hook.result.current.controller.send("what if I leave the disk alone?"));
    const answer = app(h.hook.result.current.state.messages, "what_if").at(-1)!;
    const points = REPORT.results.find((r) => r.ruleId === "TL-MAC-001")?.points ?? 0;
    expect(answer.body?.split("\n")).toEqual([ACTIVITY.whatIf.cost.replace("{p}", String(points)), ACTIVITY.whatIf.critical]);
    expect(answer.body).not.toContain(guidedFor("TL-MAC-001").why);
    // The panel lists the disk row, so the what-if's card is the link form, not a second primary.
    expect(cards(h.hook.result.current.state.messages).at(-1)).toMatchObject({ live: false, step: { id: "show:TL-MAC-001" } });
    expect(h.hook.result.current.chips.map((c) => c.label)).toEqual([CHAT.chips.leaveAlone, CHAT.chips.whatsNext]);
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("Do them all draws the progress line, three visible rows and the rest as a count; a result ticks its row; a tapped row steps up; a show card waits", async () => {
    vi.useFakeTimers();
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { batch: true });
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const walk = () => app(h.hook.result.current.state.messages, "walk").at(-1)?.checklist ?? null;
    expect(walk()?.done).toBe(0);
    expect(walk()!.of).toBeGreaterThan(3);
    const visible = visibleWalkRows(walk()!);
    const running = visible.rows.filter((r) => r.icon === "running").length;
    expect(running).toBeGreaterThan(0);
    expect(visible.rows).toHaveLength(running + 2);
    expect(visible.more).toBe(walk()!.of - running - 2);
    expect(visible.rows[0]?.icon).toBe("running");
    const batch = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    expect(batch.card.kind).toBe("batch");
    act(() => h.hook.result.current.controller.promoteStep("show:TL-MAC-001"));
    expect(cards(h.hook.result.current.state.messages).find((c) => c.live)?.step?.id).toBe("show:TL-MAC-001");
    expect(walk()?.rows.find((r) => r.stepId === "show:TL-MAC-001")?.icon).toBe("running");
    expect(walk()?.rows.find((r) => r.stepId === "batch")?.icon).toBe("pending");
    act(() => h.hook.result.current.controller.promoteStep("batch"));
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    expect(live.step?.id).toBe("batch");
    act(() => h.hook.result.current.controller.primary(live.id));
    const ids = live.card.ruleIds;
    h.control.settled = { step: live.step!, outcome: "fixed", state: { kind: "done", line: "Done.", rows: ids.map((ruleId) => ({ ruleId, ok: true, text: "x" })) } };
    h.control.done = ["batch"];
    h.holder.scan = { ...h.holder.scan };
    h.hook.rerender();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(walk()?.done).toBe(ids.length);
    expect(h.hook.result.current.state.announce.text).toBe(`${ids.length} of ${walk()!.of} done`);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    // The walk moved on from the row after the batch; a tapped show row steps up and then waits on the person.
    const after = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    expect(after.step?.id).toBe(h.plan.steps.filter((s) => s.kind !== "paywall" && s.id !== "batch")[0]?.id);
    act(() => h.hook.result.current.controller.promoteStep("show:TL-MAC-001"));
    const show = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    expect(show.card.kind).toBe("show");
    act(() => h.hook.result.current.controller.primary(show.id));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(h.hook.result.current.state.working).toBe(show.id);
    expect(walk()?.rows.find((r) => r.stepId === show.step?.id)?.icon).toBe("running");
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("typed look-into on a check-up item runs the recheck; with no watch item it answers no_item; closer with no watch state offers Settings; no call", () => {
    const h = harness();
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    act(() => h.hook.result.current.controller.send("look into this"));
    expect(h.bridge.checkAgain).toHaveBeenCalledWith(live.step);
    expect(h.hook.result.current.state.messages.some((m) => m.kind === "notice")).toBe(false);
    // The write-up card names no rule, so the bare form targets the watch; calm, it has no item to look into.
    act(() => h.hook.result.current.controller.chip("write_up"));
    act(() => h.hook.result.current.controller.send("look into this"));
    expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "notice", text: ACTIVITY.refuse.no_item, wayOut: null });
    expect(h.adapters.watch.investigate).not.toHaveBeenCalled();
    h.holder.watch = null;
    h.hook.rerender();
    act(() => h.hook.result.current.controller.send("watch closer for an hour"));
    expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "notice", text: ACTIVITY.refuse.watch_off_closer, wayOut: { kind: "link", label: ACTIVITY.links.settings } });
    expect(h.adapters.watch.closeWatch).not.toHaveBeenCalled();
    expect(h.explainer.calls).toHaveLength(0);
    expect(h.hook.result.current.chips.length).toBeLessThanOrEqual(4);
    const free = harness({}, false);
    act(() => free.hook.result.current.controller.send("look into this"));
    expect(free.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "notice", text: ACTIVITY.refuse.full_version_recheck });
    expect(free.bridge.checkAgain).not.toHaveBeenCalled();
    for (const chip of ["show_list", "whats_next", "write_up"] as const) {
      act(() => free.hook.result.current.controller.chip(chip));
      expect(free.hook.result.current.chips.length).toBeLessThanOrEqual(4);
    }
  });

  it("a typed reminder with the live card idle collapses the card to the reminder line with no second message, and a batch card is a target", () => {
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { batch: true });
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const batch = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    expect(batch.card.kind).toBe("batch");
    act(() => h.hook.result.current.controller.send("ask me tomorrow"));
    expect(h.bridge.remind).toHaveBeenCalledWith(batch.step, "tomorrow");
    const first = batch.card.ruleIds[0]!;
    const body = ACTIVITY.remind.tomorrow.replace("{headline}", guidedFor(first).headline);
    expect(cards(h.hook.result.current.state.messages).find((c) => c.id === batch.id)).toMatchObject({ state: "resolved", outcome: "snoozed", result: body });
    expect(app(h.hook.result.current.state.messages, "remind")).toHaveLength(0);
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("a reminder never names a rule outside allowed.remind: an accepted rule or one just fixed", async () => {
    const h = harness({}, true, { ...EMPTY_GUIDED_MEMORY, accepted: { "TL-MAC-001": "2026-10-10T09:00:00.000Z" } }, EMPTY_GUIDED_MEMORY);
    expect(cards(h.hook.result.current.state.messages).find((c) => c.live)?.card.ruleId).toBe("TL-MAC-001");
    act(() => h.hook.result.current.controller.send("Ask me again tomorrow"));
    expect(h.bridge.remind).not.toHaveBeenCalled();
    expect(h.bridge.remindRules).not.toHaveBeenCalled();
    act(() => h.hook.result.current.controller.send("remind me tomorrow"));
    expect(h.bridge.remind).not.toHaveBeenCalled();
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    const g = harness();
    const live = cards(g.hook.result.current.state.messages).find((c) => c.live)!;
    act(() => g.hook.result.current.controller.primary(live.id));
    g.control.settled = { step: live.step!, outcome: "fixed", state: { kind: "done", line: "Done.", rows: [] } };
    g.control.done = [live.step!.id];
    g.holder.scan = { ...g.holder.scan };
    g.hook.rerender();
    await waitFor(() => expect(g.hook.result.current.state.working).toBeNull());
    act(() => g.hook.result.current.controller.send("ask me again tomorrow"));
    expect(g.bridge.remind).not.toHaveBeenCalled();
    expect(app(g.hook.result.current.state.messages, "remind")).toHaveLength(0);
  });

  it("a model reminder for a later id with no step writes the dates through remindRules and renders the line", async () => {
    const memory: GuidedMemory = { ...EMPTY_GUIDED_MEMORY, snoozed: { "TL-MAC-010": "2026-12-01T00:00:00.000Z" } };
    const h = harness({ result: { ok: true, value: { reply: "Sunday it is.", relatedRuleIds: [], outsideScope: false, intents: [{ kind: "remind_rule", ruleId: "TL-MAC-010", signalId: null, when: "sunday" }], locked: [] } } }, true, memory);
    expect(h.plan.later).toEqual(["TL-MAC-010"]);
    act(() => h.hook.result.current.controller.send("Could you bring the update up on Sunday?"));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    expect(h.bridge.remindRules).toHaveBeenCalledWith(["TL-MAC-010"], "sunday");
    expect(h.bridge.remind).not.toHaveBeenCalled();
    expect(app(h.hook.result.current.state.messages, "remind").at(-1)?.body).toBe(ACTIVITY.remind.sunday.replace("{headline}", guidedFor("TL-MAC-010").headline));
  });

  it("the what-if headline names the item; the write-up title carries the year", () => {
    const h = harness();
    act(() => h.hook.result.current.controller.send("what if I leave the disk alone?"));
    expect(app(h.hook.result.current.state.messages, "what_if").at(-1)?.headline).toBe(ACTIVITY.whatIf.headline.replace("{headline}", guidedFor("TL-MAC-001").headline));
    act(() => h.hook.result.current.controller.chip("write_up"));
    const card = cards(h.hook.result.current.state.messages).find((c) => c.card.kind === "write_up")!;
    expect(card.writeUpText?.split("\n")[0]).toMatch(/^Talos Labs check-up, \d{1,2} [A-Z][a-z]+ \d{4}$/);
  });

  it("Do this later and a typed reminder during Do them all land the next card after the tick and tag the row Another day", async () => {
    vi.useFakeTimers();
    const h = harness();
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const walk = () => app(h.hook.result.current.state.messages, "walk").at(-1)?.checklist ?? null;
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    act(() => h.hook.result.current.controller.link(live.id));
    h.control.done = [live.step!.id];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(autoAdvanceMs(false) + 1);
    });
    const second = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    expect(second.id).not.toBe(live.id);
    expect(second.step?.id).toBe(h.plan.steps.filter((s) => s.kind !== "paywall" && s.id !== live.step!.id)[0]?.id);
    expect(walk()?.rows.find((r) => r.stepId === live.step!.id)?.tag).toBe(ACTIVITY.rows.anotherDay);
    expect(h.hook.result.current.state.walking).toBe(true);
    act(() => h.hook.result.current.controller.send("ask me tomorrow"));
    expect(h.bridge.remind).toHaveBeenCalledWith(second.step, "tomorrow");
    h.control.done = [live.step!.id, second.step!.id];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(autoAdvanceMs(false) + 1);
    });
    const third = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    expect(third.id).not.toBe(second.id);
    expect(third.state).toBe("idle");
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("a row tapped between a result and the walk's tick stays the one live card; the tick lands no second card for it", async () => {
    vi.useFakeTimers();
    const h = harness();
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    act(() => h.hook.result.current.controller.primary(live.id));
    h.control.settled = { step: live.step!, outcome: "fixed", state: { kind: "done", line: "Done.", rows: live.card.ruleIds.map((ruleId) => ({ ruleId, ok: true, text: "x" })) } };
    h.control.done = [live.step!.id];
    h.holder.scan = { ...h.holder.scan };
    h.hook.rerender();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    const chosen = h.plan.steps.filter((s) => s.kind !== "paywall" && s.id !== live.step!.id).at(-1)!;
    act(() => h.hook.result.current.controller.promoteStep(chosen.id));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(autoAdvanceMs(false) + 1);
    });
    const { messages } = h.hook.result.current.state;
    expect(messages.filter((m) => (m.kind === "card" && m.step?.id === chosen.id) || (m.kind === "row" && m.seed.step?.id === chosen.id))).toHaveLength(1);
    expect(cards(messages).find((c) => c.live)?.step?.id).toBe(chosen.id);
  });

  it("a model reply naming remind_rule collapses the item's idle card to the reminder line after the model block; one naming investigate is kept by the validator now the port exists", async () => {
    const h = harness({ result: { ok: true, value: { reply: "Tomorrow it is.", relatedRuleIds: [], outsideScope: false, intents: [{ kind: "remind_rule", ruleId: "TL-MAC-001", signalId: null, when: "tomorrow" }], locked: [] } } });
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    act(() => h.hook.result.current.controller.send("Can you ask me tomorrow instead?"));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    const messages = h.hook.result.current.state.messages;
    expect(messages.some((m) => m.kind === "model" && m.text === "Tomorrow it is.")).toBe(true);
    expect(cards(messages).find((c) => c.id === live.id)).toMatchObject({ state: "resolved", outcome: "snoozed", result: ACTIVITY.remind.tomorrow.replace("{headline}", guidedFor("TL-MAC-001").headline) });
    expect(app(messages, "remind")).toHaveLength(0);
    expect(h.bridge.remind).toHaveBeenCalledWith(h.plan.steps.find((s) => s.id === "show:TL-MAC-001"), "tomorrow");
    const allowed = allowedFor(h.plan, true);
    const raw = { reply: "That one is worth a closer look.", relatedRuleIds: [], outsideScope: false, intents: [{ kind: "investigate", ruleId: null, signalId: "sig.persistence_new", when: null }] };
    const validated = validateChat(raw, { results: allowed.details.map((ruleId) => ({ ruleId })) }, allowed, []);
    expect(validated.ok && validated.value.intents).toEqual([]);
    expect(WATCH_AGENT_PORTS_READY).toBe(true);
    expect(allowed.kinds).toContain("investigate");
    const withItem = allowedFor(h.plan, true, [], ["sig.persistence_new"]);
    const kept = validateChat(raw, { results: withItem.details.map((ruleId) => ({ ruleId })) }, withItem, []);
    expect(kept.ok && kept.value.intents).toEqual([{ kind: "investigate", ruleId: null, signalId: "sig.persistence_new", when: null }]);
  });
});

/* AGENT part B, chat side (2026-10-18; docs/design/DESIGN-AGENT.md 2b, 2e, 2g, section 6 "Desktop"): the round, the closer watch, the save link. */
describe("useChat: the investigation round, the closer watch and the save link", () => {
  const ROUND = { roundId: "demo-round-1", queued: true, reason: null } as const;
  const RUNNING: WatchActivityEvent = { roundId: "demo-round-1", probeId: "probe.persistence", status: "running", startedAt: "2026-10-16T13:40:00.000Z" };
  const DONE: WatchActivityEvent = { ...RUNNING, status: "done", endedAt: "2026-10-16T13:40:02.000Z", outcome: "changed", reason: "A new start-up item is the pair worth checking." };
  const roundOf = (messages: readonly ChatMessage[]) => messages.find((m): m is Extract<ChatMessage, { kind: "app" }> => m.kind === "app" && m.label === "round") ?? null;
  const notices = (messages: readonly ChatMessage[]) => messages.filter((m): m is Extract<ChatMessage, { kind: "notice" }> => m.kind === "notice");

  /** A licensed chat with the act item on screen, the watch port's listener captured so a test can play the rows. */
  function watching(ack: Awaited<ReturnType<WatchPort["investigate"]>> = ROUND, licensed = true, state: Partial<WatchState> = {}) {
    const port = { listener: null as ((e: WatchActivityEvent) => void) | null };
    const h = harness({}, licensed, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, {
      watch: fakeWatchState({ rating: "act_now", items: [ACT_ITEM], ...state }),
      watchPort: {
        investigate: vi.fn(async () => ack),
        onActivity: vi.fn((listener: (e: WatchActivityEvent) => void) => {
          port.listener = listener;
          return () => undefined;
        }),
      },
    });
    const emit = (e: WatchActivityEvent) => act(() => port.listener?.(e));
    const chips = () => h.hook.result.current.chips.map((c) => c.id);
    return { ...h, emit, chips };
  }

  it("Look into this on the act card calls investigate once with the signal, no explainer call, and the round message carries the lead", async () => {
    const h = watching();
    expect(h.chips()).toEqual(["look_into", "watch_closer", "whats_next"]);
    act(() => h.hook.result.current.controller.chip("look_into"));
    await waitFor(() => expect(roundOf(h.hook.result.current.state.messages)).not.toBeNull());
    expect(h.adapters.watch.investigate).toHaveBeenCalledTimes(1);
    expect(h.adapters.watch.investigate).toHaveBeenCalledWith("sig.persistence_new");
    expect(h.explainer.calls).toHaveLength(0);
    const round = roundOf(h.hook.result.current.state.messages)!;
    expect(round.headline).toBe(ACTIVITY.chips.lookInto);
    expect(round.round).toEqual({ roundId: "demo-round-1", signalId: "sig.persistence_new", ruleId: null, waiting: false, state: null, refusal: null });
    expect(h.hook.result.current.state.announce.text).toBe(ACTIVITY.investigate.lead);
    expect(h.chips()).toEqual(["watch_closer", "whats_next", "check_again"]);
    expect(h.hook.result.current.state.live).not.toBeNull();
  });

  it("a watch:activity payload makes one probe row under the round with reason as modelLine; the same id upserts; an unknown round is dropped", async () => {
    const h = watching();
    act(() => h.hook.result.current.controller.chip("look_into"));
    await waitFor(() => expect(roundOf(h.hook.result.current.state.messages)).not.toBeNull());
    h.emit(RUNNING);
    const rows = () => h.hook.result.current.extras["demo-round-1"] ?? [];
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({ id: "demo-round-1:probe.persistence", cardId: "demo-round-1", kind: "probe", status: "running", probeId: "probe.persistence", outcome: null, modelLine: null, endedAt: null });
    h.emit(DONE);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({ status: "done", outcome: "changed", modelLine: DONE.reason });
    h.emit({ ...RUNNING, roundId: "demo-round-9", probeId: "probe.listeners" });
    expect(h.hook.result.current.extras["demo-round-9"]).toBeUndefined();
    expect(rows()).toHaveLength(1);
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("a second tap while the round is on screen calls nothing and points the screen at the round; the next cycle rates the round act and lands one watch card live", async () => {
    const h = watching();
    act(() => h.hook.result.current.controller.chip("look_into"));
    await waitFor(() => expect(roundOf(h.hook.result.current.state.messages)).not.toBeNull());
    const forced = h.hook.result.current.forced;
    expect(h.hook.result.current.scrolledTo).toBeNull();
    // The typed form returns false, so the composer keeps the draft rather than clearing it for nothing.
    let sent: boolean | null = null;
    act(() => {
      sent = h.hook.result.current.controller.send("look into this");
    });
    expect(sent).toBe(false);
    expect(h.adapters.watch.investigate).toHaveBeenCalledTimes(1);
    expect(h.hook.result.current.forced).toBe(forced);
    expect(h.hook.result.current.scrolledTo).toEqual({ id: roundOf(h.hook.result.current.state.messages)?.id, seq: 1 });
    h.emit(RUNNING);
    h.emit(DONE);
    // The cycle at the tap was 4; the rows settled, so the next published cycle rates the round.
    h.holder.watch = fakeWatchState({ rating: "act_now", items: [ACT_ITEM], cycleIndex: 5 });
    h.hook.rerender();
    const messages = h.hook.result.current.state.messages;
    expect(roundOf(messages)?.round?.state).toBe(ACTIVITY.investigate.act);
    // The second ask was not echoed: the chip tap is the one person turn.
    expect(messages.filter((m) => m.kind === "person")).toHaveLength(1);
    expect(h.hook.result.current.state.announce.text).toBe(ACTIVITY.investigate.act);
    const watchCards = cards(messages).filter((c) => c.card.kind === "watch");
    expect(watchCards).toHaveLength(1);
    expect(watchCards[0]?.live).toBe(true);
    expect(watchCards[0]?.item).toBe(ACT_ITEM);
    expect(messages.indexOf(watchCards[0]!)).toBeGreaterThan(messages.indexOf(roundOf(messages)!));
    expect(h.chips()).toEqual(["watch_closer", "whats_next", "check_again"]);
    // The round is over: a third tap starts a new one.
    act(() => h.hook.result.current.controller.chip("look_into"));
    await waitFor(() => expect(h.adapters.watch.investigate).toHaveBeenCalledTimes(2));
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("calm writes the calm line with no card and lookOne the look line with the look card; the 20 s fallback rates from the state on hand", async () => {
    vi.useFakeTimers();
    // keep_an_eye lands the look card, as the notification tap does; the typed label prefers the live item over the disk card newest.
    const h = watching(ROUND, true, { rating: "keep_an_eye" });
    act(() => h.hook.result.current.controller.send("look into this"));
    expect(h.bridge.checkAgain).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    h.emit(RUNNING);
    h.emit({ ...DONE, outcome: "same", reason: undefined });
    h.holder.watch = fakeWatchState({ rating: "keep_an_eye", items: [ACT_ITEM], cycleIndex: 5 });
    h.hook.rerender();
    expect(roundOf(h.hook.result.current.state.messages)?.round?.state).toBe(ACTIVITY.investigate.lookOne);
    const look = cards(h.hook.result.current.state.messages).filter((c) => c.card.kind === "watch");
    expect(look).toHaveLength(1);
    expect(look[0]).toMatchObject({ rating: "look", item: { signalId: ACT_ITEM.signalId } });
    const drawn = cardContent({ card: look[0]!.card, step: null, item: look[0]!.item, rating: "look" }, { noticedTime: null });
    expect(drawn).toMatchObject({ headline: FISHY.noticed.headline[ACT_ITEM.kind], primary: WATCH.showMe, link: CHAT.lookLink, urgent: false });
    cleanup();
    const g = watching({ roundId: "demo-round-1", queued: true, reason: null }, true, { rating: "calm", items: [ACT_ITEM] });
    act(() => g.hook.result.current.controller.chip("write_up"));
    act(() => g.hook.result.current.controller.send("look closer"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    g.emit(RUNNING);
    g.emit({ ...DONE, outcome: "same" });
    expect(roundOf(g.hook.result.current.state.messages)?.round?.state).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CHAT_WATCH_CHECK_MS + 1);
    });
    expect(roundOf(g.hook.result.current.state.messages)?.round?.state).toBe(ACTIVITY.investigate.calm);
  });

  it("a round rates while Settings is open: its rows, its line and the look card are there back on the home", async () => {
    vi.useFakeTimers();
    const h = watching(ROUND, true, { rating: "keep_an_eye" });
    act(() => h.hook.result.current.controller.send("look into this"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    h.holder.route = { name: "settings" };
    h.hook.rerender();
    h.emit(RUNNING);
    h.emit({ ...DONE, outcome: "same", reason: undefined });
    h.holder.watch = fakeWatchState({ rating: "keep_an_eye", items: [ACT_ITEM], cycleIndex: 5 });
    h.hook.rerender();
    h.holder.route = HOME;
    h.hook.rerender();
    expect(roundOf(h.hook.result.current.state.messages)?.round?.state).toBe(ACTIVITY.investigate.lookOne);
    expect(cards(h.hook.result.current.state.messages).filter((c) => c.card.kind === "watch" && c.rating === "look")).toHaveLength(1);
    expect(h.hook.result.current.extras["demo-round-1"]?.map((r) => r.status)).toEqual(["done"]);
  });

  it("the refusals: watch_off with the Settings link and no call, full_version and full_version_recheck unlicensed, busy and no_item from the ack", async () => {
    const off = watching(ROUND, true, { enabled: false });
    expect(off.chips()).not.toContain("look_into");
    act(() => off.hook.result.current.controller.send("look into this"));
    expect(off.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "notice", text: ACTIVITY.refuse.watch_off, wayOut: { kind: "link", label: ACTIVITY.links.settings, route: { name: "settings" } } });
    expect(off.adapters.watch.investigate).not.toHaveBeenCalled();
    cleanup();
    const free = watching(ROUND, false);
    expect(free.chips()).not.toContain("look_into");
    act(() => free.hook.result.current.controller.chip("write_up"));
    act(() => free.hook.result.current.controller.send("look into this"));
    expect(free.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "notice", text: ACTIVITY.refuse.full_version, wayOut: null });
    act(() => free.hook.result.current.controller.send("check that again"));
    expect(free.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "notice", text: ACTIVITY.refuse.full_version, wayOut: null });
    cleanup();
    const recheck = harness({}, false);
    act(() => recheck.hook.result.current.controller.send("check that again"));
    expect(recheck.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "notice", text: ACTIVITY.refuse.full_version_recheck, wayOut: null });
    expect(recheck.bridge.checkAgain).not.toHaveBeenCalled();
    expect(recheck.bridge.rescan).not.toHaveBeenCalled();
    cleanup();
    for (const reason of ["busy", "no_item"] as const) {
      const h = watching({ roundId: "demo-round-2", queued: false, reason });
      act(() => h.hook.result.current.controller.chip("look_into"));
      await waitFor(() => expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "notice", text: ACTIVITY.refuse[reason], wayOut: null }));
      expect(roundOf(h.hook.result.current.state.messages)).toBeNull();
      expect(h.explainer.calls).toHaveLength(0);
      cleanup();
    }
  });

  it("cap_reached and limit_reached from the round reason are said once with the rows still drawn; ai_off and no_provider draw rows and no line", async () => {
    for (const roundReason of ["cap_reached", "limit_reached", "ai_off", "no_provider"] as const) {
      const h = watching();
      act(() => h.hook.result.current.controller.chip("look_into"));
      await waitFor(() => expect(roundOf(h.hook.result.current.state.messages)).not.toBeNull());
      h.emit(RUNNING);
      h.emit({ ...DONE, reason: undefined, roundReason });
      h.emit({ ...DONE, reason: undefined, roundReason });
      const rows = h.hook.result.current.extras["demo-round-1"] ?? [];
      expect(rows).toHaveLength(1);
      expect(rows[0]?.modelLine).toBeNull();
      // The line reads inside the round, above its state line, never as a notice between the state line and the act card.
      expect(notices(h.hook.result.current.state.messages)).toHaveLength(0);
      const refusal = roundOf(h.hook.result.current.state.messages)?.round?.refusal ?? null;
      if (roundReason === "cap_reached" || roundReason === "limit_reached") expect(refusal).toBe(ACTIVITY.refuse[roundReason]);
      else expect(refusal).toBeNull();
      cleanup();
    }
  });

  it("Watch closer for an hour calls closeWatch(60) once and draws the until line with formatTime; paused reads the paused line; 15 minutes hides the chip and the typed form answers already", async () => {
    const h = watching();
    act(() => h.hook.result.current.controller.chip("watch_closer"));
    await waitFor(() => expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "app", label: "closer" }));
    expect(h.adapters.watch.closeWatch).toHaveBeenCalledTimes(1);
    expect(h.adapters.watch.closeWatch).toHaveBeenCalledWith(60);
    const closer = h.hook.result.current.state.messages.at(-1) as Extract<ChatMessage, { kind: "app" }>;
    expect(closer.headline).toBe(ACTIVITY.closer.headline);
    expect(closer.rows).toHaveLength(1);
    expect(closer.rows[0]?.icon).toBe("ok");
    expect(closer.rows[0]?.text).toMatch(/^I'll check every 15 minutes until \d{2}:\d{2}\.$/);
    const until = formatTime(new Date(Date.now() + 60 * 60_000).toISOString());
    expect(closer.rows[0]?.text).toBe(ACTIVITY.closer.until.replace("{time}", until));
    expect(h.chips()).toEqual(["whats_next"]);
    expect(h.explainer.calls).toHaveLength(0);
    cleanup();
    const paused = watching(ROUND, true, { pausedUntil: new Date(Date.now() + 30 * 60_000).toISOString() });
    act(() => paused.hook.result.current.controller.send("watch closer for an hour"));
    await waitFor(() => expect(paused.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "app", label: "closer", rows: [{ key: "until", text: ACTIVITY.closer.paused, icon: "ok" }] }));
    cleanup();
    const already = watching(ROUND, true, { everyMinutes: 15 });
    expect(already.chips()).toEqual(["look_into", "whats_next"]);
    act(() => already.hook.result.current.controller.send("watch closer for an hour"));
    expect(already.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "notice", text: ACTIVITY.closer.already, wayOut: null });
    expect(ACTIVITY.closer.already).toContain("15 minutes");
    expect(already.adapters.watch.closeWatch).not.toHaveBeenCalled();
    cleanup();
    const free = watching(ROUND, false);
    act(() => free.hook.result.current.controller.send("watch closer for an hour"));
    expect(free.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "notice", text: ACTIVITY.refuse.full_version_closer, wayOut: null });
    expect(free.adapters.watch.closeWatch).not.toHaveBeenCalled();
  });

  it("the model naming investigate with the live item's signal starts no round and keeps the item's watch card for the tap; one naming a rule lands the card and runs nothing; close_watch draws nothing", async () => {
    const h = watching();
    h.explainer.calls.length = 0;
    const port = h.adapters.createExplainer as ReturnType<typeof vi.fn>;
    port.mockImplementation(async () => scriptedExplainer({ result: { ok: true, value: { reply: "Worth a closer look.", relatedRuleIds: [], outsideScope: false, intents: [{ kind: "investigate", ruleId: null, signalId: "sig.persistence_new", when: null }, { kind: "close_watch", ruleId: null, signalId: null, when: null }], locked: [] } } }).port);
    act(() => h.hook.result.current.controller.send("Could you take a closer look at that?"));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(h.adapters.watch.investigate).not.toHaveBeenCalled();
    expect(h.adapters.watch.closeWatch).not.toHaveBeenCalled();
    expect(roundOf(h.hook.result.current.state.messages)).toBeNull();
    const watchCards = cards(h.hook.result.current.state.messages).filter((c) => c.card.kind === "watch" && c.state === "idle" && c.item?.signalId === "sig.persistence_new");
    expect(watchCards).toHaveLength(1);
    // Seeded with when it was noticed, so the card stops offering the fishy flow once that ran.
    expect(watchCards[0]?.noticedAt).not.toBeNull();
    expect(h.hook.result.current.chips.map((c) => c.id)).toContain("look_into");
    // The person's tap is what starts the round.
    act(() => h.hook.result.current.controller.chip("look_into"));
    await waitFor(() => expect(roundOf(h.hook.result.current.state.messages)).not.toBeNull());
    expect(h.adapters.watch.investigate).toHaveBeenCalledTimes(1);
    cleanup();
    const g = harness({ result: { ok: true, value: { reply: "Let me re-read that.", relatedRuleIds: [], outsideScope: false, intents: [{ kind: "investigate", ruleId: "TL-MAC-002", signalId: null, when: null }], locked: [] } } });
    act(() => g.hook.result.current.controller.send("Can you look at the firewall again?"));
    await waitFor(() => expect(g.hook.result.current.state.stream.kind).toBe("idle"));
    expect(cards(g.hook.result.current.state.messages).find((c) => c.live)?.card.ruleIds).toContain("TL-MAC-002");
    expect(g.bridge.checkAgain).not.toHaveBeenCalled();
    expect(g.bridge.rescan).not.toHaveBeenCalled();
    expect(g.adapters.watch.investigate).not.toHaveBeenCalled();
  });

  it("Save as a file… calls the port with the card's own text and sets savedAt; cancelled sets nothing; a rejection appends the failed line", async () => {
    const h = harness();
    act(() => h.hook.result.current.controller.chip("write_up"));
    const card = cards(h.hook.result.current.state.messages).find((c) => c.card.kind === "write_up")!;
    const save = h.adapters.writeUp.save as ReturnType<typeof vi.fn>;
    act(() => h.hook.result.current.controller.save(card.id));
    await waitFor(() => expect(cards(h.hook.result.current.state.messages).find((c) => c.id === card.id)?.savedAt).not.toBeNull());
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(card.writeUpText);
    expect(h.hook.result.current.state.announce.text).toBe(ACTIVITY.writeUp.saved);
    expect(h.explainer.calls).toHaveLength(0);
    cleanup();
    const g = harness();
    act(() => g.hook.result.current.controller.chip("write_up"));
    const again = cards(g.hook.result.current.state.messages).find((c) => c.card.kind === "write_up")!;
    (g.adapters.writeUp.save as ReturnType<typeof vi.fn>).mockResolvedValueOnce("cancelled");
    act(() => g.hook.result.current.controller.save(again.id));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(cards(g.hook.result.current.state.messages).find((c) => c.id === again.id)?.savedAt).toBeNull();
    expect(notices(g.hook.result.current.state.messages)).toHaveLength(0);
    (g.adapters.writeUp.save as ReturnType<typeof vi.fn>).mockRejectedValueOnce("command_failed");
    act(() => g.hook.result.current.controller.save(again.id));
    await waitFor(() => expect(g.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "notice", text: ACTIVITY.writeUp.failed, wayOut: null }));
    expect(cards(g.hook.result.current.state.messages).find((c) => c.id === again.id)?.savedAt).toBeNull();
    // The save on a card that is not the write-up calls nothing.
    act(() => g.hook.result.current.controller.save("m1"));
    expect(g.adapters.writeUp.save).toHaveBeenCalledTimes(2);
  });

  it("two taps and a typed form before the ack resolves make one investigate call, one person turn and one round message", async () => {
    let resolveAck: ((ack: typeof ROUND) => void) | null = null;
    const h = watching();
    (h.adapters.watch.investigate as ReturnType<typeof vi.fn>).mockImplementation(() => new Promise<typeof ROUND>((resolve) => (resolveAck = resolve)));
    act(() => h.hook.result.current.controller.chip("look_into"));
    act(() => h.hook.result.current.controller.chip("look_into"));
    let sent: boolean | null = null;
    act(() => {
      sent = h.hook.result.current.controller.send("look into this");
    });
    expect(sent).toBe(false);
    expect(h.adapters.watch.investigate).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveAck?.(ROUND);
      await Promise.resolve();
    });
    await waitFor(() => expect(roundOf(h.hook.result.current.state.messages)).not.toBeNull());
    const messages = h.hook.result.current.state.messages;
    expect(messages.filter((m) => m.kind === "person")).toHaveLength(1);
    expect(messages.filter((m) => m.kind === "app" && m.label === "round")).toHaveLength(1);
    expect(h.adapters.watch.investigate).toHaveBeenCalledTimes(1);
  });

  it("a cycle that concludes between the ack and the first row does not rate the round; the bump after its rows does", async () => {
    const h = watching();
    act(() => h.hook.result.current.controller.chip("look_into"));
    await waitFor(() => expect(roundOf(h.hook.result.current.state.messages)).not.toBeNull());
    // The timer cycle that was running concludes first and publishes its index before the round's rows start.
    h.holder.watch = fakeWatchState({ rating: "act_now", items: [ACT_ITEM], cycleIndex: 5 });
    h.hook.rerender();
    h.emit(RUNNING);
    h.emit(DONE);
    expect(roundOf(h.hook.result.current.state.messages)?.round?.state).toBeNull();
    h.emit({ ...RUNNING, probeId: "probe.listeners" });
    h.emit({ ...DONE, probeId: "probe.listeners" });
    expect((h.hook.result.current.extras["demo-round-1"] ?? []).length).toBe(2);
    expect(roundOf(h.hook.result.current.state.messages)?.round?.state).toBeNull();
    h.holder.watch = fakeWatchState({ rating: "act_now", items: [ACT_ITEM], cycleIndex: 6 });
    h.hook.rerender();
    expect(roundOf(h.hook.result.current.state.messages)?.round?.state).toBe(ACTIVITY.investigate.act);
  });

  it("an unrated round restored after a detour is registered again: its rows land, a second tap scrolls to it, and the fallback rates it", async () => {
    vi.useFakeTimers();
    const h = watching();
    act(() => h.hook.result.current.controller.chip("look_into"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(roundOf(h.hook.result.current.state.messages)).not.toBeNull();
    await h.unmount();
    expect(h.bridge.transcript.read(h.plan.reportId)?.messages.some((m) => m.kind === "app" && m.round !== null && m.round.state === null)).toBe(true);
    const again = h.remount();
    expect(roundOf(again.result.current.state.messages)?.round?.state).toBeNull();
    act(() => again.result.current.controller.chip("look_into"));
    expect(h.adapters.watch.investigate).toHaveBeenCalledTimes(1);
    expect(again.result.current.scrolledTo?.id).toBe(roundOf(again.result.current.state.messages)?.id);
    h.emit(RUNNING);
    expect((again.result.current.extras["demo-round-1"] ?? []).length).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CHAT_WATCH_CHECK_MS + 1);
    });
    expect(roundOf(again.result.current.state.messages)?.round?.state).toBe(ACTIVITY.investigate.act);
  });

  it("a watch command that throws answers the could-not-start line, not busy, and nothing follows; a second save tap while the panel is up calls nothing", async () => {
    const h = watching();
    (h.adapters.watch.investigate as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("command_failed"));
    act(() => h.hook.result.current.controller.chip("look_into"));
    await waitFor(() => expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "notice", text: ACTIVITY.refuse.could_not_start, wayOut: null }));
    expect(roundOf(h.hook.result.current.state.messages)).toBeNull();
    expect(h.chips()).toContain("look_into");
    (h.adapters.watch.closeWatch as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("invalid_input"));
    act(() => h.hook.result.current.controller.chip("watch_closer"));
    await waitFor(() => expect(notices(h.hook.result.current.state.messages).map((n) => n.text)).toEqual([ACTIVITY.refuse.could_not_start, ACTIVITY.refuse.could_not_start]));
    expect(h.hook.result.current.state.messages.some((m) => m.kind === "app" && m.label === "closer")).toBe(false);
    expect(notices(h.hook.result.current.state.messages).some((n) => n.text === ACTIVITY.refuse.busy)).toBe(false);
    let resolveSave: ((word: "saved") => void) | null = null;
    (h.adapters.writeUp.save as ReturnType<typeof vi.fn>).mockImplementation(() => new Promise<"saved">((resolve) => (resolveSave = resolve)));
    act(() => h.hook.result.current.controller.chip("write_up"));
    const card = cards(h.hook.result.current.state.messages).find((c) => c.card.kind === "write_up")!;
    act(() => h.hook.result.current.controller.save(card.id));
    act(() => h.hook.result.current.controller.save(card.id));
    expect(h.adapters.writeUp.save).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveSave?.("saved");
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(cards(h.hook.result.current.state.messages).find((c) => c.id === card.id)?.savedAt).not.toBeNull());
    act(() => h.hook.result.current.controller.save(card.id));
    expect(h.adapters.writeUp.save).toHaveBeenCalledTimes(2);
  });

  it("the chip row never exceeds four across the watch, round and closer states, and none of the chips makes an explainer call", async () => {
    const h = watching();
    const bound = () => expect(h.hook.result.current.chips.length).toBeLessThanOrEqual(4);
    bound();
    act(() => h.hook.result.current.controller.chip("look_into"));
    await waitFor(() => expect(roundOf(h.hook.result.current.state.messages)).not.toBeNull());
    bound();
    h.emit(RUNNING);
    h.emit(DONE);
    h.holder.watch = fakeWatchState({ rating: "act_now", items: [ACT_ITEM], cycleIndex: 5 });
    h.hook.rerender();
    bound();
    act(() => h.hook.result.current.controller.chip("watch_closer"));
    await waitFor(() => expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "app", label: "closer" }));
    bound();
    for (const chip of ["whats_next", "show_list"] as const) {
      act(() => h.hook.result.current.controller.chip(chip));
      bound();
    }
    expect(h.explainer.calls).toHaveLength(0);
  });
});

/* First-paint pass, code lane (2026-10-18): the live bridge, the transcript store, the opened abort, the no-report guard. */
describe("useChat: the first-paint code lane", () => {
  it("the controller reads the bridge live: a rebuilt bridge's fixed list reaches the next call and the end message", async () => {
    const h = harness();
    h.control.fixed.push("TL-MAC-032");
    h.hook.rerender(h.control.rebuild());
    act(() => h.hook.result.current.controller.send("hello there"));
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    expect(h.explainer.calls[0]?.input.plan.fixed).toEqual(["TL-MAC-032"]);
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    h.control.done = h.plan.steps.map((s) => s.id);
    h.hook.rerender(h.control.rebuild());
    act(() => h.hook.result.current.controller.chip("whats_next"));
    const end = h.hook.result.current.state.messages.at(-1);
    // The rebuilt bridge's fix is counted; the by-hand 011 has no step, so it stays open.
    expect(end?.kind === "app" && end.label === "end" && end.body?.startsWith(RESULT.closing.replace("{f}", "1").replace("{o}", "1"))).toBe(true);
  });

  it("a turn in flight at unmount becomes the stopped person turn in the store, and the remount restores the transcript with one opening and no new call", async () => {
    const h = harness({ hold: true });
    act(() => h.hook.result.current.controller.send("Why does the disk matter?"));
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    await h.unmount();
    const stored = h.bridge.transcript.read(h.plan.reportId);
    expect(stored?.stream.kind).toBe("idle");
    expect(stored?.composer.kind).toBe("ready");
    expect(stored?.messages.some((m) => m.kind === "model")).toBe(false);
    expect(stored?.messages.find((m) => m.kind === "person")).toMatchObject({ stopped: true, resend: true, detour: true });
    const again = h.remount();
    const { state } = again.result.current;
    expect(state.messages[0]).toMatchObject({ kind: "app", label: "opening" });
    expect(state.messages.filter((m) => m.kind === "app" && m.label === "opening")).toHaveLength(1);
    // "Send again" sits on the person's turn itself (ChatPerson), not among the chips.
    expect(state.messages.find((m) => m.kind === "person")).toMatchObject({ text: "Why does the disk matter?", stopped: true, resend: true });
    expect(h.explainer.calls).toHaveLength(1);
    h.explainer.settle();
  });

  it("a new report mid-turn aborts the request, readies the composer and opens again at the top", async () => {
    const h = harness({ hold: true });
    act(() => h.hook.result.current.controller.send("Why does the disk matter?"));
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    expect(h.hook.result.current.state.composer.kind).toBe("busy");
    act(() => h.hook.rerender({ ...h.control.rebuild(), plan: { ...h.plan, reportId: "r2" } }));
    const { state } = h.hook.result.current;
    expect(state.stream.kind).toBe("idle");
    expect(state.composer.kind).toBe("ready");
    expect(state.messages[0]).toMatchObject({ kind: "app", label: "opening" });
    expect(state.messages.some((m) => m.kind === "person" || m.kind === "model")).toBe(false);
    h.explainer.settle();
    await act(async () => {
      await Promise.resolve();
    });
    expect(h.hook.result.current.state.messages.some((m) => m.kind === "model")).toBe(false);
    expect(h.bridge.transcript.read("r2")?.messages[0]).toMatchObject({ kind: "app", label: "opening" });
  });

  it("with no report, send returns false so the draft stays, and Why? makes no call", () => {
    const h = harness();
    h.holder.scan = { kind: "idle", last: null };
    h.hook.rerender();
    let sent = true;
    act(() => {
      sent = h.hook.result.current.controller.send("hello there");
    });
    expect(sent).toBe(false);
    act(() => h.hook.result.current.controller.chip("why"));
    expect(h.hook.result.current.state.messages.some((m) => m.kind === "person")).toBe(false);
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("a restored working card nothing still runs collapses to the stale line, so the chips come back", async () => {
    const h = harness();
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    act(() => h.hook.result.current.controller.primary(live.id));
    expect(h.hook.result.current.state.working).toBe(live.id);
    expect(h.hook.result.current.chips).toEqual([]);
    await h.unmount();
    expect(h.bridge.transcript.read(h.plan.reportId)?.working).toBe(live.id);
    const again = h.remount();
    await waitFor(() => expect(again.result.current.state.working).toBeNull());
    expect(cards(again.result.current.state.messages).find((c) => c.id === live.id)).toMatchObject({ state: "stale", result: CHAT.staleWaiting });
    expect(again.result.current.chips.length).toBeGreaterThan(0);
  });

  it("a walk in progress ends at unmount, in the store and on the bridge", async () => {
    const h = harness();
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    expect(h.hook.result.current.state.walking).toBe(true);
    await h.unmount();
    expect(h.bridge.transcript.read(h.plan.reportId)?.walking).toBe(false);
    expect(h.bridge.setWalking).toHaveBeenCalledWith(false);
  });

  it("ChatModel draws the dots while the block streams with no text, the still-waiting line under them at 8 s, and the caret once text lands", () => {
    const base: Extract<ChatMessage, { kind: "model" }> = { id: "m1", kind: "model", at: 0, turnId: "t1", text: "", provider: "chatgpt", streaming: true, stillWaiting: false, outsideScope: false };
    const waiting = render(createElement(ChatModel, { message: base })).container;
    expect(waiting.querySelector(".guided-model .dots")).not.toBeNull();
    expect(waiting.querySelector(".guided-model .caret")).toBeNull();
    expect(waiting.textContent).not.toContain(CHAT.writing);
    expect(waiting.querySelector(".chat-badge")).toBeNull();
    cleanup();
    const still = render(createElement(ChatModel, { message: { ...base, stillWaiting: true } })).container;
    expect(still.querySelector(".guided-model p.msg-meta")?.textContent).toBe(CHAT.stillWaiting.chatgpt);
    cleanup();
    const text = render(createElement(ChatModel, { message: { ...base, text: "The disk" } })).container;
    expect(text.querySelector(".dots")).toBeNull();
    expect(text.querySelector(".guided-model .caret")).not.toBeNull();
    expect(text.querySelector(".guided-model p.msg-meta")).toBeNull();
    expect(text.querySelector(".chat-badge")).toBeNull();
  });
});

describe("useChat: the first-paint review fixes", () => {
  type Model = Extract<ChatMessage, { kind: "model" }>;
  const models = (messages: readonly ChatMessage[]) => messages.filter((m): m is Model => m.kind === "model");

  it("turn ids stay unique across a remount, so the second reply streams into its own block and the first keeps its text", async () => {
    const h = harness({ hold: true });
    act(() => h.hook.result.current.controller.send("first"));
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    h.explainer.settle();
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    expect(models(h.hook.result.current.state.messages)[0]?.text).toBe(REPLY.reply);
    await h.unmount();
    const again = h.remount();
    act(() => again.result.current.controller.send("second"));
    await waitFor(() => expect(h.explainer.calls).toHaveLength(2));
    act(() => h.explainer.onPartial?.({ reply: "NEW" }));
    const blocks = models(again.result.current.state.messages);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.turnId).not.toBe(blocks[1]?.turnId);
    expect(blocks[0]).toMatchObject({ text: REPLY.reply, streaming: false });
    expect(blocks[1]).toMatchObject({ text: "NEW", streaming: true });
    h.explainer.settle();
  });

  it("a transcript written under another provider is not restored: the remount opens afresh with the new provider", async () => {
    const h = harness();
    act(() => h.hook.result.current.controller.send("Why does the disk matter?"));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    await h.unmount();
    expect(h.bridge.transcript.read(h.plan.reportId)?.provider).toBe("chatgpt");
    h.holder.provider = "claude_plan";
    const again = h.remount();
    const { state } = again.result.current;
    expect(state.provider).toBe("claude_plan");
    expect(state.messages[0]).toMatchObject({ kind: "app", label: "opening" });
    expect(state.messages.some((m) => m.kind === "person")).toBe(false);
    expect(state.messages.filter((m) => m.kind === "app" && m.label === "opening")).toHaveLength(1);
  });

  it("StrictMode's simulated unmount does not abort an auto-sent watch draft: one call, and the turn settles", async () => {
    const exact = askWhyQuestion(FISHY.noticed.headline.persistence);
    const h = harness({ hold: true }, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { strict: true, draft: { text: exact, seq: 1 }, watch: fakeWatchState({ rating: "act_now", items: [ACT_ITEM] }) });
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    expect(h.holder.consume).toHaveBeenCalledTimes(1);
    expect(h.hook.result.current.state.stream.kind).toBe("waiting");
    h.explainer.settle();
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    expect(models(h.hook.result.current.state.messages)[0]).toMatchObject({ text: REPLY.reply, streaming: false });
    expect(h.explainer.calls).toHaveLength(1);
    await h.unmount();
  });

  it("a real unmount under StrictMode still stops the turn in flight and writes the transcript", async () => {
    const h = harness({ hold: true }, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { strict: true });
    act(() => h.hook.result.current.controller.send("Why does the disk matter?"));
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    await h.unmount();
    const stored = h.bridge.transcript.read(h.plan.reportId);
    expect(stored?.stream.kind).toBe("idle");
    expect(stored?.messages.find((m) => m.kind === "person")).toMatchObject({ stopped: true, resend: true, detour: true });
    h.explainer.settle();
  });

  it("restored is false on a fresh mount, true on a remount until the first state change", async () => {
    const h = harness();
    expect(h.hook.result.current.restored).toBe(false);
    await h.unmount();
    const again = h.remount();
    expect(again.result.current.restored).toBe(true);
    act(() => again.result.current.controller.chip("show_list"));
    expect(again.result.current.restored).toBe(false);
  });
});

/* Chat follow-up (2026-10-18): the resident chat process over ExplainerPort.warm, reset and off, and the daily line on the opening. */
describe("useChat: the resident chat process and the daily line", () => {
  const process = () => ({ warm: vi.fn(async () => undefined), reset: vi.fn(async () => undefined), off: vi.fn(async () => undefined) });
  const opening = (h: ReturnType<typeof harness>) => h.hook.result.current.state.messages[0] as Extract<ChatMessage, { kind: "app" }>;

  it("warms the port once at mount, never resets or ends it, and a port without the methods is left alone", async () => {
    const port = process();
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { port });
    await waitFor(() => expect(port.warm).toHaveBeenCalledTimes(1));
    h.hook.rerender();
    await act(async () => undefined);
    expect(port.warm).toHaveBeenCalledTimes(1);
    expect(port.reset).not.toHaveBeenCalled();
    expect(port.off).not.toHaveBeenCalled();
    expect(h.explainer.calls).toHaveLength(0);
    const plain = harness();
    await act(async () => undefined);
    expect(plain.adapters.createExplainer).toHaveBeenCalledTimes(1);
    expect(kinds(plain.hook.result.current.state.messages)).toEqual(["app", "card"]);
  });

  it("warms once more when the provider becomes claude_plan while mounted", async () => {
    const port = process();
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { port });
    await waitFor(() => expect(port.warm).toHaveBeenCalledTimes(1));
    h.holder.provider = "claude_plan";
    h.hook.rerender();
    await waitFor(() => expect(port.warm).toHaveBeenCalledTimes(2));
    expect(h.adapters.createExplainer).toHaveBeenLastCalledWith(expect.objectContaining({ provider: "claude_plan" }));
    h.hook.rerender();
    await act(async () => undefined);
    expect(port.warm).toHaveBeenCalledTimes(2);
    expect(port.reset).not.toHaveBeenCalled();
  });

  it("resets the port once for a new reportId on the same mount, and once on Check again", async () => {
    const port = process();
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { port });
    await waitFor(() => expect(port.warm).toHaveBeenCalledTimes(1));
    const next = fakeBridge({ ...h.plan, reportId: `${h.plan.reportId}-next` }).bridge;
    h.hook.rerender(next);
    await waitFor(() => expect(port.reset).toHaveBeenCalledTimes(1));
    expect(opening(h).label).toBe("opening");
    h.hook.rerender();
    await act(async () => undefined);
    expect(port.reset).toHaveBeenCalledTimes(1);
    act(() => h.hook.result.current.controller.chip("check_again"));
    expect(next.rescan).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(port.reset).toHaveBeenCalledTimes(2));
    expect(port.warm).toHaveBeenCalledTimes(1);
    expect(port.off).not.toHaveBeenCalled();
  });

  it("ends the port once when the AI switch goes off", async () => {
    const port = process();
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { port });
    await waitFor(() => expect(port.warm).toHaveBeenCalledTimes(1));
    h.holder.availability = "off";
    h.hook.rerender();
    await waitFor(() => expect(port.off).toHaveBeenCalledTimes(1));
    // The switch is off, so the port is asked for as if on: the provider's own port, not the no-explainer.
    expect(h.adapters.createExplainer).toHaveBeenLastCalledWith(expect.objectContaining({ aiEnabled: true }));
    h.hook.rerender();
    await act(async () => undefined);
    expect(port.off).toHaveBeenCalledTimes(1);
    expect(port.reset).not.toHaveBeenCalled();
  });

  it("warms once under a StrictMode double mount", async () => {
    const port = process();
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { port, strict: true });
    await waitFor(() => expect(port.warm).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    expect(port.warm).toHaveBeenCalledTimes(1);
    expect(port.reset).not.toHaveBeenCalled();
    await h.unmount();
    expect(port.off).not.toHaveBeenCalled();
  });

  it("the daily reading lands on the opening once the history loads, and an empty history leaves it null", async () => {
    const history = { version: 1 as const, days: [calmRow(localDayKey(dailyNow()))] };
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { daily: fakeDailyPort({ load: vi.fn(async () => history) }) });
    expect(opening(h).label).toBe("opening");
    await waitFor(() => expect(opening(h).reading?.word).toBe("Calm."));
    expect(opening(h).reading?.clause).toBe("First check-up.");
    expect(kinds(h.hook.result.current.state.messages)).toEqual(["app", "card"]);
    const before = h.hook.result.current.state;
    h.hook.rerender();
    await act(async () => undefined);
    expect(h.hook.result.current.state).toBe(before);
    const empty = harness();
    await act(async () => undefined);
    expect(opening(empty).reading).toBeNull();
  });
});

/* AI presence region (DESIGN-AI-PRESENCE moments 1, 3 and 4): the readings in the chat and the person's turn winning. */
describe("useChat: the readings", () => {
  const PLAN_READY: BriefState = { ...EMPTY_BRIEF, plan: { key: "k", kind: "ready", value: { summary: "Your Mac goes out with you.", stepLines: [] }, provider: "chatgpt", reason: null, fromFile: true } };
  const models = (messages: readonly ChatMessage[]) => messages.filter((m): m is Extract<ChatMessage, { kind: "model" }> => m.kind === "model");

  it("the opening carries the plan reading as its model block when the slot is ready at mount; no call is made", () => {
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { brief: PLAN_READY });
    const { messages } = h.hook.result.current.state;
    expect(kinds(messages)).toEqual(["app", "model", "card"]);
    expect(models(messages)[0]).toMatchObject({ turnId: "brief", text: "Your Mac goes out with you.", provider: "chatgpt", streaming: false });
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("a plan reading that lands after the opening is appended once under it, and not at all with the provider not available", () => {
    const h = harness();
    expect(kinds(h.hook.result.current.state.messages)).toEqual(["app", "card"]);
    h.holder.scan = { ...(h.holder.scan as Extract<ScanState, { kind: "ready" }>), brief: PLAN_READY };
    h.hook.rerender();
    h.hook.rerender();
    const { messages } = h.hook.result.current.state;
    expect(kinds(messages)).toEqual(["app", "model", "card"]);
    expect(models(messages)).toHaveLength(1);
    const cold = harness();
    cold.holder.availability = "limit_reached";
    cold.holder.scan = { ...(cold.holder.scan as Extract<ScanState, { kind: "ready" }>), brief: PLAN_READY };
    cold.hook.rerender();
    expect(models(cold.hook.result.current.state.messages)).toHaveLength(0);
  });

  it("the end message asks for no end reading (DESIGN-HOME-V2 section 3), and an end slot that turns ready lands no block", () => {
    const h = harness();
    h.control.fixed.push("TL-MAC-032");
    h.hook.rerender(h.control.rebuild());
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    h.control.done = h.plan.steps.map((s) => s.id);
    act(() => h.hook.result.current.controller.link(live.id));
    // The live card's link put its rule off; the by-hand 011 has no step, so it is the one still open.
    expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "app", label: "end", headline: null, body: expect.stringMatching(/^1 fixed, 1 still open\./), groups: [] });
    expect(h.holder.brief).not.toHaveBeenCalled();
    const endSlot: BriefState = { ...EMPTY_BRIEF, end: { key: "e1", kind: "ready", value: { summary: "Today's fixes closed the doors.", stepLines: [] }, provider: "chatgpt", reason: null, fromFile: false } };
    h.holder.scan = { ...(h.holder.scan as Extract<ScanState, { kind: "ready" }>), brief: endSlot };
    h.hook.rerender();
    h.hook.rerender();
    expect(models(h.hook.result.current.state.messages).filter((m) => m.turnId === "end")).toHaveLength(0);
  });

  it("a fix settling on the last step counts as fixed in the same tick: the end title says so and no end brief is asked", async () => {
    const h = harness();
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    const step = live.step!;
    act(() => h.hook.result.current.controller.primary(live.id));
    vi.mocked(h.bridge.settle).mockImplementationOnce(() => {
      // The real bridge marks the rule fixed inside settle(), before the controller reads bridge.fixed.
      h.control.fixed.push("ruleId" in step ? step.ruleId : "TL-MAC-032");
      h.control.done = h.plan.steps.map((s) => s.id);
      return { step, outcome: "fixed", state: { kind: "done", line: "Done.", rows: [] } };
    });
    h.holder.scan = { ...h.holder.scan };
    h.hook.rerender();
    // The fix counts in the same tick; the by-hand 011 has no step, so it stays open.
    await waitFor(() => expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "app", label: "end", headline: null, body: expect.stringMatching(/^1 fixed, 1 still open\./) }));
    expect(h.holder.brief).not.toHaveBeenCalled();
  });

  it("no end brief is asked for when nothing was fixed", () => {
    const h = harness();
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    h.control.done = h.plan.steps.map((s) => s.id);
    act(() => h.hook.result.current.controller.link(live.id));
    expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "app", label: "end" });
    expect(h.holder.brief).not.toHaveBeenCalled();
  });

  it("a chat turn runs through scan.withPersonRequest, so a running brief is stopped first", async () => {
    const h = harness();
    act(() => h.hook.result.current.controller.send("Why does the disk matter?"));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    expect(h.holder.withPersonRequest).toHaveBeenCalledTimes(1);
    expect(h.explainer.calls).toHaveLength(1);
  });
});

/* Iteration 5 part 2 (2026-10-18): after a partial batch no chip offers the attempted ids again (the owner's live-build report). */
describe("the chips after a partial batch", () => {
  const partial = (h: ReturnType<typeof harness>) => {
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    expect(live.card.kind).toBe("batch");
    act(() => h.hook.result.current.controller.primary(live.id));
    const step = live.step!;
    const ids = step.kind === "batch" ? step.ruleIds : [];
    // One of two ran; the failed one is routed to its own show step, so the bridge counts the batch as done.
    h.control.done = [step.id];
    h.control.settled = { step, outcome: "fixed", state: { kind: "done", line: "1 of 2 fixed.", rows: ids.map((ruleId, i) => ({ ruleId, ok: i !== 1, text: guidedFor(ruleId).headline, ...(i === 1 ? { tag: "I'll show you where" } : {}) })) } };
    h.holder.scan = { ...h.holder.scan };
    h.hook.rerender();
    return { live, ids };
  };

  it("What's next? offers the next unfixed step, never the batch or one of its ids, and Do it for me seeds no second batch", async () => {
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { batch: true });
    const { live, ids } = partial(h);
    await waitFor(() => expect(h.hook.result.current.state.working).toBeNull());
    expect(cards(h.hook.result.current.state.messages).find((c) => c.id === live.id)?.result).toBe("1 of 2 fixed.");
    expect(h.hook.result.current.chips.map((c) => c.id)).toContain("whats_next");
    act(() => h.hook.result.current.controller.chip("whats_next"));
    const newest = cards(h.hook.result.current.state.messages).at(-1)!;
    expect(newest.id).not.toBe(live.id);
    expect(newest.card.kind).not.toBe("batch");
    for (const id of newest.card.ruleIds) expect(ids).not.toContain(id);
    expect(h.hook.result.current.state.messages.some((m) => m.kind === "app" && m.label === "end")).toBe(false);
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    expect(cards(h.hook.result.current.state.messages).filter((c) => c.card.kind === "batch")).toHaveLength(1);
    act(() => h.hook.result.current.controller.chip("what_first"));
    expect(cards(h.hook.result.current.state.messages).at(-1)?.card.kind).not.toBe("batch");
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("What's next? offers the failed item's routed show step first, as the batch card promised, then the next unfixed step", () => {
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { batch: true });
    const { ids } = partial(h);
    const routed = convertedShowStep(ids[1]!);
    if (routed === null || routed.kind !== "show") throw new Error("the failed item has no show step");
    // The bridge appends the routed step at the end of the plan, as routeFailed does.
    const extended = { ...h.plan, steps: [...h.plan.steps, routed] };
    const undone = () => extended.steps.filter((s) => s.kind !== "paywall" && !h.control.done.includes(s.id));
    h.hook.rerender({ ...h.control.rebuild(), plan: extended, undone, nextUndone: () => undone()[0] ?? null });
    act(() => h.hook.result.current.controller.chip("whats_next"));
    const newest = cards(h.hook.result.current.state.messages).at(-1)!;
    expect(newest.card.kind).toBe("show");
    expect(newest.card.ruleId).toBe(ids[1]);
    h.control.done = [...h.control.done, routed.id];
    h.hook.rerender({ ...h.control.rebuild(), plan: extended, undone, nextUndone: () => undone()[0] ?? null });
    act(() => h.hook.result.current.controller.chip("whats_next"));
    const after = cards(h.hook.result.current.state.messages).at(-1)!;
    expect(after.card.kind).not.toBe("batch");
    for (const id of after.card.ruleIds) expect(ids).not.toContain(id);
  });

  it("What's next? while the last undone step is still rechecking neither offers it again nor ends the chat, and says it is still checking", () => {
    const h = harness();
    const steps = h.plan.steps.filter((s) => s.kind !== "paywall");
    const last = steps[steps.length - 1]!;
    h.control.done = steps.slice(0, -1).map((s) => s.id);
    h.hook.rerender({ ...h.control.rebuild(), active: last });
    const before = cards(h.hook.result.current.state.messages).filter((c) => c.step?.id === last.id).length;
    act(() => h.hook.result.current.controller.chip("whats_next"));
    expect(cards(h.hook.result.current.state.messages).filter((c) => c.step?.id === last.id)).toHaveLength(before);
    expect(h.hook.result.current.state.messages.some((m) => m.kind === "app" && m.label === "end")).toBe(false);
    // The tap is answered, never left as a dangling person turn.
    const reply = h.hook.result.current.state.messages.at(-1);
    expect(reply?.kind === "app" && reply.headline).toBe(CHAT.stillChecking);
    act(() => h.hook.result.current.controller.chip("what_first"));
    const first = h.hook.result.current.state.messages.at(-1);
    expect(first?.kind === "app" && first.headline).toBe(CHAT.stillChecking);
    // Settled, the same tap ends the chat.
    h.control.done = steps.map((s) => s.id);
    h.hook.rerender(h.control.rebuild());
    act(() => h.hook.result.current.controller.chip("whats_next"));
    expect(h.hook.result.current.state.messages.some((m) => m.kind === "app" && m.label === "end")).toBe(true);
  });
});

/* Busy slots and "later" (2026-10-18, the owner's report): busy never reads as "didn't answer"; a typed turn waits for the explain slot; the later forms snooze at zero calls. */
describe("the busy slot and the later forms", () => {
  type ExplainSlot = Extract<ScanState, { kind: "ready" }>["explain"];
  const BUSY: ExplainerResult<ChatResult> = { ok: false, reason: "busy" };
  const OK: ExplainerResult<ChatResult> = { ok: true, value: REPLY };
  const RUNNING: ExplainSlot = { kind: "running", target: "TL-MAC-001", partial: null, from: { byRule: {}, order: null, priority: null } };
  const READY_EXPLAIN: ExplainSlot = { kind: "ready", byRule: {}, order: null, priority: null };
  const person = (h: ReturnType<typeof harness>) => h.hook.result.current.state.messages.filter((m): m is Extract<ChatMessage, { kind: "person" }> => m.kind === "person");
  const notices = (h: ReturnType<typeof harness>) => h.hook.result.current.state.messages.filter((m): m is Extract<ChatMessage, { kind: "notice" }> => m.kind === "notice");
  const modelText = (h: ReturnType<typeof harness>) => h.hook.result.current.state.messages.filter((m): m is Extract<ChatMessage, { kind: "model" }> => m.kind === "model").at(-1)?.text ?? null;
  const flipExplain = (h: ReturnType<typeof harness>, explain: ExplainSlot) => {
    h.holder.scan = { ...h.holder.scan, explain } as ScanState;
    h.hook.rerender();
  };

  it("a turn that comes back busy reads the app line with no way out, keeps the turn, then goes out once more on its own and the reply lands under it", async () => {
    // Real pace: the re-send waits CHAT_BUSY_RETRY_MS, so the queued state is readable first.
    const h = harness({ results: [BUSY, OK] });
    act(() => h.hook.result.current.controller.send("Why does the disk matter?"));
    await waitFor(() => expect(notices(h).map((n) => n.text)).toContain(CHAT.busyExplain));
    expect(notices(h).find((n) => n.text === CHAT.busyExplain)?.wayOut).toBeNull();
    expect(h.hook.result.current.busy).toBe(true);
    expect(h.hook.result.current.state.composer.kind).toBe("busy");
    expect(person(h)).toHaveLength(1);
    expect(person(h)[0]).toMatchObject({ stopped: false, resend: false });
    expect(h.hook.result.current.state.stream).toMatchObject({ kind: "queued", retried: true });
    await waitFor(() => expect(h.explainer.calls).toHaveLength(2), { timeout: CHAT_BUSY_RETRY_MS + 3000 });
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    expect(person(h)).toHaveLength(1);
    expect(modelText(h)).toBe(REPLY.reply);
    expect(notices(h).map((n) => n.text)).not.toContain(EXPLAIN.didNotAnswer.chatgpt);
    // The re-send carries the question once: not again as a user turn in its history.
    const history = h.explainer.calls[1]!.input.history;
    expect(history.filter((t) => t.role === "user" && t.text === "Why does the disk matter?")).toHaveLength(0);
    expect(h.explainer.calls[1]!.input.question).toBe("Why does the disk matter?");
    expect(h.hook.result.current.state.calls).toBe(2);
  });

  it("busy on the re-send is the busy line with Try again, never did_not_answer, and nothing goes out a third time", async () => {
    window.__talosDemoPace = 0;
    const h = harness({ results: [BUSY, BUSY] });
    act(() => h.hook.result.current.controller.send("Why does the disk matter?"));
    await waitFor(() => expect(h.explainer.calls).toHaveLength(2));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    const last = h.hook.result.current.state.messages.at(-1);
    expect(last?.kind === "notice" && last.text).toBe(CHAT.busyExplain);
    expect(notices(h).map((n) => n.text)).not.toContain(EXPLAIN.didNotAnswer.chatgpt);
    expect(last?.kind === "notice" && last.wayOut).toEqual({ kind: "chip", label: CHAT.tryAgain, action: "try_again" });
    expect(h.hook.result.current.state.composer.kind).toBe("ready");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(h.explainer.calls).toHaveLength(2);
  });

  it("a typed turn while an explanation runs queues with no call, draws the line and the Writing block, and goes out once the slot settles", async () => {
    window.__talosDemoPace = 0;
    const h = harness();
    flipExplain(h, RUNNING);
    act(() => h.hook.result.current.controller.send("Why does the disk matter?"));
    expect(h.explainer.calls).toHaveLength(0);
    expect(h.hook.result.current.state.stream.kind).toBe("queued");
    expect(h.hook.result.current.state.calls).toBe(0);
    expect(kinds(h.hook.result.current.state.messages).slice(-3)).toEqual(["person", "notice", "model"]);
    expect(notices(h).at(-1)?.text).toBe(CHAT.busyExplain);
    const { container } = render(createElement(ChatModel, { message: h.hook.result.current.state.messages.at(-1) as Extract<ChatMessage, { kind: "model" }> }));
    expect(container.querySelector(".dots")).not.toBeNull();
    expect(h.hook.result.current.busy).toBe(true);
    flipExplain(h, READY_EXPLAIN);
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    expect(modelText(h)).toBe(REPLY.reply);
    expect(person(h)).toHaveLength(1);
    expect(h.hook.result.current.state.calls).toBe(1);
  });

  it("a queued turn never reads the still-waiting line; the timer runs from the re-send", async () => {
    vi.useFakeTimers();
    const h = harness({ hold: true });
    flipExplain(h, RUNNING);
    act(() => h.hook.result.current.controller.send("Why?"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CHAT_STILL_WAITING_MS + 1);
    });
    const model = h.hook.result.current.state.messages.find((m) => m.kind === "model");
    expect(model?.kind === "model" && model.stillWaiting).toBe(false);
    expect(h.explainer.calls).toHaveLength(0);
    flipExplain(h, READY_EXPLAIN);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(h.explainer.calls).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CHAT_STILL_WAITING_MS + 1);
    });
    const after = h.hook.result.current.state.messages.find((m) => m.kind === "model");
    expect(after?.kind === "model" && after.stillWaiting).toBe(true);
    h.explainer.settle();
  });

  it("Why? while an explanation runs queues with no call, then one call once the slot settles", async () => {
    window.__talosDemoPace = 0;
    const h = harness();
    flipExplain(h, RUNNING);
    act(() => h.hook.result.current.controller.chip("why"));
    expect(h.explainer.calls).toHaveLength(0);
    expect(h.hook.result.current.state.stream.kind).toBe("queued");
    flipExplain(h, READY_EXPLAIN);
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    expect(person(h)).toHaveLength(1);
  });

  it("a StrictMode mount re-sends a queued turn once", async () => {
    window.__talosDemoPace = 0;
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { strict: true });
    flipExplain(h, RUNNING);
    act(() => h.hook.result.current.controller.send("Why does the disk matter?"));
    expect(h.explainer.calls).toHaveLength(0);
    flipExplain(h, READY_EXPLAIN);
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    expect(h.explainer.calls).toHaveLength(1);
    expect(person(h)).toHaveLength(1);
  });

  it("Stop while queued reads Stopped. with Send again, and no call follows when the slot settles", async () => {
    window.__talosDemoPace = 0;
    const h = harness();
    flipExplain(h, RUNNING);
    act(() => h.hook.result.current.controller.send("Why does the disk matter?"));
    act(() => h.hook.result.current.controller.stop());
    const { state } = h.hook.result.current;
    expect(state.stream.kind).toBe("idle");
    expect(state.composer.kind).toBe("ready");
    expect(state.announce.text).toBe(CHAT.stopped);
    expect(person(h)[0]).toMatchObject({ stopped: true, resend: true });
    expect(state.messages.some((m) => m.kind === "model")).toBe(false);
    flipExplain(h, READY_EXPLAIN);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("a busy during Do it for me still lands the reply and the walk goes on", async () => {
    window.__talosDemoPace = 0;
    const h = harness({ results: [BUSY, OK] });
    act(() => h.hook.result.current.controller.chip("do_it_for_me"));
    expect(h.hook.result.current.state.walking).toBe(true);
    act(() => h.hook.result.current.controller.send("Why does the disk matter?"));
    await waitFor(() => expect(h.explainer.calls).toHaveLength(2));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    expect(modelText(h)).toBe(REPLY.reply);
    expect(h.hook.result.current.state.walking).toBe(true);
    expect(h.bridge.setWalking).not.toHaveBeenCalledWith(false);
    expect(cards(h.hook.result.current.state.messages).find((c) => c.live)).toBeDefined();
    expect(notices(h).map((n) => n.text)).not.toContain(EXPLAIN.didNotAnswer.chatgpt);
  });

  it("the re-send after a busy carries the envelope built at the first send, not one rebuilt over the current plan", async () => {
    const h = harness({ results: [BUSY, OK] });
    act(() => h.hook.result.current.controller.send("Why does the disk matter?"));
    await waitFor(() => expect(h.hook.result.current.state.stream).toMatchObject({ kind: "queued", retried: true }));
    // The plan moves on while the turn waits; the re-send must not pick that up.
    h.control.done = h.plan.steps.filter((s) => s.kind !== "paywall").map((s) => s.id);
    await waitFor(() => expect(h.explainer.calls).toHaveLength(2), { timeout: CHAT_BUSY_RETRY_MS + 3000 });
    expect(h.explainer.calls[1]!.input.plan).toEqual(h.explainer.calls[0]!.input.plan);
    expect(h.explainer.calls[0]!.input.plan.stepRuleIds.length).toBeGreaterThan(0);
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
  });

  it("a typed later form with the live card idle puts that card off as its link would, at zero calls, with no snooze card, and answers OK under the turn", () => {
    const h = harness();
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    expect(live.card.ruleId).toBe("TL-MAC-001");
    act(() => h.hook.result.current.controller.send("i will do this later"));
    expect(h.bridge.later).toHaveBeenCalledTimes(1);
    expect(h.bridge.later).toHaveBeenCalledWith(live.step);
    expect(cards(h.hook.result.current.state.messages).find((c) => c.id === live.id)).toMatchObject({ state: "resolved", outcome: "snoozed", result: LATER_FLASH });
    expect(cards(h.hook.result.current.state.messages).filter((c) => c.card.kind === "snooze")).toHaveLength(0);
    // The person's turn never ends on nothing: the app's short line lands under it, no model block.
    const last = h.hook.result.current.state.messages.at(-1);
    expect(last?.kind === "notice" && last.text).toBe(CHAT.ok);
    expect(h.hook.result.current.state.messages.some((m) => m.kind === "model")).toBe(false);
    expect(h.explainer.calls).toHaveLength(0);
    expect(h.hook.result.current.state.calls).toBe(0);
    expect(h.hook.result.current.state.stream.kind).toBe("idle");
  });

  it("with the rule's card failed, the later form lands the snooze card live at zero calls; its primary defers through the bridge", async () => {
    const h = harness();
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    act(() => h.hook.result.current.controller.primary(live.id));
    h.control.settled = { step: live.step!, outcome: "did_not_change", state: { kind: "failed", error: "command_failed", step: null, batch: false } };
    h.holder.scan = { ...h.holder.scan };
    h.hook.rerender();
    await waitFor(() => expect(cards(h.hook.result.current.state.messages).find((c) => c.id === live.id)?.state).toBe("failed"));
    act(() => h.hook.result.current.controller.send("not now"));
    const snooze = cards(h.hook.result.current.state.messages).find((c) => c.card.kind === "snooze");
    expect(snooze).toBeDefined();
    expect(snooze?.card.ruleId).toBe(live.card.ruleId);
    expect(snooze?.live).toBe(true);
    expect(h.explainer.calls).toHaveLength(0);
    expect(h.hook.result.current.state.calls).toBe(0);
    act(() => h.hook.result.current.controller.primary(snooze!.id));
    expect(h.bridge.later).toHaveBeenCalledTimes(1);
    expect(cards(h.hook.result.current.state.messages).find((c) => c.id === snooze!.id)).toMatchObject({ state: "resolved", outcome: "snoozed", result: LATER_FLASH });
  });

  it("a later form while the show card watches (the owner's case) defers that card at once: snoozed, the bridge called, no call", async () => {
    const h = harness();
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    expect(live.card.kind).toBe("show");
    act(() => h.hook.result.current.controller.primary(live.id));
    h.control.watchingSince = "2026-10-16T10:00:00.000Z";
    h.holder.scan = { ...h.holder.scan };
    h.hook.rerender();
    await waitFor(() => expect(cards(h.hook.result.current.state.messages).find((c) => c.id === live.id)?.result).not.toBeNull());
    expect(cards(h.hook.result.current.state.messages).find((c) => c.id === live.id)?.state).toBe("working");
    act(() => h.hook.result.current.controller.send("not now"));
    expect(h.bridge.later).toHaveBeenCalledWith(live.step);
    const after = cards(h.hook.result.current.state.messages).find((c) => c.id === live.id);
    expect(after).toMatchObject({ state: "resolved", outcome: "snoozed", result: LATER_FLASH });
    expect(h.hook.result.current.state.working).toBeNull();
    expect(cards(h.hook.result.current.state.messages).filter((c) => c.card.kind === "snooze")).toHaveLength(0);
    expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "notice", text: CHAT.ok });
    expect(h.explainer.calls).toHaveLength(0);
    expect(h.hook.result.current.state.calls).toBe(0);
  });

  it("Cancel stops a show watcher, clears its activity and returns the same step to idle without advancing", async () => {
    const h = harness();
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    act(() => h.hook.result.current.controller.primary(live.id));
    h.control.watchingSince = "2026-10-16T10:00:00.000Z";
    h.holder.scan = { ...h.holder.scan };
    h.hook.rerender();
    await waitFor(() => expect(cards(h.hook.result.current.state.messages).find((c) => c.id === live.id)?.result).not.toBeNull());
    h.control.watchingSince = null;
    act(() => h.hook.result.current.controller.cancelWatch(live.id));
    expect(h.bridge.cancelShow).toHaveBeenCalledWith(live.step);
    const state = h.hook.result.current.state;
    expect(state.working).toBeNull();
    expect(state.live).toBe(live.id);
    expect(cards(state.messages).find((c) => c.id === live.id)).toMatchObject({ state: "idle", live: true, outcome: null, result: null });
    expect(state.announce.text).toBe(SHOW.cancelled);
    expect(h.hook.result.current.extras[live.id]).toBeUndefined();
    expect(h.bridge.later).not.toHaveBeenCalled();
    expect(h.explainer.calls).toHaveLength(0);
    act(() => h.hook.result.current.controller.primary(live.id));
    expect(h.bridge.run).toHaveBeenCalledTimes(2);
    expect(h.hook.result.current.state.working).toBe(live.id);
  });

  it("does not cancel a show card after the bridge has confirmed the setting changed", () => {
    const h = harness();
    const live = cards(h.hook.result.current.state.messages).find((c) => c.live)!;
    act(() => h.hook.result.current.controller.primary(live.id));
    vi.mocked(h.bridge.cancelShow).mockReturnValue(false);
    act(() => h.hook.result.current.controller.cancelWatch(live.id));
    expect(h.hook.result.current.state.working).toBe(live.id);
  });

  it("a later form with no card on screen answers the app's own line and never calls the model", () => {
    const accepted = Object.fromEntries(REPORT.findings.filter((f) => f.status === "fail").map((f) => [f.ruleId, "2026-10-01T10:00:00.000Z"]));
    const h = harness({}, true, { ...EMPTY_GUIDED_MEMORY, accepted });
    // The permission card is the one card open; it names no rule, so nothing can be put off.
    expect(cards(h.hook.result.current.state.messages).some((c) => (c.state === "idle" || c.state === "working") && c.card.ruleIds.length > 0)).toBe(false);
    act(() => h.hook.result.current.controller.send("later"));
    const last = h.hook.result.current.state.messages.at(-1);
    expect(last?.kind).toBe("notice");
    expect(last?.kind === "notice" && last.text).toBe(CHAT.laterNoCard);
    expect(last?.kind === "notice" && last.wayOut).toBeNull();
    expect(h.explainer.calls).toHaveLength(0);
    expect(h.hook.result.current.state.calls).toBe(0);
  });

  it("the near misses of the later forms are typed turns: one call each", async () => {
    const h = harness();
    act(() => h.hook.result.current.controller.send("later today?"));
    await waitFor(() => expect(h.hook.result.current.state.stream.kind).toBe("idle"));
    expect(h.explainer.calls).toHaveLength(1);
    act(() => h.hook.result.current.controller.send("not now but why"));
    await waitFor(() => expect(h.explainer.calls).toHaveLength(2));
  });
});

/* JOURNAL region (DESIGN-JOURNAL section 5): the "What did you check?" chip, the typed forms, the rows and the scope in the remote context. */
describe("useChat: the journal chip and the scope in the context", () => {
  // Keep both ends at local noon. Real-clock weeks can cross a DST midnight.
  const SCOPE_NOW = new Date(2026, 9, 28, 12);
  const WEEK = weekSeed(SCOPE_NOW);
  const GAPS = Object.values(COVERAGE.gaps).map((pair) => pair[0]);
  const bind = (entries: typeof WEEK) => bindJournalPort(fakeJournalPort({ read: vi.fn(async () => ({ entries, lines: entries.length, bytes: entries.length * 200 })) }));
  type App = Extract<ChatMessage, { kind: "app" }>;
  const scopeMessage = (messages: readonly ChatMessage[]): App | null => [...messages].reverse().find((m): m is App => m.kind === "app" && m.label === "scope") ?? null;
  /** The mount read settles, so the first turn's context carries the scope. */
  const settled = async () => {
    await act(async () => {
      await readScope();
    });
  };
  const FORMS = ["What did you check?", "what did you check", "what can't you see?", "How far did you check?", "tell me everything you did"];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(SCOPE_NOW);
    bind(WEEK);
    invalidateScope();
  });
  afterEach(() => {
    bindJournalPort(null);
    invalidateScope();
  });

  it("the chip makes no call and renders the lead, the five gap sentences, the hint and no machine text; then the scope row", async () => {
    const h = harness();
    act(() => h.hook.result.current.controller.chip("what_checked"));
    expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "person", source: "chip", text: JOURNAL.chip });
    await waitFor(() => expect(scopeMessage(h.hook.result.current.state.messages)).not.toBeNull());
    const message = scopeMessage(h.hook.result.current.state.messages)!;
    expect(message.headline).toBe(JOURNAL.lead);
    expect(message.body).toBeNull();
    expect(message.scope?.gaps).toEqual(GAPS);
    expect(message.scope?.hint).toBe(JOURNAL.exportHint);
    expect(message.scope?.lines[0]).toBe(JOURNAL.source);
    expect(message.scope?.lines[1]).toMatch(/^Last full check: .+\. I read 15 of 17 areas\.$/);
    // The fake watch state last checked on an earlier day, so its count is not today's and the line leaves it out.
    expect(message.scope?.lines).toContain("The menu bar watch ran 168 times in 8 days.");
    expect(message.scope?.lines).toContain("Fixed in Talos in the last 30 days: 1.");
    expect(message.scope?.lines).toContain("Fix attempts that did not hold: 2.");
    expect(message.scope?.lines).toContain("Your AI was asked 31 times: 24 by the watch, 7 in the chat, 0 about the check-up.");
    for (const text of [...(message.scope?.lines ?? []), ...(message.scope?.gaps ?? [])]) expect(text, text).not.toMatch(/\/|TL-MAC-|sig\.|probe\./);
    expect(h.explainer.calls).toHaveLength(0);
    expect(h.hook.result.current.state.calls).toBe(0);
    expect(h.hook.result.current.chips.map((c) => c.id)).toEqual(["whats_next", "check_again"]);
  });

  it("an empty journal gives the one empty line with no headline and reads it out, and the watch switched off keeps the past cycles on the off line", async () => {
    bind([]);
    invalidateScope();
    const empty = harness();
    act(() => empty.hook.result.current.controller.chip("what_checked"));
    await waitFor(() => expect(scopeMessage(empty.hook.result.current.state.messages)).not.toBeNull());
    expect(scopeMessage(empty.hook.result.current.state.messages)).toMatchObject({ headline: null, scope: { lines: [JOURNAL.empty], gaps: [], hint: null } });
    expect(empty.hook.result.current.state.announce.text).toBe(JOURNAL.empty);
    bind(WEEK);
    invalidateScope();
    const off = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { watch: fakeWatchState({ enabled: false, lastCheckAt: new Date().toISOString(), recentCount: 2 }) });
    act(() => off.hook.result.current.controller.chip("what_checked"));
    await waitFor(() => expect(scopeMessage(off.hook.result.current.state.messages)).not.toBeNull());
    const lines = scopeMessage(off.hook.result.current.state.messages)?.scope?.lines ?? [];
    expect(lines).toContain("The menu bar watch is off now. It ran 168 times in 8 days and saw 2 real changes today.");
    expect(lines.some((l) => l.startsWith("The menu bar watch ran"))).toBe(false);
    expect(empty.explainer.calls).toHaveLength(0);
    expect(off.explainer.calls).toHaveLength(0);
  });

  it("a scope read that fails answers the chip with the empty line and no call", async () => {
    // A page with no entries array makes buildScope throw, which readScope does not swallow.
    bindJournalPort(fakeJournalPort({ read: vi.fn(async () => ({ entries: null as unknown as typeof WEEK, lines: 0, bytes: 0 })) }));
    invalidateScope();
    const h = harness();
    await expect(readScope()).rejects.toThrow();
    act(() => h.hook.result.current.controller.chip("what_checked"));
    await waitFor(() => expect(scopeMessage(h.hook.result.current.state.messages)).not.toBeNull());
    expect(scopeMessage(h.hook.result.current.state.messages)).toMatchObject({ headline: null, scope: { lines: [JOURNAL.empty], gaps: [], hint: null } });
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("every typed form routes to the chip with no call, the chip row never exceeds four, and the chip label itself is the chip", async () => {
    for (const text of FORMS) {
      const h = harness();
      act(() => {
        expect(h.hook.result.current.controller.send(text)).toBe(true);
      });
      expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "person", text });
      await waitFor(() => expect(scopeMessage(h.hook.result.current.state.messages)).not.toBeNull());
      expect(scopeMessage(h.hook.result.current.state.messages)?.headline).toBe(JOURNAL.lead);
      expect(h.explainer.calls).toHaveLength(0);
      expect(h.hook.result.current.chips.length).toBeLessThanOrEqual(4);
      expect(h.hook.result.current.chips.map((c) => c.id)).toEqual(["whats_next", "check_again"]);
    }
    const h = harness();
    act(() => h.hook.result.current.controller.send("what did you check on the disk?"));
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    expect(scopeMessage(h.hook.result.current.state.messages)).toBeNull();
  });

  it("the gate: a typed turn on ChatGPT hands the port's chat the scope, and on this Mac the same context has no scope key", async () => {
    const remote = harness();
    await settled();
    act(() => remote.hook.result.current.controller.send("hello there"));
    await waitFor(() => expect(remote.explainer.calls).toHaveLength(1));
    const context = remote.explainer.calls[0]!.input.context;
    expect(context.scope).toEqual(scopeForModel(await readScope()));
    expect(context.scope?.watch?.cycles).toBe(168);
    expect(JSON.stringify(context.scope)).not.toMatch(/\/|sig\.|T\d\d:\d\d/);
    const local = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { provider: "apple" });
    await settled();
    act(() => local.hook.result.current.controller.send("hello there"));
    await waitFor(() => expect(local.explainer.calls).toHaveLength(1));
    expect("scope" in local.explainer.calls[0]!.input.context).toBe(false);
  });
});

/* The home tells the truth (the owner's report of 2026-10-20): "Do it now" on a put-off row and the list with everything set aside. */
describe("everything set aside", () => {
  const TO_FIX = ["TL-MAC-001", "TL-MAC-002", "TL-MAC-003", "TL-MAC-010", "TL-MAC-011", "TL-MAC-022", "TL-MAC-026", "TL-MAC-032"] as const;
  const ALL_PUT_OFF: GuidedMemory = { ...EMPTY_GUIDED_MEMORY, snoozed: Object.fromEntries(TO_FIX.map((id) => [id, "2099-01-01T00:00:00.000Z"])) };

  it("doNow lands the brought-back step's card live in the panel slot and returns true; false without a bridge path or while a card works", () => {
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { openingStep: false });
    expect(h.hook.result.current.controller.doNow?.("TL-MAC-001")).toBe(false);
    const disk = h.plan.steps.find((s) => s.id === "show:TL-MAC-001")!;
    const bringBack = vi.fn(() => disk);
    h.hook.rerender({ ...h.bridge, bringBack });
    let landed = false;
    act(() => {
      landed = h.hook.result.current.controller.doNow?.("TL-MAC-001") ?? false;
    });
    expect(landed).toBe(true);
    expect(bringBack).toHaveBeenCalledWith("TL-MAC-001");
    const live = h.hook.result.current.state.messages.find((m) => m.kind === "card" && m.id === h.hook.result.current.state.live);
    expect(live).toMatchObject({ kind: "card", slot: "panel", state: "idle", step: { id: "show:TL-MAC-001" } });
    // A card at work keeps the slot: nothing is brought back.
    const airdrop = h.plan.steps.find((s) => s.id === "fix:TL-MAC-032")!;
    act(() => h.hook.result.current.controller.promoteStep(airdrop.id));
    const card = h.hook.result.current.state.messages.find((m) => m.kind === "card" && m.step?.id === airdrop.id)!;
    act(() => h.hook.result.current.controller.primary(card.id));
    expect(h.hook.result.current.state.working).not.toBeNull();
    bringBack.mockClear();
    expect(h.hook.result.current.controller.doNow?.("TL-MAC-001")).toBe(false);
    expect(bringBack).not.toHaveBeenCalled();
  });

  it("doNow says the new count in the chat, so it agrees with the band after the opening's wait-on-you line", () => {
    const h = harness({}, true, ALL_PUT_OFF, ALL_PUT_OFF, { openingStep: false });
    h.control.memory = ALL_PUT_OFF;
    const disk = planFor(true).steps.find((s) => s.id === "show:TL-MAC-001")!;
    const { "TL-MAC-001": _dropped, ...rest } = ALL_PUT_OFF.snoozed;
    const bringBack = vi.fn(() => {
      h.control.memory = { ...ALL_PUT_OFF, snoozed: rest };
      return disk;
    });
    h.hook.rerender({ ...h.bridge, bringBack });
    act(() => {
      h.hook.result.current.controller.doNow?.("TL-MAC-001");
    });
    const bodies = h.hook.result.current.state.messages.filter((m) => m.kind === "app").map((m) => (m.kind === "app" ? m.body : null));
    expect(bodies.at(-1)).toBe(CHAT.lines.resultOne.replace("{headline}", "FileVault is off"));
  });

  it("Show me the list counts what waits on the person when everything is set aside, as the opening does", () => {
    const h = harness({}, true, ALL_PUT_OFF, ALL_PUT_OFF, { openingStep: false });
    h.control.memory = ALL_PUT_OFF;
    act(() => h.hook.result.current.controller.chip("show_list"));
    const bodies = h.hook.result.current.state.messages.filter((m) => m.kind === "app").map((m) => (m.kind === "app" ? m.body : null));
    expect(bodies).toContain(CHAT.lines.resultAside.replace("{n}", "10"));
    expect(bodies).not.toContain(CHAT.listEmpty);
  });
});

describe("useChat: local security memory", () => {
  const memories = (messages: readonly ChatMessage[]) => messages.filter((message): message is Extract<ChatMessage, { kind: "app" }> => message.kind === "app" && message.label === "memory");
  const saved = (): JournalPage => ({ entries: [{ v: 1, at: new Date(Date.now() - 1000).toISOString(), kind: "security_activity", activity: "scan_completed", source: "file_scan", outcome: "partial", scope: "downloads", itemsChecked: 3, skipped: 1 }], lines: 1, bytes: 200 });

  it("recalls saved evidence before a plan or model is available without starting work", async () => {
    const journal = fakeJournalPort({ read: vi.fn(async () => saved()) });
    const h = harness({}, false, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { journal });
    h.holder.scan = { kind: "idle", last: null };
    h.holder.availability = "model_not_ready";
    h.hook.rerender({ ...h.bridge, plan: null });
    act(() => { expect(h.hook.result.current.controller.send("What changed today?")).toBe(true); });
    await waitFor(() => expect(memories(h.hook.result.current.state.messages)).toHaveLength(1));
    const answer = memories(h.hook.result.current.state.messages)[0]!;
    expect(answer.memory?.items[0]).toMatchObject({ source: "files", coverage: "partial" });
    expect(answer.sourceLine).toContain("No scan, action or AI request");
    expect(h.explainer.calls).toHaveLength(0);
    expect(h.bridge.run).not.toHaveBeenCalled();
    expect(h.bridge.rescan).not.toHaveBeenCalled();
    expect(journal.read).toHaveBeenCalledOnce();
  });

  it("coalesces pending questions and discards replies retired by a clear", async () => {
    let release!: (page: JournalPage) => void;
    const pending = new Promise<JournalPage>(resolve => { release = resolve; });
    const journal = fakeJournalPort({ read: vi.fn().mockReturnValueOnce(pending).mockResolvedValue({ entries: [], lines: 0, bytes: 0 }) });
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { journal });
    act(() => {
      expect(h.hook.result.current.controller.send("What changed today?")).toBe(true);
      expect(h.hook.result.current.controller.send("What changed today?")).toBe(false);
    });
    await waitFor(() => expect(journal.read).toHaveBeenCalledOnce());
    expect(h.hook.result.current.state.memoryReading).toBe(true);
    act(() => notifyJournalChanged(journal, true));
    expect(h.hook.result.current.state.memoryReading).toBe(false);
    act(() => { expect(h.hook.result.current.controller.send("What changed today?")).toBe(true); });
    await waitFor(() => expect(memories(h.hook.result.current.state.messages)).toHaveLength(1));
    expect(memories(h.hook.result.current.state.messages)[0]!.memory?.items).toEqual([]);
    await act(async () => { release(saved()); await pending; });
    expect(memories(h.hook.result.current.state.messages)).toHaveLength(1);
    expect(memories(h.hook.result.current.state.messages)[0]!.memory?.items).toEqual([]);
  });

  it("removes displayed and cached recall when the activity log is cleared", async () => {
    const journal = fakeJournalPort({ read: vi.fn(async () => saved()) });
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { journal });
    act(() => { h.hook.result.current.controller.send("What changed today?"); });
    await waitFor(() => expect(memories(h.hook.result.current.state.messages)).toHaveLength(1));
    h.bridge.transcript.write(h.plan.reportId, h.hook.result.current.state);
    act(() => notifyJournalChanged(journal, true));
    expect(memories(h.hook.result.current.state.messages)).toHaveLength(0);
    expect(memories(h.bridge.transcript.read(h.plan.reportId)?.messages ?? [])).toHaveLength(0);
  });

  it("hides evidence from a replaced journal and ignores its late reply", async () => {
    let release!: (page: JournalPage) => void;
    const pending = new Promise<JournalPage>(resolve => { release = resolve; });
    const journal = fakeJournalPort({ read: vi.fn().mockResolvedValueOnce(saved()).mockReturnValue(pending) });
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { journal });
    act(() => { h.hook.result.current.controller.send("What changed today?"); });
    await waitFor(() => expect(memories(h.hook.result.current.state.messages)).toHaveLength(1));
    h.bridge.transcript.write(h.plan.reportId, h.hook.result.current.state);
    act(() => { h.hook.result.current.controller.send("Show recent file activity"); });
    await waitFor(() => expect(journal.read).toHaveBeenCalledTimes(2));
    Object.assign(h.adapters, { journal: fakeJournalPort() });
    h.hook.rerender();
    expect(memories(h.hook.result.current.state.messages)).toHaveLength(0);
    expect(memories(h.bridge.transcript.read(h.plan.reportId)?.messages ?? [])).toHaveLength(0);
    await act(async () => { release(saved()); await pending; });
    expect(memories(h.hook.result.current.state.messages)).toHaveLength(0);
  });

  it("keeps both the recall query and its evidence outside a later cloud history", async () => {
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { journal: fakeJournalPort({ read: async () => saved() }) });
    act(() => { h.hook.result.current.controller.send("search security history for privateproject"); });
    await waitFor(() => expect(memories(h.hook.result.current.state.messages)).toHaveLength(1));
    act(() => { h.hook.result.current.controller.send("What should I fix first today?"); });
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    expect(h.explainer.calls[0]!.input.history).toEqual([]);
    expect(JSON.stringify(h.explainer.calls[0]!.input)).not.toContain("privateproject");
  });

  it("keeps repeated completed recall within three exchanges", async () => {
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { journal: fakeJournalPort({ read: async () => saved() }) });
    for (let index = 0; index < 8; index += 1) {
      act(() => { expect(h.hook.result.current.controller.send("What changed today?")).toBe(true); });
      await waitFor(() => expect(h.hook.result.current.state.memoryReading).toBe(false));
    }
    expect(memories(h.hook.result.current.state.messages)).toHaveLength(3);
    expect(h.hook.result.current.state.messages.filter(message => message.kind === "person" && message.memoryRequestId !== undefined)).toHaveLength(3);
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("does not send earlier local recall after switching to a remote provider", async () => {
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { provider: "apple", journal: fakeJournalPort({ read: async () => saved() }) });
    act(() => { h.hook.result.current.controller.send("search security history for privateproject"); });
    await waitFor(() => expect(memories(h.hook.result.current.state.messages)).toHaveLength(1));
    h.holder.provider = "chatgpt";
    h.hook.rerender();
    act(() => { h.hook.result.current.controller.send("What should I fix first today?"); });
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    expect(h.explainer.calls[0]!.input.history).toEqual([]);
    expect(JSON.stringify(h.explainer.calls[0]!.input)).not.toContain("privateproject");
  });

  it("opens a local email review without a plan or model call", () => {
    const h = harness();
    h.hook.rerender({ ...h.bridge, plan: null });
    act(() => { expect(h.hook.result.current.controller.send("Check an email")).toBe(true); });
    expect(h.hook.result.current.state.messages.at(-1)).toMatchObject({ kind: "person", source: "chip", text: "Check an email" });
    expect(h.explainer.calls).toHaveLength(0);
    expect(h.hook.result.current.state.calls).toBe(0);
  });
});

describe("useChat: local protection status", () => {
  const answers = (messages: readonly ChatMessage[]) => messages.filter((m): m is Extract<ChatMessage, { kind: "app" }> => m.kind === "app" && m.headline === "Protection status");

  it.each(["report", "provider", "protection", "advisories"] as const)("drops an old status read after a %s change and accepts a fresh request", async change => {
    const protection = new DemoProtection();
    const saved = await protection.status();
    let release!: (value: typeof saved) => void;
    const oldRead = new Promise<typeof saved>(resolve => { release = resolve; });
    const status = vi.spyOn(protection, "status").mockReturnValueOnce(oldRead);
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { protection });
    act(() => { expect(h.hook.result.current.controller.send("Protection status")).toBe(true); });
    await waitFor(() => expect(status).toHaveBeenCalledTimes(1));
    if (change === "provider") {
      h.holder.provider = "claude_plan";
      h.hook.rerender();
    } else if (change === "report") {
      h.hook.rerender({ ...h.bridge, plan: { ...h.plan, reportId: "new-status-owner" } });
    } else {
      Object.assign(h.adapters, change === "protection" ? { protection: new DemoProtection() } : { advisories: new DemoAdvisories() });
      h.hook.rerender();
    }
    act(() => { expect(h.hook.result.current.controller.send("Protection status")).toBe(true); });
    await waitFor(() => expect(answers(h.hook.result.current.state.messages)).toHaveLength(1));
    await act(async () => { release(saved); await oldRead; });
    expect(answers(h.hook.result.current.state.messages)).toHaveLength(1);
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("uses the latest Watch state when another saved-status reader finishes later", async () => {
    const protection = new DemoProtection();
    const saved = await protection.status();
    let release!: (value: typeof saved) => void;
    const pending = new Promise<typeof saved>(resolve => { release = resolve; });
    const status = vi.spyOn(protection, "status").mockReturnValueOnce(pending);
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { protection });
    act(() => { h.hook.result.current.controller.send("Protection status"); });
    await waitFor(() => expect(status).toHaveBeenCalledOnce());
    h.holder.watch = fakeWatchState({ enabled: false, items: [ACT_ITEM] });
    h.hook.rerender();
    await act(async () => { release(saved); await pending; });
    await waitFor(() => expect(answers(h.hook.result.current.state.messages)).toHaveLength(1));
    const body = answers(h.hook.result.current.state.messages)[0]!.body!;
    expect(body).toContain("Settings watch: off. Saved results: 1 change to review");
    expect(body).not.toContain("Settings watch: on;");
    expect(h.explainer.calls).toHaveLength(0);
    expect(status).toHaveBeenCalledOnce();
  });

  it("uses the evaluated result during presentation and keeps the saved result during a rescan", async () => {
    const h = harness();
    h.holder.scan = { kind: "presenting", report: REPORT, state: DEV_MACHINE, revealed: 0, phase: "areas", previous: null };
    h.hook.rerender();
    act(() => { h.hook.result.current.controller.send("Protection status"); });
    await waitFor(() => expect(answers(h.hook.result.current.state.messages)).toHaveLength(1));
    expect(answers(h.hook.result.current.state.messages)[0]!.body).toContain(`Mac settings: ${REPORT.score.counts.fail} failing`);
    const previous = { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF } as const;
    h.holder.scan = { kind: "evaluating", state: DEV_MACHINE, previous };
    h.hook.rerender();
    await act(async () => { await Promise.resolve(); });
    act(() => { h.hook.result.current.controller.send("Protection status"); });
    await waitFor(() => expect(answers(h.hook.result.current.state.messages)).toHaveLength(2));
    expect(answers(h.hook.result.current.state.messages)[1]!.body).toContain(`Mac settings: ${REPORT.score.counts.fail} failing`);
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("combines saved gaps without a model, scan, research refresh or response action", async () => {
    const protection = new DemoProtection("detected", "gap");
    const advisories = new DemoAdvisories("partial", "failed");
    const scans = vi.spyOn(protection, "scan");
    const moves = vi.spyOn(protection, "act");
    const updates = vi.spyOn(protection, "update");
    const softwareScans = vi.spyOn(advisories, "scan");
    const research = vi.spyOn(advisories, "research");
    const h = harness({}, true, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { protection, advisories });
    h.holder.availability = "model_not_ready";
    h.hook.rerender();
    act(() => { expect(h.hook.result.current.controller.send("Protection status")).toBe(true); });
    await waitFor(() => expect(answers(h.hook.result.current.state.messages)).toHaveLength(1));
    const body = answers(h.hook.result.current.state.messages)[0]!.body!;
    expect(body).toContain("0 non-test signature matches to review, 1 scanner test file");
    expect(body).toContain("coverage is incomplete");
    expect(body).toContain("Coverage is incomplete");
    expect(body).toContain("Needs refresh");
    expect(body).toContain("Latest attempt failed");
    expect(body).not.toContain("/Users/");
    expect(h.explainer.calls).toHaveLength(0);
    for (const action of [scans, moves, updates, softwareScans, research, h.bridge.run, h.bridge.rescan]) expect(action).not.toHaveBeenCalled();
  });

  it("answers before a check-up exists and distinguishes locked features from missing evidence", async () => {
    const protection = new DemoProtection();
    const status = vi.spyOn(protection, "status");
    const h = harness({}, false, EMPTY_GUIDED_MEMORY, EMPTY_GUIDED_MEMORY, { protection });
    h.holder.scan = { kind: "idle", last: null };
    h.holder.availability = "model_not_ready";
    h.hook.rerender({ ...h.bridge, plan: null });
    act(() => { expect(h.hook.result.current.controller.send("am I protected?")).toBe(true); });
    await waitFor(() => expect(answers(h.hook.result.current.state.messages)).toHaveLength(1));
    expect(answers(h.hook.result.current.state.messages)[0]!.body).toContain("no check-up result yet");
    expect(answers(h.hook.result.current.state.messages)[0]!.body).toContain("require the full version");
    expect(status).not.toHaveBeenCalled();
    expect(h.explainer.calls).toHaveLength(0);
  });

  it("keeps the local answer out of a later cloud conversation", async () => {
    const h = harness();
    act(() => { h.hook.result.current.controller.send("Protection status"); });
    await waitFor(() => expect(answers(h.hook.result.current.state.messages)).toHaveLength(1));
    act(() => { h.hook.result.current.controller.send("What should I fix first today?"); });
    await waitFor(() => expect(h.explainer.calls).toHaveLength(1));
    expect(h.explainer.calls[0]!.input.history).toEqual([]);
  });
});
