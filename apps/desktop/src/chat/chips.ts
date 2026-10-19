import { ACTIVITY, CHAT, JOURNAL } from "../guided/copy";
import type { ChatMessage, ChatState, ChipId } from "./state";

/** The chip table of DESIGN-HOME-V2 section 3 over DESIGN-SIMPLE section 4: at most three, each at most 25 characters, every one zero calls but "Why?". */

export const MAX_CHIPS = 3;
export const MAX_CHIP_CHARS = 25;
/** Typed forms only (DESIGN-SIMPLE section 4): the sentence works, the chip is never offered. */
export const TYPED_ONLY: readonly ChipId[] = ["do_it_for_me", "show_list", "what_first"];

/** The panel's state as the chips see it; null once the result landed (the messages say the rest). */
export type ChipPhase = "ready" | "diagnosing" | null;

export interface Chip {
  readonly id: ChipId;
  readonly label: string;
}

/** What the plan says, read by the hook from the bridge; chips never name an accepted or snoozed item because they name none. */
export interface ChipFacts {
  /** Any undone step: "Do it for me" and "What's next?" apply. */
  readonly anyUndone: boolean;
  /** An undone step is critical or high: "What is urgent?" rather than "Where do I start?". */
  readonly urgentOrHigh: boolean;
  /** The opening already shows the urgent card, so the chip would repeat it. */
  readonly urgentLive: boolean;
  /** The newest card was derived on this Mac: "Leave it alone" leads. */
  readonly onDeviceCard: boolean;
  /** The newest card names one rule: "Why?" has a headline to ask about. */
  readonly ruleCard: boolean;
  /** The watch is active with a live item the chat may look into (allowed.investigate is not empty). */
  readonly lookInto: boolean;
  /** The watch is active and not already at 15 minutes: "Watch closer" applies. */
  readonly closer: boolean;
  /* CHAT LINES region (DESIGN-HOME-V2 section 3): the home's phase, the history and the licence. */
  /** ready or diagnosing before the result; null from the result on. */
  readonly phase: ChipPhase;
  /** Days of daily history: two or more offers "Your week" in the result's third slot, else "Write this up". */
  readonly historyDays: number;
  /** "Check again" is the full version's. */
  readonly licensed: boolean;
}

/** AGENT part B (2j): the chip row's slots after "Do this later" and after a what-if answer are read off the messages. */

const LABELS: Readonly<Record<ChipId, string>> = {
  do_it_for_me: CHAT.chips.doItForMe,
  what_is_urgent: CHAT.chips.whatIsUrgent,
  what_first: CHAT.chips.whatFirst,
  whats_next: CHAT.chips.whatsNext,
  show_list: CHAT.chips.showList,
  check_again: CHAT.chips.checkAgain,
  leave_alone: CHAT.chips.leaveAlone,
  why: CHAT.chips.why,
  try_again: CHAT.tryAgain,
  send_again: CHAT.sendAgain,
  remind_tomorrow: ACTIVITY.chips.remindTomorrow,
  remind_sunday: ACTIVITY.chips.remindSunday,
  what_if: ACTIVITY.chips.whatIf,
  write_up: ACTIVITY.chips.writeUp,
  look_into: ACTIVITY.chips.lookInto,
  watch_closer: ACTIVITY.chips.watchCloser,
  what_checked: JOURNAL.chip,
  your_week: CHAT.chips.yourWeek,
  what_read: CHAT.chips.whatRead,
  leaves_mac: CHAT.chips.leavesMac,
  what_reading: CHAT.chips.whatReading,
};

export function chipLabel(id: ChipId): string {
  return LABELS[id];
}

type Context = "opening" | "result" | "offer" | "end" | "nothing" | "later" | "what_if" | "reminded" | "watch" | "round" | "closer" | "list" | "scope" | "ready" | "diagnosing" | "panel_result" | "working" | "done";

/** The panel's result card says where the check-up is: idle is the list, working the batch, settled the walk or the closing. */
function panelContext(messages: readonly ChatMessage[]): Context | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m?.kind !== "card" || m.card.kind !== "result") continue;
    if (m.state === "idle" || m.state === "failed") return "panel_result";
    return m.state === "working" ? "working" : "done";
  }
  return null;
}

/** A card the person just declined: resolved as snoozed and naming a rule (a batch names several). */
function declined(m: ChatMessage): boolean {
  return m.kind === "card" && m.state === "resolved" && m.outcome === "snoozed" && m.card.ruleIds.length > 0;
}

/** What the newest message says about where the conversation is. */
function contextOf(messages: readonly ChatMessage[]): Context {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m === undefined) continue;
    switch (m.kind) {
      case "card": {
        // CHAT LINES region: a panel card (the result, the accept card, the walk's card) is the check-up panel's; the opening below answers for it.
        if (m.slot === "panel") continue;
        if (m.card.kind === "lock") return "result";
        // 2j: a watch card with an item (idle or resolved) offers the watch chips; the card a round appended keeps the round's.
        if (m.card.kind === "watch" && m.item !== null) {
          // A second tap's echo may sit between the round and the card it appended.
          const before = [...messages.slice(0, i)].reverse().find((p) => p.kind !== "row" && p.kind !== "notice" && p.kind !== "person");
          return before?.kind === "app" && before.label === "round" ? "round" : "watch";
        }
        if (m.card.kind === "watch") return m.state === "idle" ? "offer" : "result";
        if (declined(m)) return "later";
        if (m.state !== "idle" && m.state !== "working" && m.state !== "failed") return "result";
        const earlier = messages.slice(0, i);
        // A card promoted after a result (the row that came with it) keeps the result's chips, not an offer's.
        const before = [...earlier].reverse().find((p) => p.kind !== "row" && p.kind !== "notice");
        // "This is fine, I know it" steps the next row up; the watch chips stay while the item is live (2e).
        if (before?.kind === "card" && before.card.kind === "watch" && before.item !== null && before.state === "resolved") return "watch";
        if (earlier.every((p) => p.kind !== "person" && !(p.kind === "app" && p.label !== "opening"))) return "opening";
        if (before !== undefined && declined(before)) return "later";
        if (before?.kind === "app" && before.label === "what_if") return "what_if";
        if (before?.kind === "app" && before.label === "remind") return "reminded";
        return before?.kind === "card" && before.state === "resolved" ? "result" : "offer";
      }
      case "app":
        if (m.label === "end") return "end";
        if (m.label === "opening") return panelContext(messages) ?? "opening";
        // The ready and diagnosing turns say nothing on their own; the facts' phase does.
        if (m.label === "phase") continue;
        if (m.label === "watch") return "watch";
        if (m.label === "list") return "list";
        if (m.label === "result") return "result";
        if (m.label === "what_if") return "what_if";
        if (m.label === "remind") return "reminded";
        if (m.label === "recover") return "watch";
        if (m.label === "round") return "round";
        if (m.label === "closer") return "closer";
        // DESIGN-JOURNAL section 5: the scope answer has its own row and never falls to the offer's.
        if (m.label === "scope") return "scope";
        return "offer";
      case "model":
        return "offer";
      // A question with no answer keeps the chips of the message before it; its own "Send again" sits on the turn.
      case "person":
      case "row":
      case "notice":
        continue;
    }
  }
  return "nothing";
}

/** The chips for the state; empty while a turn streams. */
export function chipsFor(state: ChatState, facts: ChipFacts): readonly Chip[] {
  // No chip while a turn streams or a card works: nothing may start a second request or a second card. The panel's batch is the one exception, with two chips that land no card.
  if (state.stream.kind !== "idle") return [];
  if (state.working !== null && (facts.phase !== null || panelContext(state.messages) !== "working")) return [];
  const disabled = state.composer.kind === "limit" || state.composer.kind === "signed_out";
  const ids: ChipId[] = [];
  const next = () => {
    if (facts.anyUndone) ids.push("whats_next");
  };
  // The third slot of the result row follows the history (DESIGN-SIMPLE section 4), never the licence.
  const week = () => ids.push(facts.historyDays >= 2 ? "your_week" : "write_up");
  switch (facts.phase ?? contextOf(state.messages)) {
    case "ready":
      ids.push("what_read", "leaves_mac");
      break;
    case "diagnosing":
      ids.push("what_reading", "leaves_mac");
      break;
    case "panel_result":
      if (facts.urgentOrHigh) ids.push("what_is_urgent");
      ids.push("what_checked");
      week();
      break;
    case "working":
      ids.push("what_checked");
      week();
      break;
    case "done":
      // The walk's card idle in the panel is the next step, so "What's next?" would point at it.
      if (!state.messages.some((m) => m.kind === "card" && m.slot === "panel" && m.card.kind !== "result" && m.state === "idle")) next();
      ids.push("check_again", "what_checked");
      break;
    case "opening":
      if (!facts.anyUndone) {
        ids.push("check_again", "what_checked");
        break;
      }
      // DESIGN-ITERATION-5 section 2: Do it for me, What is urgent? (or the list while the urgent card is live), Write this up.
      ids.push("do_it_for_me");
      if (facts.urgentOrHigh && !facts.urgentLive) ids.push("what_is_urgent");
      else if (!facts.urgentOrHigh) ids.push("what_first");
      else ids.push("show_list");
      ids.push("write_up");
      if (!ids.includes("show_list")) ids.push("show_list");
      break;
    case "later":
      ids.push("remind_tomorrow", "what_if");
      next();
      ids.push("show_list");
      break;
    case "reminded":
      // The reminder is set, so its chip goes; Why? would ask about the rule just put off.
      ids.push("what_if");
      next();
      ids.push("show_list");
      break;
    case "what_if":
      // The what-if was answered: Leave it alone sits beside the answer and the chip is not repeated.
      ids.push("leave_alone");
      next();
      ids.push("show_list");
      break;
    case "result":
      next();
      ids.push("show_list", "check_again");
      break;
    // DESIGN-AGENT 2j: after a watch look or act message, Look into this, Watch closer, What's next?, the list.
    case "watch":
      if (facts.lookInto) ids.push("look_into");
      if (facts.closer) ids.push("watch_closer");
      next();
      ids.push("show_list");
      break;
    case "round":
      if (facts.closer) ids.push("watch_closer");
      next();
      ids.push("show_list", "check_again");
      break;
    case "closer":
      next();
      ids.push("show_list");
      break;
    // The list is open, so its chip is not offered again.
    case "list":
      next();
      ids.push("check_again");
      break;
    case "offer":
      // After a model turn: Why?, What's next?, What if I leave it? (DESIGN-HOME-V2 section 3).
      if (facts.onDeviceCard) ids.push("leave_alone", "what_if");
      else if (facts.ruleCard) ids.push("why");
      next();
      if (facts.ruleCard && !ids.includes("what_if")) ids.push("what_if");
      ids.push("show_list");
      break;
    case "end":
      ids.push("write_up", "show_list", "check_again", "what_checked");
      break;
    case "nothing":
      ids.push("show_list", "check_again", "what_checked");
      break;
    // DESIGN-JOURNAL section 5: after the scope answer, What's next?, the list, Check again.
    case "scope":
      next();
      ids.push("show_list", "check_again");
      break;
  }
  // The empty list is never offered (the owner's empty "The plan" heading); Check again is the full version's; the typed-only forms are never chips.
  const dropped = (id: ChipId) => TYPED_ONLY.includes(id) || (id === "show_list" && !facts.anyUndone) || (id === "check_again" && !facts.licensed);
  return ids
    .filter((id) => !dropped(id) && !(disabled && id === "why"))
    .slice(0, MAX_CHIPS)
    .map((id) => ({ id, label: LABELS[id] }));
}
