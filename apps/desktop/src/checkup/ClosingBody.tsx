import type { ChatHandlers } from "../chat/handlers";
import type { RecordRow } from "./derive";
import { RecordRows } from "./RecordRows";
import { lockedLineOf } from "./rows";
import { UnlockLine } from "./UnlockLine";

export interface ClosingBodyProps {
  readonly rows: readonly RecordRow[];
  /** The free version's still-open items drawn only as a count line; 0 when licensed. */
  readonly lockedCount?: number;
  readonly cardId?: string | null;
  readonly unlockOpen?: boolean;
  readonly handlers?: Pick<ChatHandlers, "unlockToggle" | "licenceAccepted">;
}

/** The closing body (DESIGN-HOME-V2 section 2): the still-open rows with their severity marks, then the free count line; a left-alone row is removed, not drawn; nothing with nothing left. */
export function ClosingBody({ rows, lockedCount = 0, cardId = null, unlockOpen = false, handlers }: ClosingBodyProps) {
  const line = lockedLineOf(lockedCount, rows.length === 0);
  if (rows.length === 0 && line === null) return null;
  return (
    <>
      {rows.length > 0 && <RecordRows rows={rows} />}
      {line !== null && handlers !== undefined && <UnlockLine text={line} cardId={cardId} open={unlockOpen} handlers={handlers} alone={rows.length === 0} />}
    </>
  );
}
