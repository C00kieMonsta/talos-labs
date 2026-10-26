// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { AiAvailability, ExplainerPort } from "@talos/core";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue, noExplainer } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DEFAULT_SETTINGS } from "../settings";
import type { ResearchSettings } from "./port";
import { useResearchConnection } from "./useResearchConnection";

afterEach(() => { cleanup(); vi.useRealTimers(); });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => { resolve = yes; });
  return { promise, resolve };
}

function fixture(overrides: { chatProvider?: "apple" | "chatgpt" | "claude_plan"; aiEnabled?: boolean; availability?: AiAvailability | null; probe?: (fresh?: boolean) => Promise<AiAvailability>; createExplainer?: (settings: typeof DEFAULT_SETTINGS.explainer) => Promise<ExplainerPort> } = {}) {
  const createExplainer = vi.fn(overrides.createExplainer ?? (async () => noExplainer));
  const adapters = fakeAdapters({ createExplainer });
  const base = fakeContextValue({
    adapters,
    license: { status: "none" },
    gate: stubGate(true),
    scanState: { kind: "idle", last: null },
    settings: { ...DEFAULT_SETTINGS, explainer: { ...DEFAULT_SETTINGS.explainer, provider: overrides.chatProvider ?? "apple", aiEnabled: overrides.aiEnabled ?? true } },
  });
  const probe = vi.fn(overrides.probe ?? (async () => overrides.availability ?? "off"));
  const context = { ...base, ai: { ...base.ai, availability: overrides.availability ?? null, probe } };
  const wrapper = ({ children }: { children: React.ReactNode }) => <AppContext.Provider value={context}>{children}</AppContext.Provider>;
  return { context, createExplainer, probe, wrapper };
}

it("uses the selected connected chat session instead of falsely asking to connect again", async () => {
  const h = fixture({ chatProvider: "chatgpt", availability: "available" });
  const { result } = renderHook(() => useResearchConnection("chatgpt"), { wrapper: h.wrapper });
  await act(async () => { await Promise.resolve(); });
  expect(result.current).toEqual({ availability: "available", checking: false });
  expect(h.createExplainer).not.toHaveBeenCalled();
  expect(h.probe).not.toHaveBeenCalled();
});

it("checks another research provider without changing chat settings or invoking research or inference", async () => {
  const explain = vi.fn();
  const chat = vi.fn();
  const availability = vi.fn(async () => "needs_sign_in" as const);
  const candidate = { ...noExplainer, availability, explain, chat };
  const h = fixture({ chatProvider: "apple", createExplainer: async () => candidate });
  const { result } = renderHook(() => useResearchConnection("claude_plan"), { wrapper: h.wrapper });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(result.current.availability).toBe("needs_sign_in");
  expect(h.createExplainer).toHaveBeenCalledWith({ ...h.context.settings.explainer, provider: "claude_plan", aiEnabled: true });
  expect(availability).toHaveBeenCalledOnce();
  expect(explain).not.toHaveBeenCalled();
  expect(chat).not.toHaveBeenCalled();
  expect(vi.spyOn(h.context.adapters.aiConnect, "start")).not.toHaveBeenCalled();
  expect(h.context.updateExplainer).not.toHaveBeenCalled();
});

it("uses a read-only provider probe when chat AI is off", async () => {
  const availability = vi.fn(async () => "available" as const);
  const h = fixture({ chatProvider: "claude_plan", aiEnabled: false, createExplainer: async () => ({ ...noExplainer, availability }) });
  const { result } = renderHook(() => useResearchConnection("claude_plan"), { wrapper: h.wrapper });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(result.current.availability).toBe("available");
  expect(h.probe).not.toHaveBeenCalled();
  expect(h.createExplainer).toHaveBeenCalledWith({ ...h.context.settings.explainer, provider: "claude_plan", aiEnabled: true });
});

it("rechecks on focus and leaves unknown or timed-out availability disconnected", async () => {
  vi.useFakeTimers();
  const pending = deferred<AiAvailability>();
  const h = fixture({ chatProvider: "apple", createExplainer: async () => ({ ...noExplainer, availability: () => pending.promise }) });
  const { result } = renderHook(() => useResearchConnection("claude_plan"), { wrapper: h.wrapper });
  expect(result.current.checking).toBe(true);
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(result.current).toEqual({ availability: null, checking: false });
  await act(async () => { pending.resolve("available"); await pending.promise; });
  expect(result.current.availability).toBeNull();
  window.dispatchEvent(new Event("focus"));
  expect(h.createExplainer).toHaveBeenCalledTimes(2);
});

it("ignores a pending provider result after the research provider changes", async () => {
  const pending = deferred<AiAvailability>();
  const createExplainer = vi.fn()
    .mockResolvedValueOnce({ ...noExplainer, availability: () => pending.promise })
    .mockResolvedValue({ ...noExplainer, availability: async () => "not_connected" as const });
  let value = fakeContextValue({ adapters: fakeAdapters({ createExplainer }), license: { status: "none" }, gate: stubGate(true), scanState: { kind: "idle", last: null }, settings: { ...DEFAULT_SETTINGS, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "apple" } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => <AppContext.Provider value={value}>{children}</AppContext.Provider>;
  const { result, rerender } = renderHook(({ provider }: { provider: ResearchSettings["provider"] }) => useResearchConnection(provider), { initialProps: { provider: "claude_plan" }, wrapper });
  await act(async () => { await Promise.resolve(); });
  rerender({ provider: "chatgpt" });
  await act(async () => { await Promise.resolve(); });
  expect(result.current.availability).toBe("not_connected");
  await act(async () => { pending.resolve("available"); await pending.promise; });
  expect(result.current.availability).toBe("not_connected");
});

it("does not overlap a timed-out provider probe when focus returns before the probe settles", async () => {
  vi.useFakeTimers();
  const pending = deferred<AiAvailability>();
  const h = fixture({ createExplainer: async () => ({ ...noExplainer, availability: () => pending.promise }) });
  const { result } = renderHook(() => useResearchConnection("claude_plan"), { wrapper: h.wrapper });
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(result.current).toEqual({ availability: null, checking: false });
  await act(async () => { window.dispatchEvent(new Event("focus")); await Promise.resolve(); });
  expect(h.createExplainer).toHaveBeenCalledOnce();
  await act(async () => { pending.resolve("available"); await pending.promise; });
  expect(result.current.availability).toBeNull();
  await act(async () => { window.dispatchEvent(new Event("focus")); await Promise.resolve(); });
  expect(h.createExplainer).toHaveBeenCalledTimes(2);
});

it("ignores a late reply after unmount", async () => {
  const pending = deferred<AiAvailability>();
  const h = fixture({ createExplainer: async () => ({ ...noExplainer, availability: () => pending.promise }) });
  const { unmount } = renderHook(() => useResearchConnection("claude_plan"), { wrapper: h.wrapper });
  await act(async () => { await Promise.resolve(); });
  unmount();
  await act(async () => { pending.resolve("available"); await pending.promise; });
  expect(h.context.updateExplainer).not.toHaveBeenCalled();
});

it("keeps an existing probe when settings are normalized to the same provider and model values", async () => {
  const pending = deferred<AiAvailability>();
  const h = fixture({ createExplainer: async () => ({ ...noExplainer, availability: () => pending.promise }) });
  let value = h.context;
  const wrapper = ({ children }: { children: React.ReactNode }) => <AppContext.Provider value={value}>{children}</AppContext.Provider>;
  const { rerender } = renderHook(() => useResearchConnection("claude_plan"), { wrapper });
  await act(async () => { await Promise.resolve(); });
  value = { ...value, settings: { ...value.settings, explainer: { ...value.settings.explainer } } };
  rerender();
  await act(async () => { await Promise.resolve(); });
  expect(h.createExplainer).toHaveBeenCalledOnce();
  await act(async () => { pending.resolve("available"); await pending.promise; });
});
