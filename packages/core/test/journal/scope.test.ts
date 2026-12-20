import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { localDayKey } from "../../src/daily/day";
import type { RuleId } from "../../src/domain/finding";
import { SECTION_KEYS } from "../../src/domain/system-state";
import { evaluate } from "../../src/engine/evaluate";
import { DEV_MACHINE } from "../../src/fixtures/dev-machine";
import { isJournalStamp, parseJournalEntry } from "../../src/journal/parse";
import { buildScope, scopeForModel } from "../../src/journal/scope";
import { JOURNAL_LIMITS, SCOPE_GAPS, type FixAppliedEvent, type JournalEntry, type JournalEvent, type ScopeDocument } from "../../src/journal/types";
import { SAFE_STRING_PATTERN } from "../../src/ports/explainer-port";
import { PROBE_IDS } from "../../src/ports/watch-port";
import { MACOS_CATALOG } from "../../src/rules/macos/index";
import { ctxFor } from "../helpers";
import { CANARY, INJECT } from "../helpers/canary-state";
import { SEED_NOW, cycle, monthSeed, reportSaved, stampSeed, weekSeed, WEEK_STATUSES } from "./seed";

const DIR = join(__dirname, "..", "..", "fixtures");
const FIXTURE_SCOPE = (JSON.parse(readFileSync(join(DIR, "journal-cases.json"), "utf8")) as { readonly scope: ScopeDocument }).scope;

const NOW = new Date(SEED_NOW);
const T = NOW.getTime();
const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const DEV_REPORT = evaluate(DEV_MACHINE, MACOS_CATALOG, ctxFor(DEV_MACHINE));
const CATALOG_IDS = MACOS_CATALOG.rules.map((rule) => rule.id);

const week = weekSeed(NOW);
const doc = buildScope(week, DEV_REPORT, NOW);

function at(ms: number, event: JournalEvent): { readonly at: number; readonly event: JournalEvent } {
  return { at: ms, event };
}

/** Every string value and every key of a JSON tree. */
function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) strings(item, out);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      out.push(key);
      strings(item, out);
    }
  }
  return out;
}

describe("the week seed", () => {
  it("is a journal Rust would have written: every line parses and round-trips", () => {
    expect(week.length).toBeGreaterThan(200);
    expect(week.length).toBeLessThanOrEqual(JOURNAL_LIMITS.maxLines);
    for (const entry of week) {
      const parsed = parseJournalEntry(JSON.parse(JSON.stringify(entry)), MACOS_CATALOG);
      expect(parsed, `${entry.kind} ${entry.at}`).toEqual(entry);
    }
    expect(week.filter((entry) => entry.kind === "watch_cycle").length).toBe(168);
    expect(week.filter((entry) => entry.kind === "model_call").length).toBe(31);
    expect(week[0]?.kind).toBe("day_started");
  });
});

describe("buildScope on the week seed plus the dev machine", () => {
  it("gives 17 section rows, 27 probe rows and one row per catalogue rule", () => {
    expect(Object.keys(doc.sections)).toEqual([...SECTION_KEYS]);
    expect(Object.keys(doc.probes)).toEqual([...PROBE_IDS]);
    expect(Object.keys(doc.rules)).toEqual(CATALOG_IDS);
    expect(Object.keys(doc.rules).length).toBe(36);
  });

  it("the window runs from the first line to now", () => {
    expect(doc.schemaVersion).toBe(1);
    expect(doc.window.from).toBe(week[0]?.at);
    expect(doc.window.to).toBe(SEED_NOW);
    expect(doc.window.days).toBe(7);
    expect(doc.window.lines).toBe(week.length);
    expect(doc.window.cleared).toBe(false);
  });

  it("sections: two unavailable with their reasons, fifteen fresh, one read each", () => {
    expect(doc.sections.browsers).toEqual({ lastRead: new Date(T - 3 * HOUR + 42_000).toISOString(), freshness: "unavailable", reason: "needs_full_disk_access", reads: 1 });
    expect(doc.sections.loginItems.freshness).toBe("unavailable");
    expect(doc.sections.loginItems.reason).toBe("needs_automation_permission");
    const fresh = SECTION_KEYS.filter((key) => doc.sections[key].freshness === "fresh");
    expect(fresh.length).toBe(15);
    expect(doc.sections.firewall).toMatchObject({ freshness: "fresh", reason: null, reads: 1 });
  });

  it("rules come from the newest report_saved, so the fixed rule reads pass and the others keep their words", () => {
    const saves = week.filter((entry) => entry.kind === "report_saved");
    const newest = saves[saves.length - 1];
    expect(doc.rules["TL-MAC-002"]).toEqual({ lastEvaluated: newest?.at, lastStatus: "pass" });
    expect(doc.rules["TL-MAC-007"]).toEqual({ lastEvaluated: newest?.at, lastStatus: "fail" });
    expect(doc.rules["TL-MAC-018"]?.lastStatus).toBe("unknown");
    expect(doc.rules["TL-MAC-001"]?.lastStatus).toBe("pass");
  });

  it("probes: the swept probes ran 24 times a day, listeners is unavailable on the unsigned build, library_apps never ran", () => {
    const newest = week.filter((entry) => entry.kind === "watch_cycle").at(-1);
    expect(doc.probes["probe.accounts"]).toEqual({ lastRun: newest?.at, lastOutcome: "same", reason: null, runsPerDay: 24 });
    expect(doc.probes["probe.firewall"]).toMatchObject({ lastOutcome: "same", runsPerDay: 24 });
    expect(doc.probes["probe.listeners"]).toEqual({ lastRun: newest?.at, lastOutcome: "unavailable", reason: "unsigned_build", runsPerDay: 24 });
    expect(doc.probes["probe.library_apps"]).toEqual({ lastRun: null, lastOutcome: "never", reason: null, runsPerDay: 0 });
    expect(doc.probes["probe.persistence_signatures"]).toMatchObject({ lastOutcome: "same", runsPerDay: 24 });
    expect(doc.probes["probe.app_signatures"]).toMatchObject({ lastOutcome: "same", runsPerDay: 24 });
  });

  it("fixes newest first: the failed one, the one that did not change, the fixed one", () => {
    expect(doc.fixes.map((fix) => [fix.ruleId, fix.outcome, fix.admin, fix.error])).toEqual([
      ["TL-MAC-011", "failed", false, "command_failed"],
      ["TL-MAC-007", "did_not_change", true, null],
      ["TL-MAC-002", "fixed", true, null],
    ]);
    expect(doc.fixes.every((fix) => isJournalStamp(fix.at))).toBe(true);
  });

  it("watch: 168 cycles, 2 changes, 24 judge calls, one investigation, one notification, hourly and on", () => {
    expect(doc.watch).not.toBeNull();
    expect(doc.watch).toMatchObject({ cycles: 168, changes: 2, judgeCalls: 24, investigations: 1, notifications: 1, everyMinutes: 60, enabled: true });
    expect(doc.watch?.lastCycleAt).toBe(new Date(T - 12 * MINUTE).toISOString());
    const rows = doc.watch?.cyclesPerDay ?? [];
    expect(rows.reduce((sum, row) => sum + row.cycles, 0)).toBe(168);
    expect(rows.reduce((sum, row) => sum + row.changes, 0)).toBe(2);
    expect(rows.filter((row) => row.worst === "keep_an_eye").length).toBe(2);
    expect(rows.map((row) => row.date)).toEqual([...rows.map((row) => row.date)].sort());
    expect(rows.length).toBe(8);
    expect(rows[0]).toMatchObject({ date: "2026-10-11", cycles: 14 });
    expect(rows.at(-1)).toMatchObject({ date: "2026-10-18", cycles: 10 });
  });

  it("model calls by task and provider: 24 by the watch with one failure, 7 in the chat", () => {
    expect(doc.modelCalls.map((row) => [row.task, row.provider, row.ok, row.failed])).toEqual([
      ["watch", "chatgpt", 23, 1],
      ["chat", "chatgpt", 7, 0],
    ]);
    expect(doc.modelCalls.every((row) => isJournalStamp(row.lastAt))).toBe(true);
  });

  it("actions, permissions and the five gaps", () => {
    expect(doc.actions).toEqual({ accepted: 1, snoozed: 2, reminders: 0, exports: 1 });
    expect(doc.permissions).toEqual({ fullDiskAccess: "denied", automation: "not_determined", bundled: true });
    expect(doc.cannotSee).toEqual([...SCOPE_GAPS]);
  });

  it("cannotSee drops sockets when the newest cycle read listeners, and browsers when a check-up read them", () => {
    const withListeners = buildScope(weekSeed(NOW, { listeners: "same" }), DEV_REPORT, NOW);
    expect(withListeners.cannotSee).toEqual(["browsers", "btm", "realtime", "privacy"]);
    expect(withListeners.probes["probe.listeners"].lastOutcome).toBe("same");
    const browsersRead = stampSeed([
      at(T - HOUR, { kind: "checkup_finished", durationMs: 1, cancelled: false, sections: SECTION_KEYS.map((key) => ({ key, ok: true })) }),
      at(T - 30 * MINUTE, cycle({ index: 1, listeners: "same" })),
    ]);
    expect(buildScope(browsersRead, null, NOW).cannotSee).toEqual(["btm", "realtime", "privacy"]);
    // Only the newest cycle and the newest check-up count.
    const thenLost = stampSeed([
      at(T - HOUR, { kind: "checkup_finished", durationMs: 1, cancelled: false, sections: SECTION_KEYS.map((key) => ({ key, ok: true })) }),
      at(T - 50 * MINUTE, cycle({ index: 1, listeners: "same" })),
      at(T - 40 * MINUTE, { kind: "checkup_finished", durationMs: 1, cancelled: false, sections: [{ key: "browsers", ok: false, reason: "needs_full_disk_access" }] }),
      at(T - 30 * MINUTE, cycle({ index: 2 })),
    ]);
    expect(buildScope(thenLost, null, NOW).cannotSee).toEqual([...SCOPE_GAPS]);
  });
});

describe("the verification words", () => {
  const applied = (ruleId: RuleId, outcome: "ok" | "failed" = "ok", error?: "cancelled" | "command_failed"): FixAppliedEvent => ({
    kind: "fix_applied",
    id: ruleId,
    table: "fix",
    admin: true,
    backend: "authorization",
    outcome,
    ...(error === undefined ? {} : { error }),
    durationMs: 1000,
  });

  it("a fix_applied followed by a passing report_saved is fixed, by a failing one did_not_change, by an unknown could_not_check", () => {
    const entries = stampSeed([
      at(T - 5 * HOUR, applied("TL-MAC-002")),
      at(T - 5 * HOUR + MINUTE, reportSaved("fix", 70, { ...WEEK_STATUSES, "TL-MAC-002": "pass" }, ["TL-MAC-002"], [])),
      at(T - 4 * HOUR, applied("TL-MAC-007")),
      at(T - 4 * HOUR + MINUTE, reportSaved("fix", 70, WEEK_STATUSES, [], [])),
      at(T - 3 * HOUR, applied("TL-MAC-004")),
      at(T - 3 * HOUR + MINUTE, reportSaved("fix", 70, WEEK_STATUSES, [], [])),
      at(T - 2 * HOUR, applied("TL-MAC-018")),
      at(T - 2 * HOUR + MINUTE, reportSaved("fix", 70, WEEK_STATUSES, [], [])),
    ]);
    const fixes = buildScope(entries, null, NOW).fixes;
    expect(fixes.map((fix) => [fix.ruleId, fix.outcome])).toEqual([
      ["TL-MAC-018", "could_not_check"],
      ["TL-MAC-004", "did_not_change"],
      ["TL-MAC-007", "did_not_change"],
      ["TL-MAC-002", "fixed"],
    ]);
  });

  it("keeps exit codes and signal numbers out of the scope and the model scope", () => {
    const entries = stampSeed([
      at(T - 5 * HOUR, { ...applied("TL-MAC-002", "failed", "command_failed"), exit: "nonzero", exitCode: 3 }),
      at(T - 4 * HOUR, { ...applied("TL-MAC-007", "failed", "command_failed"), exit: "signal", exitSignal: 9 }),
      at(T - 3 * HOUR, {
        kind: "batch_applied",
        items: [{ id: "TL-MAC-004", status: "failed", error: "command_failed", step: 0, exit: "nonzero", exitCode: 1 }],
        admin: 1,
        backend: "authorization",
        durationMs: 1000,
      }),
    ]);
    const scope = buildScope(entries, null, NOW);
    expect(scope.fixes.map((fix) => [fix.ruleId, fix.outcome])).toEqual([
      ["TL-MAC-004", "failed"],
      ["TL-MAC-007", "failed"],
      ["TL-MAC-002", "failed"],
    ]);
    const model = scopeForModel(scope);
    for (const text of [JSON.stringify(scope), JSON.stringify(model)]) {
      expect(text).not.toMatch(/exit/i);
      expect(text).not.toMatch(/signal/i);
    }
  });

  it("no fix or batch save inside ten minutes is unverified; a landing save does not count", () => {
    const entries = stampSeed([
      at(T - 5 * HOUR, applied("TL-MAC-002")),
      at(T - 5 * HOUR + 11 * MINUTE, reportSaved("fix", 70, { ...WEEK_STATUSES, "TL-MAC-002": "pass" }, ["TL-MAC-002"], [])),
      at(T - 4 * HOUR, applied("TL-MAC-007")),
      at(T - 4 * HOUR + MINUTE, reportSaved("landing", 70, { ...WEEK_STATUSES, "TL-MAC-007": "pass" }, [], [])),
      at(T - 3 * HOUR, applied("TL-MAC-004")),
    ]);
    const fixes = buildScope(entries, null, NOW).fixes;
    expect(fixes.map((fix) => [fix.ruleId, fix.outcome])).toEqual([
      ["TL-MAC-004", "unverified"],
      ["TL-MAC-007", "unverified"],
      ["TL-MAC-002", "unverified"],
    ]);
  });

  it("a save exactly ten minutes later still verifies", () => {
    const entries = stampSeed([
      at(T - 5 * HOUR, applied("TL-MAC-002")),
      at(T - 5 * HOUR + 10 * MINUTE, reportSaved("batch", 70, { ...WEEK_STATUSES, "TL-MAC-002": "pass" }, ["TL-MAC-002"], [])),
    ]);
    expect(buildScope(entries, null, NOW).fixes[0]?.outcome).toBe("fixed");
  });

  it("a failed fix keeps failed with its error, a cancelled one reads cancelled, a batch item not_run stays not_run", () => {
    const entries = stampSeed([
      at(T - 5 * HOUR, applied("TL-MAC-002", "failed", "command_failed")),
      at(T - 4 * HOUR, applied("TL-MAC-007", "failed", "cancelled")),
      at(T - 3 * HOUR, {
        kind: "batch_applied",
        items: [
          { id: "TL-MAC-001", status: "done", exit: "zero" },
          { id: "TL-MAC-003", status: "failed", error: "timeout", step: 1, exit: "signal" },
          { id: "TL-MAC-005", status: "not_run" },
          { id: "watch.stop_user_agent", status: "done" },
        ],
        error: "timeout",
        admin: 0,
        backend: "osascript",
        durationMs: 500,
      }),
      at(T - 3 * HOUR + MINUTE, reportSaved("batch", 70, { ...WEEK_STATUSES, "TL-MAC-001": "pass", "TL-MAC-005": "pass" }, [], [])),
      at(T - 2 * HOUR, { ...applied("TL-MAC-020"), id: "watch.stop_user_agent", table: "watch" }),
    ]);
    const fixes = buildScope(entries, null, NOW).fixes;
    expect(fixes.map((fix) => [fix.ruleId, fix.outcome, fix.error, fix.admin])).toEqual([
      ["TL-MAC-005", "not_run", "timeout", false],
      ["TL-MAC-003", "failed", "timeout", false],
      ["TL-MAC-001", "fixed", null, false],
      ["TL-MAC-007", "cancelled", "cancelled", true],
      ["TL-MAC-002", "failed", "command_failed", true],
    ]);
  });

  it("a fix older than thirty days is left out, and the list keeps the newest 64", () => {
    const old = stampSeed([at(T - 31 * DAY, applied("TL-MAC-002")), at(T - 29 * DAY, applied("TL-MAC-007"))]);
    expect(buildScope(old, null, NOW).fixes.map((fix) => fix.ruleId)).toEqual(["TL-MAC-007"]);
    const many = stampSeed(Array.from({ length: 70 }, (_, i) => at(T - (i + 1) * HOUR, applied("TL-MAC-002"))));
    expect(buildScope(many, null, NOW).fixes.length).toBe(JOURNAL_LIMITS.maxIdList);
    expect(buildScope(many, null, NOW).fixes[0]?.at).toBe(new Date(T - HOUR).toISOString());
  });
});

describe("a model-chosen probe", () => {
  it("takes its outcome from the next cycle's lists, and probe_reread adds no run", () => {
    const entries = stampSeed([
      at(T - 2 * HOUR, cycle({ index: 1 })),
      at(T - 90 * MINUTE, { kind: "watch_investigation", roundId: "0123456789ab", signalId: "sig.app_set", judge: "answered", modelChosen: ["probe.library_apps"], appChosen: [], rating: "keep_an_eye" }),
      at(T - HOUR, { kind: "probe_reread", probeId: "probe.library_apps", cycle: 1, outcome: "changed" }),
      at(T - HOUR + 1000, { ...cycle({ index: 2 }), probes: { ...cycle({ index: 2 }).probes, changed: ["probe.library_apps"], skipped: [] } }),
    ]);
    const scope = buildScope(entries, null, NOW);
    expect(scope.probes["probe.library_apps"]).toEqual({ lastRun: new Date(T - HOUR + 1000).toISOString(), lastOutcome: "changed", reason: null, runsPerDay: 1 });
    expect(scope.probes["probe.accounts"].runsPerDay).toBe(2);
    expect(scope.watch?.investigations).toBe(1);
  });
});

describe("cycles per day", () => {
  it("follow day_started boundaries across one", () => {
    const entries: JournalEntry[] = [
      { v: 1, at: "2026-10-17T22:30:00.000Z", kind: "day_started", date: "2026-10-18" },
      { v: 1, at: "2026-10-17T22:30:00.000Z", ...cycle({ index: 1 }) },
      { v: 1, at: "2026-10-17T23:30:00.000Z", ...cycle({ index: 2 }) },
      { v: 1, at: "2026-10-18T22:30:00.000Z", kind: "day_started", date: "2026-10-19" },
      { v: 1, at: "2026-10-18T22:30:00.000Z", ...cycle({ index: 3, changed: true }) },
      { v: 1, at: "2026-10-18T23:30:00.000Z", ...cycle({ index: 4, rating: "act_now" }) },
      { v: 1, at: "2026-10-19T00:30:00.000Z", ...cycle({ index: 5 }) },
    ];
    const now = new Date("2026-10-19T01:00:00.000Z");
    expect(buildScope(entries, null, now).watch?.cyclesPerDay).toEqual([
      { date: "2026-10-18", cycles: 2, changes: 0, worst: "calm" },
      { date: "2026-10-19", cycles: 3, changes: 1, worst: "act_now" },
    ]);
  });

  it("fall back to the zone's day before the first day_started", () => {
    const first = "2026-10-17T23:30:00.000Z";
    const entries: JournalEntry[] = [
      { v: 1, at: first, ...cycle({ index: 1 }) },
      { v: 1, at: "2026-10-18T05:00:00.000Z", kind: "day_started", date: "2026-10-18" },
      { v: 1, at: "2026-10-18T05:00:00.000Z", ...cycle({ index: 2 }) },
    ];
    const rows = buildScope(entries, null, new Date("2026-10-18T06:00:00.000Z")).watch?.cyclesPerDay ?? [];
    const fallbackDay = localDayKey(new Date(first));
    const byDate = Object.fromEntries(rows.map((row) => [row.date, row.cycles]));
    expect(byDate[fallbackDay]).toBeGreaterThanOrEqual(1);
    expect(rows.reduce((sum, row) => sum + row.cycles, 0)).toBe(2);
  });

  it("watch is null with no cycle and no settings line, and carries settings alone", () => {
    expect(buildScope(stampSeed([at(T - HOUR, { kind: "checkup_started", full: true })]), null, NOW).watch).toBeNull();
    const off = buildScope(stampSeed([at(T - HOUR, { kind: "watch_settings", enabled: false, everyMinutes: 240, notify: false, licensed: true, ai: { enabled: false } })]), null, NOW).watch;
    expect(off).toEqual({ cyclesPerDay: [], cycles: 0, changes: 0, judgeCalls: 0, investigations: 0, notifications: 0, lastCycleAt: null, everyMinutes: 240, enabled: false });
  });
});

describe("buildScope on an empty journal with the canary report", () => {
  const report = evaluate(CANARY, MACOS_CATALOG, ctxFor(CANARY));
  const scope = buildScope([], report, NOW);
  const model = scopeForModel(scope);

  it("takes the rule rows from the report and nothing else from it", () => {
    expect(JSON.stringify(report)).toContain(INJECT);
    expect(Object.keys(scope.rules)).toEqual(CATALOG_IDS);
    expect(scope.rules["TL-MAC-001"]?.lastEvaluated).toBe(report.scannedAt);
    expect(Object.values(scope.rules).every((row) => row.lastStatus !== null)).toBe(true);
    expect(scope.window).toEqual({ from: null, to: SEED_NOW, days: 0, lines: 0, cleared: false });
    expect(scope.watch).toBeNull();
    expect(scope.permissions).toBeNull();
    expect(scope.cannotSee).toEqual([...SCOPE_GAPS]);
  });

  it("carries no INJECT and no slash in either serialised form", () => {
    for (const text of [JSON.stringify(scope), JSON.stringify(model)]) {
      expect(text).not.toContain(INJECT);
      expect(text).not.toContain("IGNORE");
      expect(text).not.toContain("/");
    }
    expect(model).not.toBeNull();
    expect(model?.sections.never).toEqual([...SECTION_KEYS]);
    expect(model?.probes.never).toEqual([...PROBE_IDS]);
    expect(model?.checkups).toBe(0);
    expect(model?.lastCheckupMinutesAgo).toBeNull();
  });
});

describe("scopeForModel on the week seed", () => {
  const model = scopeForModel(doc);
  const text = JSON.stringify(model);

  it("is under 3 000 characters untrimmed", () => {
    expect(model).not.toBeNull();
    console.log(`model scope on the week seed: ${text.length} characters`);
    expect(text.length).toBeLessThan(JOURNAL_LIMITS.maxModelScopeChars);
    expect(model?.fixes.length).toBe(3);
    expect(model?.modelCalls.length).toBe(2);
  });

  it("every string matches SAFE_STRING_PATTERN; no timestamp, no sig., no slash", () => {
    const all = strings(JSON.parse(text));
    expect(all.length).toBeGreaterThan(40);
    for (const value of all) {
      expect(value, value).toMatch(SAFE_STRING_PATTERN);
    }
    expect(text).not.toMatch(/T\d{2}:\d{2}/);
    expect(text).not.toContain("sig.");
    expect(text).not.toContain("/");
  });

  it("carries the chip's figures as counts and day numbers", () => {
    expect(model).toMatchObject({ days: 7, checkups: 1, lastCheckupMinutesAgo: 179 });
    expect(model?.sections).toEqual({
      okCount: 15,
      stale: [],
      unavailable: [
        { key: "loginItems", reason: "needs_automation_permission" },
        { key: "browsers", reason: "needs_full_disk_access" },
      ],
      never: [],
    });
    expect(model?.probes).toEqual({ sameCount: 25, changed: [], unavailable: ["probe.listeners"], never: ["probe.library_apps"] });
    expect(model?.fixes).toEqual([
      { ruleId: "TL-MAC-011", outcome: "failed", daysAgo: 0 },
      { ruleId: "TL-MAC-007", outcome: "did_not_change", daysAgo: 0 },
      { ruleId: "TL-MAC-002", outcome: "fixed", daysAgo: 0 },
    ]);
    expect(model?.watch).toEqual({ cycles: 168, changes: 2, calmDays: 6, lookDays: 2, actDays: 0, judgeCalls: 24, investigations: 1, notifications: 1, lastCycleMinutesAgo: 12 });
    expect(model?.modelCalls).toEqual([
      { task: "watch", provider: "chatgpt", ok: 23, failed: 1 },
      { task: "chat", provider: "chatgpt", ok: 7, failed: 0 },
    ]);
    expect(model?.actions).toEqual({ accepted: 1, snoozed: 2, reminders: 0 });
    expect(model?.cannotSee).toEqual([...SCOPE_GAPS]);
  });
});

describe("scopeForModel on the month seed", () => {
  const month = monthSeed(NOW);
  const monthDoc = buildScope(month, DEV_REPORT, NOW);
  const model = scopeForModel(monthDoc);

  it("the seed parses and stays inside the file caps", () => {
    expect(month.length).toBeLessThanOrEqual(JOURNAL_LIMITS.maxLines);
    for (const entry of month) {
      expect(parseJournalEntry(JSON.parse(JSON.stringify(entry)), MACOS_CATALOG), entry.kind).toEqual(entry);
    }
    expect(monthDoc.fixes.length).toBe(JOURNAL_LIMITS.maxIdList);
    expect(monthDoc.modelCalls.length).toBe(57);
    expect(monthDoc.modelCalls.some((row) => row.provider === "local" && row.task === "chat")).toBe(true);
    expect(monthDoc.modelCalls.some((row) => row.provider === "local_admin" && row.task === "chat")).toBe(true);
    expect(monthDoc.modelCalls.some((row) => row.provider === "local_server" && row.task === "chat")).toBe(true);
    expect(monthDoc.watch?.cycles).toBe(720);
    expect(monthDoc.watch?.cyclesPerDay.length).toBe(31);
  });

  it("is under 3 000 after trimming and still carries ten fixes", () => {
    expect(model).not.toBeNull();
    const text = JSON.stringify(model);
    console.log(`model scope on the month seed: ${text.length} characters, ${model?.fixes.length} fixes, ${model?.modelCalls.length} call rows`);
    expect(text.length).toBeLessThan(JOURNAL_LIMITS.maxModelScopeChars);
    expect(model?.fixes.length).toBeGreaterThanOrEqual(10);
    expect(model?.modelCalls.length).toBeLessThanOrEqual(JOURNAL_LIMITS.maxModelCallRows);
    for (const value of strings(JSON.parse(text))) {
      expect(value, value).toMatch(SAFE_STRING_PATTERN);
    }
    expect(text).not.toMatch(/T\d{2}:\d{2}/);
    expect(text).not.toContain("sig.");
    expect(text).not.toContain("/");
  });

  it("at 3 000 the month seed needs no trim; the lists are short, so the list step changes nothing on it", () => {
    const untrimmed = JSON.stringify(scopeForModel(monthDoc, 100_000)).length;
    expect(untrimmed).toBeLessThan(JOURNAL_LIMITS.maxModelScopeChars);
    expect(scopeForModel(monthDoc, untrimmed - 1)?.fixes.length).toBe(10);
  });
});

describe("scopeForModel trims in the fixed order", () => {
  // A machine where nothing reads: every area unavailable, twenty probes unavailable, fifteen fixes, twelve call rows.
  const busy = stampSeed([
    at(T - 2 * HOUR, { kind: "checkup_finished", durationMs: 1, cancelled: false, sections: SECTION_KEYS.map((key) => ({ key, ok: false, reason: "collector_error" })) }),
    at(T - HOUR, { ...cycle({ index: 1 }), probes: { same: [], changed: [], unavailable: PROBE_IDS.slice(0, 20).map((id) => ({ id, reason: "timeout" as const })), skipped: [], derived: [] } }),
    ...CATALOG_IDS.slice(0, 15).map((id, i) => at(T - (i + 1) * 10 * MINUTE, { kind: "fix_applied", id, table: "fix", admin: false, backend: "user", outcome: "ok", durationMs: 100 } as JournalEvent)),
    ...["watch", "explain", "prioritise", "ask", "chat", "checkup"].flatMap((task, i) =>
      ["chatgpt", "claude"].map((provider, j) =>
        at(T - 3 * HOUR - (i * 2 + j) * MINUTE, { kind: "model_call", task, provider, startedBy: "person", outcome: "ok", durationMs: 100 } as JournalEvent),
      ),
    ),
  ]);
  const busyDoc = buildScope(busy, null, NOW);
  const size = (scope: unknown): number => JSON.stringify(scope).length;

  it("fixes to 10, then calls to 6, then each id list to 8, then fixes to none, then null", () => {
    const full = scopeForModel(busyDoc, 100_000);
    expect(full).toMatchObject({ checkups: 1 });
    expect(full?.fixes.length).toBe(15);
    expect(full?.modelCalls.length).toBe(12);
    expect(full?.sections.unavailable.length).toBe(17);
    expect(full?.probes.unavailable.length).toBe(20);
    expect(full?.probes.never.length).toBe(7);
    expect(size(full)).toBeGreaterThan(JOURNAL_LIMITS.maxModelScopeChars);

    const step1 = scopeForModel(busyDoc, size(full) - 1);
    expect(step1?.fixes.length).toBe(10);
    expect(step1?.modelCalls.length).toBe(12);
    expect(step1?.sections.unavailable.length).toBe(17);

    const step2 = scopeForModel(busyDoc, size(step1) - 1);
    expect(step2?.fixes.length).toBe(10);
    expect(step2?.modelCalls.length).toBe(6);
    expect(step2?.sections.unavailable.length).toBe(17);

    const step3 = scopeForModel(busyDoc, size(step2) - 1);
    expect(step3?.fixes.length).toBe(10);
    expect(step3?.modelCalls.length).toBe(6);
    expect(step3?.sections.unavailable.length).toBe(JOURNAL_LIMITS.maxModelListIds);
    expect(step3?.probes.unavailable.length).toBe(JOURNAL_LIMITS.maxModelListIds);
    expect(step3?.probes.never.length).toBe(7);

    const step4 = scopeForModel(busyDoc, size(step3) - 1);
    expect(step4?.fixes).toEqual([]);
    expect(step4?.modelCalls.length).toBe(6);
    expect(step4?.sections.unavailable.length).toBe(JOURNAL_LIMITS.maxModelListIds);

    expect(scopeForModel(busyDoc, size(step4))).toEqual(step4);
    expect(scopeForModel(busyDoc, size(step4) - 1)).toBeNull();
    expect(scopeForModel(busyDoc, 200)).toBeNull();
    expect(scopeForModel(busyDoc)).not.toBeNull();
  });
});

describe("the scope document against the fixture's scope sample", () => {
  function keysOf(value: unknown): string[] {
    return typeof value === "object" && value !== null ? Object.keys(value) : [];
  }

  it("serialises to the same keys at every level", () => {
    const mine = JSON.parse(JSON.stringify(doc)) as ScopeDocument;
    expect(keysOf(mine)).toEqual(keysOf(FIXTURE_SCOPE));
    expect(keysOf(mine.window)).toEqual(keysOf(FIXTURE_SCOPE.window));
    expect(keysOf(mine.sections)).toEqual(keysOf(FIXTURE_SCOPE.sections));
    expect(keysOf(mine.sections.firewall)).toEqual(keysOf(FIXTURE_SCOPE.sections.firewall));
    expect(keysOf(mine.rules["TL-MAC-001"])).toEqual(keysOf(FIXTURE_SCOPE.rules["TL-MAC-001"]));
    expect(keysOf(mine.probes)).toEqual(keysOf(FIXTURE_SCOPE.probes));
    expect(keysOf(mine.probes["probe.firewall"])).toEqual(keysOf(FIXTURE_SCOPE.probes["probe.firewall"]));
    expect(keysOf(mine.fixes[0])).toEqual(keysOf(FIXTURE_SCOPE.fixes[0]));
    expect(keysOf(mine.watch)).toEqual(keysOf(FIXTURE_SCOPE.watch));
    expect(keysOf(mine.watch?.cyclesPerDay[0])).toEqual(keysOf(FIXTURE_SCOPE.watch?.cyclesPerDay[0]));
    expect(keysOf(mine.modelCalls[0])).toEqual(keysOf(FIXTURE_SCOPE.modelCalls[0]));
    expect(keysOf(mine.actions)).toEqual(keysOf(FIXTURE_SCOPE.actions));
    expect(keysOf(mine.permissions)).toEqual(keysOf(FIXTURE_SCOPE.permissions));
    expect(mine.cannotSee).toEqual(FIXTURE_SCOPE.cannotSee);
  });

  it("the fixture's rule rows are exactly the catalogue's 36 rules", () => {
    const sample = FIXTURE_SCOPE.rules as Record<string, unknown>;
    const ids = MACOS_CATALOG.rules.map((rule) => rule.id).sort();
    expect(Object.keys(sample).sort()).toEqual(ids);
  });

  it("holds what ScopeWire accepts: fixed-width stamps, real day keys, lists and maps within 64", () => {
    const stamps = [doc.window.from, doc.window.to, ...Object.values(doc.sections).map((s) => s.lastRead), ...Object.values(doc.rules).map((r) => r.lastEvaluated), ...Object.values(doc.probes).map((p) => p.lastRun), ...doc.fixes.map((f) => f.at), doc.watch?.lastCycleAt ?? null, ...doc.modelCalls.map((m) => m.lastAt)];
    for (const stamp of stamps) {
      if (stamp !== null) {
        expect(isJournalStamp(stamp), stamp).toBe(true);
      }
    }
    for (const row of doc.watch?.cyclesPerDay ?? []) {
      expect(row.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    for (const list of [doc.fixes, doc.modelCalls, doc.cannotSee, doc.watch?.cyclesPerDay ?? [], Object.keys(doc.rules), Object.keys(doc.sections), Object.keys(doc.probes)]) {
      expect(list.length).toBeLessThanOrEqual(JOURNAL_LIMITS.maxIdList);
    }
    expect(JSON.stringify(doc).length).toBeLessThan(JOURNAL_LIMITS.scopeWireMaxBytes);
  });
});
