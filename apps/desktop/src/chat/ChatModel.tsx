import { aiBadge } from "../app/labels";
import { ModelText } from "../components/ModelText";
import { CHAT } from "../guided/copy";
import { waitingKey } from "./providers";
import type { ChatMessage } from "./state";

type Model = Extract<ChatMessage, { kind: "model" }>;

/** The model's voice: a rule-left block, the caret while streaming, a visible Writing line until the first word or the still-waiting line, the badge from the first partial, never a control. */
export function ChatModel({ message }: { message: Model }) {
  return (
    <div className="guided-model" aria-live={message.streaming ? "off" : undefined}>
      <ModelText text={message.text} caret={message.streaming} />
      {message.streaming && message.text.length === 0 && !message.stillWaiting && <p className="chat-meta chat-writing">{CHAT.writing}</p>}
      {message.text.length > 0 && <p className="chat-badge">{aiBadge(message.provider)}</p>}
      {message.stillWaiting && <p className="chat-meta">{CHAT.stillWaiting[waitingKey(message.provider)]}</p>}
    </div>
  );
}
