import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { assessEmail, measureEmailInput, type EmailAssessment } from "@talos/core";
import { DEFAULT_GMAIL_COORDINATOR, GmailMailboxCoordinator, type GmailConnectionStatus, type GmailMailboxPort, type MailMessageBody, type MailMessageSummary } from "../adapters/email-mailbox";
import { prepareMessageForLocalReview } from "../adapters/email-review-text";
import "../styles/email-review.css";

export { prepareMessageForLocalReview as prepareMessageForAi } from "../adapters/email-review-text";

interface GmailReviewProps {
  mailbox?: GmailMailboxPort;
  coordinator?: GmailMailboxCoordinator;
  onDisconnected?: () => void;
  onConnectionStatus?: (status: GmailConnectionStatus) => void;
  onOpenGuidance?: (source: "apple" | "ftc") => void | Promise<void>;
  renderAiReview?: (messages: readonly MailMessageBody[]) => ReactNode;
  backgroundControl?: ReactNode | ((actions: GmailReviewBackgroundActions) => ReactNode);
}

export interface GmailReviewBackgroundActions {
  readonly onReviewMessage: (id: string) => void;
  readonly busy: boolean;
}

interface ReviewedMessage {
  message: MailMessageBody;
  assessment: EmailAssessment;
}

const MAX_MESSAGES = 10;
const HTML_LINK_LIMIT = 40;
const CONNECTION_STATUS_TIMEOUT_MS = 10_000;
function htmlLinkLimitReached(message: MailMessageBody): boolean {
  if (!message.bodyIsHtml || typeof document === "undefined" || measureEmailInput(message.body).exceeded) return false;
  const template = document.createElement("template");
  template.innerHTML = message.body;
  return template.content.querySelectorAll("a[href]").length > HTML_LINK_LIMIT;
}

function reviewFor(message: MailMessageBody): ReviewedMessage {
  const prepared = prepareMessageForLocalReview(message);
  return {
    message: { ...message, bodyTruncated: prepared.bodyTruncated },
    assessment: assessEmail(prepared.body, {
      source: "decoded_gmail",
      bodyEncodingIncomplete: message.bodyEncodingIncomplete,
    }),
  };
}

function statusText(status: EmailAssessment["status"]): string {
  switch (status) {
    case "indicators_found": return "Indicators to check";
    case "incomplete": return "Incomplete review";
    case "no_obvious_indicators": return "No obvious indicators in checked text";
  }
}

function errorText(error: unknown): string {
  const code = typeof error === "string" ? error : error instanceof Error ? error.message : "";
  if (code === "gmail_not_configured") return "Gmail connection is not available in this build. The app needs its Google OAuth client configuration.";
  if (code === "gmail_not_connected") return "Connect a Gmail account to continue.";
  if (code === "gmail_needs_sign_in") return "Gmail needs you to connect again. Your saved connection may have expired.";
  if (code === "gmail_connect_timeout") return "Gmail sign-in timed out. Try connecting again.";
  if (code === "gmail_connect_denied") return "Gmail sign-in was cancelled.";
  return "Talos could not read the Gmail inbox. Check the connection and try again.";
}

function errorCode(error: unknown): string {
  return typeof error === "string" ? error : error instanceof Error ? error.message : "";
}

export function GmailReview({ mailbox, coordinator, onDisconnected, onConnectionStatus, onOpenGuidance, renderAiReview, backgroundControl }: GmailReviewProps) {
  const activeCoordinator = useMemo(() => coordinator ?? (mailbox ? new GmailMailboxCoordinator(mailbox) : DEFAULT_GMAIL_COORDINATOR), [coordinator, mailbox]);
  const [connection, setConnection] = useState<GmailConnectionStatus | null>(null);
  const [connectionChecking, setConnectionChecking] = useState(true);
  const [connectionAttempt, setConnectionAttempt] = useState(0);
  const [messages, setMessages] = useState<readonly MailMessageSummary[]>([]);
  const [selected, setSelected] = useState<MailMessageBody | null>(null);
  const [selectedAssessment, setSelectedAssessment] = useState<EmailAssessment | null>(null);
  const [batch, setBatch] = useState<readonly ReviewedMessage[] | null>(null);
  const [busy, setBusy] = useState<"connect" | "list" | "read" | "scan" | "disconnect" | null>(null);
  const [cancellingConnect, setCancellingConnect] = useState(false);
  const [stoppingReview, setStoppingReview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [batchCoverage, setBatchCoverage] = useState<string | null>(null);
  const lifecycle = useRef(0);
  const pending = useRef(false);
  const stopRequested = useRef(false);
  const selectedHeading = useRef<HTMLHeadingElement | null>(null);
  const revealSelected = useRef<{ owner: number; from: Element | null } | null>(null);

  useLayoutEffect(() => {
    const reveal = revealSelected.current;
    if (selected === null || reveal === null || reveal.owner !== lifecycle.current) return;
    revealSelected.current = null;
    // Keep focus with someone who moved to another control while the message loaded.
    if (document.activeElement !== document.body && document.activeElement !== reveal.from) return;
    selectedHeading.current?.focus({ preventScroll: true });
    selectedHeading.current?.scrollIntoView?.({ block: "start", behavior: "auto" });
  }, [selected]);

  useEffect(() => {
    let active = true;
    setConnectionChecking(true);
    const timer = setTimeout(() => {
      if (!active) return;
      active = false;
      setConnectionChecking(false);
      setError("Talos could not check the Gmail connection yet. You can retry or keep using the app.");
    }, CONNECTION_STATUS_TIMEOUT_MS);
    void activeCoordinator.status().then((value) => {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      setConnection(value);
      setConnectionChecking(false);
      onConnectionStatus?.(value);
    }).catch((cause: unknown) => {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      setConnectionChecking(false);
      setError(errorText(cause));
    });
    return () => { active = false; clearTimeout(timer); lifecycle.current += 1; };
  }, [activeCoordinator, onConnectionStatus, connectionAttempt]);

  const listedCount = useMemo(() => messages.length, [messages]);

  function reportError(cause: unknown) {
    const code = errorCode(cause);
    if (code === "gmail_review_cancelled") { setError(null); return; }
    if (code === "gmail_needs_sign_in" || code === "gmail_not_connected") {
      const next = { configured: connection?.configured ?? true, connected: false, accountEmail: null, revision: connection?.revision ?? 0 };
      setConnection(next);
      onConnectionStatus?.(next);
    }
    if (code === "gmail_not_configured") {
      const next = { configured: false, connected: false, accountEmail: null, revision: connection?.revision ?? 0 };
      setConnection(next);
      onConnectionStatus?.(next);
    }
    setError(errorText(cause));
  }

  async function connect() {
    if (pending.current) return;
    pending.current = true;
    stopRequested.current = false;
    setStoppingReview(false);
    setCancellingConnect(false);
    const owner = lifecycle.current;
    setBusy("connect"); setError(null); setMessages([]); setBatch(null); setSelected(null); setSelectedAssessment(null);
    try { const result = await activeCoordinator.connect(); if (lifecycle.current === owner) { setConnection(result); onConnectionStatus?.(result); } }
    catch (cause) { if (lifecycle.current === owner) reportError(cause); }
    finally { if (lifecycle.current === owner) { pending.current = false; setCancellingConnect(false); setBusy(null); } }
  }

  async function cancelConnect() {
    if (!pending.current || busy !== "connect" || cancellingConnect) return;
    setCancellingConnect(true);
    try { await activeCoordinator.cancelConnect(); }
    catch (cause) { reportError(cause); setCancellingConnect(false); }
  }

  async function loadRecent() {
    if (pending.current) return;
    pending.current = true;
    stopRequested.current = false;
    setStoppingReview(false);
    const owner = lifecycle.current;
    setBusy("list"); setError(null); setBatch(null); setSelected(null); setSelectedAssessment(null);
    try {
      const result = await activeCoordinator.listRecent(MAX_MESSAGES);
      if (lifecycle.current !== owner || stopRequested.current) return;
      setMessages(result.messages);
      setBatchCoverage(`Listed ${result.messages.length} of an estimated ${result.totalInboxMessages} inbox messages. Only these recent messages are available to review here.`);
    } catch (cause) { if (lifecycle.current === owner && !stopRequested.current) reportError(cause); }
    finally { if (lifecycle.current === owner) { pending.current = false; setBusy(null); setStoppingReview(false); stopRequested.current = false; } }
  }

  async function openMessageById(messageId: string) {
    if (pending.current || !connection?.connected || messageId.length === 0 || messageId.length > 160) return;
    pending.current = true;
    stopRequested.current = false;
    setStoppingReview(false);
    const owner = lifecycle.current;
    revealSelected.current = { owner, from: document.activeElement };
    setBusy("read"); setError(null); setSelected(null); setSelectedAssessment(null); setBatch(null);
    try {
      const message = await activeCoordinator.readMessage(messageId);
      if (lifecycle.current !== owner || stopRequested.current) return;
      const reviewed = reviewFor(message);
      setSelected(reviewed.message);
      setSelectedAssessment(reviewed.assessment);
      setBatchCoverage(null);
    } catch (cause) { if (lifecycle.current === owner && !stopRequested.current) reportError(cause); }
    finally { if (lifecycle.current === owner) { pending.current = false; setBusy(null); setStoppingReview(false); stopRequested.current = false; } }
  }

  async function openMessage(summary: MailMessageSummary) {
    return openMessageById(summary.id);
  }

  async function scanRecent() {
    if (pending.current) return;
    pending.current = true;
    stopRequested.current = false;
    setStoppingReview(false);
    const owner = lifecycle.current;
    setBusy("scan"); setError(null); setSelected(null); setSelectedAssessment(null); setBatch(null);
    try {
      const result = await activeCoordinator.scanRecent(MAX_MESSAGES);
      if (lifecycle.current !== owner || stopRequested.current) return;
      const reviewed = result.messages.map(reviewFor);
      setBatch(reviewed);
      setBatchCoverage(`Reviewed ${reviewed.length} of up to ${MAX_MESSAGES} recent inbox messages. Gmail reports an estimated ${result.totalInboxMessages} inbox messages. This does not inspect older mail, spam, trash, attachments, or messages beyond the local text limit.`);
    } catch (cause) { if (lifecycle.current === owner && !stopRequested.current) reportError(cause); }
    finally { if (lifecycle.current === owner) { pending.current = false; setBusy(null); setStoppingReview(false); stopRequested.current = false; } }
  }

  function stopReview() {
    if (!pending.current || (busy !== "list" && busy !== "read" && busy !== "scan") || stoppingReview) return;
    const owner = lifecycle.current;
    stopRequested.current = true;
    setStoppingReview(true);
    setError(null);
    void activeCoordinator.cancelReview().catch(() => {
      if (lifecycle.current === owner && stopRequested.current) {
        setStoppingReview(false);
        setError("Talos could not stop the inbox review. The current request may still finish.");
      }
    });
  }

  async function disconnect() {
    if (busy === "connect" || busy === "disconnect") return;
    pending.current = true;
    stopRequested.current = true;
    const owner = ++lifecycle.current;
    setStoppingReview(false);
    setBusy("disconnect"); setError(null); clearResults();
    try { await activeCoordinator.disconnect(); if (lifecycle.current === owner) { onDisconnected?.(); const next = { configured: connection?.configured ?? false, connected: false, accountEmail: null, revision: (connection?.revision ?? 0) + 1 }; setConnection(next); onConnectionStatus?.(next); } }
    catch (cause) { if (lifecycle.current === owner) reportError(cause); }
    finally { if (lifecycle.current === owner) { pending.current = false; stopRequested.current = false; setBusy(null); } }
  }

  function clearResults() {
    setMessages([]); setSelected(null); setSelectedAssessment(null); setBatch(null); setBatchCoverage(null);
  }

  const renderedBackgroundControl = typeof backgroundControl === "function"
    ? backgroundControl({ onReviewMessage: id => { void openMessageById(id); }, busy: busy !== null })
    : backgroundControl;

  return <section className="email-review" aria-labelledby="gmail-review-title">
    <header className="email-review-heading">
      <p className="workspace-eyebrow">Gmail account review</p>
      <h2 id="gmail-review-title">Review recent inbox messages</h2>
      <p>Talos checks message text for a limited set of phishing clues. It does not confirm whether a message is genuine, spam, or safe.</p>
    </header>

    {renderedBackgroundControl}
    <section className="gmail-connection-card" aria-label="Gmail connection">
      {connection?.connected
        ? <><p>Gmail is connected for read-only inbox review.</p><button type="button" className="guided-link" disabled={busy === "connect" || busy === "disconnect"} onClick={() => void disconnect()}>Disconnect Gmail</button></>
        : <><p>{connection === null ? connectionChecking ? "Checking Gmail connection setup…" : "Gmail connection has not been checked." : connection.configured === false ? "Gmail is not configured in this build. A Google OAuth client ID is required before account connection is available." : "Connect Gmail to review recent inbox messages. Talos requests read-only access."}</p><button type="button" className="toolbar-button" disabled={busy !== null || connection === null || connection.configured === false} onClick={() => void connect()}>{busy === "connect" ? "Waiting for Gmail sign-in…" : "Connect Gmail"}</button>{connection === null && !connectionChecking && <button type="button" className="guided-link" disabled={busy !== null} onClick={() => { setError(null); setConnectionAttempt(value => value + 1); }}>Check Gmail connection again</button>}</>}
    </section>

    {connection?.connected && <div className="email-review-actions">
      <button type="button" className="toolbar-button" disabled={busy !== null} onClick={() => void loadRecent()}>{busy === "list" ? "Loading inbox…" : "Choose a recent message"}</button>
      <button type="button" className="toolbar-button" disabled={busy !== null} onClick={() => void scanRecent()}>{busy === "scan" ? "Reviewing recent messages…" : `Review up to ${MAX_MESSAGES} recent messages`}</button>
      <button type="button" className="guided-link" disabled={busy !== null || (messages.length === 0 && batch === null && selected === null)} onClick={clearResults}>Clear results</button>
    </div>}

    {busy === "connect" && <div className="gmail-connect-status"><p role="status">{cancellingConnect ? "Stopping Gmail sign-in…" : "Gmail opens in your browser. Return to Talos after approving or cancelling."}</p><button type="button" className="guided-link" disabled={cancellingConnect} onClick={() => void cancelConnect()}>{cancellingConnect ? "Stopping…" : "Cancel sign-in"}</button></div>}
    {busy === "disconnect" && <p className="gmail-connect-status" role="status">Disconnecting Gmail and stopping inbox review…</p>}
    {(busy === "list" || busy === "read" || busy === "scan") && <div className="gmail-connect-status"><p role="status">{stoppingReview ? "Stopping review after the current request returns…" : busy === "read" ? "Reading the selected message…" : busy === "scan" ? "Reviewing recent messages…" : "Loading recent inbox metadata…"}</p><button type="button" className="guided-link" disabled={stoppingReview} onClick={stopReview}>{stoppingReview ? "Stopping…" : "Stop review"}</button></div>}
    {error && <p className="email-review-error" role="alert">{error}</p>}
    {batchCoverage && <p className="email-review-coverage" aria-live="polite">{batchCoverage}</p>}
    {connection?.connected && <p className="email-review-coverage">Review covers available message text and up to 40 links. Images and attachments are not checked. Talos does not verify sender authentication or confirm that a message is safe.</p>}

    {messages.length > 0 && <section className="gmail-message-list" aria-label="Recent inbox messages">
      <h3>Recent inbox messages</h3>
      <p className="email-review-coverage">Choose one message to inspect its text. Message content stays in memory while this view is open.</p>
      <ul>{messages.map((message) => <li key={message.id}>
        <button type="button" className="gmail-message-choice" disabled={busy !== null} onClick={() => void openMessage(message)}>
          <strong>{message.subject || "(No subject)"}</strong><span>{message.sender}</span>{message.dateReceived && <span>{message.dateReceived}</span>}
        </button>
      </li>)}</ul>
      <p className="email-review-coverage">Showing {listedCount} recent messages. Talos does not fetch spam or trash.</p>
    </section>}

    {selected && selectedAssessment && <><AssessmentCard message={selected} assessment={selectedAssessment} title="Selected message review" headingRef={selectedHeading} />{renderAiReview?.([prepareMessageForLocalReview(selected)])}</>}

    {batch && <section className="gmail-batch-results" aria-labelledby="gmail-batch-title">
      <h3 id="gmail-batch-title">Recent inbox review</h3>
      <ul>{batch.map(({ message, assessment }) => <li key={message.id}>
        <article className="gmail-result-card">
          <h4>{message.subject || "(No subject)"}</h4>
          <p>{message.sender} · {message.dateReceived}</p>
          <p><strong>{statusText(assessment.status)}</strong>. {assessment.indicators.length} {assessment.indicators.length === 1 ? "indicator" : "indicators"} found.</p>
          {message.bodyTruncated && <p className="email-review-coverage">Message text was truncated at the local review limit.</p>}
          {!message.bodyAvailable && <p className="email-review-coverage">No body text was available for review.</p>}
          {message.bodyEncodingIncomplete && <p className="email-review-coverage">Some message content could not be decoded or may be incomplete. This result covers only the available text.</p>}
          {message.bodyIsHtml && <p className="email-review-coverage">The HTML version was reviewed. Its plain-text alternative was not compared.</p>}
          {htmlLinkLimitReached(message) && <p className="email-review-coverage">HTML link extraction reached its 40-link limit. Some HTML link targets were not included in the review.</p>}
          {assessment.indicators.length > 0 && <ul>{assessment.indicators.map((indicator, index) => <li key={`${indicator.code}-${index}`}><strong>{indicator.title}</strong>: {indicator.explanation}</li>)}</ul>}
        </article>
      </li>)}</ul>
      <p className="email-review-coverage">A result with no obvious indicators does not mean a message is safe. Talos did not validate the sender or open any link.</p>
      {renderAiReview?.(batch.slice(0, 5).map(({ message }) => prepareMessageForLocalReview(message)))}
    </section>}

    <footer className="email-review-guidance">
      <p>{backgroundControl ? "Automatic review reads up to 10 recent messages while enabled. Manual review reads messages after you choose an inbox action." : "Mail content is read after you choose an inbox action."} Talos does not save reviewed message text. {renderAiReview ? "Local review does not send message content to AI. Optional AI review asks before sharing excerpts with a connected provider." : "Talos does not send it to an AI model from this view."}</p>
      <p>For a suspicious request, contact the organization through a number or website you already trust.</p>
      {onOpenGuidance && <p>More guidance: <button type="button" className="email-review-source" onClick={() => void onOpenGuidance("ftc")}>FTC phishing guidance</button></p>}
    </footer>
  </section>;
}

function AssessmentCard({ message, assessment, title, headingRef }: { message: MailMessageBody; assessment: EmailAssessment; title: string; headingRef?: RefObject<HTMLHeadingElement | null> }) {
  return <section className="email-review-result" aria-label={title}>
    <h3 ref={headingRef} tabIndex={-1}>{title}</h3>
    <h4>{message.subject || "(No subject)"}</h4>
    <p>{message.sender} · {message.dateReceived}</p>
    <p><strong>{statusText(assessment.status)}</strong>. Talos did not confirm whether this message is genuine or safe.</p>
    {message.bodyTruncated && <p className="email-review-coverage">The body was truncated at the review limit. This result covers only the text available to Talos.</p>}
    {!message.bodyAvailable && <p className="email-review-coverage">No body text was available for review.</p>}
    {message.bodyEncodingIncomplete && <p className="email-review-coverage">Some message content could not be decoded or may be incomplete. This result covers only the available text.</p>}
    {message.bodyIsHtml && <p className="email-review-coverage">The HTML version was reviewed. Its plain-text alternative was not compared.</p>}
    {htmlLinkLimitReached(message) && <p className="email-review-coverage">HTML link extraction reached its 40-link limit. Some HTML link targets were not included in the review.</p>}
    {assessment.indicators.length > 0 && <ul className="email-review-indicators">{assessment.indicators.map((indicator, index) => <li key={`${indicator.code}-${index}`}><h4>{indicator.title}</h4><p>{indicator.explanation}</p><p className="email-review-evidence"><span>Observed text: </span><bdi dir="auto">{indicator.evidence}</bdi></p></li>)}</ul>}
    {assessment.gaps.length > 0 && <p className="email-review-coverage">Coverage notes: {assessment.gaps.join(", ").replace(/_/g, " ")}.</p>}
    {assessment.nextSteps.length > 0 && <ul>{assessment.nextSteps.map((step) => <li key={step}>{step}</li>)}</ul>}
  </section>;
}
