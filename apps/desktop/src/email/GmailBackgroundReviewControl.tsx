import { useGmailAssistant } from "./GmailAssistantProvider";
import "../styles/gmail-background-review.css";

function clockTime(value: string | null): string | null {
  if (value === null) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
}

function phaseCopy(phase: ReturnType<typeof useGmailAssistant>["snapshot"]["phase"], lastCheckedAt: string | null, reviewedCount: number | null, truncatedCount: number | null, error: string | null): string {
  switch (phase) {
    case "off": return "Automatic inbox review is off.";
    case "idle": return "Automatic inbox review is on. The first check starts now.";
    case "checking": return "Checking up to 10 recent inbox messages…";
    case "ready": {
      const time = clockTime(lastCheckedAt);
      const coverage = `${reviewedCount ?? 0} recent message${reviewedCount === 1 ? "" : "s"} checked${time ? ` at ${time}` : ""}.`;
      return truncatedCount ? `${coverage} ${truncatedCount} message${truncatedCount === 1 ? " was" : "s were"} incomplete.` : coverage;
    }
    case "disconnected": return error ?? "Gmail is disconnected. Automatic inbox review is paused.";
    case "error": return `${error ?? "Talos could not check recent inbox messages."}${lastCheckedAt ? ` The last successful check at ${clockTime(lastCheckedAt) ?? "an earlier time"} is shown below.` : ""}`;
  }
}

export function GmailBackgroundReviewControl({ onReviewMessage, busy = false }: { onReviewMessage?: (messageId: string) => void; busy?: boolean }) {
  const { snapshot, setEnabled, refreshNow } = useGmailAssistant();
  const statusId = "gmail-automatic-review-status";
  const descriptionId = "gmail-automatic-review-description";

  return (
    <section className="gmail-background-review" aria-labelledby="gmail-automatic-review-heading">
      <h3 id="gmail-automatic-review-heading">Automatic inbox review</h3>
      <label className="gmail-background-review__toggle">
        <input
          type="checkbox"
          checked={snapshot.enabled}
          onChange={event => setEnabled(event.currentTarget.checked)}
          aria-describedby={descriptionId}
        />
        <span>Review recent inbox messages automatically</span>
      </label>
      <p id={descriptionId} className="gmail-background-review__description">
        Checks up to 10 recent messages locally when Talos opens, then every 15 minutes while it runs. AI review runs only when you ask.
      </p>
      <details className="gmail-background-review__privacy">
        <summary>Privacy and coverage</summary>
        <p>Scheduled checks run every 15 minutes. Enabling review, connecting or changing accounts, and Check now can also start a check immediately.</p>
        <p>Message bodies are processed locally and discarded. Only bounded message headers and warning labels remain in memory. Turning this off or disconnecting Gmail clears them. This check does not inspect older messages, spam, trash, or attachments.</p>
      </details>
      <p className="gmail-background-review__status" id={statusId} role={snapshot.phase === "error" ? "alert" : "status"} aria-live="polite">
        {phaseCopy(snapshot.phase, snapshot.lastCheckedAt, snapshot.reviewedCount, snapshot.truncatedCount, snapshot.error)}
      </p>
      {snapshot.enabled && (
        <div className="gmail-background-review__results">
          <p className="gmail-background-review__coverage">
            {snapshot.phase === "ready" && snapshot.totalInboxMessages !== null
              ? `Gmail reports about ${snapshot.totalInboxMessages} inbox messages. Older messages, spam, trash, and attachments are not checked.`
              : "This check covers recent inbox messages only. It does not inspect older mail, spam, trash, or attachments."}
          </p>
          <button type="button" className="gmail-background-review__refresh" onClick={() => { void refreshNow(); }} disabled={busy || snapshot.phase === "checking"}>
            {snapshot.phase === "checking" ? "Checking…" : "Check now"}
          </button>
          {snapshot.notices.length > 0 && (
            <ul className="gmail-background-review__notices" aria-label="Recent messages with local warning signs">
              {snapshot.notices.map(notice => (
                <li key={notice.id}>
                  <strong>{notice.subject}</strong>
                  <span>{notice.sender}</span>
                  {onReviewMessage && <button type="button" className="guided-link gmail-background-review__open" aria-label={`Review message: ${notice.subject}`} disabled={busy} onClick={() => onReviewMessage(notice.id)}>Review message</button>}
                  <ul>
                    {notice.indicators.map(indicator => <li key={indicator.code}>{indicator.title}</li>)}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
