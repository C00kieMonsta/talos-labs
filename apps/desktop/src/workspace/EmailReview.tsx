import { useEffect, useRef, useState, type FormEvent } from "react";
import { assessEmail, EMAIL_REVIEW_MAX_BYTES, EmailReviewInputTooLargeError, measureEmailInput, type EmailAssessment } from "@talos/core";
import "../styles/email-review.css";

interface EmailReviewProps {
  onOpenFiles?: () => void;
  onOpenGuidance?: (source: "apple" | "ftc") => void | Promise<void>;
}

const gapCopy = {
  empty_input: "No message text was provided.",
  url_limit_reached: "The review reached its link limit. Some links were not inspected.",
  encoded_body_not_decoded: "A Content-Transfer-Encoding header says base64 or quoted-printable. Talos does not parse MIME parts, so it skipped URL and phrase checks for the whole message without decoding that content.",
  authentication_headers_not_verified: "Pasted authentication headers are unverified. Talos did not validate them.",
  html_link_targets_not_compared: "HTML link labels and targets were not compared. Check the destination in your mail app.",
} as const;

const codeLabels = {
  insecure_http: "Link uses HTTP",
  literal_ip_host: "Link uses a numeric host",
  url_userinfo: "Link includes user information before its host",
  encoded_or_idn_host: "Link host uses encoded or international characters",
  invalid_url: "Link could not be parsed",
  unsupported_link_protocol: "Link uses a non-web protocol",
  visible_target_mismatch: "Displayed URL and Markdown link target differ",
  credential_request: "Message asks for account or security information",
  urgent_language: "Message uses urgency or threatens account loss",
  payment_request: "Message mentions payment or financial details",
  command_execution_request: "Message includes instructions to run a command",
  security_feature_disable_request: "Message asks to disable a security feature",
} as const;

function statusCopy(assessment: EmailAssessment): string {
  if (assessment.status === "indicators_found") return "This message has indicators worth checking.";
  if (assessment.status === "incomplete") return "The review is incomplete. Check the coverage notes below.";
  return "No obvious indicators were found in the parts checked.";
}

export function EmailReview({ onOpenFiles, onOpenGuidance }: EmailReviewProps) {
  const [text, setText] = useState("");
  const [assessment, setAssessment] = useState<EmailAssessment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guidanceError, setGuidanceError] = useState<string | null>(null);
  const [openingGuidance, setOpeningGuidance] = useState(false);
  const guidancePending = useRef(false);
  const lifetime = useRef<object | null>(null);
  useEffect(() => {
    const owner = {};
    lifetime.current = owner;
    return () => { if (lifetime.current === owner) lifetime.current = null; };
  }, []);
  const measurement = measureEmailInput(text);
  const oversized = measurement.exceeded;

  function updateText(value: string) {
    setText(value);
    setAssessment(null);
    setError(measureEmailInput(value).exceeded
      ? `This message is over the ${EMAIL_REVIEW_MAX_BYTES.toLocaleString()} byte limit. Shorten it before reviewing.`
      : null);
  }

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAssessment(null);
    if (oversized) {
      setError(`This message is over the ${EMAIL_REVIEW_MAX_BYTES.toLocaleString()} byte limit. Shorten it before reviewing.`);
      return;
    }
    try {
      setAssessment(assessEmail(text));
      setError(null);
    } catch (cause) {
      setError(cause instanceof EmailReviewInputTooLargeError
        ? `This message is over the ${cause.maxBytes.toLocaleString()} byte limit. Shorten it before reviewing.`
        : "Talos could not review this text. Clear it and try again.");
    }
  }

  function clear() {
    setText("");
    setAssessment(null);
    setError(null);
    setGuidanceError(null);
  }

  async function openGuidance(source: "apple" | "ftc") {
    if (guidancePending.current || onOpenGuidance === undefined) return;
    const owner = lifetime.current;
    guidancePending.current = true;
    setOpeningGuidance(true);
    setGuidanceError(null);
    try { await onOpenGuidance(source); }
    catch { if (owner !== null && lifetime.current === owner) setGuidanceError("The guidance page could not be opened. Try again or use your browser to visit Apple Support or the FTC."); }
    finally {
      guidancePending.current = false;
      if (owner !== null && lifetime.current === owner) setOpeningGuidance(false);
    }
  }

  return <section className="email-review" aria-labelledby="email-review-title">
    <header className="email-review-heading">
      <p className="workspace-eyebrow">Local review</p>
      <h2 id="email-review-title">Check a message for phishing clues</h2>
      <p>Paste message text to look for a few common warning signs. Talos does not confirm that a message or link is genuine or safe.</p>
    </header>

    <form className="email-review-form" onSubmit={review}>
      <label htmlFor="email-review-text">Message text</label>
      <textarea
        id="email-review-text"
        name="message"
        value={text}
        onChange={(event) => updateText(event.currentTarget.value)}
        aria-describedby="email-review-privacy email-review-count"
        autoComplete="off"
        autoCorrect="off"
        placeholder="Paste the message here. You can remove personal details first."
        spellCheck={false}
      />
      <div className="email-review-input-meta">
        <p id="email-review-privacy">Text stays in this review while it is open. Talos will not save it or send it to an AI model.</p>
        <p id="email-review-count" aria-live="polite">{measurement.exceeded ? `More than ${EMAIL_REVIEW_MAX_BYTES.toLocaleString()}` : measurement.bytes.toLocaleString()} / {EMAIL_REVIEW_MAX_BYTES.toLocaleString()} bytes</p>
      </div>
      {error && <p className="email-review-error" role="alert">{error}</p>}
      <div className="email-review-actions">
        <button type="submit" className="toolbar-button" disabled={oversized}>Review message</button>
        <button type="button" className="guided-link" onClick={clear} disabled={text.length === 0 && assessment === null && error === null}>Clear message</button>
      </div>
    </form>

    {assessment && <section className="email-review-result" aria-labelledby="email-review-result-title" aria-live="polite">
      <div className="email-review-result-heading">
        <h3 id="email-review-result-title">Review result</h3>
        <p>{statusCopy(assessment)}</p>
      </div>
      <p className="email-review-coverage">{assessment.indicators.length} {assessment.indicators.length === 1 ? "indicator" : "indicators"} found. {assessment.coverage.urlChecks === "skipped_encoded_mime" ? "URL and phrase checks were skipped because encoded MIME content is present." : `Checked ${assessment.coverage.urlsInspected} of ${assessment.coverage.urlsFound} detected web links. Talos did not open or verify these destinations.`}</p>
      <p className="email-review-coverage">Phrase checks use a limited set of English wording and do not cover every language or phrasing.</p>
      {assessment.coverage.authenticationHeadersPresent && <p className="email-review-coverage">Pasted authentication headers are unverified. A pasted “pass” does not prove who sent this message.</p>}
      {assessment.indicators.length > 0 && <ul className="email-review-indicators">
        {assessment.indicators.map((indicator, index) => <li key={`${indicator.code}-${index}`}>
          <h4>{codeLabels[indicator.code]}</h4>
          <p>{indicator.explanation}</p>
          <p className="email-review-evidence"><span>Observed text: </span><bdi dir="auto">{indicator.evidence}</bdi></p>
        </li>)}
      </ul>}
      {assessment.gaps.length > 0 && <div className="email-review-gaps">
        <h4>Coverage notes</h4>
        <ul>{assessment.gaps.map((gap) => <li key={gap}>{gapCopy[gap]}</li>)}</ul>
      </div>}
      <div className="email-review-next-steps">
        <h4>What you can do</h4>
        <ul>{assessment.nextSteps.map((step) => <li key={step}>{step}</li>)}</ul>
        {onOpenFiles && <><p className="email-review-coverage">Save the attachment first, then choose a supported folder in File checks. Existing scan limits apply.</p><button type="button" className="guided-link" onClick={onOpenFiles}>Open file checks</button></>}
      </div>
    </section>}

    <footer className="email-review-guidance">
      <p>For a suspicious request, contact the organization through a number or website you already trust.</p>
      <p>More guidance: {onOpenGuidance
        ? <><button type="button" className="email-review-source" disabled={openingGuidance} onClick={() => void openGuidance("apple")}>Apple phishing guidance</button> · <button type="button" className="email-review-source" disabled={openingGuidance} onClick={() => void openGuidance("ftc")}>FTC phishing guidance</button></>
        : <><a href="https://support.apple.com/en-us/102568" target="_blank" rel="noreferrer">Apple phishing guidance</a> · <a href="https://consumer.ftc.gov/consumer-alerts/2025/04/protect-yourself-phishing-scams" target="_blank" rel="noreferrer">FTC phishing guidance</a></>}</p>
      {openingGuidance && <p role="status">Opening guidance…</p>}
      {guidanceError && <p role="alert">{guidanceError}</p>}
    </footer>
  </section>;
}
