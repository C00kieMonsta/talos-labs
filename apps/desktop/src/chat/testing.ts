import type { Allowed, ChatCall, ChatResult, DailyReading, ExplainOptions, ExplainerFailure, ExplainerPort, ExplainerProfile, ExplainerResult, GuidedMemory, GuidedPlan, GuidedStep, RuleId, ScanReport, SignalId, WatchItem } from "@talos/core";
import { BATCH_MACHINE, DEV_MACHINE, EMPTY_GUIDED_MEMORY, MACOS_CATALOG, buildAllowed, buildGuidedPlan, evaluate } from "@talos/core";
import { createElement } from "react";
import type { ReactElement } from "react";
import { vi } from "vitest";
import { noExplainer } from "../app/testing";
import type { ChatBridge, ChatSettled, GuidedPhase } from "../guided/state";
import { ruleIdsOf } from "../guided/plan";
import { ChatScreen } from "./ChatScreen";
import { useChat } from "./useChat";
import type { ChatAction, ChatState } from "./state";
import { initialChatState, reduce } from "./state";
import { createChatStore } from "./store";

/** Fixtures for the chat tests: the dev-machine plan, a scripted chat port, and a reducer runner. */

export const NOW = "2026-10-16T10:00:00.000Z";
export const AT = Date.parse(NOW);
export const PROFILE: ExplainerProfile = { role: "individual", technical: "low", handlesClientData: false, laptopLeavesHome: true };
export const REPORT: ScanReport = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" });

export function planFor(licensed: boolean, memory: GuidedMemory = EMPTY_GUIDED_MEMORY): GuidedPlan {
  return buildGuidedPlan(REPORT, { licensed }, PROFILE, memory, NOW);
}

export function allowedFor(plan: GuidedPlan, licensed: boolean, done: readonly string[] = [], watchItems: readonly SignalId[] = []): Allowed {
  return buildAllowed({ plan, report: REPORT, gate: { licensed }, scanReady: true, watchEnabled: true, memory: EMPTY_GUIDED_MEMORY, doneStepIds: done, watchItems });
}

/** The dev machine with the screen saver at an hour and .ssh open to others: the one fixture whose plan has a batch. */
export const BATCH_REPORT: ScanReport = evaluate(BATCH_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" });

/** Licensed with the low profile, the plan starts with batch [TL-MAC-013, TL-MAC-032] and then the dev machine's show steps. */
export function planForBatch(licensed: boolean, memory: GuidedMemory = EMPTY_GUIDED_MEMORY, profile: ExplainerProfile = PROFILE): GuidedPlan {
  return buildGuidedPlan(BATCH_REPORT, { licensed }, profile, memory, NOW);
}

export function allowedForBatch(plan: GuidedPlan, licensed: boolean, done: readonly string[] = [], watchItems: readonly SignalId[] = []): Allowed {
  return buildAllowed({ plan, report: BATCH_REPORT, gate: { licensed }, scanReady: true, watchEnabled: true, memory: EMPTY_GUIDED_MEMORY, doneStepIds: done, watchItems });
}

/** The steps a card can be drawn from: batch, fix, show and permission; the paywall is drawn as the result card's lock rows. */
export function undoneOf(plan: GuidedPlan, done: readonly string[] = []): GuidedStep[] {
  return plan.steps.filter((s) => s.kind !== "paywall" && !done.includes(s.id));
}

export function stepById(plan: GuidedPlan, id: string): GuidedStep {
  const step = plan.steps.find((s) => s.id === id);
  if (step === undefined) throw new Error(`no step ${id}`);
  return step;
}

export const ACT_ITEM: WatchItem = {
  signalId: "sig.persistence_new",
  kind: "persistence",
  severity: "critical",
  points: 10,
  change: "appeared",
  changedAt: "2026-10-16T13:32:00.000Z",
  gated: false,
  snoozedUntil: null,
  hasStartupEntry: true,
  isListener: false,
  actionIds: [],
  modelSentence: null,
  modelProvider: null,
};

/** A calm reading on the third quiet day: what the opening's first line draws. */
export const READING: DailyReading = { kind: "calm", word: "Calm.", clause: "Day 3 of nothing changed.", held: "27 of 31 checks held.", scoreLine: "72, Fair.", moveLine: null, fogLine: null, showMe: null, streak: 3, dayRows: [] };

export function openedAction(plan: GuidedPlan, overrides: Partial<Extract<ChatAction, { type: "opened" }>> = {}): ChatAction {
  return { type: "opened", at: AT, plan, undone: undoneOf(plan), diff: null, same: false, brief: null, provider: "chatgpt", reading: null, licensedMeta: null, reminders: [], resultSeed: null, ...overrides };
}

/** Folds the actions over the initial state. */
export function run(actions: readonly ChatAction[], provider: ChatState["provider"] = "chatgpt"): ChatState {
  return actions.reduce(reduce, initialChatState(provider));
}

export const REPLY: ChatResult = { reply: "The disk matters because a lost bag means lost photos.", relatedRuleIds: [], outsideScope: false, intents: [], locked: [] };

export interface ScriptedChat {
  /** The partials to stream before settling, whole replies so far. */
  readonly partials?: readonly string[];
  readonly result?: ExplainerResult<ChatResult>;
  /** Resolve only when `settle` is called from the test. */
  readonly hold?: boolean;
  /** Fail with this reason after `failAfter` partials. */
  readonly fail?: ExplainerFailure;
  readonly failAfter?: number;
  /** One outcome per call in order, the last one repeating; it overrides `result` and `fail` (the busy-then-resend cases). */
  readonly results?: readonly ExplainerResult<ChatResult>[];
}

/** An ExplainerPort whose chat follows a script and records every call; nothing else answers. */
export function scriptedExplainer(script: ScriptedChat = {}) {
  const calls: ChatCall[] = [];
  let release: (() => void) | null = null;
  const handle: { onPartial: ((partial: Partial<ChatResult>) => void) | null } = { onPartial: null };
  const port: ExplainerPort = {
    ...noExplainer,
    id: "chatgpt",
    availability: async () => "available",
    async chat(call: ChatCall, options?: ExplainOptions<ChatResult>): Promise<ExplainerResult<ChatResult>> {
      calls.push(call);
      handle.onPartial = options?.onPartial ?? null;
      if (script.results !== undefined && script.results.length > 0) {
        await Promise.resolve();
        if (options?.signal?.aborted === true) return { ok: false, reason: "cancelled" };
        return script.results[Math.min(calls.length, script.results.length) - 1]!;
      }
      const partials = script.partials ?? [];
      for (const [index, reply] of partials.entries()) {
        if (script.fail !== undefined && index === (script.failAfter ?? 0)) return { ok: false, reason: script.fail };
        if (options?.signal?.aborted === true) return { ok: false, reason: "cancelled" };
        options?.onPartial?.({ reply });
        await Promise.resolve();
      }
      if (script.fail !== undefined && partials.length <= (script.failAfter ?? 0)) return { ok: false, reason: script.fail };
      if (script.hold === true) await new Promise<void>((resolve) => (release = resolve));
      if (options?.signal?.aborted === true) return { ok: false, reason: "cancelled" };
      return script.result ?? { ok: true, value: REPLY };
    },
  };
  return {
    port,
    calls,
    settle: () => release?.(),
    /** The running call's onPartial, for tests that feed partials by hand. */
    get onPartial() {
      return handle.onPartial;
    },
  };
}

/**
 * A ChatBridge over a fixed plan: every mutation is a vi.fn, `settled` is what settle() answers next, `done` the settled step
 * ids, `fixed` the rules fixed so far. `rebuild()` builds a fresh object the way useGuided does per phase, sharing the
 * transcript and the same vi.fn instances; `rescan` clears the transcript as the real bridge does.
 */
export function fakeBridge(plan: GuidedPlan, overrides: Partial<ChatBridge> = {}) {
  const control = { settled: null as ChatSettled | null, done: [] as string[], fixed: [] as RuleId[], watchingSince: null as string | null, memory: EMPTY_GUIDED_MEMORY as GuidedMemory, rebuild: () => bridge };
  const transcript = createChatStore();
  const undone = () => plan.steps.filter((s) => s.kind !== "paywall" && !control.done.includes(s.id));
  const fns = {
    endPlan: vi.fn(() => plan),
    memory: vi.fn(() => control.memory),
    run: vi.fn(),
    checkAgain: vi.fn(async () => null),
    settle: vi.fn(() => {
      const s = control.settled;
      control.settled = null;
      return s;
    }),
    observeShow: vi.fn(() => null),
    cancelShow: vi.fn(() => true),
    // Writes the week's snooze, as the real bridge does, so the closing counts the step as put off.
    later: vi.fn((step: GuidedStep): readonly RuleId[] => {
      const snoozed = { ...control.memory.snoozed };
      for (const id of ruleIdsOf(step)) snoozed[id] = "2099-01-01T00:00:00.000Z";
      control.memory = { ...control.memory, snoozed };
      return [];
    }),
    remind: vi.fn(),
    remindRules: vi.fn(),
    accept: vi.fn(),
    // The 026 question's No is a 30 day snooze in the real bridge.
    answerNo: vi.fn((step: GuidedStep) => {
      const snoozed = { ...control.memory.snoozed };
      for (const id of ruleIdsOf(step)) snoozed[id] = "2099-01-01T00:00:00.000Z";
      control.memory = { ...control.memory, snoozed };
    }),
    leaveAlone: vi.fn(),
    unlock: vi.fn(() => []),
    setWalking: vi.fn(),
    rescan: vi.fn(() => transcript.clear()),
    markPermissionAsked: vi.fn(),
    reopen: vi.fn(),
  };
  const make = (): ChatBridge => ({
    plan,
    diff: null,
    active: null,
    walking: false,
    get fixed() {
      return [...control.fixed];
    },
    leftAlone: [],
    get doneStepIds() {
      return control.done;
    },
    permission: "not_determined",
    undone,
    nextUndone: () => undone()[0] ?? null,
    atEnd: () => undone().length === 0,
    watchingSince: () => control.watchingSince,
    reminders: [],
    transcript,
    ...fns,
    ...overrides,
  });
  const bridge = make();
  control.rebuild = make;
  return { bridge, control };
}

/** The hook over the bridge and the phase, then the pane: the chat as the home draws it, without the panel. */
function ChatOnly({ bridge, phase }: { bridge: ChatBridge; phase: GuidedPhase }): ReactElement {
  const chat = useChat(bridge, phase.kind);
  return createElement(ChatScreen, { chat });
}

/** The element a test renders under its own providers. */
export function renderChat(bridge: ChatBridge, phase: GuidedPhase): ReactElement {
  return createElement(ChatOnly, { bridge, phase });
}
