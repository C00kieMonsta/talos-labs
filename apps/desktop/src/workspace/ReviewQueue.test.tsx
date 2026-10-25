import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DemoProtection, type FileProtection } from "../protection/port";
import { useFileEvidence } from "./ReviewQueue";

afterEach(() => { cleanup(); vi.useRealTimers(); });

it("rejects a late old file reply after newer incident evidence arrives", async () => {
  const port = new DemoProtection("detected");
  const older = await port.status();
  const newer = { ...older, incidents: [] };
  let release!: (value: FileProtection) => void;
  let changed = () => {};
  vi.spyOn(port, "subscribe").mockImplementation(listener => { changed = listener; return () => {}; });
  vi.spyOn(port, "status").mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockResolvedValue(newer);
  const { result } = renderHook(() => useFileEvidence(port));
  await act(async () => {});
  await act(async () => { changed(); });
  expect(result.current.value).toEqual(newer);
  await act(async () => { release(older); });
  expect(result.current.value?.incidents).toHaveLength(0);
});

it("marks a missed read unavailable, ignores its late success and recovers on a new status event", async () => {
  vi.useFakeTimers();
  const port = new DemoProtection("detected");
  const saved = await port.status();
  let release!: (value: FileProtection) => void;
  let changed = () => {};
  vi.spyOn(port, "subscribe").mockImplementation(listener => { changed = listener; return () => {}; });
  vi.spyOn(port, "status").mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockResolvedValue(saved);
  const { result } = renderHook(() => useFileEvidence(port));
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(result.current.unavailable).toBe(true);
  await act(async () => { release(saved); });
  expect(result.current.value).toBeNull();
  expect(result.current.unavailable).toBe(true);
  await act(async () => { changed(); });
  expect(result.current.value).toEqual(saved);
  expect(result.current.unavailable).toBe(false);
});
