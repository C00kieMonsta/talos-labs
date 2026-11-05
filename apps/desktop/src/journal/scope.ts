import type { JournalPage, ScopeDocument } from "@talos/core";
import { SECTION_KEYS, buildScope } from "@talos/core";
import { dailyNow } from "../daily/clock";
import { boundJournalPort, boundReportSource, subscribeJournal } from "./record";

/**
 * The one way the desktop reads the scope document (docs/design/DESIGN-JOURNAL.md sections 4 and 5).
 * The chat chip, the chat's context and the Privacy export all call readScope; nothing reads the
 * raw lines. Cached for a minute and dropped by the desktop's own appends; the watch's lines land
 * on the next read after the minute, which is fine for a scope.
 */

export const SCOPE_CACHE_MS = 60_000;

const EMPTY_PAGE: JournalPage = { entries: [], lines: 0, bytes: 0 };

let cache: { readonly doc: ScopeDocument; readonly at: number } | null = null;
let inFlight: Promise<ScopeDocument> | null = null;
let version = 0;

export function invalidateScope(): void {
  cache = null;
  version += 1;
}

subscribeJournal(invalidateScope);

async function build(): Promise<ScopeDocument> {
  const port = boundJournalPort();
  const page = port === null ? EMPTY_PAGE : await port.read().catch(() => EMPTY_PAGE);
  const source = boundReportSource();
  const report = source === null ? null : await source().catch(() => null);
  return buildScope(page.entries, report, dailyNow());
}

export function readScope(): Promise<ScopeDocument> {
  const now = Date.now();
  if (cache !== null && now - cache.at < SCOPE_CACHE_MS) return Promise.resolve(cache.doc);
  if (inFlight !== null) return inFlight;
  const started = version;
  inFlight = build()
    .then((doc) => {
      // An append that landed while reading leaves the fresh read uncached.
      if (version === started) cache = { doc, at: Date.now() };
      return doc;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

export interface LastFullCheck {
  /** The oldest of the newest reads across the 17 areas: a full check-up stamps them all at once. */
  readonly at: string;
  /** Areas read at least once in the window without an unavailable outcome. */
  readonly read: number;
  readonly of: number;
}

/** Null only when no area has ever been read. */
export function lastFullCheck(doc: ScopeDocument): LastFullCheck | null {
  const rows = SECTION_KEYS.map((key) => doc.sections[key]);
  const reads = rows.flatMap((row) => (row.lastRead === null ? [] : [row.lastRead]));
  if (reads.length === 0) return null;
  const at = reads.reduce((oldest, candidate) => (candidate < oldest ? candidate : oldest));
  const read = rows.filter((row) => row.freshness === "fresh" || row.freshness === "stale").length;
  return { at, read, of: SECTION_KEYS.length };
}
