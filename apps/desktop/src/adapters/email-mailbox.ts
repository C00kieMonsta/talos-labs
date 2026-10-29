import { invoke, isTauri } from "@tauri-apps/api/core";
import { recordDemoCall } from "./demo-shared";

export interface GmailConnectionStatus {
  readonly configured: boolean;
  readonly connected: boolean;
  readonly accountEmail: string | null;
  readonly revision: number;
}

export interface MailMessageSummary {
  readonly id: string;
  readonly subject: string;
  readonly sender: string;
  readonly dateReceived: string;
}

export interface MailMessageBody extends MailMessageSummary {
  readonly body: string;
  readonly bodyTruncated: boolean;
  readonly bodyAvailable: boolean;
  readonly bodyEncodingIncomplete: boolean;
  readonly bodyIsHtml: boolean;
}

export interface MailboxSnapshot {
  readonly totalInboxMessages: number;
  readonly messages: readonly MailMessageSummary[];
}

export interface MailboxScan {
  readonly totalInboxMessages: number;
  readonly messages: readonly MailMessageBody[];
}

export interface GmailMailboxPort {
  status(): Promise<GmailConnectionStatus>;
  connect(): Promise<GmailConnectionStatus>;
  cancelConnect(): Promise<void>;
  /** Cooperatively stops Gmail review work after any current HTTP request returns. */
  cancelReview?(): Promise<void>;
  disconnect(): Promise<void>;
  listRecent(limit: number): Promise<MailboxSnapshot>;
  readMessage(messageId: string): Promise<MailMessageBody>;
  scanRecent(limit: number): Promise<MailboxScan>;
}

/** Serializes mailbox reads shared by the interactive review and background review. */
export class GmailMailboxCoordinator implements GmailMailboxPort {
  private tail: Promise<void> = Promise.resolve();
  private queueGeneration = 0;
  private statusPending: Promise<GmailConnectionStatus> | null = null;
  private scanPending: { limit: number; promise: Promise<MailboxScan> } | null = null;

  constructor(private readonly mailbox: GmailMailboxPort) {}

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const generation = this.queueGeneration;
    const run = () => {
      if (generation !== this.queueGeneration) throw new Error("gmail_review_cancelled");
      return task();
    };
    const result = this.tail.then(run, run);
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }

  status(): Promise<GmailConnectionStatus> {
    if (this.statusPending) return this.statusPending;
    const result = this.mailbox.status();
    this.statusPending = result;
    void result.then(() => { if (this.statusPending === result) this.statusPending = null; }, () => { if (this.statusPending === result) this.statusPending = null; });
    return result;
  }

  connect(): Promise<GmailConnectionStatus> {
    this.statusPending = null;
    return this.enqueue(() => this.mailbox.connect());
  }

  /** Cancels only the OAuth loopback wait. It bypasses the mailbox read queue. */
  cancelConnect(): Promise<void> {
    return this.mailbox.cancelConnect();
  }

  /** Cancels review work without waiting for the serialized read queue. */
  async cancelReview(): Promise<void> {
    this.queueGeneration += 1;
    this.scanPending = null;
    await this.mailbox.cancelReview?.();
  }

  disconnect(): Promise<void> {
    this.queueGeneration += 1;
    this.statusPending = null;
    this.scanPending = null;
    const previousQueue = this.tail;
    // Native cancellation and disconnect bypass the read queue. New reads wait for
    // disconnect, while work queued before this call is rejected by its generation.
    const operation = (async () => {
      // Start cancellation before disconnect, but do not make credential cleanup
      // wait on its bridge response. Native disconnect also retires review work.
      void this.mailbox.cancelReview?.().catch(() => undefined);
      await this.mailbox.disconnect();
    })();
    // Do not start fresh reads beside an old in-flight native request. Old queued
    // tasks are generation-rejected once that request settles.
    this.tail = Promise.all([previousQueue, operation]).then(() => undefined, () => undefined);
    return operation;
  }

  listRecent(limit: number): Promise<MailboxSnapshot> {
    return this.enqueue(() => this.mailbox.listRecent(limit));
  }

  readMessage(messageId: string): Promise<MailMessageBody> {
    return this.enqueue(() => this.mailbox.readMessage(messageId));
  }

  scanRecent(limit: number): Promise<MailboxScan> {
    if (this.scanPending?.limit === limit) return this.scanPending.promise;
    const promise = this.enqueue(() => this.mailbox.scanRecent(limit));
    this.scanPending = { limit, promise };
    void promise.then(() => { if (this.scanPending?.promise === promise) this.scanPending = null; }, () => { if (this.scanPending?.promise === promise) this.scanPending = null; });
    return promise;
  }
}

export class TauriGmailMailbox implements GmailMailboxPort {
  async status(): Promise<GmailConnectionStatus> {
    if (!isTauri()) return { configured: false, connected: false, accountEmail: null, revision: 0 };
    return invoke("gmail_connection_status");
  }

  async connect(): Promise<GmailConnectionStatus> {
    if (!isTauri()) throw new Error("gmail_unavailable");
    return invoke("gmail_connect");
  }

  async cancelConnect(): Promise<void> {
    if (!isTauri()) throw new Error("gmail_unavailable");
    await invoke("gmail_cancel_connect");
  }

  async cancelReview(): Promise<void> {
    if (!isTauri()) throw new Error("gmail_unavailable");
    await invoke("gmail_cancel_review");
  }

  async disconnect(): Promise<void> {
    if (!isTauri()) throw new Error("gmail_unavailable");
    return invoke("gmail_disconnect");
  }

  async listRecent(limit: number): Promise<MailboxSnapshot> {
    if (!isTauri()) throw new Error("gmail_unavailable");
    return invoke("gmail_list_recent", { limit });
  }

  async readMessage(messageId: string): Promise<MailMessageBody> {
    if (!isTauri()) throw new Error("gmail_unavailable");
    return invoke("gmail_read_message", { messageId });
  }

  async scanRecent(limit: number): Promise<MailboxScan> {
    if (!isTauri()) throw new Error("gmail_unavailable");
    return invoke("gmail_scan_recent", { limit });
  }
}

/** Fixture-only mailbox. It returns no account data and never calls Tauri. */
export class DemoGmailMailbox implements GmailMailboxPort {
  async status(): Promise<GmailConnectionStatus> {
    return { configured: true, connected: true, accountEmail: "demo@example.test", revision: 0 };
  }

  async connect(): Promise<GmailConnectionStatus> { return this.status(); }
  async cancelConnect(): Promise<void> { /* no demo OAuth session */ }
  async cancelReview(): Promise<void> { recordDemoCall({ kind: "gmailCancelReview" }); }
  async disconnect(): Promise<void> { /* demo state is fixture-only */ }

  async listRecent(limit: number): Promise<MailboxSnapshot> {
    recordDemoCall({ kind: "gmailListRecent" });
    const messages = DEMO_MESSAGES.slice(0, Math.min(limit, 10)).map(({ body: _body, bodyTruncated: _truncated, ...metadata }) => metadata);
    return { totalInboxMessages: 12, messages };
  }

  async readMessage(messageId: string): Promise<MailMessageBody> {
    recordDemoCall({ kind: "gmailReadMessage" });
    const result = DEMO_MESSAGES.find((message) => message.id === messageId);
    if (result === undefined) throw new Error("message_not_found");
    return result;
  }

  async scanRecent(limit: number): Promise<MailboxScan> {
    recordDemoCall({ kind: "gmailScanRecent" });
    return { totalInboxMessages: 12, messages: DEMO_MESSAGES.slice(0, Math.min(limit, 10)) };
  }
}

export const DEFAULT_GMAIL_MAILBOX: GmailMailboxPort = import.meta.env.VITE_TALOS_DEMO === "1"
  ? new DemoGmailMailbox()
  : new TauriGmailMailbox();
export const DEFAULT_GMAIL_COORDINATOR = new GmailMailboxCoordinator(DEFAULT_GMAIL_MAILBOX);

const DEMO_MESSAGES: readonly MailMessageBody[] = [
  {
    id: "101",
    subject: "Your account will be suspended today",
    sender: "Account Desk <help@example.test>",
    dateReceived: "2026-10-29T09:30:00.000Z",
    body: "Your account will be suspended today. Verify your password at http://192.0.2.10/login immediately.",
    bodyTruncated: false,
    bodyAvailable: true,
    bodyEncodingIncomplete: false,
    bodyIsHtml: false,
  },
  {
    id: "102",
    subject: "Project notes",
    sender: "Colleague <colleague@example.test>",
    dateReceived: "2026-10-29T08:15:00.000Z",
    body: "Here are the notes from the project meeting. No action is needed.",
    bodyTruncated: false,
    bodyAvailable: true,
    bodyEncodingIncomplete: false,
    bodyIsHtml: false,
  },
  {
    id: "103",
    subject: "HTML-only link review fixture",
    sender: "Fixture Desk <security@example.test>",
    dateReceived: "2026-10-29T07:00:00.000Z",
    body: '<!doctype html><html><head><meta http-equiv="refresh" content="0;url=https://html-fixture.invalid/refresh"><link rel="stylesheet" href="https://html-fixture.invalid/style.css"></head><body><p>Verify your account by visiting <a href="http://192.0.2.44/check">this page</a>.</p><img src="https://html-fixture.invalid/image.png" srcset="https://html-fixture.invalid/small.png 1x, https://html-fixture.invalid/large.png 2x"><iframe src="https://html-fixture.invalid/frame"></iframe><video poster="https://html-fixture.invalid/poster.jpg"><source src="https://html-fixture.invalid/video.mp4"></video><audio><source src="https://html-fixture.invalid/audio.mp3"></audio><object data="https://html-fixture.invalid/object.bin"></object><svg><use href="https://html-fixture.invalid/sprite.svg#shape"></use></svg><script>throw new Error("must remain inert")</script><p><a href="https://example.test/login">Sign in</p></body></html>',
    bodyTruncated: false,
    bodyAvailable: true,
    bodyEncodingIncomplete: false,
    bodyIsHtml: true,
  },
];
