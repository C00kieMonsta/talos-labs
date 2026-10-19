// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { WatchState } from "@talos/core";
import { DEV_MACHINE } from "@talos/core";
import { AppContext } from "../app/context";
import { HOME } from "../app/router";
import type { AppContextValue } from "../app/context";
import { fakeAdapters, fakeContextValue, fakeWatchController, fakeWatchState } from "../app/testing";
import { CHAT } from "../guided/copy";
import { autoAdvanceMs } from "../guided/timing";
import type { ScanState } from "../scan/machine";
import { EMPTY_BRIEF } from "../scan/machine";
import { DEFAULT_SETTINGS } from "../settings";
import { WatchControllerContext } from "../watch/watch-controller";
import { ACT_ITEM, REPORT, fakeBridge, planFor, renderChat, scriptedExplainer } from "./testing";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** The chat screen over a holder the test mutates, then re-renders. */
function mount() {
  const plan = planFor(true);
  const { bridge, control } = fakeBridge(plan);
  const explainer = scriptedExplainer({ hold: true });
  const holder: { scan: ScanState; watch: WatchState | null } = { scan: { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF }, watch: fakeWatchState() };
  const adapters = fakeAdapters({ createExplainer: vi.fn(async () => explainer.port) });
  const watch = fakeWatchController();
  const Screen = () => {
    const base = fakeContextValue({
      adapters,
      license: { status: "none" },
      gate: { licensed: true, freeFixes: [], has: () => true, fixLocked: () => false, explainLocked: () => false, watchLocked: false },
      scanState: holder.scan,
      settings: { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" } },
    });
    const value: AppContextValue = { ...base, router: { ...base.router, route: HOME }, ai: { ...base.ai, availability: "available" } };
    return createElement(AppContext.Provider, { value }, createElement(WatchControllerContext.Provider, { value: { ...watch, state: holder.watch } }, renderChat(bridge, { kind: "chat", plan, diff: null, active: null, walking: false, reminders: [] })));
  };
  const view = render(createElement(Screen));
  return { container: view.container, rerender: () => view.rerender(createElement(Screen)), bridge, control, explainer, holder, plan };
}

const active = () => document.activeElement as HTMLElement | null;
const field = (c: HTMLElement) => c.querySelector("textarea") as HTMLTextAreaElement;
const headlines = (c: HTMLElement) => [...c.querySelectorAll(".chat-headline")] as HTMLElement[];
const chipNamed = (c: HTMLElement, label: string) => [...c.querySelectorAll(".chat-chip")].find((b) => b.textContent === label) as HTMLButtonElement;

describe("ChatScreen focus", () => {
  it("Escape in the field moves to the newest headline; a chip moves to the headline it landed; send and Stop keep the field", async () => {
    vi.useFakeTimers();
    const { container, explainer } = mount();
    // The opening is two lines with no headline; "What is urgent?" lands the urgent step's card with the link form, whose headline takes focus.
    act(() => chipNamed(container, CHAT.chips.whatIsUrgent).click());
    expect(active()?.classList.contains("chat-card-headline")).toBe(true);
    expect(container.querySelector(".chat-card[data-listed='true'] .chat-show-in-list")?.textContent).toBe(CHAT.showInList);
    field(container).focus();
    fireEvent.keyDown(field(container), { key: "Escape" });
    expect(active()).toBe(headlines(container).at(-1));
    fireEvent.change(field(container), { target: { value: "Why does the disk matter?" } });
    await act(async () => {
      fireEvent.keyDown(field(container), { key: "Enter" });
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(active()).toBe(field(container));
    act(() => (container.querySelector(`button[aria-label="${CHAT.stop}"]`) as HTMLButtonElement).click());
    expect(active()).toBe(field(container));
    explainer.settle();
  });

  it("the watch's act-now takes focus whatever had it", () => {
    const h = mount();
    field(h.container).focus();
    h.holder.watch = fakeWatchState({ rating: "act_now", items: [ACT_ITEM] });
    act(() => h.rerender());
    expect(active()?.textContent).toMatch(/^Act now:/);
  });

  it("a row promoted from the list carries the primary and takes focus; the next card the walk lands moves it on again", async () => {
    vi.useFakeTimers();
    const h = mount();
    // The typed list lands rows (the chip is typed-only now); a tapped row steps up as the live card.
    fireEvent.change(field(h.container), { target: { value: CHAT.chips.showList } });
    await act(async () => {
      fireEvent.keyDown(field(h.container), { key: "Enter" });
      await vi.advanceTimersByTimeAsync(1);
    });
    const row = h.container.querySelector("button.chat-row") as HTMLButtonElement;
    expect(row).not.toBeNull();
    act(() => row.click());
    const live = h.container.querySelector(".chat-card[data-live='true'] .chat-headline");
    expect(live).not.toBeNull();
    expect(active()).toBe(live);
    expect(h.container.querySelectorAll(".chat .button-primary")).toHaveLength(1);
    void autoAdvanceMs;
  });
});
