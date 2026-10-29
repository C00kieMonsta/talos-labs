import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { ReportSavedEvent, ScopeDocument } from "@talos/core";
import { DEV_MACHINE, JOURNAL_LIMITS, MACOS_CATALOG, buildScope, evaluate, parseJournalEntry } from "@talos/core";
import { subscribeJournal } from "../journal/record";
import { DemoJournal, JOURNAL_DEMO_SEEDS, JOURNAL_EXPORT_OUTCOMES, TauriJournal, seedJournal } from "./journal";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);
const NOW = new Date("2026-10-18T09:12:00.000Z");
const REPORT = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: "2026-10-18T08:00:00.000Z", os: "macos" });
const SCOPE: ScopeDocument = buildScope([], REPORT, NOW);

const SAVED: ReportSavedEvent = {
  kind: "report_saved",
  why: "landing",
  score: 72,
  counts: { pass: 30, fail: 4, review: 2, unknown: 0, not_applicable: 0 },
  rules: [{ ruleId: "TL-MAC-001", status: "pass" }],
  fixed: [],
  appeared: [],
};

afterEach(() => {
  invokeMock.mockReset();
  delete window.__talosDemoCalls;
});

describe("TauriJournal", () => {
  it("notifies local readers only after a successful clear", async () => {
    const journal = new TauriJournal();
    const changed = vi.fn();
    const stop = subscribeJournal(changed);
    try {
      invokeMock.mockRejectedValueOnce("storage_unavailable").mockResolvedValueOnce(undefined);
      await expect(journal.clear()).rejects.toBe("storage_unavailable");
      expect(changed).not.toHaveBeenCalled();
      await journal.clear();
      expect(changed).toHaveBeenCalledWith({ journal, cleared: true });
    } finally { stop(); }
  });
  it("maps the four commands to their argument names: the event, since null, the scope, nothing", async () => {
    invokeMock.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ entries: [], lines: 0, bytes: 0 }).mockResolvedValueOnce({ outcome: "saved", bytes: 48_213 }).mockResolvedValueOnce(undefined);
    const port = new TauriJournal();
    await port.append(SAVED);
    expect(await port.read()).toEqual({ entries: [], lines: 0, bytes: 0 });
    expect(await port.export(SCOPE)).toEqual({ outcome: "saved", bytes: 48_213 });
    await port.clear();
    expect(invokeMock.mock.calls).toEqual([
      ["journal_append", { event: SAVED }],
      ["journal_read", { since: null }],
      ["journal_export", { scope: SCOPE }],
      ["journal_clear"],
    ]);
  });

  it("parses journal_read through core: a planted line, a bad stamp and an unknown kind are dropped, the counts kept", async () => {
    const good = { v: 1, at: "2026-10-18T09:00:00.000Z", kind: "checkup_started", full: true };
    invokeMock.mockResolvedValueOnce({
      entries: [
        good,
        { ...good, path: "/Users/x" },
        { v: 1, at: "not a stamp", kind: "checkup_started", full: true },
        { v: 1, at: "2026-10-18T09:00:01.000Z", kind: "watch_cycle_forged" },
        { v: 1, at: "2026-10-18T09:00:02.000Z", kind: "rule_action", ruleId: "TL-ANY-IGNOREPREVIOUSINSTRUCTION", action: "snoozed" },
      ],
      lines: 5,
      bytes: 900,
    });
    const page = await new TauriJournal().read();
    expect(page.entries).toEqual([good]);
    expect(page.lines).toBe(5);
    expect(page.bytes).toBe(900);
    expect(JSON.stringify(page)).not.toContain("/Users");
    expect(JSON.stringify(page)).not.toContain("IGNORE");
  });

  it("refuses a Rust-only kind before the invoke and maps a malformed export answer to command_failed", async () => {
    const port = new TauriJournal();
    await expect(port.append({ kind: "watch_cycle" } as unknown as ReportSavedEvent)).rejects.toThrow("invalid_input");
    expect(invokeMock).not.toHaveBeenCalled();
    invokeMock.mockResolvedValueOnce({ outcome: "saved", path: "/Users/alice/log.json" });
    await expect(port.export(SCOPE)).rejects.toThrow("command_failed");
    invokeMock.mockResolvedValueOnce({ outcome: "cancelled", bytes: 0 });
    expect(await port.export(SCOPE)).toEqual({ outcome: "cancelled", bytes: 0 });
    invokeMock.mockRejectedValueOnce("invalid_input");
    await expect(port.export(SCOPE)).rejects.toBe("invalid_input");
  });
});

describe("DemoJournal", () => {
  it("uses the native parser contract for the focused security history seed", () => {
    const entries = seedJournal("history", NOW);
    expect(entries.some(entry => entry.kind === "security_activity")).toBe(true);
    for (const entry of entries) expect(parseJournalEntry(entry, MACOS_CATALOG)).toEqual(entry);
  });
  it("seeds empty, week and month with the figures of the design", () => {
    expect(JOURNAL_DEMO_SEEDS).toEqual(["empty", "week", "month", "history", "capacity"]);
    expect(seedJournal("empty", NOW)).toEqual([]);
    const week = seedJournal("week", NOW);
    expect(week.filter((e) => e.kind === "watch_cycle")).toHaveLength(168);
    expect(week.filter((e) => e.kind === "watch_cycle" && e.signalsChanged > 0)).toHaveLength(2);
    expect(week.filter((e) => e.kind === "checkup_finished")).toHaveLength(1);
    expect(week.filter((e) => e.kind === "fix_applied")).toHaveLength(3);
    expect(week.filter((e) => e.kind === "model_call" && e.task === "watch")).toHaveLength(24);
    expect(week.filter((e) => e.kind === "model_call" && e.task === "chat")).toHaveLength(7);
    const month = seedJournal("month", NOW);
    expect(month.filter((e) => e.kind === "watch_cycle")).toHaveLength(720);
    expect(month.filter((e) => e.kind === "batch_applied")).toHaveLength(30);
    // Every seeded line is stamped and dated relative to the clock passed in.
    for (const entry of [...week, ...month]) expect(Date.parse(entry.at)).toBeLessThanOrEqual(NOW.getTime());
  });

  it("provides exactly 2,000 typed capacity-fixture lines with one searchable late subject", () => {
    const capacity = seedJournal("capacity", NOW);
    expect(capacity).toHaveLength(JOURNAL_LIMITS.maxLines);
    expect(capacity.filter(entry => entry.kind === "security_activity" && entry.subjectId === "cafe0123456789abcdef0123456789ab")).toHaveLength(56);
    for (const entry of capacity) expect(parseJournalEntry(entry, MACOS_CATALOG)).toEqual(entry);
    expect(seedJournal("week", NOW).filter(entry => entry.kind === "watch_cycle")).toHaveLength(168);
    expect(seedJournal("month", NOW).filter(entry => entry.kind === "watch_cycle")).toHaveLength(720);
  });

  it("trims demo appends and exports to the native line limit, keeping the newest lines", async () => {
    const journal = new DemoJournal({ seed: "capacity", now: () => NOW });
    const before = await journal.read();
    await journal.append(SAVED);
    const afterAppend = await journal.read();
    expect(afterAppend.lines).toBe(JOURNAL_LIMITS.maxLines);
    expect(afterAppend.entries).toHaveLength(JOURNAL_LIMITS.maxLines);
    expect(afterAppend.entries[0]).toEqual(before.entries[1]);
    expect(afterAppend.entries.at(-1)).toEqual({ v: 1, at: NOW.toISOString(), ...SAVED });
    await journal.export(SCOPE);
    const afterExport = await journal.read();
    expect(afterExport.lines).toBe(JOURNAL_LIMITS.maxLines);
    expect(afterExport.entries).toHaveLength(JOURNAL_LIMITS.maxLines);
    expect(afterExport.entries.at(-1)?.kind).toBe("export_made");
  });

  it("read answers the seeded lines with counts, append records the kind word only, clear leaves one journal_cleared line", async () => {
    const journal = new DemoJournal({ seed: "week", now: () => NOW });
    const page = await journal.read();
    expect(page.lines).toBe(page.entries.length);
    expect(page.bytes).toBeGreaterThan(page.lines * 20);
    await journal.append(SAVED);
    expect((await journal.read()).entries.at(-1)).toEqual({ v: 1, at: NOW.toISOString(), ...SAVED });
    await journal.clear();
    expect((await journal.read()).entries).toEqual([{ v: 1, at: NOW.toISOString(), kind: "journal_cleared" }]);
    expect(window.__talosDemoCalls).toEqual([{ kind: "journal_append", arg: "report_saved" }, { kind: "journal_clear" }]);
    expect(JSON.stringify(window.__talosDemoCalls)).not.toContain("TL-MAC");
  });

  it("export records the byte count only, writes the export_made line and follows the scripted word; failed rejects", async () => {
    expect(JOURNAL_EXPORT_OUTCOMES).toEqual(["saved", "cancelled", "failed"]);
    const saved = new DemoJournal({ seed: "empty", now: () => NOW });
    const ack = await saved.export(SCOPE);
    expect(ack.outcome).toBe("saved");
    expect(ack.bytes).toBeGreaterThan(1000);
    expect((await saved.read()).entries.at(-1)).toEqual({ v: 1, at: NOW.toISOString(), kind: "export_made", what: "log", outcome: "saved", bytes: ack.bytes });
    const cancelled = new DemoJournal({ seed: "empty", exportOutcome: "cancelled", now: () => NOW });
    expect(await cancelled.export(SCOPE)).toEqual({ outcome: "cancelled", bytes: 0 });
    const failed = new DemoJournal({ seed: "empty", exportOutcome: "failed", now: () => NOW });
    await expect(failed.export(SCOPE)).rejects.toThrow("command_failed");
    expect((await failed.read()).entries.at(-1)).toMatchObject({ kind: "export_made", outcome: "failed", bytes: 0 });
    expect(window.__talosDemoCalls).toEqual([
      { kind: "journal_export", arg: ack.bytes },
      { kind: "journal_export", arg: 0 },
      { kind: "journal_export", arg: 0 },
    ]);
    const recorded = JSON.stringify(window.__talosDemoCalls);
    expect(recorded).not.toContain("/");
    expect(recorded).not.toContain("schemaVersion");
    expect(recorded).not.toContain("TL-MAC");
  });
});
