import { describe, expect, it } from "vitest";
import { EMAIL_AI_MAX_BYTES, validEmailAiReviewInput } from "@talos/core";
import type { MailMessageBody } from "../adapters/email-mailbox";
import { prepareEmailAiExcerpt } from "./email-ai-excerpt";

export const MESSAGE: MailMessageBody = { id: "selected-message", subject: "Please verify your account", sender: "Accounts <review@example.test>", dateReceived: "2026-10-29T09:00:00Z", body: "Your account is closing. Verify your password now.", bodyTruncated: false, bodyAvailable: true, bodyEncodingIncomplete: false, bodyIsHtml: false };

describe("exact AI email excerpts", () => {
  it("contains exactly the selected message fields and keeps local identifiers out of the provider input", () => {
    const excerpt = prepareEmailAiExcerpt(MESSAGE);
    expect(Object.keys(excerpt.input)).toEqual(["subject", "sender", "dateReceived", "body"]);
    expect(excerpt.input.body).toBe(MESSAGE.body);
    expect(JSON.stringify(excerpt.input)).not.toContain(MESSAGE.id);
    expect(excerpt.truncated).toBe(false);
    expect(validEmailAiReviewInput(excerpt.input)).toBe(true);
  });

  it.each(["a", "😀", "\\", '"', "\n", "東京"])("counts JSON encoding and UTF-8 before sharing a large %s body", char => {
    const excerpt = prepareEmailAiExcerpt({ ...MESSAGE, body: char.repeat(32_000) });
    expect(excerpt.bytes).toBeLessThanOrEqual(EMAIL_AI_MAX_BYTES);
    expect(new TextEncoder().encode(JSON.stringify(excerpt.input)).byteLength).toBe(excerpt.bytes);
    expect(validEmailAiReviewInput(excerpt.input)).toBe(true);
    expect(excerpt.truncated).toBe(true);
  });

  it("keeps paragraph boundaries and removes directional spoofing and hidden controls", () => {
    const excerpt = prepareEmailAiExcerpt({ ...MESSAGE, sender: "Bank\u202e\u0000", body: "First\r\nSecond\rThird\u2066\u0000" });
    expect(excerpt.input.sender).toBe("Bank");
    expect(excerpt.input.body).toBe("First\nSecond\nThird");
  });

  it("keeps unavailable, encoded and HTML-only content gaps explicit", () => {
    for (const patch of [{ bodyAvailable: false }, { bodyEncodingIncomplete: true }, { bodyIsHtml: true }]) {
      expect(prepareEmailAiExcerpt({ ...MESSAGE, ...patch }).incomplete).toBe(true);
    }
    expect(prepareEmailAiExcerpt({ ...MESSAGE, bodyTruncated: true }).truncated).toBe(true);
  });

  it("bounds header fields and leaves capacity for some body evidence", () => {
    const excerpt = prepareEmailAiExcerpt({ ...MESSAGE, subject: "😀".repeat(5_000), sender: "😀".repeat(5_000), dateReceived: "😀".repeat(1_000) });
    expect(validEmailAiReviewInput(excerpt.input)).toBe(true);
    expect(excerpt.input.body).toBe(MESSAGE.body);
    expect(excerpt.truncated).toBe(true);
  });
});
