import { MODEL_MARK_NAMES } from "../app/labels";
import { ModelText } from "../components/ModelText";
import { CHAT } from "../guided/copy";
import { waitingKey } from "./providers";
import type { ChatMessage } from "./state";

type Model = Extract<ChatMessage, { kind: "model" }>;

/** The model's turn (DESIGN-HOME-V2 section 3): the hidden provider name, the dots before the first word, the caret while it writes, never a control. */
export function ChatModel({ message }: { message: Model }) {
  const waiting = message.streaming && message.text.length === 0;
  return (
    <div className="msg-body guided-model" aria-live={message.streaming ? "off" : undefined} data-provider={message.provider}>
      <span className="visually-hidden">{MODEL_MARK_NAMES[message.provider]}</span>
      {waiting ? (
        <div className="dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
      ) : (
        <ModelText text={message.text} caret={message.streaming} />
      )}
      {message.stillWaiting && <p className="msg-meta">{CHAT.stillWaiting[waitingKey(message.provider)]}</p>}
    </div>
  );
}
