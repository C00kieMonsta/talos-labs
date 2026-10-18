// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import type { ActivityEvent, WatchActivityEvent } from "@talos/core";
import { fakePlan } from "../app/testing";
import type { FixingState } from "../scan/machine";
import { probeEvent, useFixActivity, useWatchActivity } from "./useActivity";

afterEach(cleanup);

const plan = fakePlan({ ruleId: "TL-MAC-002", needsPassword: true });

function single(phase: FixingState["phase"], extra: Partial<Extract<FixingState, { kind: "single" }>> = {}): FixingState {
  return { kind: "single", plan, phase, step: 1, of: 1, error: null, result: null, ...extra };
}

interface Props {
  cardId: string;
  fixing: FixingState | null;
  preparing: boolean;
}

function setup(initial: Props) {
  let tick = 100;
  const now = () => {
    tick += 10;
    return tick;
  };
  const hook = renderHook((p: Props) => useFixActivity(p.cardId, p.fixing, p.preparing, now), { initialProps: initial });
  return hook;
}

describe("useFixActivity", () => {
  it("accumulates rows in order, keeps the first row's `at`, and keeps rows once the fix settles", () => {
    const hook = setup({ cardId: "s1", fixing: null, preparing: true });
    expect(hook.result.current.map((r) => r.kind)).toEqual(["preparing"]);
    const firstAt = hook.result.current[0]?.at;
    hook.rerender({ cardId: "s1", fixing: single("confirm"), preparing: true });
    hook.rerender({ cardId: "s1", fixing: single("waiting_for_password"), preparing: false });
    hook.rerender({ cardId: "s1", fixing: single("rechecking"), preparing: false });
    hook.rerender({ cardId: "s1", fixing: single("done", { result: "pass" }), preparing: false });
    expect(hook.result.current.map((r) => `${r.kind}:${r.status}`)).toEqual(["preparing:done", "fixing:done", "rechecking:done"]);
    expect(hook.result.current[0]?.at).toBe(firstAt);
    hook.rerender({ cardId: "s1", fixing: null, preparing: false });
    expect(hook.result.current.length).toBe(3);
  });

  it("clears on a new card", () => {
    const hook = setup({ cardId: "s1", fixing: single("waiting_for_password"), preparing: false });
    expect(hook.result.current.length).toBe(2);
    hook.rerender({ cardId: "s2", fixing: null, preparing: false });
    expect(hook.result.current).toEqual([]);
    hook.rerender({ cardId: "s2", fixing: null, preparing: true });
    expect(hook.result.current.map((r) => r.kind)).toEqual(["preparing"]);
  });

  it("clears on a second tap after a failed sequence, and keeps the rows on the settle render", () => {
    const hook = setup({ cardId: "s1", fixing: null, preparing: true });
    hook.rerender({ cardId: "s1", fixing: single("rechecking"), preparing: false });
    hook.rerender({ cardId: "s1", fixing: single("done", { result: "still_failing" }), preparing: false });
    expect(hook.result.current.at(-1)?.status).toBe("failed");
    hook.rerender({ cardId: "s1", fixing: null, preparing: false });
    expect(hook.result.current.length).toBe(3);
    hook.rerender({ cardId: "s1", fixing: null, preparing: true });
    expect(hook.result.current.map((r) => `${r.kind}:${r.status}`)).toEqual(["preparing:running"]);
  });

  it("has no rows when nothing ran", () => {
    const hook = setup({ cardId: "s1", fixing: null, preparing: false });
    expect(hook.result.current).toEqual([]);
    hook.rerender({ cardId: "s1", fixing: null, preparing: false });
    expect(hook.result.current).toEqual([]);
  });

  it("returns the same array when nothing changed", () => {
    const hook = setup({ cardId: "s1", fixing: single("waiting_for_password"), preparing: false });
    const first = hook.result.current;
    hook.rerender({ cardId: "s1", fixing: single("waiting_for_password"), preparing: false });
    expect(hook.result.current).toEqual(first);
  });
});

/* AGENT part B, chat side: the probe rows of an investigation round. */
describe("useWatchActivity", () => {
  const running: WatchActivityEvent = { roundId: "r1", probeId: "probe.persistence", status: "running", startedAt: "2026-10-18T10:00:00.000Z" };
  const done: WatchActivityEvent = { ...running, status: "done", endedAt: "2026-10-18T10:00:02.000Z", outcome: "changed", reason: "A new start-up item is the one worth checking." };

  function port() {
    const listeners = new Set<(e: WatchActivityEvent) => void>();
    return {
      listeners,
      onActivity: vi.fn((listener: (e: WatchActivityEvent) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }),
      emit: (e: WatchActivityEvent) => listeners.forEach((l) => l(e)),
    };
  }

  it("probeEvent maps a payload to one probe row: the round as cardId, round plus probe as id, reason as modelLine, endedAt null while running", () => {
    expect(probeEvent(running)).toEqual({ id: "r1:probe.persistence", cardId: "r1", kind: "probe", status: "running", at: Date.parse(running.startedAt), endedAt: null, ruleId: null, count: null, step: null, of: null, probeId: "probe.persistence", sectionKey: null, outcome: null, modelLine: null });
    expect(probeEvent(done)).toMatchObject({ id: "r1:probe.persistence", status: "done", endedAt: Date.parse("2026-10-18T10:00:02.000Z"), outcome: "changed", modelLine: done.reason });
    expect(probeEvent({ ...done, reason: undefined })).toMatchObject({ modelLine: null });
  });

  it("subscribes once per port, hands accepted rounds' rows to onEvent with the payload, drops the rest, and unsubscribes on unmount", () => {
    const p = port();
    const onEvent = vi.fn<(event: ActivityEvent, payload: WatchActivityEvent) => void>();
    const accept = vi.fn((roundId: string) => roundId === "r1");
    const hook = renderHook(() => useWatchActivity(p, accept, onEvent));
    expect(p.onActivity).toHaveBeenCalledTimes(1);
    p.emit(running);
    p.emit(done);
    p.emit({ ...running, roundId: "r2" });
    expect(onEvent).toHaveBeenCalledTimes(2);
    expect(onEvent.mock.calls[0]?.[0]).toMatchObject({ id: "r1:probe.persistence", status: "running" });
    expect(onEvent.mock.calls[1]?.[0]).toMatchObject({ id: "r1:probe.persistence", status: "done", modelLine: done.reason });
    expect(onEvent.mock.calls[1]?.[1]).toBe(done);
    expect(accept).toHaveBeenCalledWith("r2");
    hook.rerender();
    expect(p.onActivity).toHaveBeenCalledTimes(1);
    hook.unmount();
    expect(p.listeners.size).toBe(0);
  });
});
