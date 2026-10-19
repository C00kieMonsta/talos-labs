import { createContext, useSyncExternalStore } from "react";

/** A question handed in by the watch window (watch:open { screen: "chat", question }); `seq` makes a repeat distinct. */
export interface ChatDraft {
  readonly text: string;
  readonly seq: number;
}

export interface ChatDraftSlot {
  /** The latest draft; null when none arrived or the chat took it. */
  readonly draft: ChatDraft | null;
  /** The chat took draft `seq`: App drops it so a remount does not replay it. */
  consume(seq: number): void;
}

/** App provides the latest draft; the chat consumes it once as draft_received. */
export const ChatDraftContext = createContext<ChatDraftSlot>({ draft: null, consume: () => undefined });

/* CHAT LINES region (DESIGN-HOME-V2 section 3): a notification tap (watch:open { screen: "watch" }) lands the look card in the chat. */
let watchCardSeq = 0;
const watchCardListeners = new Set<() => void>();

/** App bumps this on watch:open { screen: "watch" }; the chat lands the look card once per bump. */
export function bumpWatchCard(): void {
  watchCardSeq += 1;
  for (const listener of watchCardListeners) listener();
}

function subscribeWatchCard(listener: () => void): () => void {
  watchCardListeners.add(listener);
  return () => watchCardListeners.delete(listener);
}

const readWatchCardSeq = () => watchCardSeq;
let consumedWatchCard = 0;

/** The chat took bump `seq`: true once per bump, so a tap before the home mounts still lands and a later remount never replays it. */
export function consumeWatchCard(seq: number): boolean {
  if (seq === consumedWatchCard) return false;
  consumedWatchCard = seq;
  return true;
}

/** The current bump count; 0 before any tap. */
export function useWatchCardSeq(): number {
  return useSyncExternalStore(subscribeWatchCard, readWatchCardSeq, readWatchCardSeq);
}
