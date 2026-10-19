import { CHAT } from "../guided/copy";
import { ChatChips } from "./ChatChips";
import { ChatComposer } from "./ChatComposer";
import type { ChatComposerProps } from "./ChatComposer";
import { ChatNewPill } from "./ChatNewPill";
import type { Chip } from "./chips";
import { HOME } from "../app/router";
import type { ChipId } from "./state";

export interface ChatFootProps extends ChatComposerProps {
  readonly chips: readonly Chip[];
  onChip(id: ChipId): void;
  readonly pill: boolean;
  onPill(): void;
  /** Developer mode: the call counter under the form; null hides it. */
  readonly calls: number | null;
}

/** The foot (DESIGN-HOME-V2 section 3): the pill straddling its top edge, the chips, the composer, the connect line with no AI, the Developer calls line. */
export function ChatFoot(props: ChatFootProps) {
  const { chips, onChip, pill, onPill, calls, ...composer } = props;
  return (
    <div className="chat-foot">
      {pill && <ChatNewPill onClick={onPill} />}
      <ChatChips chips={chips} onChip={onChip} hidden={composer.streaming} />
      <ChatComposer {...composer} />
      {composer.noAi === true && (
        <p className="connect-line">
          <span>{CHAT.connectLine}</span>
          <button type="button" className="guided-link" onClick={() => composer.onNavigate({ name: "connect", returnTo: HOME })}>
            {CHAT.connectLink}
          </button>
        </p>
      )}
      {calls !== null && <p className="msg-meta chat-calls">{CHAT.calls.replace("{n}", String(calls))}</p>}
    </div>
  );
}
