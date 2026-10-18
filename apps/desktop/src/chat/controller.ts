import type { Dispatch } from "react";
import type { Allowed, ChatCall, ChatCardKind, ChatEventInput, ChatInput, ChatIntent, ChatOutcome, ChatResult, ExplainerContext, ExplainerPort, GuidedStep, IntentKind, InvestigateAck, RemindWhen, RuleId, ScanReport, SignalId, WatchState, WriteUpStrings } from "@talos/core";
import { CHAT_LIMITS, askWhyQuestion, buildRecipe, buildWriteUp, cardsFromRelated, clampChatHistory, clampChatQuestion, historyFor, lockedFor, nextAction, stillAllowed, toAllowedInput, whatIfFor } from "@talos/core";
import { GRADE_LABELS, formatTime } from "../app/labels";
import type { Route } from "../app/router";
import { rulePasses } from "../scan/machine";
import type { ChatBridge, ChatSettled, DoneRow } from "../guided/state";
import { ACTIVITY, CHAT, END, JOURNAL, LATER_FLASH, PAYWALL, QUESTION, SHOW, WATCH, WATCH_ON, failureCopy } from "../guided/copy";
import { findingFor, guidedFor, paneFor, ruleIdsOf, severityFor } from "../guided/plan";
import { acceptMatches } from "./accept-grammar";
import { cardFor, recipeSeed, seedForStep, severityOf, watchCard, writeUpCard } from "./cards";
import { chipLabel } from "./chips";
import { grammarMatch } from "./grammar";
import type { GrammarContext, GrammarMatch } from "./grammar";
import { hasWords, machineText } from "./guard";
import type { ChatHandlers } from "./handlers";
import { readScope } from "../journal/scope";
import { scopeLines } from "./scope-lines";
import type { CardFailure, CardSeed, ChatAction, ChatMessage, ChatState, ChipId, RoundRefusal } from "./state";
import { walkChecklist } from "./walk";

type Card = Extract<ChatMessage, { kind: "card" }>;
type Person = Extract<ChatMessage, { kind: "person" }>;

/** The intent a step-less card stands for, re-checked against the live allow-lists at the tap. */
const INTENT_FOR: Partial<Record<ChatCardKind, IntentKind>> = { accept: "accept_rule", snooze: "snooze_rule", details: "open_details", explain: "explain_rule" };

/** What the controller reaches beyond the reducer: the bridge, the scan, the AI and the other controllers. */
export interface ControllerDeps {
  readonly dispatch: Dispatch<ChatAction>;
  getState(): ChatState;
  readonly bridge: ChatBridge;
  now(): number;
  nowIso(): string;
  report(): ScanReport | null;
  allowed(): Allowed;
  licensed(): boolean;
  watchOn(): boolean;
  context(): ExplainerContext | null;
  explainer(): Promise<ExplainerPort>;
  explainRunning(): boolean;
  watchState(): WatchState | null;
  provider(): "remote" | "on_device";
  /** The provider's limit time, for a failed turn. */
  until(): string | null;
  navigate(route: Route): void;
  openConnect(): void;
  openFishy(): void;
  openBuyPage(): void;
  acknowledge(signalId: WatchState["items"][number]["signalId"]): void;
  /** "Check now" on the watch card; the hook resolves the row. */
  checkWatch(cardId: string): void;
  /** The hook schedules the walk's next card after a tick. */
  scheduleWalk(): void;
  /** The end message asks for the end reading (DESIGN-AI-PRESENCE moment 3); the hook builds the input and useScan decides. */
  requestEndBrief(fixed: readonly RuleId[], nextRuleId: RuleId | null): void;
  /** The hook owns the abort controller: a new one per turn, aborted on Stop. */
  abort(): void;
  signal(): AbortSignal;
  onPartial(turnId: string, text: string): void;
  onFailure(reason: string): void;
  /** "Copy it" on the write-up card; false when the clipboard refused. */
  clipboard(text: string): Promise<boolean>;
  /** Today, already formatted for the write-up's title. */
  date(): string;
  /* AGENT part B, chat side (DESIGN-AGENT 2b, 2e, 2g): the watch port's three members and the hook's round bookkeeping. */
  /** The switch, the licence and the published watch state all say active; checked before any watch port call. */
  watchActiveNow(): boolean;
  investigate(signalId: SignalId): Promise<InvestigateAck>;
  closeWatch(minutes: 60): Promise<void>;
  saveWriteUp(text: string): Promise<"saved" | "cancelled">;
  /** The hook records the round before round_started is dispatched, so its first row is never dropped. */
  roundOpened(roundId: string): void;
  /** The id of a round still on screen and unrated, else null; a second tap scrolls to it and starts nothing. */
  openRound(): string | null;
  scrollToRound(roundId: string): void;
}

const ALL_CHIPS: readonly ChipId[] = ["do_it_for_me", "what_is_urgent", "what_first", "whats_next", "show_list", "check_again", "leave_alone", "why", "try_again", "send_again", "remind_tomorrow", "remind_sunday", "what_if", "write_up", "look_into", "watch_closer", "what_checked"];

/** The five app-answer kinds the model may name (DESIGN-AGENT 2b, 2e, 2f, 2g, 2h); they run after the cards land, in the model's order. */
const PENDING_KINDS: readonly IntentKind[] = ["remind_rule", "what_if", "write_up", "investigate", "close_watch"];
/** 2i: a card whose primary changes the Mac is drawn live whatever the model's order. */
const MAC_CHANGING: readonly ChatCardKind[] = ["fix", "batch", "show"];

/** The chip whose label the typed text equals, case-insensitive; null otherwise. */
export function chipFromText(text: string): ChipId | null {
  const wanted = text.trim().toLowerCase();
  return ALL_CHIPS.find((id) => chipLabel(id).toLowerCase() === wanted) ?? null;
}

function cardById(state: ChatState, cardId: string): Card | null {
  return state.messages.find((m): m is Card => m.kind === "card" && m.id === cardId) ?? null;
}

function newestCard(state: ChatState, where: (card: Card) => boolean = () => true): Card | null {
  for (let i = state.messages.length - 1; i >= 0; i -= 1) {
    const m = state.messages[i];
    if (m?.kind === "card" && where(m)) return m;
  }
  return null;
}

/** The card the person just declined: resolved as snoozed, naming a rule (a batch names several). */
const declined = (c: Card) => c.state === "resolved" && c.outcome === "snoozed" && c.card.ruleIds.length > 0;
const namesRule = (c: Card) => c.card.ruleId !== null;

/** The newest turn the person typed; chip echoes are labels, not questions. */
function lastTyped(state: ChatState): Person | null {
  for (let i = state.messages.length - 1; i >= 0; i -= 1) {
    const m = state.messages[i];
    if (m?.kind === "person" && m.source === "typed") return m;
  }
  return null;
}

/** The result line and rows of a settled card. */
export function settledLine(settled: ChatSettled): { line: string; rows: readonly DoneRow[]; failure: CardFailure | null } {
  const { state } = settled;
  if (state.kind === "done") return { line: state.line, rows: state.rows, failure: null };
  if (state.kind === "expired") return { line: SHOW.expiredNotice, rows: [], failure: null };
  return { line: "", rows: [], failure: { error: state.error, batch: state.batch } };
}

/** The controller: every handler of the transcript plus what the hook calls back into after the scan machine moves. */
export interface ChatController extends ChatHandlers {
  /** A settled fix, batch, permission or watcher for the working card: the result line, then the end or lock card. */
  settled(settled: ChatSettled): void;
  /** The lock card once per check-up, else nothing; called after every settled card. */
  afterSettle(): void;
  /** The walk's next card after a tick; true when a card landed. */
  walkNext(): boolean;
  /** The end message when no undone step remains. */
  endIfDone(): void;
  /** A watch act-now message landed; the hook already dispatched it. */
  resend(): void;
  /** The queued turn goes out once the explain slot settled (busy slots and "later"); the hook calls it once per queued stream. */
  resume(turnId: string): void;
}

const WRITE_UP_STRINGS: Omit<WriteUpStrings, "quote"> = {
  title: ACTIVITY.writeUp.title,
  score: ACTIVITY.writeUp.score,
  fixed: ACTIVITY.writeUp.fixed,
  todo: ACTIVITY.writeUp.todo,
  later: ACTIVITY.writeUp.later,
  left: ACTIVITY.writeUp.left,
  watch: ACTIVITY.writeUp.watch,
  watchWords: { calm: WATCH.calm, look: WATCH.look, act: WATCH.act },
  grade: GRADE_LABELS,
};

function things(n: number): string {
  return n === 1 ? "1 thing" : `${n} things`;
}

/** The last index matching, or -1; ES2020 has no findLastIndex. */
function lastIndex(messages: readonly ChatMessage[], test: (m: ChatMessage) => boolean): number {
  for (let i = messages.length - 1; i >= 0; i -= 1) if (test(messages[i]!)) return i;
  return -1;
}

export function createChatController(deps: ControllerDeps): ChatController {
  const { dispatch, getState, bridge } = deps;
  const at = () => deps.now();
  const events: { kind: ChatEventInput["kind"]; ruleIds: readonly RuleId[]; turn: number }[] = [];
  // The counter starts past the restored transcript's turns, so a reply after a detour never streams into an earlier block.
  let turns = Math.max(0, ...getState().messages.map((m) => (m.kind === "model" && /^turn-\d+$/.test(m.turnId) ? Number(m.turnId.slice(5)) : 0)));
  // The paywall step is the lock card's business: it lands through lock_shown only, never as a step card.
  const undoneSteps = () => bridge.undone().filter((s) => s.kind !== "paywall");
  // A step still in flight (a recheck under way) is not offered again: a chip tapped meanwhile names only what is settled.
  const settledSteps = () => {
    const active = bridge.active;
    return undoneSteps().filter((s) => active === null || s.id !== active.id);
  };
  // After the batch, its failed item's routed show step (the one the card promised) is offered before the next unfixed step.
  // The plan draws a show step for an in-app rule only by routing it out of the batch, so the finding's apply kind is the mark; it survives the batch narrowing after a recipe.
  const routedFromBatch = (s: GuidedStep): boolean => {
    if (s.kind !== "show" || !bridge.plan?.steps.some((b) => b.kind === "batch")) return false;
    const report = deps.report();
    return report !== null && findingFor(report, s.ruleId)?.fix.apply.kind === "in_app";
  };
  // A recipe never lists an id of the step still rechecking (the "What's next?" rule): the rows are allowed.batch less the active step's ids.
  const recipeRows = (allowed: Allowed): RuleId[] => {
    const active = bridge.active;
    return allowed.batch.filter((id) => active === null || !ruleIdsOf(active).includes(id));
  };
  const nextStep = () => {
    const steps = settledSteps();
    return steps.find(routedFromBatch) ?? steps[0] ?? null;
  };
  const atEnd = () => undoneSteps().length === 0;

  const note = (kind: ChatEventInput["kind"], ruleIds: readonly RuleId[]) => {
    events.unshift({ kind, ruleIds, turn: turns });
    if (events.length > CHAT_LIMITS.maxEvents) events.length = CHAT_LIMITS.maxEvents;
  };

  // Check again: the transcript goes with the report, and the resident chat process starts over (ExplainerPort.reset).
  const rescan = () => {
    note("rescanned", []);
    bridge.rescan();
    void deps.explainer().then((port) => port.reset?.()).catch(() => undefined);
  };

  const seedsForIntents = (result: ChatResult, allowed: Allowed): { cards: CardSeed[]; related: CardSeed[]; pending: ChatIntent[] } => {
    const plan = bridge.plan;
    if (plan === null) return { cards: [], related: [], pending: [] };
    const cards: CardSeed[] = [];
    const pending: ChatIntent[] = [];
    // Only the validated intents draw cards: a turn the model pointed nowhere attaches nothing (seamless chat pass).
    for (const intent of result.intents) {
      if (PENDING_KINDS.includes(intent.kind)) {
        if (stillAllowed(intent, allowed)) pending.push(intent);
        continue;
      }
      const seed = cardFor(intent, plan, intent.kind === "fix_recipe" ? { ...allowed, batch: recipeRows(allowed) } : allowed);
      if (seed !== null) cards.push(seed);
    }
    // 2i: the Mac-changing card is the live one, a recipe ahead of the others (section 8); the model's order holds among the rest.
    cards.sort((a, b) => Number(b.recipe !== undefined) - Number(a.recipe !== undefined) || Number(MAC_CHANGING.includes(b.card.kind)) - Number(MAC_CHANGING.includes(a.card.kind)));
    // A pending answer lands its own card for the rule, so a related row for it would repeat.
    const named = new Set([...cards.flatMap((c) => c.card.ruleIds), ...pending.flatMap((p) => (p.ruleId === null ? [] : [p.ruleId]))]);
    const report = deps.report();
    const passes = (id: RuleId) => report !== null && rulePasses(report, id);
    const related: CardSeed[] = [];
    for (const intent of cardsFromRelated(result.relatedRuleIds, allowed)) {
      if (intent.ruleId === null || named.has(intent.ruleId) || passes(intent.ruleId)) continue;
      related.push({ card: { kind: "details", ruleId: intent.ruleId, ruleIds: [intent.ruleId], severity: severityOf([intent.ruleId]) }, step: null, item: null });
    }
    return { cards, related, pending };
  };

  const lockedMeta = (locked: readonly RuleId[]): string | null => (locked.length === 0 ? null : locked.length === 1 ? CHAT.moreLockedOne : CHAT.moreLocked.replace("{n}", String(locked.length)));

  /** A turn needs a report and a plan; without them nothing is sent and the draft stays in the field. */
  const canTurn = (): boolean => deps.context() !== null && bridge.plan !== null;

  /** The envelope for a question; `messages` is the transcript before the person's turn, so the question is never in the history twice. */
  const input = (question: string, messages: readonly ChatMessage[] = getState().messages): ChatInput | null => {
    const context = deps.context();
    const plan = bridge.plan;
    if (context === null || plan === null) return null;
    const watch = deps.watchState();
    const undone = bridge.undone();
    const stepRuleIds = undone.flatMap((s) => (s.kind === "batch" ? [s.ruleIds[0] ?? null] : s.kind === "fix" || s.kind === "show" ? [s.ruleId] : [])).filter((id): id is RuleId => id !== null).slice(0, CHAT_LIMITS.maxPlanIds);
    const lastCheck = watch?.lastCheckAt ?? null;
    return {
      context,
      history: clampChatHistory(historyFor(messages), deps.provider()),
      question: clampChatQuestion(question),
      plan: { stepRuleIds, fixed: bridge.fixed, later: plan.later, accepted: plan.accepted, leftAlone: plan.leftAlone },
      allowed: toAllowedInput(deps.allowed()),
      events: events.map((e) => ({ kind: e.kind, ruleIds: e.ruleIds, turnsAgo: turns - e.turn })),
      watch: {
        enabled: watch?.enabled === true && watch.licensed,
        rating: watch?.rating ?? "calm",
        lastCheckMinutesAgo: lastCheck === null ? null : Math.max(0, Math.round((deps.now() - Date.parse(lastCheck)) / 60_000)),
        items: (watch?.items ?? []).slice(0, CHAT_LIMITS.maxWatchItems).map((item) => ({ signalId: item.signalId, kind: item.kind, change: item.change })),
      },
    };
  };

  // The envelope of every turn not yet answered, so a queued or re-sent turn goes out with the history it was typed over.
  const pending = new Map<string, ChatInput>();
  const callFor = (built: ChatInput): ChatCall => {
    const plan = bridge.plan;
    return { input: built, allowed: deps.allowed(), locked: plan === null ? [] : lockedFor(plan, { freeFixes: plan.freeFixes, licensed: deps.licensed() }) };
  };

  /** A typed question or "Why?": drawn at once; sent, or queued behind a running explanation at zero calls. */
  const startTurn = (text: string): boolean => {
    const built = input(text);
    if (built === null) return false;
    turns += 1;
    const turnId = `turn-${turns}`;
    pending.set(turnId, built);
    if (deps.explainRunning()) {
      dispatch({ type: "turn_queued", at: at(), text, turnId });
      return true;
    }
    dispatch({ type: "person_sent", at: at(), text, turnId });
    void run(turnId);
    return true;
  };

  /** The queued turn goes out once; a stale id, or a stream no longer queued, does nothing. */
  const resume = (turnId: string) => {
    const state = getState();
    if (state.stream.kind !== "queued" || state.stream.turnId !== turnId) return;
    // A transcript restored with the turn queued has no envelope: it is rebuilt over the messages before the person's turn.
    if (!pending.has(turnId)) {
      const before = state.messages.slice(0, lastIndex(state.messages, (m) => m.kind === "person"));
      const built = input(state.stream.text, before);
      if (built === null) return;
      pending.set(turnId, built);
    }
    dispatch({ type: "turn_resumed", at: at(), turnId });
    void run(turnId);
  };

  const run = async (turnId: string) => {
    const built = pending.get(turnId);
    if (built === undefined) return;
    const call = callFor(built);
    const signal = deps.signal();
    let result: Awaited<ReturnType<ExplainerPort["chat"]>>;
    try {
      const explainer = await deps.explainer();
      result = await explainer.chat(call, { signal, onPartial: (partial) => typeof partial.reply === "string" && deps.onPartial(turnId, partial.reply) });
    } catch {
      result = { ok: false, reason: "unknown" };
    }
    if (signal.aborted) return;
    if (!result.ok) {
      // The ref lags the dispatch by a render, so the stream is read first and the decision mirrors the reducer's.
      const before = getState().stream;
      dispatch({ type: "model_failed", at: at(), turnId, reason: result.reason, until: deps.until() });
      // Busy on the first try keeps the envelope for one re-send; every other failure, and the second busy, ends it.
      const waits = result.reason === "busy" && before.kind !== "idle" && before.kind !== "queued" && before.retried !== true;
      if (!waits) pending.delete(turnId);
      if (result.reason !== "busy") deps.onFailure(result.reason);
      return;
    }
    pending.delete(turnId);
    // A blank reply is decided here, so the pending intents never run under the dropped-reply line.
    if (result.value.reply.trim().length === 0) {
      dispatch({ type: "model_failed", at: at(), turnId, reason: "rejected_output", until: deps.until() });
      deps.onFailure("rejected_output");
      return;
    }
    // A throw while the seeds are built must not leave the block streaming forever.
    let seeds: ReturnType<typeof seedsForIntents>;
    let meta: string | null;
    try {
      seeds = seedsForIntents(result.value, deps.allowed());
      meta = lockedMeta(result.value.locked);
    } catch {
      dispatch({ type: "model_failed", at: at(), turnId, reason: "unknown", until: deps.until() });
      return;
    }
    // A model recipe walks on after its run like the chip's (the owner's "until it is fully done"): the checklist lands before the card, without the one-at-a-time lead.
    if (seeds.cards.some((c) => c.recipe !== undefined) && !getState().walking) startWalk(null, [], false);
    dispatch({ type: "model_ready", at: at(), turnId, result: result.value, cards: seeds.cards, related: seeds.related, lockedMeta: meta });
    for (const intent of seeds.pending) pendingIntent(intent);
  };

  /** The walk message with its checklist (2c); `cards` land under it, or none when the caller lands them itself. A recipe card carries its own promise, so the one-at-a-time lead is dropped under it. */
  const startWalk = (headline: string | null, cards: readonly CardSeed[] = [], lead = cards[0]?.recipe === undefined) => {
    bridge.setWalking(true);
    walkCursor = null;
    dispatch({ type: "app_answered", at: at(), answer: { headline, body: lead ? ACTIVITY.plan.lead : null, label: "walk", checklist: walkChecklist(undoneSteps()), cards, walking: true } });
  };

  /** Every idle recipe card and row follows allowed.batch; the hook runs the same pass when the plan or the done list changes. A busy scan empties the list, so it decides nothing. */
  const narrowRecipes = () => {
    const allowed = deps.allowed();
    if (!allowed.kinds.includes("fix_recipe")) return;
    if (getState().messages.some((m) => (m.kind === "card" && m.state === "idle" && m.recipe !== null) || (m.kind === "row" && m.seed.recipe !== undefined))) dispatch({ type: "recipe_narrowed", at: at(), ruleIds: allowed.batch });
  };

  const answer = (cards: readonly CardSeed[], headline: string | null = null, body: string | null = null, extra: { walking?: boolean; rowsOnly?: boolean } = {}) =>
    dispatch({ type: "app_answered", at: at(), answer: { headline, body, label: "answer", cards, ...extra } });

  const endIfDone = () => {
    if (!atEnd() || bridge.plan === null) return;
    // The fresh plan folds in this check-up's snoozes and accepts, as the end screen's does.
    const plan = bridge.endPlan() ?? bridge.plan;
    const fixed = bridge.fixed.length;
    const nothingOpen = plan.later.length === 0 && plan.locked.length === 0;
    const chosen = plan.accepted.length > 0;
    const allDone = fixed > 0 && nothingOpen;
    const nothing = fixed === 0 && nothingOpen;
    const title = allDone ? (chosen ? END.partial : END.allDone) : nothing ? (chosen ? END.nothingLeft : END.nothing) : fixed > 0 ? END.partial : END.nothingToday;
    const groups = [
      { label: END.waiting, rows: plan.later.map((id) => ({ key: id, text: guidedFor(id).headline, icon: "pending" as const })) },
      { label: END.chosen, rows: plan.accepted.map((id) => ({ key: id, text: guidedFor(id).headline, icon: "none" as const })) },
    ].filter((g) => g.rows.length > 0);
    dispatch({ type: "end_reached", at: at(), title, body: deps.watchOn() ? WATCH_ON.nextTime : END.nextTime, groups, brief: null });
    bridge.setWalking(false);
    dispatch({ type: "walk_ended" });
    // The close is asked for only with fixes and a closable title; the reading lands under the end message when it comes.
    if (fixed > 0 && (title === END.allDone || title === END.partial)) {
      const report = deps.report();
      const next = report === null ? null : nextAction(plan, report);
      deps.requestEndBrief(bridge.fixed, next !== null && next.kind !== "unlock" ? next.ruleId : null);
    }
  };

  const afterSettle = () => {
    const state = getState();
    const plan = bridge.plan;
    if (plan !== null && !deps.licensed() && plan.locked.length > 0 && !state.lockShown && !bridge.doneStepIds.includes("paywall")) {
      const freeLeft = bridge.undone().some((s) => s.kind === "fix" || s.kind === "batch" || s.kind === "show");
      if (!freeLeft) dispatch({ type: "lock_shown", at: at(), ruleIds: plan.locked });
    }
    narrowRecipes();
    endIfDone();
  };

  const result = (cardId: string, outcome: ChatOutcome, line: string, rows: readonly DoneRow[] = [], failure: CardFailure | null = null) => {
    const done = bridge.doneStepIds;
    const settledRuleIds = (bridge.plan?.steps ?? []).filter((s) => done.includes(s.id)).flatMap(ruleIdsOf);
    dispatch({ type: "card_result", at: at(), cardId, outcome, line, rows, failure, settledRuleIds });
  };

  const settled = (s: ChatSettled, card: string | null = null) => {
    const state = getState();
    const cardId = card ?? state.working;
    if (cardId === null) return;
    const read = settledLine(s);
    const ruleIds = ruleIdsOf(s.step);
    if (s.outcome === "fixed" || s.outcome === "watch_passed") note("fixed", ruleIds);
    else if (s.outcome === "did_not_change") note("did_not_change", ruleIds);
    result(cardId, s.outcome, read.line, read.rows, read.failure);
    walkCursor = s.step.id;
    if (read.failure === null && getState().walking) deps.scheduleWalk();
    afterSettle();
  };

  /* AGENT part B region (docs/DESIGN-AGENT.md 2b, 2c, 2e, 2f, 2g, 2h, section 3): the app answers, the round, the closer watch and the refusals. */
  let walkCursor: string | null = null;

  const stepForRule = (ruleId: RuleId): GuidedStep | null => bridge.plan?.steps.find((s) => s.kind !== "paywall" && ruleIdsOf(s).includes(ruleId)) ?? null;

  /** The walk goes on from this step after the auto-advance tick, as it does after a settled card. */
  const continueWalk = (stepId: string) => {
    walkCursor = stepId;
    if (getState().walking) deps.scheduleWalk();
  };

  /** A reminder may name a rule in allowed.remind, or one whose card the person just declined; never an accepted or fixed one. */
  const remindable = (ruleId: RuleId): boolean => {
    if (deps.allowed().remind.includes(ruleId)) return true;
    const newest = newestCard(getState(), (c) => c.card.ruleIds.includes(ruleId));
    return newest !== null && declined(newest);
  };
  const remindableIds = (): RuleId[] => {
    const ids = [...deps.allowed().remind];
    for (const m of getState().messages) if (m.kind === "card" && declined(m)) for (const id of m.card.ruleIds) if (!ids.includes(id) && remindable(id)) ids.push(id);
    return ids;
  };

  /** The reminder replaces the "Do this later" snooze; an idle card for the step collapses to the line (2f). */
  const reminded = (step: GuidedStep | null, ruleIds: readonly RuleId[], when: RemindWhen) => {
    const first = ruleIds[0];
    if (first === undefined || !ruleIds.some(remindable)) return;
    const open = step === null ? null : newestCard(getState(), (c) => c.step?.id === step.id && c.state === "idle");
    if (step === null) bridge.remindRules(ruleIds, when);
    else bridge.remind(step, when);
    note("snoozed", ruleIds);
    const chipId: ChipId = when === "tomorrow" ? "remind_tomorrow" : "remind_sunday";
    const body = ACTIVITY.remind[when].replace("{headline}", guidedFor(first).headline);
    if (open !== null) result(open.id, "snoozed", step?.kind === "permission" ? CHAT.ok : body);
    else dispatch({ type: "app_answered", at: at(), answer: { headline: chipLabel(chipId), body, label: "remind", cards: [] } });
    if (step !== null) continueWalk(step.id);
    afterSettle();
  };
  const remind = (step: GuidedStep, when: RemindWhen) => reminded(step, ruleIdsOf(step), when);
  /** A rule's step this check-up, else a later id with no step: the two dates and the line, nothing else. */
  const remindRule = (ruleId: RuleId, when: RemindWhen) => {
    const step = stepForRule(ruleId);
    if (step !== null) remind(step, when);
    else if (bridge.plan?.later.includes(ruleId) === true) reminded(null, [ruleId], when);
  };

  /** Answered from the plan's points, zero calls: what leaving it costs, and the third line for a critical rule (2h); the why is the card's. */
  const whatIf = (ruleId: RuleId) => {
    const report = deps.report();
    const plan = bridge.plan;
    const info = report === null ? null : whatIfFor(report, ruleId);
    const lines: string[] = [];
    if (info !== null) lines.push(ACTIVITY.whatIf.cost.replace("{p}", String(info.points)));
    if (severityFor(ruleId) === "critical") lines.push(ACTIVITY.whatIf.critical);
    const seed = plan === null ? null : cardFor({ kind: "what_if", ruleId, signalId: null, when: null }, plan, deps.allowed());
    dispatch({ type: "app_answered", at: at(), answer: { headline: ACTIVITY.whatIf.headline.replace("{headline}", guidedFor(ruleId).headline), body: lines.length === 0 ? null : lines.join("\n"), label: "what_if", cards: seed === null ? [] : [seed] } });
  };

  const watchWord = (): "calm" | "look" | "act" | null => {
    if (!deps.watchOn()) return null;
    const rating = deps.watchState()?.rating ?? "calm";
    return rating === "act_now" ? "act" : rating === "keep_an_eye" ? "look" : "calm";
  };

  /** Authored text from the catalogue and the plan, never model text; the brief quote waits on last-brief.json (2g). */
  const writeUp = () => {
    const report = deps.report();
    const plan = bridge.endPlan() ?? bridge.plan;
    if (report === null || plan === null) return;
    const fixed = bridge.fixed.filter((id) => rulePasses(report, id));
    const { text } = buildWriteUp({ plan, report, fixed, watch: watchWord(), brief: null, date: deps.date() }, { ...WRITE_UP_STRINGS, quote: null });
    dispatch({ type: "card_appended", at: at(), seed: writeUpCard(text) });
  };

  const notice = (text: string, wayOut: Extract<ChatAction, { type: "notice_added" }>["wayOut"] = null) => dispatch({ type: "notice_added", at: at(), text, wayOut });
  const refused = (roundId: string | null, reason: RoundRefusal) => dispatch({ type: "round_refused", at: at(), roundId, reason });

  /** The live item a bare "Look into this" means: the newest watch card's item while it is still live, else the watch's first item. */
  const targetSignal = (): SignalId | null => {
    const live = deps.allowed().investigate;
    const card = newestCard(getState(), (c) => c.card.kind === "watch" && c.item !== null && live.includes(c.item.signalId));
    return card?.item?.signalId ?? live[0] ?? null;
  };

  // True from the tap to the ack, so a second tap in that gap asks the port nothing.
  let roundPending = false;
  /** A round is on screen or its ack is still out: true after scrolling to the one on screen, so the caller draws nothing. */
  const roundBusy = (): boolean => {
    const open = deps.openRound();
    if (open !== null) deps.scrollToRound(open);
    return open !== null || roundPending;
  };

  /** One round on a watch item (2b): the ack at once, the rows by watch:activity, the rating by the next watch:state; the hook owns both. */
  const investigateSignal = (signalId: SignalId) => {
    if (roundBusy()) return;
    if (!deps.licensed()) {
      refused(null, "full_version");
      return;
    }
    if (!deps.watchActiveNow()) {
      refused(null, "watch_off");
      return;
    }
    roundPending = true;
    void deps
      .investigate(signalId)
      .then((ack) => {
        if (ack.reason !== null) {
          refused(ack.roundId, ack.reason);
          return;
        }
        deps.roundOpened(ack.roundId);
        // A cycle already running holds the round: the wait line stands until the first row (2b).
        dispatch({ type: "round_started", at: at(), roundId: ack.roundId, signalId, ruleId: null, waiting: ack.queued && deps.watchState()?.checking === true });
      })
      // A throw is not the ack's busy: nothing will follow, so the line ends the exchange.
      .catch(() => notice(ACTIVITY.refuse.could_not_start))
      .finally(() => {
        roundPending = false;
      });
  };

  /** The chip and the typed label: the live watch item when there is one (the chip is offered for it), else the newest card's rule as a recheck. */
  const lookIntoChip = () => {
    const signalId = targetSignal();
    const rule = newestCard(getState())?.card.ruleIds[0] ?? null;
    if (signalId !== null) investigateSignal(signalId);
    else if (rule !== null) lookInto(rule);
    else lookIntoSignal();
  };

  /** The bare form with no card to recheck: the live item when there is one; otherwise the honest line for why not. */
  const lookIntoSignal = () => {
    const signalId = targetSignal();
    if (signalId !== null) investigateSignal(signalId);
    else if (!deps.licensed()) refused(null, "full_version");
    else if (!deps.watchActiveNow()) refused(null, "watch_off");
    else refused(null, "no_item");
  };

  /** "Watch closer for an hour" (2e): the command, then the until line from max(existing, now + 60 min); nothing runs on the Mac. */
  const closer = () => {
    if (!deps.licensed()) {
      notice(ACTIVITY.refuse.full_version_closer);
      return;
    }
    if (!deps.watchActiveNow()) {
      notice(ACTIVITY.refuse.watch_off_closer, { kind: "link", label: ACTIVITY.links.settings, route: { name: "settings" } });
      return;
    }
    const before = deps.watchState();
    if (before?.everyMinutes === 15) {
      notice(ACTIVITY.closer.already);
      return;
    }
    void deps
      .closeWatch(60)
      .then(() => {
        const now = deps.now();
        const paused = before !== null && before.pausedUntil !== null && Date.parse(before.pausedUntil) > now;
        const existing = before === null || before.closeWatchUntil === null ? Number.NaN : Date.parse(before.closeWatchUntil);
        const until = Math.max(Number.isNaN(existing) ? 0 : existing, now + 60 * 60_000);
        const line = paused ? ACTIVITY.closer.paused : ACTIVITY.closer.until.replace("{time}", formatTime(new Date(until).toISOString()));
        dispatch({ type: "closer_set", at: at(), line });
      })
      .catch(() => notice(ACTIVITY.refuse.could_not_start));
  };

  // The write-up cards whose save panel is up, so a second click opens no second panel.
  const savesPending = new Set<string>();
  /** "Save as a file…" (2g): the card's own text to the save panel; saved draws the word, cancelled nothing, an error the fallback line. */
  const save = (cardId: string) => {
    const card = cardById(getState(), cardId);
    if (card === null || card.card.kind !== "write_up" || card.writeUpText === null || savesPending.has(cardId)) return;
    savesPending.add(cardId);
    void deps
      .saveWriteUp(card.writeUpText)
      .then((word) => {
        if (word !== "saved") return;
        dispatch({ type: "card_saved", at: at(), cardId });
        dispatch({ type: "explain_state", text: ACTIVITY.writeUp.saved });
      })
      .catch(() => notice(ACTIVITY.writeUp.failed))
      .finally(() => savesPending.delete(cardId));
  };

  /* JOURNAL region (DESIGN-JOURNAL section 5): "What did you check?" answered from the scope document at zero calls. */
  const whatChecked = () => {
    void readScope()
      .then((doc) => {
        const { headline, scope } = scopeLines(doc, { watchOn: deps.watchActiveNow() });
        dispatch({ type: "app_answered", at: at(), answer: { headline, body: null, label: "scope", cards: [], scope } });
      })
      // A read that fails answers with the empty line rather than leaving the chip echo alone.
      .catch(() => dispatch({ type: "app_answered", at: at(), answer: { headline: null, body: null, label: "scope", cards: [], scope: { lines: [JOURNAL.empty], gaps: [], hint: null } } }));
  };

  const agentTurn = (match: GrammarMatch) => {
    switch (match.kind) {
      case "what_checked":
        whatChecked();
        return;
      case "remind":
        remindRule(match.ruleId, match.when);
        return;
      case "what_if":
        whatIf(match.ruleId);
        return;
      case "write_up":
        writeUp();
        return;
      case "investigate":
        // The bare form targets the newest card first; with a check-up card newest it rechecks that card.
        if (match.ruleId === null) lookIntoSignal();
        else lookInto(match.ruleId);
        return;
      case "close_watch":
        closer();
        return;
      case "snooze":
        snoozeRule(match.ruleId);
        return;
    }
  };

  /**
   * A typed "later" (zero calls). The rule's step card, idle or still watching (the owner's case), is put off at once as its link would;
   * an open snooze card runs its primary; a failed card gives way to the snooze card, whose primary defers; nothing open is the app's line.
   */
  const snoozeRule = (ruleId: RuleId | null) => {
    const open = ruleId === null ? null : newestCard(getState(), (c) => (c.state === "idle" || c.state === "working" || c.state === "failed") && (c.step !== null || c.card.kind === "snooze") && c.card.ruleIds.includes(ruleId));
    if (ruleId === null || open === null) {
      notice(CHAT.laterNoCard);
      return;
    }
    if (open.card.kind === "snooze") {
      primary(open.id);
      notice(CHAT.ok);
      return;
    }
    // The card shows the later line; the turn gets its own short answer so a typed message never ends on nothing.
    if (open.state !== "failed" && open.step !== null && defer(open.id, open.step, open.card.kind)) {
      notice(CHAT.ok);
      return;
    }
    answer([{ card: { kind: "snooze", ruleId, ruleIds: [ruleId], severity: severityOf([ruleId]) }, step: null, item: null }]);
  };

  /** "Look into this" on a check-up item is the zero-call recheck (2b), behind the recheck gate; a settled item gets a fresh check-up. */
  const lookInto = (ruleId: RuleId) => {
    if (!deps.licensed()) {
      dispatch({ type: "notice_added", at: at(), text: ACTIVITY.refuse.full_version_recheck, wayOut: null });
      return;
    }
    const open = newestCard(getState(), (c) => (c.state === "idle" || c.state === "failed") && c.step !== null && c.card.ruleIds.includes(ruleId));
    if (open !== null) {
      checkAgain(open.id);
      return;
    }
    const step = undoneSteps().find((s) => ruleIdsOf(s).includes(ruleId));
    if (step === undefined) {
      rescan();
      return;
    }
    dispatch({ type: "card_appended", at: at(), seed: seedForStep(step) });
    const card = newestCard(getState(), (c) => c.step?.id === step.id && c.state === "idle");
    if (card !== null) checkAgain(card.id);
  };

  /** A model-named app answer, run after its cards landed (2i). The model never starts a round or the closer hour: a named signal lands the item's watch card, close_watch draws nothing, and only the person's tap reaches the port. */
  const pendingIntent = (intent: ChatIntent) => {
    if (intent.kind === "remind_rule" && intent.ruleId !== null) remindRule(intent.ruleId, intent.when ?? "tomorrow");
    else if (intent.kind === "what_if" && intent.ruleId !== null) whatIf(intent.ruleId);
    else if (intent.kind === "write_up") writeUp();
    else if (intent.kind === "investigate" && typeof intent.signalId === "string") {
      const signalId = intent.signalId;
      const item = deps.watchState()?.items.find((i) => i.signalId === signalId) ?? null;
      if (item !== null) dispatch({ type: "card_appended", at: at(), seed: watchCard(item) });
    } else if (intent.kind === "investigate" && intent.ruleId !== null) {
      const step = stepForRule(intent.ruleId);
      const seed: CardSeed = step === null ? { card: { kind: "details", ruleId: intent.ruleId, ruleIds: [intent.ruleId], severity: severityOf([intent.ruleId]) }, step: null, item: null } : seedForStep(step);
      dispatch({ type: "card_appended", at: at(), seed });
    }
  };

  // The reminder targets are the undone, later and just-declined ids less the accepted; the newest card's first rule covers a batch card.
  const grammarContext = (): GrammarContext => ({ undone: remindableIds(), failing: deps.allowed().whatIf, newestRuleId: newestCard(getState())?.card.ruleIds[0] ?? null, snoozable: deps.allowed().snooze });

  /** A tapped checklist row: its row steps up, or its step lands as the live card out of order (2c). */
  const promoteStep = (stepId: string) => {
    const state = getState();
    if (state.working !== null) return;
    const row = state.messages.find((m) => m.kind === "row" && m.seed.step?.id === stepId);
    if (row !== undefined) {
      dispatch({ type: "row_promoted", at: at(), rowId: row.id });
      walkCursor = stepId;
      return;
    }
    const step = undoneSteps().find((s) => s.id === stepId);
    if (step === undefined || newestCard(state, (c) => c.step?.id === stepId && c.state === "idle" && c.live) !== null) return;
    dispatch({ type: "card_appended", at: at(), seed: seedForStep(step) });
    walkCursor = stepId;
  };

  const walkNext = (): boolean => {
    const state = getState();
    if (!state.walking || state.working !== null) return false;
    // A card the person tapped up between the result and the tick is the live one; the timer leaves it.
    if (newestCard(state, (c) => c.state === "idle" && c.live) !== null) return false;
    // The walk continues from the row after the one resolved (2c), then wraps to the first undone.
    const steps = bridge.plan?.steps ?? [];
    const cursor = walkCursor === null ? -1 : steps.findIndex((s) => s.id === walkCursor);
    const undone = undoneSteps();
    const next = undone.find((s) => steps.findIndex((p) => p.id === s.id) > cursor) ?? undone[0] ?? null;
    if (next === null) {
      endIfDone();
      return false;
    }
    const row = state.messages.find((m) => m.kind === "row" && m.seed.step?.id === next.id);
    if (row !== undefined) dispatch({ type: "row_promoted", at: at(), rowId: row.id });
    else dispatch({ type: "card_appended", at: at(), seed: seedForStep(next) });
    return true;
  };

  const urgentStep = (): GuidedStep | null => {
    const report = deps.report();
    const undone = settledSteps();
    let best: { step: GuidedStep; points: number } | null = null;
    for (const step of undone) {
      const severity = severityOf(ruleIdsOf(step));
      if (severity !== "critical" && severity !== "high") continue;
      const points = ruleIdsOf(step).reduce((sum, id) => sum + (report?.results.find((r) => r.ruleId === id)?.points ?? 0), 0);
      if (best === null || points > best.points) best = { step, points };
    }
    return best?.step ?? null;
  };

  // "Why?" asks about a rule; the same text the watch window drafts, so the auto-send match holds.
  const whyFor = (card: Card | null): string | null => (card === null || card.card.ruleId === null ? null : askWhyQuestion(guidedFor(card.card.ruleId).headline));

  const send = (text: string): boolean => {
    const state = getState();
    const trimmed = text.trim();
    // No letter or digit (a lone comma, a blank line) is never a turn; the draft path falls back to the field.
    if (!hasWords(trimmed) || state.stream.kind !== "idle") return false;
    if (machineText(trimmed)) {
      dispatch({ type: "guard_refused", at: at(), text: CHAT.guard });
      return false;
    }
    // A chip label that did nothing (a second "Look into this" mid-round) leaves the draft in the field.
    const chipId = chipFromText(trimmed);
    if (chipId !== null) return chip(chipId);
    const plan = bridge.plan;
    const matches = plan === null ? [] : acceptMatches(trimmed, plan, bridge.doneStepIds);
    if (matches.length > 0) {
      dispatch({ type: "chip_pressed", at: at(), chipId: "leave_alone", text: trimmed });
      answer(matches.map((id) => ({ card: { kind: "accept", ruleId: id, ruleIds: [id], severity: severityOf([id]) }, step: null, item: null })));
      return true;
    }
    // The agent grammars route the typed forms before any call; a near-miss goes to the model.
    const match = plan === null ? null : grammarMatch(trimmed, grammarContext());
    if (match !== null) {
      dispatch({ type: "chip_pressed", at: at(), text: trimmed });
      agentTurn(match);
      return true;
    }
    if (!canTurn()) return false;
    return startTurn(trimmed);
  };

  const resend = () => {
    const last = lastTyped(getState());
    if (last !== null) send(last.text);
  };

  /** False when the chip did nothing: a turn is running, or a second "Look into this" only scrolled to the round. */
  const chip = (id: ChipId): boolean => {
    const state = getState();
    if (state.stream.kind !== "idle") return false;
    const echo = (chipId: ChipId) => dispatch({ type: "chip_pressed", at: at(), chipId, text: chipLabel(chipId) });
    switch (id) {
      case "do_it_for_me": {
        // Section 8: the app's own recipe, every row ticked, no model call; with nothing to batch the walk's own first card; then the walk goes on.
        const next = nextStep();
        const plan = bridge.plan;
        echo(id);
        const rows = recipeRows(deps.allowed());
        const seed = plan === null ? null : recipeSeed(buildRecipe(plan, { ...deps.allowed(), batch: rows }, { reportId: plan.reportId }, null), plan, rows);
        const first = seed ?? (next === null ? null : seedForStep(next));
        if (first === null) {
          if (bridge.active === null) endIfDone();
          else answer([], CHAT.stillChecking);
          return true;
        }
        startWalk(chipLabel(id), [first]);
        return true;
      }
      case "remind_tomorrow":
      case "remind_sunday": {
        // The card just declined, else the newest card naming a rule a reminder may still name.
        const target = newestCard(state, declined) ?? newestCard(state, (c) => c.card.ruleIds.some(remindable));
        echo(id);
        const first = target?.card.ruleIds[0];
        if (first !== undefined) remindRule(first, id === "remind_tomorrow" ? "tomorrow" : "sunday");
        return true;
      }
      case "what_if": {
        const ruleId = newestCard(state, namesRule)?.card.ruleId ?? null;
        echo(id);
        if (ruleId !== null) whatIf(ruleId);
        return true;
      }
      case "write_up":
        echo(id);
        writeUp();
        return true;
      case "look_into": {
        // A second ask while a round is on screen or its ack is out does nothing but scroll to it (2b); no echo, as with a chip pressed mid-turn.
        if (roundBusy()) return false;
        echo(id);
        lookIntoChip();
        return true;
      }
      case "watch_closer":
        echo(id);
        closer();
        return true;
      case "what_checked":
        echo(id);
        whatChecked();
        return true;
      case "what_is_urgent": {
        const step = urgentStep();
        echo(id);
        if (step === null) return true;
        const seed = seedForStep(step);
        const id0 = ruleIdsOf(step)[0];
        const g = id0 === undefined ? null : guidedFor(id0);
        answer([seed], g === null ? CHAT.urgentLead : `${CHAT.urgentLead} ${g.headline}.`, g === null ? null : g.why);
        return true;
      }
      case "what_first": {
        const next = nextStep();
        echo(id);
        if (next !== null) answer([seedForStep(next)], CHAT.firstLead);
        else if (bridge.active !== null) answer([], CHAT.stillChecking);
        return true;
      }
      case "whats_next": {
        const next = nextStep();
        echo(id);
        // With the last undone step still rechecking there is nothing to offer yet and nothing to end; the app says so and the result lands on its own.
        if (next === null && bridge.active === null) endIfDone();
        else if (next !== null) answer([seedForStep(next)], CHAT.nextLead);
        else answer([], CHAT.stillChecking);
        return true;
      }
      case "show_list": {
        // The Plan screen's list: one row per rule of each fix, batch and show step; the locked count is a line, not a row.
        echo(id);
        const rows: CardSeed[] = [];
        for (const step of settledSteps()) {
          if (step.kind === "permission") continue;
          const seed = seedForStep(step);
          for (const ruleId of ruleIdsOf(step)) rows.push({ ...seed, rowHeadline: guidedFor(ruleId).headline });
        }
        const plan = bridge.plan;
        // The locked count follows the rows, and only when no notice in the transcript (the opening's) already says it.
        const meta = plan === null || deps.licensed() ? null : lockedMeta(plan.locked);
        const said = meta !== null && state.messages.some((m) => m.kind === "notice" && m.text === meta);
        dispatch({ type: "app_answered", at: at(), answer: { headline: CHAT.list, body: said ? null : meta, label: "list", cards: rows, rowsOnly: true } });
        return true;
      }
      case "check_again":
        echo(id);
        rescan();
        return true;
      case "leave_alone": {
        const card = newestCard(state);
        const ruleId = card?.card.ruleId ?? null;
        echo(id);
        if (ruleId === null) return true;
        answer([{ card: { kind: "accept", ruleId, ruleIds: [ruleId], severity: severityOf([ruleId]) }, step: null, item: null }]);
        return true;
      }
      case "why": {
        const text = whyFor(newestCard(state));
        if (text !== null && canTurn()) startTurn(text);
        return true;
      }
      case "try_again":
      case "send_again":
        resend();
        return true;
    }
  };

  const startStep = (card: Card, step: GuidedStep, passphrase?: string) => {
    if (bridge.doneStepIds.includes(step.id)) {
      const report = deps.report();
      const passes = report !== null && ruleIdsOf(step).every((id) => report.results.find((r) => r.ruleId === id)?.status === "pass");
      dispatch({ type: "card_stale", at: at(), cardId: card.id, line: passes ? CHAT.staleDone : CHAT.staleWaiting });
      return;
    }
    if (getState().working !== null) return;
    dispatch({ type: "card_started", cardId: card.id });
    bridge.run(step, passphrase);
  };

  const checkAgain = (cardId: string) => {
    const card = cardById(getState(), cardId);
    if (card?.step === undefined || card.step === null) return;
    // A failed card is not the working one, so the recheck names the card it settles.
    void bridge.checkAgain(card.step).then((s) => {
      if (s !== null) settled(s, cardId);
    });
  };

  const primary = (cardId: string, passphrase?: string) => {
    const state = getState();
    const card = cardById(state, cardId);
    if (card === null || (card.state !== "idle" && card.state !== "failed")) return;
    const { step } = card;
    // A failed card's primary reads the failure table: "Check again" is a free recheck, "Next" leaves the rules alone, the rest run again.
    if (card.state === "failed" && card.failure !== null && step !== null) {
      const copy = failureCopy(card.failure.error, card.failure.batch, card.card.ruleId !== null && paneFor(card.card.ruleId) !== null, deps.watchOn());
      if (copy.primary === "check_again") {
        checkAgain(cardId);
        return;
      }
      if (copy.primary === "next") {
        bridge.leaveAlone(step);
        result(cardId, "stale", CHAT.ok);
        continueWalk(step.id);
        afterSettle();
        return;
      }
    }
    // A step-less card is re-checked at the tap: its item may have left the allow-lists since the reply landed.
    const intent = INTENT_FOR[card.card.kind];
    if (intent !== undefined && !stillAllowed({ kind: intent, ruleId: card.card.ruleId }, deps.allowed())) {
      dispatch({ type: "card_stale", at: at(), cardId: card.id, line: CHAT.staleDone });
      return;
    }
    switch (card.card.kind) {
      case "batch": {
        if (step?.kind !== "batch") return;
        const allowed = deps.allowed();
        // Both batch cards re-read their ids against the live allow-lists at the tap; a busy scan and an empty tick set are no-ops, an empty run means every row settled elsewhere.
        if (!allowed.kinds.includes("fix_batch")) return;
        const wanted = card.recipe === null ? step.ruleIds : card.recipe.ticked;
        if (wanted.length === 0) return;
        const run = wanted.filter((id) => allowed.batch.includes(id));
        if (run.length === 0) dispatch({ type: "card_stale", at: at(), cardId: card.id, line: CHAT.staleDone });
        else startStep(card, { ...step, ruleIds: run }, passphrase);
        return;
      }
      case "fix":
      case "show":
      case "permission":
      case "question":
        if (step !== null) startStep(card, step, passphrase);
        return;
      case "lock":
        deps.openBuyPage();
        return;
      case "rescan":
        rescan();
        return;
      case "change_ai":
        deps.openConnect();
        return;
      case "watch":
        if (card.item !== null) deps.openFishy();
        else deps.checkWatch(cardId);
        return;
      case "accept":
        if (card.card.ruleId !== null) {
          bridge.accept([card.card.ruleId]);
          note("accepted", [card.card.ruleId]);
          result(cardId, "accepted", CHAT.accepted);
          // The walk goes on past an accepted rule; its recipe card comes back with the row gone.
          if (step !== null) continueWalk(step.id);
          else if (getState().walking) deps.scheduleWalk();
          afterSettle();
        }
        return;
      case "snooze":
        if (card.card.ruleId !== null) {
          const target = bridge.plan?.steps.find((s) => ruleIdsOf(s).includes(card.card.ruleId as RuleId)) ?? null;
          if (target !== null) bridge.later(target);
          note("snoozed", [card.card.ruleId]);
          result(cardId, "snoozed", LATER_FLASH);
          afterSettle();
        }
        return;
      case "details":
        if (card.card.ruleId !== null) deps.navigate({ name: "finding", ruleId: card.card.ruleId });
        return;
      case "write_up":
        if (card.writeUpText !== null) {
          void deps.clipboard(card.writeUpText).then((ok) => {
            if (ok) {
              dispatch({ type: "card_copied", at: at(), cardId });
              dispatch({ type: "explain_state", text: ACTIVITY.writeUp.copied });
            } else dispatch({ type: "notice_added", at: at(), text: ACTIVITY.writeUp.copyFailed, wayOut: null });
          });
        }
        return;
      case "explain":
        return;
    }
  };

  /** "Do this later" on a step card, by link or typed: the step is put off through the bridge and the card resolves; false for a kind with no deferral. */
  const defer = (cardId: string, step: GuidedStep, kind: ChatCardKind): boolean => {
    if (kind !== "fix" && kind !== "batch" && kind !== "permission" && kind !== "show" && kind !== "question") return false;
    if (step.kind === "show" && step.question !== null) {
      bridge.answerNo(step);
      note("snoozed", [step.ruleId]);
      result(cardId, "snoozed", QUESTION.flash);
    } else {
      const asked = bridge.later(step);
      note("snoozed", ruleIdsOf(step));
      result(cardId, "snoozed", step.kind === "permission" ? CHAT.ok : LATER_FLASH);
      if (asked.length > 0) answer(asked.map((id) => ({ card: { kind: "accept", ruleId: id, ruleIds: [id], severity: severityOf([id]) }, step: null, item: null })));
    }
    continueWalk(step.id);
    afterSettle();
    return true;
  };

  const link = (cardId: string) => {
    const state = getState();
    const card = cardById(state, cardId);
    if (card === null || (card.state !== "idle" && card.state !== "failed")) return;
    const { step } = card;
    switch (card.card.kind) {
      case "fix":
      case "batch":
      case "permission":
      case "show":
      case "question":
        if (step !== null) defer(cardId, step, card.card.kind);
        return;
      case "lock":
        bridge.snoozePaywall();
        dispatch({ type: "lock_dismissed" });
        return;
      case "watch":
        if (card.item !== null) deps.acknowledge(card.item.signalId);
        result(cardId, "snoozed", CHAT.ok);
        return;
      case "accept":
        result(cardId, "stale", CHAT.ok);
        return;
      case "rescan":
      case "change_ai":
      case "snooze":
      case "details":
      case "explain":
      case "write_up":
        return;
    }
  };

  const licenceAccepted = (cardId: string) => {
    const steps = bridge.unlock();
    result(cardId, "unlocked", PAYWALL.thanks);
    if (steps.length > 0) answer(steps.map(seedForStep));
  };

  return {
    send: (text) => send(text),
    chip,
    primary,
    link,
    checkAgain,
    promote: (rowId) => dispatch({ type: "row_promoted", at: at(), rowId }),
    promoteStep,
    stop: () => {
      const state = getState();
      if (state.stream.kind === "idle") return;
      deps.abort();
      pending.delete(state.stream.turnId);
      dispatch({ type: "stopped", at: at(), turnId: state.stream.turnId });
    },
    licenceAccepted,
    save,
    toggleRecipe: (cardId, ruleId) => dispatch({ type: "recipe_toggled", cardId, ruleId }),
    navigate: deps.navigate,
    draftConsumed: () => dispatch({ type: "draft_consumed" }),
    explainState: (text) => dispatch({ type: "explain_state", text }),
    settled: (s) => settled(s),
    afterSettle,
    walkNext,
    endIfDone,
    resend,
    resume,
  };
}

/** The things-count line of a batch result, for the hook's "Done. 3 things fixed." fallback. */
export function fixedLine(n: number): string {
  return `Done. ${things(n)} fixed.`;
}
