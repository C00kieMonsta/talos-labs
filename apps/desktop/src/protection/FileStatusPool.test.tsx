import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { ReviewQueue } from "../workspace/ReviewQueue";
import { FileCoverageStatus } from "./FileCoverageStatus";
import { FileDetectionNotice } from "./FileDetectionNotice";
import { FileProtectionSection } from "./FileProtectionSection";
import { DemoProtection, type FileProtection } from "./port";
import { useProtectionStatus } from "./useProtectionStatus";
import { usePooledStatus } from "../advisories/usePooledStatus";

afterEach(cleanup);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}

it("caps reads across file views and reopening while old IPC replies remain unresolved", async () => {
  const port = new DemoProtection("detected");
  const saved = await port.status();
  const pending: ReturnType<typeof deferred<FileProtection>>[] = [];
  const status = vi.spyOn(port, "status").mockImplementation(() => {
    const next = deferred<FileProtection>();
    pending.push(next);
    return next.promise;
  });
  const context = fakeContextValue({ adapters: fakeAdapters({ protection: port }), license: { status: "none" }, gate: stubGate(true), scanState: { kind: "idle", last: null } });
  const views = (includeAll: boolean) => <AppContext.Provider value={context}>{includeAll && <><FileDetectionNotice /><FileCoverageStatus /><ReviewQueue /></>}<FileProtectionSection /></AppContext.Provider>;

  const first = render(views(true));
  await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
  expect(pending).toHaveLength(2);
  first.unmount();

  render(views(false));
  await act(async () => { await Promise.resolve(); });
  expect(status).toHaveBeenCalledTimes(2);

  await act(async () => { pending[0]!.resolve(saved); await pending[0]!.promise; });
  await waitFor(() => expect(status).toHaveBeenCalledTimes(3));
  expect(pending).toHaveLength(3);
  await act(async () => { pending[1]!.resolve(saved); await pending[1]!.promise; });
  await act(async () => { pending[2]!.resolve(saved); await pending[2]!.promise; });
  expect(status).toHaveBeenCalledTimes(3);
});

it("gives a second queued view a read slot during sustained events from the first view", async () => {
  const port = new DemoProtection();
  const listeners: (() => void)[] = [];
  vi.spyOn(port, "subscribe").mockImplementation(listener => { listeners.push(listener); return () => {}; });
  const pending: ReturnType<typeof deferred<FileProtection>>[] = [];
  const active = new Set<ReturnType<typeof deferred<FileProtection>>>();
  const status = vi.spyOn(port, "status").mockImplementation(() => {
    const request = deferred<FileProtection>();
    pending.push(request);
    active.add(request);
    return request.promise.finally(() => active.delete(request));
  });
  const { result } = renderHook(() => [useProtectionStatus(port), useProtectionStatus(port)] as const);
  await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
  act(() => {
    for (let index = 0; index < 30; index += 1) listeners[0]!();
    for (let index = 0; index < 30; index += 1) listeners[1]!();
  });
  expect(status).toHaveBeenCalledTimes(2);

  const saved = await new DemoProtection().status();
  await act(async () => { pending[0]!.resolve(saved); await pending[0]!.promise; });
  await waitFor(() => expect(status).toHaveBeenCalledTimes(3));
  expect(active.size).toBeLessThanOrEqual(2);
  await act(async () => { pending[1]!.resolve(saved); await pending[1]!.promise; });
  await waitFor(() => expect(status).toHaveBeenCalledTimes(4));
  expect(active.size).toBeLessThanOrEqual(2);
  await act(async () => { pending[2]!.resolve(saved); pending[3]!.resolve(saved); await Promise.all([pending[2]!.promise, pending[3]!.promise]); });
  expect(result.current[0].value).toEqual(saved);
  expect(result.current[1].value).toEqual(saved);
});

it("keeps a queued refresh pending when another view wins the first freed slot", async () => {
  const listeners: (() => void)[] = [];
  const port = { subscribe(listener: () => void) { listeners.push(listener); return () => {}; } };
  const calls: { owner: number; request: ReturnType<typeof deferred<number>> }[] = [];
  const view = (owner: number) => usePooledStatus(port, "queued-refresh-test", () => {
    const request = deferred<number>();
    calls.push({ owner, request });
    return request.promise;
  }, () => "unavailable");
  const { result } = renderHook(() => [view(0), view(1), view(2)] as const);
  await waitFor(() => expect(calls).toHaveLength(2));

  act(() => listeners[0]!());
  let refreshFinished = false;
  let finishRefresh!: () => void;
  const refresh = result.current[2].refresh().then(() => { refreshFinished = true; finishRefresh(); });
  const finished = new Promise<void>(resolve => { finishRefresh = resolve; });

  await act(async () => { calls[0]!.request.resolve(0); await calls[0]!.request.promise; });
  await waitFor(() => expect(calls).toHaveLength(3));
  expect(refreshFinished).toBe(false);

  await act(async () => { calls[1]!.request.resolve(1); await calls[1]!.request.promise; });
  await waitFor(() => expect(calls.some(call => call.owner === 2)).toBe(true));
  expect(refreshFinished).toBe(false);
  const queuedRead = calls.find(call => call.owner === 2)!;
  await act(async () => { queuedRead.request.resolve(2); await queuedRead.request.promise; });
  await finished;
  await refresh;
  expect(refreshFinished).toBe(true);
});
