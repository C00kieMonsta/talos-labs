import type { RuleId, RuleStatus } from "../../src/domain/finding";
import { SECTION_KEYS, type SectionKey } from "../../src/domain/system-state";
import { MODEL_TASKS, EXPLAINER_PROVIDERS } from "../../src/journal/types";
import type { JournalEntry, JournalEvent, ReportSavedEvent, WatchCycleEvent, JudgeWord } from "../../src/journal/types";
import { PROBE_IDS, type ProbeId, type Rating } from "../../src/ports/watch-port";
import { MACOS_CATALOG } from "../../src/rules/macos/index";

/**
 * Generated journals for the scope tests (docs/design/DESIGN-JOURNAL.md section 8): `week` is the demo's
 * seven days of hourly cycles with the figures of the chip's sample message, `month` the trimming
 * case. The desktop's DemoJournal copies this file; it imports nothing from the tests.
 */

export const SEED_NOW = "2026-10-18T09:12:00.000Z";

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

interface Timed {
  readonly at: number;
  readonly event: JournalEvent;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/** Stamps the events in time order and writes day_started at every UTC day change, as Rust does on the local day. */
export function stampSeed(events: readonly Timed[]): JournalEntry[] {
  const sorted = [...events].sort((a, b) => a.at - b.at);
  const out: JournalEntry[] = [];
  let day: string | null = null;
  for (const { at, event } of sorted) {
    const key = iso(at).slice(0, 10);
    if (key !== day) {
      out.push({ v: 1, at: iso(at), kind: "day_started", date: key });
      day = key;
    }
    out.push({ v: 1, at: iso(at), ...event } as JournalEntry);
  }
  return out;
}

const CATALOG_IDS: readonly RuleId[] = MACOS_CATALOG.rules.map((rule) => rule.id);

/** The fixture's report_saved sample: four failing, two to review, two unknown, the rest passing. */
export const WEEK_STATUSES: Readonly<Record<RuleId, RuleStatus>> = Object.fromEntries(
  CATALOG_IDS.map((id) => {
    const status: RuleStatus = ["TL-MAC-002", "TL-MAC-007", "TL-MAC-011", "TL-MAC-020"].includes(id)
      ? "fail"
      : ["TL-MAC-004", "TL-MAC-013"].includes(id)
        ? "review"
        : ["TL-MAC-018", "TL-MAC-019"].includes(id)
          ? "unknown"
          : "pass";
    return [id, status];
  }),
) as Record<RuleId, RuleStatus>;

export function reportSaved(why: ReportSavedEvent["why"], score: number | null, statuses: Readonly<Record<RuleId, RuleStatus>>, fixed: readonly RuleId[], appeared: readonly RuleId[]): ReportSavedEvent {
  const counts: Record<RuleStatus, number> = { pass: 0, fail: 0, review: 0, unknown: 0, not_applicable: 0 };
  const rules = CATALOG_IDS.map((ruleId) => {
    const status = statuses[ruleId] ?? "pass";
    counts[status] += 1;
    return { ruleId, status };
  });
  return { kind: "report_saved", why, score, counts, rules, fixed, appeared };
}

/** The 22 probes of a timer sweep: every probe but the two derived ones, the two the seed treats apart and the full-check one. */
export const SWEEP: readonly ProbeId[] = PROBE_IDS.filter(
  (id) => !["probe.firewall", "probe.listeners", "probe.library_apps", "probe.persistence_signatures", "probe.app_signatures"].includes(id),
);

export interface CycleOptions {
  readonly index: number;
  readonly changed?: boolean;
  readonly judge?: JudgeWord;
  readonly rating?: Rating;
  /** How probe.listeners read: unavailable on an unsigned build, or same. */
  readonly listeners?: "unsigned_build" | "same";
  readonly notified?: boolean;
}

export function cycle(options: CycleOptions): WatchCycleEvent {
  const changed = options.changed ?? false;
  const judge = options.judge ?? "not_called";
  const listeners = options.listeners ?? "unsigned_build";
  const same: ProbeId[] = [...SWEEP];
  if (!changed) same.push("probe.firewall");
  if (listeners === "same") same.push("probe.listeners");
  return {
    kind: "watch_cycle",
    index: options.index,
    trigger: "timer",
    durationMs: 5100,
    probes: {
      same,
      changed: changed ? ["probe.firewall"] : [],
      unavailable: listeners === "unsigned_build" ? [{ id: "probe.listeners", reason: "unsigned_build" }] : [],
      skipped: ["probe.library_apps"],
      derived: [
        { id: "probe.persistence_signatures", outcome: "same" },
        { id: "probe.app_signatures", outcome: "same" },
      ],
    },
    signalsChanged: changed ? 1 : 0,
    rating: options.rating ?? (changed ? "keep_an_eye" : "calm"),
    floor: "calm",
    ceiling: "act_now",
    judge,
    ...(judge === "not_called" ? {} : { provider: "chatgpt" as const }),
    notified: options.notified ?? false,
  };
}

function checkupSections(unavailable: Readonly<Partial<Record<SectionKey, "needs_full_disk_access" | "needs_automation_permission">>>): JournalEvent {
  return {
    kind: "checkup_finished",
    durationMs: 41_800,
    cancelled: false,
    sections: SECTION_KEYS.map((key) => {
      const reason = unavailable[key];
      return reason === undefined ? { key, ok: true } : { key, ok: false, reason };
    }),
  };
}

export interface WeekSeedOptions {
  readonly listeners?: "unsigned_build" | "same";
}

/**
 * Seven days of hourly cycles (168, the newest twelve minutes ago) with two changes, one check-up
 * three hours ago with browsers and loginItems unavailable, three fixes of which one did not change
 * and one failed, and 31 model calls: 24 by the watch (one failed) and 7 in the chat.
 */
export function weekSeed(now: Date = new Date(SEED_NOW), options: WeekSeedOptions = {}): JournalEntry[] {
  const T = now.getTime();
  const start = T - 7 * DAY;
  const events: Timed[] = [];
  const push = (at: number, event: JournalEvent): void => {
    events.push({ at, event });
  };
  push(start, { kind: "app_opened", how: "launch", hidden: true });
  push(start + MINUTE, { kind: "watch_settings", enabled: true, everyMinutes: 60, notify: true, licensed: true, ai: { enabled: true, provider: "chatgpt" } });
  push(start + 2 * MINUTE, { kind: "permission_checked", fullDiskAccess: "denied", automation: "not_determined", bundled: true });
  for (let k = 167; k >= 0; k -= 1) {
    const at = T - 12 * MINUTE - k * HOUR;
    const changed = k === 100 || k === 30;
    const judged = k % 7 === 0;
    const judgeFailed = k === 161;
    if (judged) {
      push(at - 5_000, { kind: "model_call", task: "watch", provider: "chatgpt", startedBy: "app", outcome: judgeFailed ? "timeout" : "ok", durationMs: 2300 });
    }
    if (k === 100) {
      push(at - 3_000, { kind: "watch_investigation", roundId: "3fa9c2e71b04", signalId: "sig.firewall", reason: "ai_off", judge: "not_called", modelChosen: [], appChosen: ["probe.firewall", "probe.listeners"], rating: "keep_an_eye" });
      push(at - 2_000, { kind: "notification_shown", signalId: "sig.firewall", fishyKind: "guard", delivered: true, grade: "act" });
      push(at + 10 * MINUTE, { kind: "watch_signal", signalId: "sig.firewall", action: "that_was_me" });
    }
    push(at, cycle({ index: 168 - k, changed, judge: judged ? (judgeFailed ? "failed" : "answered") : "not_called", notified: k === 100, ...(options.listeners === undefined ? {} : { listeners: options.listeners }) }));
  }
  const checkup = T - 3 * HOUR;
  push(checkup, { kind: "checkup_started", full: true });
  push(checkup + 42_000, checkupSections({ loginItems: "needs_automation_permission", browsers: "needs_full_disk_access" }));
  push(checkup + 43_000, reportSaved("landing", 72, WEEK_STATUSES, [], []));
  const afterFirst: Record<RuleId, RuleStatus> = { ...WEEK_STATUSES, "TL-MAC-002": "pass" };
  const fix1 = T - 170 * MINUTE;
  push(fix1 - 20_000, { kind: "fix_previewed", id: "TL-MAC-002", table: "fix", result: "ok", admin: true, steps: 1 });
  push(fix1, { kind: "fix_applied", id: "TL-MAC-002", table: "fix", admin: true, backend: "authorization", outcome: "ok", exit: "zero", durationMs: 3200 });
  push(fix1 + 40_000, reportSaved("fix", 74, afterFirst, ["TL-MAC-002"], []));
  const fix2 = T - 160 * MINUTE;
  push(fix2 - 20_000, { kind: "fix_previewed", id: "TL-MAC-007", table: "fix", result: "ok", admin: true, steps: 1 });
  push(fix2, { kind: "fix_applied", id: "TL-MAC-007", table: "fix", admin: true, backend: "authorization", outcome: "ok", exit: "zero", durationMs: 2900 });
  push(fix2 + 40_000, reportSaved("fix", 74, afterFirst, [], []));
  const fix3 = T - 150 * MINUTE;
  push(fix3, { kind: "fix_applied", id: "TL-MAC-011", table: "fix", admin: false, backend: "osascript", outcome: "failed", error: "command_failed", step: 0, exit: "unknown", durationMs: 900 });
  for (let i = 0; i < 7; i += 1) {
    push(T - 140 * MINUTE + i * 5 * MINUTE, { kind: "model_call", task: "chat", provider: "chatgpt", startedBy: "person", outcome: "ok", durationMs: 4100 });
  }
  push(T - 100 * MINUTE, { kind: "rule_action", ruleId: "TL-MAC-004", action: "snoozed", days: 7 });
  push(T - 99 * MINUTE, { kind: "rule_action", ruleId: "TL-MAC-013", action: "snoozed", days: 1 });
  push(T - 98 * MINUTE, { kind: "rule_action", ruleId: "TL-MAC-018", action: "accepted" });
  push(T - 2 * HOUR, { kind: "export_made", what: "log", outcome: "saved", bytes: 48_213 });
  return stampSeed(events);
}

const BATCH_RULES: readonly RuleId[] = ["TL-MAC-001", "TL-MAC-002", "TL-MAC-003", "TL-MAC-005", "TL-MAC-006", "TL-MAC-007", "TL-MAC-008", "TL-MAC-009", "TL-MAC-011", "TL-MAC-020"];

/**
 * Thirty days of hourly cycles on an unsigned build without Full Disk Access, a check-up and a
 * ten-rule batch every day, and calls on every task and every provider: the trimming case.
 */
export function monthSeed(now: Date = new Date(SEED_NOW)): JournalEntry[] {
  const T = now.getTime();
  const start = T - 30 * DAY;
  const events: Timed[] = [];
  const push = (at: number, event: JournalEvent): void => {
    events.push({ at, event });
  };
  push(start, { kind: "watch_settings", enabled: true, everyMinutes: 60, notify: true, licensed: true, ai: { enabled: true, provider: "claude_plan" } });
  push(start + MINUTE, { kind: "permission_checked", fullDiskAccess: "denied", automation: "denied", bundled: false });
  for (let k = 719; k >= 0; k -= 1) {
    const at = T - 12 * MINUTE - k * HOUR;
    const changed = k % 50 === 0;
    const judged = k % 6 === 0;
    if (judged) {
      push(at - 5_000, { kind: "model_call", task: "watch", provider: "claude_plan", startedBy: "app", outcome: k % 60 === 0 ? "limit_reached" : "ok", durationMs: 3100 });
    }
    push(at, cycle({ index: 720 - k, changed, judge: judged ? "answered" : "not_called", rating: changed ? (k % 100 === 0 ? "act_now" : "keep_an_eye") : "calm" }));
  }
  const unreadable = { browsers: "needs_full_disk_access", dotfiles: "needs_full_disk_access", ssh: "needs_full_disk_access", loginItems: "needs_automation_permission" } as const;
  for (let d = 0; d < 30; d += 1) {
    const checkup = start + d * DAY + 10 * HOUR;
    push(checkup, { kind: "checkup_started", full: true });
    push(checkup + 40_000, checkupSections(unreadable));
    push(checkup + 41_000, reportSaved("landing", 60 + d, WEEK_STATUSES, [], []));
    const batch = checkup + 5 * MINUTE;
    push(batch - 10_000, { kind: "batch_previewed", ids: BATCH_RULES, excluded: [{ id: "TL-MAC-029", error: "invalid_choice" }], admin: 4 });
    push(batch, {
      kind: "batch_applied",
      items: BATCH_RULES.map((id, i) => (i === 9 ? { id, status: "not_run" as const } : i === 8 ? { id, status: "failed" as const, error: "command_failed" as const, step: 0, exit: "nonzero" as const } : { id, status: "done" as const, exit: "zero" as const })),
      admin: 4,
      backend: "authorization",
      durationMs: 9_400,
    });
    const after: Record<RuleId, RuleStatus> = { ...WEEK_STATUSES, "TL-MAC-002": "pass", "TL-MAC-007": "review" };
    push(batch + 50_000, reportSaved("batch", 70 + d, after, ["TL-MAC-002"], []));
  }
  let i = 0;
  for (const task of MODEL_TASKS) {
    for (const provider of EXPLAINER_PROVIDERS) {
      if (task === "watch") continue;
      const at = start + 12 * HOUR + i * 2 * HOUR;
      push(at, { kind: "model_call", task, provider, startedBy: task === "checkup" ? "app" : "person", outcome: "ok", durationMs: 3000, ...(task === "checkup" ? { moment: "plan" as const } : {}) });
      push(at + MINUTE, { kind: "model_call", task, provider, startedBy: task === "checkup" ? "app" : "person", outcome: "timeout", durationMs: 30_000, ...(task === "checkup" ? { moment: "end" as const } : {}) });
      i += 1;
    }
  }
  push(T - DAY, { kind: "rule_action", ruleId: "TL-MAC-004", action: "reminder", days: 1 });
  push(T - DAY + MINUTE, { kind: "rule_action", ruleId: "TL-MAC-013", action: "accepted" });
  push(T - 2 * HOUR, { kind: "export_made", what: "writeup", outcome: "saved", bytes: 12_000 });
  return stampSeed(events);
}
