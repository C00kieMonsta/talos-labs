// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { DEV_MACHINE } from "@talos/core";
import { AppContext } from "../app/context";
import { HOME } from "../app/router";
import type { AppContextValue } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { CHAT } from "../guided/copy";
import { DEFAULT_SETTINGS } from "../settings";
import { REPORT, fakeBridge, planFor, renderChat, scriptedExplainer } from "./testing";
import type { ScriptedChat } from "./testing";
import { EMPTY_BRIEF } from "../scan/machine";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function mount(script: ScriptedChat) {
  const plan = planFor(true);
  const { bridge } = fakeBridge(plan);
  const explainer = scriptedExplainer(script);
  const base = fakeContextValue({
    adapters: fakeAdapters({ createExplainer: vi.fn(async () => explainer.port) }),
    license: { status: "none" },
    gate: { licensed: true, freeFixes: [], has: () => true, fixLocked: () => false, explainLocked: () => false, watchLocked: false },
    scanState: { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF },
    settings: { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" } },
  });
  const value: AppContextValue = { ...base, router: { ...base.router, route: HOME }, ai: { ...base.ai, availability: "available" } };
  const view = render(createElement(AppContext.Provider, { value }, renderChat(bridge, { kind: "chat", plan, diff: null, active: null, walking: false, reminders: [] })));
  return { ...view, explainer };
}

/** Every live region but the two form errors inside a card (the licence key and the passphrase), which stay assertive by design. */
function live(container: HTMLElement): Element[] {
  return [...container.querySelectorAll("[aria-live], [role='status'], [role='log'], [role='alert']")].filter((el) => el.getAttribute("aria-live") !== "off" && !el.matches(".chat-card .notice[role='alert']"));
}

describe("the chat's live regions", () => {
  it("has exactly one, the status element outside the log, and the log's text does not change while a model block streams", async () => {
    vi.useFakeTimers();
    const { container, explainer } = mount({ partials: ["The disk", "The disk matters.", "The disk matters. A lost bag."], hold: true });
    const regions = live(container);
    expect(regions).toHaveLength(1);
    expect(regions[0]?.classList.contains("chat-status")).toBe(true);
    expect(container.querySelector(".chat")?.contains(regions[0] ?? null)).toBe(false);
    const field = container.querySelector("textarea") as HTMLTextAreaElement;
    const status = () => regions[0]?.textContent?.trim();
    fireEvent.change(field, { target: { value: "Why does the disk matter?" } });
    await act(async () => {
      fireEvent.keyDown(field, { key: "Enter" });
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(status()).toBe(CHAT.writing);
    const before = status();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(container.querySelector(".guided-model .model-text")?.textContent).toContain("The disk");
    expect(status()).toBe(before);
    expect(live(container)).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000);
    });
    expect(status()).toBe(CHAT.stillWaiting.chatgpt);
    const stop = container.querySelector(`button[aria-label="${CHAT.stop}"]`) as HTMLButtonElement;
    act(() => stop.click());
    expect(status()).toBe(CHAT.stopped);
    expect(container.querySelector(".guided-model")).toBeNull();
    explainer.settle();
  });

  it("an answered card carries the link form, adds no live region inside the log, and the pane keeps its hidden heading", () => {
    const { container } = mount({ hold: true });
    // The opening lands the result card in the panel (DESIGN-SIMPLE section 3); "What is urgent?" lands the step's card with "Show me in the list".
    act(() => [...container.querySelectorAll<HTMLButtonElement>("button.chat-chip")].find((b) => b.textContent === CHAT.chips.whatIsUrgent)?.click());
    expect(container.querySelector(".chat-card[data-listed='true'] .chat-show-in-list")?.textContent).toBe(CHAT.showInList);
    expect(container.querySelectorAll(".chat .button-primary")).toHaveLength(0);
    expect(live(container)).toHaveLength(1);
    expect(container.querySelector(".chat [role='status']")).toBeNull();
    // The band's title is the home's one h1; the pane's hidden heading is an h2 with its name.
    expect(container.querySelector("h1.visually-hidden")).toBeNull();
    expect(container.querySelector("h2.visually-hidden")?.textContent).toBe(CHAT.askTalos);
    expect(container.querySelector(".chat-head")?.textContent).toBe(CHAT.askTalos);
  });

  it("announces the opening line and the result of a typed list, and the strip holds no link and no Back on a root", async () => {
    const { container } = mount({});
    const status = container.querySelector(".chat-status");
    expect(status?.textContent?.trim()).toMatch(/^I found/);
    // The list is a typed form now (TYPED_ONLY), never a chip.
    expect([...container.querySelectorAll(".chat-chip")].map((b) => b.textContent)).not.toContain(CHAT.chips.showList);
    const field = container.querySelector("textarea") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: CHAT.chips.showList } });
    await act(async () => {
      fireEvent.keyDown(field, { key: "Enter" });
      await Promise.resolve();
    });
    expect(status?.textContent?.trim()).toBe(CHAT.list);
    // The result card holds the primary on the check-up panel (DESIGN-SIMPLE section 3), so the log has none; the list is rows.
    expect(container.querySelectorAll(".chat-card .button-primary")).toHaveLength(0);
    expect(container.querySelectorAll(".chat-row").length).toBeGreaterThan(1);
    expect([...container.querySelectorAll(".guided-strip-link")].map((b) => b.textContent)).toEqual([]);
    expect(container.querySelector("button.toolbar-back")).toBeNull();
  });
});
