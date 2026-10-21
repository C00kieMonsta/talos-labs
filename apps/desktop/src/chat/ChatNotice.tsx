import { useContext } from "react";
import { AppContext } from "../app/context";
import type { Route } from "../app/router";
import type { ChatMessage, ChipId } from "./state";

type Notice = Extract<ChatMessage, { kind: "notice" }>;

/** One authored sentence with at most one way out: a chip, a text link, or a link to a System Settings pane. */
export function ChatNotice({ message, onChip, onNavigate }: { message: Notice; onChip(id: ChipId): void; onNavigate(route: Route): void }) {
  const { wayOut } = message;
  const app = useContext(AppContext);
  return (
    <div className="msg-body chat-notice-block">
      <p className="chat-notice">{message.text}</p>
      {wayOut?.kind === "chip" && (
        <div className="chips chat-chips-inline">
          <button type="button" className="chip chat-chip" onClick={() => onChip(wayOut.action)}>
            {wayOut.label}
          </button>
        </div>
      )}
      {wayOut?.kind === "link" && (
        <button type="button" className="guided-link" onClick={() => onNavigate(wayOut.route)}>
          {wayOut.label}
        </button>
      )}
      {wayOut?.kind === "pane" && (
        <button type="button" className="guided-link" onClick={() => void app?.adapters.openSettingsPane(wayOut.pane).catch(() => undefined)}>
          {wayOut.label}
        </button>
      )}
    </div>
  );
}
