import { afterEach, describe, expect, it, vi } from "vitest";
import type { GmailMailboxPort, MailboxScan, MailMessageBody } from "../adapters/email-mailbox";
import { GmailMailboxCoordinator } from "../adapters/email-mailbox";
import { GmailBackgroundReviewController, GMAIL_REVIEW_INTERVAL_MS } from "./gmail-background-review";

const ALARM: MailMessageBody = {
  id: "msg-1",
  subject: "Urgent password reset",
  sender: "Security Desk <desk@example.test>",
  dateReceived: "2026-10-29T09:00:00.000Z",
  body: "Urgent: verify your password at http://192.0.2.44/login immediately.",
  bodyTruncated: false,
  bodyAvailable: true,
  bodyEncodingIncomplete: false,
  bodyIsHtml: false,
};

const CLEAN: MailMessageBody = {
  ...ALARM,
  id: "msg-2",
  subject: "Meeting notes",
  sender: "Colleague <colleague@example.test>",
  body: "Here are the notes from this morning. No action is needed.",
};

function mailbox(overrides: Partial<GmailMailboxPort> = {}) {
  return {
    status: vi.fn(async () => ({ configured: true, connected: true, accountEmail: "one@example.test", revision: 1 })),
    connect: vi.fn(async () => ({ configured: true, connected: true, accountEmail: "one@example.test", revision: 1 })),
    cancelConnect: vi.fn(async () => undefined),
    disconnect: vi.fn(async () => undefined),
    listRecent: vi.fn(async () => ({ totalInboxMessages: 2, messages: [ALARM, CLEAN] })),
    readMessage: vi.fn(async () => ALARM),
    scanRecent: vi.fn(async () => ({ totalInboxMessages: 12, messages: [ALARM, CLEAN] })),
    ...overrides,
  } satisfies GmailMailboxPort;
}

afterEach(() => vi.useRealTimers());

describe("GmailBackgroundReviewController", () => {
  it("is off by default and stores only bounded header metadata and detector labels in memory", async () => {
    const native = mailbox();
    const persist = vi.fn();
    const controller = new GmailBackgroundReviewController({ coordinator: new GmailMailboxCoordinator(native), onEnabledChange: persist, now: () => new Date("2026-10-29T10:00:00.000Z") });
    expect(controller.getSnapshot()).toMatchObject({ enabled: false, phase: "off", notices: [] });
    controller.start();
    expect(native.status).not.toHaveBeenCalled();
    expect(native.scanRecent).not.toHaveBeenCalled();

    controller.setEnabled(true);
    await controller.refreshNow();
    expect(persist).toHaveBeenCalledExactlyOnceWith(true);
    expect(native.scanRecent).toHaveBeenCalledExactlyOnceWith(10);
    const snapshot = controller.getSnapshot();
    expect(snapshot).toMatchObject({ enabled: true, phase: "ready", reviewedCount: 2, totalInboxMessages: 12, truncatedCount: 0, lastCheckedAt: "2026-10-29T10:00:00.000Z" });
    expect(snapshot.notices).toHaveLength(1);
    expect(snapshot.notices[0]).toMatchObject({ id: "msg-1", subject: "Urgent password reset", sender: "Security Desk <desk@example.test>", indicators: expect.arrayContaining([expect.objectContaining({ code: "literal_ip_host" })]) });
    const stored = JSON.stringify(snapshot);
    expect(stored).not.toContain(ALARM.body);
    expect(stored).not.toContain("/login");
    expect(stored).not.toContain("evidence");
    expect(snapshot.notices[0]).not.toHaveProperty("body");
    expect(snapshot.notices[0]?.indicators[0]).not.toHaveProperty("evidence");
    controller.stop();
  });

  it("runs on start only after opt-in, scans at most ten rows every fifteen minutes, and stops when disabled", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-29T10:00:00.000Z"));
    const rows = Array.from({ length: 12 }, (_, index) => ({ ...ALARM, id: `msg-${index}` }));
    const native = mailbox({ scanRecent: vi.fn(async limit => ({ totalInboxMessages: 25, messages: rows.slice(0, limit + 2) })) });
    const controller = new GmailBackgroundReviewController({ coordinator: new GmailMailboxCoordinator(native), enabled: true, now: () => new Date(Date.now()) });
    controller.start();
    await controller.refreshNow();
    expect(native.scanRecent).toHaveBeenCalledTimes(1);
    expect(native.scanRecent).toHaveBeenCalledWith(10);
    expect(controller.getSnapshot().reviewedCount).toBe(10);
    await vi.advanceTimersByTimeAsync(GMAIL_REVIEW_INTERVAL_MS - 1);
    expect(native.scanRecent).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await Promise.resolve();
    expect(native.scanRecent).toHaveBeenCalledTimes(2);
    controller.setEnabled(false);
    expect(controller.getSnapshot()).toMatchObject({ enabled: false, phase: "off", notices: [], lastCheckedAt: null, reviewedCount: null });
    await vi.advanceTimersByTimeAsync(GMAIL_REVIEW_INTERVAL_MS * 2);
    expect(native.scanRecent).toHaveBeenCalledTimes(2);
    controller.stop();
  });

  it("requests cooperative cancellation when automatic review is turned off", async () => {
    let rejectScan!: (error: Error) => void;
    const cancelReview = vi.fn(async () => undefined);
    const scanRecent = vi.fn((): Promise<MailboxScan> => new Promise((_resolve, reject) => { rejectScan = reject; }));
    const native = mailbox({ scanRecent, cancelReview });
    const controller = new GmailBackgroundReviewController({ coordinator: new GmailMailboxCoordinator(native) });
    controller.setEnabled(true);
    const refresh = controller.refreshNow();
    await vi.waitFor(() => expect(scanRecent).toHaveBeenCalledOnce());

    controller.setEnabled(false);
    expect(cancelReview).toHaveBeenCalledOnce();
    expect(controller.getSnapshot()).toMatchObject({ enabled: false, phase: "off", notices: [], error: null });
    rejectScan(new Error("gmail_review_cancelled"));
    await refresh;
    expect(controller.getSnapshot()).toMatchObject({ enabled: false, phase: "off", notices: [], error: null });
  });

  it("retires and clears an active scan on stop, then resumes only after it settles", async () => {
    let finishFirst!: (value: MailboxScan) => void;
    let finishSecond!: (value: MailboxScan) => void;
    const cancelReview = vi.fn(async () => undefined);
    const scanRecent = vi.fn()
      .mockImplementationOnce(() => new Promise<MailboxScan>(resolve => { finishFirst = resolve; }))
      .mockImplementationOnce(() => new Promise<MailboxScan>(resolve => { finishSecond = resolve; }));
    const native = mailbox({ scanRecent, cancelReview });
    const controller = new GmailBackgroundReviewController({ coordinator: new GmailMailboxCoordinator(native), enabled: true });

    controller.start();
    await vi.waitFor(() => expect(scanRecent).toHaveBeenCalledOnce());
    controller.stop();
    expect(cancelReview).toHaveBeenCalledOnce();
    expect(controller.getSnapshot()).toMatchObject({ phase: "idle", notices: [], lastCheckedAt: null, reviewedCount: null });

    controller.start();
    await Promise.resolve();
    expect(scanRecent).toHaveBeenCalledOnce();
    finishFirst({ totalInboxMessages: 1, messages: [ALARM] });
    await vi.waitFor(() => expect(scanRecent).toHaveBeenCalledTimes(2));
    expect(controller.getSnapshot()).toMatchObject({ phase: "checking", notices: [], lastCheckedAt: null });

    finishSecond({ totalInboxMessages: 1, messages: [CLEAN] });
    await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({ phase: "ready", notices: [] }));
    controller.stop();
    expect(cancelReview).toHaveBeenCalledOnce();
  });

  it("clears findings immediately on disconnect and account revision change", async () => {
    let connection = { configured: true, connected: true, accountEmail: null as string | null, revision: 1 };
    const native = mailbox({ status: vi.fn(async () => connection) });
    const controller = new GmailBackgroundReviewController({ coordinator: new GmailMailboxCoordinator(native), enabled: true });
    controller.start();
    await controller.refreshNow();
    expect(controller.getSnapshot().notices).toHaveLength(1);
    connection = { ...connection, revision: 2 };
    controller.observeConnection(connection);
    expect(controller.getSnapshot()).toMatchObject({ notices: [], lastCheckedAt: null, phase: "checking" });
    await controller.refreshNow();
    expect(controller.getSnapshot().notices).toHaveLength(1);
    controller.observeConnection({ configured: true, connected: false, accountEmail: null, revision: 3 });
    expect(controller.getSnapshot()).toMatchObject({ notices: [], lastCheckedAt: null, phase: "disconnected" });
    controller.stop();
  });

  it("shows a generic failure and retains only the last successful bounded result", async () => {
    const scanRecent = vi.fn(async () => ({ totalInboxMessages: 12, messages: [ALARM, CLEAN] }));
    const native = mailbox({ scanRecent });
    const coordinator = new GmailMailboxCoordinator(native);
    const controller = new GmailBackgroundReviewController({ coordinator });
    controller.setEnabled(true);
    await controller.refreshNow();
    scanRecent.mockRejectedValueOnce(new Error("gmail_unavailable: private inbox text"));
    await controller.refreshNow();
    expect(controller.getSnapshot()).toMatchObject({ phase: "error", error: "Talos could not check recent inbox messages. Try again later.", notices: [{ id: "msg-1" }] });
    expect(JSON.stringify(controller.getSnapshot())).not.toContain("private inbox text");
  });

  it("clears prior notices when a mailbox read reports that Gmail needs sign-in", async () => {
    const scanRecent = vi.fn(async () => ({ totalInboxMessages: 12, messages: [ALARM, CLEAN] }));
    const controller = new GmailBackgroundReviewController({ coordinator: new GmailMailboxCoordinator(mailbox({ scanRecent })) });
    controller.setEnabled(true);
    await controller.refreshNow();
    expect(controller.getSnapshot().notices).toHaveLength(1);
    scanRecent.mockRejectedValueOnce(new Error("gmail_needs_sign_in"));
    await controller.refreshNow();
    expect(controller.getSnapshot()).toMatchObject({ phase: "disconnected", notices: [], lastCheckedAt: null, error: "Gmail needs you to connect again. Automatic review is paused." });
  });

  it("counts HTML that the local normalizer truncates even when the native body was complete", async () => {
    const longHtml: MailMessageBody = {
      ...ALARM,
      id: "html-truncated",
      subject: "HTML body",
      body: `<p>${"ordinary text ".repeat(1_500)}</p><a href="http://192.0.2.55/login">continue</a>`,
      bodyIsHtml: true,
      bodyTruncated: false,
    };
    const controller = new GmailBackgroundReviewController({
      coordinator: new GmailMailboxCoordinator(mailbox({ scanRecent: vi.fn(async () => ({ totalInboxMessages: 1, messages: [longHtml] })) })),
    });
    controller.setEnabled(true);
    await controller.refreshNow();
    expect(controller.getSnapshot()).toMatchObject({ reviewedCount: 1, truncatedCount: 1, notices: [expect.objectContaining({ id: "html-truncated" })] });
  });

  it("checks decoded message text despite MIME-looking content and counts the native decoding gap", async () => {
    const partiallyDecoded: MailMessageBody = {
      ...ALARM,
      id: "partial-decoded",
      body: "Content-Transfer-Encoding: base64\n\nPlease verify your password at http://192.0.2.5/login",
      bodyEncodingIncomplete: true,
    };
    const controller = new GmailBackgroundReviewController({
      coordinator: new GmailMailboxCoordinator(mailbox({ scanRecent: vi.fn(async () => ({ totalInboxMessages: 1, messages: [partiallyDecoded] })) })),
    });
    controller.setEnabled(true);
    await controller.refreshNow();
    expect(controller.getSnapshot()).toMatchObject({
      reviewedCount: 1,
      truncatedCount: 1,
      notices: [{ id: "partial-decoded", indicators: expect.arrayContaining([
        expect.objectContaining({ code: "literal_ip_host" }),
        expect.objectContaining({ code: "credential_request" }),
      ]) }],
    });
  });

  it("coalesces simultaneous background refreshes and manual scans through the shared coordinator", async () => {
    let finish!: (value: Awaited<ReturnType<GmailMailboxPort["scanRecent"]>>) => void;
    const scanRecent = vi.fn(() => new Promise<Awaited<ReturnType<GmailMailboxPort["scanRecent"]>>>(resolve => { finish = resolve; }));
    const native = mailbox({ scanRecent });
    const coordinator = new GmailMailboxCoordinator(native);
    const controller = new GmailBackgroundReviewController({ coordinator, enabled: true });
    const first = controller.refreshNow();
    const manual = coordinator.scanRecent(10);
    const second = controller.refreshNow();
    await vi.waitFor(() => expect(scanRecent).toHaveBeenCalledTimes(1));
    expect(scanRecent).toHaveBeenCalledExactlyOnceWith(10);
    finish({ totalInboxMessages: 1, messages: [ALARM] });
    await Promise.all([first, manual, second]);
    expect(controller.getSnapshot().notices).toHaveLength(1);
    expect(scanRecent).toHaveBeenCalledTimes(1);
  });
});

