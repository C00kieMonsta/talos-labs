import { useEffect, useMemo, useRef, useState } from "react";
import { CircleHelp, Sparkles } from "lucide-react";
import type { EmailAiReview as EmailAiReviewValue, ExplainerFailure } from "@talos/core";
import type { MailMessageBody } from "../adapters/email-mailbox";
import { useApp } from "../app/context";
import { PROVIDER_NAMES } from "../app/labels";
import { openWorkspace } from "../app/router";
import { BackgroundStoppingError, BACKGROUND_STOPPING_NOTICE } from "../scan/useScan";
import { EMAIL_AI_BATCH_LIMIT, prepareEmailAiExcerpt } from "./email-ai-excerpt";
import type { EmailAiExcerpt } from "./email-ai-excerpt";
import "../styles/email-ai-review.css";

interface ReviewedExcerpt { readonly excerpt: EmailAiExcerpt; readonly value: EmailAiReviewValue | null; readonly failure: string | null }
interface ReviewState { readonly owner: object; readonly phase: "reviewing" | "ready"; readonly rows: readonly ReviewedExcerpt[]; readonly stopped: boolean }
const STATUS_LABELS = { needs_review: "Needs a closer look", no_specific_concern: "No specific concern in this excerpt", insufficient_evidence: "More evidence is needed" } as const;

function failureText(reason: ExplainerFailure | "not_supported"): string {
  if (reason === "cancelled") return "This message review was stopped.";
  if (reason === "timeout") return "The AI did not finish this message in time.";
  if (reason === "too_long") return "This excerpt did not fit the selected model.";
  if (reason === "rejected_output") return "The AI response could not be grounded in this excerpt.";
  if (reason === "not_supported") return "This provider does not support email review in this build.";
  if (reason === "needs_sign_in" || reason === "auth") return "Your AI needs you to connect again.";
  return "The AI could not finish this message review.";
}

/** Explicit email-only task. Its input never joins the settings chat or automatic briefing. */
export function EmailAiReview({ messages }: { messages: readonly MailMessageBody[] }) {
  const { adapters, settings, ai, scan, router } = useApp();
  const { provider, aiEnabled } = settings.explainer;
  const providerName = PROVIDER_NAMES[provider];
  const onDevice = provider === "apple" || provider === "local";
  const serialized = JSON.stringify(messages.slice(0, EMAIL_AI_BATCH_LIMIT).map(prepareEmailAiExcerpt));
  const excerpts = useMemo(() => JSON.parse(serialized) as EmailAiExcerpt[], [serialized]);
  const owner = useMemo(() => ({}), [adapters, serialized, provider, settings.explainer.claudeModel, settings.explainer.chatgptModel, settings.explainer.ollamaModel, aiEnabled]);
  const currentOwner = useRef(owner); currentOwner.current = owner;
  const [consent, setConsent] = useState<{ owner: object; granted: boolean } | null>(null);
  const [review, setReview] = useState<ReviewState | null>(null);
  const [error, setError] = useState<{ owner: object; text: string } | null>(null);
  const [activeOwner, setActiveOwner] = useState<object | null>(null);
  const operation = useRef<{ owner: object; controller: AbortController } | null>(null);
  const current = review?.owner === owner ? review : null;
  const busy = current?.phase === "reviewing";
  const shared = onDevice || consent?.owner === owner && consent.granted;
  const available = aiEnabled && ai.availability === "available";
  const incomplete = excerpts.some(item => item.incomplete || item.truncated);

  useEffect(() => {
    if (aiEnabled && ai.availability === null) void ai.probe().catch(() => undefined);
  }, [aiEnabled, ai.availability, ai.probe]);
  useEffect(() => () => { if (operation.current?.owner === owner) operation.current.controller.abort(); }, [owner]);

  async function run() {
    if (!available || !shared || excerpts.length === 0 || operation.current !== null) return;
    const controller = new AbortController();
    const request = { owner, controller };
    operation.current = request;
    setActiveOwner(owner);
    const isCurrent = () => currentOwner.current === owner && !controller.signal.aborted;
    setError(null);
    setReview({ owner, phase: "reviewing", rows: [], stopped: false });
    const rows: ReviewedExcerpt[] = [];
    try {
      await scan.withPersonRequest(async () => {
        if (!isCurrent()) return;
        const port = await adapters.createExplainer(settings.explainer);
        if (!isCurrent()) return;
        if (typeof port.reviewEmail !== "function") throw new Error("not_supported");
        for (const excerpt of excerpts) {
          if (!isCurrent()) break;
          // One provider call at a time. Every adapter also has a transport deadline.
          const result = await port.reviewEmail(excerpt.input, { signal: controller.signal, startedBy: "person" });
          if (!isCurrent()) break;
          rows.push({ excerpt, value: result.ok ? result.value : null, failure: result.ok ? null : failureText(result.reason) });
          setReview({ owner, phase: "reviewing", rows: [...rows], stopped: false });
          if (!result.ok && ["needs_sign_in", "auth", "limit_reached", "provider_unavailable", "unavailable"].includes(result.reason)) break;
        }
      });
      if (currentOwner.current === owner) setReview({ owner, phase: "ready", rows: [...rows], stopped: controller.signal.aborted || rows.length < excerpts.length });
    } catch (cause) {
      if (currentOwner.current === owner && !controller.signal.aborted) {
        setReview({ owner, phase: "ready", rows: [...rows], stopped: true });
        setError({ owner, text: cause instanceof BackgroundStoppingError ? BACKGROUND_STOPPING_NOTICE : failureText(cause instanceof Error && cause.message === "not_supported" ? "not_supported" : "unknown") });
      }
    } finally {
      if (operation.current === request) { operation.current = null; setActiveOwner(null); }
    }
  }

  function stop() {
    const pending = operation.current;
    if (pending?.owner !== owner) return;
    pending.controller.abort();
    setReview(previous => previous?.owner === owner ? { ...previous, phase: "ready", stopped: true } : previous);
  }

  return <section className="email-ai-review" aria-labelledby="email-ai-review-heading">
    <div className="email-ai-review-heading"><Sparkles size={17} aria-hidden="true" /><h3 id="email-ai-review-heading">Read between the lines</h3><span>{providerName}</span></div>
    <p>Ask your AI to assess the context and possible social engineering in {excerpts.length === 1 ? "this message" : `these ${excerpts.length} messages`}. It must support concerns with exact excerpts.</p>
    <p className="email-ai-scope">{onDevice ? "The AI review runs on this Mac." : `The excerpts below will be shared with ${providerName} for this review.`} This review cannot authenticate senders, inspect attachments, or prove a message is safe.</p>
    {incomplete && <p className="email-ai-scope"><CircleHelp size={13} aria-hidden="true" /> Some message content is missing or shortened. The AI receives only the excerpts shown below.</p>}
    <details className="email-ai-excerpts"><summary>{onDevice ? "Preview the text your AI will read" : "Preview the text that will be shared"}</summary>
      {excerpts.map((excerpt, index) => <article key={`${excerpt.id}-${index}`}><h4>Message {index + 1} · {excerpt.bytes.toLocaleString()} bytes</h4>
        <dl><dt>Subject</dt><dd><bdi>{excerpt.input.subject}</bdi></dd><dt>From</dt><dd><bdi>{excerpt.input.sender}</bdi></dd><dt>Date</dt><dd><bdi>{excerpt.input.dateReceived}</bdi></dd></dl>
        <pre tabIndex={0} aria-label={`Message ${index + 1} excerpt`}>{excerpt.input.body}</pre>{excerpt.truncated && <p className="email-ai-scope">This excerpt is shorter than the available message text.</p>}
      </article>)}
    </details>
    {!onDevice && <label className="email-ai-consent"><input type="checkbox" checked={consent?.owner === owner && consent.granted} disabled={busy} onChange={event => setConsent({ owner, granted: event.target.checked })} /><span>I agree to share these excerpts with {providerName} for this review.</span></label>}
    {!available && <p className="email-ai-scope">Connect and enable your AI to use semantic review. <button type="button" className="guided-link" onClick={() => openWorkspace(router, "ai")}>Open AI controls</button></p>}
    <div className="email-ai-actions">
      <button type="button" className="toolbar-button" disabled={!available || !shared || activeOwner !== null || excerpts.length === 0} onClick={() => void run()}>{busy ? `Reviewing ${Math.min((current?.rows.length ?? 0) + 1, excerpts.length)} of ${excerpts.length}…` : activeOwner !== null ? "Stopping the earlier review…" : `Review ${excerpts.length === 1 ? "message" : `${excerpts.length} messages`} with AI`}</button>
      {busy && <button type="button" className="guided-link" onClick={stop}>Stop AI review</button>}
    </div>
    {busy && <p role="status" className="email-ai-scope">Your AI is reviewing the excerpts one at a time. You can keep using Talos.</p>}
    {!busy && activeOwner !== null && <p role="status" className="email-ai-scope">The earlier AI request is stopping before another review can start.</p>}
    {error?.owner === owner && <p role="alert" className="email-review-error">{error.text}</p>}
    {current?.stopped && <p role="status" className="email-ai-scope">Reviewed {current.rows.length} of {excerpts.length} excerpts. The remaining messages have no AI result.</p>}
    {current && current.rows.length > 0 && <ul className="email-ai-results">{current.rows.map((row, index) => <li key={`${row.excerpt.id}-${index}`}>
      <h4><bdi>{row.excerpt.input.subject || "Message without a subject"}</bdi></h4>
      {row.value ? <><strong className="email-ai-result-status" data-status={row.value.status}>{STATUS_LABELS[row.value.status]}</strong><p>{row.value.summary}</p>
        {row.value.evidence.length > 0 && <ul className="email-ai-evidence">{row.value.evidence.map(item => <li key={item.id}><span>{item.field === "dateReceived" ? "Date" : item.field}</span><blockquote><bdi>{item.excerpt}</bdi></blockquote></li>)}</ul>}
      </> : <p className="email-ai-scope">{row.failure}</p>}
    </li>)}</ul>}
  </section>;
}
