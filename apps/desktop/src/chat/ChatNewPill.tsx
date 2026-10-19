import { ICONS } from "../app/icons";
import { CHAT } from "../guided/copy";

/** "New messages" straddling the foot's top edge while the person is scrolled up and something landed. */
export function ChatNewPill({ onClick }: { onClick(): void }) {
  return (
    <button type="button" className="chat-pill chat-new-pill" onClick={onClick}>
      <ICONS.arrowDown className="icon" size={16} strokeWidth={2} aria-hidden="true" focusable="false" />
      {CHAT.newMessages}
    </button>
  );
}
