import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RuleId } from "@talos/core";
import { useApp } from "../app/context";
import type { AiAvailability } from "@talos/core";
import type { AiConnectController } from "../scan/ai-connect";
import { useConnect } from "../scan/ai-connect";
import { CHAT } from "../guided/copy";
import { ChatFoot } from "./ChatFoot";
import { ChatMark } from "./ChatMark";
import { ChatStatus } from "./ChatStatus";
import { ChatStreamContext } from "./ChatStreamContext";
import { ChatTranscript } from "./ChatTranscript";
import type { ChatHandlers } from "./handlers";
import { useStickToBottom } from "./scroll";
import { useWatchController } from "../watch/watch-controller";
import type { ChatMessage, ChipId } from "./state";
import type { UseChat } from "./useChat";
import type { ResultAction } from "./ChatApp";

/** The newest headline the person can be sent to: the live card first, else the newest card or app headline. */
export function newestHeadlineId(messages: readonly ChatMessage[], live: string | null): string | null {
  // CHECKUP region: a panel card's headline is the check-up panel's, so the log never sends focus to it.
  const inLog = (m: ChatMessage) => !(m.kind === "card" && m.slot === "panel");
  if (live !== null && messages.some((m) => m.id === live && inLog(m))) return live;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m === undefined || !inLog(m)) continue;
    if (m.kind === "card" || (m.kind === "app" && m.headline !== null)) return m.id;
  }
  return null;
}

export interface ChatScreenProps {
  readonly resultAction?: ResultAction;
  /** The hook's value, called once by the home and shared with the check-up panel. */
  readonly chat: UseChat;
  /** "Show me in the list" on a chat card: the home scrolls the panel row into view and flashes it. */
  readonly onScrollToRow?: (ruleId: RuleId) => void;
}

/** The home's chat pane (DESIGN-HOME-V2 section 3): the head with the mark, the transcript, the foot, the one status element. */
/** False unlicensed on a Mac that cannot run Apple Intelligence: the Connect screen would offer nothing without paying (DESIGN-TIERS 1.3). */
export function connectLineShown(connect: Pick<AiConnectController, "locked" | "offered">, availability: AiAvailability | null): boolean {
  return !(connect.locked && (connect.offered?.apple === false || availability === "device_not_eligible"));
}

export function ChatScreen({ chat, onScrollToRow, resultAction }: ChatScreenProps) {
  const { settings, router, ai } = useApp();
  const connectLine = connectLineShown(useConnect(), ai.availability) && ai.availability === "not_connected";
  // A round's grey reason lines draw only when the watch has a judge: the provider it asked, else the one it reported (DESIGN-AGENT 2b).
  const watchState = useWatchController().state;
  const provider = watchState?.ai.provider ?? watchState?.judge?.provider ?? null;
  const modelLines = provider !== null;
  const { state, controller } = chat;
  // The chat outlives the home, so the cards already there when the person comes back skip the arrival fade.
  const [mountedState] = useState(chat.state);
  const logRef = useRef<HTMLDivElement | null>(null);
  const { pill, scrollToBottom } = useStickToBottom(logRef, state.messages.length, chat.forced, { reducedMotion: chat.reducedMotion, streaming: state.stream.kind === "streaming" });
  const headlines = useRef(new Map<string, HTMLHeadingElement>());
  const field = useRef<HTMLTextAreaElement | null>(null);
  const title = useRef<HTMLHeadingElement | null>(null);
  // Back from a finding or a detour mounts the chat afresh: focus lands on its heading, not on body.
  const cameBack = router.lastMove === "back";
  useEffect(() => {
    if (cameBack) title.current?.focus({ preventScroll: true });
    // Read once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const focusWanted = useRef<"field" | "headline" | null>(null);
  const headlineRef = useCallback((id: string, el: HTMLHeadingElement | null) => {
    if (el === null) headlines.current.delete(id);
    else headlines.current.set(id, el);
  }, []);
  // The log hook owns its scroll. Urgent and promoted cards also reveal themselves in the stacked page.
  const focusNewest = useCallback(
    (options: { preventScroll?: boolean; reveal?: boolean } = {}) => {
      const id = newestHeadlineId(state.messages, state.live);
      const headline = id === null ? undefined : headlines.current.get(id);
      if (headline === undefined) return;
      const page = logRef.current?.closest(".content");
      if (options.reveal && page !== null && page !== undefined && page.scrollHeight > page.clientHeight + 1) {
        const card = headline.closest(".chat-card") ?? headline;
        card.scrollIntoView({ block: "center", behavior: chat.reducedMotion ? "auto" : "smooth" });
      }
      headline.focus({ preventScroll: options.preventScroll === true });
    },
    [state.messages, state.live, chat.reducedMotion],
  );
  // After a chip or a settled card the newest headline takes focus; after the person's own send or Stop, the field.
  // A headline wish outlives a silent commit (card_started) so the promoted card still takes focus when its result announces.
  const seenSeq = useRef(state.announce.seq);
  useEffect(() => {
    const wanted = focusWanted.current;
    const announced = state.announce.seq !== seenSeq.current;
    seenSeq.current = state.announce.seq;
    if (wanted === "headline") focusNewest({ preventScroll: true });
    else if (wanted === "field") field.current?.focus();
    if (announced || wanted === "field") focusWanted.current = null;
  }, [state.announce.seq, focusNewest]);
  // The watch's act-now always moves focus to its headline; so does the walk's promoted card.
  useEffect(() => {
    if (chat.forced > 0) focusNewest({ preventScroll: true, reveal: true });
    // The forced counter is the trigger; the messages are read when it fires.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.forced]);
  useEffect(() => {
    if (chat.promoted > 0) focusNewest({ preventScroll: true, reveal: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.promoted]);
  // A second "Look into this" goes to the round on screen, not to the end of the log.
  const scrolledTo = chat.scrolledTo;
  useEffect(() => {
    if (scrolledTo === null) return;
    const el = headlines.current.get(scrolledTo.id);
    if (el === undefined) return;
    el.scrollIntoView({ block: "nearest", behavior: chat.reducedMotion ? "auto" : "smooth" });
    el.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrolledTo]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey && event.key.toLowerCase() === "l")) return;
      const target = event.target;
      if (target instanceof HTMLElement && target !== field.current && target.closest("input, textarea, [contenteditable]") !== null) return;
      event.preventDefault();
      field.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const handlers = useMemo<ChatHandlers>(
    () => ({
      ...controller,
      send: (text) => {
        focusWanted.current = "field";
        return controller.send(text);
      },
      chip: (id: ChipId) => {
        focusWanted.current = id === "why" ? "field" : "headline";
        controller.chip(id);
      },
      primary: (cardId, passphrase) => {
        focusWanted.current = "headline";
        controller.primary(cardId, passphrase);
      },
      link: (cardId) => {
        focusWanted.current = "headline";
        controller.link(cardId);
      },
      promote: (rowId) => {
        focusWanted.current = "headline";
        controller.promote(rowId);
      },
      stop: () => {
        focusWanted.current = "field";
        controller.stop();
      },
      ...(onScrollToRow === undefined ? {} : { scrollToRow: onScrollToRow }),
    }),
    [controller, onScrollToRow],
  );
  return (
    <ChatStreamContext.Provider value={chat.busy}>
      <div className="guided-chat">
        <h2 className="visually-hidden" tabIndex={-1} ref={title}>
          {CHAT.askTalos}
        </h2>
        <div className="chat-head" aria-hidden="true">
          <ChatMark size={16} />
          {CHAT.askTalos}
        </div>
        <ChatTranscript messages={state.messages} handlers={handlers} extras={chat.extras} logRef={logRef} headlineRef={headlineRef} restored={chat.restored || state === mountedState} modelLines={modelLines} resultAction={resultAction} />
        {state.memoryReading && <p className="msg-meta chat-memory-reading">Reading saved security activity…</p>}
        <ChatFoot
          chips={chat.chips.filter((chip) => chip.id !== "do_it_for_me").slice(0, 2)}
          onChip={handlers.chip}
          pill={pill}
          onPill={scrollToBottom}
          calls={settings.developer.enabled ? state.calls : null}
          state={state.composer}
          streaming={state.stream.kind !== "idle"}
          draft={state.draft}
          initialText={state.composerDraft ?? ""}
          onTextChange={chat.editDraft}
          onDraftConsumed={handlers.draftConsumed}
          onSend={handlers.send}
          onStop={handlers.stop}
          onNavigate={handlers.navigate}
          onNearLimit={chat.nearLimit}
          onEscape={() => focusNewest()}
          fieldRef={(el) => {
            field.current = el;
          }}
          noAi={chat.noAi}
          connectLine={connectLine}
        />
      </div>
      <ChatStatus text={state.announce.text} seq={state.announce.seq} />
    </ChatStreamContext.Provider>
  );
}
