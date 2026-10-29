import { assessEmail } from "@talos/core";
import type { EmailIndicator } from "@talos/core";
import type { GmailConnectionStatus, GmailMailboxCoordinator, MailMessageBody } from "../adapters/email-mailbox";
import { DEFAULT_GMAIL_COORDINATOR } from "../adapters/email-mailbox";
import { prepareMessageForLocalReview } from "../adapters/email-review-text";

export const GMAIL_REVIEW_LIMIT = 10;
export const GMAIL_REVIEW_INTERVAL_MS = 15 * 60 * 1000;

export type GmailBackgroundReviewPhase = "off" | "idle" | "checking" | "ready" | "disconnected" | "error";

export interface GmailBackgroundIndicator {
  readonly code: string;
  readonly title: string;
}

/** This contains bounded headers and detector labels only. Message bodies and evidence snippets are never retained. */
export interface GmailBackgroundNotice {
  readonly id: string;
  readonly subject: string;
  readonly sender: string;
  readonly dateReceived: string;
  readonly indicators: readonly GmailBackgroundIndicator[];
}

export interface GmailBackgroundReviewSnapshot {
  readonly enabled: boolean;
  readonly phase: GmailBackgroundReviewPhase;
  readonly lastAttemptAt: string | null;
  readonly lastCheckedAt: string | null;
  readonly reviewedCount: number | null;
  readonly totalInboxMessages: number | null;
  readonly truncatedCount: number | null;
  readonly notices: readonly GmailBackgroundNotice[];
  readonly error: string | null;
}

export interface GmailBackgroundReviewOptions {
  readonly coordinator?: GmailMailboxCoordinator;
  readonly enabled?: boolean;
  readonly onEnabledChange?: (enabled: boolean) => void;
  readonly now?: () => Date;
  readonly intervalMs?: number;
}

const EMPTY_NOTICES: readonly GmailBackgroundNotice[] = Object.freeze([]);

function initialSnapshot(enabled: boolean): GmailBackgroundReviewSnapshot {
  return Object.freeze({
    enabled,
    phase: enabled ? "idle" : "off",
    lastAttemptAt: null,
    lastCheckedAt: null,
    reviewedCount: null,
    totalInboxMessages: null,
    truncatedCount: null,
    notices: EMPTY_NOTICES,
    error: null,
  });
}

function boundedText(value: string, max = 240): string {
  return Array.from(value.replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ").replace(/\s+/gu, " ").trim()).slice(0, max).join("");
}

function reviewMessage(message: MailMessageBody): { notice: GmailBackgroundNotice | null; incomplete: boolean } {
  if (!message.bodyAvailable) return { notice: null, incomplete: true };
  const prepared = prepareMessageForLocalReview(message);
  const assessment = assessEmail(prepared.body, {
    source: "decoded_gmail",
    bodyEncodingIncomplete: message.bodyEncodingIncomplete,
  });
  if (assessment.indicators.length === 0) {
    return { notice: null, incomplete: prepared.bodyTruncated || assessment.gaps.length > 0 };
  }
  const indicators = assessment.indicators
    .slice(0, 12)
    .map((indicator: EmailIndicator) => Object.freeze({ code: boundedText(indicator.code, 64), title: boundedText(indicator.title, 120) }));
  return {
    notice: Object.freeze({
      id: boundedText(message.id, 160),
      subject: boundedText(message.subject, 200) || "(No subject)",
      sender: boundedText(message.sender, 200) || "Unknown sender",
      dateReceived: boundedText(message.dateReceived, 80),
      indicators: Object.freeze(indicators),
    }),
    incomplete: prepared.bodyTruncated || assessment.gaps.length > 0,
  };
}

function genericError(error: unknown): string {
  const code = typeof error === "string" ? error : error instanceof Error ? error.message : "";
  if (code === "gmail_not_connected" || code === "gmail_needs_sign_in") return "Gmail needs you to connect again. Automatic review is paused.";
  if (code === "gmail_not_configured" || code === "gmail_unavailable") return "Gmail automatic review is not available in this build.";
  return "Talos could not check recent inbox messages. Try again later.";
}

/** Opt-in, window-lifetime monitor. Only the enabled preference is persisted by the caller. */
export class GmailBackgroundReviewController {
  private snapshot: GmailBackgroundReviewSnapshot;
  private listeners = new Set<() => void>();
  private accountKey: string | null = null;
  private started = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private inFlight: Promise<GmailBackgroundReviewSnapshot> | null = null;
  private inFlightOwner: number | null = null;
  private activeScanOwner: number | null = null;
  private generation = 0;
  private readonly coordinator: GmailMailboxCoordinator;
  private readonly now: () => Date;
  private readonly onEnabledChange: (enabled: boolean) => void;
  private readonly intervalMs: number;

  constructor(options: GmailBackgroundReviewOptions = {}) {
    this.coordinator = options.coordinator ?? DEFAULT_GMAIL_COORDINATOR;
    this.now = options.now ?? (() => new Date());
    this.onEnabledChange = options.onEnabledChange ?? (() => undefined);
    this.intervalMs = options.intervalMs ?? GMAIL_REVIEW_INTERVAL_MS;
    this.snapshot = initialSnapshot(options.enabled ?? false);
  }

  readonly getSnapshot = (): GmailBackgroundReviewSnapshot => this.snapshot;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private publish(next: GmailBackgroundReviewSnapshot): void {
    this.snapshot = Object.freeze(next);
    this.listeners.forEach(listener => listener());
  }

  private clearResults(): Pick<GmailBackgroundReviewSnapshot, "lastCheckedAt" | "reviewedCount" | "totalInboxMessages" | "truncatedCount" | "notices"> {
    return { lastCheckedAt: null, reviewedCount: null, totalInboxMessages: null, truncatedCount: null, notices: EMPTY_NOTICES };
  }

  private clearTimer(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  private ensureTimer(): void {
    this.clearTimer();
    if (!this.started || !this.snapshot.enabled) return;
    this.timer = setInterval(() => { void this.refreshNow(); }, this.intervalMs);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    if (!this.snapshot.enabled) return;
    this.ensureTimer();
    void this.refreshNow();
  }

  stop(): void {
    this.started = false;
    this.clearTimer();
    this.generation += 1;
    this.accountKey = null;
    this.publish({
      ...this.snapshot,
      ...this.clearResults(),
      phase: this.snapshot.enabled ? "idle" : "off",
      error: null,
    });
    if (this.activeScanOwner !== null) void this.coordinator.cancelReview().catch(() => undefined);
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.snapshot.enabled) return;
    this.onEnabledChange(enabled);
    this.generation += 1;
    this.accountKey = null;
    if (!enabled) {
      this.clearTimer();
      this.publish({ ...initialSnapshot(false), phase: "off" });
      // Stop native scanning after its current HTTP request returns. The generation
      // change above also prevents a late result from becoming visible.
      void this.coordinator.cancelReview().catch(() => undefined);
      return;
    }
    this.publish(initialSnapshot(true));
    if (this.started) {
      this.ensureTimer();
      void this.refreshNow();
    }
  }

  /** Called by the interactive Gmail view so a manual disconnect or account switch clears notices at once. */
  observeConnection(status: GmailConnectionStatus): void {
    // The native bridge may intentionally omit the account address. Its opaque revision changes
    // when the connected account changes, so it is enough to invalidate prior in-memory results.
    const nextKey = status.connected ? String(status.revision) : null;
    const changed = this.accountKey !== null && nextKey !== this.accountKey;
    const reconnected = this.accountKey === null && nextKey !== null && this.snapshot.phase === "disconnected";
    this.accountKey = nextKey;
    if (nextKey === null) {
      this.generation += 1;
      this.publish({ ...this.snapshot, ...this.clearResults(), phase: this.snapshot.enabled ? "disconnected" : "off", error: null });
      return;
    }
    if (changed) {
      this.generation += 1;
      this.publish({ ...this.snapshot, ...this.clearResults(), phase: this.snapshot.enabled ? "idle" : "off", error: null });
    }
    if ((changed || reconnected) && this.started && this.snapshot.enabled) void this.refreshNow();
  }

  clearForDisconnect(): void {
    this.accountKey = null;
    this.generation += 1;
    this.publish({ ...this.snapshot, ...this.clearResults(), phase: this.snapshot.enabled ? "disconnected" : "off", error: null });
  }

  refreshNow(): Promise<GmailBackgroundReviewSnapshot> {
    if (!this.snapshot.enabled) return Promise.resolve(this.snapshot);
    if (this.inFlight !== null) {
      if (this.inFlightOwner === this.generation) return this.inFlight;
      const previous = this.inFlight;
      return previous.then(() => this.refreshNow());
    }
    const owner = this.generation;
    const attemptedAt = this.now().toISOString();
    this.publish({ ...this.snapshot, phase: "checking", lastAttemptAt: attemptedAt, error: null });
    const operation = this.runRefresh(owner);
    this.inFlight = operation;
    this.inFlightOwner = owner;
    void operation.finally(() => {
      if (this.inFlight === operation) {
        this.inFlight = null;
        this.inFlightOwner = null;
      }
    });
    return operation;
  }

  private async runRefresh(owner: number): Promise<GmailBackgroundReviewSnapshot> {
    try {
      const connection = await this.coordinator.status();
      if (!this.isCurrent(owner)) return this.snapshot;
      this.observeConnectionWithoutResume(connection);
      if (!connection.configured) {
        this.publish({ ...this.snapshot, phase: "error", error: "Gmail automatic review is not available in this build." });
        return this.snapshot;
      }
      if (!connection.connected) {
        this.publish({ ...this.snapshot, ...this.clearResults(), phase: "disconnected", error: null });
        return this.snapshot;
      }
      this.activeScanOwner = owner;
      let result: Awaited<ReturnType<GmailMailboxCoordinator["scanRecent"]>>;
      try {
        result = await this.coordinator.scanRecent(GMAIL_REVIEW_LIMIT);
      } finally {
        if (this.activeScanOwner === owner) this.activeScanOwner = null;
      }
      if (!this.isCurrent(owner)) return this.snapshot;
      const reviewed = result.messages.slice(0, GMAIL_REVIEW_LIMIT).map(reviewMessage);
      const notices = reviewed.flatMap(item => item.notice === null ? [] : [item.notice]);
      const checkedAt = this.now().toISOString();
      const next: GmailBackgroundReviewSnapshot = {
        ...this.snapshot,
        phase: "ready",
        lastCheckedAt: checkedAt,
        reviewedCount: Math.min(result.messages.length, GMAIL_REVIEW_LIMIT),
        totalInboxMessages: Math.max(0, Math.trunc(result.totalInboxMessages)),
        truncatedCount: reviewed.filter(item => item.incomplete).length,
        notices: Object.freeze(notices),
        error: null,
      };
      this.publish(next);
      return this.snapshot;
    } catch (error) {
      if (this.isCurrent(owner)) {
        const code = typeof error === "string" ? error : error instanceof Error ? error.message : "";
        if (code === "gmail_review_cancelled") {
          this.publish({ ...this.snapshot, phase: this.snapshot.enabled ? "idle" : "off", error: null });
        } else if (code === "gmail_not_connected" || code === "gmail_needs_sign_in") {
          this.accountKey = null;
          this.generation += 1;
          this.publish({ ...this.snapshot, ...this.clearResults(), phase: "disconnected", error: genericError(error) });
        } else {
          this.publish({ ...this.snapshot, phase: "error", error: genericError(error) });
        }
      }
      return this.snapshot;
    }
  }

  private observeConnectionWithoutResume(status: GmailConnectionStatus): void {
    const nextKey = status.connected ? String(status.revision) : null;
    if (this.accountKey !== null && nextKey !== this.accountKey) {
      this.publish({ ...this.snapshot, ...this.clearResults(), phase: this.snapshot.enabled ? "idle" : "off", error: null });
    }
    this.accountKey = nextKey;
  }

  private isCurrent(owner: number): boolean {
    return owner === this.generation && this.snapshot.enabled;
  }
}

