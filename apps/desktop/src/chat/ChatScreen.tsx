import { useCallback, useEffect, useMemo, useRef } from "react";
import { useApp } from "../app/context";
import { useGuidedHero, useGuidedStrip } from "../guided/GuidedShell";
import { CHAT } from "../guided/copy";
import type { ChatBridge } from "../guided/state";
import { ChatFoot } from "./ChatFoot";
import { ChatStatus } from "./ChatStatus";
import { ChatStreamContext } from "./ChatStreamContext";
import { ChatTranscript } from "./ChatTranscript";
import type { ChatHandlers } from "./handlers";
import { useStickToBottom } from "./scroll";
import { AI_BADGES_SHORT } from "../watch/copy";
import { useWatchController } from "../watch/watch-controller";
import type { ChatMessage, ChipId } from "./state";
import { useChat } from "./useChat";

/** The newest headline the person can be sent to: the live card first, else the newest card or app headline. */
export function newestHeadlineId(messages: readonly ChatMessage[], live: string | null): string | null {
  if (live !== null) return live;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m?.kind === "card" || (m?.kind === "app" && m.headline !== null)) return m.id;
  }
  return null;
}

/** The chat route in the guided shell: the strip's "Step by step", the breathing spiral while a turn runs, the transcript, the foot, the one status element. */
export function ChatScreen({ bridge }: { bridge: ChatBridge }) {
  const { settings } = useApp();
  const chat = useChat(bridge);
  // The judge's badge for a round's grey lines: the provider the watch asked, else the one it reported (DESIGN-AGENT 2b).
  const watchState = useWatchController().state;
  const provider = watchState?.ai.provider ?? watchState?.judge?.provider ?? null;
  const badge = provider === null ? null : AI_BADGES_SHORT[provider];
  const { state, controller } = chat;
  const { stepByStep } = bridge;
  const strip = useMemo(() => ({ links: [{ label: CHAT.stepByStep, onClick: stepByStep }] }), [stepByStep]);
  useGuidedStrip(strip);
  useGuidedHero(true, false, chat.busy);
  const logRef = useRef<HTMLDivElement | null>(null);
  const { pill, scrollToBottom } = useStickToBottom(logRef, state.messages.length, chat.forced, { reducedMotion: chat.reducedMotion, streaming: state.stream.kind === "streaming" });
  const headlines = useRef(new Map<string, HTMLHeadingElement>());
  const field = useRef<HTMLTextAreaElement | null>(null);
  const focusWanted = useRef<"field" | "headline" | null>(null);
  const headlineRef = useCallback((id: string, el: HTMLHeadingElement | null) => {
    if (el === null) headlines.current.delete(id);
    else headlines.current.set(id, el);
  }, []);
  // The stick-to-bottom hook owns the scroll; an automatic focus must not cut its smooth scroll short, Escape may.
  const focusNewest = useCallback(
    (options: { preventScroll?: boolean } = {}) => {
      const id = newestHeadlineId(state.messages, state.live);
      if (id !== null) headlines.current.get(id)?.focus({ preventScroll: options.preventScroll === true });
    },
    [state.messages, state.live],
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
    if (chat.forced > 0) focusNewest({ preventScroll: true });
    // The forced counter is the trigger; the messages are read when it fires.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.forced]);
  useEffect(() => {
    if (chat.promoted > 0) focusNewest({ preventScroll: true });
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
    }),
    [controller],
  );
  return (
    <ChatStreamContext.Provider value={chat.busy}>
      <div className="guided-chat">
        <h1 className="visually-hidden">{CHAT.chat}</h1>
        <ChatTranscript messages={state.messages} handlers={handlers} extras={chat.extras} logRef={logRef} headlineRef={headlineRef} restored={chat.restored} badge={badge} />
        <ChatFoot
          chips={chat.chips}
          onChip={handlers.chip}
          pill={pill}
          onPill={scrollToBottom}
          calls={settings.developer.enabled ? state.calls : null}
          state={state.composer}
          streaming={state.stream.kind !== "idle"}
          draft={state.draft}
          onDraftConsumed={handlers.draftConsumed}
          onSend={handlers.send}
          onStop={handlers.stop}
          onNavigate={handlers.navigate}
          onNearLimit={chat.nearLimit}
          onEscape={() => focusNewest()}
          fieldRef={(el) => {
            field.current = el;
          }}
        />
      </div>
      <ChatStatus text={state.announce.text} seq={state.announce.seq} />
    </ChatStreamContext.Provider>
  );
}
