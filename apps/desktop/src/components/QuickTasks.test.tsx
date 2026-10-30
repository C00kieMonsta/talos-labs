import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { QuickTasks } from "./QuickTasks";

const dialogMethods = new Map(["showModal", "close"].map(name => [name, Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name)]));
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function (this: HTMLDialogElement) { this.open = false; } });
});
afterEach(() => {
  cleanup(); vi.restoreAllMocks();
  for (const [name, descriptor] of dialogMethods) {
    if (descriptor === undefined) Reflect.deleteProperty(HTMLDialogElement.prototype, name);
    else Object.defineProperty(HTMLDialogElement.prototype, name, descriptor);
  }
});

function draw(disabled = false, route: { name: "home"; panel: "history" } | { name: "settings" } = { name: "home", panel: "history" }) {
  const base = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: stubGate(true), scanState: { kind: "idle", last: null } });
  const value = { ...base, router: { ...base.router, route } };
  const view = render(<AppContext.Provider value={value}><main className="screen-host"><h1>Settings</h1><input aria-label="Screen control" /></main><QuickTasks disabled={disabled} /></AppContext.Provider>);
  return { value, view };
}

it("opens by shortcut, filters fixed tasks and navigates without starting work", () => {
  const { value } = draw();
  const scan = vi.spyOn(value.scan, "start");
  const research = vi.spyOn(value.adapters.advisories, "research");
  fireEvent.keyDown(window, { key: "k", metaKey: true });
  const dialog = screen.getByRole("dialog", { name: "What would you like to do?" });
  const input = within(dialog).getByRole("searchbox", { name: "Search tasks" });
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: "phishing" } });
  expect(within(dialog).getAllByRole("listitem")).toHaveLength(1);
  fireEvent.keyDown(input, { key: "ArrowDown" });
  const task = within(dialog).getByRole("button", { name: /Check an email/ });
  expect(document.activeElement).toBe(task);
  fireEvent.click(task);
  expect(value.router.replace).toHaveBeenCalledWith({ name: "home", panel: "email" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(scan).not.toHaveBeenCalled();
  expect(research).not.toHaveBeenCalled();
  expect(value.adapters.createExplainer).not.toHaveBeenCalled();
});

it("opens local password review without starting scans or AI", () => {
  const { value } = draw();
  fireEvent.click(screen.getByRole("button", { name: "Tasks" }));
  fireEvent.change(screen.getByRole("searchbox", { name: "Search tasks" }), { target: { value: "reconcile passwords" } });
  fireEvent.click(screen.getByRole("button", { name: /Review passwords/ }));
  expect(value.router.navigate).toHaveBeenCalledWith({ name: "passwords" });
  expect(value.scan.start).not.toHaveBeenCalled();
  expect(value.adapters.createExplainer).not.toHaveBeenCalled();
});

it("focuses the destination heading after an explicit task selects the already-open non-home screen", () => {
  let frame: FrameRequestCallback = () => {};
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => { frame = callback; return 1; });
  const { value } = draw(false, { name: "settings" });
  fireEvent.click(screen.getByRole("button", { name: "Tasks" }));
  fireEvent.change(screen.getByRole("searchbox", { name: "Search tasks" }), { target: { value: "open settings" } });
  fireEvent.click(screen.getByRole("button", { name: /Open settings/ }));
  expect(value.router.navigate).toHaveBeenCalledWith({ name: "settings" });
  act(() => frame(0));
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Settings" }));
});

it("preserves a focused control inside the already-open destination screen", () => {
  let frame: FrameRequestCallback = () => {};
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => { frame = callback; return 1; });
  draw(false, { name: "settings" });
  const control = screen.getByRole("textbox", { name: "Screen control" });
  control.focus();
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  fireEvent.change(screen.getByRole("searchbox", { name: "Search tasks" }), { target: { value: "open settings" } });
  fireEvent.click(screen.getByRole("button", { name: /Open settings/ }));
  // Simulate the browser restoring the dialog opener before the deferred focus runs.
  control.focus();
  act(() => frame(0));
  expect(document.activeElement).toBe(control);
});

it("keeps no-match input inert, clears it on reopening and restores trigger focus on cancel", async () => {
  const { value } = draw();
  const trigger = screen.getByRole("button", { name: "Tasks" });
  fireEvent.click(trigger);
  fireEvent.change(screen.getByRole("searchbox", { name: "Search tasks" }), { target: { value: "Run arbitrary commands" } });
  expect(screen.getByText(/No matching task/)).toBeTruthy();
  expect(screen.queryByRole("list", { name: "Available tasks" })).toBeNull();
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(value.router.replace).not.toHaveBeenCalled();
  fireEvent.click(trigger);
  expect((screen.getByRole("searchbox", { name: "Search tasks" }) as HTMLInputElement).value).toBe("");
  expect(screen.getAllByRole("listitem")).toHaveLength(11);
});

it("returns a cancelled keyboard invocation to the previous input", async () => {
  draw();
  const previous = screen.getByRole("textbox", { name: "Screen control" });
  previous.focus();
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: "Search tasks" }));
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  await waitFor(() => expect(document.activeElement).toBe(previous));
});

it("does not intercept the shortcut during another modal or when disabled", () => {
  const { view, value } = draw(true);
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  expect(screen.queryByRole("dialog")).toBeNull();
  view.rerender(<AppContext.Provider value={value}><div role="dialog" aria-modal="true">An existing confirmation</div><QuickTasks /></AppContext.Provider>);
  fireEvent.keyDown(window, { key: "k", metaKey: true });
  expect(screen.queryByRole("searchbox", { name: "Search tasks" })).toBeNull();
});

it("closes an open menu when navigation is disabled or the route changes", () => {
  const { value, view } = draw();
  fireEvent.click(screen.getByRole("button", { name: "Tasks" }));
  view.rerender(<AppContext.Provider value={value}><QuickTasks disabled /></AppContext.Provider>);
  expect(screen.queryByRole("dialog")).toBeNull();
  view.rerender(<AppContext.Provider value={value}><QuickTasks /></AppContext.Provider>);
  fireEvent.click(screen.getByRole("button", { name: "Tasks" }));
  act(() => view.rerender(<AppContext.Provider value={{ ...value, router: { ...value.router, route: { name: "settings" } } }}><QuickTasks /></AppContext.Provider>));
  expect(screen.queryByRole("dialog")).toBeNull();
});
