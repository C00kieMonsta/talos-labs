import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createRequire } from "node:module";
import type { FixOutcome, MovedAsideItem, WatchPlan, WatchPort } from "@talos/core";
import { AppContext } from "../app/context";
import { formatDate } from "../app/labels";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DEFAULT_SETTINGS } from "../settings";
import { Settings } from "./Settings";
import { MOVED_ASIDE } from "./MovedAsideSection";

const require = createRequire(import.meta.url);
const axe = require("axe-core") as { run(ctx: Element, opts: object): Promise<{ violations: { id: string }[] }> };

afterEach(cleanup);

const ITEM: MovedAsideItem = { original: "/Users/me/Library/LaunchAgents/com.example.helper.plist", name: "com.example.helper.plist", movedAt: "2026-10-22T09:30:00.000Z" };
const PLAN: WatchPlan = { planId: "restore-plan", actionId: "watch.put_back_user_agent", lines: [], reversible: null, expiresAt: "2026-10-22T09:35:00.000Z" };

function mount(overrides: Partial<WatchPort> = {}) {
  const adapters = fakeAdapters();
  const watch: WatchPort = {
    ...adapters.watch,
    movedAside: vi.fn<WatchPort["movedAside"]>().mockResolvedValueOnce([ITEM]).mockResolvedValue([]),
    actionPreview: vi.fn(async () => PLAN),
    actionApply: vi.fn(async (): Promise<FixOutcome> => ({ ok: true })),
    ...overrides,
  };
  const value = fakeContextValue({ adapters: { ...adapters, watch }, gate: stubGate(false), license: { status: "none" }, scanState: { kind: "idle", last: null }, settings: { ...DEFAULT_SETTINGS, watch: { ...DEFAULT_SETTINGS.watch, enabled: false } } });
  const view = render(createElement(AppContext.Provider, { value }, createElement(Settings, { aiAvailability: null, onAiAction: vi.fn(), capabilities: null, onPermission: vi.fn(), onBuy: vi.fn() })));
  return { watch, ...view };
}

async function confirm() {
  fireEvent.click(await screen.findByRole("button", { name: MOVED_ASIDE.restore }));
  return screen.findByRole("dialog", { name: MOVED_ASIDE.confirm });
}

describe("Moved aside in Settings", () => {
  it("hides the section for an empty list or a failed read", async () => {
    const empty = mount({ movedAside: vi.fn(async () => []) });
    await waitFor(() => expect(empty.watch.movedAside).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("heading", { name: MOVED_ASIDE.title })).toBeNull();
    empty.unmount();
    const failed = mount({ movedAside: vi.fn(async () => { throw "command_failed"; }) });
    await waitFor(() => expect(failed.watch.movedAside).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("heading", { name: MOVED_ASIDE.title })).toBeNull();
  });

  it("offers undo with no licence and the watch off, with the file name only in Details", async () => {
    const { watch } = mount();
    const heading = await screen.findByRole("heading", { name: MOVED_ASIDE.title });
    const section = heading.closest("section") as HTMLElement;
    expect(screen.queryByRole("heading", { name: "Watch" })).toBeNull();
    expect(within(section).getByRole("button", { name: MOVED_ASIDE.restore })).toBeTruthy();
    expect(within(section).getByText(ITEM.name).closest("details")?.open).toBe(false);
    expect(watch.actionPreview).not.toHaveBeenCalled();
    const result = await axe.run(section, { runOnly: ["button-name", "heading-order", "nested-interactive"] });
    expect(result.violations).toEqual([]);
  });

  it("requires the confirmation, focuses Cancel, and leaves the item alone on Cancel or Escape", async () => {
    const { watch } = mount();
    const dialog = await confirm();
    expect(within(dialog).getByText(MOVED_ASIDE.body)).toBeTruthy();
    const cancel = within(dialog).getByRole("button", { name: MOVED_ASIDE.cancel });
    expect(document.activeElement).toBe(cancel);
    expect(watch.actionPreview).not.toHaveBeenCalled();
    fireEvent.click(cancel);
    expect(screen.queryByRole("dialog")).toBeNull();
    await confirm();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(watch.actionPreview).not.toHaveBeenCalled();
    expect(watch.actionApply).not.toHaveBeenCalled();
  });

  it("previews and applies the listed original once, locks the dialog, then removes the restored row", async () => {
    let finish: (outcome: FixOutcome) => void = () => undefined;
    const { watch } = mount({ actionApply: vi.fn(() => new Promise<FixOutcome>((resolve) => { finish = resolve; })) });
    const dialog = await confirm();
    const putBack = within(dialog).getByRole("button", { name: MOVED_ASIDE.restore });
    fireEvent.click(putBack);
    fireEvent.click(putBack);
    await waitFor(() => expect(watch.actionApply).toHaveBeenCalledTimes(1));
    expect(watch.actionPreview).toHaveBeenCalledExactlyOnceWith("watch.put_back_user_agent", { kind: "plist", path: ITEM.original });
    expect(watch.actionApply).toHaveBeenCalledWith(PLAN.planId);
    expect((within(dialog).getByRole("button", { name: MOVED_ASIDE.working }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeTruthy();
    finish({ ok: true });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("heading", { name: MOVED_ASIDE.title })).toBeNull();
    expect(screen.getByText(MOVED_ASIDE.done)).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByText(MOVED_ASIDE.done));
  });

  it("re-reads the remaining copies after restoring a file", async () => {
    const older = { ...ITEM, movedAt: "2026-10-21T09:30:00.000Z" };
    const list = vi.fn<WatchPort["movedAside"]>().mockResolvedValueOnce([ITEM, older]).mockResolvedValue([older]);
    mount({ movedAside: list });
    const buttons = await screen.findAllByRole("button", { name: MOVED_ASIDE.restore });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]!);
    const dialog = await screen.findByRole("dialog", { name: MOVED_ASIDE.confirm });
    expect(within(dialog).getByText(MOVED_ASIDE.newest.replace("{date}", formatDate(ITEM.movedAt)))).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: MOVED_ASIDE.restore }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(list).toHaveBeenCalledTimes(2);
    expect(screen.getAllByRole("button", { name: MOVED_ASIDE.restore })).toHaveLength(1);
  });

  it.each(["preview", "apply"])("keeps undo available when %s fails, then lets the person retry", async (stage) => {
    const preview = vi.fn(async () => PLAN);
    const apply = vi.fn(async (): Promise<FixOutcome> => ({ ok: true }));
    if (stage === "preview") preview.mockRejectedValueOnce("busy");
    else apply.mockResolvedValueOnce({ ok: false, error: "invalid_choice", step: null });
    mount({ actionPreview: preview, actionApply: apply });
    const dialog = await confirm();
    fireEvent.click(within(dialog).getByRole("button", { name: MOVED_ASIDE.restore }));
    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toBe(stage === "preview" ? MOVED_ASIDE.busy : MOVED_ASIDE.failed));
    expect(screen.getByRole("heading", { name: MOVED_ASIDE.title })).toBeTruthy();
    if (stage === "preview") expect(apply).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: MOVED_ASIDE.restore }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("heading", { name: MOVED_ASIDE.title })).toBeNull();
  });
});
