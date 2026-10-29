import { JOURNAL_LIMITS, type JournalEntry } from "./types";
import { buildSecurityTimeline, type SecurityTimelineItem, type SecurityTimelineSource } from "./security-timeline";
import { MACOS_CATALOG } from "../rules/macos/index";

/** `week` is the past seven local calendar days. `this_week` starts on Monday. */
export type SecurityMemoryWindow = "all" | "today" | "yesterday" | "week" | "this_week";
export type SecurityMemorySource = SecurityTimelineSource | "all";

export interface SecurityMemoryQuery {
  readonly text?: string;
  readonly source?: SecurityMemorySource;
  readonly window?: SecurityMemoryWindow;
  /** Exact opaque evidence reference, for related-event lookup. */
  readonly evidenceRef?: string;
}

export interface SecurityMemoryPageOptions {
  readonly limit?: number;
  readonly offset?: number;
}

export interface SecurityMemoryOptions extends SecurityMemoryPageOptions {
  readonly now?: Date;
}

export interface SecurityMemoryIndexOptions {
  readonly now?: Date;
}

export type SecurityMemoryError =
  | "invalid_query"
  | "query_too_long"
  | "too_many_terms"
  | "empty_query"
  | "invalid_source"
  | "invalid_window"
  | "invalid_limit"
  | "invalid_offset"
  | "invalid_reference"
  | "too_many_entries"
  | "invalid_clock";

export interface SecurityMemoryResult {
  readonly items: readonly SecurityTimelineItem[];
  /** Number of matches before the page offset and limit. */
  readonly total: number;
  readonly query: {
    readonly text: string;
    readonly source: SecurityMemorySource;
    readonly window: SecurityMemoryWindow;
    readonly evidenceRef?: string;
  };
  readonly error: SecurityMemoryError | null;
}

export interface SecurityMemoryIndex {
  /** Return one bounded newest-first page from this immutable local snapshot. */
  query(query: SecurityMemoryQuery, options?: SecurityMemoryPageOptions): SecurityMemoryResult;
  /** Return the zero-based index of an event in the fully filtered newest-first result, or null. */
  locate(query: SecurityMemoryQuery, eventId: string): number | null;
}

const SOURCES: readonly SecurityMemorySource[] = ["all", "settings", "watch", "files", "software", "research"];
const WINDOWS: readonly SecurityMemoryWindow[] = ["all", "today", "yesterday", "week", "this_week"];
const SOURCE_LABELS: Readonly<Record<SecurityTimelineSource, string>> = {
  settings: "Settings",
  watch: "Watch",
  files: "Files",
  software: "Software",
  research: "Research",
};
const RULE_LABELS = new Map<string, string>(MACOS_CATALOG.rules.map(rule => [
  rule.id,
  [rule.title, rule.failTitle, rule.guided.headline].join(" "),
]));
type NormalizedQuery = SecurityMemoryResult["query"];
interface ValidQuery {
  readonly query: NormalizedQuery;
  readonly terms: readonly string[];
}
type QueryValidation = { readonly valid: ValidQuery; readonly error: null } | { readonly valid: null; readonly error: SecurityMemoryError; readonly query: NormalizedQuery };
const EMPTY_QUERY: NormalizedQuery = { text: "", source: "all", window: "all" };
const MAX_QUERY_CACHE = 8;
const MAX_QUERY_CODE_POINTS = 200;

/** Reject obviously oversized UTF-16 strings before iterating or allocating their code points. */
function exceedsCodePointLimit(value: string): boolean {
  if (value.length > MAX_QUERY_CODE_POINTS * 2) return true;
  let count = 0;
  for (const _codePoint of value) {
    count += 1;
    if (count > MAX_QUERY_CODE_POINTS) return true;
  }
  return false;
}

function invalid(error: SecurityMemoryError, query: NormalizedQuery = EMPTY_QUERY): SecurityMemoryResult {
  return { items: [], total: 0, query, error };
}

function tokens(text: string): readonly string[] {
  return text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function localDayStart(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function inWindow(at: string, window: SecurityMemoryWindow, now: Date): boolean {
  if (window === "all") return true;
  const atMs = Date.parse(at);
  const today = localDayStart(now);
  const todayMs = today.getTime();
  if (window === "today") return atMs >= todayMs;
  if (window === "yesterday") {
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    return atMs >= yesterday.getTime() && atMs < todayMs;
  }
  const weekStart = new Date(today);
  const daysBack = window === "this_week" ? (weekStart.getDay() + 6) % 7 : 6;
  weekStart.setDate(weekStart.getDate() - daysBack);
  return atMs >= weekStart.getTime();
}

function searchableText(item: SecurityTimelineItem): string {
  const labels: string[] = [];
  for (const evidenceRef of item.evidenceRefs) {
    labels.push(evidenceRef);
    if (evidenceRef.startsWith("rule:")) {
      const label = RULE_LABELS.get(evidenceRef.slice("rule:".length));
      if (label !== undefined) labels.push(label);
    }
  }
  return [item.title, item.summary, SOURCE_LABELS[item.source], ...labels].join(" ");
}

function validateQuery(query: SecurityMemoryQuery): QueryValidation {
  if (typeof query !== "object" || query === null || Array.isArray(query)) return { valid: null, error: "invalid_query", query: EMPTY_QUERY };
  if (query.source !== undefined && (typeof query.source !== "string" || !(SOURCES as readonly string[]).includes(query.source))) return { valid: null, error: "invalid_source", query: EMPTY_QUERY };
  if (query.window !== undefined && (typeof query.window !== "string" || !(WINDOWS as readonly string[]).includes(query.window))) return { valid: null, error: "invalid_window", query: EMPTY_QUERY };
  const source = (query.source ?? "all") as SecurityMemorySource;
  const window = (query.window ?? "all") as SecurityMemoryWindow;
  if (query.evidenceRef !== undefined && (typeof query.evidenceRef !== "string" || exceedsCodePointLimit(query.evidenceRef))) return { valid: null, error: "invalid_reference", query: { text: "", source, window } };
  const evidenceRef = query.evidenceRef;
  const queryWithRef = (text: string) => ({ text, source, window, ...(evidenceRef === undefined ? {} : { evidenceRef }) });
  if (query.text !== undefined && typeof query.text !== "string") return { valid: null, error: "invalid_query", query: queryWithRef("") };
  const rawText = query.text ?? "";
  if (exceedsCodePointLimit(rawText)) return { valid: null, error: "query_too_long", query: queryWithRef("") };
  const text = rawText.trim();
  const normalized = queryWithRef(text);
  const terms = tokens(text);
  if (terms.length > 8) return { valid: null, error: "too_many_terms", query: normalized };
  if (text.length > 0 && terms.length === 0) return { valid: null, error: "empty_query", query: normalized };
  return { valid: { query: normalized, terms }, error: null };
}

function queryKey(query: NormalizedQuery): string {
  return JSON.stringify([query.text, query.source, query.window, query.evidenceRef ?? null]);
}

/** Build an immutable, bounded index over one typed local journal snapshot. It performs no reads or actions. */
export function createSecurityMemoryIndex(
  entries: readonly JournalEntry[],
  options: SecurityMemoryIndexOptions = {},
): SecurityMemoryIndex {
  const now = options.now ?? new Date();
  const indexError: SecurityMemoryError | null = !(now instanceof Date) || !Number.isFinite(now.getTime())
    ? "invalid_clock"
    : entries.length > JOURNAL_LIMITS.maxLines ? "too_many_entries" : null;
  const snapshotNow = indexError === "invalid_clock" ? new Date(0) : new Date(now.getTime());
  const timeline = indexError === null
    ? buildSecurityTimeline(entries, { now: snapshotNow, limit: JOURNAL_LIMITS.maxLines }).map(item => Object.freeze({
      ...item,
      evidenceRefs: Object.freeze([...item.evidenceRefs]),
    }))
    : [];
  const searchableTerms = timeline.map(item => new Set(tokens(searchableText(item))));
  const positionsById = new Map(timeline.map((item, position) => [item.id, position]));
  const queryCache = new Map<string, readonly number[]>();

  const matchingPositions = (normalized: ValidQuery): readonly number[] => {
    const key = queryKey(normalized.query);
    const cached = queryCache.get(key);
    if (cached !== undefined) {
      queryCache.delete(key);
      queryCache.set(key, cached);
      return cached;
    }
    const { source, window, evidenceRef } = normalized.query;
    const positions: number[] = [];
    for (let position = 0; position < timeline.length; position += 1) {
      const item = timeline[position]!;
      if (source !== "all" && item.source !== source) continue;
      if (!inWindow(item.at, window, snapshotNow)) continue;
      if (evidenceRef !== undefined && !item.evidenceRefs.includes(evidenceRef)) continue;
      const terms = searchableTerms[position]!;
      if (!normalized.terms.every(term => terms.has(term))) continue;
      positions.push(position);
    }
    queryCache.set(key, positions);
    if (queryCache.size > MAX_QUERY_CACHE) queryCache.delete(queryCache.keys().next().value!);
    return positions;
  };

  const query = (request: SecurityMemoryQuery, pageOptions: SecurityMemoryPageOptions = {}): SecurityMemoryResult => {
    const validation = validateQuery(request);
    if (validation.valid === null) return invalid(validation.error, validation.query);
    const limit = pageOptions.limit ?? 8;
    if (!Number.isInteger(limit) || limit < 0 || limit > 50) return invalid("invalid_limit", validation.valid.query);
    const offset = pageOptions.offset ?? 0;
    if (!Number.isInteger(offset) || offset < 0 || offset > JOURNAL_LIMITS.maxLines) return invalid("invalid_offset", validation.valid.query);
    if (indexError !== null) return invalid(indexError, validation.valid.query);
    const positions = matchingPositions(validation.valid);
    const items = positions.slice(offset, offset + limit).map(position => timeline[position]!);
    return { items, total: positions.length, query: validation.valid.query, error: null };
  };

  const locate = (request: SecurityMemoryQuery, eventId: string): number | null => {
    const validation = validateQuery(request);
    if (validation.valid === null || indexError !== null) return null;
    const targetPosition = positionsById.get(eventId);
    if (targetPosition === undefined) return null;
    const offset = matchingPositions(validation.valid).indexOf(targetPosition);
    return offset < 0 ? null : offset;
  };

  return Object.freeze({ query, locate });
}

/** Search a bounded projection of local typed security evidence. It performs no reads or actions. */
export function querySecurityMemory(
  entries: readonly JournalEntry[],
  query: SecurityMemoryQuery,
  options: SecurityMemoryOptions = {},
): SecurityMemoryResult {
  const { now, limit, offset } = options;
  const index = createSecurityMemoryIndex(entries, now === undefined ? {} : { now });
  return index.query(query, { ...(limit === undefined ? {} : { limit }), ...(offset === undefined ? {} : { offset }) });
}
