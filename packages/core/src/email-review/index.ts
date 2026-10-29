/** Maximum UTF-8 size accepted by the local pasted-message review. */
export const EMAIL_REVIEW_MAX_BYTES = 32 * 1024;
/** Maximum distinct link destinations inspected in one message. */
export const EMAIL_REVIEW_MAX_URLS = 40;

export type EmailIndicatorCode =
  | "insecure_http"
  | "literal_ip_host"
  | "url_userinfo"
  | "encoded_or_idn_host"
  | "invalid_url"
  | "unsupported_link_protocol"
  | "visible_target_mismatch"
  | "credential_request"
  | "urgent_language"
  | "payment_request"
  | "command_execution_request"
  | "security_feature_disable_request";

export interface EmailIndicator {
  code: EmailIndicatorCode;
  title: string;
  /** Short text copied from the user's input. It is never persisted by this module. */
  evidence: string;
  explanation: string;
}

export type EmailAssessmentStatus =
  | "indicators_found"
  | "no_obvious_indicators"
  | "incomplete";

export type EmailReviewGap =
  | "empty_input"
  | "url_limit_reached"
  | "encoded_body_not_decoded"
  | "authentication_headers_not_verified"
  | "html_link_targets_not_compared";

export interface EmailAssessment {
  status: EmailAssessmentStatus;
  indicators: EmailIndicator[];
  coverage: {
    inputBytes: number;
    urlsFound: number;
    urlsInspected: number;
    urlLimitReached: boolean;
    urlChecks: "checked" | "skipped_encoded_mime";
    encodedBodyPresent: boolean;
    /** Trusted mailbox adapters may report that only part of the decoded body was available. */
    bodyEncodingIncomplete: boolean;
    authenticationHeadersPresent: boolean;
    authenticationHeaders: "unverified_if_present";
    visibleTargetComparison: "markdown_url_labels_only";
    /** Prose phrase checks use a limited set of English wording patterns. */
    languagePatterns: "english_phrases";
  };
  gaps: EmailReviewGap[];
  nextSteps: string[];
}

export type AssessEmailOptions =
  | { readonly source?: "pasted" }
  | { readonly source: "decoded_gmail"; readonly bodyEncodingIncomplete?: boolean };

export interface EmailInputMeasurement {
  /** Exact size within the limit. Otherwise the smallest known lower bound. */
  bytes: number;
  exceeded: boolean;
  exact: boolean;
}

export function measureEmailInput(value: string): EmailInputMeasurement {
  let bytes = 0;
  for (const character of value) {
    const point = character.codePointAt(0) ?? 0xfffd;
    if (point <= 0x7f) bytes += 1;
    else if (point <= 0x7ff) bytes += 2;
    else if (point <= 0xffff) bytes += 3;
    else bytes += 4;
    if (bytes > EMAIL_REVIEW_MAX_BYTES) {
      return { bytes: EMAIL_REVIEW_MAX_BYTES + 1, exceeded: true, exact: false };
    }
  }
  return { bytes, exceeded: false, exact: true };
}

export class EmailReviewInputTooLargeError extends Error {
  readonly code = "input_too_large";
  readonly inputBytes: number;
  readonly inputBytesExact: boolean;
  readonly maxBytes = EMAIL_REVIEW_MAX_BYTES;

  constructor(inputBytes: number, inputBytesExact = true) {
    super(inputBytesExact
      ? `Message is ${inputBytes} UTF-8 bytes; the limit is ${EMAIL_REVIEW_MAX_BYTES} bytes.`
      : `Message exceeds ${EMAIL_REVIEW_MAX_BYTES} UTF-8 bytes; at least ${EMAIL_REVIEW_MAX_BYTES + 1} bytes were measured.`);
    this.name = "EmailReviewInputTooLargeError";
    this.inputBytes = inputBytes;
    this.inputBytesExact = inputBytesExact;
  }
}

interface UrlCandidate {
  raw: string;
  source: string;
  visibleTexts?: string[];
}

const MARKDOWN_LINK_PATTERN = /\[([^\]\n]{1,300})\]\(\s*<?([^\s)>]{1,2048})>?\s*(?:"[^"]*")?\)/gu;
const NON_WEB_LINK_SCHEMES = new Set(["data", "file", "ftp", "javascript", "mailto", "smb", "ssh", "tel"]);
const AUTH_HEADER_PATTERN = /^\s*(?:authentication-results|received-spf|dkim-signature|arc-authentication-results)\s*:/imu;
// MIME headers can be folded, and raw mail can use either CRLF or LF.
const ENCODED_BODY_PATTERN = /(?:^|\r?\n)(?:[ \t]*content-transfer-encoding[ \t]*:[ \t]*(?:\r?\n[ \t]+)?(?:base64|quoted-printable)\b|[ \t]*talos-mail-body-not-decoded[ \t]*:[ \t]*true[ \t]*(?:\r?\n|$))/imu;

const CONTROL_OR_BIDI_PATTERN = /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

interface LinkToken {
  start: number;
  end: number;
  raw: string;
  scheme: string;
  authority: boolean;
  www: boolean;
}

function isAsciiLetter(value: string | undefined): boolean {
  return value !== undefined && ((value >= "a" && value <= "z") || (value >= "A" && value <= "Z"));
}

function isSchemeCharacter(value: string | undefined): boolean {
  return value !== undefined && (
    isAsciiLetter(value) || (value >= "0" && value <= "9") || value === "+" || value === "." || value === "-"
  );
}

function isWordCharacter(value: string | undefined): boolean {
  return value !== undefined && /[\p{L}\p{N}_]/u.test(value);
}

function isLinkDelimiter(value: string | undefined): boolean {
  return value === undefined || /[\s<>"'`]/u.test(value);
}

/** Scan scheme starts once. A failed prefix advances over its scheme run, avoiding regex restarts at every hyphen or dot. */
function findLinkTokens(text: string): LinkToken[] {
  const tokens: LinkToken[] = [];
  let bareProtocolCoveredUntil = 0;
  for (let start = 0; start < text.length; start += 1) {
    const first = text[start];
    if (!isAsciiLetter(first) || (start > 0 && isWordCharacter(text[start - 1]))) continue;

    if (text.slice(start, start + 4).toLowerCase() === "www.") {
      let end = start + 4;
      while (!isLinkDelimiter(text[end])) end += 1;
      if (end > start + 4) {
        tokens.push({ start, end, raw: text.slice(start, end), scheme: "https", authority: false, www: true });
        start = end - 1;
        continue;
      }
    }

    let colon = start + 1;
    while (isSchemeCharacter(text[colon])) colon += 1;
    if (text[colon] === ":" && !isLinkDelimiter(text[colon + 1])) {
      const scheme = text.slice(start, colon).toLowerCase();
      const authority = text.startsWith("://", colon);
      const knownBareProtocol = !authority && NON_WEB_LINK_SCHEMES.has(scheme);
      if (knownBareProtocol && start < bareProtocolCoveredUntil) {
        start = colon;
        continue;
      }
      if (!authority && !knownBareProtocol) {
        // An ordinary label (for example, `Subject:`) may be followed
        // immediately by a URL. Do not consume its suffix as a protocol token.
        start = colon;
        continue;
      }
      let end = colon + 1;
      while (!isLinkDelimiter(text[end])) end += 1;
      if (authority || knownBareProtocol) {
        tokens.push({ start, end, raw: text.slice(start, end), scheme, authority, www: false });
      }
      if (authority) {
        start = end - 1;
      } else {
        bareProtocolCoveredUntil = end;
        // Keep scanning after bare protocols so URLs nested in their text are
        // still found, without materializing repeated suffix tokens.
        start = colon;
      }
    } else {
      // No colon can occur inside the permitted scheme alphabet, so no later
      // start within this run can form a longer valid scheme either. `www.` is
      // the exception, since its dot can create a boundary inside the run.
      let wwwStart = -1;
      for (let index = start + 1; index + 4 <= colon; index += 1) {
        if (text.slice(index, index + 4).toLowerCase() === "www." && !isWordCharacter(text[index - 1])) {
          wwwStart = index;
          break;
        }
      }
      start = wwwStart >= 0 ? wwwStart - 1 : colon - 1;
    }
  }
  return tokens;
}

function redactUrl(value: string): string {
  const raw = trimUrlPunctuation(value);
  const parsed = parseWebUrl(raw);
  if (!parsed) return "[link omitted]";
  const prefix = raw.toLowerCase().startsWith("www.") ? "" : `${parsed.protocol}//`;
  const path = parsed.pathname === "/" ? "" : "/[path omitted]";
  return `${prefix}${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}${path}`;
}

function redactExcerptUrls(value: string): string {
  const tokens = findLinkTokens(value);
  if (tokens.length === 0) return value;
  let result = "";
  let cursor = 0;
  for (const token of tokens) {
    if (token.start < cursor) continue;
    result += value.slice(cursor, token.start);
    result += redactUrl(token.raw);
    cursor = token.end;
  }
  return result + value.slice(cursor);
}

function safeExcerpt(value: string, maxLength = 180): string {
  return redactExcerptUrls(value)
    .replace(CONTROL_OR_BIDI_PATTERN, "�")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, maxLength);
}

/** Keep any URL that crosses the excerpt boundary whole until redaction runs. */
function contextExcerpt(text: string, index: number, matchLength: number): string {
  const contextStart = Math.max(0, index - 45);
  const contextEnd = Math.min(text.length, index + matchLength + 45);
  let start = contextStart;
  let end = contextEnd;
  for (const token of findLinkTokens(text)) {
    if (token.start < contextEnd && token.end > contextStart) {
      start = Math.min(start, token.start);
      end = Math.max(end, token.end);
    }
  }
  return safeExcerpt(text.slice(start, end));
}

function trimUrlPunctuation(value: string): string {
  let result = value.replace(/[.,!?;:]+$/u, "");
  let open = 0;
  let close = 0;
  for (const character of result) {
    if (character === "(") open += 1;
    else if (character === ")") close += 1;
  }
  const extraClosers = Math.min(Math.max(0, close - open), result.match(/\)+$/u)?.[0].length ?? 0);
  return extraClosers === 0 ? result : result.slice(0, -extraClosers);
}

function extractCandidates(text: string): { candidates: UrlCandidate[]; unsupported: string[]; htmlLinksPresent: boolean } {
  const byRaw = new Map<string, UrlCandidate>();
  const markdownSpans: Array<{ start: number; end: number }> = [];
  for (const match of text.matchAll(MARKDOWN_LINK_PATTERN)) {
    const visibleText = match[1] ?? "";
    const raw = trimUrlPunctuation(match[2] ?? "");
    if (raw.length === 0) continue;
    const start = match.index ?? 0;
    markdownSpans.push({ start, end: start + match[0].length });
    const existing = byRaw.get(raw);
    if (existing) existing.visibleTexts = [...(existing.visibleTexts ?? []), visibleText];
    else byRaw.set(raw, { raw, source: raw, visibleTexts: [visibleText] });
  }
  const unsupported: string[] = [];
  let markdownIndex = 0;
  for (const token of findLinkTokens(text)) {
    while (markdownIndex < markdownSpans.length && (markdownSpans[markdownIndex]?.end ?? 0) <= token.start) markdownIndex += 1;
    const inMarkdown = token.start >= (markdownSpans[markdownIndex]?.start ?? Number.POSITIVE_INFINITY)
      && token.start < (markdownSpans[markdownIndex]?.end ?? Number.NEGATIVE_INFINITY);
    const trimmed = trimUrlPunctuation(token.raw);
    const hasWebTarget = token.www || (token.authority && token.raw.length > token.scheme.length + 3);
    if (hasWebTarget && !inMarkdown && trimmed.length > 0 && !byRaw.has(trimmed)) {
      byRaw.set(trimmed, { raw: trimmed, source: token.raw });
    }
    if (!token.www && token.scheme !== "http" && token.scheme !== "https" && (token.authority || NON_WEB_LINK_SCHEMES.has(token.scheme))) {
      unsupported.push(trimmed);
    }
  }

  return {
    candidates: [...byRaw.values()],
    unsupported: [...new Set(unsupported)],
    htmlLinksPresent: /<\s*a\b[^>]*\bhref\s*=/iu.test(text),
  };
}

export * from "./ai";

interface ParsedWebUrl {
  protocol: "http:" | "https:";
  hostname: string;
  username: string;
  password: string;
  port: string;
  pathname: string;
}

interface CanonicalUrl {
  protocol: string;
  hostname: string;
  username: string;
  password: string;
  port: string;
  pathname: string;
}

type CanonicalUrlConstructor = new (input: string) => CanonicalUrl;

function parseWebUrl(raw: string): ParsedWebUrl | undefined {
  const normalized = raw.toLowerCase().startsWith("www.") ? `https://${raw}` : raw;
  if (!/^https?:\/\//iu.test(normalized) || /[\s\u0000-\u0020]/u.test(normalized)) return undefined;
  const UrlConstructor = (globalThis as unknown as { URL?: CanonicalUrlConstructor }).URL;
  if (!UrlConstructor) return undefined;
  let canonical: CanonicalUrl;
  try {
    canonical = new UrlConstructor(normalized);
  } catch {
    return undefined;
  }
  if (canonical.protocol !== "http:" && canonical.protocol !== "https:") return undefined;
  return {
    protocol: canonical.protocol,
    hostname: canonical.hostname.toLowerCase(),
    username: canonical.username,
    password: canonical.password,
    port: canonical.port,
    pathname: canonical.pathname,
  };
}

function hostInRawUrl(raw: string): string | undefined {
  if (raw.toLowerCase().startsWith("www.")) return raw.slice(4).split(/[/?#]/u, 1)[0];
  const match = raw.match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/iu);
  if (!match) return undefined;
  const authority = match[1] ?? "";
  const withoutCredentials = authority.slice(authority.lastIndexOf("@") + 1);
  if (withoutCredentials.startsWith("[")) return withoutCredentials.slice(0, withoutCredentials.indexOf("]") + 1);
  return withoutCredentials.split(":")[0];
}

function isIpLiteral(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/gu, "");
  if (host.includes(":")) return /^[0-9a-f:.]+$/iu.test(host);
  return /^\d{1,3}(?:\.\d{1,3}){3}$/u.test(host);
}

function addIndicator(
  indicators: EmailIndicator[],
  seen: Set<EmailIndicatorCode>,
  indicator: EmailIndicator,
): void {
  if (seen.has(indicator.code)) return;
  seen.add(indicator.code);
  indicators.push(indicator);
}

function languageIndicator(text: string, pattern: RegExp, code: EmailIndicatorCode, title: string, explanation: string): EmailIndicator | undefined {
  const match = pattern.exec(text);
  if (!match) return undefined;
  return { code, title, evidence: contextExcerpt(text, match.index, match[0].length), explanation };
}

function hasNearbyNegation(text: string, index: number): boolean {
  const prefix = text.slice(Math.max(0, index - 42), index);
  return /(?:^|[.!?;:\n])[^.!?;:\n]{0,35}\b(?:do\s+not|don't|never|avoid|not\s+to)\s*$/iu.test(prefix);
}

function requestedActionIndicator(
  text: string,
  pattern: RegExp,
  code: EmailIndicatorCode,
  title: string,
  explanation: string,
): EmailIndicator | undefined {
  const match = pattern.exec(text);
  if (!match || hasNearbyNegation(text, match.index)) return undefined;
  return { code, title, evidence: contextExcerpt(text, match.index, match[0].length), explanation };
}

/**
 * Check user-pasted message text for a bounded set of local phishing indicators.
 * This does not verify sender identity, URLs, authentication, attachments, or safety.
 */
export function assessEmail(text: string, options: AssessEmailOptions = {}): EmailAssessment {
  const measurement = measureEmailInput(text);
  if (measurement.exceeded) throw new EmailReviewInputTooLargeError(measurement.bytes, measurement.exact);
  const inputBytes = measurement.bytes;

  const decodedGmail = options.source === "decoded_gmail";
  // Raw pasted mail has no trusted decoder boundary, so MIME declarations make
  // the whole input ambiguous. For Gmail, the native adapter already decoded
  // the body. MIME-looking lines are then untrusted message text, not metadata.
  const encodedBodyPresent = !decodedGmail && ENCODED_BODY_PATTERN.test(text);
  const bodyEncodingIncomplete = decodedGmail && options.bodyEncodingIncomplete === true;
  // Pasted input does not have a trusted decoder boundary. If it declares an
  // encoded body, skip URL and prose checks rather than guessing MIME parts.
  const { candidates, unsupported, htmlLinksPresent } = encodedBodyPresent
    ? { candidates: [], unsupported: [], htmlLinksPresent: false }
    : extractCandidates(text);
  const urlLimitReached = candidates.length > EMAIL_REVIEW_MAX_URLS;
  const inspected = candidates.slice(0, EMAIL_REVIEW_MAX_URLS);
  const indicators: EmailIndicator[] = [];
  const seen = new Set<EmailIndicatorCode>();

  for (const raw of unsupported) {
    addIndicator(indicators, seen, {
      code: "unsupported_link_protocol",
      title: "Non-web link protocol",
      evidence: safeExcerpt(raw),
      explanation: "This pasted link uses a protocol that this review does not inspect as a web destination.",
    });
  }

  for (const candidate of inspected) {
    if (unsupported.includes(candidate.raw)) continue;
    const url = parseWebUrl(candidate.raw);
    if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) {
      addIndicator(indicators, seen, {
        code: "invalid_url",
        title: "Link could not be parsed",
        evidence: safeExcerpt(candidate.raw),
        explanation: "The destination could not be parsed locally. This review did not try to open it.",
      });
      continue;
    }

    if (url.protocol === "http:") {
      addIndicator(indicators, seen, {
        code: "insecure_http",
        title: "Link uses HTTP",
        evidence: safeExcerpt(candidate.raw),
        explanation: "HTTP does not protect the connection in transit. HTTPS would still not prove that a site is trustworthy.",
      });
    }
    if (url.username.length > 0 || url.password.length > 0) {
      addIndicator(indicators, seen, {
        code: "url_userinfo",
        title: "Link contains user information",
        evidence: safeExcerpt(candidate.raw),
        explanation: "The URL includes text before the host that can make the displayed destination confusing.",
      });
    }
    if (isIpLiteral(url.hostname)) {
      addIndicator(indicators, seen, {
        code: "literal_ip_host",
        title: "Link uses an IP address as its host",
        evidence: safeExcerpt(candidate.raw),
        explanation: "This destination uses a numeric network address instead of a domain name. Check it through a trusted channel.",
      });
    }
    const rawHost = hostInRawUrl(candidate.raw);
    if ((rawHost && /[%\u0080-\uFFFF]/u.test(rawHost)) || /%[0-9a-f]{2}/iu.test(rawHost ?? "") || /(?:^|\.)xn--/iu.test(rawHost ?? "")) {
      addIndicator(indicators, seen, {
        code: "encoded_or_idn_host",
        title: "Link host uses encoded or international characters",
        evidence: safeExcerpt(candidate.raw),
        explanation: "Encoded or international characters can make a host harder to inspect. Check the exact domain independently.",
      });
    }

    for (const visibleText of candidate.visibleTexts ?? []) {
      if (!/^(?:https?:\/\/|www\.)/iu.test(visibleText.trim())) continue;
      const visible = parseWebUrl(visibleText.trim());
      if (!visible) {
        addIndicator(indicators, seen, {
          code: "invalid_url",
          title: "Displayed link text could not be parsed",
          evidence: safeExcerpt(visibleText),
          explanation: "The visible text looks like a URL, but this review could not parse it for comparison.",
        });
      } else if (visible.hostname.toLowerCase() !== url.hostname.toLowerCase()) {
        addIndicator(indicators, seen, {
          code: "visible_target_mismatch",
          title: "Displayed URL and link destination differ",
          evidence: safeExcerpt(`${visibleText} → ${candidate.raw}`),
          explanation: "In this Markdown-style link, the visible URL host differs from the pasted target host. This check only covers URL labels in Markdown links.",
        });
      }
    }
  }

  // Encoded MIME bodies contain arbitrary base64/quoted-printable bytes. Do not
  // interpret those bytes as ordinary prose. The coverage gap makes this limit clear.
  const languageText = encodedBodyPresent ? "" : text;
  const credential = languageIndicator(
    languageText,
    /\b(?:enter|provide|confirm|verify|send|share|reset)\b[^.!?\n]{0,70}\b(?:password|passcode|verification code|security code|login details|credentials|account details)\b/iu,
    "credential_request",
    "Message asks for account or security information",
    "Requests for passwords or security codes need independent verification. Do not follow a message link to provide them.",
  );
  if (credential) addIndicator(indicators, seen, credential);

  const urgent = languageIndicator(
    languageText,
    /\b(?:immediately|urgent|within\s+\d+\s+(?:minutes?|hours?)|act now|final warning|account (?:will be|is being) (?:closed|suspended|locked)|expires? today)\b/iu,
    "urgent_language",
    "Message uses urgency or a threat of account loss",
    "Pressure to act quickly can make a request harder to check. Contact the organization through a known channel.",
  );
  if (urgent) addIndicator(indicators, seen, urgent);

  const payment = languageIndicator(
    languageText,
    /\b(?:pay|payment|wire|transfer|invoice|gift card|cryptocurrency|crypto|bank details|payment information)\b/iu,
    "payment_request",
    "Message mentions payment or financial details",
    "This phrase alone does not show fraud. Verify payment requests using a contact method you already trust.",
  );
  if (payment) addIndicator(indicators, seen, payment);

  const commandExecution = requestedActionIndicator(
    languageText,
    /\b(?:paste|copy|type|enter)\b[^.!?\n]{0,65}\b(?:into|in)\s+(?:the\s+)?(?:terminal|powershell|command\s+prompt|shell|cmd(?:\.exe)?)\b|\b(?:run|execute)\s+(?:this|the following|below)\s+(?:command|script)\b|\b(?:curl|wget)\s+[^\s]{1,180}\s*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|powershell)\b/iu,
    "command_execution_request",
    "Message includes instructions to run a command",
    "This text matches a pattern for command-execution instructions. Talos did not run or fetch anything, and the pattern alone does not show that a command is harmful.",
  );
  if (commandExecution) addIndicator(indicators, seen, commandExecution);

  const disableSecurityFeature = requestedActionIndicator(
    languageText,
    /\b(?:(?:please|kindly)\s+|(?:can|could|would)\s+you\s+|we\s+need\s+you\s+to\s+)?(?:temporarily\s+)?(?:disable|turn\s+off|switch\s+off|deactivate|bypass)\s+(?:your\s+|the\s+)?(?:gatekeeper|(?:windows\s+|microsoft\s+)?defender|anti[- ]?virus|antivirus|firewall|mfa|2fa|two[- ]factor\s+authentication|multi[- ]factor\s+authentication)\b/iu,
    "security_feature_disable_request",
    "Message asks to disable a security feature",
    "This text matches a pattern for a request to disable a named security feature. Verify the request through a known channel before changing protection.",
  );
  if (disableSecurityFeature) addIndicator(indicators, seen, disableSecurityFeature);

  const authenticationHeadersPresent = AUTH_HEADER_PATTERN.test(text);
  const gaps: EmailReviewGap[] = [];
  if (text.trim().length === 0) gaps.push("empty_input");
  if (urlLimitReached) gaps.push("url_limit_reached");
  if (encodedBodyPresent || bodyEncodingIncomplete) gaps.push("encoded_body_not_decoded");
  if (authenticationHeadersPresent) gaps.push("authentication_headers_not_verified");
  if (htmlLinksPresent) gaps.push("html_link_targets_not_compared");

  let status: EmailAssessmentStatus;
  if (indicators.length > 0) status = "indicators_found";
  else if (gaps.length > 0) status = "incomplete";
  else status = "no_obvious_indicators";

  return {
    status,
    indicators,
    coverage: {
      inputBytes,
      urlsFound: candidates.length,
      urlsInspected: inspected.length,
      urlLimitReached,
      urlChecks: encodedBodyPresent ? "skipped_encoded_mime" : "checked",
      encodedBodyPresent,
      bodyEncodingIncomplete,
      authenticationHeadersPresent,
      authenticationHeaders: "unverified_if_present",
      visibleTargetComparison: "markdown_url_labels_only",
      languagePatterns: "english_phrases",
    },
    gaps,
    nextSteps: [
      "If the message asks for a password, security code, payment, or urgent action, verify it through a contact method you already know is legitimate.",
      "Do not open unexpected links or attachments. Inspect the actual destination in your mail app before deciding what to do.",
      "Treat pasted sender and authentication headers as unverified. Use your mail provider’s report-phishing controls if the message remains suspicious.",
    ],
  };
}
