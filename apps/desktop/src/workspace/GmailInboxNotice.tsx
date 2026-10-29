import { ArrowUpRight, MailCheck, MailWarning, RefreshCw } from "lucide-react";
import { useApp } from "../app/context";
import { formatDateTime } from "../app/labels";
import { openWorkspace } from "../app/router";
import { useGmailAssistant } from "../email/GmailAssistantProvider";

/** Guide gets counts and review status. Email subjects, senders and bodies stay out of its briefing. */
export function GmailInboxNotice() {
  const { router } = useApp();
  const { snapshot } = useGmailAssistant();
  if (!snapshot.enabled) return null;
  const needsReview = snapshot.notices.length;
  const failed = snapshot.phase === "error" || snapshot.phase === "disconnected";
  const checking = snapshot.phase === "checking" || snapshot.phase === "idle";
  const empty = snapshot.reviewedCount === 0;
  const TitleIcon = needsReview > 0 || failed ? MailWarning : checking ? RefreshCw : MailCheck;
  const title = snapshot.phase === "disconnected" ? "Gmail needs to reconnect" : failed ? "Inbox review needs attention"
    : checking ? "Looking over recent inbox mail" : needsReview > 0 ? `${needsReview} inbox ${needsReview === 1 ? "message needs" : "messages need"} a closer look` : "Recent inbox review is ready";
  return <section className="assistant-inbox-notice" aria-labelledby="assistant-inbox-heading" data-needs-review={needsReview > 0 || failed}>
    <div><TitleIcon size={17} aria-hidden="true" /><h3 id="assistant-inbox-heading">{title}</h3></div>
    <p>{failed ? snapshot.error ?? "Connect Gmail again to resume automatic review." : checking ? "Talos is checking recent message text locally. You can keep using the app."
      : needsReview > 0 ? "Local warning signs were found in recent inbox messages. Review their evidence and ask your AI for context."
        : empty ? "No inbox messages were available in this check."
          : "No local warning signs were found in the recent text checked. This does not establish that the messages are safe."}</p>
    {!checking && !failed && snapshot.truncatedCount !== null && snapshot.truncatedCount > 0 && <p>{snapshot.truncatedCount} {snapshot.truncatedCount === 1 ? "message had" : "messages had"} missing or shortened text.</p>}
    {snapshot.lastCheckedAt !== null && <time dateTime={snapshot.lastCheckedAt}>{failed ? "Earlier check" : "Last checked"}: {formatDateTime(snapshot.lastCheckedAt)}</time>}
    <button type="button" className="toolbar-button" onClick={() => openWorkspace(router, "email")}>Review Gmail<ArrowUpRight size={14} aria-hidden="true" /></button>
    <small>Up to 10 recent inbox messages. Older mail, spam, trash, and attachments are outside this check.</small>
  </section>;
}
