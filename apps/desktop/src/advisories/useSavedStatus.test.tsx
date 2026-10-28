import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { AdvisoryPort, AdvisoryStatus } from "./port";
import { DemoAdvisories } from "./port";
import { ADVISORY_STATUS_READ_TIMEOUT_MS, MAX_ADVISORY_STATUS_READS, useSavedStatus } from "./useSavedStatus";

afterEach(() => { cleanup(); vi.useRealTimers(); });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

it("coalesces source events, caps unresolved reads, and retries after an old IPC read settles", async () => {
  vi.useFakeTimers();
  const port = new DemoAdvisories();
  let changed = () => {};
  vi.spyOn(port, "subscribe").mockImplementation(listener => { changed = listener; return () => {}; });
  const pending: ReturnType<typeof deferred<AdvisoryStatus>>[] = [];
  const status = vi.spyOn(port, "status").mockImplementation(() => {
    const request = deferred<AdvisoryStatus>();
    pending.push(request);
    return request.promise;
  });

  const { result } = renderHook(() => useSavedStatus<AdvisoryStatus>(port, "software", () => port.status(), reason => String(reason)));
  await act(async () => { await Promise.resolve(); });
  expect(status).toHaveBeenCalledTimes(1);

  act(() => { for (let index = 0; index < 40; index += 1) changed(); });
  expect(status).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(ADVISORY_STATUS_READ_TIMEOUT_MS); });
  expect(status).toHaveBeenCalledTimes(2);

  act(() => { for (let index = 0; index < 40; index += 1) changed(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(ADVISORY_STATUS_READ_TIMEOUT_MS); });
  expect(status).toHaveBeenCalledTimes(MAX_ADVISORY_STATUS_READS);
  expect(result.current.error).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(ADVISORY_STATUS_READ_TIMEOUT_MS); });
  expect(result.current.error).toBe("status_timeout");
  expect(result.current.error).toBe("status_timeout");

  const latest = await new DemoAdvisories().status();
  await act(async () => { pending[0]!.resolve(latest); });
  expect(status).toHaveBeenCalledTimes(MAX_ADVISORY_STATUS_READS + 1);
  expect(result.current.value).toBeNull();

  await act(async () => { pending.at(-1)!.resolve(latest); });
  expect(result.current.value).toEqual(latest);
  expect(result.current.error).toBeNull();
  expect(status.mock.results.length).toBeLessThanOrEqual(MAX_ADVISORY_STATUS_READS + 1);
});

it("does not show one port's saved value while the replacement port is loading", async () => {
  const first = new DemoAdvisories();
  const second = new DemoAdvisories();
  const oldValue = await first.status();
  const newValue = { ...await second.status(), stale: false };
  vi.spyOn(first, "status").mockResolvedValue(oldValue);
  const pending = deferred<AdvisoryStatus>();
  vi.spyOn(second, "status").mockReturnValue(pending.promise);

  const { result, rerender } = renderHook(
    ({ port }: { port: AdvisoryPort }) => useSavedStatus<AdvisoryStatus>(port, "software", () => port.status(), reason => String(reason)),
    { initialProps: { port: first } },
  );
  await waitFor(() => expect(result.current.value).toEqual(oldValue));
  rerender({ port: second });
  expect(result.current.value).toBeNull();
  expect(result.current.error).toBeNull();

  await act(async () => { pending.resolve(newValue); });
  await waitFor(() => expect(result.current.value).toEqual(newValue));
});

it("keeps software status reads independent from a full research read pool", async () => {
  const port = new DemoAdvisories();
  const researchStatus = vi.spyOn(port, "researchStatus").mockImplementation(() => new Promise(() => {}));
  const softwareStatus = vi.spyOn(port, "status");
  const { result } = renderHook(() => ({
    first: useSavedStatus(port, "research", () => port.researchStatus(), reason => String(reason)),
    second: useSavedStatus(port, "research", () => port.researchStatus(), reason => String(reason)),
    third: useSavedStatus(port, "research", () => port.researchStatus(), reason => String(reason)),
    software: useSavedStatus(port, "software", () => port.status(), reason => String(reason)),
  }));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(researchStatus).toHaveBeenCalledTimes(MAX_ADVISORY_STATUS_READS);
  expect(softwareStatus).toHaveBeenCalledOnce();
  expect(result.current.software.value).not.toBeNull();
});

it("keeps the unresolved-read cap across unmount and remount of the same port", async () => {
  vi.useFakeTimers();
  const port = new DemoAdvisories();
  const pending: ReturnType<typeof deferred<AdvisoryStatus>>[] = [];
  const status = vi.spyOn(port, "status").mockImplementation(() => {
    const request = deferred<AdvisoryStatus>();
    pending.push(request);
    return request.promise;
  });
  const renderStatus = () => useSavedStatus<AdvisoryStatus>(port, "software", () => port.status(), reason => String(reason));

  const first = renderHook(renderStatus);
  await act(async () => { await Promise.resolve(); });
  expect(status).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(ADVISORY_STATUS_READ_TIMEOUT_MS); });
  act(() => { void first.result.current.refresh(); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(status).toHaveBeenCalledTimes(2);
  first.unmount();

  const second = renderHook(renderStatus);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(status).toHaveBeenCalledTimes(MAX_ADVISORY_STATUS_READS);
  expect(second.result.current.value).toBeNull();

  const latest = await new DemoAdvisories().status();
  await act(async () => { pending[0]!.resolve(latest); });
  expect(status).toHaveBeenCalledTimes(MAX_ADVISORY_STATUS_READS + 1);
  await act(async () => { pending.at(-1)!.resolve(latest); });
  expect(second.result.current.value).toEqual(latest);
});

it("does not start a status request from a stale effect after unmount", async () => {
  const port = new DemoAdvisories();
  const status = vi.spyOn(port, "status");
  const view = renderHook(() => useSavedStatus(port, "software", () => port.status(), reason => String(reason)));
  view.unmount();
  await act(async () => { await Promise.resolve(); });
  expect(status).not.toHaveBeenCalled();
});
