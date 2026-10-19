import { CHAT } from "../guided/copy";
import type { ChatMessage } from "./state";

type Person = Extract<ChatMessage, { kind: "person" }>;

/** The person's turn: the right-hand bubble; "Stopped." (or the detour line) and "Send again" under it when a turn was stopped. */
export function ChatPerson({ message, onResend }: { message: Person; onResend(text: string): void }) {
  return (
    <div className="chat-person-turn">
      <div className="bubble chat-person">{message.text}</div>
      {message.stopped && <p className="msg-meta chat-person-meta">{message.detour === true ? CHAT.leftMidTurn : CHAT.stopped}</p>}
      {message.resend && (
        <div className="chips chat-chips-inline">
          <button type="button" className="chip chat-chip" onClick={() => onResend(message.text)}>
            {CHAT.sendAgain}
          </button>
        </div>
      )}
    </div>
  );
}
