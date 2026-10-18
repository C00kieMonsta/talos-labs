import type { AiAvailability, ChatCard, ChatOutcome, ChatResult, DailyReading, ExplainerFailure, FixError, GuidedPlan, GuidedStep, RecipeDocument, ReportDiff, RuleId, SignalId, WatchItem } from "@talos/core";
import type { Route } from "../app/router";
import type { GuidedRowIcon } from "../guided/GuidedList";
import type { DoneRow } from "../guided/state";
import type { ExplainerProvider } from "../settings";

/** The chat's transcript state (docs/DESIGN-CHAT-UI.md section 4). Pure data; the reducer lives in reduce.ts. */

/** The key into EXPLAIN.limit, signedOut and didNotAnswer. */
export type Remote = "chatgpt" | "claude_plan";

export type ChipId = "do_it_for_me" | "what_is_urgent" | "what_first" | "whats_next" | "show_list" | "check_again" | "leave_alone" | "why" | "try_again" | "send_again" | "remind_tomorrow" | "remind_sunday" | "what_if" | "write_up" | "look_into" | "watch_closer" | "what_checked";

/** walk, remind, what_if, round and closer are DESIGN-AGENT part B's app answers (2c, 2f, 2h, 2b, 2e); recover is the fishy flow's line; scope is the journal's "What did you check?" answer. */
export type ChatLabel = "opening" | "answer" | "list" | "end" | "watch" | "result" | "walk" | "remind" | "what_if" | "round" | "closer" | "recover" | "scope";

/** The "What did you check?" answer (DESIGN-JOURNAL section 5): authored lines, the gap sentences and the export hint; never model text. */
export interface ScopeLines {
  readonly lines: readonly string[];
  readonly gaps: readonly string[];
  /** The export hint with its Settings link; null on the empty line. */
  readonly hint: string | null;
}

/** The investigation round an app message stands for (DESIGN-AGENT 2b); its probe rows live outside the transcript, keyed by roundId. */
export interface ChatRound {
  readonly roundId: string;
  readonly signalId: SignalId | null;
  readonly ruleId: RuleId | null;
  /** True while the ack said queued and no row has arrived: the lead reads the wait line. */
  readonly waiting: boolean;
  /** The state line once re-rated; null while the round runs. */
  readonly state: string | null;
  /** The cap or limit line said once inside the round, above its state line; null otherwise. */
  readonly refusal: string | null;
}

/** Why a round was refused (section 3); every reason is an app line with at most one way out. */
export type RoundRefusal = "watch_off" | "full_version" | "full_version_recheck" | "cap_reached" | "limit_reached" | "busy" | "no_item";

/** One row of the "Do it for me" checklist (docs/DESIGN-AGENT.md 2c), keyed by step id and rule id. */
export interface WalkRow {
  readonly stepId: string;
  readonly ruleId: RuleId;
  readonly text: string;
  readonly icon: "running" | "pending" | "ok" | "failed";
  readonly tag?: string;
  /** The idle recipe card lists this row itself, so the checklist folds it (section 8). */
  readonly folded?: true;
}

export interface WalkChecklist {
  readonly done: number;
  readonly of: number;
  /** The visible rows: the live row and the next two; the rest fold into "and {n} more". */
  readonly rows: readonly WalkRow[];
}

/** A plain list row inside an app message (the batch list, the since rows, the end groups). */
export interface ChatAppRow {
  readonly key: string;
  readonly text: string;
  readonly icon: GuidedRowIcon;
  readonly tag?: string;
}

export interface ChatGroup {
  readonly label: string;
  readonly rows: readonly ChatAppRow[];
}

/** The recipe card's own state (DESIGN-ITERATION-5 section 8): the derived document and the rows ticked right now; `card.ruleIds` are the rows. */
export interface RecipeCardState {
  readonly document: RecipeDocument;
  readonly ticked: readonly RuleId[];
}

/** What a card is drawn from: the catalogue card, the plan step behind it (fix, batch, show, permission) and the watch item (watch). */
export interface CardSeed {
  readonly card: ChatCard;
  readonly step: GuidedStep | null;
  readonly item: WatchItem | null;
  /** A batch card drawn as the recipe: the checklist rows with their ticks. */
  readonly recipe?: RecipeCardState;
  /** watch cards: item.changedAt ?? state.lastCheckAt, for the time sentence. */
  readonly noticedAt?: string | null;
  /** The list draws a batch as one row per rule: the row's own label, the card's is unchanged. */
  readonly rowHeadline?: string;
  /** The write-up card's authored text. */
  readonly text?: string;
}

export type CardState = "idle" | "working" | "resolved" | "failed" | "stale";

export interface CardFailure {
  readonly error: FixError | "still_failing" | "unreadable";
  readonly batch: boolean;
}

export type WayOut = { readonly kind: "chip"; readonly label: string; readonly action: ChipId } | { readonly kind: "link"; readonly label: string; readonly route: Route } | null;

export type ChatMessage =
  | {
      readonly id: string;
      readonly kind: "app";
      readonly at: number;
      readonly headline: string | null;
      readonly body: string | null;
      /** The urgent line under the headline (PLAN.urgent, or PLAN.urgentOne for a one-item plan); null when nothing is critical. */
      readonly urgent: string | null;
      readonly rows: readonly ChatAppRow[];
      readonly groups: readonly ChatGroup[];
      readonly since: ReportDiff | null;
      /** The daily reading's line, first in the opening (DESIGN-DAILY section 3); null elsewhere and before the first row. */
      readonly reading: DailyReading | null;
      /** A quieter line after the body (the watch's source line). */
      readonly sourceLine: string | null;
      readonly label: ChatLabel;
      /** The reminder line before the headline (2f), null otherwise. */
      readonly lead: string | null;
      /** The "Do it for me" checklist (2c), null otherwise. */
      readonly checklist: WalkChecklist | null;
      /** The investigation round (2b), null on every other message. */
      readonly round: ChatRound | null;
      /** The scope lines of a "What did you check?" answer; null on every other message. */
      readonly scope?: ScopeLines | null;
    }
  | { readonly id: string; readonly kind: "person"; readonly at: number; readonly text: string; readonly source: "typed" | "chip"; readonly stopped: boolean; readonly resend: boolean; /** The turn was stopped by leaving the screen, not by Stop. */ readonly detour?: true }
  | {
      readonly id: string;
      readonly kind: "model";
      readonly at: number;
      readonly turnId: string;
      readonly text: string;
      readonly provider: ExplainerProvider;
      readonly streaming: boolean;
      readonly stillWaiting: boolean;
      readonly outsideScope: boolean;
      /** The brief slot key a reading block came from; absent on a chat turn. */
      readonly briefKey?: string;
    }
  | {
      readonly id: string;
      readonly kind: "card";
      readonly at: number;
      readonly cardId: string;
      readonly card: ChatCard;
      readonly step: GuidedStep | null;
      readonly item: WatchItem | null;
      readonly noticedAt: string | null;
      /** The recipe rows and ticks on a batch card drawn from a recipe; null on every other card. */
      readonly recipe: RecipeCardState | null;
      readonly state: CardState;
      readonly live: boolean;
      /** How the card settled; null while idle or working. */
      readonly outcome: ChatOutcome | null;
      readonly result: string | null;
      readonly rows: readonly DoneRow[];
      readonly failure: CardFailure | null;
      /** The write-up card's authored text; null on every other kind. */
      readonly writeUpText: string | null;
      /** When "Copy it" last succeeded, for the 1500 ms "Copied" word. */
      readonly copiedAt: number | null;
      /** When "Save as a file…" answered saved; null before and after cancelled. */
      readonly savedAt: number | null;
    }
  | { readonly id: string; readonly kind: "row"; readonly at: number; readonly cardId: string; readonly seed: CardSeed; readonly headline: string }
  | { readonly id: string; readonly kind: "notice"; readonly at: number; readonly text: string; readonly wayOut: WayOut };

/**
 * The turn in flight. `queued` is a turn the explain slot holds back (busy slots and "later", 2026-10-18): drawn, no call out,
 * resumed by the hook once the slot settles. `retried` marks a turn already sent once that came back busy: a second busy ends it.
 */
export type ChatStream =
  | { readonly kind: "idle" }
  | { readonly kind: "queued"; readonly turnId: string; readonly text: string; readonly since: number; readonly retried?: true }
  | { readonly kind: "waiting"; readonly turnId: string; readonly since: number; readonly retried?: true }
  | { readonly kind: "streaming"; readonly turnId: string; readonly since: number; readonly lastPartialAt: number; readonly retried?: true };

export type ChatComposer =
  | { readonly kind: "ready" }
  | { readonly kind: "busy" }
  | { readonly kind: "limit"; readonly provider: Remote; readonly until: string | null }
  | { readonly kind: "signed_out"; readonly provider: Remote }
  | { readonly kind: "did_not_answer"; readonly provider: ExplainerProvider };

export interface ChatState {
  readonly messages: readonly ChatMessage[];
  readonly stream: ChatStream;
  readonly composer: ChatComposer;
  /** Set by draft_received, consumed by the composer once. */
  readonly draft: string | null;
  /** The card id holding the primary. */
  readonly live: string | null;
  /** The card id in flight; at most one. */
  readonly working: string | null;
  /** "Do it for me". */
  readonly walking: boolean;
  readonly lockShown: boolean;
  /** Developer counter: typed turns and "Why?". */
  readonly calls: number;
  readonly announce: { readonly text: string; readonly seq: number };
  readonly provider: ExplainerProvider;
  /** The next message id. */
  readonly seq: number;
}

/** What an app message carries when appended by app_answered, end_reached or watch_noticed. */
export interface AppAnswer {
  readonly headline: string | null;
  readonly body: string | null;
  readonly urgent?: string | null;
  readonly rows?: readonly ChatAppRow[];
  readonly groups?: readonly ChatGroup[];
  readonly source?: string | null;
  readonly cards?: readonly CardSeed[];
  readonly label: ChatLabel;
  /** "Do it for me": the first card is live and the walk advances after each tick. */
  readonly walking?: boolean;
  /** "Show me the list": every card lands as a row and none is live. */
  readonly rowsOnly?: boolean;
  readonly lead?: string | null;
  readonly checklist?: WalkChecklist | null;
  readonly round?: ChatRound | null;
  readonly scope?: ScopeLines | null;
}

/** The events of docs/DESIGN-CHAT-UI.md section 4, every payload. `at` is Date.now() so the reducer stays pure. */
export type ChatAction =
  | { readonly type: "opened"; readonly at: number; readonly plan: GuidedPlan; readonly undone: readonly GuidedStep[]; readonly diff: ReportDiff | null; readonly same: boolean; readonly brief: { readonly text: string; readonly provider: ExplainerProvider } | null; readonly provider: ExplainerProvider; readonly reading: DailyReading | null; readonly licensedMeta: string | null; readonly watchOn?: boolean; readonly reminders?: readonly RuleId[] }
  | { readonly type: "reading_changed"; readonly reading: DailyReading }
  | { readonly type: "step_appended"; readonly at: number; readonly seed: CardSeed }
  /** The plan reading under the opening ("brief", once) or the end reading under the last end message ("end", once per slot key). */
  | { readonly type: "brief_ready"; readonly at: number; readonly turnId: "brief" | "end"; readonly key: string; readonly text: string; readonly provider: ExplainerProvider }
  | { readonly type: "guard_refused"; readonly at: number; readonly text: string }
  | { readonly type: "notice_added"; readonly at: number; readonly text: string; readonly wayOut: WayOut }
  | { readonly type: "draft_received"; readonly text: string; readonly autoSend: boolean }
  | { readonly type: "draft_consumed" }
  | { readonly type: "person_sent"; readonly at: number; readonly text: string; readonly turnId: string; readonly source?: "typed" | "chip" }
  /** A typed turn or "Why?" while an explanation is being written: the turn, the busy line and the Writing block, no call. */
  | { readonly type: "turn_queued"; readonly at: number; readonly text: string; readonly turnId: string }
  /** The queued turn goes out: waiting, and the call counted here. */
  | { readonly type: "turn_resumed"; readonly at: number; readonly turnId: string }
  | { readonly type: "chip_pressed"; readonly at: number; readonly chipId?: ChipId; readonly text: string }
  | { readonly type: "card_copied"; readonly at: number; readonly cardId: string }
  | { readonly type: "app_answered"; readonly at: number; readonly answer: AppAnswer }
  | { readonly type: "model_partial"; readonly at: number; readonly turnId: string; readonly text: string }
  | { readonly type: "model_still_waiting"; readonly turnId: string }
  | { readonly type: "model_ready"; readonly at: number; readonly turnId: string; readonly result: ChatResult; readonly cards: readonly CardSeed[]; readonly related: readonly CardSeed[]; readonly lockedMeta: string | null }
  | { readonly type: "model_failed"; readonly at: number; readonly turnId: string; readonly reason: ExplainerFailure; readonly until: string | null }
  | { readonly type: "stopped"; readonly at: number; readonly turnId: string }
  | { readonly type: "left_mid_turn"; readonly at: number; readonly turnId: string }
  | { readonly type: "card_started"; readonly cardId: string }
  | { readonly type: "card_result"; readonly at: number; readonly cardId: string; readonly outcome: ChatOutcome; readonly line: string; readonly rows: readonly DoneRow[]; readonly failure?: CardFailure | null; readonly settledRuleIds?: readonly RuleId[] }
  | { readonly type: "row_promoted"; readonly at: number; readonly rowId: string }
  | { readonly type: "card_appended"; readonly at: number; readonly seed: CardSeed }
  | { readonly type: "card_stale"; readonly at: number; readonly cardId: string; readonly line: string }
  /** A tapped checkbox on an idle recipe card flips the row's tick. */
  | { readonly type: "recipe_toggled"; readonly cardId: string; readonly ruleId: RuleId }
  /** The rows of every idle recipe card and row follow allowed.batch; a card left with no row collapses to the stale line. */
  | { readonly type: "recipe_narrowed"; readonly at: number; readonly ruleIds: readonly RuleId[] }
  | { readonly type: "lock_shown"; readonly at: number; readonly ruleIds: readonly RuleId[] }
  | { readonly type: "lock_dismissed" }
  | { readonly type: "end_reached"; readonly at: number; readonly title: string; readonly body: string | null; readonly groups: readonly ChatGroup[]; readonly brief: { readonly text: string; readonly provider: ExplainerProvider } | null }
  | { readonly type: "watch_noticed"; readonly at: number; readonly item: WatchItem; readonly changedAt: string | null }
  | { readonly type: "watch_returned"; readonly at: number; readonly ran: boolean }
  | { readonly type: "availability_changed"; readonly state: AiAvailability; readonly until: string | null }
  | { readonly type: "counter_near_limit"; readonly left: number }
  | { readonly type: "explain_state"; readonly text: string }
  | { readonly type: "walk_ended" }
  /* AGENT part B, chat side (DESIGN-AGENT 2b, 2e, 2g): the round events, the closer line and the saved word. */
  | { readonly type: "round_started"; readonly at: number; readonly roundId: string; readonly signalId: SignalId | null; readonly ruleId: RuleId | null; readonly waiting: boolean }
  | { readonly type: "round_rated"; readonly at: number; readonly roundId: string; readonly line: string; readonly card: CardSeed | null }
  | { readonly type: "round_refused"; readonly at: number; readonly roundId: string | null; readonly reason: RoundRefusal }
  | { readonly type: "closer_set"; readonly at: number; readonly line: string }
  | { readonly type: "card_saved"; readonly at: number; readonly cardId: string };

export function initialChatState(provider: ExplainerProvider): ChatState {
  return {
    messages: [],
    stream: { kind: "idle" },
    composer: { kind: "ready" },
    draft: null,
    live: null,
    working: null,
    walking: false,
    lockShown: false,
    calls: 0,
    announce: { text: "", seq: 0 },
    provider,
    seq: 1,
  };
}

export { reduce } from "./reduce";
