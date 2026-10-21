// @vitest-environment jsdom
// End-to-end cover for the fixInFlight guard: a main:shown while a fix waits for the password must not start a scan.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DEV_MACHINE, MACOS_CATALOG, evaluate } from "@talos/core";
import type { BatchOutcome, FixOutcome, WatchOpenScreen } from "@talos/core";
import { fakeAdapters, fakeFixPort, fakePlan, fakeWatchPort } from "./testing";
import { VALID_TEST_LICENSE } from "./gate.testing";
import { ACTIVITY, BATCH } from "../guided/copy";
import { resetLaunchGuard } from "../guided/timing";

const report = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: "2026-10-15T10:00:00.000Z", os: "macos" });
let shownListener: ((event: { screen: WatchOpenScreen }) => void) | null = null;
const watch = fakeWatchPort({
  onShown: vi.fn((listener: (event: { screen: WatchOpenScreen }) => void) => {
    shownListener = listener;
    return () => {
      shownListener = null;
    };
  }),
});
// The fix never resolves: the password box is up. Licensed, since the free version runs no fix (DESIGN-TIERS F2).
const base = fakeAdapters();
const adapters = fakeAdapters({
  license: { ...base.license, current: vi.fn(async () => VALID_TEST_LICENSE) },
  reports: { saveLast: vi.fn(async () => undefined), loadLast: vi.fn(async () => report) },
  fixes: fakeFixPort(fakePlan({ ruleId: "TL-MAC-002" }), { apply: vi.fn(() => new Promise<FixOutcome>(() => undefined)), applyBatch: vi.fn(() => new Promise<BatchOutcome>(() => undefined)) }),
  watch,
});

vi.mock("../adapters", () => ({ createAdapters: () => adapters }));
vi.mock("../settings", async (importOriginal) => {
  const original = await importOriginal<typeof import("../settings")>();
  return {
    ...original,
    loadSettings: () => ({ ...original.DEFAULT_SETTINGS, onboarded: true }),
    saveSettings: vi.fn(),
  };
});

afterEach(() => cleanup());

describe("reopen launch check-up", () => {
  // The App import alone takes up to 2 s on a loaded machine, so the case gets 15 s.
  it("does not start a scan on main:shown home while a fix is waiting for the password", async () => {
    window.__talosDemoPace = 0;
    resetLaunchGuard();
    const { default: App } = await import("../App");
    render(createElement(App));
    await waitFor(() => expect(adapters.systemState.collect).toHaveBeenCalledTimes(1));
    // P0: the chat is the home. The result card sits on the panel; the firewall's batch card is reached through the typed list (the chip is typed-only, DESIGN-HOME-V2 section 3).
    await waitFor(() => expect(document.querySelector(".chat-composer textarea")).toBeTruthy(), { timeout: 8000 });
    const field = document.querySelector(".chat-composer textarea") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "Show me the list" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(screen.getByRole("button", { name: /The firewall is off/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /The firewall is off/ }));
    await waitFor(() => expect(document.querySelector(".chat-card[data-kind='batch']")).toBeTruthy());
    fireEvent.click(within(document.querySelector(".chat-card[data-kind='batch']") as HTMLElement).getByRole("button", { name: BATCH.button }));
    await waitFor(() => expect(adapters.fixes.applyBatch).toHaveBeenCalledTimes(1), { timeout: 5000 });
    await act(async () => undefined);
    // The running row's word says macOS is asking.
    const passwordRow = () => document.querySelector(".chat-activity-row[data-state='running'] .activity-word")?.textContent;
    await waitFor(() => expect(passwordRow()).toBe(ACTIVITY.words.password));
    await waitFor(() => expect(shownListener).not.toBeNull());

    resetLaunchGuard();
    act(() => shownListener?.({ screen: "home" }));
    await act(async () => undefined);
    // DESIGN-V03 section 4: never while a fix is in flight.
    expect(adapters.systemState.collect).toHaveBeenCalledTimes(1);
    expect(passwordRow()).toBe(ACTIVITY.words.password);
  }, 15000);
});
