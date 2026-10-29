// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useMinuteClock } from "./useMinuteClock";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useMinuteClock", () => {
  it("updates at the next minute boundary while mounted", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-29T10:00:45.000Z"));
    const { result } = renderHook(() => useMinuteClock());
    expect(result.current).toBe(Date.parse("2026-10-29T10:00:00.000Z"));
    act(() => { vi.advanceTimersByTime(15_000); });
    expect(result.current).toBe(Date.parse("2026-10-29T10:01:00.000Z"));
  });

  it("refreshes immediately when the app regains focus", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-29T10:00:10.000Z"));
    const { result } = renderHook(() => useMinuteClock());
    vi.setSystemTime(new Date("2026-10-29T10:03:25.000Z"));
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(result.current).toBe(Date.parse("2026-10-29T10:03:00.000Z"));
  });
});
