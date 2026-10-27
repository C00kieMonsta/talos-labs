import { isDayKey } from "../daily/day";
import type { RuleId, RuleStatus } from "../domain/finding";
import type { RuleCatalog } from "../domain/rule";
import { SECTION_KEYS, type SectionKey, type UnavailableReason } from "../domain/system-state";
import { UNAVAILABLE_REASONS } from "../domain/system-state.guard";
import type { FixError } from "../ports/fix-port";
import {
  FISHY_KINDS,
  PROBE_IDS,
  RATING_ORDER,
  SIGNAL_IDS,
  WATCH_ACTION_IDS,
  WATCH_INTERVALS,
  WATCH_OPEN_SCREENS,
  WATCH_PROBE_OUTCOMES,
  WATCH_ROUND_REASONS,
  WATCH_UNAVAILABLE_REASONS,
  type ProbeId,
  type WatchInterval,
  type WatchModelProvider,
} from "../ports/watch-port";
import {
  APPLY_OUTCOMES,
  AUTOMATION_WORDS,
  BATCH_ITEM_STATUSES,
  CALL_MOMENTS,
  CALL_OUTCOMES,
  CONTROL_ACTIONS,
  CYCLE_TRIGGERS,
  EXIT_NUMBER_MAX,
  EXIT_WORDS,
  EXPLAINER_PROVIDERS,
  EXPORT_OUTCOMES,
  EXPORT_WHATS,
  FIX_BACKENDS,
  FIX_TABLES,
  FULL_DISK_WORDS,
  JOURNAL_FIX_ERRORS,
  JOURNAL_KINDS,
  JOURNAL_LIMITS,
  JOURNAL_RULE_STATUSES,
  JUDGE_WORDS,
  MODEL_TASKS,
  NOTIFICATION_GRADES,
  SECURITY_ACTIVITIES,
  SECURITY_ACTIVITY_SOURCES,
  SECURITY_ACTIVITY_OUTCOMES,
  SECURITY_ACTIVITY_SCOPES,
  OPEN_HOWS,
  PERMISSION_ASKS,
  REJECT_REASONS,
  REPORT_WHYS,
  RULE_ACTION_WORDS,
  SIGNAL_ACTIONS,
  STARTED_BY_WORDS,
  WATCH_MODEL_PROVIDERS,
  type FixId,
  type JournalBatchItem,
  type JournalCycleProbes,
  type JournalDerivedProbe,
  type JournalEntry,
  type JournalEvent,
  type JournalExcluded,
  type JournalKind,
  type JournalPage,
  type JournalRuleRow,
  type JournalSectionRow,
  type JournalUnavailableProbe,
  type JournalWatchAi,
} from "./types";

/**
 * Field by field like parseGuidedMemory, with one difference: a line is all or nothing. An
 * unknown kind, a bad stamp, a string outside its closed set or pattern, a rule id not in the
 * catalogue, a list over the cap or a field Rust would not have written drops the whole line,
 * the way Rust's `deny_unknown_fields` does on read.
 */

type Raw = Record<string, unknown>;

/** `^TL-(MAC|WIN|LNX|ANY)-[0-9]{3}$`, stricter than the watch's check; the catalogue is checked on top. */
export const JOURNAL_RULE_ID_PATTERN = /^TL-(MAC|WIN|LNX|ANY)-[0-9]{3}$/;
/** The shape Rust's `collect::now_iso` writes. */
export const JOURNAL_STAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/** Twelve lowercase hex characters. */
export const ROUND_ID_PATTERN = /^[0-9a-f]{12}$/;

function isRecord(value: unknown): value is Raw {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The pattern and a real instant: a rolled-over date re-serialises differently. */
export function isJournalStamp(value: unknown): value is string {
  if (typeof value !== "string" || !JOURNAL_STAMP_PATTERN.test(value)) {
    return false;
  }
  const ms = Date.parse(value);
  return !Number.isNaN(ms) && new Date(ms).toISOString() === value;
}

const CATALOG_IDS = new WeakMap<RuleCatalog, ReadonlySet<string>>();

function catalogIds(catalog: RuleCatalog): ReadonlySet<string> {
  const cached = CATALOG_IDS.get(catalog);
  if (cached !== undefined) {
    return cached;
  }
  const ids = new Set(catalog.rules.map((rule) => rule.id));
  CATALOG_IDS.set(catalog, ids);
  return ids;
}

/* Field readers: null means the value is not acceptable. */

function word<T extends string>(value: unknown, list: readonly T[]): T | null {
  return typeof value === "string" && (list as readonly string[]).includes(value) ? (value as T) : null;
}

function bool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

/** A non-negative integer, the shape of Rust's u32 and u64. */
function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function boundedCount(value: unknown, max: number): number | null {
  const n = count(value);
  return n !== null && n <= max ? n : null;
}

/** An array within the id cap whose every item parses. */
function list<T>(value: unknown, item: (v: unknown) => T | null): T[] | null {
  if (!Array.isArray(value) || value.length > JOURNAL_LIMITS.maxIdList) {
    return null;
  }
  const out: T[] = [];
  for (const raw of value) {
    const parsed = item(raw);
    if (parsed === null) {
      return null;
    }
    out.push(parsed);
  }
  return out;
}

/** Absent (missing or null, as serde reads an Option) gives an undefined value; present must parse or the field is null. */
function optional<T>(value: unknown, read: (v: unknown) => T | null): { readonly value: T | undefined } | null {
  if (value === undefined || value === null) {
    return { value: undefined };
  }
  const parsed = read(value);
  return parsed === null ? null : { value: parsed };
}

function keysWithin(raw: Raw, allowed: readonly string[]): boolean {
  return Object.keys(raw).every((key) => allowed.includes(key));
}

function ruleId(value: unknown, ids: ReadonlySet<string>): RuleId | null {
  return typeof value === "string" && JOURNAL_RULE_ID_PATTERN.test(value) && ids.has(value) ? (value as RuleId) : null;
}

function fixId(value: unknown, ids: ReadonlySet<string>): FixId | null {
  return word(value, WATCH_ACTION_IDS) ?? ruleId(value, ids);
}

function fixError(value: unknown): FixError | null {
  return word(value, JOURNAL_FIX_ERRORS);
}

function sectionKey(value: unknown): SectionKey | null {
  return word(value, SECTION_KEYS);
}

function unavailableReason(value: unknown): UnavailableReason | null {
  return word(value, UNAVAILABLE_REASONS);
}

function probeId(value: unknown): ProbeId | null {
  return word(value, PROBE_IDS);
}

function watchProvider(value: unknown): WatchModelProvider | null {
  return word(value, WATCH_MODEL_PROVIDERS);
}

function ruleStatus(value: unknown): RuleStatus | null {
  return word(value, JOURNAL_RULE_STATUSES);
}

function interval(value: unknown): WatchInterval | null {
  return typeof value === "number" && (WATCH_INTERVALS as readonly number[]).includes(value) ? (value as WatchInterval) : null;
}

/* Nested shapes, each refusing unknown fields as its Rust struct does. */

function sectionRow(value: unknown): JournalSectionRow | null {
  if (!isRecord(value) || !keysWithin(value, ["key", "ok", "reason"])) {
    return null;
  }
  const key = sectionKey(value.key);
  const ok = bool(value.ok);
  const reason = optional(value.reason, unavailableReason);
  if (key === null || ok === null || reason === null) {
    return null;
  }
  return reason.value === undefined ? { key, ok } : { key, ok, reason: reason.value };
}

function excluded(value: unknown, ids: ReadonlySet<string>): JournalExcluded | null {
  if (!isRecord(value) || !keysWithin(value, ["id", "error"])) {
    return null;
  }
  const id = fixId(value.id, ids);
  const error = fixError(value.error);
  return id === null || error === null ? null : { id, error };
}

/** An exit code or signal number, the shape of Rust's u8. */
function exitNumber(value: unknown): number | null {
  return boundedCount(value, EXIT_NUMBER_MAX);
}

function batchItem(value: unknown, ids: ReadonlySet<string>): JournalBatchItem | null {
  if (!isRecord(value) || !keysWithin(value, ["id", "status", "error", "step", "exit", "exitCode", "exitSignal"])) {
    return null;
  }
  const id = fixId(value.id, ids);
  const status = word(value.status, BATCH_ITEM_STATUSES);
  const error = optional(value.error, fixError);
  const step = optional(value.step, count);
  const exit = optional(value.exit, (v) => word(v, EXIT_WORDS));
  const exitCode = optional(value.exitCode, exitNumber);
  const exitSignal = optional(value.exitSignal, exitNumber);
  if (id === null || status === null || error === null || step === null || exit === null || exitCode === null || exitSignal === null) {
    return null;
  }
  return {
    id,
    status,
    ...(error.value === undefined ? {} : { error: error.value }),
    ...(step.value === undefined ? {} : { step: step.value }),
    ...(exit.value === undefined ? {} : { exit: exit.value }),
    ...(exitCode.value === undefined ? {} : { exitCode: exitCode.value }),
    ...(exitSignal.value === undefined ? {} : { exitSignal: exitSignal.value }),
  };
}

function unavailableProbe(value: unknown): JournalUnavailableProbe | null {
  if (!isRecord(value) || !keysWithin(value, ["id", "reason"])) {
    return null;
  }
  const id = probeId(value.id);
  const reason = word(value.reason, WATCH_UNAVAILABLE_REASONS);
  return id === null || reason === null ? null : { id, reason };
}

function derivedProbe(value: unknown): JournalDerivedProbe | null {
  if (!isRecord(value) || !keysWithin(value, ["id", "outcome"])) {
    return null;
  }
  const id = probeId(value.id);
  const outcome = word(value.outcome, WATCH_PROBE_OUTCOMES);
  return id === null || outcome === null ? null : { id, outcome };
}

function cycleProbes(value: unknown): JournalCycleProbes | null {
  if (!isRecord(value) || !keysWithin(value, ["same", "changed", "unavailable", "skipped", "derived"])) {
    return null;
  }
  const same = list(value.same, probeId);
  const changed = list(value.changed, probeId);
  const unavailable = list(value.unavailable, unavailableProbe);
  const skipped = list(value.skipped, probeId);
  const derived = list(value.derived, derivedProbe);
  if (same === null || changed === null || unavailable === null || skipped === null || derived === null) {
    return null;
  }
  return { same, changed, unavailable, skipped, derived };
}

function watchAi(value: unknown): JournalWatchAi | null {
  if (!isRecord(value) || !keysWithin(value, ["enabled", "provider"])) {
    return null;
  }
  const enabled = bool(value.enabled);
  const provider = optional(value.provider, watchProvider);
  if (enabled === null || provider === null) {
    return null;
  }
  return provider.value === undefined ? { enabled } : { enabled, provider: provider.value };
}

function statusCounts(value: unknown): Readonly<Record<RuleStatus, number>> | null {
  if (!isRecord(value) || !keysWithin(value, JOURNAL_RULE_STATUSES)) {
    return null;
  }
  const out: Partial<Record<RuleStatus, number>> = {};
  for (const status of JOURNAL_RULE_STATUSES) {
    const n = count(value[status]);
    if (n === null) {
      return null;
    }
    out[status] = n;
  }
  return out as Record<RuleStatus, number>;
}

function ruleRow(value: unknown, ids: ReadonlySet<string>): JournalRuleRow | null {
  if (!isRecord(value) || !keysWithin(value, ["ruleId", "status"])) {
    return null;
  }
  const id = ruleId(value.ruleId, ids);
  const status = ruleStatus(value.status);
  return id === null || status === null ? null : { ruleId: id, status };
}

/* One parser per kind, each listing the fields Rust writes. */

type KindParser = (raw: Raw, ids: ReadonlySet<string>) => JournalEvent | null;

const FIELDS: Readonly<Record<JournalKind, readonly string[]>> = {
  app_opened: ["how", "screen", "hidden"],
  checkup_started: ["full"],
  checkup_finished: ["durationMs", "cancelled", "sections"],
  section_rechecked: ["key", "ok", "reason", "durationMs", "polls", "carried"],
  fix_previewed: ["id", "table", "result", "admin", "steps"],
  batch_previewed: ["ids", "excluded", "admin"],
  fix_applied: ["id", "table", "admin", "backend", "outcome", "error", "step", "exit", "exitCode", "exitSignal", "durationMs"],
  batch_applied: ["items", "error", "admin", "backend", "durationMs"],
  watch_cycle: ["index", "trigger", "durationMs", "probes", "signalsChanged", "rating", "floor", "ceiling", "judge", "provider", "notified"],
  watch_investigation: ["roundId", "signalId", "reason", "judge", "modelChosen", "appChosen", "rating"],
  probe_reread: ["probeId", "cycle", "outcome"],
  watch_signal: ["signalId", "action"],
  watch_control: ["action", "minutes"],
  watch_settings: ["enabled", "everyMinutes", "notify", "licensed", "ai"],
  security_activity: ["activity", "source", "outcome", "scope", "itemsChecked", "detections", "skipped", "subjectId", "testFile"],
  notification_shown: ["signalId", "fishyKind", "delivered", "grade"],
  permission_checked: ["fullDiskAccess", "automation", "bundled"],
  permission_asked: ["which"],
  model_call: ["task", "moment", "provider", "startedBy", "outcome", "reason", "durationMs"],
  day_started: ["date"],
  export_made: ["what", "outcome", "bytes"],
  journal_cleared: [],
  report_saved: ["why", "score", "counts", "rules", "fixed", "appeared"],
  rule_action: ["ruleId", "action", "days"],
};

const PARSERS: Readonly<Record<JournalKind, KindParser>> = {
  app_opened: (r) => {
    const how = word(r.how, OPEN_HOWS);
    const screen = optional(r.screen, (v) => word(v, WATCH_OPEN_SCREENS));
    const hidden = bool(r.hidden);
    if (how === null || screen === null || hidden === null) {
      return null;
    }
    return { kind: "app_opened", how, ...(screen.value === undefined ? {} : { screen: screen.value }), hidden };
  },
  checkup_started: (r) => {
    const full = bool(r.full);
    return full === null ? null : { kind: "checkup_started", full };
  },
  checkup_finished: (r) => {
    const durationMs = count(r.durationMs);
    const cancelled = bool(r.cancelled);
    const sections = list(r.sections, sectionRow);
    if (durationMs === null || cancelled === null || sections === null) {
      return null;
    }
    return { kind: "checkup_finished", durationMs, cancelled, sections };
  },
  section_rechecked: (r) => {
    const key = sectionKey(r.key);
    const ok = bool(r.ok);
    const reason = optional(r.reason, unavailableReason);
    const durationMs = count(r.durationMs);
    const polls = count(r.polls);
    const carried = bool(r.carried);
    if (key === null || ok === null || reason === null || durationMs === null || polls === null || carried === null) {
      return null;
    }
    return { kind: "section_rechecked", key, ok, ...(reason.value === undefined ? {} : { reason: reason.value }), durationMs, polls, carried };
  },
  fix_previewed: (r, ids) => {
    const id = fixId(r.id, ids);
    const table = word(r.table, FIX_TABLES);
    const result = r.result === "ok" ? "ok" : fixError(r.result);
    const admin = bool(r.admin);
    const steps = count(r.steps);
    if (id === null || table === null || result === null || admin === null || steps === null) {
      return null;
    }
    return { kind: "fix_previewed", id, table, result, admin, steps };
  },
  batch_previewed: (r, ids) => {
    const idList = list(r.ids, (v) => fixId(v, ids));
    const excludedList = list(r.excluded, (v) => excluded(v, ids));
    const admin = count(r.admin);
    if (idList === null || excludedList === null || admin === null) {
      return null;
    }
    return { kind: "batch_previewed", ids: idList, excluded: excludedList, admin };
  },
  fix_applied: (r, ids) => {
    const id = fixId(r.id, ids);
    const table = word(r.table, FIX_TABLES);
    const admin = bool(r.admin);
    const backend = word(r.backend, FIX_BACKENDS);
    const outcome = word(r.outcome, APPLY_OUTCOMES);
    const error = optional(r.error, fixError);
    const step = optional(r.step, count);
    const exit = optional(r.exit, (v) => word(v, EXIT_WORDS));
    const exitCode = optional(r.exitCode, exitNumber);
    const exitSignal = optional(r.exitSignal, exitNumber);
    const durationMs = count(r.durationMs);
    if (id === null || table === null || admin === null || backend === null || outcome === null || error === null || step === null || exit === null || exitCode === null || exitSignal === null || durationMs === null) {
      return null;
    }
    return {
      kind: "fix_applied",
      id,
      table,
      admin,
      backend,
      outcome,
      ...(error.value === undefined ? {} : { error: error.value }),
      ...(step.value === undefined ? {} : { step: step.value }),
      ...(exit.value === undefined ? {} : { exit: exit.value }),
      ...(exitCode.value === undefined ? {} : { exitCode: exitCode.value }),
      ...(exitSignal.value === undefined ? {} : { exitSignal: exitSignal.value }),
      durationMs,
    };
  },
  batch_applied: (r, ids) => {
    const items = list(r.items, (v) => batchItem(v, ids));
    const error = optional(r.error, fixError);
    const admin = count(r.admin);
    const backend = word(r.backend, FIX_BACKENDS);
    const durationMs = count(r.durationMs);
    if (items === null || error === null || admin === null || backend === null || durationMs === null) {
      return null;
    }
    return { kind: "batch_applied", items, ...(error.value === undefined ? {} : { error: error.value }), admin, backend, durationMs };
  },
  watch_cycle: (r) => {
    const index = count(r.index);
    const trigger = word(r.trigger, CYCLE_TRIGGERS);
    const durationMs = count(r.durationMs);
    const probes = cycleProbes(r.probes);
    const signalsChanged = count(r.signalsChanged);
    const rating = word(r.rating, RATING_ORDER);
    const floor = word(r.floor, RATING_ORDER);
    const ceiling = word(r.ceiling, RATING_ORDER);
    const judge = word(r.judge, JUDGE_WORDS);
    const provider = optional(r.provider, watchProvider);
    const notified = bool(r.notified);
    if (
      index === null ||
      trigger === null ||
      durationMs === null ||
      probes === null ||
      signalsChanged === null ||
      rating === null ||
      floor === null ||
      ceiling === null ||
      judge === null ||
      provider === null ||
      notified === null
    ) {
      return null;
    }
    return {
      kind: "watch_cycle",
      index,
      trigger,
      durationMs,
      probes,
      signalsChanged,
      rating,
      floor,
      ceiling,
      judge,
      ...(provider.value === undefined ? {} : { provider: provider.value }),
      notified,
    };
  },
  watch_investigation: (r) => {
    const roundId = typeof r.roundId === "string" && ROUND_ID_PATTERN.test(r.roundId) ? r.roundId : null;
    const signalId = word(r.signalId, SIGNAL_IDS);
    const reason = optional(r.reason, (v) => word(v, WATCH_ROUND_REASONS));
    const judge = word(r.judge, JUDGE_WORDS);
    const modelChosen = list(r.modelChosen, probeId);
    const appChosen = list(r.appChosen, probeId);
    const rating = word(r.rating, RATING_ORDER);
    if (roundId === null || signalId === null || reason === null || judge === null || modelChosen === null || appChosen === null || rating === null) {
      return null;
    }
    return { kind: "watch_investigation", roundId, signalId, ...(reason.value === undefined ? {} : { reason: reason.value }), judge, modelChosen, appChosen, rating };
  },
  probe_reread: (r) => {
    const id = probeId(r.probeId);
    const cycle = count(r.cycle);
    const outcome = word(r.outcome, WATCH_PROBE_OUTCOMES);
    return id === null || cycle === null || outcome === null ? null : { kind: "probe_reread", probeId: id, cycle, outcome };
  },
  watch_signal: (r) => {
    const signalId = word(r.signalId, SIGNAL_IDS);
    const action = word(r.action, SIGNAL_ACTIONS);
    return signalId === null || action === null ? null : { kind: "watch_signal", signalId, action };
  },
  watch_control: (r) => {
    const action = word(r.action, CONTROL_ACTIONS);
    const minutes = optional(r.minutes, count);
    if (action === null || minutes === null) {
      return null;
    }
    return { kind: "watch_control", action, ...(minutes.value === undefined ? {} : { minutes: minutes.value }) };
  },
  watch_settings: (r) => {
    const enabled = bool(r.enabled);
    const everyMinutes = interval(r.everyMinutes);
    const notify = bool(r.notify);
    const licensed = bool(r.licensed);
    const ai = watchAi(r.ai);
    if (enabled === null || everyMinutes === null || notify === null || licensed === null || ai === null) {
      return null;
    }
    return { kind: "watch_settings", enabled, everyMinutes, notify, licensed, ai };
  },
  security_activity: (r) => {
    const activity = word(r.activity, SECURITY_ACTIVITIES);
    const source = word(r.source, SECURITY_ACTIVITY_SOURCES);
    const outcome = word(r.outcome, SECURITY_ACTIVITY_OUTCOMES);
    const scope = optional(r.scope, (v) => word(v, SECURITY_ACTIVITY_SCOPES));
    const itemsChecked = optional(r.itemsChecked, (v) => boundedCount(v, 4_294_967_295));
    const detections = optional(r.detections, (v) => boundedCount(v, 4_294_967_295));
    const skipped = optional(r.skipped, (v) => boundedCount(v, 4_294_967_295));
    const subjectId = optional(r.subjectId, (v) => typeof v === "string" && /^[0-9a-f]{32}$/.test(v) ? v : null);
    const testFile = optional(r.testFile, bool);
    if (activity === null || source === null || outcome === null || scope === null || itemsChecked === null || detections === null || skipped === null || subjectId === null || testFile === null) return null;
    const noSubject = subjectId.value === undefined && testFile.value === undefined;
    const hasSubjectNoTestFile = subjectId.value !== undefined && testFile.value === undefined;
    const validActivity = (() => {
      switch (activity) {
        case "scan_completed":
          return source === "file_scan" && outcome !== "detected" && noSubject;
        case "detection_recorded":
          return source === "file_scan" && outcome === "detected" && subjectId.value !== undefined
            && testFile.value !== undefined && detections.value === 1;
        case "item_moved_aside":
        case "item_restored":
          return source === "file_scan" && (outcome === "succeeded" || outcome === "partial") && hasSubjectNoTestFile;
        case "process_response_recorded":
          return source === "file_monitor" && subjectId.value !== undefined && testFile.value === undefined;
        case "software_check_completed":
          return source === "software_inventory" && noSubject;
        case "software_update_recorded":
          return source === "software_update" && noSubject;
        case "software_research_completed":
          return source === "advisory_research" && noSubject;
      }
    })();
    if (!validActivity) return null;
    return { kind: "security_activity", activity, source, outcome,
      ...(scope.value === undefined ? {} : { scope: scope.value }),
      ...(itemsChecked.value === undefined ? {} : { itemsChecked: itemsChecked.value }),
      ...(detections.value === undefined ? {} : { detections: detections.value }),
      ...(skipped.value === undefined ? {} : { skipped: skipped.value }),
      ...(subjectId.value === undefined ? {} : { subjectId: subjectId.value }),
      ...(testFile.value === undefined ? {} : { testFile: testFile.value }) };
  },
  notification_shown: (r) => {
    const signalId = word(r.signalId, SIGNAL_IDS);
    const fishyKind = word(r.fishyKind, FISHY_KINDS);
    const delivered = bool(r.delivered);
    // Rust writes the grade since the look banner exists; an older line without it was an act banner.
    const grade = r.grade === undefined ? "act" : word(r.grade, NOTIFICATION_GRADES);
    return signalId === null || fishyKind === null || delivered === null || grade === null ? null : { kind: "notification_shown", signalId, fishyKind, delivered, grade };
  },
  permission_checked: (r) => {
    const fullDiskAccess = word(r.fullDiskAccess, FULL_DISK_WORDS);
    const automation = word(r.automation, AUTOMATION_WORDS);
    const bundled = bool(r.bundled);
    return fullDiskAccess === null || automation === null || bundled === null ? null : { kind: "permission_checked", fullDiskAccess, automation, bundled };
  },
  permission_asked: (r) => {
    const which = word(r.which, PERMISSION_ASKS);
    return which === null ? null : { kind: "permission_asked", which };
  },
  model_call: (r) => {
    const task = word(r.task, MODEL_TASKS);
    const moment = optional(r.moment, (v) => word(v, CALL_MOMENTS));
    const provider = word(r.provider, EXPLAINER_PROVIDERS);
    const startedBy = word(r.startedBy, STARTED_BY_WORDS);
    const outcome = word(r.outcome, CALL_OUTCOMES);
    const reason = optional(r.reason, (v) => word(v, REJECT_REASONS));
    const durationMs = count(r.durationMs);
    if (task === null || moment === null || provider === null || startedBy === null || outcome === null || reason === null || durationMs === null) {
      return null;
    }
    return {
      kind: "model_call",
      task,
      ...(moment.value === undefined ? {} : { moment: moment.value }),
      provider,
      startedBy,
      outcome,
      ...(reason.value === undefined ? {} : { reason: reason.value }),
      durationMs,
    };
  },
  day_started: (r) => (isDayKey(r.date) ? { kind: "day_started", date: r.date } : null),
  export_made: (r) => {
    const what = word(r.what, EXPORT_WHATS);
    const outcome = word(r.outcome, EXPORT_OUTCOMES);
    const bytes = count(r.bytes);
    return what === null || outcome === null || bytes === null ? null : { kind: "export_made", what, outcome, bytes };
  },
  journal_cleared: () => ({ kind: "journal_cleared" }),
  report_saved: (r, ids) => {
    const why = word(r.why, REPORT_WHYS);
    const score = r.score === null ? null : boundedCount(r.score, 100);
    const counts = statusCounts(r.counts);
    const rules = list(r.rules, (v) => ruleRow(v, ids));
    const fixed = list(r.fixed, (v) => ruleId(v, ids));
    const appeared = list(r.appeared, (v) => ruleId(v, ids));
    if (why === null || (score === null && r.score !== null) || counts === null || rules === null || fixed === null || appeared === null) {
      return null;
    }
    return { kind: "report_saved", why, score, counts, rules, fixed, appeared };
  },
  rule_action: (r, ids) => {
    const id = ruleId(r.ruleId, ids);
    const action = word(r.action, RULE_ACTION_WORDS);
    const days = optional(r.days, (v) => boundedCount(v, 30));
    if (id === null || action === null || days === null) {
      return null;
    }
    return { kind: "rule_action", ruleId: id, action, ...(days.value === undefined ? {} : { days: days.value }) };
  },
};

/** One line: null when anything on it is not what Rust would have written. */
export function parseJournalEntry(raw: unknown, catalog: RuleCatalog): JournalEntry | null {
  if (!isRecord(raw) || raw.v !== 1 || !isJournalStamp(raw.at)) {
    return null;
  }
  const kind = word(raw.kind, JOURNAL_KINDS);
  if (kind === null || !keysWithin(raw, ["v", "at", "kind", ...FIELDS[kind]])) {
    return null;
  }
  const event = PARSERS[kind](raw, catalogIds(catalog));
  if (event === null) {
    return null;
  }
  return { v: 1, at: raw.at, ...event };
}

/** The page `journal_read` answers: the lines that parse, in file order, and the file's counts. */
export function parseJournal(page: unknown, catalog: RuleCatalog): JournalPage {
  if (!isRecord(page)) {
    return { entries: [], lines: 0, bytes: 0 };
  }
  const entries: JournalEntry[] = [];
  if (Array.isArray(page.entries)) {
    for (const raw of page.entries) {
      const entry = parseJournalEntry(raw, catalog);
      if (entry !== null) {
        entries.push(entry);
      }
    }
  }
  return { entries, lines: count(page.lines) ?? entries.length, bytes: count(page.bytes) ?? 0 };
}
