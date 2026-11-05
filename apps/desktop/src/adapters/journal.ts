import { invoke } from "@tauri-apps/api/core";
import type { JournalEntry, JournalExportAck, JournalPage, JournalPort, RuleCatalog, ScopeDocument, WebviewJournalEvent } from "@talos/core";
import { JOURNAL_LIMITS, MACOS_CATALOG, WEBVIEW_JOURNAL_KINDS, parseJournal } from "@talos/core";
import { dailyNow } from "../daily/clock";
import { capacitySeed, monthSeed, securityHistorySeed, weekSeed } from "./demo-journal-seed";
import { recordDemoCall, wait } from "./demo-shared";
import { notifyJournalChanged } from "../journal/record";

/**
 * JournalPort over the four journal_* commands (docs/design/DESIGN-JOURNAL.md sections 4, 6 and 7). Rust
 * owns journal.jsonl and stamps every line; the webview sends one of three closed event kinds and
 * reads typed entries back through the core parser. The export hands Rust the scope document and
 * gets a word and a byte count, never the path.
 */

const ACK_OUTCOMES: readonly JournalExportAck["outcome"][] = ["saved", "cancelled"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export class TauriJournal implements JournalPort {
  constructor(private readonly catalog: RuleCatalog = MACOS_CATALOG) {}

  async append(event: WebviewJournalEvent): Promise<void> {
    if (!oneOf(event.kind, WEBVIEW_JOURNAL_KINDS)) throw new Error("invalid_input");
    await invoke("journal_append", { event });
  }

  /** The whole file: the scope needs the oldest line for its window. */
  async read(): Promise<JournalPage> {
    return parseJournal(await invoke<unknown>("journal_read", { since: null }), this.catalog);
  }

  async export(scope: ScopeDocument): Promise<JournalExportAck> {
    const raw = await invoke<unknown>("journal_export", { scope });
    if (!isRecord(raw) || !oneOf(raw.outcome, ACK_OUTCOMES) || !isCount(raw.bytes)) throw new Error("command_failed");
    return { outcome: raw.outcome, bytes: raw.bytes };
  }

  async clear(): Promise<void> {
    await invoke("journal_clear");
    notifyJournalChanged(this, true);
  }
}

/* The demo (section 8): in-memory lines seeded by ?journal=, the panel scripted by ?journal_export=. */

export type JournalDemoSeed = "empty" | "week" | "month" | "history" | "capacity";
export const JOURNAL_DEMO_SEEDS: readonly JournalDemoSeed[] = ["empty", "week", "month", "history", "capacity"];

/** Three words where the write-up knows two: failed rejects with command_failed. */
export type JournalExportOutcome = "saved" | "cancelled" | "failed";
export const JOURNAL_EXPORT_OUTCOMES: readonly JournalExportOutcome[] = ["saved", "cancelled", "failed"];

export interface DemoJournalOptions {
  /** Absent reads as week. */
  readonly seed?: JournalDemoSeed;
  /** Absent reads as saved. */
  readonly exportOutcome?: JournalExportOutcome;
  /** The clock the seed and the stamps use; dailyNow() by default, which ?today= pins. */
  readonly now?: () => Date;
}

export function seedJournal(seed: JournalDemoSeed, now: Date): JournalEntry[] {
  switch (seed) {
    case "empty":
      return [];
    case "week":
      return weekSeed(now);
    case "month":
      return monthSeed(now);
    case "history":
      return securityHistorySeed(now);
    case "capacity":
      return capacitySeed(now);
  }
}

/** One line plus its newline, as the file would hold it. */
function bytesOf(entries: readonly JournalEntry[]): number {
  return entries.reduce((sum, entry) => sum + JSON.stringify(entry).length + 1, 0);
}

export class DemoJournal implements JournalPort {
  private entries: JournalEntry[];
  private readonly outcome: JournalExportOutcome;
  private readonly clock: () => Date;

  constructor(options: DemoJournalOptions = {}) {
    this.clock = options.now ?? dailyNow;
    this.outcome = options.exportOutcome ?? "saved";
    this.entries = seedJournal(options.seed ?? "week", this.clock());
  }

  private stamp(): string {
    return this.clock().toISOString();
  }

  private appendLine(entry: JournalEntry): void {
    this.entries.push(entry);
    const overflow = this.entries.length - JOURNAL_LIMITS.maxLines;
    if (overflow > 0) this.entries.splice(0, overflow);
  }

  /** Records the kind word only, never the line's body. */
  async append(event: WebviewJournalEvent): Promise<void> {
    recordDemoCall({ kind: "journal_append", arg: event.kind });
    await wait(0);
    this.appendLine({ v: 1, at: this.stamp(), ...event } as JournalEntry);
  }

  async read(): Promise<JournalPage> {
    await wait(0);
    return { entries: [...this.entries], lines: this.entries.length, bytes: bytesOf(this.entries) };
  }

  /** Records the byte count only; writes the export_made line Rust would, then answers or rejects as scripted. */
  async export(scope: ScopeDocument): Promise<JournalExportAck> {
    await wait(0);
    const outcome = this.outcome;
    const bytes = outcome === "saved" ? JSON.stringify({ schemaVersion: 1, scope, entries: this.entries }).length : 0;
    recordDemoCall({ kind: "journal_export", arg: bytes });
    this.appendLine({ v: 1, at: this.stamp(), kind: "export_made", what: "log", outcome, bytes });
    if (outcome === "failed") throw new Error("command_failed");
    return { outcome, bytes };
  }

  async clear(): Promise<void> {
    recordDemoCall({ kind: "journal_clear" });
    await wait(0);
    this.entries = [{ v: 1, at: this.stamp(), kind: "journal_cleared" }];
    notifyJournalChanged(this, true);
  }
}
