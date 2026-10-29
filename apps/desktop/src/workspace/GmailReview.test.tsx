import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { GmailReview } from "./GmailReview";
import type { GmailConnectionStatus, GmailMailboxPort, MailboxScan, MailMessageBody, MailMessageSummary } from "../adapters/email-mailbox";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

const suspicious: MailMessageBody = {
  id: "m-1",
  subject: "Your account is closing",
  sender: "Account Desk <alert@example.test>",
  dateReceived: "2026-10-29T09:30:00.000Z",
  body: "Verify your password now at http://192.0.2.10/login",
  bodyTruncated: false,
  bodyAvailable: true,
  bodyEncodingIncomplete: false,
  bodyIsHtml: false,
};
const summaries: readonly MailMessageSummary[] = [suspicious];
const connected: GmailConnectionStatus = { configured: true, connected: true, accountEmail: null, revision: 0 };

function mailbox(overrides: Partial<GmailMailboxPort> = {}): GmailMailboxPort {
  return {
    status: vi.fn().mockResolvedValue(connected),
    connect: vi.fn().mockResolvedValue(connected),
    cancelConnect: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn().mockResolvedValue(undefined),
    listRecent: vi.fn().mockResolvedValue({ totalInboxMessages: 23, messages: summaries }),
    readMessage: vi.fn().mockResolvedValue(suspicious),
    scanRecent: vi.fn().mockResolvedValue({ totalInboxMessages: 23, messages: [suspicious] }),
    ...overrides,
  };
}

it("bounds connection setup waiting and coalesces an explicit retry", async () => {
  vi.useFakeTimers();
  let finish!: (status: GmailConnectionStatus) => void;
  const status = vi.fn(() => new Promise<GmailConnectionStatus>(resolve => { finish = resolve; }));
  const port = mailbox({ status });
  render(<GmailReview mailbox={port} />);
  expect(screen.getByText("Checking Gmail connection setup…")).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(screen.getByRole("alert").textContent).toContain("retry or keep using the app");
  expect(screen.queryByText("Checking Gmail connection setup…")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Check Gmail connection again" }));
  expect(screen.getByText("Checking Gmail connection setup…")).toBeTruthy();
  expect(status).toHaveBeenCalledOnce();
  await act(async () => { finish(connected); });
  expect(screen.getByText("Gmail is connected for read-only inbox review.")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("reports missing OAuth setup and never starts an account flow", async () => {
  const port = mailbox({ status: vi.fn().mockResolvedValue({ configured: false, connected: false, accountEmail: null, revision: 0 }) });
  render(<GmailReview mailbox={port} />);
  expect(await screen.findByText(/Google OAuth client ID is required/)).toBeTruthy();
  expect((screen.getByRole("button", { name: "Connect Gmail" }) as HTMLButtonElement).disabled).toBe(true);
  expect(port.connect).not.toHaveBeenCalled();
  expect(port.listRecent).not.toHaveBeenCalled();
  expect(port.scanRecent).not.toHaveBeenCalled();
});

it("offers an OAuth cancel action and calls the out-of-queue cancellation port", async () => {
  let rejectConnect!: (error: Error) => void;
  const cancelConnect = vi.fn().mockResolvedValue(undefined);
  const port = mailbox({
    status: vi.fn().mockResolvedValue({ configured: true, connected: false, accountEmail: null, revision: 0 }),
    connect: vi.fn(() => new Promise<GmailConnectionStatus>((_resolve, reject) => { rejectConnect = reject; })),
    cancelConnect,
  });
  render(<GmailReview mailbox={port} />);
  fireEvent.click(await screen.findByRole("button", { name: "Connect Gmail" }));
  expect(await screen.findByRole("button", { name: "Cancel sign-in" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancel sign-in" }));
  await waitFor(() => expect(cancelConnect).toHaveBeenCalledOnce());
  expect(screen.getByText("Stopping Gmail sign-in…")).toBeTruthy();
  rejectConnect(new Error("gmail_connect_denied"));
  expect((await screen.findByRole("alert")).textContent).toContain("Gmail sign-in was cancelled.");
});

it("only fetches inbox metadata after an explicit request, then reviews a chosen message locally", async () => {
  const port = mailbox();
  const fetch = vi.spyOn(globalThis, "fetch");
  render(<GmailReview mailbox={port} />);
  expect(await screen.findByRole("button", { name: "Choose a recent message" })).toBeTruthy();
  expect(port.listRecent).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Choose a recent message" }));
  expect(await screen.findByRole("button", { name: /Your account is closing/ })).toBeTruthy();
  expect(port.listRecent).toHaveBeenCalledWith(10);
  fireEvent.click(screen.getByRole("button", { name: /Your account is closing/ }));

  const result = await screen.findByRole("region", { name: "Selected message review" });
  expect(within(result).getByText("Link uses HTTP")).toBeTruthy();
  expect(within(result).getByText("Link uses an IP address as its host")).toBeTruthy();
  expect(result.querySelectorAll("a")).toHaveLength(0);
  expect(fetch).not.toHaveBeenCalled();
});

it("opens an in-memory background notice through the selected-message path", async () => {
  const port = mailbox();
  const aiPreview = vi.fn(() => <div>Explicit AI review preview</div>);
  render(<GmailReview mailbox={port} renderAiReview={aiPreview} backgroundControl={({ onReviewMessage, busy }) => <button type="button" disabled={busy} onClick={() => onReviewMessage("m-1")}>Review background notice</button>} />);
  fireEvent.click(await screen.findByRole("button", { name: "Review background notice" }));
  expect(await screen.findByRole("region", { name: "Selected message review" })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Selected message review" }));
  expect(port.readMessage).toHaveBeenCalledExactlyOnceWith("m-1");
  expect(screen.getByText("Explicit AI review preview")).toBeTruthy();
  expect(aiPreview.mock.calls.length).toBeGreaterThan(0);
});

it("leaves focus with someone typing elsewhere while a selected message loads", async () => {
  let finish!: (message: MailMessageBody) => void;
  const port = mailbox({ readMessage: vi.fn(() => new Promise<MailMessageBody>(resolve => { finish = resolve; })) });
  render(<><input aria-label="Other work" /><GmailReview mailbox={port} backgroundControl={({ onReviewMessage, busy }) => <button type="button" disabled={busy} onClick={() => onReviewMessage("m-1")}>Review background notice</button>} /></>);
  fireEvent.click(await screen.findByRole("button", { name: "Review background notice" }));
  await waitFor(() => expect(port.readMessage).toHaveBeenCalledOnce());
  const field = screen.getByRole("textbox", { name: "Other work" });
  field.focus();
  await act(async () => { finish(suspicious); });
  expect(await screen.findByRole("region", { name: "Selected message review" })).toBeTruthy();
  expect(document.activeElement).toBe(field);
});

it("reviews a bounded batch and reports that older inbox mail is outside its coverage", async () => {
  const port = mailbox();
  render(<GmailReview mailbox={port} />);
  fireEvent.click(await screen.findByRole("button", { name: "Review up to 10 recent messages" }));
  expect(await screen.findByRole("heading", { name: "Recent inbox review" })).toBeTruthy();
  expect(port.scanRecent).toHaveBeenCalledWith(10);
  expect(screen.getByText(/Reviewed 1 of up to 10 recent inbox messages/)).toBeTruthy();
  expect(screen.getByText(/Gmail reports an estimated 23 inbox messages/)).toBeTruthy();
  expect(screen.queryByText(/could not be fetched/)).toBeNull();
  expect(screen.getByText(/does not inspect older mail, spam, trash/)).toBeTruthy();
  expect(screen.getByText(/No obvious indicators in checked text|Indicators to check/)).toBeTruthy();
});

it("drops fetched content and assessments on clear and unmount", async () => {
  const port = mailbox();
  const view = render(<GmailReview mailbox={port} />);
  fireEvent.click(await screen.findByRole("button", { name: "Choose a recent message" }));
  fireEvent.click(await screen.findByRole("button", { name: /Your account is closing/ }));
  expect(await screen.findByRole("region", { name: "Selected message review" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Clear results" }));
  expect(screen.queryByRole("region", { name: "Selected message review" })).toBeNull();
  view.unmount();
  render(<GmailReview mailbox={port} />);
  expect(screen.queryByRole("region", { name: "Selected message review" })).toBeNull();
});

it("does not claim a truncated message was fully checked", async () => {
  const port = mailbox({
    readMessage: vi.fn().mockResolvedValue({ ...suspicious, bodyTruncated: true }),
  });
  render(<GmailReview mailbox={port} />);
  fireEvent.click(await screen.findByRole("button", { name: "Choose a recent message" }));
  fireEvent.click(await screen.findByRole("button", { name: /Your account is closing/ }));
  await waitFor(() => expect(screen.getByText(/body was truncated at the review limit/)).toBeTruthy());
  expect(screen.getByText(/covers only the text available to Talos/)).toBeTruthy();
});

it.each(["selected", "batch"] as const)("reports local HTML truncation in %s review", async (mode) => {
  const longHtml = { ...suspicious, body: `<p>${"ordinary text ".repeat(1_700)}</p>`, bodyIsHtml: true, bodyTruncated: false };
  const port = mailbox({
    readMessage: vi.fn().mockResolvedValue(longHtml),
    scanRecent: vi.fn().mockResolvedValue({ totalInboxMessages: 1, messages: [longHtml] }),
  });
  render(<GmailReview mailbox={port} />);
  if (mode === "selected") {
    fireEvent.click(await screen.findByRole("button", { name: "Choose a recent message" }));
    fireEvent.click(await screen.findByRole("button", { name: /Your account is closing/ }));
    const result = await screen.findByRole("region", { name: "Selected message review" });
    expect(within(result).getByText(/body was truncated at the review limit/)).toBeTruthy();
  } else {
    fireEvent.click(await screen.findByRole("button", { name: "Review up to 10 recent messages" }));
    expect(await screen.findByText("Message text was truncated at the local review limit.")).toBeTruthy();
  }
});

it("shows when the provider returned no plain-text body", async () => {
  const port = mailbox({ readMessage: vi.fn().mockResolvedValue({ ...suspicious, body: "", bodyAvailable: false }) });
  render(<GmailReview mailbox={port} />);
  fireEvent.click(await screen.findByRole("button", { name: "Choose a recent message" }));
  fireEvent.click(await screen.findByRole("button", { name: /Your account is closing/ }));
  expect(await screen.findByText(/No body text was available for review/)).toBeTruthy();
});

it("does not treat an encoded MIME body as clean text", async () => {
  const port = mailbox({ readMessage: vi.fn().mockResolvedValue({ ...suspicious, body: "", bodyAvailable: false, bodyEncodingIncomplete: true }) });
  render(<GmailReview mailbox={port} />);
  fireEvent.click(await screen.findByRole("button", { name: "Choose a recent message" }));
  fireEvent.click(await screen.findByRole("button", { name: /Your account is closing/ }));
  expect(await screen.findByText(/Some message content could not be decoded or may be incomplete/)).toBeTruthy();
  expect(screen.getByText("Incomplete review")).toBeTruthy();
});

it("checks available decoded text without adding synthetic mail content", async () => {
  const port = mailbox({ readMessage: vi.fn().mockResolvedValue({ ...suspicious, bodyEncodingIncomplete: true }) });
  const aiPreview = vi.fn(() => null);
  render(<GmailReview mailbox={port} renderAiReview={aiPreview} />);
  fireEvent.click(await screen.findByRole("button", { name: "Choose a recent message" }));
  fireEvent.click(await screen.findByRole("button", { name: /Your account is closing/ }));
  const result = await screen.findByRole("region", { name: "Selected message review" });
  expect(within(result).getByText("Link uses an IP address as its host")).toBeTruthy();
  expect(result.textContent).toContain("Some message content could not be decoded or may be incomplete");
  expect(aiPreview).toHaveBeenLastCalledWith([expect.objectContaining({ body: suspicious.body, bodyEncodingIncomplete: true })]);
});

it("extracts HTML-only visible text and link targets without activating embedded content", async () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  const alert = vi.spyOn(window, "alert");
  const htmlMessage: MailMessageBody = {
    ...suspicious,
    body: '<p>Verify your password <a href="http://192.0.2.44/check">Open account</a></p><img src="https://tracker.example.test/pixel"><iframe src="https://tracker.example.test/frame"></iframe><script>alert("executed")</script><style>@import url("https://tracker.example.test/style.css")</style>',
    bodyIsHtml: true,
  };
  const port = mailbox({ readMessage: vi.fn().mockResolvedValue(htmlMessage) });
  render(<GmailReview mailbox={port} />);
  fireEvent.click(await screen.findByRole("button", { name: "Choose a recent message" }));
  fireEvent.click(await screen.findByRole("button", { name: /Your account is closing/ }));
  const result = await screen.findByRole("region", { name: "Selected message review" });
  expect(within(result).getByText("Link uses HTTP")).toBeTruthy();
  expect(within(result).getByText("Link uses an IP address as its host")).toBeTruthy();
  expect(result.textContent).toContain("Talos did not confirm whether this message is genuine or safe");
  expect(result.textContent).toContain("The HTML version was reviewed. Its plain-text alternative was not compared.");
  expect(screen.getByText(/Images and attachments are not checked/)).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
  expect(alert).not.toHaveBeenCalled();
});

it("offers reconnect after Gmail rejects the saved refresh token", async () => {
  const port = mailbox({ listRecent: vi.fn().mockRejectedValue(new Error("gmail_needs_sign_in")) });
  render(<GmailReview mailbox={port} />);
  fireEvent.click(await screen.findByRole("button", { name: "Choose a recent message" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/connect again/);
  expect(await screen.findByRole("button", { name: "Connect Gmail" })).toBeTruthy();
});

it("ignores a message body that resolves after the review route unmounts", async () => {
  let resolveMessage!: (message: MailMessageBody) => void;
  const readMessage = vi.fn(() => new Promise<MailMessageBody>((resolve) => { resolveMessage = resolve; }));
  const port = mailbox({ readMessage });
  const view = render(<GmailReview mailbox={port} />);
  fireEvent.click(await screen.findByRole("button", { name: "Choose a recent message" }));
  fireEvent.click(await screen.findByRole("button", { name: /Your account is closing/ }));
  await waitFor(() => expect(readMessage).toHaveBeenCalledOnce());
  view.unmount();
  resolveMessage(suspicious);
  render(<GmailReview mailbox={port} />);
  await waitFor(() => expect(screen.queryByRole("region", { name: "Selected message review" })).toBeNull());
});

it("stops an active batch review without presenting a cancelled result", async () => {
  let rejectScan!: (error: Error) => void;
  const cancelReview = vi.fn().mockResolvedValue(undefined);
  const scanRecent = vi.fn((): Promise<MailboxScan> => new Promise((_resolve, reject) => { rejectScan = reject; }));
  const port = mailbox({ scanRecent, cancelReview });
  render(<GmailReview mailbox={port} />);
  fireEvent.click(await screen.findByRole("button", { name: "Review up to 10 recent messages" }));
  expect(await screen.findByRole("button", { name: "Stop review" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Stop review" }));
  await waitFor(() => expect(cancelReview).toHaveBeenCalledOnce());
  expect(screen.getByRole("status").textContent).toContain("after the current request returns");
  rejectScan(new Error("gmail_review_cancelled"));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Stop review" })).toBeNull());
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("heading", { name: "Recent inbox review" })).toBeNull();
});

it("disconnects during a selected-message read and clears the parent only after native confirmation", async () => {
  let resolveMessage!: (message: MailMessageBody) => void;
  let finishDisconnect!: () => void;
  const readMessage = vi.fn(() => new Promise<MailMessageBody>(resolve => { resolveMessage = resolve; }));
  const disconnect = vi.fn(() => new Promise<void>(resolve => { finishDisconnect = resolve; }));
  const onDisconnected = vi.fn();
  const port = mailbox({ readMessage, disconnect });
  render(<GmailReview mailbox={port} onDisconnected={onDisconnected} />);
  fireEvent.click(await screen.findByRole("button", { name: "Choose a recent message" }));
  fireEvent.click(await screen.findByRole("button", { name: /Your account is closing/ }));
  await waitFor(() => expect(readMessage).toHaveBeenCalledOnce());

  const disconnectButton = screen.getByRole("button", { name: "Disconnect Gmail" }) as HTMLButtonElement;
  expect(disconnectButton.disabled).toBe(false);
  fireEvent.click(disconnectButton);
  await waitFor(() => expect(disconnect).toHaveBeenCalledOnce());
  expect(onDisconnected).not.toHaveBeenCalled();
  expect(screen.queryByRole("region", { name: "Selected message review" })).toBeNull();

  finishDisconnect();
  await waitFor(() => expect(onDisconnected).toHaveBeenCalledOnce());
  resolveMessage(suspicious);
  await waitFor(() => expect(screen.queryByRole("region", { name: "Selected message review" })).toBeNull());
});
