import type { RefObject } from "react";
import type { RuleId } from "@talos/core";
import { CHAT } from "../guided/copy";
import { cardHeadline } from "./cards";
import { ChatApp } from "./ChatApp";
import type { ResultAction } from "./ChatApp";
import { ChatCard } from "./ChatCard";
import { ChatDay } from "./ChatDay";
import { ChatExchange, exchangeName } from "./ChatExchange";
import { ChatAvatar } from "./ChatMark";
import { ChatModel } from "./ChatModel";
import { ChatNotice } from "./ChatNotice";
import { ChatPerson } from "./ChatPerson";
import { ChatRow } from "./ChatRow";
import { ChatScope } from "./ChatScope";
import type { ActivityExtras, ChatHandlers } from "./handlers";
import type { ChatMessage } from "./state";

interface Exchange {
  readonly person: string | null;
  readonly messages: ChatMessage[];
}

/** A new exchange starts at a person turn, at the opening, end and watch-lead messages, and at a watch card with no lead before it. */
function startsExchange(m: ChatMessage, prev: ChatMessage | undefined): boolean {
  if (m.kind === "person") return true;
  if (m.kind === "app") return m.label === "opening" || m.label === "end" || m.label === "watch";
  return m.kind === "card" && m.card.kind === "watch" && !(prev?.kind === "app" && prev.label === "watch");
}

/** A headline-less app turn is named from its first body line, so two app exchanges never share a name (axe landmark-unique). */
function firstLine(body: string | null): string | null {
  const line = body?.split(/\r?\n/).find((l) => l.trim().length > 0);
  return line === undefined ? null : line.trim();
}

/** The headline an app-started exchange is named after: the app message's own (or its first line), or the watch card's. */
function exchangeHeadline(exchange: Exchange): string | null {
  const first = exchange.messages[0];
  if (first === undefined) return null;
  if (first.kind === "app") return first.headline ?? firstLine(first.body);
  if (first.kind === "card") return cardHeadline({ card: first.card, step: first.step, item: first.item, ...(first.rating === undefined ? {} : { rating: first.rating }) });
  return null;
}

export function exchangesOf(messages: readonly ChatMessage[]): readonly Exchange[] {
  const out: Exchange[] = [];
  for (const [i, m] of messages.entries()) {
    const current = out[out.length - 1];
    if (current === undefined || startsExchange(m, messages[i - 1])) {
      out.push({ person: m.kind === "person" ? m.text : null, messages: [m] });
    } else {
      current.messages.push(m);
    }
  }
  return out;
}

/** The day divider before an exchange (DESIGN-HOME-V2 section 3): the opening's reads the day, a watch exchange's the day and the time. */
function dayBefore(exchange: Exchange): "day" | "time" | null {
  const first = exchange.messages[0];
  if (first === undefined) return null;
  if (first.kind === "app" && first.label === "opening") return "day";
  if ((first.kind === "app" && first.label === "watch") || (first.kind === "card" && first.card.kind === "watch")) return "time";
  return null;
}

/** An answer with no text of its own (the typed accept form's) is only its cards; the turn draws nothing. */
function emptyAnswer(m: ChatMessage): boolean {
  if (m.kind !== "app" || m.label !== "answer") return false;
  return m.headline === null && m.body === null && m.lead === null && m.round === null && m.checklist === null && m.rows.length === 0 && m.groups.length === 0 && m.sourceLine === null && (m.scope === undefined || m.scope === null);
}

/** The rows the idle result card lists on the panel; a log card for one of them draws the link form. */
export function panelRowsOf(messages: readonly ChatMessage[]): readonly RuleId[] {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m?.kind === "card" && m.card.kind === "result") return m.state === "idle" ? m.card.ruleIds : [];
  }
  return [];
}

type Side = "app" | "person";

const sideOf = (m: ChatMessage): Side => (m.kind === "person" ? "person" : "app");

export interface ChatTranscriptProps {
  readonly resultAction?: ResultAction;
  readonly messages: readonly ChatMessage[];
  readonly handlers: ChatHandlers;
  readonly extras: ActivityExtras;
  readonly logRef: RefObject<HTMLDivElement | null>;
  /** Registers each headline so the screen can move focus to the newest one. */
  readonly headlineRef: (id: string, el: HTMLHeadingElement | null) => void;
  /** A transcript restored after a detour: its turns were seen already and do not enter again. */
  readonly restored?: boolean;
  /** True when the watch has a judge, so a round's grey reason lines draw; false with AI off or no provider. */
  readonly modelLines?: boolean;
  /** The clock the day dividers compare against; Date.now() when absent. */
  readonly now?: number;
}

/**
 * div.chat: a region, not a log; nothing inside it is live. Exchanges in order; every turn is a `.msg` row with the avatar column on the app
 * side and the bubble on the person's, grouped 4 px apart when the side repeats (DESIGN-HOME-V2 section 3). A panel card is never drawn here.
 */
export function ChatTranscript({ messages, handlers, extras, logRef, headlineRef, restored = false, modelLines = false, now, resultAction }: ChatTranscriptProps) {
  // CHECKUP region: a panel card (the result, the accept card, the walk's live card) is the check-up panel's to draw, never the log's.
  const exchanges = exchangesOf(messages.filter((m) => !(m.kind === "card" && m.slot === "panel") && !emptyAnswer(m)));
  const panelRows = panelRowsOf(messages);
  let currentOpeningIndex = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message?.kind === "app" && message.label === "opening") { currentOpeningIndex = i; break; }
  }
  const currentOpening = messages[currentOpeningIndex]?.id;
  // Working cards give up `live`, but still own the current setting step.
  const guidanceActive = messages.slice(currentOpeningIndex + 1).some(message => message.kind === "card" && message.slot === "panel" && message.card.kind !== "result" && (message.state === "idle" || message.state === "working" || message.state === "failed"));
  let previous: Side | null = null;
  const names = new Map<string, number>();
  const body = (m: ChatMessage) => {
    switch (m.kind) {
      case "app":
        // The scope answer has its own lines and link (DESIGN-JOURNAL section 5).
        if (m.label === "scope" && m.scope !== undefined && m.scope !== null) return <ChatScope message={m} headlineRef={(el) => headlineRef(m.id, el)} onNavigate={handlers.navigate} />;
        // A round's rows are keyed by its roundId, a card's by the card id.
        return <ChatApp message={m} headlineRef={(el) => headlineRef(m.id, el)} onPromoteStep={handlers.promoteStep} onNavigate={handlers.navigate} activity={m.round === null ? [] : (extras[m.round.roundId] ?? [])} modelLines={modelLines} resultAction={resultAction?.messageId === m.id ? resultAction : undefined} hideGuideHint={guidanceActive && m.id === currentOpening} />;
      case "person":
        return <ChatPerson message={m} onResend={handlers.send} />;
      case "model":
        return <ChatModel message={m} />;
      case "card":
        return (
          <div className="msg-body">
            <ChatCard message={m} handlers={handlers} extraRows={extras[m.id] ?? []} headlineRef={(el) => headlineRef(m.id, el)} panelRows={panelRows} />
          </div>
        );
      case "row":
        return <ChatRow message={m} onPromote={handlers.promote} />;
      case "notice":
        return <ChatNotice message={m} onChip={handlers.chip} onNavigate={handlers.navigate} />;
    }
  };
  return (
    <div ref={logRef} className="chat" role="region" aria-label={CHAT.conversation} data-restored={restored ? "true" : undefined}>
      <div className="chat-inner">
        {exchanges.map((exchange) => {
          const first = exchange.messages[0]!;
          const day = dayBefore(exchange);
          const name = exchangeName(exchange.person, exchangeHeadline(exchange));
          // A repeated name gets its count, so the same words typed twice stay two landmarks (axe landmark-unique).
          const nth = (names.get(name) ?? 0) + 1;
          names.set(name, nth);
          // A divider breaks the grouping, so the first turn under it shows the mark again.
          if (day !== null) previous = null;
          return (
            <div key={first.id} className="chat-exchange-slot">
              {day !== null && <ChatDay at={first.at} time={day === "time"} now={now} />}
              <ChatExchange label={nth === 1 ? name : `${name} (${nth})`}>
                {exchange.messages.map((m) => {
                  const side = sideOf(m);
                  const grouped = previous === side;
                  previous = side;
                  return (
                    <div key={m.id} className={`msg msg-${side}${grouped ? " grouped" : ""}`} data-kind={m.kind}>
                      {side === "app" && <ChatAvatar grouped={grouped} />}
                      {body(m)}
                    </div>
                  );
                })}
              </ChatExchange>
            </div>
          );
        })}
      </div>
    </div>
  );
}
