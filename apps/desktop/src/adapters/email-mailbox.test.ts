import { describe, expect, it, vi } from "vitest";
import { DemoGmailMailbox, GmailMailboxCoordinator, type GmailMailboxPort } from "./email-mailbox";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function port(overrides: Partial<GmailMailboxPort> = {}): GmailMailboxPort {
  return {
    status: vi.fn().mockResolvedValue({ configured: true, connected: true, accountEmail: null, revision: 0 }),
    connect: vi.fn().mockResolvedValue({ configured: true, connected: true, accountEmail: null, revision: 0 }),
    cancelConnect: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn().mockResolvedValue(undefined),
    listRecent: vi.fn().mockResolvedValue({ totalInboxMessages: 0, messages: [] }),
    readMessage: vi.fn().mockRejectedValue(new Error("unused")),
    scanRecent: vi.fn().mockResolvedValue({ totalInboxMessages: 0, messages: [] }),
    ...overrides,
  };
}

describe("GmailMailboxCoordinator", () => {
  it("shares one in-flight scan and status request", async () => {
    const scan = deferred<{ totalInboxMessages: number; messages: [] }>();
    const status = deferred<{ configured: true; connected: true; accountEmail: null; revision: 0 }>();
    const mailbox = port({ scanRecent: vi.fn(() => scan.promise), status: vi.fn(() => status.promise) });
    const coordinator = new GmailMailboxCoordinator(mailbox);

    const firstScan = coordinator.scanRecent(10);
    const secondScan = coordinator.scanRecent(10);
    const firstStatus = coordinator.status();
    const secondStatus = coordinator.status();
    await Promise.resolve();
    expect(firstScan).toBe(secondScan);
    expect(firstStatus).toBe(secondStatus);
    expect(mailbox.scanRecent).toHaveBeenCalledTimes(1);
    expect(mailbox.status).toHaveBeenCalledTimes(1);

    scan.resolve({ totalInboxMessages: 0, messages: [] });
    status.resolve({ configured: true, connected: true, accountEmail: null, revision: 0 });
    await Promise.all([firstScan, firstStatus]);
  });

  it("serializes list and selected reads behind an active batch scan", async () => {
    const scan = deferred<{ totalInboxMessages: number; messages: [] }>();
    const sequence: string[] = [];
    const mailbox = port({
      scanRecent: vi.fn(() => { sequence.push("scan"); return scan.promise; }),
      listRecent: vi.fn(async () => { sequence.push("list"); return { totalInboxMessages: 0, messages: [] }; }),
      readMessage: vi.fn(async () => { sequence.push("read"); throw new Error("done"); }),
    });
    const coordinator = new GmailMailboxCoordinator(mailbox);

    const batch = coordinator.scanRecent(10);
    const list = coordinator.listRecent(10);
    const read = coordinator.readMessage("id");
    await Promise.resolve();
    expect(sequence).toEqual(["scan"]);
    scan.resolve({ totalInboxMessages: 0, messages: [] });
    await batch;
    await list;
    await expect(read).rejects.toThrow("done");
    expect(sequence).toEqual(["scan", "list", "read"]);
  });

  it("lets OAuth cancellation bypass the serialized mailbox queue", async () => {
    const connection = deferred<{ configured: true; connected: true; accountEmail: null; revision: 0 }>();
    const cancelConnect = vi.fn(async () => undefined);
    const mailbox = port({ connect: vi.fn(() => connection.promise), cancelConnect });
    const coordinator = new GmailMailboxCoordinator(mailbox);
    const connecting = coordinator.connect();
    await Promise.resolve();
    expect(mailbox.connect).toHaveBeenCalledOnce();
    await coordinator.cancelConnect();
    expect(cancelConnect).toHaveBeenCalledOnce();
    connection.resolve({ configured: true, connected: true, accountEmail: null, revision: 0 });
    await connecting;
  });

  it("lets review cancellation bypass the queue and clears scan coalescing", async () => {
    const scan = deferred<{ totalInboxMessages: number; messages: [] }>();
    const scanRecent = vi.fn(() => scan.promise);
    const cancelReview = vi.fn(async () => undefined);
    const mailbox = port({ scanRecent, cancelReview });
    const coordinator = new GmailMailboxCoordinator(mailbox);

    const first = coordinator.scanRecent(10);
    await Promise.resolve();
    expect(scanRecent).toHaveBeenCalledTimes(1);
    await coordinator.cancelReview();
    expect(cancelReview).toHaveBeenCalledOnce();
    const second = coordinator.scanRecent(10);
    expect(second).not.toBe(first);
    scan.resolve({ totalInboxMessages: 0, messages: [] });
    await Promise.all([first, second]);
    expect(scanRecent).toHaveBeenCalledTimes(2);
  });

  it("rejects a queued scan when review is cancelled behind an active manual read", async () => {
    const read = deferred<Awaited<ReturnType<GmailMailboxPort["readMessage"]>>>();
    const scanRecent = vi.fn().mockResolvedValue({ totalInboxMessages: 0, messages: [] });
    const cancelReview = vi.fn(async () => undefined);
    const mailbox = port({ readMessage: vi.fn(() => read.promise), scanRecent, cancelReview });
    const coordinator = new GmailMailboxCoordinator(mailbox);

    const activeRead = coordinator.readMessage("selected-id");
    await Promise.resolve();
    expect(mailbox.readMessage).toHaveBeenCalledOnce();
    const queuedScan = coordinator.scanRecent(10);
    await coordinator.cancelReview();
    expect(cancelReview).toHaveBeenCalledOnce();

    read.resolve({
      id: "selected-id", subject: "", sender: "", dateReceived: "", body: "",
      bodyTruncated: false, bodyAvailable: true, bodyEncodingIncomplete: false, bodyIsHtml: false,
    });
    await activeRead;
    await expect(queuedScan).rejects.toThrow("gmail_review_cancelled");
    expect(scanRecent).not.toHaveBeenCalled();
  });

  it("disconnects out of band, rejects queued reads, and holds new reads until the old request settles", async () => {
    const scan = deferred<{ totalInboxMessages: number; messages: [] }>();
    const sequence: string[] = [];
    const mailbox = port({
      scanRecent: vi.fn(() => { sequence.push("scan"); return scan.promise; }),
      listRecent: vi.fn(async () => { sequence.push("list"); return { totalInboxMessages: 0, messages: [] }; }),
      cancelReview: vi.fn(async () => { sequence.push("cancel"); }),
      disconnect: vi.fn(async () => { sequence.push("disconnect"); }),
    });
    const coordinator = new GmailMailboxCoordinator(mailbox);
    const active = coordinator.scanRecent(10);
    const staleQueued = coordinator.listRecent(10);
    await Promise.resolve();

    await coordinator.disconnect();
    expect(sequence).toEqual(["scan", "cancel", "disconnect"]);
    const fresh = coordinator.listRecent(10);
    expect(sequence).toEqual(["scan", "cancel", "disconnect"]);

    scan.resolve({ totalInboxMessages: 0, messages: [] });
    await active;
    await expect(staleQueued).rejects.toThrow("gmail_review_cancelled");
    await fresh;
    expect(sequence).toEqual(["scan", "cancel", "disconnect", "list"]);
  });

  it("does not reuse a status request that was in flight when disconnect started", async () => {
    const status = deferred<{ configured: true; connected: true; accountEmail: null; revision: 0 }>();
    const statusRequest = vi.fn().mockImplementationOnce(() => status.promise)
      .mockResolvedValue({ configured: true as const, connected: true as const, accountEmail: null, revision: 0 as const });
    const mailbox = port({ status: statusRequest });
    const coordinator = new GmailMailboxCoordinator(mailbox);
    const stale = coordinator.status();
    await coordinator.disconnect();
    const fresh = coordinator.status();
    expect(mailbox.status).toHaveBeenCalledTimes(2);
    status.resolve({ configured: true, connected: true, accountEmail: null, revision: 0 });
    await Promise.all([stale, fresh]);
  });

  it("does not wait for the cancellation bridge before completing credential disconnect", async () => {
    const cancellation = deferred<void>();
    const disconnect = vi.fn(async () => undefined);
    const coordinator = new GmailMailboxCoordinator(port({ cancelReview: vi.fn(() => cancellation.promise), disconnect }));
    await coordinator.disconnect();
    expect(disconnect).toHaveBeenCalledOnce();
    cancellation.resolve();
  });
});

describe("DemoGmailMailbox call audit", () => {
  it("records mailbox operation kinds without message, account or body data", async () => {
    window.__talosDemoCalls = [];
    const mailbox = new DemoGmailMailbox();
    await mailbox.listRecent(10);
    await mailbox.readMessage("101");
    await mailbox.scanRecent(10);
    await mailbox.cancelReview();
    expect(window.__talosDemoCalls?.map(call => call.kind)).toEqual([
      "gmailListRecent", "gmailReadMessage", "gmailScanRecent", "gmailCancelReview",
    ]);
    expect(JSON.stringify(window.__talosDemoCalls)).not.toMatch(/101|example\.test|password|192\.0\.2/);
    expect(window.__talosDemoCalls?.every(call => call.arg === undefined && call.prompt === undefined)).toBe(true);
  });
});
