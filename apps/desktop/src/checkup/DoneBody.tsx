import type { ActivityExtras, ChatHandlers } from "../chat/handlers";
import type { ChatMessage } from "../chat/state";
import type { RecordRow } from "./derive";
import { RecordRows } from "./RecordRows";
import { WalkCard } from "./WalkCard";

type Card = Extract<ChatMessage, { kind: "card" }>;

export interface DoneBodyProps {
  readonly record: readonly RecordRow[];
  readonly walk: Card | null;
  readonly index: { readonly i: number; readonly n: number } | null;
  readonly extras: ActivityExtras;
  readonly handlers: Pick<ChatHandlers, "primary" | "link" | "checkAgain" | "cancelWatch">;
}

/** The done body (DESIGN-HOME-V2 section 2): the settled rows stay as the record; the walk card lands under them with its own primary. No foot. */
export function DoneBody({ record, walk, index, extras, handlers }: DoneBodyProps) {
  return (
    <>
      {record.length > 0 && <RecordRows rows={record} />}
      {walk !== null && <WalkCard card={walk} index={index} extra={extras[walk.id] ?? []} handlers={handlers} />}
    </>
  );
}
