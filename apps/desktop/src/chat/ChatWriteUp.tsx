import { useEffect, useState } from "react";
import { ACTIVITY } from "../guided/copy";

/** How long "Copied" stays beside the primary. */
export const COPIED_MS = 1500;

/** The write-up's item indent (packages/core writeup.ts); a wrapped item hangs under its first word. */
const INDENT = "  ";

/** One line of the pre as a block span, so the copied text is unchanged and a wrapped item hangs. */
function WriteUpLine({ line, last }: { line: string; last: boolean }) {
  const hangs = line.startsWith(INDENT);
  return (
    <span className={hangs ? "chat-writeup-line chat-writeup-item" : "chat-writeup-line"}>
      {line}
      {!last && "\n"}
    </span>
  );
}

/**
 * The write-up card's preview, its one primary and its one link (docs/design/DESIGN-AGENT.md 2g): a pre that scrolls past eight lines (focusable, so the keyboard can scroll it),
 * "Copy it" with the word "Copied" for 1500 ms after a successful copy, and "Save as a file…" with "Saved." once the panel answered saved. No live region: the chat's one status element announces both.
 */
export function ChatWriteUp({ text, copiedAt, savedAt, onCopy, onSave }: { text: string; copiedAt: number | null; savedAt: number | null; onCopy: () => void; onSave: () => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (copiedAt === null) return;
    setCopied(true);
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copiedAt]);
  return (
    <>
      <pre className="chat-writeup" tabIndex={0}>
        {text.split("\n").map((line, i, all) => (
          <WriteUpLine key={i} line={line} last={i === all.length - 1} />
        ))}
      </pre>
      <div className="chat-writeup-actions">
        <button type="button" className="button button-primary chat-card-primary" onClick={onCopy}>
          {ACTIVITY.writeUp.copy}
        </button>
        {copied && <span className="chat-writeup-copied">{ACTIVITY.writeUp.copied}</span>}
      </div>
      <div className="chat-writeup-actions">
        <button type="button" className="guided-link chat-writeup-save" onClick={onSave}>
          {ACTIVITY.writeUp.save}
        </button>
        {savedAt !== null && <span className="chat-writeup-saved">{ACTIVITY.writeUp.saved}</span>}
      </div>
    </>
  );
}
