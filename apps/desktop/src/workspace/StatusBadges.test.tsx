import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PROBE_IDS } from "@talos/core";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue, fakeWatchController, fakeWatchState } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DEFAULT_SETTINGS } from "../settings";
import { WatchControllerContext } from "../watch/watch-controller";
import { StatusBadges, watchIndicator } from "./StatusBadges";

afterEach(() => { cleanup(); vi.useRealTimers(); });

it("keeps off, paused, gated, unknown and incomplete monitoring separate from an active watch", () => {
  expect(watchIndicator(null, true).label).toBe("Watch status unknown");
  expect(watchIndicator(fakeWatchState({ enabled: false }), true).label).toBe("Mac watch off");
  expect(watchIndicator(fakeWatchState(), false).label).toBe("Mac watch unavailable");
  expect(watchIndicator(fakeWatchState({ licensed: false }), true).label).toBe("Mac watch unavailable");
  expect(watchIndicator(fakeWatchState({ pausedUntil: new Date(Date.now() + 60_000).toISOString() }), true).label).toBe("Mac watch paused");
  expect(watchIndicator(fakeWatchState({ unavailable: [{ probeId: PROBE_IDS[0]!, reason: "timeout" }] }), true).label).toBe("Watch has coverage gaps");
  expect(watchIndicator(fakeWatchState({ lastCheckAt: null }), true).label).toBe("Mac watch starting");
  expect(watchIndicator(fakeWatchState(), true).label).toBe("Mac watch on");
});

function draw(availability: "available" | "not_connected" | null) {
  const base = fakeContextValue({ adapters: fakeAdapters(), gate: stubGate(true), settings: { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" } }, scanState: { kind: "idle", last: null }, license: { status: "none" } });
  vi.spyOn(base.adapters.aiConnect, "start"); vi.spyOn(base.adapters.advisories, "research");
  const value = { ...base, router: { ...base.router, route: { name: "home" as const } }, ai: { ...base.ai, availability } };
  const watch = fakeWatchController({ state: fakeWatchState({ enabled: false }) });
  render(<AppContext.Provider value={value}><WatchControllerContext.Provider value={watch}><StatusBadges /></WatchControllerContext.Provider></AppContext.Provider>);
  return { value, watch };
}

it("shows connection and watch warnings and opens their canonical controls without changing them", () => {
  const { value, watch } = draw("not_connected");
  fireEvent.click(screen.getByRole("button", { name: "AI disconnected. Open AI controls" }));
  expect(value.router.replace).toHaveBeenCalledWith({ name: "home", panel: "ai" });
  fireEvent.click(screen.getByRole("button", { name: "Mac watch off. Open watch controls" }));
  expect(value.router.replace).toHaveBeenCalledWith({ name: "home", panel: "watch" });
  expect(watch.setEnabled).not.toHaveBeenCalled();
  expect(value.adapters.aiConnect.start).not.toHaveBeenCalled();
  expect(value.adapters.advisories.research).not.toHaveBeenCalled();
});

it("does not show a connection prompt when the selected provider is ready", () => {
  draw("available");
  expect(screen.getByRole("button", { name: "ChatGPT ready. Open AI controls" })).toBeTruthy();
  expect(screen.queryByText("AI disconnected")).toBeNull();
});

it("marks a missing readiness reply unknown after the view deadline", async () => {
  vi.useFakeTimers(); draw(null);
  expect(screen.getByText("Checking AI")).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(screen.getByText("AI status unknown")).toBeTruthy();
});
