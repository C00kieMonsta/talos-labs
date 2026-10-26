// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AiAvailability, ExplainerFailure } from "@talos/core";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DEFAULT_SETTINGS } from "../settings";
import type { ExplainerProvider } from "../settings";
import { AiConnectionStatus } from "./AiConnectionStatus";

afterEach(() => { cleanup(); vi.useRealTimers(); });

function draw(availability: AiAvailability, failure: ExplainerFailure | null = null, provider: "apple" | "chatgpt" = "apple") {
  const base = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: stubGate(true), scanState: { kind: "idle", last: null }, settings: { ...DEFAULT_SETTINGS, explainer: { ...DEFAULT_SETTINGS.explainer, provider } } });
  const probe = vi.fn(async (): Promise<AiAvailability> => availability);
  const value = { ...base, ai: { ...base.ai, availability, probe } };
  const retry = vi.fn();
  render(<AppContext.Provider value={value}><AiConnectionStatus failure={failure} onRetry={retry} /></AppContext.Provider>);
  return { value, probe, retry };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function deferredRetry(provider: ExplainerProvider = "chatgpt") {
  const base = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: stubGate(true), scanState: { kind: "idle", last: null }, settings: { ...DEFAULT_SETTINGS, explainer: { ...DEFAULT_SETTINGS.explainer, provider } } });
  const pending = deferred<AiAvailability>();
  const probe = vi.fn((fresh = false): Promise<AiAvailability> => fresh ? pending.promise : Promise.resolve("provider_unavailable"));
  const retry = vi.fn();
  let context = { ...base, ai: { ...base.ai, availability: "provider_unavailable" as AiAvailability, probe } };
  const view = render(<AppContext.Provider value={context}><AiConnectionStatus failure="network" onRetry={retry} /></AppContext.Provider>);
  function update({ nextProvider, model, enabled, licensed }: { nextProvider?: ExplainerProvider; model?: string; enabled?: boolean; licensed?: boolean }) {
    const explainer = { ...context.settings.explainer, ...(nextProvider ? { provider: nextProvider } : {}), ...(model ? { chatgptModel: model } : {}), ...(enabled === undefined ? {} : { aiEnabled: enabled }) };
    const nextProbe = nextProvider || model ? vi.fn(async (): Promise<AiAvailability> => "provider_unavailable") : context.ai.probe;
    context = { ...context, settings: { ...context.settings, explainer }, gate: licensed === undefined ? context.gate : stubGate(licensed), ai: { ...context.ai, probe: nextProbe } };
    view.rerender(<AppContext.Provider value={context}><AiConnectionStatus failure="network" onRetry={retry} /></AppContext.Provider>);
  }
  return { context, pending, probe, retry, update, unmount: view.unmount };
}

it("explains an unready Apple model, opens macOS settings and rechecks when focus returns", async () => {
  const h = draw("model_not_ready");
  expect(screen.getByText("Apple Intelligence’s model is not ready.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Open Apple settings" }));
  expect(h.value.adapters.openSettingsPane).toHaveBeenCalledWith("apple_intelligence");
  fireEvent(window, new Event("focus"));
  expect(h.probe).toHaveBeenCalledWith(true);
  expect(h.retry).not.toHaveBeenCalled();
  expect(h.value.adapters.createExplainer).not.toHaveBeenCalled();
});

it("keeps a request failure visible and retries only after a healthy readiness check", async () => {
  const h = draw("available", "timeout");
  expect(screen.getByText("Your AI took too long to answer.")).toBeTruthy();
  h.probe.mockResolvedValueOnce("model_not_ready");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Try again" }) as HTMLButtonElement).disabled).toBe(false));
  expect(h.retry).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(h.retry).toHaveBeenCalledOnce());
});

it("stops readiness polling when the status unmounts", async () => {
  vi.useFakeTimers();
  const h = draw("model_not_ready");
  expect(h.probe).toHaveBeenCalledTimes(1);
  cleanup();
  await vi.advanceTimersByTimeAsync(30_000);
  fireEvent(window, new Event("focus"));
  expect(h.probe).toHaveBeenCalledTimes(1);
});

it("offers local guidance after a cloud provider fails without changing the selection", () => {
  const h = draw("provider_unavailable", null, "chatgpt");
  expect(screen.getByText("Your AI provider could not be reached.")).toBeTruthy();
  expect(screen.getByText("Your check-up and Guide me still work. Review local AI in Settings.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Review local AI" }));
  expect(h.value.router.navigate).toHaveBeenCalledWith({ name: "settings", section: "local-model" });
  expect(h.value.updateExplainer).not.toHaveBeenCalled();
});

it.each(["provider", "model", "aiEnabled", "entitlement"] as const)("does not retry a failed request after the %s owner changes", async (field) => {
  const h = deferredRetry();
  fireEvent.click(screen.getByRole("button", { name: "Check connection" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Check connection" }) as HTMLButtonElement).disabled).toBe(true));
  if (field === "provider") h.update({ nextProvider: "claude_plan" });
  else if (field === "model") h.update({ model: "gpt-next" });
  else if (field === "aiEnabled") h.update({ enabled: false });
  else h.update({ licensed: false });
  await act(async () => { h.pending.resolve("available"); await h.pending.promise; });
  expect(h.retry).not.toHaveBeenCalled();
  expect(screen.queryByRole("alert")).toBeNull();
  expect((screen.getByRole("button", { name: field === "aiEnabled" ? "Turn on AI" : "Check connection" }) as HTMLButtonElement).disabled).toBe(false);
});

it("does not apply a late retry result after the status unmounts", async () => {
  const h = deferredRetry();
  fireEvent.click(screen.getByRole("button", { name: "Check connection" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Check connection" }) as HTMLButtonElement).disabled).toBe(true));
  h.unmount();
  await act(async () => { h.pending.resolve("available"); await h.pending.promise; });
  expect(h.retry).not.toHaveBeenCalled();
});

it("does not show a stale probe error for a newly selected model", async () => {
  const h = deferredRetry();
  fireEvent.click(screen.getByRole("button", { name: "Check connection" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Check connection" }) as HTMLButtonElement).disabled).toBe(true));
  h.update({ model: "gpt-next" });
  await act(async () => { h.pending.reject(new Error("probe failed")); await h.pending.promise.catch(() => undefined); });
  expect(screen.queryByRole("alert")).toBeNull();
  expect((screen.getByRole("button", { name: "Check connection" }) as HTMLButtonElement).disabled).toBe(false);
});

it("bounds a hung readiness check and offers route selection without auto-retrying late success", async () => {
  vi.useFakeTimers();
  const h = deferredRetry();
  fireEvent.click(screen.getByRole("button", { name: "Check connection" }));
  expect((screen.getByRole("button", { name: "Check connection" }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(screen.getByRole("alert").textContent).toContain("The AI connection check timed out.");
  expect(screen.getByRole("button", { name: "Check connection" }).hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Change AI" }));
  expect(h.context.router.navigate).toHaveBeenCalledWith({ name: "connect", returnTo: { name: "home" } });
  await act(async () => { h.pending.resolve("available"); await h.pending.promise; });
  expect(h.retry).not.toHaveBeenCalled();
  expect(screen.queryByRole("alert")).toBeNull();
  expect((screen.getByRole("button", { name: "Check connection" }) as HTMLButtonElement).disabled).toBe(false);
  expect(h.probe).toHaveBeenCalledTimes(2); // initial display probe and one explicit readiness check
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Check connection" })); await Promise.resolve(); });
  expect(h.retry).toHaveBeenCalledOnce();
  expect(h.probe).toHaveBeenCalledTimes(3); // late completion enables a manual retry, never starts one
});

it("clears timeout recovery when AI turns off or the selected route becomes ready", async () => {
  vi.useFakeTimers();
  const base = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: stubGate(true), scanState: { kind: "idle", last: null }, settings: { ...DEFAULT_SETTINGS, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" } } });
  const pending = deferred<AiAvailability>();
  const probe = vi.fn((fresh = false): Promise<AiAvailability> => fresh ? pending.promise : Promise.resolve("provider_unavailable"));
  const retry = vi.fn();
  let context = { ...base, ai: { ...base.ai, availability: "provider_unavailable" as AiAvailability, probe } };
  const view = render(<AppContext.Provider value={context}><AiConnectionStatus failure="network" onRetry={retry} /></AppContext.Provider>);
  fireEvent.click(screen.getByRole("button", { name: "Check connection" }));
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(screen.getByRole("alert").textContent).toContain("timed out");

  context = { ...context, settings: { ...context.settings, explainer: { ...context.settings.explainer, aiEnabled: false } } };
  view.rerender(<AppContext.Provider value={context}><AiConnectionStatus failure="network" onRetry={retry} /></AppContext.Provider>);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("button", { name: "Turn on AI" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Change AI" })).toBeNull();

  context = { ...context, settings: { ...context.settings, explainer: { ...context.settings.explainer, aiEnabled: true } }, ai: { ...context.ai, availability: "available" } };
  view.rerender(<AppContext.Provider value={context}><AiConnectionStatus failure={null} onRetry={retry} /></AppContext.Provider>);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText("Ready to help")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Change AI" })).toBeNull();
  await act(async () => { pending.resolve("available"); await pending.promise; });
  expect(retry).not.toHaveBeenCalled();
});

it("does not repeat the provider in the managed recovery row", () => {
  const base = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: stubGate(true), scanState: { kind: "idle", last: null }, settings: { ...DEFAULT_SETTINGS, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" } } });
  const probe = vi.fn(async (): Promise<AiAvailability> => "not_connected");
  const value = { ...base, ai: { ...base.ai, availability: "not_connected" as AiAvailability, probe } };
  render(<AppContext.Provider value={value}><><strong>ChatGPT</strong><AiConnectionStatus management failure={null} onRetry={vi.fn()} /></></AppContext.Provider>);

  expect(screen.getAllByText("ChatGPT")).toHaveLength(1);
  expect(screen.getByText("Your AI is not connected.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Connect AI" }));
  expect(value.router.navigate).toHaveBeenCalledWith({ name: "connect", returnTo: { name: "home", panel: "ai" } });
  expect(value.updateExplainer).not.toHaveBeenCalled();
});

it("keeps the provider label when the recovery row has no parent provider", () => {
  draw("not_connected", null, "chatgpt");
  expect(screen.getByText("ChatGPT")).toBeTruthy();
  expect(screen.getByText("Your AI is not connected.")).toBeTruthy();
});
