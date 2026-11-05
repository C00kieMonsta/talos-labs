import { localDayKey } from "../daily/day";
import type { RuleId, RuleStatus } from "../domain/finding";
import type { ScanReport } from "../domain/report";
import type { RuleCatalog } from "../domain/rule";
import { SECTION_KEYS, type SectionKey, type UnavailableReason } from "../domain/system-state";
import { PROBE_IDS, RATING_ORDER, type ProbeId, type Rating, type WatchUnavailableReason } from "../ports/watch-port";
import { MACOS_CATALOG } from "../rules/macos/index";
import { JOURNAL_RULE_ID_PATTERN } from "./parse";
import {
  EXPLAINER_PROVIDERS,
  JOURNAL_LIMITS,
  MODEL_TASKS,
  SCOPE_GAPS,
  type ActionsScope,
  type DayScope,
  type FixId,
  type FixScope,
  type FixScopeOutcome,
  type JournalEntry,
  type JournalEntryOf,
  type ModelCallScope,
  type ModelScope,
  type PermissionsScope,
  type ProbeScope,
  type ProbeScopeOutcome,
  type RuleScope,
  type ScopeDocument,
  type ScopeGap,
  type SectionScope,
  type WatchScope,
  type WatchSettingsEvent,
} from "./types";

/**
 * The one scope builder (docs/design/DESIGN-JOURNAL.md section 4). Like the day document, the scope is
 * derived from the lines when asked and dropped afterwards. The chat chip, the explainer context
 * and the export all read the document buildScope returns; nothing reads the raw lines.
 */

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

function msOf(at: string): number {
  return Date.parse(at);
}

/** A report timestamp in the journal's fixed-width shape, or null when it does not parse. */
function stampOf(iso: string): string | null {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

function asRuleId(id: FixId): RuleId | null {
  return JOURNAL_RULE_ID_PATTERN.test(id) ? (id as RuleId) : null;
}

function worse(a: Rating, b: Rating): Rating {
  return RATING_ORDER.indexOf(b) > RATING_ORDER.indexOf(a) ? b : a;
}

function sectionsOf(entries: readonly JournalEntry[], nowMs: number): Record<SectionKey, SectionScope> {
  const seen = new Map<SectionKey, { readonly at: string; readonly ok: boolean; readonly reason: UnavailableReason | null; readonly reads: number }>();
  const note = (key: SectionKey, at: string, ok: boolean, reason: UnavailableReason | null, reads: number): void => {
    seen.set(key, { at, ok, reason, reads: (seen.get(key)?.reads ?? 0) + reads });
  };
  for (const entry of entries) {
    if (entry.kind === "checkup_finished") {
      for (const row of entry.sections) {
        note(row.key, entry.at, row.ok, row.reason ?? null, 1);
      }
    } else if (entry.kind === "section_rechecked") {
      // A coalesced line stands for every poll it swallowed.
      note(entry.key, entry.at, entry.ok, entry.reason ?? null, Math.max(1, entry.polls));
    }
  }
  const out = {} as Record<SectionKey, SectionScope>;
  for (const key of SECTION_KEYS) {
    const read = seen.get(key);
    if (read === undefined) {
      out[key] = { lastRead: null, freshness: "never", reason: null, reads: 0 };
    } else if (!read.ok) {
      out[key] = { lastRead: read.at, freshness: "unavailable", reason: read.reason, reads: read.reads };
    } else {
      out[key] = { lastRead: read.at, freshness: nowMs - msOf(read.at) <= DAY_MS ? "fresh" : "stale", reason: null, reads: read.reads };
    }
  }
  return out;
}

function rulesOf(entries: readonly JournalEntry[], report: ScanReport | null, catalog: RuleCatalog): Record<RuleId, RuleScope> {
  const statuses = new Map<string, RuleStatus>();
  let at: string | null = null;
  let saved: JournalEntryOf<"report_saved"> | null = null;
  for (const entry of entries) {
    if (entry.kind === "report_saved") {
      saved = entry;
    }
  }
  if (saved !== null) {
    at = saved.at;
    for (const row of saved.rules) {
      statuses.set(row.ruleId, row.status);
    }
  } else if (report !== null) {
    at = stampOf(report.scannedAt);
    for (const result of report.results) {
      statuses.set(result.ruleId, result.status);
    }
  }
  const out = {} as Record<RuleId, RuleScope>;
  for (const rule of catalog.rules) {
    const status = statuses.get(rule.id);
    out[rule.id] = status === undefined ? { lastEvaluated: null, lastStatus: null } : { lastEvaluated: at, lastStatus: status };
  }
  return out;
}

function probesOf(entries: readonly JournalEntry[], windowStart: number, windowDays: number): Record<ProbeId, ProbeScope> {
  const last = new Map<ProbeId, { readonly at: string; readonly outcome: ProbeScopeOutcome; readonly reason: WatchUnavailableReason | null }>();
  const runs = new Map<ProbeId, number>();
  for (const entry of entries) {
    if (entry.kind !== "watch_cycle") {
      continue;
    }
    const counted = msOf(entry.at) >= windowStart;
    const ran = (id: ProbeId, outcome: ProbeScopeOutcome, reason: WatchUnavailableReason | null): void => {
      last.set(id, { at: entry.at, outcome, reason });
      if (counted) {
        runs.set(id, (runs.get(id) ?? 0) + 1);
      }
    };
    // A model-chosen probe lands in the next cycle's lists, so probe_reread adds no run and no outcome.
    for (const id of entry.probes.same) ran(id, "same", null);
    for (const id of entry.probes.changed) ran(id, "changed", null);
    for (const probe of entry.probes.unavailable) ran(probe.id, "unavailable", probe.reason);
    for (const probe of entry.probes.derived) ran(probe.id, probe.outcome, null);
  }
  const out = {} as Record<ProbeId, ProbeScope>;
  for (const id of PROBE_IDS) {
    const seen = last.get(id);
    const runsPerDay = Math.round(((runs.get(id) ?? 0) / windowDays) * 10) / 10;
    out[id] = seen === undefined ? { lastRun: null, lastOutcome: "never", reason: null, runsPerDay } : { lastRun: seen.at, lastOutcome: seen.outcome, reason: seen.reason, runsPerDay };
  }
  return out;
}

/** The rule's status in the next fix or batch save inside the verify window; none inside it is unverified. */
function verify(entries: readonly JournalEntry[], from: number, ruleId: RuleId, atMs: number): FixScopeOutcome {
  const verifyMs = JOURNAL_LIMITS.verifyWindowMinutes * MINUTE_MS;
  for (let i = from + 1; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry === undefined || entry.kind !== "report_saved" || (entry.why !== "fix" && entry.why !== "batch")) {
      continue;
    }
    if (msOf(entry.at) - atMs > verifyMs) {
      return "unverified";
    }
    const status = entry.rules.find((row) => row.ruleId === ruleId)?.status;
    if (status === "pass") return "fixed";
    if (status === "fail" || status === "review") return "did_not_change";
    return "could_not_check";
  }
  return "unverified";
}

function fixesOf(entries: readonly JournalEntry[], fixStart: number): FixScope[] {
  const out: FixScope[] = [];
  entries.forEach((entry, index) => {
    if (msOf(entry.at) < fixStart) {
      return;
    }
    if (entry.kind === "fix_applied") {
      const ruleId = asRuleId(entry.id);
      if (ruleId === null) {
        return;
      }
      if (entry.outcome === "ok") {
        out.push({ ruleId, at: entry.at, admin: entry.admin, outcome: verify(entries, index, ruleId, msOf(entry.at)), error: null });
      } else {
        out.push({ ruleId, at: entry.at, admin: entry.admin, outcome: entry.error === "cancelled" ? "cancelled" : "failed", error: entry.error ?? null });
      }
    } else if (entry.kind === "batch_applied") {
      // A batch line counts its admin items; one dialog covered them all.
      const admin = entry.admin > 0;
      for (const item of entry.items) {
        const ruleId = asRuleId(item.id);
        if (ruleId === null) {
          continue;
        }
        if (item.status === "done") {
          out.push({ ruleId, at: entry.at, admin, outcome: verify(entries, index, ruleId, msOf(entry.at)), error: null });
        } else if (item.status === "not_run") {
          out.push({ ruleId, at: entry.at, admin, outcome: "not_run", error: item.error ?? entry.error ?? null });
        } else {
          out.push({ ruleId, at: entry.at, admin, outcome: item.error === "cancelled" ? "cancelled" : "failed", error: item.error ?? null });
        }
      }
    }
  });
  return out.reverse().slice(0, JOURNAL_LIMITS.maxIdList);
}

function watchOf(entries: readonly JournalEntry[], windowStart: number): WatchScope | null {
  const days = new Map<string, { readonly cycles: number; readonly changes: number; readonly worst: Rating }>();
  let currentDay: string | null = null;
  let settings: WatchSettingsEvent | null = null;
  let cycles = 0;
  let changes = 0;
  let judgeCalls = 0;
  let investigations = 0;
  let notifications = 0;
  let lastCycleAt: string | null = null;
  for (const entry of entries) {
    if (entry.kind === "day_started") {
      currentDay = entry.date;
      continue;
    }
    if (entry.kind === "watch_settings") {
      settings = entry;
      continue;
    }
    if (msOf(entry.at) < windowStart) {
      continue;
    }
    switch (entry.kind) {
      case "watch_cycle": {
        // Lines before the first day_started (after a rotation) fall back to the zone's day.
        const date = currentDay ?? localDayKey(new Date(entry.at));
        const row = days.get(date) ?? { cycles: 0, changes: 0, worst: "calm" };
        const changed = entry.signalsChanged > 0;
        days.set(date, { cycles: row.cycles + 1, changes: row.changes + (changed ? 1 : 0), worst: worse(row.worst, entry.rating) });
        cycles += 1;
        changes += changed ? 1 : 0;
        lastCycleAt = entry.at;
        break;
      }
      case "model_call":
        judgeCalls += entry.task === "watch" ? 1 : 0;
        break;
      case "watch_investigation":
        investigations += 1;
        break;
      case "notification_shown":
        notifications += 1;
        break;
      default:
        break;
    }
  }
  if (cycles === 0 && settings === null) {
    return null;
  }
  const cyclesPerDay: DayScope[] = [...days.entries()]
    .map(([date, row]) => ({ date, ...row }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .slice(-JOURNAL_LIMITS.maxIdList);
  return {
    cyclesPerDay,
    cycles,
    changes,
    judgeCalls,
    investigations,
    notifications,
    lastCycleAt,
    everyMinutes: settings?.everyMinutes ?? null,
    enabled: settings?.enabled ?? null,
  };
}

function modelCallsOf(entries: readonly JournalEntry[], windowStart: number): ModelCallScope[] {
  const rows = new Map<string, ModelCallScope>();
  for (const entry of entries) {
    if (entry.kind !== "model_call" || msOf(entry.at) < windowStart) {
      continue;
    }
    const key = `${entry.task}|${entry.provider}`;
    const row = rows.get(key) ?? { task: entry.task, provider: entry.provider, ok: 0, failed: 0, lastAt: entry.at };
    const ok = entry.outcome === "ok";
    rows.set(key, { ...row, ok: row.ok + (ok ? 1 : 0), failed: row.failed + (ok ? 0 : 1), lastAt: entry.at > row.lastAt ? entry.at : row.lastAt });
  }
  return [...rows.values()]
    .sort((a, b) => MODEL_TASKS.indexOf(a.task) - MODEL_TASKS.indexOf(b.task) || EXPLAINER_PROVIDERS.indexOf(a.provider) - EXPLAINER_PROVIDERS.indexOf(b.provider))
    .slice(0, JOURNAL_LIMITS.maxIdList);
}

function actionsOf(entries: readonly JournalEntry[], windowStart: number): ActionsScope {
  let accepted = 0;
  let snoozed = 0;
  let reminders = 0;
  let exports = 0;
  for (const entry of entries) {
    if (msOf(entry.at) < windowStart) {
      continue;
    }
    if (entry.kind === "rule_action") {
      accepted += entry.action === "accepted" ? 1 : 0;
      snoozed += entry.action === "snoozed" ? 1 : 0;
      reminders += entry.action === "reminder" ? 1 : 0;
    } else if (entry.kind === "export_made" && entry.outcome === "saved") {
      exports += 1;
    }
  }
  return { accepted, snoozed, reminders, exports };
}

function permissionsOf(entries: readonly JournalEntry[]): PermissionsScope | null {
  let out: PermissionsScope | null = null;
  for (const entry of entries) {
    if (entry.kind === "permission_checked") {
      out = { fullDiskAccess: entry.fullDiskAccess, automation: entry.automation, bundled: entry.bundled };
    }
  }
  return out;
}

function cannotSeeOf(entries: readonly JournalEntry[]): ScopeGap[] {
  let socketsSeen = false;
  let browsersSeen = false;
  for (const entry of entries) {
    if (entry.kind === "watch_cycle") {
      socketsSeen = entry.probes.same.includes("probe.listeners") || entry.probes.changed.includes("probe.listeners");
    } else if (entry.kind === "checkup_finished") {
      browsersSeen = entry.sections.some((row) => row.key === "browsers" && row.ok);
    }
  }
  return SCOPE_GAPS.filter((gap) => !(gap === "sockets" && socketsSeen) && !(gap === "browsers" && browsersSeen));
}

/** Pure: the entries in file order, the last report for the rule rows when the journal has no save, and the clock. */
export function buildScope(entries: readonly JournalEntry[], report: ScanReport | null, now: Date, catalog: RuleCatalog = MACOS_CATALOG): ScopeDocument {
  const scopeEntries: JournalEntry[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]!;
    if (entry.kind === "security_activity") continue;
    if (entry.kind === "day_started") {
      let nextMarker = index + 1;
      while (nextMarker < entries.length && entries[nextMarker]!.kind !== "day_started") nextMarker += 1;
      const segment = entries.slice(index + 1, nextMarker);
      const firstScopedIndex = segment.findIndex((row) => row.kind !== "security_activity");
      if (firstScopedIndex < 0) continue;
      const excludedBeforeFirstScoped = segment.slice(0, firstScopedIndex).some((row) => row.kind === "security_activity");
      scopeEntries.push(excludedBeforeFirstScoped ? { ...entry, at: segment[firstScopedIndex]!.at } : entry);
      continue;
    }
    scopeEntries.push(entry);
  }
  const nowMs = now.getTime();
  const windowStart = nowMs - JOURNAL_LIMITS.watchWindowDays * DAY_MS;
  const fixStart = nowMs - JOURNAL_LIMITS.fixWindowDays * DAY_MS;
  let from: string | null = null;
  for (const entry of scopeEntries) {
    if (from === null || entry.at < from) {
      from = entry.at;
    }
  }
  const spanDays = from === null ? 0 : Math.max(0, Math.floor((nowMs - msOf(from)) / DAY_MS));
  const windowDays = Math.max(1, Math.min(JOURNAL_LIMITS.watchWindowDays, spanDays));
  return {
    schemaVersion: 1,
    window: { from, to: now.toISOString(), days: spanDays, lines: scopeEntries.length, cleared: scopeEntries.some((entry) => entry.kind === "journal_cleared") },
    sections: sectionsOf(scopeEntries, nowMs),
    rules: rulesOf(scopeEntries, report, catalog),
    probes: probesOf(scopeEntries, windowStart, windowDays),
    fixes: fixesOf(scopeEntries, fixStart),
    watch: watchOf(scopeEntries, windowStart),
    modelCalls: modelCallsOf(scopeEntries, windowStart),
    actions: actionsOf(scopeEntries, windowStart),
    permissions: permissionsOf(scopeEntries),
    cannotSee: cannotSeeOf(scopeEntries),
  };
}

function minutesBefore(toMs: number, at: string | null): number | null {
  return at === null ? null : Math.max(0, Math.floor((toMs - msOf(at)) / MINUTE_MS));
}

function fits(scope: ModelScope, maxChars: number): boolean {
  return JSON.stringify(scope).length <= maxChars;
}

/**
 * The model's view: counts, ids and day counts, no timestamp, no signal id, no sentence. Trims
 * in a fixed order until the serialised form fits and answers null when it still does not, so an
 * oversized scope is left out rather than cut mid-field.
 */
export function scopeForModel(doc: ScopeDocument, maxChars: number = JOURNAL_LIMITS.maxModelScopeChars): ModelScope | null {
  const toMs = msOf(doc.window.to);
  const sections = SECTION_KEYS.map((key) => ({ key, ...doc.sections[key] }));
  const probes = PROBE_IDS.map((id) => ({ id, ...doc.probes[id] }));
  const reads = sections.map((section) => section.reads);
  const lastReads = sections.flatMap((section) => (section.lastRead === null ? [] : [section.lastRead]));
  // A full check-up stamps every area at once, so the oldest of the newest reads is the last one.
  const lastCheckup = lastReads.length === 0 ? null : lastReads.reduce((a, b) => (b < a ? b : a));
  const catalogue = new Set(Object.keys(doc.rules));
  let scope: ModelScope = {
    days: doc.window.days,
    checkups: reads.length === 0 ? 0 : Math.min(...reads),
    lastCheckupMinutesAgo: minutesBefore(toMs, lastCheckup),
    sections: {
      okCount: sections.filter((s) => s.freshness === "fresh" || s.freshness === "stale").length,
      stale: sections.filter((s) => s.freshness === "stale").map((s) => s.key),
      // A failed read with no reason word is the collector's own fault, which is what collector_error says.
      unavailable: sections.filter((s) => s.freshness === "unavailable").map((s) => ({ key: s.key, reason: s.reason ?? "collector_error" })),
      never: sections.filter((s) => s.freshness === "never").map((s) => s.key),
    },
    probes: {
      sameCount: probes.filter((p) => p.lastOutcome === "same").length,
      changed: probes.filter((p) => p.lastOutcome === "changed").map((p) => p.id),
      unavailable: probes.filter((p) => p.lastOutcome === "unavailable").map((p) => p.id),
      never: probes.filter((p) => p.lastOutcome === "never").map((p) => p.id),
    },
    fixes: doc.fixes
      .filter((fix) => catalogue.has(fix.ruleId))
      .slice(0, JOURNAL_LIMITS.maxModelFixes)
      .map((fix) => ({ ruleId: fix.ruleId, outcome: fix.outcome, daysAgo: Math.max(0, Math.floor((toMs - msOf(fix.at)) / DAY_MS)) })),
    watch:
      doc.watch === null
        ? null
        : {
            cycles: doc.watch.cycles,
            changes: doc.watch.changes,
            calmDays: doc.watch.cyclesPerDay.filter((day) => day.worst === "calm").length,
            lookDays: doc.watch.cyclesPerDay.filter((day) => day.worst === "keep_an_eye").length,
            actDays: doc.watch.cyclesPerDay.filter((day) => day.worst === "act_now").length,
            judgeCalls: doc.watch.judgeCalls,
            investigations: doc.watch.investigations,
            notifications: doc.watch.notifications,
            lastCycleMinutesAgo: minutesBefore(toMs, doc.watch.lastCycleAt),
          },
    modelCalls: doc.modelCalls.slice(0, JOURNAL_LIMITS.maxModelCallRows).map((row) => ({ task: row.task, provider: row.provider, ok: row.ok, failed: row.failed })),
    actions: { accepted: doc.actions.accepted, snoozed: doc.actions.snoozed, reminders: doc.actions.reminders },
    cannotSee: doc.cannotSee,
  };
  if (fits(scope, maxChars)) {
    return scope;
  }
  scope = { ...scope, fixes: scope.fixes.slice(0, Math.floor(JOURNAL_LIMITS.maxModelFixes / 2)) };
  if (fits(scope, maxChars)) {
    return scope;
  }
  scope = { ...scope, modelCalls: scope.modelCalls.slice(0, Math.floor(JOURNAL_LIMITS.maxModelCallRows / 2)) };
  if (fits(scope, maxChars)) {
    return scope;
  }
  const n = JOURNAL_LIMITS.maxModelListIds;
  scope = {
    ...scope,
    sections: { ...scope.sections, stale: scope.sections.stale.slice(0, n), unavailable: scope.sections.unavailable.slice(0, n), never: scope.sections.never.slice(0, n) },
    probes: { ...scope.probes, changed: scope.probes.changed.slice(0, n), unavailable: scope.probes.unavailable.slice(0, n), never: scope.probes.never.slice(0, n) },
    cannotSee: scope.cannotSee.slice(0, n),
  };
  if (fits(scope, maxChars)) {
    return scope;
  }
  scope = { ...scope, fixes: [] };
  return fits(scope, maxChars) ? scope : null;
}
