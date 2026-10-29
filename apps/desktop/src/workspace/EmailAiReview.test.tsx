// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { EmailAiReview as EmailAiReviewValue, ExplainerPort, ExplainerResult } from "@talos/core";
import { AppContext } from "../app/context";
import type { AppContextValue } from "../app/context";
import { fakeAdapters, fakeContextValue, noExplainer } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DEFAULT_SETTINGS } from "../settings";
import { EmailAiReview } from "./EmailAiReview";
import type { MailMessageBody } from "../adapters/email-mailbox";
import { BackgroundStoppingError, BACKGROUND_STOPPING_NOTICE } from "../scan/useScan";

const MESSAGE: MailMessageBody = { id: "secret-local-id", subject: "Please verify your account", sender: "Accounts <review@example.test>", dateReceived: "2026-10-29T09:00:00Z", body: "Your account is closing. Verify your password now.", bodyTruncated: false, bodyAvailable: true, bodyEncodingIncomplete: false, bodyIsHtml: false };
const RESPONSE: ExplainerResult<EmailAiReviewValue> = { ok: true, value: { status: "needs_review", summary: "The request for a password needs independent verification.", evidence: [{ id: "e1", field: "body", excerpt: "Verify your password now." }] } };
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function context(provider: "apple" | "chatgpt" = "apple", reviewEmail = vi.fn<NonNullable<ExplainerPort["reviewEmail"]>>(async () => RESPONSE)) {
  const port = { ...noExplainer, id: provider, reviewEmail };
  const adapters = fakeAdapters({ createExplainer: vi.fn(async () => port) });
  const base = fakeContextValue({ adapters, gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null }, settings: { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, provider } } });
  const value: AppContextValue = { ...base, ai: { ...base.ai, availability: "available" } };
  return { value, port, reviewEmail };
}
function draw(value: AppContextValue, messages: readonly MailMessageBody[] = [MESSAGE]) {
  const tree = (next: AppContextValue, selected = messages) => <AppContext.Provider value={next}><EmailAiReview messages={selected} /></AppContext.Provider>;
  return { ...render(tree(value)), tree };
}

it("opens with an exact preview and makes no model request until the user asks", () => {
  const { value, reviewEmail } = context();
  draw(value);
  expect(screen.getByText(MESSAGE.body)).toBeTruthy();
  expect(screen.getByText(/review runs on this Mac/)).toBeTruthy();
  expect(value.adapters.createExplainer).not.toHaveBeenCalled();
  expect(reviewEmail).not.toHaveBeenCalled();
  expect(screen.queryByRole("checkbox")).toBeNull();
});

it("requires a separate explicit choice before sharing email text with a cloud provider", async () => {
  const { value, reviewEmail } = context("chatgpt");
  draw(value);
  const button = screen.getByRole("button", { name: "Review message with AI" });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(button);
  expect(reviewEmail).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox", { name: /I agree to share these excerpts with ChatGPT/ }));
  expect((button as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(button);
  expect(await screen.findByText("Needs a closer look")).toBeTruthy();
  expect(value.scan.withPersonRequest).toHaveBeenCalledOnce();
  expect(reviewEmail).toHaveBeenCalledOnce();
  const [input, options] = reviewEmail.mock.calls[0]!;
  expect(input).toEqual({ subject: MESSAGE.subject, sender: MESSAGE.sender, dateReceived: MESSAGE.dateReceived, body: MESSAGE.body });
  expect(options).toMatchObject({ startedBy: "person" });
  expect(JSON.stringify(input)).not.toMatch(/secret-local-id|reportId|history|settings|journal/);
});

it("runs at most five selected messages in sequence and does not write the email text to app stores", async () => {
  const { value, reviewEmail } = context();
  const selected = Array.from({ length: 10 }, (_, i) => ({ ...MESSAGE, id: `id-${i}` }));
  draw(value, selected);
  fireEvent.click(screen.getByRole("button", { name: "Review 5 messages with AI" }));
  await waitFor(() => expect(reviewEmail).toHaveBeenCalledTimes(5));
  expect(value.scan.withPersonRequest).toHaveBeenCalledOnce();
  expect(value.adapters.journal.append).not.toHaveBeenCalled();
  expect(value.adapters.reports.saveLast).not.toHaveBeenCalled();
  expect(value.adapters.briefs.save).not.toHaveBeenCalled();
  expect(localStorage.getItem("secret-local-id")).toBeNull();
});

it("stops a batch before the next message and discards a late provider response", async () => {
  let finish!: (result: ExplainerResult<EmailAiReviewValue>) => void;
  const reviewEmail = vi.fn<NonNullable<ExplainerPort["reviewEmail"]>>(() => new Promise(done => { finish = done; }));
  const { value } = context("apple", reviewEmail);
  draw(value, [MESSAGE, { ...MESSAGE, id: "second" }]);
  fireEvent.click(screen.getByRole("button", { name: "Review 2 messages with AI" }));
  await waitFor(() => expect(reviewEmail).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "Stop AI review" }));
  expect(reviewEmail.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(screen.getByText(/Reviewed 0 of 2 excerpts/)).toBeTruthy();
  expect((screen.getByRole("button", { name: "Stopping the earlier review…" }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { finish(RESPONSE); });
  expect(reviewEmail).toHaveBeenCalledOnce();
  expect(screen.queryByText(RESPONSE.ok ? RESPONSE.value.summary : "")).toBeNull();
  expect(screen.getByRole("button", { name: "Review 2 messages with AI" })).toBeTruthy();
});

it("retires an old message response and resets cloud consent when the message changes", async () => {
  let finish!: (result: ExplainerResult<EmailAiReviewValue>) => void;
  const reviewEmail = vi.fn<NonNullable<ExplainerPort["reviewEmail"]>>(() => new Promise(done => { finish = done; }));
  const { value } = context("chatgpt", reviewEmail);
  const view = draw(value);
  fireEvent.click(screen.getByRole("checkbox", { name: /I agree to share/ }));
  fireEvent.click(screen.getByRole("button", { name: "Review message with AI" }));
  await waitFor(() => expect(reviewEmail).toHaveBeenCalledOnce());
  view.rerender(view.tree(value, [{ ...MESSAGE, id: "new", body: "Unrelated new message." }]));
  expect(reviewEmail.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect((screen.getByRole("checkbox", { name: /I agree to share/ }) as HTMLInputElement).checked).toBe(false);
  await act(async () => { finish(RESPONSE); });
  expect(screen.queryByText(RESPONSE.ok ? RESPONSE.value.summary : "")).toBeNull();
});

it("cancels when AI is switched off or the provider changes", async () => {
  let finish!: (result: ExplainerResult<EmailAiReviewValue>) => void;
  const reviewEmail = vi.fn<NonNullable<ExplainerPort["reviewEmail"]>>(() => new Promise(done => { finish = done; }));
  const { value } = context("apple", reviewEmail);
  const view = draw(value);
  fireEvent.click(screen.getByRole("button", { name: "Review message with AI" }));
  await waitFor(() => expect(reviewEmail).toHaveBeenCalledOnce());
  const off = { ...value, settings: { ...value.settings, explainer: { ...value.settings.explainer, aiEnabled: false } } };
  view.rerender(view.tree(off));
  expect(reviewEmail.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  await act(async () => { finish(RESPONSE); });
  expect(screen.queryByText(RESPONSE.ok ? RESPONSE.value.summary : "")).toBeNull();
});

it("keeps quoted hostile HTML and links as inactive text", async () => {
  const injected = '<img src="https://example.invalid/secret">';
  const reviewEmail = vi.fn<NonNullable<ExplainerPort["reviewEmail"]>>(async () => ({ ok: true, value: { status: "needs_review", summary: "The excerpt contains a concerning request.", evidence: [{ id: "e1", field: "body", excerpt: injected }] } }));
  const { value } = context("apple", reviewEmail);
  const fetch = vi.spyOn(globalThis, "fetch");
  const { container } = draw(value, [{ ...MESSAGE, body: injected }]);
  fireEvent.click(screen.getByRole("button", { name: "Review message with AI" }));
  await screen.findByText("Needs a closer look");
  expect(container.querySelectorAll("img, iframe, a")).toHaveLength(0);
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps authentication failure explicit and does not send the remaining messages", async () => {
  const reviewEmail = vi.fn<NonNullable<ExplainerPort["reviewEmail"]>>(async () => ({ ok: false, reason: "needs_sign_in" }));
  const { value } = context("apple", reviewEmail);
  draw(value, [MESSAGE, { ...MESSAGE, id: "second" }]);
  fireEvent.click(screen.getByRole("button", { name: "Review 2 messages with AI" }));
  await screen.findByText("Your AI needs you to connect again.");
  expect(reviewEmail).toHaveBeenCalledOnce();
  expect(screen.getByText(/Reviewed 1 of 2 excerpts/)).toBeTruthy();
});

it("reports a background handoff timeout without sending the selected mail", async () => {
  const { value, reviewEmail } = context();
  value.scan.withPersonRequest = vi.fn(async () => { throw new BackgroundStoppingError(); });
  draw(value);
  fireEvent.click(screen.getByRole("button", { name: "Review message with AI" }));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", BACKGROUND_STOPPING_NOTICE);
  expect(reviewEmail).not.toHaveBeenCalled();
  expect((screen.getByRole("button", { name: "Review message with AI" }) as HTMLButtonElement).disabled).toBe(false);
});
