import { act, cleanup, renderHook } from "@testing-library/react";
import type { JournalEntry, JournalPage } from "@talos/core";
import { afterEach, expect, it, vi } from "vitest";
import { fakeAdapters, fakeJournalPort } from "../app/testing";
import { notifyJournalChanged } from "../journal/record";
import { journalMemoryVersion } from "../journal/record";
import { securityRecall } from "../chat/security-recall";
import { HISTORY_READ_TIMEOUT_MS, MAX_HISTORY_PENDING_READS, useSecurityHistory } from "./useSecurityHistory";

afterEach(() => { cleanup(); vi.useRealTimers(); });
const ENTRY: JournalEntry = { v: 1, at: "2026-10-27T09:00:00.000Z", kind: "checkup_started", full: true };
const PAGE: JournalPage = { entries: [ENTRY], lines: 1, bytes: 80 };
const EMPTY: JournalPage = { entries: [], lines: 0, bytes: 0 };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

it("reads saved history without running a scan, research or AI", async () => {
  const adapters = fakeAdapters({ journal: fakeJournalPort({ read: vi.fn(async () => PAGE) }) });
  const scan = vi.spyOn(adapters.protection, "scan");
  const research = vi.spyOn(adapters.advisories, "research");
  const { result } = renderHook(() => useSecurityHistory(adapters.journal, adapters.protection, adapters.advisories, adapters.watch));
  await act(async () => {});
  expect(result.current.page).toEqual(PAGE);
  expect(result.current.error).toBe(false);
  expect(scan).not.toHaveBeenCalled(); expect(research).not.toHaveBeenCalled();
  expect(adapters.watch.checkNow).not.toHaveBeenCalled();
  expect(adapters.createExplainer).not.toHaveBeenCalled();
});

it("coalesces bursts into one follow-up read and rejects superseded evidence", async () => {
  const old = deferred<JournalPage>(); const next = deferred<JournalPage>();
  const journal = fakeJournalPort({ read: vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise) });
  const adapters = fakeAdapters({ journal });
  const { result } = renderHook(() => useSecurityHistory(journal, adapters.protection, adapters.advisories, adapters.watch));
  await act(async () => {});
  act(() => { for (let i = 0; i < 10; ++i) notifyJournalChanged(journal); });
  expect(journal.read).toHaveBeenCalledTimes(1);
  await act(async () => { old.resolve(PAGE); });
  expect(result.current.page).toBeNull();
  expect(journal.read).toHaveBeenCalledTimes(2);
  await act(async () => { next.resolve(EMPTY); });
  expect(result.current.page).toEqual(EMPTY);
});

it("clears visible entries immediately and never restores a read started before clear", async () => {
  const old = deferred<JournalPage>();
  const journal = fakeJournalPort({ read: vi.fn().mockResolvedValueOnce(PAGE).mockReturnValueOnce(old.promise).mockResolvedValue(EMPTY) });
  const adapters = fakeAdapters({ journal });
  const { result } = renderHook(() => useSecurityHistory(journal, adapters.protection, adapters.advisories, adapters.watch));
  await act(async () => {});
  act(() => result.current.refresh());
  await act(async () => {});
  act(() => notifyJournalChanged(journal, true));
  expect(result.current.page).toBeNull();
  await act(async () => { old.resolve(PAGE); });
  expect(result.current.page).toEqual(EMPTY);
  expect(result.current.loading).toBe(false);
});

it("shows a failed refresh while retaining the last saved read", async () => {
  const journal = fakeJournalPort({ read: vi.fn().mockResolvedValueOnce(PAGE).mockRejectedValue("storage_unavailable") });
  const adapters = fakeAdapters({ journal });
  const { result } = renderHook(() => useSecurityHistory(journal, adapters.protection, adapters.advisories, adapters.watch));
  await act(async () => {});
  act(() => result.current.refresh());
  await act(async () => {});
  expect(result.current.error).toBe(true);
  expect(result.current.page).toEqual(PAGE);
});

it("bounds a stalled read and ignores its late reply after recovery", async () => {
  vi.useFakeTimers();
  const stalled = deferred<JournalPage>();
  const journal = fakeJournalPort({ read: vi.fn().mockReturnValueOnce(stalled.promise).mockResolvedValue(EMPTY) });
  const adapters = fakeAdapters({ journal });
  const { result } = renderHook(() => useSecurityHistory(journal, adapters.protection, adapters.advisories, adapters.watch));
  await act(async () => { await vi.advanceTimersByTimeAsync(HISTORY_READ_TIMEOUT_MS); });
  expect(result.current.error).toBe(true);
  expect(result.current.loading).toBe(false);
  act(() => result.current.refresh());
  await act(async () => {});
  expect(result.current.page).toEqual(EMPTY);
  await act(async () => { stalled.resolve(PAGE); });
  expect(result.current.page).toEqual(EMPTY);
});

it("ignores the prior adapter and unrelated journal notifications", async () => {
  const old = deferred<JournalPage>();
  const first = fakeJournalPort({ read: vi.fn(() => old.promise) });
  const second = fakeJournalPort({ read: vi.fn(async () => EMPTY) });
  const adapters = fakeAdapters();
  const { result, rerender } = renderHook(({ journal }) => useSecurityHistory(journal, adapters.protection, adapters.advisories, adapters.watch), { initialProps: { journal: first } });
  await act(async () => {});
  rerender({ journal: second });
  await act(async () => {});
  act(() => notifyJournalChanged(first, true));
  await act(async () => { old.resolve(PAGE); });
  expect(result.current.page).toEqual(EMPTY);
  expect(second.read).toHaveBeenCalledTimes(1);
});

it("bounds unresolved reads across timeouts, repeated refreshes and reopening history", async () => {
  vi.useFakeTimers();
  const stalled = deferred<JournalPage>();
  const journal = fakeJournalPort({ read: vi.fn(() => stalled.promise) });
  const adapters = fakeAdapters({ journal });
  const draw = () => renderHook(() => useSecurityHistory(journal, adapters.protection, adapters.advisories, adapters.watch));
  const first = draw();
  await act(async () => { await vi.advanceTimersByTimeAsync(HISTORY_READ_TIMEOUT_MS); });
  act(() => first.result.current.refresh());
  await act(async () => { await vi.advanceTimersByTimeAsync(HISTORY_READ_TIMEOUT_MS); });
  act(() => { for (let i = 0; i < 20; ++i) first.result.current.refresh(); });
  first.unmount();
  const reopened = draw();
  await act(async () => { await vi.advanceTimersByTimeAsync(HISTORY_READ_TIMEOUT_MS); });
  expect(journal.read).toHaveBeenCalledTimes(MAX_HISTORY_PENDING_READS);
  expect(reopened.result.current.error).toBe(true);
  expect(reopened.result.current.loading).toBe(false);

  // An old completion frees a slot, but its stale payload never repopulates the view.
  vi.mocked(journal.read).mockResolvedValue(EMPTY);
  await act(async () => { stalled.resolve(PAGE); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  expect(reopened.result.current.page).toEqual(EMPTY);
  expect(journal.read).toHaveBeenCalledTimes(MAX_HISTORY_PENDING_READS + 1);
});

it("shares the two-read cap with chat recall and rejects its raw reply after clear", async () => {
  vi.useFakeTimers();
  const saved: JournalPage = { entries: [{ v: 1, at: "2026-10-27T09:00:00.000Z", kind: "security_activity", activity: "detection_recorded", source: "file_scan", outcome: "detected", subjectId: "a".repeat(32), detections: 1, testFile: true }], lines: 1, bytes: 100 };
  const first = deferred<JournalPage>();
  const second = deferred<JournalPage>();
  const journal = fakeJournalPort({ read: vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockResolvedValue(EMPTY) });
  const adapters = fakeAdapters({ journal });
  const { result } = renderHook(() => useSecurityHistory(journal, adapters.protection, adapters.advisories, adapters.watch));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  const recalled = securityRecall(journal, { text: "test file" }, () => new Date("2026-10-28T12:00:00.000Z"));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(journal.read).toHaveBeenCalledTimes(MAX_HISTORY_PENDING_READS);

  const third = securityRecall(journal, { text: "test file" }, () => new Date("2026-10-28T12:00:00.000Z"));
  act(() => notifyJournalChanged(journal, true));
  expect(result.current.page).toBeNull();
  let thirdAnswer: Awaited<typeof third> | undefined;
  void third.then(answer => { thirdAnswer = answer; });
  await act(async () => { await vi.advanceTimersByTimeAsync(HISTORY_READ_TIMEOUT_MS); });
  expect(thirdAnswer?.headline).toBe("Security memory is unavailable");
  expect(journal.read).toHaveBeenCalledTimes(MAX_HISTORY_PENDING_READS);

  await act(async () => { first.resolve(saved); second.resolve(saved); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  const rawAnswer = await recalled;
  expect(rawAnswer.memory).toBeDefined();
  expect(rawAnswer.memory?.version).not.toBe(journalMemoryVersion(journal));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(result.current.page).toEqual(EMPTY);
  expect(journal.read).toHaveBeenCalledTimes(MAX_HISTORY_PENDING_READS + 1);
});
