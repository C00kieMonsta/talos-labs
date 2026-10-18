import { useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { ActivityEvent, AiAvailability, Allowed, CheckupInput, ExplainerFailure, ExplainerPort, ModelScope, RuleId, WatchState } from "@talos/core";
import { MACOS_CATALOG, askWhyQuestion, buildAllowed, scopeForModel, toExplainerContext } from "@talos/core";
import { subscribeJournal } from "../journal/record";
import { readScope } from "../journal/scope";
import type { Adapters } from "../adapters";
import { useApp } from "../app/context";
import { watchActive } from "../app/gate";
import { motionOff } from "../app/motion";
import { useDaily } from "../daily/useDaily";
import { useConnect } from "../scan/ai-connect";
import { limitReprobeMs } from "../scan/useAiAvailability";
import { lastReport } from "../scan/machine";
import { useBrief } from "../scan/useBrief";
import type { BriefView } from "../scan/useBrief";
import type { ScanController } from "../scan/useScan";
import { useFishyController } from "../guided/fishy/controller";
import { ACTIVITY, CHAT, FISHY, SHOW, WATCH } from "../guided/copy";
import type { ChatBridge } from "../guided/state";
import { STALE_AFTER_MS, autoAdvanceMs, paced } from "../guided/timing";
import { useWatchController } from "../watch/watch-controller";
import { useWatchActivity } from "../activity/useActivity";
import { chatActivityRow } from "./ChatActivity";
import type { Chip } from "./chips";
import { chipsFor } from "./chips";
import { createChatController } from "./controller";
import type { ChatController } from "./controller";
import { ChatDraftContext } from "./draft";
import type { ActivityExtras } from "./handlers";
import { openingStep } from "./reduce";
import { CHAT_ROUTE } from "./routes";
import { seedForStep, severityOf, watchCard } from "./cards";
import { ruleIdsOf } from "../guided/plan";
import type { ExplainerProvider, ExplainerSettings } from "../settings";
import type { ChatState } from "./state";
import { initialChatState, reduce } from "./state";

/** The still-waiting line after this long with no partial. */
export const CHAT_STILL_WAITING_MS = 8000;
/** Partials are applied at most this often; the reduced-motion step is four hundred. */
export const CHAT_PARTIAL_MS = 80;
export const CHAT_REDUCED_PARTIAL_MS = 400;
/** "Check now" with no watch:state answer: the row reads "couldn't check". Also the round's fallback: this long after its last row it is rated from the state on hand. */
export const CHAT_WATCH_CHECK_MS = 20_000;
/** A turn the provider answered busy is sent again after this long; the port says busy only with a holder and a waiter ahead, so the re-send may find them still there. */
export const CHAT_BUSY_RETRY_MS = 1500;
/** The re-send is never instant, whatever the pace: a provider that just said busy is not asked again in the same tick. */
export const CHAT_BUSY_RETRY_FLOOR_MS = 200;

/** A round the chat shows: the cycle its rows run in (the tap's until the first row), its rows so far, the once-per-round refusal, the fallback timer. */
interface OpenRound {
  cycleAt: number;
  readonly rows: Map<string, ActivityEvent>;
  refused: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

/** The state line of a rated round and the watch card for an act (DESIGN-AGENT 2b); null card otherwise. */
export function roundRating(watch: WatchState | null): { line: string; item: WatchState["items"][number] | null } {
  const rating = watch?.rating ?? "calm";
  const items = watch?.items ?? [];
  if (rating === "act_now") return { line: ACTIVITY.investigate.act, item: items[0] ?? null };
  if (rating === "keep_an_eye") return { line: items.length <= 1 ? ACTIVITY.investigate.lookOne : ACTIVITY.investigate.look.replace("{n}", String(items.length)), item: null };
  return { line: ACTIVITY.investigate.calm, item: null };
}

const STATE_FAILURES: readonly ExplainerFailure[] = ["needs_sign_in", "limit_reached", "provider_unavailable"];

/** The resident chat process (ExplainerPort.warm, reset, off): fire-and-forget, errors swallowed, a port without the method left alone. */
function chatProcess(adapters: Adapters, explainer: ExplainerSettings, call: (port: ExplainerPort) => Promise<void> | undefined): void {
  void adapters.createExplainer(explainer).then(call).catch(() => undefined);
}

/* AI presence region (DESIGN-AI-PRESENCE moments 1, 3, 4): the readings as the chat's model blocks, and the person's turn winning over a brief. */

/** The reading as the opening's brief slot: text and provider, or null when nothing is ready. */
function briefOf(view: BriefView): { key: string; text: string; provider: ExplainerProvider } | null {
  return view.kind === "ready" && view.value.summary !== null ? { key: view.key, text: view.value.summary, provider: view.provider } : null;
}

/** The port with chat run through scan.withPersonRequest, so a running brief is stopped first and no brief starts meanwhile. */
function personFirst(port: ExplainerPort, scan: Pick<ScanController, "withPersonRequest">): ExplainerPort {
  return new Proxy(port, {
    get(target, key) {
      if (key === "chat") return (call: Parameters<ExplainerPort["chat"]>[0], options?: Parameters<ExplainerPort["chat"]>[1]) => scan.withPersonRequest(() => target.chat(call, options));
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/** The AI switch went off, or Disconnect: the resident chat process ends. The switch may be off already, so the port is built as if on. */
export function chatProcessOff(adapters: Adapters, explainer: ExplainerSettings): void {
  chatProcess(adapters, { ...explainer, aiEnabled: true }, (port) => port.off?.());
}

export interface UseChat {
  readonly state: ChatState;
  readonly chips: readonly Chip[];
  readonly controller: ChatController;
  /** A model turn runs: the spiral breathes and the explain disclosure refuses. */
  readonly busy: boolean;
  readonly extras: ActivityExtras;
  /** Bumped when the log must scroll whatever the position (the watch's act-now). */
  readonly forced: number;
  /** Bumped when the walk's timer promoted the next card, so focus can follow it. */
  readonly promoted: number;
  /** The round message a second "Look into this" points at; the screen scrolls to it and focuses its headline. */
  readonly scrolledTo: { readonly id: string; readonly seq: number } | null;
  readonly reducedMotion: boolean;
  /** The transcript on screen is the restored one, untouched since the mount: its cards skip the arrival fade. */
  readonly restored: boolean;
  /** The composer crossed sixty characters left: the status element says so once. */
  nearLimit(left: number): void;
}

/** The chat over the bridge (docs/DESIGN-CHAT-UI.md section 4): the reducer, the timers, the derivations and the subscriptions. */
export function useChat(bridge: ChatBridge): UseChat {
  const { adapters, settings, scan, ai, gate, router, guidedMemory } = useApp();
  const watch = useWatchController();
  const fishy = useFishyController();
  const connect = useConnect();
  const { draft, consume } = useContext(ChatDraftContext);
  const reducedMotion = motionOff();
  // The daily reading is the opening's first line (DESIGN-DAILY section 3); the history loads after the mount.
  const { reading } = useDaily();
  const readingRef = useRef(reading);
  readingRef.current = reading;
  // The plan reading is the opening's model block and the end reading the end message's; both may land after their message.
  const planBrief = useBrief("plan");
  const planBriefRef = useRef(planBrief);
  planBriefRef.current = planBrief;
  const endBrief = useBrief("end");
  // The transcript written before a detour (Details, a finding, Settings, Step by step) is the initial state; a new report or a provider switch starts empty.
  const [restored] = useState(() => {
    if (bridge.plan === null) return null;
    const s = bridge.transcript.read(bridge.plan.reportId);
    return s !== null && s.provider === settings.explainer.provider ? s : null;
  });
  const [state, dispatch] = useReducer(reduce, restored ?? initialChatState(settings.explainer.provider));
  const [extras, setExtras] = useState<ActivityExtras>({});
  const [forced, setForced] = useState(0);
  const [promoted, setPromoted] = useState(0);
  const [scrolledTo, setScrolledTo] = useState<{ id: string; seq: number } | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const live = useRef({ bridge, settings, scan, ai, gate, router, guidedMemory, watch, fishy, connect, adapters });
  live.current = { bridge, settings, scan, ai, gate, router, guidedMemory, watch, fishy, connect, adapters };
  // The bridge object is rebuilt per phase, so the controller reads the live one on every call.
  const liveBridge = useMemo(() => new Proxy({} as ChatBridge, { get: (_, key) => Reflect.get(live.current.bridge, key) }), []);
  const abort = useRef<AbortController | null>(null);
  const partial = useRef<{ turnId: string; text: string; timer: ReturnType<typeof setTimeout> | null; lastAt: number }>({ turnId: "", text: "", timer: null, lastAt: 0 });
  const pendingCheck = useRef<{ cardId: string; timer: ReturnType<typeof setTimeout>; sawChecking: boolean } | null>(null);
  const walkTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The rounds on screen and unrated, by id; a watch:activity payload for any other round is dropped (DESIGN-AGENT section 5).
  const rounds = useRef(new Map<string, OpenRound>());
  const noticed = useRef<string | null>(null);

  // JOURNAL region (DESIGN-JOURNAL section 5): the model scope for a remote chat turn, read at mount and after every desktop append.
  const scopeRef = useRef<ModelScope | null>(null);
  const loadScope = useCallback(() => {
    void readScope()
      .then((doc) => {
        scopeRef.current = scopeForModel(doc);
      })
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    loadScope();
    return subscribeJournal(loadScope);
  }, [loadScope]);

  // The switch, the licence and the published state all agree before the chat reaches the watch port (section 11 point 11).
  const watchActiveNow = useCallback((): boolean => {
    const w = live.current.watch.state;
    return watchActive(live.current.settings, live.current.gate) && w !== null && w.enabled && w.licensed;
  }, []);

  const allowed = useCallback((): Allowed => {
    const { bridge: b, scan: s, gate: g, settings: st, guidedMemory: m } = live.current;
    const report = lastReport(s.scan);
    const plan = b.plan;
    if (plan === null || report === null) return { fix: [], batch: [], show: [], explain: [], details: [], snooze: [], accept: [], investigate: [], remind: [], whatIf: [], kinds: [], accepted: [], snoozed: [] };
    const w = live.current.watch.state;
    const watchItems = (w?.items ?? []).map((item) => item.signalId);
    return buildAllowed({ plan, report, gate: { freeFixes: plan.freeFixes, licensed: g.licensed }, scanReady: s.scan.kind === "ready", watchEnabled: watchActive(st, g) && w !== null && w.enabled && w.licensed, memory: m, doneStepIds: b.doneStepIds, watchItems, ...(w === null ? {} : { watchEveryMinutes: w.everyMinutes }) });
  }, []);

  const setRow = useCallback((cardId: string, row: ActivityEvent) => {
    setExtras((prev) => {
      const rows = prev[cardId] ?? [];
      const index = rows.findIndex((r) => r.id === row.id);
      const next = index === -1 ? [...rows, row] : rows.map((r, i) => (i === index ? { ...row, at: r.at } : r));
      return { ...prev, [cardId]: next };
    });
  }, []);

  /** The round ends: the line from the watch state, the act card when the item is live, and the act-now notice is not repeated for it. */
  const rateRound = useCallback(
    (roundId: string) => {
      const round = rounds.current.get(roundId);
      if (round === undefined) return;
      if (round.timer !== null) clearTimeout(round.timer);
      rounds.current.delete(roundId);
      const w = live.current.watch.state;
      const { line, item } = roundRating(w);
      if (item !== null) noticed.current = `${item.signalId}:${item.changedAt ?? ""}`;
      const card = item === null ? null : { ...watchCard(item), noticedAt: item.changedAt ?? w?.lastCheckAt ?? null };
      dispatch({ type: "round_rated", at: Date.now(), roundId, line, card });
    },
    [],
  );
  /** Rated once every row settled and the watch published a later cycle than the tap's. */
  const rateSettled = useCallback(() => {
    const cycle = live.current.watch.state?.cycleIndex ?? 0;
    for (const [roundId, round] of rounds.current) {
      const settled = round.rows.size > 0 && [...round.rows.values()].every((r) => r.status !== "running");
      if (settled && cycle > round.cycleAt) rateRound(roundId);
    }
  }, [rateRound]);
  const clearRounds = useCallback(() => {
    for (const round of rounds.current.values()) if (round.timer !== null) clearTimeout(round.timer);
    rounds.current.clear();
  }, []);
  /** A round registered with no rows yet: the fallback timer rates it from the state on hand if no row ever lands. */
  const openRoundEntry = useCallback((roundId: string): OpenRound => ({ cycleAt: live.current.watch.state?.cycleIndex ?? 0, rows: new Map(), refused: false, timer: setTimeout(() => rateRound(roundId), paced(CHAT_WATCH_CHECK_MS)) }), [rateRound]);
  // A round unrated when the person left (Details, Settings, Step by step) is registered again, so late rows land and the fallback rates it.
  const restoredRounds = useRef(false);
  useEffect(() => {
    if (restored === null || restoredRounds.current) return;
    restoredRounds.current = true;
    for (const m of restored.messages) {
      if (m.kind === "app" && m.round !== null && m.round.state === null && !rounds.current.has(m.round.roundId)) rounds.current.set(m.round.roundId, openRoundEntry(m.round.roundId));
    }
  }, [restored, openRoundEntry]);
  useWatchActivity(
    adapters.watch,
    (roundId) => rounds.current.has(roundId),
    (event, payload) => {
      const round = rounds.current.get(payload.roundId);
      if (round === undefined) return;
      // A cycle that was already running concludes before the round's rows start, so the first row pins the cycle the round runs in.
      if (round.rows.size === 0) round.cycleAt = live.current.watch.state?.cycleIndex ?? 0;
      round.rows.set(event.id, event);
      setRow(payload.roundId, event);
      // The cap and the limit are said once per round; ai_off and no_provider say nothing (section 3).
      if ((payload.roundReason === "cap_reached" || payload.roundReason === "limit_reached") && !round.refused) {
        round.refused = true;
        dispatch({ type: "round_refused", at: Date.now(), roundId: payload.roundId, reason: payload.roundReason });
      }
      if (event.status !== "running") {
        if (round.timer !== null) clearTimeout(round.timer);
        round.timer = setTimeout(() => rateRound(payload.roundId), paced(CHAT_WATCH_CHECK_MS));
      }
      rateSettled();
    },
  );

  const controller = useMemo<ChatController>(() => {
    const flush = () => {
      const p = partial.current;
      p.timer = null;
      p.lastAt = Date.now();
      dispatch({ type: "model_partial", at: p.lastAt, turnId: p.turnId, text: p.text });
    };
    return createChatController({
      dispatch,
      getState: () => stateRef.current,
      bridge: liveBridge,
      now: () => Date.now(),
      nowIso: () => new Date().toISOString(),
      report: () => lastReport(live.current.scan.scan),
      allowed,
      licensed: () => live.current.gate.licensed,
      watchOn: () => watchActive(live.current.settings, live.current.gate),
      context: () => {
        const report = lastReport(live.current.scan.scan);
        if (report === null) return null;
        // The scope goes to remote providers only; on this Mac nothing is passed and buildOnDevicePrompt's strip is the second fence.
        const remote = live.current.settings.explainer.provider !== "apple";
        if (remote) loadScope();
        return toExplainerContext(report, MACOS_CATALOG, live.current.settings.profile, Object.keys(live.current.guidedMemory.accepted) as RuleId[], remote ? scopeRef.current : null);
      },
      explainer: () => live.current.adapters.createExplainer(live.current.settings.explainer).then((port) => personFirst(port, live.current.scan)),
      explainRunning: () => {
        const s = live.current.scan.scan;
        return (s.kind === "ready" || s.kind === "rechecking") && s.explain.kind === "running";
      },
      watchState: () => live.current.watch.state,
      provider: () => (live.current.settings.explainer.provider === "apple" ? "on_device" : "remote"),
      until: () => live.current.ai.until,
      navigate: (route) => live.current.router.navigate(route),
      openConnect: () => live.current.connect.open(CHAT_ROUTE),
      openFishy: () => live.current.fishy.open(CHAT_ROUTE, "noticed"),
      openBuyPage: () => void live.current.adapters.fixes.openBuyPage(),
      acknowledge: (signalId) => void live.current.watch.acknowledge(signalId),
      checkWatch: (cardId) => {
        if (pendingCheck.current !== null) return;
        dispatch({ type: "card_started", cardId });
        setRow(cardId, chatActivityRow(cardId, "watch_check", "running", Date.now()));
        live.current.watch.checkNow();
        const timer = setTimeout(() => {
          pendingCheck.current = null;
          setRow(cardId, chatActivityRow(cardId, "watch_check", "failed", Date.now(), "unavailable"));
          dispatch({ type: "card_result", at: Date.now(), cardId, outcome: "could_not_check", line: CHAT.checkFailed, rows: [] });
        }, paced(CHAT_WATCH_CHECK_MS));
        pendingCheck.current = { cardId, timer, sawChecking: false };
      },
      scheduleWalk: () => {
        if (walkTimer.current !== null) clearTimeout(walkTimer.current);
        walkTimer.current = setTimeout(() => {
          walkTimer.current = null;
          if (controllerRef.current?.walkNext() === true) setPromoted((n) => n + 1);
        }, autoAdvanceMs(motionOff()));
      },
      requestEndBrief: (fixed, nextRuleId) => {
        const { scan: s, settings: st, guidedMemory: m, bridge: b } = live.current;
        const report = lastReport(s.scan);
        if (report === null || b.plan === null) return;
        const planKey = s.scan.kind === "ready" ? (s.scan.brief.plan?.key ?? b.plan.reportId) : b.plan.reportId;
        const context = toExplainerContext(report, MACOS_CATALOG, st.profile, Object.keys(m.accepted) as RuleId[]);
        const input: CheckupInput = { moment: "end", context, stepRuleIds: [], fixedRuleIds: fixed, nextRuleId, previous: null };
        void s.brief("end", input, `${planKey}|${fixed.join(",")}`);
      },
      abort: () => abort.current?.abort(),
      signal: () => {
        abort.current?.abort();
        abort.current = new AbortController();
        return abort.current.signal;
      },
      onPartial: (turnId, text) => {
        const p = partial.current;
        if (abort.current?.signal.aborted === true) return;
        p.turnId = turnId;
        p.text = text;
        const every = motionOff() ? CHAT_REDUCED_PARTIAL_MS : CHAT_PARTIAL_MS;
        if (p.timer !== null) return;
        const wait = Math.max(0, every - (Date.now() - p.lastAt));
        if (wait === 0) flush();
        else p.timer = setTimeout(flush, wait);
      },
      onFailure: (reason) => {
        // The provider's state changed mid-turn: the AI controller hears it without a probe, as a failed explain would.
        if (STATE_FAILURES.includes(reason as ExplainerFailure)) live.current.ai.report({ state: reason as AiAvailability, until: live.current.ai.until });
      },
      clipboard: async (text) => {
        try {
          await navigator.clipboard.writeText(text);
          return true;
        } catch {
          return false;
        }
      },
      // The write-up is read later and out of context, so its title carries the year; the strip's formatDate does not.
      date: () => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" }).format(new Date()),
      watchActiveNow,
      investigate: (signalId) => live.current.adapters.watch.investigate(signalId),
      closeWatch: (minutes) => live.current.adapters.watch.closeWatch(minutes),
      saveWriteUp: (text) => live.current.adapters.writeUp.save(text),
      roundOpened: (roundId) => {
        // The same ack answered twice keeps the first entry and its rows.
        if (!rounds.current.has(roundId)) rounds.current.set(roundId, { cycleAt: live.current.watch.state?.cycleIndex ?? 0, rows: new Map(), refused: false, timer: null });
      },
      openRound: () => {
        for (const m of stateRef.current.messages) if (m.kind === "app" && m.round !== null && m.round.state === null && rounds.current.has(m.round.roundId)) return m.round.roundId;
        return null;
      },
      scrollToRound: (roundId) => {
        const message = stateRef.current.messages.find((m) => m.kind === "app" && m.round?.roundId === roundId);
        if (message !== undefined) setScrolledTo((prev) => ({ id: message.id, seq: (prev?.seq ?? 0) + 1 }));
      },
    });
  }, [allowed, setRow, liveBridge, watchActiveNow, loadScope]);
  const controllerRef = useRef<ChatController | null>(null);
  controllerRef.current = controller;

  // The opening, once per report; a restored transcript was opened before the detour; a relaunch for Full Disk Access appends the first undone step's card.
  const openedFor = useRef<string | null>(restored === null ? null : (bridge.plan?.reportId ?? null));
  const plan = bridge.plan;
  useEffect(() => {
    if (plan === null || openedFor.current === plan.reportId) return;
    // A later report on the same mount: the resident chat process starts over with the transcript.
    if (openedFor.current !== null) chatProcess(live.current.adapters, live.current.settings.explainer, (port) => port.reset?.());
    openedFor.current = plan.reportId;
    // A turn still running belongs to the old transcript, and so does any round.
    abort.current?.abort();
    clearRounds();
    const undone = bridge.undone();
    const locked = !gate.licensed && plan.locked.length > 0 ? plan.locked.length : 0;
    dispatch({
      type: "opened",
      at: Date.now() - (window.__talosDemoChat?.openingAgoMs ?? 0),
      plan,
      undone,
      diff: bridge.diff,
      same: false,
      brief: briefOf(planBriefRef.current),
      provider: settings.explainer.provider,
      reading: readingRef.current,
      licensedMeta: locked === 0 ? null : locked === 1 ? CHAT.moreLockedOne : CHAT.moreLocked.replace("{n}", String(locked)),
      watchOn: watchActive(live.current.settings, live.current.gate),
      reminders: bridge.reminders,
    });
    const first = undone[0];
    if (bridge.resumed && first !== undefined && openingStep(undone)?.id !== first.id) {
      dispatch({ type: "step_appended", at: Date.now(), seed: seedForStep(first) });
    }
    // Demo only: writeup=1 opens the write-up card on the opening, once.
    if (window.__talosDemoChat?.openWriteUp === true && !openedWriteUp.current) {
      openedWriteUp.current = true;
      controllerRef.current?.chip("write_up");
    }
  }, [plan, bridge, gate.licensed, settings.explainer.provider, clearRounds]);
  const openedWriteUp = useRef(false);

  // The reading lands on the opening when it arrives or changes; null (no row yet, or not loaded) leaves the line as it is.
  useEffect(() => {
    if (reading !== null) dispatch({ type: "reading_changed", reading });
  }, [reading]);
  // The plan reading lands under the opening once ready, and the end reading under the last end message once per slot key.
  useEffect(() => {
    const brief = briefOf(planBrief);
    if (brief !== null) dispatch({ type: "brief_ready", at: Date.now(), turnId: "brief", ...brief });
  }, [planBrief]);
  useEffect(() => {
    const brief = briefOf(endBrief);
    if (brief !== null) dispatch({ type: "brief_ready", at: Date.now(), turnId: "end", ...brief });
  }, [endBrief, state.messages.length]);

  // The resident chat process is warmed once per mount; StrictMode runs the effect twice and the ref survives it.
  const warmedAtMount = useRef(false);
  useEffect(() => {
    if (warmedAtMount.current) return;
    warmedAtMount.current = true;
    chatProcess(live.current.adapters, live.current.settings.explainer, (port) => port.warm?.());
  }, []);
  // Another provider chosen while mounted: its process is warmed too.
  const provider = settings.explainer.provider;
  const warmedFor = useRef(provider);
  useEffect(() => {
    if (warmedFor.current === provider) return;
    warmedFor.current = provider;
    chatProcess(live.current.adapters, live.current.settings.explainer, (port) => port.warm?.());
  }, [provider]);

  // Every state lands in the store, so the screen remounts with the transcript after a detour.
  const reportId = plan?.reportId ?? null;
  const reportRef = useRef(reportId);
  reportRef.current = reportId;
  useEffect(() => {
    if (reportId !== null) bridge.transcript.write(reportId, state);
  }, [state, reportId, bridge.transcript]);

  // Eight seconds with no partial, before or between partials: one line under the caret, removed by the next partial. A queued turn has nothing out, so no timer.
  const stream = state.stream;
  useEffect(() => {
    if (stream.kind === "idle" || stream.kind === "queued") return;
    const timer = setTimeout(() => dispatch({ type: "model_still_waiting", turnId: stream.turnId }), paced(CHAT_STILL_WAITING_MS));
    return () => clearTimeout(timer);
  }, [stream]);

  // Busy slots (2026-10-18): a queued turn goes out once the explain slot is not running, in the same commit when it was queued behind the slot, after the retry wait when the provider itself answered busy. Once per queued stream.
  const explainRunning = (scan.scan.kind === "ready" || scan.scan.kind === "rechecking") && scan.scan.explain.kind === "running";
  const resumedFor = useRef<ChatState["stream"] | null>(null);
  useEffect(() => {
    if (stream.kind !== "queued" || explainRunning || resumedFor.current === stream) return;
    const go = () => {
      resumedFor.current = stream;
      controllerRef.current?.resume(stream.turnId);
    };
    if (stream.retried !== true) {
      go();
      return;
    }
    const timer = setTimeout(go, Math.max(paced(CHAT_BUSY_RETRY_MS), CHAT_BUSY_RETRY_FLOOR_MS));
    return () => clearTimeout(timer);
  }, [stream, explainRunning]);

  // The working card follows the scan machine: a settled fix or batch, a passed or expired watcher, the open pane.
  const working = state.working;
  const workingCard = working === null ? null : state.messages.find((m) => m.kind === "card" && m.id === working);
  const scanState = scan.scan;
  const restoredWorking = useRef(restored?.working ?? null);
  useEffect(() => {
    if (working === null || workingCard === undefined || workingCard === null || workingCard.kind !== "card") return;
    const settled = bridge.settle() ?? bridge.observeShow();
    if (settled !== null) {
      if (settled.outcome === "watch_passed" || settled.outcome === "watch_expired") {
        setRow(working, chatActivityRow(working, "watching", settled.outcome === "watch_passed" ? "done" : "failed", Date.now(), settled.outcome === "watch_passed" ? null : "stale"));
      }
      controller.settled(settled);
      return;
    }
    if (workingCard.card.kind === "show" && workingCard.result === null && bridge.watchingSince() !== null) {
      setRow(working, chatActivityRow(working, "watching", "running", Date.now()));
      dispatch({ type: "card_result", at: Date.now(), cardId: working, outcome: "pane_opened", line: SHOW.opened, rows: [] });
      return;
    }
    // A restored working card that nothing still runs (the fix sheet closed on Details, the step settled in the walk-through, a dead check) can never settle: it collapses to the stale line.
    if (restoredWorking.current !== working) return;
    restoredWorking.current = null;
    const step = workingCard.step;
    const fixing = scanState.kind === "rechecking" || (scanState.kind === "ready" && scanState.fixing !== null && scanState.fixing.phase !== "done" && scanState.fixing.phase !== "failed");
    const stillRunning = step !== null && bridge.active?.id === step.id && (step.kind === "permission" || (step.kind === "show" ? bridge.watchingSince() !== null : fixing));
    if (stillRunning) return;
    const report = lastReport(scanState);
    const passes = step !== null && report !== null && ruleIdsOf(step).length > 0 && ruleIdsOf(step).every((id) => report.results.find((r) => r.ruleId === id)?.status === "pass");
    dispatch({ type: "card_stale", at: Date.now(), cardId: working, line: passes ? CHAT.staleDone : CHAT.staleWaiting });
  }, [working, workingCard, scanState, bridge, controller, setRow, bridge.permission]);

  // A watching card put off by a typed "later" (busy slots and "later", 2026-10-18): the bridge stopped its watcher, so its rows go with the primary.
  const prevWorking = useRef<string | null>(null);
  useEffect(() => {
    const before = prevWorking.current;
    prevWorking.current = working;
    if (before === null || working === before) return;
    const card = stateRef.current.messages.find((m) => m.kind === "card" && m.id === before);
    if (card?.kind !== "card" || card.outcome !== "snoozed") return;
    setExtras((prev) => {
      if (!(before in prev)) return prev;
      const { [before]: _dropped, ...rest } = prev;
      return rest;
    });
  }, [working]);

  // A watcher with no change for ten seconds reads "no change yet" and keeps running; only the expiry fails the row.
  const watchingSince = working === null ? null : bridge.watchingSince();
  useEffect(() => {
    if (working === null || watchingSince === null) return;
    const timer = setTimeout(() => setRow(working, chatActivityRow(working, "watching", "running", Date.now(), "stale")), paced(STALE_AFTER_MS));
    return () => clearTimeout(timer);
  }, [working, watchingSince, scanState, setRow]);

  // A card whose item settled elsewhere (the walk-through, a watcher, Details) collapses to the stale line.
  // The recipe card's rows follow allowed.batch the same way (section 8): an accepted, snoozed or fixed row goes once the plan or the done list says so.
  const done = bridge.doneStepIds;
  useEffect(() => {
    const report = lastReport(scanState);
    for (const m of stateRef.current.messages) {
      if (m.kind !== "card" || m.state !== "idle" || m.step === null || m.recipe !== null || !done.includes(m.step.id)) continue;
      const passes = report !== null && ruleIdsOf(m.step).length > 0 && ruleIdsOf(m.step).every((id) => report.results.find((r) => r.ruleId === id)?.status === "pass");
      dispatch({ type: "card_stale", at: Date.now(), cardId: m.id, line: passes ? CHAT.staleDone : CHAT.staleWaiting });
    }
    // A recheck empties allowed.batch for its duration, so only a ready scan narrows the rows.
    if (scanState.kind === "ready" && stateRef.current.messages.some((m) => (m.kind === "card" && m.state === "idle" && m.recipe !== null) || (m.kind === "row" && m.seed.recipe !== undefined))) {
      dispatch({ type: "recipe_narrowed", at: Date.now(), ruleIds: allowed().batch });
    }
  }, [done, scanState, plan, allowed]);

  // The watch's act-now while the chat is on screen: one exchange per item, never while the fishy flow is up.
  const watchState = watch.state;
  useEffect(() => {
    // The row resolves on the first state after one that read checking, or the fallback.
    const p = pendingCheck.current;
    if (p !== null) {
      if (watchState?.checking === true) p.sawChecking = true;
      else if (p.sawChecking) {
        clearTimeout(p.timer);
        setRow(p.cardId, chatActivityRow(p.cardId, "watch_check", "done", Date.now()));
        dispatch({ type: "card_result", at: Date.now(), cardId: p.cardId, outcome: "checked", line: WATCH.checkedJustNow, rows: [] });
        pendingCheck.current = null;
      }
    }
    // A round on screen: rated by the cycle after its rows, or refused when the watch went off under it.
    if (watchState !== null && (!watchState.enabled || !watchState.licensed) && rounds.current.size > 0) {
      for (const roundId of [...rounds.current.keys()]) dispatch({ type: "round_refused", at: Date.now(), roundId, reason: "watch_off" });
      clearRounds();
    }
    rateSettled();
    if (watchState === null || watchState.rating !== "act_now" || !watchState.licensed || live.current.router.route.name === "fishy") return;
    const item = watchState.items[0];
    if (item === undefined) return;
    const key = `${item.signalId}:${item.changedAt ?? ""}`;
    if (noticed.current === key) return;
    noticed.current = key;
    dispatch({ type: "watch_noticed", at: Date.now(), item, changedAt: item.changedAt ?? watchState.lastCheckAt });
    setForced((f) => f + 1);
  }, [watchState, setRow, rateSettled, clearRounds]);

  // Back from the fishy flow: the recover line when the flow ran.
  const ranAt = watch.memory.fishyRanAt;
  const seenRan = useRef(ranAt);
  useEffect(() => {
    if (ranAt !== null && ranAt !== seenRan.current) dispatch({ type: "watch_returned", at: Date.now(), ran: true });
    seenRan.current = ranAt;
  }, [ranAt]);

  // The watch window's draft, once per seq: the exact "Why does ... matter?" of the top item sends at once, anything else lands in the field.
  const seenDraft = useRef<number | null>(null);
  const hasPlan = plan !== null;
  useEffect(() => {
    if (draft === null || !hasPlan || seenDraft.current === draft.seq) return;
    seenDraft.current = draft.seq;
    consume(draft.seq);
    const top = live.current.watch.state?.items[0] ?? null;
    const autoSend = top !== null && draft.text === askWhyQuestion(FISHY.noticed.headline[top.kind]);
    // A refused send (a disclosure or a turn running) falls back to the field so the question is not lost.
    if (!autoSend || !controller.send(draft.text)) dispatch({ type: "draft_received", text: draft.text, autoSend });
  }, [draft, hasPlan, controller, consume]);

  // The provider's state lands in the composer's line; the chat itself stays.
  const availability = ai.availability;
  useEffect(() => {
    if (availability !== null) dispatch({ type: "availability_changed", state: availability, until: ai.until });
  }, [availability, ai.until]);
  // The AI switch went off while the chat is mounted: the resident chat process ends (App.tsx does the same where the switch and Disconnect leave the chat).
  useEffect(() => {
    if (availability === "off") chatProcessOff(live.current.adapters, live.current.settings.explainer);
  }, [availability]);
  // The allowance comes back on its own: ask again at the provider's reset time, as the disclosure does.
  const { probe } = ai;
  const limited = state.composer.kind === "limit";
  useEffect(() => {
    if (!limited) return;
    const timer = setTimeout(() => void probe(true), limitReprobeMs(ai.until));
    return () => clearTimeout(timer);
  }, [limited, ai.until, probe]);

  // Leaving the screen: a turn in flight becomes the stopped person turn and a walk ends, so the restored transcript waits on nothing.
  // StrictMode's simulated unmount re-runs the effect in the same tick, so the work waits one microtask and skips when the hook is still mounted.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      queueMicrotask(() => {
        if (mounted.current) return;
        abort.current?.abort();
        if (partial.current.timer !== null) clearTimeout(partial.current.timer);
        if (pendingCheck.current !== null) clearTimeout(pendingCheck.current.timer);
        if (walkTimer.current !== null) clearTimeout(walkTimer.current);
        for (const round of rounds.current.values()) if (round.timer !== null) clearTimeout(round.timer);
        const s = stateRef.current;
        const id = reportRef.current;
        if (id === null) return;
        let next = s.stream.kind === "idle" ? s : reduce(s, { type: "left_mid_turn", at: Date.now(), turnId: s.stream.turnId });
        if (next.walking) {
          next = reduce(next, { type: "walk_ended" });
          live.current.bridge.setWalking(false);
        }
        // An entry leaveChat or rescan already cleared is not written back.
        if (next !== s && live.current.bridge.transcript.read(id) !== null) live.current.bridge.transcript.write(id, next);
      });
    };
  }, []);

  const facts = useMemo(() => {
    const undone = bridge.undone();
    const liveCard = state.live === null ? null : state.messages.find((m) => m.kind === "card" && m.id === state.live);
    const liveSeverity = liveCard !== undefined && liveCard !== null && liveCard.kind === "card" ? liveCard.card.severity : null;
    const newest = [...state.messages].reverse().find((m) => m.kind === "card");
    return {
      ruleCard: newest !== undefined && newest.kind === "card" && newest.card.ruleId !== null,
      anyUndone: undone.length > 0,
      urgentOrHigh: undone.some((s) => {
        const sev = severityOf(ruleIdsOf(s));
        return sev === "critical" || sev === "high";
      }),
      urgentLive: liveSeverity === "critical",
      onDeviceCard: settings.explainer.provider === "apple" && newest !== undefined && newest.kind === "card" && newest.card.kind !== "accept" && state.messages.some((m) => m.kind === "model" && m.turnId !== "brief"),
      // 2j: the two watch chips need the watch active; the closer one also needs an interval above 15 minutes.
      lookInto: allowed().investigate.length > 0,
      closer: watchActiveNow() && watchState?.everyMinutes !== 15,
    };
  }, [bridge, state.live, state.messages, settings.explainer.provider, watchState, allowed, watchActiveNow]);
  const chips = useMemo(() => chipsFor(state, facts), [state, facts]);

  const nearLimit = useCallback((left: number) => dispatch({ type: "counter_near_limit", left }), []);

  return { state, chips, controller, busy: state.stream.kind !== "idle", extras, forced, promoted, scrolledTo, reducedMotion, restored: restored !== null && state === restored, nearLimit };
}
