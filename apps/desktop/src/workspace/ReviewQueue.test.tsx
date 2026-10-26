import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DemoProtection, type FileProtection } from "../protection/port";
import { ReviewQueue, useFileEvidence } from "./ReviewQueue";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";

afterEach(() => { cleanup(); vi.useRealTimers(); });

it("keeps missing checks explicit instead of presenting an empty queue as a completed check", async () => {
  const value = fakeContextValue({ adapters: fakeAdapters(), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  render(<AppContext.Provider value={value}><ReviewQueue /></AppContext.Provider>);
  await screen.findByText("Some checks have no saved result.");
  expect(screen.queryByText("No saved file or software alerts to review.")).toBeNull();
});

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
