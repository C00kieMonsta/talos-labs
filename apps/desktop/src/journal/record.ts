import type { CallMoment, CallOutcome, ExplainerPort, GuidedMemory, JournalPort, ReportStorePort, ReportWhy, ReportSavedEvent, RuleActionEvent, RuleId, RuleStatus, ScanReport, WebviewJournalEvent, WebviewModelTask } from "@talos/core";
import { CALL_MOMENTS, CALL_OUTCOMES, JOURNAL_LIMITS, JOURNAL_RULE_ID_PATTERN, JOURNAL_RULE_STATUSES, MACOS_CATALOG, WEBVIEW_MODEL_TASKS, diffReports } from "@talos/core";

/**
 * The desktop's three journal writers (docs/design/DESIGN-JOURNAL.md section 2, "Written by the webview")
 * and the registry readScope reaches the port through, after the daily unit's pattern. Every
 * wrapper appends after the real call settles, swallows a rejected append and never logs: the
 * journal is the app's record, not the report.
 */

export type ReportSource = () => Promise<ScanReport | null>;

let port: JournalPort | null = null;
let reports: ReportSource | null = null;
export interface JournalChange {
  readonly journal: JournalPort;
  readonly cleared: boolean;
}

const listeners = new Set<(change: JournalChange) => void>();
const memoryVersions = new WeakMap<JournalPort, number>();
let nextMemoryVersion = 0;

/** An opaque local identity. Clearing or replacing the source retires recalled evidence. */
export function journalMemoryVersion(journal: JournalPort): number {
  let version = memoryVersions.get(journal);
  if (version === undefined) {
    version = ++nextMemoryVersion;
    memoryVersions.set(journal, version);
  }
  return version;
}

/** Both adapter factories bind here; the report source feeds the scope's rule rows when the journal has no save. */
export function bindJournalPort(next: JournalPort | null, source: ReportSource | null = null): void {
  port = next;
  reports = source;
}

export function boundJournalPort(): JournalPort | null {
  return port;
}

export function boundReportSource(): ReportSource | null {
  return reports;
}

/** Fires after each of the desktop's own appends lands, so the scope cache can drop. */
export function subscribeJournal(listener: (change: JournalChange) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A clear also invalidates reads that began before the person erased the history. */
export function notifyJournalChanged(journal: JournalPort, cleared = false): void {
  if (cleared) memoryVersions.set(journal, ++nextMemoryVersion);
  for (const listener of listeners) listener({ journal, cleared });
}

async function record(journal: JournalPort, event: WebviewJournalEvent): Promise<void> {
  try {
    await journal.append(event);
    notifyJournalChanged(journal);
  } catch {
    // A refused or rate-limited line changes nothing the person sees.
  }
}

const CATALOG_IDS: ReadonlySet<string> = new Set(MACOS_CATALOG.rules.map((rule) => rule.id));

function isRuleId(value: string): value is RuleId {
  return JOURNAL_RULE_ID_PATTERN.test(value) && CATALOG_IDS.has(value);
}

function capped<T>(list: readonly T[]): T[] {
  return list.slice(0, JOURNAL_LIMITS.maxIdList);
}

/* report_saved */

let pendingWhy: ReportWhy | null = null;

/** The scan machine names the next save's reason before calling saveLast; the wrapper takes it once. */
export function noteReportWhy(why: ReportWhy): void {
  pendingWhy = why;
}

/** The hint when one was left; otherwise a new collect is a landing and anything else a recheck. */
function takeWhy(previous: ScanReport | null, report: ScanReport): ReportWhy {
  const hinted = pendingWhy;
  pendingWhy = null;
  if (hinted !== null) return hinted;
  return previous === null || previous.collectedAt !== report.collectedAt ? "landing" : "recheck";
}

function score(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  return Math.min(100, Math.max(0, Math.round(value)));
}

function count(value: number | undefined): number {
  return value === undefined || !Number.isFinite(value) || value < 0 ? 0 : Math.round(value);
}

export function reportSavedEvent(why: ReportWhy, previous: ScanReport | null, report: ScanReport): ReportSavedEvent {
  const diff = diffReports(previous, report, []);
  const counts = {} as Record<RuleStatus, number>;
  for (const status of JOURNAL_RULE_STATUSES) counts[status] = count(report.score.counts[status]);
  return {
    kind: "report_saved",
    why,
    score: score(report.score.value),
    counts,
    rules: capped(report.results.filter((result) => isRuleId(result.ruleId)).map((result) => ({ ruleId: result.ruleId, status: result.status }))),
    fixed: capped(diff.fixed.filter(isRuleId)),
    appeared: capped(diff.appeared.filter(isRuleId)),
  };
}

/**
 * The report store with one report_saved line after every successful saveLast, the diff taken
 * against the previous report this wrapper saw. A Proxy like withDailyScore: every other member
 * is the real store's, bound to it.
 */
export function withJournalReports<T extends ReportStorePort>(store: T, journal: JournalPort): T {
  let previous: ScanReport | null = null;
  return new Proxy(store, {
    get(target, property) {
      if (property === "saveLast") {
        return async (report: ScanReport): Promise<void> => {
          const why = takeWhy(previous, report);
          await target.saveLast(report);
          const event = reportSavedEvent(why, previous, report);
          previous = report;
          void record(journal, event);
        };
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/* model_call */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function taskOf(value: string | symbol): WebviewModelTask | null {
  if (value === "reviewEmail") return "email_review";
  if (value === "briefSecurity") return "security_briefing";
  return typeof value === "string" && (WEBVIEW_MODEL_TASKS as readonly string[]).includes(value)
    ? value as WebviewModelTask
    : null;
}

function momentOf(task: WebviewModelTask, input: unknown): CallMoment | undefined {
  if (task !== "checkup" || !isRecord(input)) return undefined;
  const moment = input["moment"];
  return typeof moment === "string" && (CALL_MOMENTS as readonly string[]).includes(moment) ? (moment as CallMoment) : undefined;
}

/** ok, the failure word of a settled result, or unknown for anything else; never the text. */
function outcomeOf(result: unknown): CallOutcome {
  if (!isRecord(result)) return "unknown";
  if (result["ok"] === true) return "ok";
  const reason = result["reason"];
  return typeof reason === "string" && (CALL_OUTCOMES as readonly string[]).includes(reason) ? (reason as CallOutcome) : "unknown";
}

/** One Proxy per port and journal, so a shared adapter keeps its identity across createExplainer calls. */
const WRAPPED = new WeakMap<ExplainerPort, { readonly journal: JournalPort; readonly wrapped: ExplainerPort }>();

/**
 * The explainer with one model_call line per settled call on its task methods: the task,
 * the provider, who started it, the outcome word and the duration. Never the question, the reply
 * or a partial. A port with no provider is returned as it is.
 */
export function withJournalExplainer<T extends ExplainerPort>(port: T, journal: JournalPort): T {
  if (port.id === "none") return port;
  const known = WRAPPED.get(port);
  if (known !== undefined && known.journal === journal) return known.wrapped as T;
  const wrapped = wrapExplainer(port, journal);
  WRAPPED.set(port, { journal, wrapped });
  return wrapped;
}

function wrapExplainer<T extends ExplainerPort>(port: T, journal: JournalPort): T {
  const provider = port.id as Exclude<ExplainerPort["id"], "none">;
  return new Proxy(port, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== "function") return value;
      const method = value as (...args: unknown[]) => unknown;
      const task = taskOf(property);
      if (task === null) return method.bind(target);
      return async (input: unknown, options?: unknown): Promise<unknown> => {
        const started = Date.now();
        let outcome: CallOutcome = "unknown";
        try {
          const result: unknown = await method.call(target, input, options);
          outcome = outcomeOf(result);
          return result;
        } finally {
          const moment = momentOf(task, input);
          void record(journal, {
            kind: "model_call",
            task,
            ...(moment === undefined ? {} : { moment }),
            provider,
            startedBy: task === "checkup" || (typeof options === "object" && options !== null && "startedBy" in options && options.startedBy === "app") ? "app" : "person",
            outcome,
            durationMs: Math.max(0, Math.round(Date.now() - started)),
          });
        }
      };
    },
  });
}

/* rule_action */

const DAY_MS = 86_400_000;

/** Whole days from now to the stored date, clamped to the line's 0 to 30; undefined when the date does not parse. */
function daysUntil(until: string, now: Date): number | undefined {
  const ms = Date.parse(until);
  if (Number.isNaN(ms)) return undefined;
  return Math.min(30, Math.max(0, Math.round((ms - now.getTime()) / DAY_MS)));
}

function added(before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>): RuleId[] {
  return Object.keys(after).filter((id) => !(id in before) && isRuleId(id)) as RuleId[];
}

/** The lines one memory write earns: a key added to snoozed, accepted or reminders, or removed from accepted. */
export function memoryEvents(last: GuidedMemory, next: GuidedMemory, now: Date): RuleActionEvent[] {
  const out: RuleActionEvent[] = [];
  for (const ruleId of added(last.snoozed, next.snoozed)) {
    const days = daysUntil(next.snoozed[ruleId] ?? "", now);
    out.push({ kind: "rule_action", ruleId, action: "snoozed", ...(days === undefined ? {} : { days }) });
  }
  for (const ruleId of added(last.accepted, next.accepted)) out.push({ kind: "rule_action", ruleId, action: "accepted" });
  for (const ruleId of added(next.accepted, last.accepted)) out.push({ kind: "rule_action", ruleId, action: "unaccepted" });
  for (const ruleId of added(last.reminders, next.reminders)) {
    const days = daysUntil(next.reminders[ruleId] ?? "", now);
    out.push({ kind: "rule_action", ruleId, action: "reminder", ...(days === undefined ? {} : { days }) });
  }
  return out;
}

/** saveMemory with a rule_action line per key the write adds or removes, diffed against the memory last seen. */
export function withJournalMemory(save: (next: GuidedMemory) => void, journal: JournalPort, initial: GuidedMemory, now: () => Date = () => new Date()): (next: GuidedMemory) => void {
  let last = initial;
  return (next) => {
    const events = memoryEvents(last, next, now());
    last = next;
    save(next);
    for (const event of events) void record(journal, event);
  };
}
