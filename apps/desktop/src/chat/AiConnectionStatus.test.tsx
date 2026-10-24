// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AiAvailability, ExplainerFailure } from "@talos/core";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DEFAULT_SETTINGS } from "../settings";
import { AiConnectionStatus } from "./AiConnectionStatus";

afterEach(() => { cleanup(); vi.useRealTimers(); });

function draw(availability: AiAvailability, failure: ExplainerFailure | null = null) {
  const base = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: stubGate(true), scanState: { kind: "idle", last: null }, settings: { ...DEFAULT_SETTINGS, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "apple" } } });
  const probe = vi.fn(async (): Promise<AiAvailability> => availability);
  const value = { ...base, ai: { ...base.ai, availability, probe } };
  const retry = vi.fn();
  render(<AppContext.Provider value={value}><AiConnectionStatus failure={failure} onRetry={retry} /></AppContext.Provider>);
  return { value, probe, retry };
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
