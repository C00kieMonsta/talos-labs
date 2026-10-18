import { ChatProgress } from "../../chat/ChatProgress";
import { ChatScreen } from "../../chat/ChatScreen";
import { ChatStart } from "../../chat/ChatStart";
import type { GuidedController } from "../state";

/** The one home (DESIGN-SIMPLE section 1): a line and a button before and around the check, the progress line during it, the chat after it. */
export function Home({ controller, onStart }: { controller: GuidedController; onStart(): void }) {
  const { phase } = controller;
  switch (phase.kind) {
    case "first_run":
      return <ChatStart variant="first_run" onStart={onStart} />;
    case "stopped":
      return <ChatStart variant="stopped" onStart={controller.start} />;
    case "failed":
      return <ChatStart variant="failed" error={phase.error} onStart={controller.start} />;
    case "scanning":
      return <ChatProgress />;
    case "chat":
      return <ChatScreen bridge={controller.chat} />;
    default:
      // The walk-through kinds are unreachable until P2 deletes them.
      return null;
  }
}
