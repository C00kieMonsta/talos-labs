import { createContext, useCallback, useContext, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import type { RuleId } from "@talos/core";
import type { GuidedController } from "../guided/state";
import { ChatStreamContext } from "./ChatStreamContext";
import { useChat } from "./useChat";
import type { ChatHooks, UseChat } from "./useChat";

/** The chat's live state for every route: the hook's value and the home's row scroll, set while the home is mounted. */
export interface ChatLive {
  readonly chat: UseChat;
  /** The controller the chat runs on, so the expert screens count with the panel's tally. */
  readonly guided?: GuidedController;
  setScrollToRow(scroll: ((ruleId: RuleId) => void) | null): void;
}

export const ChatLiveContext = createContext<ChatLive | null>(null);

/**
 * Calls useChat once above the routes (DESIGN-HOME-V2 section 3), so a turn in flight streams on and the round's rows stay
 * while the person is in Settings or on a finding; every ExplainPanel on any route waits on a running turn.
 */
export function ChatLiveProvider({ guided, children }: { guided: GuidedController; children?: ReactNode }) {
  const scrollRef = useRef<((ruleId: RuleId) => void) | null>(null);
  const hooks = useMemo<ChatHooks>(() => ({ scrollToRow: (ruleId) => scrollRef.current?.(ruleId) }), []);
  const chat = useChat(guided.chat, guided.phase.kind, hooks);
  const setScrollToRow = useCallback((scroll: ((ruleId: RuleId) => void) | null) => {
    scrollRef.current = scroll;
  }, []);
  const value = useMemo<ChatLive>(() => ({ chat, guided, setScrollToRow }), [chat, guided, setScrollToRow]);
  return (
    <ChatLiveContext.Provider value={value}>
      <ChatStreamContext.Provider value={chat.busy}>{children}</ChatStreamContext.Provider>
    </ChatLiveContext.Provider>
  );
}

/** The live chat; only the home and its tests read it, always under ChatLiveProvider. */
export function useChatLive(): ChatLive {
  const live = useContext(ChatLiveContext);
  if (live === null) throw new Error("useChatLive outside ChatLiveProvider");
  return live;
}
