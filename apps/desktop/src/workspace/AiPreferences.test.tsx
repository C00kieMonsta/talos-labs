// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { ExplainerPort } from "@talos/core";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue, fakeConnectController, noExplainer } from "../app/testing";
import { AiConnectContext } from "../scan/ai-connect";
import { stubGate, VALID_TEST_LICENSE } from "../app/gate.testing";
import { DEFAULT_SETTINGS } from "../settings";
import { AiPreferences } from "./AiPreferences";

afterEach(cleanup);

function contextFor(input: { provider: "apple" | "chatgpt" | "claude_plan"; storedProvider: "apple" | "chatgpt" | "claude_plan"; licensed: boolean; adapters: ReturnType<typeof fakeAdapters> }) {
  const settings = { ...DEFAULT_SETTINGS, explainer: { ...DEFAULT_SETTINGS.explainer, provider: input.provider, aiEnabled: true } };
  const base = fakeContextValue({ adapters: input.adapters, license: input.licensed ? VALID_TEST_LICENSE : { status: "none" }, gate: stubGate(input.licensed), scanState: { kind: "idle", last: null }, settings });
  return {
    ...base,
    storedExplainer: { ...settings.explainer, provider: input.storedProvider },
    ai: { ...base.ai, availability: "available" as const },
  };
}

function draw(context: ReturnType<typeof contextFor>, disconnect: () => Promise<boolean>) {
  const controller = fakeConnectController({ disconnect: vi.fn(disconnect) });
  const tree = (value: ReturnType<typeof contextFor>) => <AiConnectContext.Provider value={controller}><AppContext.Provider value={value}><AiPreferences failure={null} onRetry={() => undefined} /></AppContext.Provider></AiConnectContext.Provider>;
  return { ...render(tree(context)), controller, tree };
}

function localExplainer(off: NonNullable<ExplainerPort["off"]>): ExplainerPort {
  return { ...noExplainer, off };
}

it("clears the old effective Apple call owner after free stored-remote normalization", async () => {
  const off = vi.fn();
  const createExplainer = vi.fn(async () => localExplainer(off));
  const adapters = fakeAdapters({ createExplainer });
  const initial = contextFor({ provider: "apple", storedProvider: "chatgpt", licensed: false, adapters });
  let resolveDisconnect!: (cleared: boolean) => void;
  const h = draw(initial, () => new Promise((resolve) => { resolveDisconnect = resolve; }));
  fireEvent.click(await waitFor(() => h.getByRole("button", { name: "Disconnect" })));
  await waitFor(() => expect(h.controller.disconnect).toHaveBeenCalledOnce());

  const normalized = contextFor({ provider: "apple", storedProvider: "apple", licensed: false, adapters });
  h.rerender(h.tree(normalized));
  await act(async () => { resolveDisconnect(true); });

  expect(initial.scan.clearBriefs).toHaveBeenCalledOnce();
  expect(adapters.briefs.clear).toHaveBeenCalledOnce();
  expect(createExplainer).toHaveBeenCalledWith({ ...initial.settings.explainer, aiEnabled: true });
  await waitFor(() => expect(off).toHaveBeenCalledOnce());
});

it("does not clear a newly selected provider after an older disconnect resolves", async () => {
  const createExplainer = vi.fn(async () => noExplainer);
  const adapters = fakeAdapters({ createExplainer });
  const initial = contextFor({ provider: "chatgpt", storedProvider: "chatgpt", licensed: true, adapters });
  let resolveDisconnect!: (cleared: boolean) => void;
  const h = draw(initial, () => new Promise((resolve) => { resolveDisconnect = resolve; }));
  fireEvent.click(await waitFor(() => h.getByRole("button", { name: "Disconnect" })));
  await waitFor(() => expect(h.controller.disconnect).toHaveBeenCalledOnce());

  const changed = contextFor({ provider: "claude_plan", storedProvider: "claude_plan", licensed: true, adapters });
  h.rerender(h.tree(changed));
  await act(async () => { resolveDisconnect(true); });

  expect(initial.scan.clearBriefs).not.toHaveBeenCalled();
  expect(adapters.briefs.clear).not.toHaveBeenCalled();
  expect(createExplainer).not.toHaveBeenCalled();
});

it("keeps cleanup closed when disconnect rejects", async () => {
  const adapters = fakeAdapters();
  const context = contextFor({ provider: "chatgpt", storedProvider: "chatgpt", licensed: true, adapters });
  const h = draw(context, async () => { throw new Error("disconnect failed"); });
  fireEvent.click(await waitFor(() => h.getByRole("button", { name: "Disconnect" })));
  await waitFor(() => expect(h.controller.disconnect).toHaveBeenCalledOnce());
  expect(context.scan.clearBriefs).not.toHaveBeenCalled();
  expect(adapters.briefs.clear).not.toHaveBeenCalled();
});

it("keeps a new provider's saved briefing when the previous background call takes time to stop", async () => {
  const adapters = fakeAdapters();
  const initial = contextFor({ provider: "chatgpt", storedProvider: "chatgpt", licensed: true, adapters });
  let finishStopping!: () => void;
  initial.scan.clearBriefs = vi.fn(() => new Promise<void>(resolve => { finishStopping = resolve; }));
  const h = draw(initial, async () => true);
  fireEvent.click(await waitFor(() => h.getByRole("button", { name: "Disconnect" })));
  await waitFor(() => expect(initial.scan.clearBriefs).toHaveBeenCalledOnce());

  const changed = contextFor({ provider: "claude_plan", storedProvider: "claude_plan", licensed: true, adapters });
  h.rerender(h.tree(changed));
  await act(async () => { finishStopping(); });
  expect(adapters.briefs.clear).not.toHaveBeenCalled();
});
