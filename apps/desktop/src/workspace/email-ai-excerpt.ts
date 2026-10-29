import { EMAIL_AI_MAX_BYTES, validEmailAiReviewInput } from "@talos/core";
import type { EmailAiReviewInput } from "@talos/core";
import type { MailMessageBody } from "../adapters/email-mailbox";

export const EMAIL_AI_BATCH_LIMIT = 5;
export interface EmailAiExcerpt {
  readonly id: string;
  readonly input: EmailAiReviewInput;
  readonly truncated: boolean;
  readonly incomplete: boolean;
  readonly bytes: number;
}

function clean(value: string): string {
  return value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, "");
}
function prefix(value: string, limit: number): string { return Array.from(value).slice(0, limit).join(""); }
function bytes(input: EmailAiReviewInput): number { return new TextEncoder().encode(JSON.stringify(input)).byteLength; }

/** Produces the exact, inspectable payload. JSON escaping counts toward the UTF-8 cap. */
export function prepareEmailAiExcerpt(message: MailMessageBody): EmailAiExcerpt {
  const subject = prefix(clean(message.subject), 500);
  const sender = prefix(clean(message.sender), 256);
  const dateReceived = prefix(clean(message.dateReceived), 80);
  // Gmail's native text and HTML normalizer already impose a 32 KiB source limit.
  // Keep this bound as well for alternative adapters and damaged fixture data.
  const source = Array.from(clean(message.body).slice(0, 32 * 1024));
  let low = 0;
  let high = Math.min(source.length, EMAIL_AI_MAX_BYTES);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const candidate = { subject, sender, dateReceived, body: source.slice(0, middle).join("") };
    if (validEmailAiReviewInput(candidate)) low = middle;
    else high = middle - 1;
  }
  const input: EmailAiReviewInput = { subject, sender, dateReceived, body: source.slice(0, low).join("") };
  return {
    id: message.id,
    input,
    truncated: message.bodyTruncated || input.body !== clean(message.body) || subject !== clean(message.subject) || sender !== clean(message.sender) || dateReceived !== clean(message.dateReceived),
    incomplete: !message.bodyAvailable || message.bodyEncodingIncomplete || message.bodyIsHtml,
    bytes: bytes(input),
  };
}
