import type { Dispatch } from "react";
import type { Allowed, ChatCall, ChatCardKind, ChatEventInput, ChatInput, ChatIntent, ChatOutcome, ChatResult, ExplainerContext, ExplainerPort, GuidedStep, IntentKind, InvestigateAck, RemindWhen, RuleId, ScanReport, SignalId, Tally, WatchState, WriteUpStrings, SecurityMemoryQuery } from "@talos/core";
import { CHAT_LIMITS, askWhyQuestion, buildRecipe, buildWriteUp, cardsFromRelated, clampChatHistory, clampChatQuestion, convertedShowStep, hiddenCount, historyFor, lockedFor, setAsideCount, stillAllowed, toAllowedInput, whatIfFor } from "@talos/core";
import { GRADE_LABELS, formatTime } from "../app/labels";
import { HOME } from "../app/router";
import type { Route } from "../app/router";
import { rulePasses } from "../scan/machine";
import type { ChatBridge, ChatSettled, DoneRow } from "../guided/state";
import { ACTIVITY, CHAT, END, FIRST_RUN, JOURNAL, LATER_FLASH, QUESTION, RESULT, SHOW, WATCH, WATCH_ON, failureCopy } from "../guided/copy";
import { findingFor, guidedFor, paneFor, ruleIdsOf, severityFor } from "../guided/plan";
import { acceptMatches, acceptSelection } from "./accept-grammar";
import { cardFor, recipeSeed, seedForStep, severityOf, watchCard, writeUpCard } from "./cards";
import { chipLabel } from "./chips";
import { PLANLESS_KINDS, grammarMatch } from "./grammar";
import type { GrammarContext, GrammarMatch } from "./grammar";
import { hasWords, machineText } from "./guard";
import type { ChatHandlers } from "./handlers";
import { readScope } from "../journal/scope";
import { scopeLines } from "./scope-lines";
import type { AppAnswer, CardFailure, CardSeed, ChatAction, ChatMessage, ChatState, ChipId, RecipeCardState, RoundRefusal, WayOut } from "./state";
import { openingLines } from "./reduce";
import { nextWalkStep, walkChecklist } from "./walk";
import { closingTitle, laterRowIds, orderRows, plainFixIds, primaryLabel, resultRows, settledOf, stillOpen } from "../checkup/rows";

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
  /** Unlicensed, the no-AI refusal that names the route that works (DESIGN-TIERS 1.3); absent or null keeps CHAT.noAi with Connect. */
  noAiRefusal?(): { readonly text: string; readonly wayOut: WayOut } | null;
  softwareReview?(): string | null;
  protectionStatus?(): Promise<readonly string[]>;
  securityRecall(query: SecurityMemoryQuery): Promise<AppAnswer>;
  memoryVersion?(): number;
  /** Identity of the transcript and entitlement that own a local status read. */
  localAnswerKey?(): unknown;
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
  /* CHAT LINES region (DESIGN-HOME-V2 section 3): the pacer for "What are you reading?" and the AI switch for the refusal line. */
  /** The area being read and the count of areas done, from the scan pacer. */
  pacer(): { area: string | null; revealed: number; of: number };
  /** False when no AI is connected or the switch is off: a free question answers the refusal with the Connect link. */
  aiUsable(): boolean;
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
  /** The panel scrolls the row into view and flashes it (the typed "do it for me", "Show me in the list"). */
  scrollToRow(ruleId: RuleId): void;
  /** The panel's live tally (checkup/tally.ts chatTally), so the closing line counts what the band counts; null falls back to the steps. */
  tally(): Tally | null;
}

const ALL_CHIPS: readonly ChipId[] = ["do_it_for_me", "what_is_urgent", "what_first", "whats_next", "show_list", "check_again", "leave_alone", "why", "try_again", "send_again", "remind_tomorrow", "remind_sunday", "what_if", "write_up", "look_into", "watch_closer", "what_checked", "your_week", "what_read", "leaves_mac", "what_reading"];

/** The five app-answer kinds the model may name (DESIGN-AGENT 2b, 2e, 2f, 2g, 2h); they run after the cards land, in the model's order. */
const PENDING_KINDS: readonly IntentKind[] = ["remind_rule", "what_if", "write_up", "investigate", "close_watch"];
/** 2i: a card whose primary changes the Mac is drawn live whatever the model's order. */
const MAC_CHANGING: readonly ChatCardKind[] = ["fix", "batch", "show"];
const ACCEPT_CHOICE_PROMPT = "Which finding would you like to leave alone?";

/** The chip whose label the typed text equals, case-insensitive; null otherwise. */
export function chipFromText(text: string): ChipId | null {
  const wanted = text.trim().toLowerCase();
  return ALL_CHIPS.find((id) => chipLabel(id).toLowerCase() === wanted) ?? null;
}

function cardById(state: ChatState, cardId: string): Card | null {
  return state.messages.find((m): m is Card => m.kind === "card" && m.id === cardId) ?? null;
}

/** The newest card in the log; the panel's result card names every row, so it is never "the newest card" here (idleResult reads it). */
function newestCard(state: ChatState, where: (card: Card) => boolean = () => true): Card | null {
  for (let i = state.messages.length - 1; i >= 0; i -= 1) {
    const m = state.messages[i];
    if (m?.kind === "card" && m.card.kind !== "result" && where(m)) return m;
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
  /** Opens one current manual fix in the panel. It does not run the fix or change a setting. */
  reviewRule(ruleId: RuleId): boolean;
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
  /** "Do it now" on a put-off panel row: true when its card landed in the panel slot, false when the Full check-up should open instead. */
  doNow?(ruleId: RuleId): boolean;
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
  locked: ACTIVITY.writeUp.locked,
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
  // The paywall step is drawn as the result card's lock rows, never as a step card; the bridge leaves it out of undone().
  const undoneSteps = () => bridge.undone();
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
  // CHECKUP region (DESIGN-SIMPLE section 8): checking again is the full version's; the stopped and failed buttons are not this path.
  const rescan = () => {
    if (!deps.licensed()) {
      dispatch({ type: "notice_added", at: at(), text: ACTIVITY.refuse.full_version_recheck, wayOut: { kind: "link", label: ACTIVITY.links.settings, route: { name: "settings" } } });
      return;
    }
    note("rescanned", []);
    bridge.rescan();
    void deps.explainer().then((port) => port.reset?.()).catch(() => undefined);
  };

  const seedsForIntents = (result: ChatResult, allowed: Allowed): { cards: CardSeed[]; related: CardSeed[]; pending: ChatIntent[] } => {
    const plan = bridge.plan;
    if (plan === null) return { cards: [], related: [], pending: [] };
    const cards: CardSeed[] = [];
    const pending: ChatIntent[] = [];
    const report = deps.report();
    const passes = (id: RuleId) => report !== null && rulePasses(report, id);
    // Only the validated intents draw cards: a turn the model pointed nowhere attaches nothing (seamless chat pass).
    for (const intent of result.intents) {
      // A details or explain card would name a passing rule by its problem, so none is drawn; the reply stands alone.
      if ((intent.kind === "open_details" || intent.kind === "explain_rule") && intent.ruleId !== null && passes(intent.ruleId)) continue;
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
    const historyFrom = getState().historyFrom;
    return {
      context,
      // A key that turned a remote provider on starts its history there: the on-device turns never leave this Mac (DESIGN-TIERS 2.7).
      history: clampChatHistory(historyFor(messages.filter((m) => historyFrom === 0 || m.at > historyFrom)), deps.provider()),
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
    return { input: built, allowed: deps.allowed(), locked: plan === null ? [] : lockedFor(plan, { licensed: deps.licensed() }) };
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
    // CHAT LINES region: while the panel's result card is idle the panel is the list, so the recipe card lands as "Show me in the list" and no walk starts.
    if (seeds.cards.some((c) => c.recipe !== undefined) && !getState().walking && idleResult() === null) startWalk(null, [], false);
    dispatch({ type: "model_ready", at: at(), turnId, result: result.value, cards: seeds.cards, related: seeds.related, lockedMeta: meta });
    for (const intent of seeds.pending) pendingIntent(intent);
  };

  /* WALK region (DESIGN-HOME-V2 section 2, stage 3): while a result card exists the panel is the walk's home and its noted rows are the checklist. */
  /** The result card on the panel, idle or settled; null before the opening and on the model recipe's own walk. */
  const resultCard = (): Card | null => [...getState().messages].reverse().find((m): m is Card => m.kind === "card" && m.card.kind === "result") ?? null;
  /** True while the walk's cards are the panel's: a filter is set, or the result card has run; an idle result card leaves a chip's or model's walk in the log. */
  const walkOnPanel = (): boolean => {
    const card = resultCard();
    return getState().walkFilter !== null || (card !== null && card.state !== "idle");
  };
  /** The walk's idle card in the panel slot while the panel is the walk's home; a chip then points at it instead of landing a second card. */
  const panelWalkCard = (): Card | null => (walkOnPanel() ? newestCard(getState(), (c) => c.slot === "panel" && c.state === "idle") : null);
  /** A one-line app turn grouped under the previous one, as the ready and diagnosing lines are. */
  const phaseLine = (text: string) => dispatch({ type: "app_answered", at: at(), answer: { headline: null, body: text, label: "phase", cards: [] } });

  /** The walk message with its checklist (2c); `cards` land under it, or none when the caller lands them itself. A recipe card carries its own promise, so the one-at-a-time lead is dropped under it. */
  /** `panel` is true when the caller set the filter in this same tick (the state lags the dispatch), so the cards take the panel slot. */
  const startWalk = (headline: string | null, cards: readonly CardSeed[] = [], lead = cards[0]?.recipe === undefined, panel = false) => {
    bridge.setWalking(true);
    walkCursor = null;
    if (!panel && !walkOnPanel()) {
      dispatch({ type: "app_answered", at: at(), answer: { headline, body: lead ? ACTIVITY.plan.lead : null, label: "walk", checklist: walkChecklist(undoneSteps()), cards, walking: true } });
      return;
    }
    // No checklist message: the cards take the panel slot, and a filter over every undone step stands in for null so the walk ends through endWalk.
    if (!panel) dispatch({ type: "walk_filter_set", filter: getState().walkFilter ?? undoneSteps().flatMap(ruleIdsOf) });
    for (const seed of cards) dispatch({ type: "card_appended", at: at(), seed: { ...seed, slot: "panel" } });
    if (headline !== null) notice(CHAT.ok);
  };

  /** Every idle recipe card and row follows allowed.batch; the hook runs the same pass when the plan or the done list changes. A busy scan empties the list, so it decides nothing. */
  const narrowRecipes = () => {
    const allowed = deps.allowed();
    if (!allowed.kinds.includes("fix_recipe")) return;
    if (getState().messages.some((m) => (m.kind === "card" && m.state === "idle" && m.recipe !== null) || (m.kind === "row" && m.seed.recipe !== undefined))) dispatch({ type: "recipe_narrowed", at: at(), ruleIds: allowed.batch, single: allowed.fix });
  };

  const answer = (cards: readonly CardSeed[], headline: string | null = null, body: string | null = null, extra: { walking?: boolean; rowsOnly?: boolean } = {}) =>
    dispatch({ type: "app_answered", at: at(), answer: { headline, body, label: "answer", cards, ...extra } });

  /** The closing line (DESIGN-HOME-V2 section 2): fixed and still-open counts, the next-time line, no rows; the panel draws the rows. */
  const close = () => {
    if (bridge.plan === null) return;
    const plan = bridge.endPlan() ?? bridge.plan;
    const fixed = bridge.fixed.length;
    const tally = deps.tally();
    // Items, never steps: a batch of four left undone is four; the permission step never counts.
    const open = tally === null ? bridge.undone().length + (deps.licensed() ? 0 : plan.locked.length) : stillOpen(tally, settledOf(bridge)).length;
    const title = closingTitle({ fixed, open, later: tally?.setAside.later.length ?? 0, aside: tally === null ? 0 : setAsideCount(tally) });
    dispatch({ type: "end_reached", at: at(), title, body: deps.watchOn() ? WATCH_ON.nextTime : END.nextTime, groups: [], brief: null });
    bridge.setWalking(false);
    dispatch({ type: "walk_ended" });
  };
  const endIfDone = () => {
    if (atEnd()) close();
  };
  /** The panel's walk ends when no undone step is left inside the filter; the unticked rows stay undone and count as still open. */
  const endWalk = () => {
    if (getState().walkFilter !== null) close();
  };

  // The lock lives on the result rows (DESIGN-SIMPLE section 7); no lock card lands after the free steps settle.
  const afterSettle = () => {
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
    // WALK region: after the result card's batch the walk runs over the ticked noted rows, plus the pane a row that did not change was routed to.
    const settledCard = cardById(getState(), cardId);
    const panelBatch = settledCard?.card.kind === "result" && read.failure === null;
    if (panelBatch) {
      const later = settledCard?.recipe?.tickedLater ?? [];
      setWalkFilter(later);
      if (laterSteps(later).length > 0 || undoneSteps().some(routedFromBatch)) phaseLine(CHAT.lines.done.replace("{n}", String(read.rows.filter((r) => r.ok).length)));
    }
    // The state lags the filter dispatch, so the panel's batch schedules the walk itself; the tick reads the filter once it has landed.
    if (read.failure === null && (panelBatch || getState().walking)) deps.scheduleWalk();
    afterSettle();
  };

  /* AGENT part B region (docs/design/DESIGN-AGENT.md 2b, 2c, 2e, 2f, 2g, 2h, section 3): the app answers, the round, the closer watch and the refusals. */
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

  /** A typed reminder that named nothing: the one open card's rule when exactly one idle card can take it, else one line asking which. */
  const remindOpen = (when: RemindWhen) => {
    const open = getState().messages.filter((m): m is Card => m.kind === "card" && m.state === "idle" && m.card.kind !== "result" && m.card.ruleIds.some(remindable));
    const first = open.length === 1 ? open[0]!.card.ruleIds.find(remindable) : undefined;
    if (first !== undefined) remindRule(first, when);
    else lines(CHAT.remindWhich);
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
        const { headline, scope } = scopeLines(doc, { watchOn: deps.watchActiveNow(), watch: deps.watchState() });
        dispatch({ type: "app_answered", at: at(), answer: { headline, body: null, label: "scope", cards: [], scope } });
      })
      // A read that fails answers with the empty line rather than leaving the chip echo alone.
      .catch(() => dispatch({ type: "app_answered", at: at(), answer: { headline: null, body: null, label: "scope", cards: [], scope: { lines: [JOURNAL.empty], gaps: [], hint: null } } }));
  };

  let statusPending: { readonly key: unknown } | null = null;
  let recallPending: { readonly key: unknown } | null = null;
  const recallSecurity = (query: SecurityMemoryQuery, text: string) => {
    const key = deps.localAnswerKey?.();
    if (recallPending !== null && recallPending.key === key) return;
    const request = { key, id: `memory-${getState().seq}` };
    recallPending = request;
    dispatch({ type: "chip_pressed", at: at(), text: text.length > 240 ? `${text.slice(0, 240)}…` : text, memoryRequestId: request.id, memoryVersion: deps.memoryVersion?.() ?? 0 });
    dispatch({ type: "security_memory_loading", reading: true });
    const current = () => recallPending === request && deps.localAnswerKey?.() === key;
    void Promise.resolve().then(() => current() ? deps.securityRecall(query) : null)
      .then(answer => { if (answer !== null && current()) dispatch({ type: "app_answered", at: at(), answer: { ...answer, ...(answer.memory == null ? {} : { memory: { ...answer.memory, requestId: request.id } }) } }); })
      .catch(() => { if (current()) dispatch({ type: "app_answered", at: at(), answer: {
        headline: "Security memory is unavailable", body: "Saved activity could not be read. Open History to try again. This does not establish that nothing happened.", label: "memory",
        memory: { requestId: request.id, version: deps.memoryVersion?.() ?? 0, query: {}, items: [], total: 0, gaps: ["The local activity read did not complete."] },
      } }); })
      .finally(() => { if (recallPending === request) { recallPending = null; dispatch({ type: "security_memory_loading", reading: false }); } });
  };
  const protectionStatus = () => {
    const key = deps.localAnswerKey?.();
    if (statusPending !== null && statusPending.key === key) return;
    const request = { key };
    statusPending = request;
    const current = () => statusPending === request && deps.localAnswerKey?.() === key;
    void Promise.resolve().then(() => current() ? deps.protectionStatus?.() ?? ["Protection status is unavailable."] : null)
      .catch(() => ["Protection status is unavailable. No scan or AI request was started."])
      .then(body => { if (body !== null && current()) dispatch({ type: "app_answered", at: at(), answer: { headline: "Protection status", body: body.join("\n"), label: "scope", cards: [] } }); })
      .finally(() => { if (statusPending === request) statusPending = null; });
  };

  const agentTurn = (match: Exclude<GrammarMatch, { kind: "security_recall" }>) => {
    switch (match.kind) {
      case "email_review":
        deps.navigate({ name: "home", panel: "email" });
        return;
      case "protection_status":
        protectionStatus();
        return;
      case "what_checked":
        whatChecked();
        return;
      case "remind":
        if (match.ruleId !== null) remindRule(match.ruleId, match.when);
        else remindOpen(match.when);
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
      case "review_all":
        guideAll(true);
        return;
      case "do_it_for_me":
        tickAll();
        return;
      case "what_read":
        whatRead();
        return;
      case "leaves_mac":
        leavesMac();
        return;
      case "what_reading":
        whatReading();
        return;
    }
  };

  /* CHAT LINES region (DESIGN-HOME-V2 section 3): the three fixed answers, zero calls, no plan needed. */
  const lines = (...texts: string[]) => dispatch({ type: "app_answered", at: at(), answer: { headline: null, body: texts.join("\n"), label: "answer", cards: [] } });
  const whatRead = () => lines(FIRST_RUN.reads, FIRST_RUN.neverReads);
  const leavesMac = () => lines(CHAT.leavesMac, FIRST_RUN.neverReads);
  const whatReading = () => {
    const p = deps.pacer();
    const counts = (text: string) => text.replace("{n}", String(p.revealed)).replace("{m}", String(p.of));
    lines(p.area === null ? counts(CHAT.readingNowNone) : counts(CHAT.readingNow).replace("{area}", p.area));
  };
  /** No AI connected: the one refusal line with the Connect link; never a call. */
  const refuseNoAi = () => {
    const free = deps.noAiRefusal?.() ?? null;
    if (free !== null) notice(free.text, free.wayOut);
    else notice(CHAT.noAi, { kind: "link", label: CHAT.connectLink, route: { name: "connect", returnTo: HOME } });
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
      const watch = deps.watchState();
      const item = watch?.items.find((i) => i.signalId === signalId) ?? null;
      // Seeded with when it was noticed, as useChat's round path does, so the card stops offering the fishy flow once it ran.
      if (item !== null) dispatch({ type: "card_appended", at: at(), seed: { ...watchCard(item), noticedAt: item.changedAt ?? watch?.lastCheckAt ?? null } });
    } else if (intent.kind === "investigate" && intent.ruleId !== null) {
      const step = stepForRule(intent.ruleId);
      const seed: CardSeed = step === null ? { card: { kind: "details", ruleId: intent.ruleId, ruleIds: [intent.ruleId], severity: severityOf([intent.ruleId]) }, step: null, item: null } : seedForStep(step);
      dispatch({ type: "card_appended", at: at(), seed });
    }
  };

  // The reminder targets are the undone, later and just-declined ids less the accepted; the newest card's first rule covers a batch card.
  const grammarContext = (): GrammarContext => ({ undone: remindableIds(), failing: deps.allowed().whatIf, newestRuleId: newestCard(getState())?.card.ruleIds[0] ?? null, snoozable: deps.allowed().snooze, resultOpen: idleResult() !== null });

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

  const reviewRule = (ruleId: RuleId): boolean => {
    const state = getState();
    if (state.working !== null || state.stream.kind !== "idle" || !deps.allowed().show.includes(ruleId)) return false;
    if (deps.report()?.results.find(result => result.ruleId === ruleId)?.status !== "fail") return false;
    const step = settledSteps().find(step => step.kind === "show" && step.ruleId === ruleId);
    if (step === undefined) return false;
    dispatch({ type: "card_appended", at: at(), seed: { ...seedForStep(step), slot: "panel" } });
    walkCursor = step.id;
    return true;
  };

  /* CHECKUP region: "Do it now" on a put-off row (the owner's report of 2026-10-20). */
  const doNow = (ruleId: RuleId): boolean => {
    if (getState().working !== null) return false;
    const step = bridge.bringBack?.(ruleId) ?? null;
    if (step === null) return false;
    // The chat says the new count, so it agrees with the band after the opening's "wait on you" line.
    const toFix = deps.tally()?.toFix ?? [ruleId];
    lines(...openingLines(toFix, toFix.length));
    dispatch({ type: "card_appended", at: at(), seed: { ...seedForStep(step), slot: "panel" } });
    return true;
  };

  const walkNext = (): boolean => {
    const state = getState();
    if (!state.walking || state.working !== null) return false;
    // A card the person tapped up between the result and the tick is the live one; the timer leaves it.
    if (newestCard(state, (c) => c.state === "idle" && c.live) !== null) return false;
    // The walk continues from the row after the one resolved (2c), then wraps to the first undone inside the filter; the routed pane of a batch row comes first.
    const next = nextWalkStep(bridge.plan?.steps ?? [], undoneSteps(), state.walkFilter, walkCursor, routedFromBatch);
    if (next === null) {
      if (state.walkFilter === null) endIfDone();
      else endWalk();
      return false;
    }
    // WALK region: the panel's walk lands the next step in its slot; the reducer drops any log row naming it.
    if (walkOnPanel()) {
      dispatch({ type: "card_appended", at: at(), seed: { ...seedForStep(next), slot: "panel" } });
      return true;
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
    const lastMessage = state.messages.at(-1);
    const pendingAccept = lastMessage?.kind === "app" && lastMessage.headline === ACCEPT_CHOICE_PROMPT ? deps.allowed().accept : [];
    const selected = acceptSelection(trimmed, pendingAccept);
    if (selected !== null) {
      dispatch({ type: "chip_pressed", at: at(), chipId: "leave_alone", text: trimmed });
      answer([{card:{kind:"accept",ruleId:selected,ruleIds:[selected],severity:severityOf([selected])},step:null,item:null}]);
      return true;
    }
    // A chip label that did nothing (a second "Look into this" mid-round) leaves the draft in the field.
    const chipId = chipFromText(trimmed);
    // CHECKUP region: the typed "Do it for me" ticks the result card's rows (DESIGN-SIMPLE section 3); the chip is not offered beside it.
    if (chipId === "do_it_for_me" && idleResult() !== null) {
      dispatch({ type: "chip_pressed", at: at(), chipId, text: trimmed });
      tickAll();
      return true;
    }
    if (chipId !== null) return chip(chipId);
    const plan = bridge.plan;
    if (plan !== null && /^(?:ignore|forget|leave)\s+(?:this|that|it)(?:\s+one)?(?:\s+alone)?[.!]*$/i.test(trimmed)) {
      const candidates = deps.allowed().accept;
      dispatch({ type: "chip_pressed", at: at(), chipId: "leave_alone", text: trimmed });
      const only = candidates.length === 1 ? candidates[0] : undefined;
      if (only !== undefined) answer([{card:{kind:"accept",ruleId:only,ruleIds:[only],severity:severityOf([only])},step:null,item:null}]);
      else if (candidates.length > 1) {
        answer([], ACCEPT_CHOICE_PROMPT, candidates.map(id => `“${guidedFor(id).headline}”`).join("\n"));
      } else lines("There is no finding here to leave alone.");
      return true;
    }
    const matches = plan === null ? [] : acceptMatches(trimmed, plan, bridge.doneStepIds);
    if (matches.length > 0) {
      dispatch({ type: "chip_pressed", at: at(), chipId: "leave_alone", text: trimmed });
      answer(matches.map((id) => ({ card: { kind: "accept", ruleId: id, ruleIds: [id], severity: severityOf([id]) }, step: null, item: null })));
      return true;
    }
    // The agent grammars route the typed forms before any call; a near-miss goes to the model.
    const match = grammarMatch(trimmed, grammarContext());
    if (match !== null && (plan !== null || PLANLESS_KINDS.includes(match.kind))) {
      if (match.kind === "protection_status" && statusPending !== null && statusPending.key === deps.localAnswerKey?.()) return false;
      if (match.kind === "security_recall" && recallPending !== null && recallPending.key === deps.localAnswerKey?.()) return false;
      if (match.kind === "security_recall") { recallSecurity(match.query, trimmed); return true; }
      dispatch({ type: "chip_pressed", at: at(), text: trimmed });
      agentTurn(match);
      return true;
    }
    // CHAT LINES region: before the result there is no plan to answer from; with no AI the refusal names Connect. Neither swallows the turn.
    if (plan === null) {
      dispatch({ type: "chip_pressed", at: at(), text: trimmed });
      notice(CHAT.waitForResult);
      return true;
    }
    if (!deps.aiUsable()) {
      dispatch({ type: "chip_pressed", at: at(), text: trimmed });
      refuseNoAi();
      return true;
    }
    if (!canTurn()) return false;
    return startTurn(trimmed);
  };

  const resend = () => {
    const last = lastTyped(getState());
    if (last !== null) send(last.text);
  };

  // Review is available without a model. Every executable step still needs its normal confirmation.
  const guideAll = (prioritizeUrgent = false) => {
    const software = deps.softwareReview?.();
    if (software) notice(software, { kind: "link", label: "Review software", route: { name: "software" } });
    const next = nextStep(); const plan = bridge.plan;
    const rows = recipeRows(deps.allowed());
    const seed = plan === null ? null : recipeSeed(buildRecipe(plan, { ...deps.allowed(), batch: rows }, { reportId: plan.reportId }, null), plan, rows);
    const urgent = prioritizeUrgent ? settledSteps().find((step) => ruleIdsOf(step).some((id) => severityFor(id) === "critical")) : undefined;
    const first = urgent ? seedForStep(urgent) : seed ?? (next === null ? null : seedForStep(next));
    if (first === null) { if (bridge.active === null) endIfDone(); else answer([], CHAT.stillChecking); return; }
    startWalk("Let’s review your security", [first]);
  };

  /** False when the chip did nothing: a turn is running, or a second "Look into this" only scrolled to the round. */
  const chip = (id: ChipId): boolean => {
    const state = getState();
    if (state.stream.kind !== "idle") return false;
    const echo = (chipId: ChipId) => dispatch({ type: "chip_pressed", at: at(), chipId, text: chipLabel(chipId) });
    switch (id) {
      case "do_it_for_me": {
        echo(id);
        guideAll();
        return true;
      }
      case "remind_tomorrow":
      case "remind_sunday": {
        // The card just declined, else the newest card naming a rule a reminder may still name.
        const target = newestCard(state, declined) ?? newestCard(state, (c) => c.card.ruleIds.some(remindable));
        echo(id);
        const first = target?.card.ruleIds[0];
        const when = id === "remind_tomorrow" ? "tomorrow" : "sunday";
        // No card to stand for: the same zero-call answer as the typed form.
        if (first !== undefined) remindRule(first, when);
        else remindOpen(when);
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
        if (step === null) {
          lines(CHAT.urgentNone);
          return true;
        }
        const seed = seedForStep(step);
        const id0 = ruleIdsOf(step)[0];
        const g = id0 === undefined ? null : guidedFor(id0);
        const headline = g === null ? CHAT.urgentLead : `${CHAT.urgentLead} ${g.headline}.`;
        // WALK region: with the walk's card idle in the panel the answer names the step and lands no second card; another step lands as a row.
        const onPanel = panelWalkCard();
        if (onPanel !== null && onPanel.step?.id === step.id) answer([], headline, g === null ? CHAT.lines.nextInPanel : `${g.why}\n${CHAT.lines.nextInPanel}`);
        else if (onPanel !== null) answer([seed], headline, g === null ? null : g.why, { rowsOnly: true });
        else answer([seed], headline, g === null ? null : g.why);
        return true;
      }
      case "what_first": {
        const next = nextStep();
        echo(id);
        if (next !== null && panelWalkCard() !== null) answer([], CHAT.firstLead, CHAT.lines.nextInPanel);
        else if (next !== null) answer([seedForStep(next)], CHAT.firstLead);
        else if (bridge.active !== null) answer([], CHAT.stillChecking);
        return true;
      }
      case "whats_next": {
        const next = nextStep();
        echo(id);
        // With the last undone step still rechecking there is nothing to offer yet and nothing to end; the app says so and the result lands on its own.
        if (next === null && bridge.active === null) endIfDone();
        else if (next !== null && panelWalkCard() !== null) answer([], CHAT.nextLead, CHAT.lines.nextInPanel);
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
        // CHAT LINES region: no settled step answers one line, no heading and no card (the owner's empty "The plan" heading).
        if (rows.length === 0) {
          const tally = deps.tally();
          // Free with no row to draw, the items to fix are all in the full version (DESIGN-TIERS 1.3).
          const hidden = tally === null ? 0 : hiddenCount(tally.toFix, tally);
          if (hidden > 0) {
            notice(hidden === 1 ? CHAT.listLockedOne : CHAT.listLocked.replace("{n}", String(hidden)), { kind: "link", label: RESULT.unlock, route: { name: "settings" } });
            return true;
          }
          // With everything set aside it counts what waits on the person, as the opening does (the owner's report of 2026-10-20).
          const aside = tally !== null && tally.toFix.length === 0 ? setAsideCount(tally) : 0;
          lines(aside === 0 ? CHAT.listEmpty : aside === 1 ? CHAT.lines.resultAsideOne : CHAT.lines.resultAside.replace("{n}", String(aside)));
          return true;
        }
        // The free version's count follows the rows, and only when no notice in the transcript already says it.
        const tally = deps.tally();
        const hidden = tally === null || deps.licensed() ? 0 : hiddenCount(tally.toFix, tally);
        const meta = hidden === 0 ? null : hidden === 1 ? CHAT.moreLockedOne : CHAT.moreLocked.replace("{n}", String(hidden));
        const said = meta !== null && state.messages.some((m) => m.kind === "notice" && m.text === meta);
        dispatch({ type: "app_answered", at: at(), answer: { headline: CHAT.list, body: said ? null : meta, label: "list", cards: rows, rowsOnly: true } });
        return true;
      }
      case "check_again":
        echo(id);
        rescan();
        return true;
      /* CHAT LINES region: the fixed-answer chips and the week. */
      case "what_read":
        echo(id);
        whatRead();
        return true;
      case "leaves_mac":
        echo(id);
        leavesMac();
        return true;
      case "what_reading":
        echo(id);
        whatReading();
        return true;
      case "your_week":
        echo(id);
        deps.navigate({ name: "week", returnTo: HOME });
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
        if (text === null) return true;
        if (!deps.aiUsable()) {
          echo(id);
          refuseNoAi();
          return true;
        }
        if (canTurn()) startTurn(text);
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

  const cancelWatch = (cardId: string) => {
    const state = getState();
    const card = cardById(state, cardId);
    if (card?.state !== "working" || card.card.kind !== "show" || card.step?.kind !== "show" || state.working !== cardId) return;
    if (!bridge.cancelShow(card.step)) return;
    dispatch({ type: "card_watch_cancelled", cardId });
  };

  /** An in-app fix asked for without a licence (DESIGN-TIERS 1.10): the refusal, and on a critical rule its free route, the pane's card or the link to its steps. */
  const refuseFix = (ruleIds: readonly RuleId[]) => {
    const critical = ruleIds.find((id) => severityFor(id) === "critical");
    const show = critical === undefined ? null : convertedShowStep(critical);
    if (show !== null) answer([seedForStep(show)], null, CHAT.lines.doItFree);
    else if (critical !== undefined) notice(CHAT.lines.doItFree, { kind: "link", label: RESULT.showHow, route: { name: "finding", ruleId: critical } });
    else lines(CHAT.lines.doItFree);
  };

  const primary = (cardId: string, passphrase?: string) => {
    const state = getState();
    const card = cardById(state, cardId);
    if (card === null || (card.state !== "idle" && card.state !== "failed")) return;
    const { step } = card;
    // A fix card landed under a licence that is gone: nothing runs in the app (DESIGN-TIERS 1.10).
    if (!deps.licensed() && (card.card.kind === "fix" || card.card.kind === "batch")) {
      refuseFix(card.card.ruleIds);
      return;
    }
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
      case "result":
        resultPrimary(card);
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
      // The third-Later ask of the walk-through is not asked here (DESIGN-SIMPLE section 3); the bridge still counts.
      bridge.later(step);
      note("snoozed", ruleIdsOf(step));
      result(cardId, "snoozed", step.kind === "permission" ? CHAT.ok : LATER_FLASH);
    }
    continueWalk(step.id);
    afterSettle();
    return true;
  };

  /* CHECKUP region (DESIGN-SIMPLE section 3 re-targeted on the panel): the result card's primary, its rows, the unlock and the typed forms. */
  type ResultCard = Card & { readonly recipe: RecipeCardState };
  /** The idle result card on the panel, with its recipe; null once it ran or before the opening. */
  const idleResult = (): ResultCard | null => {
    const card = [...getState().messages].reverse().find((m): m is Card => m.kind === "card" && m.card.kind === "result") ?? null;
    return card !== null && card.state === "idle" && card.recipe !== null ? (card as ResultCard) : null;
  };
  /** The walk over the ticked later rows: the filter and the bridge's flag; the hook's timer runs after the settle as it does today (walkNext reads the filter in the walk stage). */
  const setWalkFilter = (filter: readonly RuleId[]) => {
    dispatch({ type: "walk_filter_set", filter });
    bridge.setWalking(true);
  };
  /** The undone steps naming a ticked later row, in plan order; the permission step is never one. */
  const laterSteps = (ids: readonly RuleId[]): GuidedStep[] => undoneSteps().filter((s) => s.kind !== "permission" && ruleIdsOf(s).some((id) => ids.includes(id)));
  /**
   * "Fix these for me" or "Show me where": the ticked run rows go to the batch engine behind one tap (fix_preview_batch re-validates them);
   * with none ticked the first ticked later row lands as its own card. The walk over the other later rows follows the settle. Nothing ticked runs nothing.
   */
  const resultPrimary = (card: Card) => {
    if (card.recipe === null) return;
    // "Try again" after a batch that did not run (it was stopped, a timeout): the same ticks go again behind one tap.
    const retry = card.state === "failed" && card.failure !== null && card.step?.kind === "batch" && failureCopy(card.failure.error, card.failure.batch, false, deps.watchOn()).primary === "try_again";
    if (card.state !== "idle" && !retry) return;
    const allowed = deps.allowed();
    // A busy scan empties the lists: the tap is a no-op until it is ready.
    if (!allowed.kinds.includes("fix_batch")) return;
    const recipe = card.recipe;
    const run = recipe.ticked.filter((id) => allowed.batch.includes(id));
    const later = recipe.tickedLater.filter((id) => allowed.fix.includes(id) || allowed.show.includes(id));
    // Without a licence nothing runs in the app; the ticked panes still walk (DESIGN-TIERS 1.10).
    if (!deps.licensed() && recipe.ticked.some((id) => recipe.document.run.includes(id))) lines(CHAT.lines.doItFree);
    if (run.length > 0 && card.step?.kind === "batch") {
      // The state lags the dispatch, so whether the step runs is read before startStep; the filter is set only then, so a no-op tap leaves no walk behind.
      const runs = !bridge.doneStepIds.includes(card.step.id) && getState().working === null;
      if (runs && later.length > 0) setWalkFilter(later);
      startStep(card, { ...card.step, ruleIds: run });
      if (runs) phaseLine(CHAT.lines.working);
      return;
    }
    if (retry) return;
    const first = laterSteps(later)[0];
    if (first === undefined) return;
    // The filter first, so the card's settle promotes no log row; then the result card is done with and the first later step takes the panel slot.
    setWalkFilter(later);
    result(card.id, "checked", "");
    startWalk(null, [seedForStep(first)], false, true);
  };
  /** An accept card's primary, on the panel or in the log (the typed form), also removes the row from the idle result card (row_left_alone). */
  const primaryOnPanel = (cardId: string, passphrase?: string) => {
    const before = cardById(getState(), cardId);
    const target = idleResult();
    primary(cardId, passphrase);
    if (before === null || before.card.kind !== "accept" || before.card.ruleId === null || target === null) return;
    if (!stillAllowed({ kind: "accept_rule", ruleId: before.card.ruleId }, deps.allowed())) return;
    dispatch({ type: "row_left_alone", at: at(), cardId: target.id, ruleId: before.card.ruleId });
  };
  /** "Leave it alone" on an unticked row: the accept card lands in the panel slot, exactly as the chip does; no call, nothing runs. */
  const leaveAloneRow = (cardId: string, ruleId: RuleId) => {
    const card = idleResult();
    if (card === null || card.id !== cardId || !card.card.ruleIds.includes(ruleId)) return;
    if (!stillAllowed({ kind: "accept_rule", ruleId }, deps.allowed())) return;
    dispatch({ type: "card_appended", at: at(), seed: { card: { kind: "accept", ruleId, ruleIds: [ruleId], severity: severityOf([ruleId]) }, step: null, item: null, slot: "panel" } });
  };
  /** "Show me where" on the panel's permission line: the plan's step runs through the bridge (the continue note, then the pane); never while a card works. */
  const askPermission = () => {
    const step = (bridge.plan?.steps ?? []).find((s) => s.kind === "permission") ?? null;
    if (step === null || getState().working !== null) return;
    bridge.run(step);
  };
  /** The typed "do it for me": every row ticked, nothing runs; false with no idle result card, so the sentence goes to the model. */
  const tickAll = (): boolean => {
    const card = idleResult();
    if (card === null) return false;
    // A by-hand row has no tick; with no row to tick, the free version says what it does not do (DESIGN-TIERS 1.3).
    const byHand = new Set(card.recipe.document.later.filter((l) => l.reason === "by_hand").map((l) => l.ruleId));
    const tickable = card.card.ruleIds.filter((id) => !byHand.has(id));
    const button = primaryLabel(resultRows(tickable, { ...card.recipe, ticked: card.recipe.document.run, tickedLater: tickable }));
    if (button === null) {
      lines(CHAT.lines.doItFree);
      return true;
    }
    const before = card.recipe.ticked.length + card.recipe.tickedLater.length;
    dispatch({ type: "recipe_ticked_all", cardId: card.id });
    // The list scrolls into view (DESIGN-SIMPLE section 3) and the turn gets one zero-call line, so a typed sentence never ends on nothing.
    const top = orderRows(card.card.ruleIds)[0];
    if (top !== undefined) deps.scrollToRow(top);
    // The result label, so the chip row reads What's next? and Check again (DESIGN-SIMPLE section 4) rather than the offer's.
    const line = before < tickable.length ? CHAT.lines.ticked : CHAT.lines.tickedAlready;
    dispatch({ type: "app_answered", at: at(), answer: { headline: null, body: line.replace("{button}", button), label: "result", cards: [] } });
    return true;
  };
  /** A valid key on the result card: the locked rules become steps; the card redraws with the locks gone and the new rows ticked. `bridge.plan` lags a render, so the rows come from the steps unlock returned. */
  const licenceAcceptedOnPanel = (cardId: string) => {
    const card = cardById(getState(), cardId);
    if (card === null || card.card.kind !== "result" || card.recipe === null) {
      licenceAccepted(cardId);
      return;
    }
    const steps = bridge.unlock();
    const plan = bridge.plan;
    const allowed = deps.allowed();
    const old = card.recipe.document;
    const batchIds = steps.flatMap((s) => (s.kind === "batch" ? s.ruleIds : []));
    const newLater: RecipeCardState["document"]["later"][number][] = [];
    const plain: RuleId[] = [];
    for (const s of steps) {
      if (s.kind === "fix" && s.passphrase) newLater.push({ ruleId: s.ruleId, reason: "needs_passphrase" });
      else if (s.kind === "fix" && s.choice.kind !== "none") newLater.push({ ruleId: s.ruleId, reason: "needs_choice" });
      else if (s.kind === "fix") plain.push(s.ruleId);
      else if (s.kind === "show") newLater.push({ ruleId: s.ruleId, reason: "settings_link" });
    }
    // A locked rule the unlock gave no step is fixed by hand (011): its row links to the steps, as on the licensed card.
    const stepped = new Set(steps.flatMap((s) => ruleIdsOf(s)));
    for (const ruleId of old.locked) if (!stepped.has(ruleId)) newLater.push({ ruleId, reason: "by_hand" });
    const document = { ...old, run: [...new Set([...old.run, ...batchIds])], later: [...old.later, ...newLater.filter((l) => !old.later.some((o) => o.ruleId === l.ruleId))], locked: [] };
    const oldLater = card.card.ruleIds.filter((id) => !old.run.includes(id));
    const later = [...new Set([...oldLater, ...laterRowIds(document), ...plain, ...(plan === null ? [] : plainFixIds(plan, allowed, document))])].filter((id) => !document.run.includes(id));
    const ticked = [...new Set([...card.recipe.ticked, ...batchIds])];
    const batch = steps.find((s) => s.kind === "batch") ?? (card.step?.kind === "batch" ? card.step : null);
    const step = batch !== null && batch.kind === "batch" ? { ...batch, ruleIds: ticked } : card.step;
    dispatch({ type: "recipe_unlocked", at: at(), cardId, document, ticked, later, step });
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
        return;
      case "watch":
        if (card.item !== null) deps.acknowledge(card.item.signalId);
        result(cardId, "snoozed", CHAT.ok);
        return;
      case "accept":
        result(cardId, "stale", CHAT.ok);
        // "No, keep asking" on a typed accept card mid-walk: the walk goes on, unless its own card already waits in the panel.
        if (getState().walking && panelWalkCard() === null) deps.scheduleWalk();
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
    result(cardId, "unlocked", CHAT.thanks);
    if (steps.length > 0) answer(steps.map(seedForStep));
  };

  return {
    send: (text) => send(text),
    chip,
    primary: primaryOnPanel,
    link,
    checkAgain,
    cancelWatch,
    promote: (rowId) => dispatch({ type: "row_promoted", at: at(), rowId }),
    promoteStep,
    reviewRule,
    doNow,
    stop: () => {
      const state = getState();
      if (state.stream.kind === "idle") return;
      deps.abort();
      pending.delete(state.stream.turnId);
      dispatch({ type: "stopped", at: at(), turnId: state.stream.turnId });
    },
    licenceAccepted: licenceAcceptedOnPanel,
    save,
    toggleRecipe: (cardId, ruleId) => dispatch({ type: "recipe_toggled", cardId, ruleId }),
    toggleLater: (cardId, ruleId) => dispatch({ type: "recipe_toggled_later", cardId, ruleId }),
    leaveAloneRow,
    unlockToggle: (cardId) => dispatch({ type: "unlock_toggled", cardId }),
    scrollToRow: (ruleId) => deps.scrollToRow(ruleId),
    permission: askPermission,
    reopen: () => bridge.reopen(),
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
