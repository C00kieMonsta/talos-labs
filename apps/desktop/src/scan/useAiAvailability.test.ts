import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { AiAvailability, AiAvailabilityDetail, ExplainerPort } from "@talos/core";
import { AI_TERMINAL_STATES } from "@talos/core";
import { noExplainer } from "../app/testing";
import { limitReprobeMs, useAiAvailability } from "./useAiAvailability";

afterEach(cleanup);

function port(overrides: Partial<ExplainerPort>): ExplainerPort {
  return { ...noExplainer, ...overrides };
}

/** A stable factory, as App.tsx memoises its own; a new function per render would reset the state. */
function factory(explainer: ExplainerPort): () => Promise<ExplainerPort> {
  return async () => explainer;
}

describe("useAiAvailability", () => {
  it("keeps distant allowance reset dates inside the supported timer range", () => {
    const delay = limitReprobeMs("2099-01-01T00:00:00Z", Date.parse("2026-10-25T00:00:00Z"));
    expect(delay).toBeGreaterThan(0);
    expect(delay).toBeLessThanOrEqual(2_147_483_647);
  });

  it("coalesces concurrent fresh requests behind one cached check", async () => {
    let release!: (value: AiAvailability) => void;
    const availability = vi.fn().mockImplementationOnce(() => new Promise<AiAvailability>(resolve => { release = resolve; })).mockResolvedValue("not_connected");
    const make = factory(port({ availability }));
    const { result } = renderHook(() => useAiAvailability(make));
    let requests!: Promise<AiAvailability>[];
    await act(async () => {
      requests = [result.current.probe(), result.current.probe(true), result.current.probe(true), result.current.probe(true)];
      await Promise.resolve();
    });
    expect(availability).toHaveBeenCalledTimes(1);
    await act(async () => { release("not_connected"); await Promise.all(requests); });
    expect(availability).toHaveBeenCalledTimes(2);
  });
  it("is null until probed, then carries the state and no until for a plain availability", async () => {
    const make = factory(port({ availability: vi.fn(async () => "not_connected" as const) }));
    const { result } = renderHook(() => useAiAvailability(make));
    expect(result.current.availability).toBeNull();
    expect(result.current.until).toBeNull();
    let state: AiAvailability | null = null;
    await act(async () => {
      state = await result.current.probe();
    });
    expect(state).toBe("not_connected");
    expect(result.current.availability).toBe("not_connected");
    expect(result.current.until).toBeNull();
  });

  it("prefers availabilityDetail and exposes its until", async () => {
    const detail: AiAvailabilityDetail = { state: "limit_reached", until: "2026-10-16T18:00:00.000Z" };
    const availability = vi.fn(async () => "available" as const);
    const availabilityDetail = vi.fn(async (fresh?: boolean) => (fresh === true ? { state: "available" as const, until: null } : detail));
    const make = factory(port({ availability, availabilityDetail }));
    const { result } = renderHook(() => useAiAvailability(make));
    await act(async () => {
      await result.current.probe();
    });
    expect(result.current.availability).toBe("limit_reached");
    expect(result.current.until).toBe("2026-10-16T18:00:00.000Z");
    expect(availability).not.toHaveBeenCalled();
    await act(async () => {
      await result.current.probe(true);
    });
    expect(availabilityDetail).toHaveBeenLastCalledWith(true);
    expect(result.current.availability).toBe("available");
    expect(result.current.until).toBeNull();
  });

  it("maps a throwing probe to helper_unavailable", async () => {
    const make = async (): Promise<ExplainerPort> => {
      throw new Error("no helper");
    };
    const { result } = renderHook(() => useAiAvailability(make));
    await act(async () => {
      await result.current.probe();
    });
    expect(result.current.availability).toBe("helper_unavailable");
  });

  it("shares one in-flight probe", async () => {
    const availability = vi.fn(async () => "available" as const);
    const make = factory(port({ availability }));
    const { result } = renderHook(() => useAiAvailability(make));
    await act(async () => {
      await Promise.all([result.current.probe(), result.current.probe()]);
    });
    expect(availability).toHaveBeenCalledTimes(1);
  });

  it("runs a fresh probe after an in-flight cached one instead of riding on it", async () => {
    let release: (detail: AiAvailabilityDetail) => void = () => undefined;
    const calls: boolean[] = [];
    const availabilityDetail = vi.fn((fresh?: boolean) => {
      calls.push(fresh === true);
      // Only the first cached probe hangs until released; everything after answers at once.
      if (calls.length > 1) return Promise.resolve({ state: "available" as const, until: null });
      return new Promise<AiAvailabilityDetail>((resolve) => (release = resolve));
    });
    const make = factory(port({ availabilityDetail }));
    const { result } = renderHook(() => useAiAvailability(make));
    let cached: Promise<AiAvailability> = Promise.resolve("off");
    let fresh: Promise<AiAvailability> = Promise.resolve("off");
    await act(async () => {
      cached = result.current.probe();
      fresh = result.current.probe(true);
      // Let the factory resolve so the cached probe reaches the port.
      await Promise.resolve();
      await Promise.resolve();
    });
    // The fresh probe waits for the cached one; nothing fresh has been asked yet.
    expect(calls).toEqual([false]);
    await act(async () => {
      release({ state: "needs_sign_in", until: null });
      expect(await cached).toBe("needs_sign_in");
      expect(await fresh).toBe("available");
    });
    expect(calls).toEqual([false, true]);
    expect(result.current.availability).toBe("available");
    // A later cached probe runs on its own again: the chain left no in-flight promise behind.
    await act(async () => {
      await result.current.probe();
    });
    expect(calls).toEqual([false, true, false]);
  });

  it("forgets the state when the explainer factory changes", async () => {
    const first = factory(port({ availability: async () => "available" as const }));
    const second = factory(port({ availability: async () => "not_connected" as const }));
    const { result, rerender } = renderHook(({ make }) => useAiAvailability(make), { initialProps: { make: first } });
    await act(async () => {
      await result.current.probe();
    });
    expect(result.current.availability).toBe("available");
    rerender({ make: second });
    expect(result.current.availability).toBeNull();
  });

  it("fails closed when an old provider's pending result resolves after a switch", async () => {
    let release!: (detail: AiAvailabilityDetail) => void;
    const first = factory(port({ availabilityDetail: () => new Promise((resolve) => { release = resolve; }) }));
    const second = factory(port({ availability: async () => "not_connected" as const }));
    const { result, rerender } = renderHook(({ make }) => useAiAvailability(make), { initialProps: { make: first } });
    let pending!: Promise<AiAvailability>;
    let concurrent!: Promise<AiAvailability>;
    await act(async () => { pending = result.current.probe(); });
    await act(async () => { concurrent = result.current.probe(); });
    rerender({ make: second });
    await act(async () => {
      release({ state: "available", until: null });
      expect(await Promise.all([pending, concurrent])).toEqual(["helper_unavailable", "helper_unavailable"]);
    });
    expect(result.current.availability).toBeNull();
  });

  it("does not start a queued fresh probe after its provider session retires", async () => {
    let release!: (detail: AiAvailabilityDetail) => void;
    const availabilityDetail = vi.fn(() => new Promise<AiAvailabilityDetail>((resolve) => { release = resolve; }));
    const first = factory(port({ availabilityDetail }));
    const second = factory(port({ availability: async () => "not_connected" as const }));
    const { result, rerender } = renderHook(({ make }) => useAiAvailability(make), { initialProps: { make: first } });
    let cached!: Promise<AiAvailability>;
    let fresh!: Promise<AiAvailability>;
    await act(async () => {
      cached = result.current.probe();
      fresh = result.current.probe(true);
      await Promise.resolve();
      await Promise.resolve();
    });
    rerender({ make: second });
    await act(async () => {
      release({ state: "not_connected", until: null });
      expect(await Promise.all([cached, fresh])).toEqual(["helper_unavailable", "helper_unavailable"]);
    });
    expect(availabilityDetail).toHaveBeenCalledTimes(1);
  });

  it("fails closed when a pending model probe resolves after a same-provider model change", async () => {
    let release!: (detail: AiAvailabilityDetail) => void;
    const oldModel = factory(port({ availabilityDetail: () => new Promise((resolve) => { release = resolve; }) }));
    const newModel = factory(port({ availability: async () => "not_connected" as const }));
    const { result, rerender } = renderHook(({ make }) => useAiAvailability(make), { initialProps: { make: oldModel } });
    let pending!: Promise<AiAvailability>;
    await act(async () => { pending = result.current.probe(); });
    rerender({ make: newModel });
    await act(async () => {
      release({ state: "available", until: null });
      expect(await pending).toBe("helper_unavailable");
    });
    expect(result.current.availability).toBeNull();
  });

  it("fails closed when an availability probe resolves after the hook unmounts", async () => {
    let release!: (detail: AiAvailabilityDetail) => void;
    const make = factory(port({ availabilityDetail: () => new Promise((resolve) => { release = resolve; }) }));
    const { result, unmount } = renderHook(() => useAiAvailability(make));
    let pending!: Promise<AiAvailability>;
    await act(async () => { pending = result.current.probe(); });
    unmount();
    await act(async () => {
      release({ state: "available", until: null });
      expect(await pending).toBe("helper_unavailable");
    });
  });

  it("probes the new provider without waiting for the old one", async () => {
    let release!: (detail: AiAvailabilityDetail) => void;
    const first = factory(port({ availabilityDetail: () => new Promise((resolve) => { release = resolve; }) }));
    const availability = vi.fn(async () => "not_connected" as const);
    const second = factory(port({ availability }));
    const { result, rerender } = renderHook(({ make }) => useAiAvailability(make), { initialProps: { make: first } });
    let old!: Promise<AiAvailability>;
    let next!: Promise<AiAvailability>;
    await act(async () => { old = result.current.probe(); });
    rerender({ make: second });
    await act(async () => { next = result.current.probe(); });
    // Check before releasing the first provider. Its response must not block the new one.
    const callsBeforeRelease = availability.mock.calls.length;
    await act(async () => {
      release({ state: "available", until: null });
      await Promise.all([old, next]);
    });
    expect(callsBeforeRelease).toBe(1);
    expect(result.current.availability).toBe("not_connected");
  });

  describe("reprobe", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("does not queue more checks while a poll is pending or start them after stop", async () => {
      let release!: (value: AiAvailability) => void;
      const availability = vi.fn().mockImplementationOnce(() => new Promise<AiAvailability>(resolve => { release = resolve; })).mockResolvedValue("not_connected");
      const make = factory(port({ availability }));
      const { result } = renderHook(() => useAiAvailability(make));
      let stop!: () => void;
      act(() => { stop = result.current.reprobe(1000); });
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(availability).toHaveBeenCalledTimes(1);
      act(() => stop());
      await act(async () => { release("not_connected"); await vi.advanceTimersByTimeAsync(5000); });
      expect(availability).toHaveBeenCalledTimes(1);
    });

    it("keeps probing fresh through the non-terminal states and stops on a terminal one", async () => {
      const states: AiAvailability[] = ["connecting", "needs_sign_in", "limit_reached", "provider_unavailable", "model_not_ready", "plan_not_eligible", "available"];
      const availability = vi.fn(async () => states.shift() ?? ("available" as const));
      const make = factory(port({ availability }));
      const { result } = renderHook(() => useAiAvailability(make));
      act(() => {
        result.current.reprobe(1000);
      });
      for (let i = 0; i < 6; i += 1) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1000);
        });
      }
      expect(availability).toHaveBeenCalledTimes(6);
      expect(availability).toHaveBeenLastCalledWith(true);
      expect(result.current.availability).toBe("plan_not_eligible");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      // plan_not_eligible is terminal: no further probe.
      expect(availability).toHaveBeenCalledTimes(6);
    });

    it("stops on each terminal state", async () => {
      for (const terminal of AI_TERMINAL_STATES) {
        const availability = vi.fn(async () => terminal);
        const make = factory(port({ availability }));
        const { result, unmount } = renderHook(() => useAiAvailability(make));
        act(() => {
          result.current.reprobe(500);
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2500);
        });
        expect(availability, terminal).toHaveBeenCalledTimes(1);
        unmount();
      }
    });

    it("stops at the cap and when the stop function is called", async () => {
      const availability = vi.fn(async () => "not_connected" as const);
      const make = factory(port({ availability }));
      const { result } = renderHook(() => useAiAvailability(make));
      let stop: () => void = () => undefined;
      act(() => {
        stop = result.current.reprobe(1000, 3500);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6000);
      });
      expect(availability).toHaveBeenCalledTimes(3);
      act(() => {
        stop = result.current.reprobe(1000);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      act(() => stop());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
      expect(availability).toHaveBeenCalledTimes(5);
      expect(result.current.availability).toBe("not_connected");
    });

    it("keeps the polling cap when the system clock moves backwards", async () => {
      const availability = vi.fn(async () => "not_connected" as const);
      const make = factory(port({ availability }));
      const { result } = renderHook(() => useAiAvailability(make));
      act(() => { result.current.reprobe(1000, 3500); });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      vi.setSystemTime(Date.now() - 3_600_000);
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(availability).toHaveBeenCalledTimes(3);
    });

    it("does not let a retired poll stop its replacement", async () => {
      let release!: (state: AiAvailability) => void;
      const availability = vi.fn()
        .mockImplementationOnce(() => new Promise<AiAvailability>((resolve) => { release = resolve; }))
        .mockResolvedValue("not_connected");
      const make = factory(port({ availability }));
      const { result } = renderHook(() => useAiAvailability(make));
      act(() => { result.current.reprobe(1000); });
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      act(() => { result.current.reprobe(1000); });
      await act(async () => { release("available"); });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(availability).toHaveBeenCalledTimes(3);
      expect(result.current.availability).toBe("not_connected");
    });
  });
});
