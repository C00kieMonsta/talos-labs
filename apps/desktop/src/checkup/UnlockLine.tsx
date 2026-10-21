import type { Ref } from "react";
import { useApp } from "../app/context";
import { LicenceField } from "../components/LicenceField";
import type { ChatHandlers } from "../chat/handlers";
import { RESULT } from "../guided/copy";

export interface UnlockLineProps {
  readonly text: string;
  /** The result card a valid key unlocks; null draws the sentence alone. */
  readonly cardId: string | null;
  /** chat.unlockOpen: one licence field open at a time. */
  readonly open: boolean;
  readonly handlers: Pick<ChatHandlers, "unlockToggle" | "licenceAccepted">;
  /** No row above it: the line starts at the body's edge. */
  readonly alone?: boolean;
  readonly lineRef?: Ref<HTMLDivElement>;
}

/** The free version's count line (DESIGN-TIERS 2.6): the sentence, then "Unlock", which opens the licence field in place. */
export function UnlockLine({ text, cardId, open, handlers, alone = false, lineRef }: UnlockLineProps) {
  const { adapters } = useApp();
  return (
    <div className={alone ? "unlock alone" : "unlock"} ref={lineRef}>
      <span>{text}</span>
      {cardId !== null && !open && (
        <button type="button" className="row-link" onClick={() => handlers.unlockToggle(cardId)}>
          {RESULT.unlock}
        </button>
      )}
      {cardId !== null && open && (
        <div className="licence">
          <LicenceField autoFocus onUnlocked={() => handlers.licenceAccepted(cardId)} onBuy={() => void adapters.fixes.openBuyPage()} />
        </div>
      )}
    </div>
  );
}
