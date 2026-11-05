import { aiStatus } from "./ai-status";
import { boundSecurityMemory, retireSecurityMemory } from "./memory-state";
import { CHAT_LIMITS } from "@talos/core";
import type { AiAvailability, DailyReading, ExplainerFailure, GuidedStep, ReportDiff, RuleId } from "@talos/core";
import type { ChatCard as CatalogueCard } from "@talos/core";
import { formatTime } from "../app/labels";
import { HOME } from "../app/router";
import { ACTIVITY, CHAT, EXPLAIN, FISHY, RESULT, SHOW } from "../guided/copy";
import { guidedFor, ruleIdsOf, severityFor } from "../guided/plan";
import { cardHeadline, lowerFirst, seedForStep, severityOf, things, watchCard } from "./cards";
import { remoteOf, waitingKey } from "./providers";
import type { AppAnswer, CardSeed, ChatAction, ChatAppRow, ChatMessage, ChatState, RecipeCardState, RoundRefusal, WayOut } from "./state";
import { sameChecklist, syncWalk } from "./walk";
import { lockedLineOf, primaryLabel, resultRows } from "../checkup/rows";

/** The pure reducer of docs/design/DESIGN-CHAT-UI.md section 4. An event that does not apply is ignored, never thrown. */

type Card = Extract<ChatMessage, { kind: "card" }>;
type Person = Extract<ChatMessage, { kind: "person" }>;
type Row = Extract<ChatMessage, { kind: "row" }>;

function alloc(state: ChatState): [string, ChatState] {
  return [`m${state.seq}`, { ...state, seq: state.seq + 1 }];
}

function announce(state: ChatState, text: string): ChatState {
  return { ...state, announce: { text, seq: state.announce.seq + 1 } };
}

function push(state: ChatState, message: ChatMessage): ChatState {
  return { ...state, messages: [...state.messages, message] };
}

function patch(state: ChatState, id: string, change: (m: ChatMessage) => ChatMessage): ChatState {
  return { ...state, messages: state.messages.map((m) => (m.id === id ? change(m) : m)) };
}

/** A related row reads "Details: ..." so it is not mistaken for a step row; a demoted recipe counts its ticked rows, since the row has no list to point at. */
function rowHeadline(seed: CardSeed): string {
  if (seed.rowHeadline !== undefined) return seed.rowHeadline;
  if (seed.recipe !== undefined) return `I can fix ${things(seed.recipe.ticked.length)} for you now.`;
  const headline = cardHeadline(seed);
  return seed.card.kind === "details" ? CHAT.detailsRow.replace("{headline}", headline) : headline;
}

/** Every idle or failed card becomes a row in place, so one card holds the primary; a failed row retries when promoted. A panel card stays where it is and only gives up the primary. */
function demoteIdle(state: ChatState): ChatState {
  const messages = state.messages.map((m): ChatMessage => {
    if (m.kind !== "card" || (m.state !== "idle" && m.state !== "failed")) return m;
    if (m.slot === "panel") return m.live ? { ...m, live: false } : m;
    const seed: CardSeed = { card: m.card, step: m.step, item: m.item, noticedAt: m.noticedAt, ...(m.writeUpText === null ? {} : { text: m.writeUpText }), ...(m.recipe === null ? {} : { recipe: m.recipe }) };
    return { id: m.id, kind: "row", at: m.at, cardId: m.cardId, seed, headline: rowHeadline(seed) };
  });
  return { ...state, messages, live: null };
}

function cardMessage(id: string, at: number, seed: CardSeed, live: boolean): Card {
  return { id, kind: "card", at, cardId: id, card: seed.card, step: seed.step, item: seed.item, noticedAt: seed.noticedAt ?? null, slot: seed.slot ?? "log", ...(seed.rating === undefined ? {} : { rating: seed.rating }), recipe: seed.recipe ?? null, state: "idle", live, outcome: null, result: null, rows: [], failure: null, writeUpText: seed.text ?? null, copiedAt: null, savedAt: null };
}

function rowMessage(id: string, at: number, seed: CardSeed): ChatMessage {
  return { id, kind: "row", at, cardId: id, seed, headline: rowHeadline(seed) };
}

/** Rows whose rules all settled go, so none lands later as a stale card. */
function dropSettledRows(state: ChatState, ruleIds: readonly RuleId[]): ChatState {
  if (ruleIds.length === 0) return state;
  return { ...state, messages: state.messages.filter((m) => !(m.kind === "row" && m.seed.card.ruleIds.length > 0 && m.seed.card.ruleIds.every((id) => ruleIds.includes(id)))) };
}

/** A details row with no step stays where it is until tapped; only step rows and the watch row step up on their own. */
function stepsUpAlone(row: Row): boolean {
  return !(row.seed.card.kind === "details" && row.seed.step === null);
}

/** The row to step up after a card settled: a watch row first, else the first row after the card, else the earliest. */
function nextRow(state: ChatState, cardId: string): Row | null {
  const rows = state.messages.filter((m): m is Row => m.kind === "row" && stepsUpAlone(m));
  const watch = rows.find((r) => r.seed.card.kind === "watch");
  if (watch !== undefined) return watch;
  const index = state.messages.findIndex((m) => m.id === cardId);
  return rows.find((r) => state.messages.indexOf(r) > index) ?? rows[0] ?? null;
}

/** The one rule a seed stands for; null for a batch, the lock, the watch and the write-up. */
function singleRule(seed: CardSeed): RuleId | null {
  return seed.card.ruleIds.length === 1 ? (seed.card.ruleIds[0] ?? null) : null;
}

function lastPersonIndex(state: ChatState): number {
  for (let i = state.messages.length - 1; i >= 0; i -= 1) if (state.messages[i]?.kind === "person") return i;
  return -1;
}

/** True when an open or failed card already names the seed's rule, or a row for it already sits in the current exchange. */
function rowCovered(state: ChatState, seed: CardSeed): boolean {
  const rule = singleRule(seed);
  if (rule === null) return false;
  const since = lastPersonIndex(state);
  // The panel's result card names every row, so it never covers a row in the log.
  return state.messages.some((m, i) => (m.kind === "card" && m.slot !== "panel" && (m.state === "idle" || m.state === "working" || m.state === "failed") && m.card.ruleIds.includes(rule)) || (m.kind === "row" && i > since && singleRule(m.seed) === rule));
}

/** Rows naming exactly the landing seed's rules go, wherever they sit: the card now holds them. */
function dropRowsFor(state: ChatState, seed: CardSeed): ChatState {
  const ids = seed.card.ruleIds;
  if (ids.length === 0) return state;
  const same = (m: ChatMessage) => m.kind === "row" && m.seed.card.ruleIds.length === ids.length && m.seed.card.ruleIds.every((id) => ids.includes(id));
  return { ...state, messages: state.messages.filter((m) => !same(m)) };
}

/** CHAT LINES region: the idle result card's rows; a log step card for them draws "Show me in the list" and never holds the primary. */
function panelRowsOf(state: ChatState): readonly RuleId[] {
  for (let i = state.messages.length - 1; i >= 0; i -= 1) {
    const m = state.messages[i];
    if (m?.kind === "card" && m.card.kind === "result") return m.state === "idle" ? m.card.ruleIds : [];
  }
  return [];
}

/** A step card the panel already lists lands without the primary: the panel's stays the window's one. Only an answer's or the model's card; a tapped row or a promoted step carries the primary. */
function listedSeed(state: ChatState, seed: CardSeed): boolean {
  if (seed.slot === "panel" || seed.step === null || seed.card.ruleIds.length === 0) return false;
  const rows = panelRowsOf(state);
  return rows.length > 0 && seed.card.ruleIds.every((id) => rows.includes(id));
}

/** The first seed lands as the live card, the rest as rows; a row for a rule already open or already listed is skipped. Nothing lands while a card works. */
function landCards(state: ChatState, at: number, seeds: readonly CardSeed[], answered = false): ChatState {
  let next = state;
  for (const [index, seed] of seeds.entries()) {
    const liveCard = index === 0 && next.working === null;
    if (!liveCard && rowCovered(next, seed)) continue;
    const [id, s] = alloc(next);
    // demoteIdle runs first so a card for the same rule becomes a row and then goes with the other rows for it.
    next = liveCard ? dropRowsFor(demoteIdle(s), seed) : s;
    if (liveCard && answered && listedSeed(next, seed)) {
      next = push(next, cardMessage(id, at, seed, false));
      continue;
    }
    next = liveCard ? { ...push(next, cardMessage(id, at, seed, true)), live: id } : push(next, rowMessage(id, at, seed));
  }
  return next;
}

function appMessage(id: string, at: number, answer: AppAnswer, since: ReportDiff | null = null, reading: DailyReading | null = null): ChatMessage {
  return {
    id,
    kind: "app",
    at,
    headline: answer.headline,
    body: answer.body,
    urgent: answer.urgent ?? null,
    rows: answer.rows ?? [],
    groups: answer.groups ?? [],
    since,
    reading,
    sourceLine: answer.source ?? null,
    label: answer.label,
    lead: answer.lead ?? null,
    checklist: answer.checklist ?? null,
    round: answer.round ?? null,
    scope: answer.scope ?? null,
    memory: answer.memory ?? null,
  };
}

/** The opening's live card: the step a due reminder names (2f), else the urgent step when a critical step is undone, else the batch, else the first step. */
export function openingStep(undone: readonly GuidedStep[], reminders: readonly RuleId[] = []): GuidedStep | null {
  const due = undone.find((s) => ruleIdsOf(s).some((id) => reminders.includes(id)));
  if (due !== undefined) return due;
  const critical = undone.find((s) => ruleIdsOf(s).some((id) => severityFor(id) === "critical"));
  if (critical !== undefined) return critical;
  return undone.find((s) => s.kind === "batch") ?? undone[0] ?? null;
}

/* CHAT LINES region (DESIGN-HOME-V2 section 3): the opening is two lines under the day divider; the turns before it stay above. */

/** The opening names actionable rows, then the panel action. With no fixes, it names set-aside items or unresolved checks. */
export function openingLines(ruleIds: readonly RuleId[], count: number = ruleIds.length, button: string | null = null, aside = 0, needsReview = false): string[] {
  const n = count;
  if (n === 0 && aside > 0) return [aside === 1 ? CHAT.lines.resultAsideOne : CHAT.lines.resultAside.replace("{n}", String(aside)), ...(needsReview ? [CHAT.lines.resultIncomplete] : [])];
  if (n === 0) return [needsReview ? CHAT.lines.resultIncomplete : CHAT.lines.resultNone];
  const critical = ruleIds.find((id) => severityFor(id) === "critical");
  const headline = critical === undefined ? null : lowerFirst(guidedFor(critical).headline);
  const first = headline === null ? (n === 1 ? CHAT.lines.resultCalmOne : CHAT.lines.resultCalm.replace("{n}", String(n))) : (n === 1 ? CHAT.lines.resultOne : CHAT.lines.result.replace("{n}", String(n))).replace("{headline}", headline);
  return button === null ? [first] : [first, CHAT.lines.tick.replace("{button}", button)];
}

/** The ready or diagnosing turn: ready starts the transcript over; diagnosing after a landed result starts over too, else it groups under the ready turn. */
function phaseOpened(state: ChatState, action: Extract<ChatAction, { type: "phase_opened" }>): ChatState {
  const body = (action.phase === "ready" ? CHAT.lines.ready : CHAT.lines.diagnosing).join("\n");
  const last = state.messages[state.messages.length - 1];
  if (last?.kind === "app" && last.label === "phase" && last.body === body) return state;
  const landed = state.messages.some((m) => m.kind === "app" && m.label === "opening");
  const fresh = action.phase === "ready" || landed;
  const base: ChatState = fresh ? { ...state, messages: [], stream: { kind: "idle" }, composer: state.composer.kind === "busy" ? { kind: "ready" } : state.composer, live: null, working: null, walking: false, walkFilter: null, unlockOpen: false } : state;
  const [id, s1] = alloc(base);
  const next = push(s1, appMessage(id, action.at, { headline: null, body, label: "phase" }));
  // The diagnosing line is not read out: the panel's progress line is the one status while a check runs.
  return action.phase === "diagnosing" ? next : announce(next, body.split("\n")[0] ?? "");
}

function opened(state: ChatState, action: Extract<ChatAction, { type: "opened" }>): ChatState {
  const { at, undone, diff, provider } = action;
  // A turn in flight is over with the old transcript, so a busy composer is ready again; a limit or sign-out line stands.
  // The turns typed before the result (the ready and diagnosing lines, the person's questions) stay above the day divider; a transcript that already holds an opening is the old check-up's and goes whole.
  const landed = state.messages.some((m) => m.kind === "app" && m.label === "opening");
  // The diagnosing turn reads in the past once the result lands under it.
  const diagnosing = CHAT.lines.diagnosing.join("\n");
  const needsReview = action.plan.unreadable > 0 || action.plan.worthALook.length > 0;
  const kept = landed ? [] : state.messages.filter((m) => m.kind !== "card" && m.kind !== "row").map((m) => (m.kind === "app" && m.label === "phase" && m.body === diagnosing ? { ...m, body: needsReview ? CHAT.lines.diagnosedIncomplete : CHAT.lines.diagnosed } : m));
  const base = { ...state, messages: kept, stream: { kind: "idle" as const }, composer: state.composer.kind === "busy" ? { kind: "ready" as const } : state.composer, draft: state.draft, live: null, working: null, walking: false, provider, walkFilter: null, unlockOpen: false };
  const seed = action.resultSeed;
  const ruleIds = seed === null ? undone.flatMap(ruleIdsOf) : seed.card.ruleIds;
  // The seed's locked rows count with the band's (resultSeed empties them when licensed); the urgent headline is searched over the unlocked rows.
  const locked = seed?.recipe === undefined ? 0 : seed.recipe.document.locked.filter((id) => !ruleIds.includes(id)).length;
  // The tick line names the primary the panel draws for the same rows and licence.
  const button = seed?.recipe === undefined ? null : primaryLabel(resultRows(ruleIds, seed.recipe));
  const lines = openingLines(ruleIds, ruleIds.length + locked, button, action.aside ?? 0, needsReview);
  const [id, s1] = alloc(base);
  // A due reminder is one line before the sentence, one per id (2f).
  const reminders = action.reminders ?? [];
  const answer: AppAnswer = {
    headline: null,
    body: lines.join("\n"),
    label: "opening",
    lead: reminders.length === 0 ? null : reminders.map((rid) => ACTIVITY.remind.due.replace("{headline}", guidedFor(rid).headline)).join(" "),
  };
  // The diff and the reading ride on the message for the panel's eyebrow; the chat draws neither.
  let next = push(s1, appMessage(id, at, answer, diff, action.reading));
  // Free with no row to draw, the tick line has no button to name: the count line with Unlock takes its place (DESIGN-TIERS 1.1).
  const alone = ruleIds.length === 0 ? lockedLineOf(locked, true) : null;
  if (alone !== null) {
    const [nid, s2] = alloc(next);
    next = push(s2, { id: nid, kind: "notice", at, text: alone, wayOut: { kind: "link", label: RESULT.unlock, route: { name: "settings" } } });
  }
  // CHECKUP region: the result card lands in the panel as the live card; without one the opening step's card lands in the log as before.
  if (action.resultSeed !== null) next = landCards(next, at, [action.resultSeed]);
  else {
    const step = openingStep(undone, reminders);
    if (step !== null) next = landCards(next, at, [seedForStep(step)]);
  }
  return announce(next, lines[0] ?? "");
}

/** The line draws the kind, the word and the clause; a reading equal on those leaves the opening untouched. */
function sameLine(a: DailyReading | null, b: DailyReading): boolean {
  return a !== null && a.kind === b.kind && a.word === b.word && a.clause === b.clause;
}

/** The reading arrived or changed after the opening (the history loads after the mount): the opening's line follows it. */
function readingChanged(state: ChatState, reading: DailyReading): ChatState {
  const opening = state.messages.find((m) => m.kind === "app" && m.label === "opening");
  if (opening === undefined || opening.kind !== "app" || sameLine(opening.reading, reading)) return state;
  return patch(state, opening.id, (m) => (m.kind === "app" ? { ...m, reading } : m));
}

function lastPerson(state: ChatState): Person | null {
  for (let i = state.messages.length - 1; i >= 0; i -= 1) {
    const m = state.messages[i];
    if (m?.kind === "person") return m;
  }
  return null;
}

function withoutTurn(state: ChatState, turnId: string): ChatState {
  return { ...state, messages: state.messages.filter((m) => !(m.kind === "model" && m.turnId === turnId)) };
}

/** The notice and the composer state for a failed turn; exhaustive over ExplainerFailure. */
function failureNotice(state: ChatState, reason: ExplainerFailure, until: string | null): { text: string; wayOut: WayOut; composer: ChatState["composer"] } | null {
  const remote = remoteOf(state.provider);
  switch (reason) {
    case "limit_reached": {
      const back = until === null ? EXPLAIN.limitBack : `${EXPLAIN.limitBackAtPrefix}${formatTime(until)}.`;
      return { text: `${EXPLAIN.limit[remote]} ${back}`, wayOut: null, composer: { kind: "limit", provider: remote, until } };
    }
    case "needs_sign_in":
    case "auth":
    case "no_api_key":
    case "not_configured":
      return { text: EXPLAIN.signedOut[remote], wayOut: { kind: "link", label: EXPLAIN.signInAgain, route: { name: "connect", returnTo: HOME } }, composer: { kind: "signed_out", provider: remote } };
    case "provider_unavailable":
    case "timeout":
    case "network":
    case "unavailable": {
      const text = aiStatus(state.provider, "available", true, reason).text;
      return { text, wayOut: { kind: "chip", label: CHAT.tryAgain, action: "try_again" }, composer: { kind: "ready" } };
    }
    // A busy after the one re-send keeps its meaning: still writing, never "didn't answer".
    case "busy":
      return { text: CHAT.busyExplain, wayOut: { kind: "chip", label: CHAT.tryAgain, action: "try_again" }, composer: { kind: "ready" } };
    case "too_long":
      return { text: CHAT.tooLong, wayOut: null, composer: { kind: "ready" } };
    case "rejected_output":
    case "refused":
    case "unknown":
      return { text: CHAT.couldNotUse, wayOut: null, composer: { kind: "ready" } };
    case "cancelled":
      return null;
    default: {
      const never: never = reason;
      return never;
    }
  }
}

/** The busy line before a turn's model block goes with the block: a stopped queue leaves no stale "One moment". */
function withoutBusyLine(state: ChatState, turnId: string): ChatState {
  const index = state.messages.findIndex((m) => m.kind === "model" && m.turnId === turnId);
  const before = index > 0 ? state.messages[index - 1] : undefined;
  if (before === undefined || before.kind !== "notice" || before.text !== CHAT.busyExplain) return state;
  return { ...state, messages: state.messages.filter((m) => m.id !== before.id) };
}

function stopped(state: ChatState, turnId: string): ChatState {
  if (state.stream.kind === "idle" || state.stream.turnId !== turnId) return state;
  const person = lastPerson(state);
  let next = withoutTurn(state.stream.kind === "queued" ? withoutBusyLine(state, turnId) : state, turnId);
  if (person !== null) next = patch(next, person.id, (m) => (m.kind === "person" ? { ...m, stopped: true, resend: true } : m));
  return announce({ ...next, stream: { kind: "idle" }, composer: next.composer.kind === "busy" ? { kind: "ready" } : next.composer }, CHAT.stopped);
}

/** The slot was busy on a turn's first try: the partial goes, the busy line lands before the block, and the turn waits for one re-send. */
function busyQueued(state: ChatState, at: number, turnId: string): ChatState {
  const person = lastPerson(state);
  const index = state.messages.findIndex((m) => m.kind === "model" && m.turnId === turnId);
  if (index === -1) return state;
  const [id, s1] = alloc(state);
  const line: ChatMessage = { id, kind: "notice", at, text: CHAT.busyExplain, wayOut: null };
  const messages = s1.messages.map((m): ChatMessage => (m.kind === "model" && m.turnId === turnId ? { ...m, text: "", streaming: true, stillWaiting: false } : m));
  const next = { ...s1, messages: [...messages.slice(0, index), line, ...messages.slice(index)] };
  return announce({ ...next, stream: { kind: "queued", turnId, text: person?.text ?? "", since: at, retried: true }, composer: { kind: "busy" } }, CHAT.busyExplain);
}

function modelFailed(state: ChatState, action: Extract<ChatAction, { type: "model_failed" }>): ChatState {
  const { at, turnId, reason, until } = action;
  if (state.stream.kind === "idle" || state.stream.turnId !== turnId) return state;
  // Busy on the first try waits for the slot; busy on the re-send, or while queued, is the busy line with Try again.
  if (reason === "busy" && state.stream.kind !== "queued" && state.stream.retried !== true) return busyQueued(state, at, turnId);
  const notice = failureNotice(state, reason, until);
  if (notice === null) return stopped(state, turnId);
  // A provider notice carries its own way out; a dropped reply has none, so the person's turn gains "Send again".
  const dropped = reason === "rejected_output" || reason === "refused" || reason === "unknown";
  const person = lastPerson(state);
  const [id, s1] = alloc(withoutTurn(state, turnId));
  let next = push(s1, { id, kind: "notice", at, text: notice.text, wayOut: notice.wayOut });
  if (dropped && person !== null) next = patch(next, person.id, (m) => (m.kind === "person" ? { ...m, resend: true } : m));
  return announce({ ...next, lastFailure: reason, stream: { kind: "idle" }, composer: notice.composer }, notice.text);
}

function cardResult(state: ChatState, action: Extract<ChatAction, { type: "card_result" }>): ChatState {
  const { at, cardId, outcome, line, rows } = action;
  const card = state.messages.find((m): m is Card => m.kind === "card" && m.id === cardId);
  if (card === undefined || (card.state !== "working" && card.state !== "idle" && card.state !== "failed")) return state;
  // The pane is open and the watcher runs: the card keeps working with its result line and "Check again" link.
  if (outcome === "pane_opened") {
    return announce(patch(state, cardId, (m) => (m.kind === "card" ? { ...m, state: "working", live: false, result: line } : m)), `${line} ${SHOW.notice}`);
  }
  const failure = action.failure ?? null;
  let next = patch(state, cardId, (m) => (m.kind === "card" ? { ...m, state: failure === null ? "resolved" : "failed", live: failure !== null, outcome, result: line, rows, failure } : m));
  next = { ...next, working: next.working === cardId ? null : next.working, live: failure !== null ? cardId : next.live === cardId ? null : next.live };
  // A failed card keeps its primary ("Try again", "Show me where"); otherwise the next row steps up, unless the walk's timer does.
  if (failure === null && !next.walking) {
    next = dropSettledRows(next, [...card.card.ruleIds, ...(action.settledRuleIds ?? [])]);
    const row = nextRow(next, cardId);
    if (row !== null) next = promote(next, at, row.id);
  }
  return announce(next, line);
}

/** A row becomes the live card at the end of the log; the row itself goes. */
function promote(state: ChatState, at: number, rowId: string): ChatState {
  const row = state.messages.find((m) => m.kind === "row" && m.id === rowId);
  if (row === undefined || row.kind !== "row" || state.working !== null) return state;
  // The list draws one row per rule of a batch; promoting one takes its siblings with it.
  const sameStep = (m: ChatMessage) => m.kind === "row" && row.seed.step !== null && m.seed.step?.id === row.seed.step.id;
  const without = { ...state, messages: state.messages.filter((m) => m.id !== rowId && !sameStep(m)) };
  return announce(landCards(without, at, [row.seed]), row.headline);
}

function availabilityChanged(state: ChatState, availability: AiAvailability, until: string | null): ChatState {
  const remote = remoteOf(state.provider);
  const { composer } = state;
  if (composer.kind === "busy") return state;
  switch (availability) {
    case "available": {
      if (composer.kind === "ready") return state;
      // Every turn that failed under the limit or the sign-out may be sent again now.
      const messages = state.messages.map((m, i): ChatMessage => (m.kind === "person" && state.messages[i + 1]?.kind === "notice" ? { ...m, resend: true } : m));
      return { ...state, messages, composer: { kind: "ready" } };
    }
    case "limit_reached":
      return { ...state, composer: { kind: "limit", provider: remote, until } };
    case "needs_sign_in":
      return { ...state, composer: { kind: "signed_out", provider: remote } };
    case "provider_unavailable":
      return { ...state, composer: { kind: "did_not_answer", provider: state.provider } };
    default:
      return state;
  }
}

/** The walk's checklist follows the cards: after any action that moves a card, its rows are re-read in place (keyed, so the log is not re-announced). */
function syncWalkMessage(state: ChatState): ChatState {
  const walk = [...state.messages].reverse().find((m) => m.kind === "app" && m.label === "walk");
  if (walk === undefined || walk.kind !== "app" || walk.checklist === null) return state;
  const synced = syncWalk(walk.checklist, state.messages);
  if (sameChecklist(synced, walk.checklist)) return state;
  const next = patch(state, walk.id, (m) => (m.kind === "app" ? { ...m, checklist: synced } : m));
  // The status element announces the progress line when a row settles; a row stepping up keeps the card's own announcement.
  return synced.done === walk.checklist.done ? next : announce(next, ACTIVITY.plan.progress.replace("{done}", String(synced.done)).replace("{of}", String(synced.of)));
}

export function reduce(state: ChatState, action: ChatAction): ChatState {
  return syncWalkMessage(reduceAction(state, action));
}

/** The last index matching, or -1; ES2020 has no findLastIndex. */
function lastIndex(messages: readonly ChatMessage[], test: (m: ChatMessage) => boolean): number {
  for (let i = messages.length - 1; i >= 0; i -= 1) if (test(messages[i]!)) return i;
  return -1;
}

function reduceAction(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "opened":
      return opened(state, action);
    case "phase_opened":
      return phaseOpened(state, action);
    case "reading_changed":
      return readingChanged(state, action.reading);
    case "step_appended":
    case "card_appended":
      // One card stands for a watch item: an idle card or row for it goes before the new one lands.
      return landCards(withoutWatchFor(state, action.seed), action.at, [action.seed]);
    case "brief_ready": {
      // CHAT LINES region: the end reading is no longer asked for or drawn; the plan reading lands once under the opening.
      if (action.turnId === "end") return state;
      const seen = state.messages.some((m) => m.kind === "model" && m.turnId === action.turnId && (action.turnId === "brief" || m.briefKey === action.key));
      if (seen) return state;
      const index = action.turnId === "brief" ? state.messages.findIndex((m) => m.kind === "app" && m.label === "opening") : lastIndex(state.messages, (m) => m.kind === "app" && m.label === "end");
      if (index === -1) return state;
      const [id, s1] = alloc(state);
      const block: ChatMessage = { id, kind: "model", at: action.at, turnId: action.turnId, text: action.text, provider: action.provider, streaming: false, stillWaiting: false, outsideScope: false, briefKey: action.key };
      return { ...s1, messages: [...s1.messages.slice(0, index + 1), block, ...s1.messages.slice(index + 1)] };
    }
    case "guard_refused":
    case "notice_added": {
      const [id, s1] = alloc(state);
      return announce(push(s1, { id, kind: "notice", at: action.at, text: action.text, wayOut: action.type === "notice_added" ? action.wayOut : null }), action.text);
    }
    case "draft_received":
      return { ...state, draft: action.text };
    case "composer_draft_changed":
      return { ...state, composerDraft: action.text.slice(0, CHAT_LIMITS.maxQuestionChars) };
    case "draft_consumed":
      return { ...state, draft: null };
    case "person_sent": {
      if (state.stream.kind !== "idle") return state;
      const [pid, s1] = alloc(state);
      const [mid, s2] = alloc(s1);
      const typed = action.source !== "chip";
      let next = push(s2, { id: pid, kind: "person", at: action.at, text: action.text, source: typed ? "typed" : "chip", stopped: false, resend: false });
      next = push(next, { id: mid, kind: "model", at: action.at, turnId: action.turnId, text: "", provider: state.provider, streaming: true, stillWaiting: false, outsideScope: false });
      return announce({ ...next, lastFailure: null, stream: { kind: "waiting", turnId: action.turnId, since: action.at }, composer: { kind: "busy" }, calls: state.calls + 1 }, CHAT.writing);
    }
    case "turn_queued": {
      if (state.stream.kind !== "idle") return state;
      const [pid, s1] = alloc(state);
      const [nid, s2] = alloc(s1);
      const [mid, s3] = alloc(s2);
      let next = push(s3, { id: pid, kind: "person", at: action.at, text: action.text, source: "typed", stopped: false, resend: false });
      next = push(next, { id: nid, kind: "notice", at: action.at, text: CHAT.busyExplain, wayOut: null });
      next = push(next, { id: mid, kind: "model", at: action.at, turnId: action.turnId, text: "", provider: state.provider, streaming: true, stillWaiting: false, outsideScope: false });
      return announce({ ...next, stream: { kind: "queued", turnId: action.turnId, text: action.text, since: action.at }, composer: { kind: "busy" } }, CHAT.busyExplain);
    }
    case "turn_resumed": {
      if (state.stream.kind !== "queued" || state.stream.turnId !== action.turnId) return state;
      const retried = state.stream.retried;
      const stream: ChatState["stream"] = retried === true ? { kind: "waiting", turnId: action.turnId, since: action.at, retried } : { kind: "waiting", turnId: action.turnId, since: action.at };
      return announce({ ...state, stream, calls: state.calls + 1 }, CHAT.writing);
    }
    case "chip_pressed": {
      const [id, s1] = alloc(state);
      const next = push(s1, { id, kind: "person", at: action.at, text: action.text, source: "chip", stopped: false, resend: false,
        ...(action.memoryRequestId === undefined ? {} : { memoryRequestId: action.memoryRequestId, memoryVersion: action.memoryVersion }),
      });
      return action.memoryRequestId === undefined ? next : boundSecurityMemory(next);
    }
    case "security_memory_retired": {
      const next = retireSecurityMemory(state, action.version);
      return next.memoryReading ? { ...next, memoryReading: false } : next;
    }
    case "security_memory_loading": {
      if ((state.memoryReading === true) === action.reading) return state;
      const next = { ...state, memoryReading: action.reading };
      return action.reading ? announce(next, "Reading saved security activity.") : next;
    }
    case "app_answered": {
      const { answer } = action;
      const [id, s1] = alloc(state);
      if (answer.label === "memory" && answer.memory?.requestId !== undefined) {
        const question = s1.messages.findIndex(message => message.kind === "person" && message.memoryRequestId === answer.memory!.requestId);
        const message = appMessage(id, action.at, answer);
        const messages = question < 0 ? [...s1.messages, message] : [...s1.messages.slice(0, question + 1), message, ...s1.messages.slice(question + 1)];
        return announce(boundSecurityMemory({ ...s1, messages }), answer.headline ?? answer.body ?? "");
      }
      // A rows-only answer draws its body after the rows (the list's locked count), as a second app message in the same exchange.
      let next = push(s1, appMessage(id, action.at, answer.rowsOnly === true ? { ...answer, body: null } : answer));
      if (answer.rowsOnly === true) {
        for (const seed of answer.cards ?? []) {
          const [rid, s] = alloc(next);
          next = push(s, rowMessage(rid, action.at, seed));
        }
        if (answer.body !== null) {
          const [tid, s] = alloc(next);
          next = push(s, appMessage(tid, action.at, { headline: null, body: answer.body, label: answer.label }));
        }
      } else {
        // A chip's or a what-if's card takes the link form while the panel lists it; the walk's cards carry the primary.
        next = landCards(next, action.at, answer.cards ?? [], answer.walking !== true);
      }
      if (answer.walking === true) next = { ...next, walking: true };
      // The empty-journal scope answer has neither, so its one line is read out.
      return announce(boundSecurityMemory(next), answer.headline ?? answer.body ?? answer.scope?.lines[0] ?? "");
    }
    case "model_partial": {
      if (state.stream.kind === "idle" || state.stream.kind === "queued" || state.stream.turnId !== action.turnId) return state;
      const next = patch(state, modelId(state, action.turnId), (m) => (m.kind === "model" ? { ...m, text: action.text, stillWaiting: false } : m));
      const retried = state.stream.retried;
      return { ...next, stream: { kind: "streaming", turnId: action.turnId, since: state.stream.since, lastPartialAt: action.at, ...(retried === true ? { retried } : {}) } };
    }
    case "model_still_waiting": {
      if (state.stream.kind === "idle" || state.stream.kind === "queued" || state.stream.turnId !== action.turnId) return state;
      const next = patch(state, modelId(state, action.turnId), (m) => (m.kind === "model" ? { ...m, stillWaiting: true } : m));
      return announce(next, CHAT.stillWaiting[waitingKey(state.provider)]);
    }
    case "model_ready": {
      if (state.stream.kind === "idle" || state.stream.kind === "queued" || state.stream.turnId !== action.turnId) return state;
      let next = patch(state, modelId(state, action.turnId), (m) => (m.kind === "model" ? { ...m, text: action.result.reply, streaming: false, stillWaiting: false, outsideScope: action.result.outsideScope } : m));
      if (action.result.outsideScope) {
        const [oid, s] = alloc(next);
        next = push(s, { id: oid, kind: "notice", at: action.at, text: CHAT.outside, wayOut: null });
      }
      next = landCards(next, action.at, action.cards, true);
      for (const seed of action.related) {
        if (rowCovered(next, seed)) continue;
        const [rid, s] = alloc(next);
        next = push(s, rowMessage(rid, action.at, seed));
      }
      if (action.lockedMeta !== null) {
        const [nid, s] = alloc(next);
        next = push(s, { id: nid, kind: "notice", at: action.at, text: action.lockedMeta, wayOut: null });
      }
      next = { ...next, lastFailure: null, stream: { kind: "idle" }, composer: next.composer.kind === "busy" ? { kind: "ready" } : next.composer };
      const first = action.cards[0];
      return announce(next, first === undefined ? CHAT.doneWriting : `${CHAT.doneWriting} ${cardHeadline(first)}`);
    }
    case "model_failed":
      return modelFailed(state, action);
    case "stopped":
      return stopped(state, action.turnId);
    case "left_mid_turn": {
      // The screen left mid-turn: the same end as Stop, with a meta that does not pin the stop on the person.
      const person = lastPerson(state);
      const next = stopped(state, action.turnId);
      if (next === state || person === null) return next;
      return patch(next, person.id, (m) => (m.kind === "person" ? { ...m, detour: true } : m));
    }
    case "card_started": {
      const card = state.messages.find((m) => m.kind === "card" && m.id === action.cardId);
      if (card === undefined || card.kind !== "card" || state.working !== null || (card.state !== "idle" && card.state !== "failed")) return state;
      return { ...patch(state, action.cardId, (m) => (m.kind === "card" ? { ...m, state: "working", live: false, failure: null } : m)), live: null, working: action.cardId };
    }
    case "card_watch_cancelled": {
      const card = state.messages.find((m): m is Card => m.kind === "card" && m.id === action.cardId);
      if (card?.card.kind !== "show" || card.state !== "working" || state.working !== card.id) return state;
      const next = patch(state, card.id, (m) => m.kind === "card" ? { ...m, state: "idle", live: true, outcome: null, result: null, rows: [], failure: null } : m);
      return announce({ ...next, working: null, live: card.id }, SHOW.cancelled);
    }
    case "card_result":
      return cardResult(state, action);
    case "row_promoted":
      return promote(state, action.at, action.rowId);
    case "card_stale":
      return staleCard(state, action.at, action.cardId, action.line);
    /* Iteration 5 section 8: the recipe card's ticks and rows. */
    case "recipe_toggled": {
      const card = state.messages.find((m): m is Card => m.kind === "card" && m.id === action.cardId);
      if (card === undefined || card.state !== "idle" || card.recipe === null) return state;
      // The result card keeps its later rows in tickedLater, so a tapped later row never enters the batch.
      if (card.card.kind === "result" && !card.recipe.document.run.includes(action.ruleId)) return reduceAction(state, { type: "recipe_toggled_later", cardId: action.cardId, ruleId: action.ruleId });
      const was = card.recipe.ticked.includes(action.ruleId);
      const ticked = card.card.ruleIds.filter((id) => (id === action.ruleId ? !was : card.recipe?.ticked.includes(id) === true));
      return patch(state, card.id, (m) => (m.kind === "card" && m.recipe !== null ? withRecipe(m, m.card.ruleIds, { ...m.recipe, ticked }) : m));
    }
    /* CHECKUP region (DESIGN-SIMPLE section 3, re-targeted on the panel): the result card's own actions. */
    case "recipe_toggled_later": {
      const card = resultCard(state, action.cardId);
      if (card === null) return state;
      const was = card.recipe.tickedLater.includes(action.ruleId);
      const tickedLater = card.card.ruleIds.filter((id) => (id === action.ruleId ? !was && !card.recipe.document.run.includes(id) : card.recipe.tickedLater.includes(id)));
      return patch(state, card.id, (m) => (m.kind === "card" && m.recipe !== null ? { ...m, recipe: { ...m.recipe, tickedLater } } : m));
    }
    case "recipe_ticked_all": {
      const card = resultCard(state, action.cardId);
      if (card === null) return state;
      const run = card.card.ruleIds.filter((id) => card.recipe.document.run.includes(id));
      // A by-hand row has no tick.
      const byHand = new Set(card.recipe.document.later.filter((l) => l.reason === "by_hand").map((l) => l.ruleId));
      const later = card.card.ruleIds.filter((id) => !card.recipe.document.run.includes(id) && !byHand.has(id));
      return patch(state, card.id, (m) => (m.kind === "card" && m.recipe !== null ? withRecipe(m, m.card.ruleIds, { ...m.recipe, ticked: run, tickedLater: later }) : m));
    }
    case "row_left_alone": {
      const card = resultCard(state, action.cardId);
      if (card === null || !card.card.ruleIds.includes(action.ruleId)) return state;
      const gone = (id: RuleId) => id === action.ruleId;
      const rows = card.card.ruleIds.filter((id) => !gone(id));
      const recipe: RecipeCardState = {
        document: { ...card.recipe.document, run: card.recipe.document.run.filter((id) => !gone(id)), later: card.recipe.document.later.filter((l) => !gone(l.ruleId)) },
        ticked: card.recipe.ticked.filter((id) => !gone(id)),
        tickedLater: card.recipe.tickedLater.filter((id) => !gone(id)),
      };
      // The accept card that asked is settled, so it leaves the panel slot with the row.
      const messages = state.messages.filter((m) => !(m.kind === "card" && m.slot === "panel" && m.card.kind === "accept" && m.card.ruleId === action.ruleId && m.state === "resolved"));
      return patch({ ...state, messages }, card.id, (m) => (m.kind === "card" && m.recipe !== null ? withRecipe(m, rows, recipe) : m));
    }
    case "recipe_unlocked": {
      const card = resultCard(state, action.cardId);
      if (card === null) return state;
      const { document } = action;
      const later = [...new Set(action.later)].filter((id) => !document.run.includes(id));
      const rows = [...document.run, ...later];
      const ticked = action.ticked.filter((id) => document.run.includes(id));
      // A row already on the card keeps the person's tick; only the unlocked rows come ticked, never a by-hand row.
      const byHand = new Set(document.later.filter((l) => l.reason === "by_hand").map((l) => l.ruleId));
      const tickedLater = later.filter((id) => (card.card.ruleIds.includes(id) ? card.recipe.tickedLater.includes(id) : !byHand.has(id)));
      const unlocked = withRecipe({ ...card, step: action.step }, rows, { document, ticked, tickedLater });
      return { ...patch(state, card.id, (m) => (m.kind === "card" ? unlocked : m)), unlockOpen: false };
    }
    case "unlock_toggled":
      return resultCard(state, action.cardId) === null ? state : { ...state, unlockOpen: !state.unlockOpen };
    case "walk_filter_set":
      return { ...state, walkFilter: action.filter, walking: action.filter === null ? state.walking : true };
    case "recipe_narrowed":
      return narrowRecipes(state, action.at, action.ruleIds, action.single ?? []);
    case "end_reached": {
      const [id, s1] = alloc(state);
      // The closing is one plain line like the other state lines (the panel's band already draws the bold title).
      let next = push(s1, appMessage(id, action.at, { headline: null, body: action.body === null ? action.title : `${action.title} ${action.body}`, groups: action.groups, label: "end" }));
      if (action.brief !== null) {
        const [bid, s2] = alloc(next);
        next = push(s2, { id: bid, kind: "model", at: action.at, turnId: "end", text: action.brief.text, provider: action.brief.provider, streaming: false, stillWaiting: false, outsideScope: false });
      }
      return announce({ ...next, walking: false }, action.title);
    }
    case "watch_noticed": {
      const rating = action.rating ?? "act";
      const seed: CardSeed = { ...watchCard(action.item), noticedAt: action.changedAt, rating };
      let next = demoteIdle(state);
      // CHAT LINES region: the look card lands under its lead line, which the transcript draws after a day divider with the time.
      if (rating === "look") {
        const [lid, s1] = alloc(next);
        const time = action.changedAt === null ? null : formatTime(action.changedAt);
        next = push(s1, appMessage(lid, action.at, { headline: null, body: time === null ? CHAT.noticedNoTime : CHAT.lookLead.replace("{time}", time), label: "watch" }));
      }
      next = landCards(next, action.at, [seed]);
      return announce(next, cardHeadline(seed));
    }
    case "watch_returned": {
      if (!action.ran) return state;
      const [id, s1] = alloc(state);
      return announce(push(s1, appMessage(id, action.at, { headline: null, body: FISHY.recover.body, label: "recover" })), FISHY.recover.body);
    }
    case "availability_changed":
      return availabilityChanged(state, action.state, action.until);
    case "counter_near_limit":
      return announce(state, CHAT.left.replace("{n}", String(action.left)));
    case "explain_state":
      return announce(state, action.text);
    case "provider_changed":
      // The old provider's turns go; the counters and the composer's line stay, a busy composer is ready again.
      return { ...state, messages: [], lastFailure: null, stream: { kind: "idle" }, composer: state.composer.kind === "busy" ? { kind: "ready" } : state.composer, live: null, working: null, walking: false, provider: action.provider, walkFilter: null, unlockOpen: false, historyFrom: 0 };
    case "provider_relabelled": {
      // Every visible message stays; with a line, the remote provider's history starts at it and nothing typed before reaches it.
      const relabelled = { ...state, provider: action.provider };
      if (action.line === null) return relabelled;
      const [id, s1] = alloc({ ...relabelled, historyFrom: action.at });
      return announce(push(s1, { id, kind: "notice", at: action.at, text: action.line, wayOut: null }), action.line);
    }
    case "walk_ended":
      return { ...state, walking: false, walkFilter: null };
    case "card_copied":
      return patch(state, action.cardId, (m) => (m.kind === "card" ? { ...m, copiedAt: action.at } : m));
    /* AGENT part B, chat side (DESIGN-AGENT 2b, 2e, 2g). */
    case "round_started": {
      // The same ack answered twice draws one round message.
      if (roundMessage(state, action.roundId) !== undefined) return state;
      const [id, s1] = alloc(state);
      const round = { roundId: action.roundId, signalId: action.signalId, ruleId: action.ruleId, waiting: action.waiting, state: null, refusal: null };
      const next = push(s1, appMessage(id, action.at, { headline: ACTIVITY.chips.lookInto, body: null, label: "round", round }));
      return announce(next, action.waiting ? ACTIVITY.investigate.wait : ACTIVITY.investigate.lead);
    }
    case "round_rated": {
      const message = roundMessage(state, action.roundId);
      if (message === undefined) return state;
      let next = patch(state, message.id, (m) => (m.kind === "app" && m.round !== null ? { ...m, round: { ...m.round, waiting: false, state: action.line } } : m));
      if (action.card !== null) next = landCards(withoutWatchFor(next, action.card), action.at, [action.card]);
      return announce(next, action.line);
    }
    case "round_refused": {
      const text = ACTIVITY.refuse[action.reason];
      // The cap and the limit of a round on screen read inside it, above the state line; the rest are notices.
      const message = action.roundId === null || action.reason === "watch_off" ? undefined : roundMessage(state, action.roundId);
      if (message !== undefined) return announce(patch(state, message.id, (m) => (m.kind === "app" && m.round !== null ? { ...m, round: { ...m.round, refusal: text } } : m)), text);
      const [id, s1] = alloc(state);
      return announce(push(s1, { id, kind: "notice", at: action.at, text, wayOut: refusalWayOut(action.reason) }), text);
    }
    case "closer_set": {
      const [id, s1] = alloc(state);
      const rows: ChatAppRow[] = [{ key: "until", text: action.line, icon: "ok" }];
      return announce(push(s1, appMessage(id, action.at, { headline: ACTIVITY.closer.headline, body: null, label: "closer", rows })), action.line);
    }
    case "card_saved":
      return patch(state, action.cardId, (m) => (m.kind === "card" ? { ...m, savedAt: action.at } : m));
  }
}

/** A card nobody can act on any more collapses to its line; the next row steps up unless a card works or the walk's timer will. */
function staleCard(state: ChatState, at: number, cardId: string, line: string): ChatState {
  const card = state.messages.find((m) => m.kind === "card" && m.id === cardId);
  if (card === undefined || card.kind !== "card" || card.state === "resolved" || card.state === "stale") return state;
  let next = patch(state, cardId, (m) => (m.kind === "card" ? { ...m, state: "stale", live: false, outcome: "stale", result: line } : m));
  next = { ...next, live: next.live === cardId ? null : next.live, working: next.working === cardId ? null : next.working };
  if (next.working === null && !next.walking) {
    next = dropSettledRows(next, card.card.ruleIds);
    const row = nextRow(next, cardId);
    if (row !== null) next = promote(next, at, row.id);
  }
  return next;
}

/** The recipe card over new rows and ticks: the batch step behind it narrows to the ticked run ids, so the walk and the tap read the same set. */
function withRecipe<T extends { card: CatalogueCard; step: GuidedStep | null }>(m: T, rows: readonly RuleId[], recipe: RecipeCardState): T {
  const card: CatalogueCard = { ...m.card, ruleIds: rows, severity: severityOf(rows) };
  const step = m.step?.kind === "batch" ? { ...m.step, ruleIds: recipe.ticked.filter((id) => recipe.document.run.includes(id)) } : m.step;
  return { ...m, card, step, recipe };
}

/* CHECKUP region: the idle result card by id, with its recipe. */
function resultCard(state: ChatState, cardId: string): (Card & { readonly recipe: RecipeCardState }) | null {
  const card = state.messages.find((m): m is Card => m.kind === "card" && m.id === cardId);
  return card !== undefined && card.card.kind === "result" && card.state === "idle" && card.recipe !== null ? (card as Card & { readonly recipe: RecipeCardState }) : null;
}

/** The result card follows allowed.batch on its run rows only; its later rows stay, so it never goes stale while one remains. */
function narrowResult(state: ChatState, at: number, m: Card & { readonly recipe: RecipeCardState }, ruleIds: readonly RuleId[], single: readonly RuleId[]): ChatState {
  const run = m.recipe.document.run.filter((id) => ruleIds.includes(id));
  if (run.length === m.recipe.document.run.length) return state;
  // A batch shrunk to one id leaves it as its own fix step: the row stays, as a later row with its tick.
  const moved = m.recipe.document.run.filter((id) => !run.includes(id) && single.includes(id));
  const later = [...m.card.ruleIds.filter((id) => !m.recipe.document.run.includes(id)), ...moved];
  if (run.length === 0 && later.length === 0) return staleCard(state, at, m.id, CHAT.staleDone);
  const tickedLater = [...m.recipe.tickedLater, ...moved.filter((id) => m.recipe.ticked.includes(id))];
  const recipe: RecipeCardState = { ...m.recipe, document: { ...m.recipe.document, run }, ticked: m.recipe.ticked.filter((id) => run.includes(id)), tickedLater };
  return patch(state, m.id, (c) => (c.kind === "card" ? withRecipe(c, [...run, ...later], recipe) : c));
}

/** Every idle recipe card and row keeps only the rows still in `ruleIds` (allowed.batch); a card left with no row collapses, a row goes. The result card also keeps `single` (allowed.fix). */
function narrowRecipes(state: ChatState, at: number, ruleIds: readonly RuleId[], single: readonly RuleId[]): ChatState {
  let next = state;
  for (const m of state.messages) {
    const recipe = m.kind === "card" && m.state === "idle" ? m.recipe : m.kind === "row" ? (m.seed.recipe ?? null) : null;
    if (recipe === null || recipe === undefined) continue;
    if (m.kind === "card" && m.card.kind === "result") {
      next = narrowResult(next, at, m as Card & { readonly recipe: RecipeCardState }, ruleIds, single);
      continue;
    }
    const before = m.kind === "card" ? m.card.ruleIds : m.kind === "row" ? m.seed.card.ruleIds : [];
    const rows = before.filter((id) => ruleIds.includes(id));
    if (rows.length === before.length) continue;
    const kept: RecipeCardState = { ...recipe, ticked: recipe.ticked.filter((id) => rows.includes(id)) };
    if (m.kind === "card") {
      next = rows.length === 0 ? staleCard(next, at, m.id, CHAT.staleDone) : patch(next, m.id, (c) => (c.kind === "card" ? withRecipe(c, rows, kept) : c));
    } else if (m.kind === "row") {
      const seed = withRecipe(m.seed, rows, kept);
      next = rows.length === 0 ? { ...next, messages: next.messages.filter((r) => r.id !== m.id) } : patch(next, m.id, (r) => (r.kind === "row" ? { ...r, seed, headline: rowHeadline(seed) } : r));
    }
  }
  return next;
}

/** The app message of a round on screen, by its roundId. */
function roundMessage(state: ChatState, roundId: string): ChatMessage | undefined {
  return state.messages.find((m) => m.kind === "app" && m.round?.roundId === roundId);
}

/** The one way out of a refusal (section 3): Settings when the watch is off, nothing otherwise. */
function refusalWayOut(reason: RoundRefusal): WayOut {
  return reason === "watch_off" ? { kind: "link", label: ACTIVITY.links.settings, route: { name: "settings" } } : null;
}

/** An idle watch card or row for the same item goes before the re-rated card lands, so one card stands for the item. */
function withoutWatchFor(state: ChatState, seed: CardSeed): ChatState {
  const signalId = seed.item?.signalId ?? null;
  if (signalId === null) return state;
  const sameItem = (m: ChatMessage) => (m.kind === "card" && m.state === "idle" && m.card.kind === "watch" && m.item?.signalId === signalId) || (m.kind === "row" && m.seed.card.kind === "watch" && m.seed.item?.signalId === signalId);
  const messages = state.messages.filter((m) => !sameItem(m));
  const live = state.live !== null && messages.some((m) => m.id === state.live) ? state.live : null;
  return { ...state, messages, live };
}

function modelId(state: ChatState, turnId: string): string {
  return state.messages.find((m) => m.kind === "model" && m.turnId === turnId)?.id ?? "";
}
