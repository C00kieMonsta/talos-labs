import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReportStorePort } from "@talos/core";
import { DEV_MACHINE, MACOS_CATALOG, SECTION_KEYS, buildScope, evaluate, scopeForModel } from "@talos/core";
import { fakeJournalPort } from "../app/testing";
import { weekSeed } from "../adapters/demo-journal-seed";
import { bindJournalPort, withJournalReports } from "./record";
import { SCOPE_CACHE_MS, invalidateScope, lastFullCheck, readScope } from "./scope";

const NOW = new Date("2026-10-18T09:12:00.000Z");
const WEEK = weekSeed(NOW);
const REPORT = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: "2026-10-18T08:00:00.000Z", os: "macos" });
/** Lets a void-ed append settle under the fake clock. */
const flush = () => vi.advanceTimersByTimeAsync(0);
const INERT_STORE: ReportStorePort = { saveLast: async () => undefined, loadLast: async () => null };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  invalidateScope();
});

afterEach(() => {
  bindJournalPort(null);
  vi.useRealTimers();
});

describe("readScope", () => {
  it("builds the document from the bound port once and serves the cache for a minute", async () => {
    const journal = fakeJournalPort({ read: vi.fn(async () => ({ entries: WEEK, lines: WEEK.length, bytes: 1 })) });
    bindJournalPort(journal);
    const first = await readScope();
    const again = await readScope();
    expect(again).toBe(first);
    expect(journal.read).toHaveBeenCalledTimes(1);
    expect(first.window.lines).toBe(WEEK.length);
    expect(first.watch?.cycles).toBe(168);
    expect(Object.keys(first.sections)).toEqual([...SECTION_KEYS]);
    vi.setSystemTime(new Date(NOW.getTime() + SCOPE_CACHE_MS - 1));
    expect(await readScope()).toBe(first);
    vi.setSystemTime(new Date(NOW.getTime() + SCOPE_CACHE_MS));
    const fresh = await readScope();
    expect(fresh).not.toBe(first);
    expect(journal.read).toHaveBeenCalledTimes(2);
  });

  it("is dropped by invalidateScope, by the desktop's own appends and not by a rejected one; one build serves concurrent readers", async () => {
    const journal = fakeJournalPort({ read: vi.fn(async () => ({ entries: [], lines: 0, bytes: 0 })) });
    bindJournalPort(journal);
    const [a, b] = await Promise.all([readScope(), readScope()]);
    expect(a).toBe(b);
    expect(journal.read).toHaveBeenCalledTimes(1);
    invalidateScope();
    await readScope();
    expect(journal.read).toHaveBeenCalledTimes(2);
    const store = withJournalReports(INERT_STORE, journal);
    await store.saveLast(REPORT);
    await flush();
    await readScope();
    expect(journal.read).toHaveBeenCalledTimes(3);
    const rejecting = withJournalReports(INERT_STORE, fakeJournalPort({ append: vi.fn(async () => Promise.reject(new Error("busy"))) }));
    await rejecting.saveLast(REPORT);
    await flush();
    await readScope();
    expect(journal.read).toHaveBeenCalledTimes(3);
  });

  it("falls back to the bound report for the rule rows, to an empty page when the read rejects, and to nothing unbound", async () => {
    bindJournalPort(fakeJournalPort({ read: vi.fn(async () => Promise.reject(new Error("command_failed"))) }), async () => REPORT);
    const doc = await readScope();
    expect(doc.window.lines).toBe(0);
    expect(doc.rules["TL-MAC-001"]?.lastStatus).toBe(REPORT.results.find((r) => r.ruleId === "TL-MAC-001")?.status);
    expect(doc.rules["TL-MAC-001"]?.lastEvaluated).toBe(REPORT.scannedAt);
    invalidateScope();
    bindJournalPort(null);
    const empty = await readScope();
    expect(empty.window.lines).toBe(0);
    expect(empty.rules["TL-MAC-001"]).toEqual({ lastEvaluated: null, lastStatus: null });
    expect(empty.window.to).toBe(NOW.toISOString());
  });
});

describe("lastFullCheck", () => {
  it("is the oldest of the newest reads with the count of readable areas out of 17, and null with no read", () => {
    const doc = buildScope(WEEK, null, NOW);
    const checkup = WEEK.find((e) => e.kind === "checkup_finished");
    expect(lastFullCheck(doc)).toEqual({ at: checkup?.at, read: 15, of: 17 });
    expect(lastFullCheck(buildScope([], null, NOW))).toBeNull();
    expect(lastFullCheck(buildScope([], REPORT, NOW))).toBeNull();
    // A later recheck of one area does not move the full check-up forward.
    const rechecked = buildScope([...WEEK, { v: 1, at: "2026-10-18T09:10:00.000Z", kind: "section_rechecked", key: "firewall", ok: true, durationMs: 300, polls: 1, carried: false }], null, NOW);
    expect(lastFullCheck(rechecked)?.at).toBe(checkup?.at);
    expect(lastFullCheck(rechecked)?.read).toBe(15);
  });

  it("agrees with scopeForModel's lastCheckupMinutesAgo, and both are empty on an empty journal", () => {
    const doc = buildScope(WEEK, null, NOW);
    const check = lastFullCheck(doc);
    const model = scopeForModel(doc);
    if (check === null || model === null) throw new Error("the week seed has a check-up");
    const minutes = Math.max(0, Math.floor((Date.parse(doc.window.to) - Date.parse(check.at)) / 60_000));
    expect(model.lastCheckupMinutesAgo).toBe(minutes);
    expect(minutes).toBe(179);
    expect(model.sections.okCount).toBe(check.read);
    const empty = buildScope([], null, NOW);
    expect(lastFullCheck(empty)).toBeNull();
    expect(scopeForModel(empty)?.lastCheckupMinutesAgo).toBeNull();
  });
});
