// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { WatchActivityEvent } from "@talos/core";
import { DEV_MACHINE } from "@talos/core";
import { AppContext } from "../app/context";
import type { AppContextValue } from "../app/context";
import { HOME } from "../app/router";
import type { Route } from "../app/router";
import { fakeAdapters, fakeContextValue, fakeWatchController, fakeWatchPort, fakeWatchState } from "../app/testing";
import type { GuidedController } from "../guided/state";
import { EMPTY_BRIEF } from "../scan/machine";
import { DEFAULT_SETTINGS } from "../settings";
import { WatchControllerContext } from "../watch/watch-controller";
import { ChatLiveProvider, useChatLive } from "./ChatLive";
import type { ChatLive } from "./ChatLive";
import { ChatDraftContext } from "./draft";
import { ACT_ITEM, REPLY, REPORT, fakeBridge, planFor, scriptedExplainer } from "./testing";

afterEach(() => {
  cleanup();
});

/** The provider over a router the test moves by hand; the probe stands for the home and is drawn only on it. */
function mount() {
  const plan = planFor(true);
  const { bridge } = fakeBridge(plan);
  const explainer = scriptedExplainer({ hold: true });
  const port = { listener: null as ((e: WatchActivityEvent) => void) | null };
  const adapters = fakeAdapters({
    createExplainer: vi.fn(async () => explainer.port),
    watch: fakeWatchPort({
      investigate: vi.fn(async () => ({ roundId: "round-1", queued: true, reason: null }) as const),
      onActivity: vi.fn((listener: (e: WatchActivityEvent) => void) => {
        port.listener = listener;
        return () => undefined;
      }),
    }),
  });
  const watch = fakeWatchController();
  const watchState = fakeWatchState({ rating: "act_now", items: [ACT_ITEM] });
  const guided = { chat: bridge, phase: { kind: "chat", plan, diff: null, active: null, walking: false, reminders: [] } } as unknown as GuidedController;
  const holder: { route: Route; seen: ChatLive[] } = { route: HOME, seen: [] };
  const Probe = () => {
    holder.seen.push(useChatLive());
    return null;
  };
  const Root = () => {
    const base = fakeContextValue({
      adapters,
      license: { status: "none" },
      gate: { licensed: true, freeFixes: plan.freeFixes, has: () => true, fixLocked: () => false, explainLocked: () => false, watchLocked: false },
      scanState: { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF },
      settings: { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" }, watch: { ...DEFAULT_SETTINGS.watch, enabled: true } },
    });
    const value: AppContextValue = { ...base, router: { ...base.router, route: holder.route }, ai: { ...base.ai, availability: "available" } };
    return createElement(
      AppContext.Provider,
      { value },
      createElement(
        WatchControllerContext.Provider,
        { value: { ...watch, state: watchState } },
        createElement(ChatDraftContext.Provider, { value: { draft: null, consume: vi.fn() } }, createElement(ChatLiveProvider, { guided }, holder.route.name === "home" ? createElement(Probe) : null)),
      ),
    );
  };
  const view = render(createElement(Root));
  const go = (route: Route) => {
    holder.route = route;
    view.rerender(createElement(Root));
  };
  const last = () => holder.seen.at(-1)!;
  const emit = (e: WatchActivityEvent) => act(() => port.listener?.(e));
  return { go, last, holder, explainer, emit };
}

describe("ChatLiveProvider", () => {
  it("keeps the controller, the transcript and a streaming turn across home > settings > home", async () => {
    const m = mount();
    const before = m.last().chat;
    act(() => void before.controller.send("Why does the disk matter?"));
    expect(m.last().chat.busy).toBe(true);
    await waitFor(() => expect(m.explainer.calls).toHaveLength(1));
    m.go({ name: "settings" });
    const away = m.holder.seen.length;
    await act(async () => {
      m.explainer.settle();
      await Promise.resolve();
    });
    m.go(HOME);
    expect(m.holder.seen.length).toBeGreaterThan(away);
    await waitFor(() => expect(m.last().chat.busy).toBe(false));
    const after = m.last().chat;
    expect(after.controller).toBe(before.controller);
    const model = after.state.messages.filter((m) => m.kind === "model").at(-1);
    expect(model?.kind === "model" && model.text).toBe(REPLY.reply);
    // The turn was never cut short by the detour.
    expect(after.state.messages.some((msg) => msg.kind === "person" && msg.stopped)).toBe(false);
  });

  it("a round's rows that arrive while Settings is open are there back on the home", async () => {
    const m = mount();
    act(() => void m.last().chat.controller.chip("look_into"));
    await waitFor(() => expect(m.last().chat.state.messages.some((msg) => msg.kind === "app" && msg.round !== null)).toBe(true));
    const messages = m.last().chat.state.messages;
    m.go({ name: "settings" });
    m.emit({ roundId: "round-1", probeId: "probe.persistence", status: "running", startedAt: "2026-10-16T13:40:00.000Z" });
    m.go(HOME);
    expect(m.last().chat.extras["round-1"]?.map((r) => r.status)).toEqual(["running"]);
    expect(m.last().chat.state.messages.slice(0, messages.length)).toEqual(messages);
  });

  it("useChatLive throws outside the provider", () => {
    const Bare = () => {
      useChatLive();
      return null;
    };
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(createElement(Bare))).toThrow(/outside ChatLiveProvider/);
    spy.mockRestore();
  });
});
