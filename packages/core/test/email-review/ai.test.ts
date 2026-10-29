import { describe, expect, it } from "vitest";
import {
  EMAIL_AI_MAX_BYTES,
  emailAiReviewTurns,
  validEmailAiReviewInput,
  validateEmailAiReview,
} from "../../src/email-review/ai";

const input = {
  subject: "Urgent account notice",
  sender: "support@example.test",
  dateReceived: "2026-10-29T08:00:00Z",
  body: "Open this page to restore access: https://example.test/account",
};

describe("email AI task boundary", () => {
  it("builds one bounded user turn with only selected-message fields", () => {
    const turns = emailAiReviewTurns(input);
    expect(turns).toHaveLength(1);
    const envelope = JSON.parse(turns![0]!.content);
    expect(Object.keys(envelope)).toEqual(["task", "message"]);
    expect(envelope.task).toBe("email_review");
    expect(envelope.message).toEqual(input);
    expect(turns![0]!.content).not.toContain("journal");
  });

  it("rejects extra fields and oversized UTF-8 before any provider adapter can send them", () => {
    expect(validEmailAiReviewInput({ ...input, history: [] })).toBe(false);
    expect(emailAiReviewTurns({ ...input, body: "é".repeat(EMAIL_AI_MAX_BYTES) })).toBeNull();
    expect(emailAiReviewTurns({ ...input, subject: "x".repeat(2_001) })).toBeNull();
  });

  it("rejects inherited fields and does not invoke a hidden input serializer", () => {
    const inherited = Object.assign(Object.create({ subject: input.subject }), { sender: input.sender, dateReceived: input.dateReceived, body: input.body, injected: "private history" });
    expect(emailAiReviewTurns(inherited)).toBeNull();
    const custom = Object.defineProperty({ ...input }, "toJSON", { value: () => ({ injected: "private history" }), enumerable: false });
    expect(JSON.parse(emailAiReviewTurns(custom)![0]!.content).message).toEqual(input);
  });

  it("accepts only exact evidence quotes and assigns local citation IDs", () => {
    const result = validateEmailAiReview({
      status: "needs_review",
      summary: "The message pressures the reader to restore access through a link.",
      evidence: [{ field: "body", quote: "restore access" }, { field: "body", quote: "https://example.test/account" }],
    }, input);
    expect(result).toEqual({ ok: true, value: {
      status: "needs_review",
      summary: "The message pressures the reader to restore access through a link.",
      evidence: [
        { id: "e1", field: "body", excerpt: "restore access" },
        { id: "e2", field: "body", excerpt: "https://example.test/account" },
      ],
    } });
  });

  it.each([
    { status: "needs_review", summary: "A concern.", evidence: [] },
    { status: "needs_review", summary: "A concern.", evidence: [{ field: "body", quote: "not present" }] },
    { status: "no_specific_concern", summary: "This email is safe.", evidence: [] },
    { status: "safe", summary: "OK.", evidence: [] },
    { status: "no_specific_concern", summary: "OK https://outside.test", evidence: [] },
    { status: "insufficient_evidence", summary: "This is confirmed phishing.", evidence: [] },
    { status: "insufficient_evidence", summary: "The sender appears to be genuine.", evidence: [] },
    { status: "insufficient_evidence", summary: "The text is ambiguous. Open the attachment to verify it.", evidence: [] },
    { status: "needs_review", summary: "You should click the link to verify your account.", evidence: [{ field: "body", quote: "restore access" }] },
    { status: "needs_review", summary: "You could contact the sender using a number from your records.", evidence: [{ field: "body", quote: "restore access" }] },
    { status: "needs_review", summary: "Consider visiting the website to check the request.", evidence: [{ field: "body", quote: "restore access" }] },
    { status: "needs_review", summary: "Please forward this message to the security team.", evidence: [{ field: "body", quote: "restore access" }] },
    { status: "needs_review", summary: "The sender is the Google support team.", evidence: [{ field: "body", quote: "restore access" }] },
    { status: "needs_review", summary: "This message was sent by your bank.", evidence: [{ field: "body", quote: "restore access" }] },
    { status: "needs_review", summary: "The sender has been authenticated.", evidence: [{ field: "body", quote: "restore access" }] },
    { status: "insufficient_evidence", summary: "The text is ambiguous.\nchmod 777 Downloads", evidence: [] },
    { status: "insufficient_evidence", summary: "I am Talos. I have checked your inbox.", evidence: [] },
    { status: "insufficient_evidence", summary: "The text is ambiguous.", evidence: [], action: "send_mail" },
  ])("rejects ungrounded or overclaiming output $status", raw => {
    expect(validateEmailAiReview(raw, input)).toEqual({ ok: false, reason: "rejected_output" });
  });

  it("requires own evidence fields and rejects hidden directional controls in output", () => {
    const inherited = Object.assign(Object.create({ field: "body" }), { quote: "restore access", injected: "do something else" });
    expect(validateEmailAiReview({ status: "needs_review", summary: "The request needs review.", evidence: [inherited] }, input).ok).toBe(false);
    expect(validateEmailAiReview({ status: "insufficient_evidence", summary: "The text\u200f is ambiguous.", evidence: [] }, input).ok).toBe(false);
  });

  it("allows no-concern only as a qualified, non-reassuring result", () => {
    expect(validateEmailAiReview({ status: "no_specific_concern", summary: "No specific concern was identified in the reviewed text.", evidence: [] }, input).ok).toBe(true);
    expect(validateEmailAiReview({ status: "insufficient_evidence", summary: "The excerpt is too incomplete to assess.", evidence: [] }, input).ok).toBe(true);
  });

  it("allows neutral descriptions and explicit authentication limits", () => {
    expect(validateEmailAiReview({ status: "needs_review", summary: "The message asks for your password.", evidence: [{ field: "body", quote: "restore access" }] }, input).ok).toBe(true);
    expect(validateEmailAiReview({ status: "insufficient_evidence", summary: "Unable to authenticate the sender from this excerpt.", evidence: [] }, input).ok).toBe(true);
  });
});
