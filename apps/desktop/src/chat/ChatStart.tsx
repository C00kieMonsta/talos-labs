import { useApp } from "../app/context";
import { SCAN_ERROR_LABELS } from "../app/labels";
import { useGuidedHero } from "../guided/GuidedShell";
import { FAILED, FIRST_RUN, STOPPED } from "../guided/copy";
import type { ScanError } from "../scan/machine";
import { ChatStatus } from "./ChatStatus";

export type ChatStartVariant = "first_run" | "stopped" | "failed";

function textFor(variant: ChatStartVariant): { text: string; label: string } {
  switch (variant) {
    case "first_run":
      return { text: FIRST_RUN.body, label: FIRST_RUN.button };
    case "stopped":
      return { text: STOPPED.title, label: STOPPED.button };
    case "failed":
      return { text: `${FAILED.title} ${FAILED.body}`, label: FAILED.button };
  }
}

/** The first run, the stopped line and the failed line as the chat column draws them: one sentence, one primary (DESIGN-SIMPLE section 1). */
export function ChatStart({ variant, error, onStart }: { variant: ChatStartVariant; error?: ScanError; onStart(): void }) {
  const { settings } = useApp();
  const { text, label } = textFor(variant);
  useGuidedHero(true, false);
  return (
    <div className="chat chat-start-screen">
      <div className="chat-app">
        <p className="chat-app-body">{text}</p>
        {settings.developer.enabled && variant === "failed" && error !== undefined && <p className="chat-meta">{SCAN_ERROR_LABELS[error]}</p>}
        <button type="button" className="button button-primary chat-start" onClick={onStart}>
          {label}
        </button>
      </div>
      <ChatStatus text={text} seq={0} />
    </div>
  );
}
