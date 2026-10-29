import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GmailMailboxCoordinator, type GmailMailboxPort, type MailMessageBody } from "../adapters/email-mailbox";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { AppContext } from "../app/context";
import { DEFAULT_SETTINGS } from "../settings";
import { GmailAssistantProvider } from "./GmailAssistantProvider";
import { GmailBackgroundReviewControl } from "./GmailBackgroundReviewControl";

const WARNING: MailMessageBody = {
  id: "message-1",
  subject: "Urgent password reset",
  sender: "Security Desk <desk@example.test>",
  dateReceived: "2026-10-29T09:00:00.000Z",
  body: "Verify your password at http://192.0.2.44/login immediately.",
  bodyTruncated: false,
  bodyAvailable: true,
  bodyEncodingIncomplete: false,
  bodyIsHtml: false,
};

function nativeMailbox(): GmailMailboxPort {
  return {
    status: vi.fn(async () => ({ configured: true, connected: true, accountEmail: "person@example.test", revision: 1 })),
    connect: vi.fn(async () => ({ configured: true, connected: true, accountEmail: "person@example.test", revision: 1 })),
    cancelConnect: vi.fn(async () => undefined),
    disconnect: vi.fn(async () => undefined),
    listRecent: vi.fn(async () => ({ totalInboxMessages: 1, messages: [WARNING] })),
    readMessage: vi.fn(async () => WARNING),
    scanRecent: vi.fn(async () => ({ totalInboxMessages: 34, messages: [WARNING] })),
  };
}

describe("GmailBackgroundReviewControl", () => {
  afterEach(cleanup);

  it("does not read the mailbox until enabled, then shows bounded local indicators and clears on opt-out", async () => {
    const native = nativeMailbox();
    const context = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: stubGate(true), scanState: { kind: "idle", last: null } });
    const updateSettings = vi.fn();
    const onReviewMessage = vi.fn();
    render(
      <AppContext.Provider value={{ ...context, settings: { ...DEFAULT_SETTINGS, onboarded: true }, updateSettings }}>
        <GmailAssistantProvider coordinator={new GmailMailboxCoordinator(native)}>
          <GmailBackgroundReviewControl onReviewMessage={onReviewMessage} />
        </GmailAssistantProvider>
      </AppContext.Provider>,
    );

    expect((screen.getByRole("checkbox", { name: "Review recent inbox messages automatically" }) as HTMLInputElement).checked).toBe(false);
    expect(native.status).not.toHaveBeenCalled();
    expect(native.scanRecent).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("checkbox", { name: "Review recent inbox messages automatically" }));
    await screen.findByText(/1 recent message checked at/);
    expect(native.scanRecent).toHaveBeenCalledTimes(1);
    expect(native.scanRecent).toHaveBeenCalledWith(10);
    expect(updateSettings).toHaveBeenCalledWith({ assistant: { automaticBriefings: true, automaticEmailReview: true } });
    expect(screen.getByText("Urgent password reset")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Review message: Urgent password reset" }));
    expect(onReviewMessage).toHaveBeenCalledWith(WARNING.id);
    expect(native.readMessage).not.toHaveBeenCalled();
    expect(screen.getByText(/IP address/i)).toBeTruthy();
    expect(screen.getByText(/Older messages, spam, trash, and attachments are not checked/)).toBeTruthy();
    const privacy = screen.getByText("Privacy and coverage").closest("details");
    expect(privacy?.open).toBe(false);
    fireEvent.click(screen.getByText("Privacy and coverage"));
    expect(screen.getByText(/Scheduled checks run every 15 minutes.*Enabling review, connecting or changing accounts, and Check now can also start a check immediately/)).toBeTruthy();
    expect(screen.getByText(/Message bodies are processed locally and discarded/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("/login");
    expect(document.body.textContent).not.toContain(WARNING.body);

    fireEvent.click(screen.getByRole("checkbox", { name: "Review recent inbox messages automatically" }));
    await waitFor(() => expect(screen.queryByText("Urgent password reset")).toBeNull());
    expect(screen.getByText("Automatic inbox review is off.")).toBeTruthy();
  });

  it("announces mailbox errors and explains when the account is disconnected", async () => {
    const native = nativeMailbox();
    vi.mocked(native.status).mockResolvedValueOnce({ configured: true, connected: false, accountEmail: null, revision: 2 });
    const context = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: stubGate(true), scanState: { kind: "idle", last: null }, settings: { ...DEFAULT_SETTINGS, onboarded: true, assistant: { automaticBriefings: true, automaticEmailReview: true } } });
    render(
      <AppContext.Provider value={context}>
        <GmailAssistantProvider coordinator={new GmailMailboxCoordinator(native)}>
          <GmailBackgroundReviewControl />
        </GmailAssistantProvider>
      </AppContext.Provider>,
    );
    await screen.findByText("Gmail is disconnected. Automatic inbox review is paused.");
    expect(native.scanRecent).not.toHaveBeenCalled();
    expect(screen.getAllByRole("status").at(-1)?.textContent).toContain("Gmail is disconnected");
  });
});
