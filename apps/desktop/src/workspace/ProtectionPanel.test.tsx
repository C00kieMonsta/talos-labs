import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue, fakeWatchController, fakeWatchState } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { WatchControllerContext } from "../watch/watch-controller";
import { ProtectionPanel } from "./ProtectionPanel";

vi.mock("../chat/ChatLive", () => ({ useChatLive: () => ({ chat: { state: {}, controller: { chip: vi.fn() } } }) }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("keeps focus on guidance placed inside the new panel before its deferred focus runs", () => {
  let frame: FrameRequestCallback = () => {};
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => { frame = callback; return 1; });
  const base = fakeContextValue({ adapters: fakeAdapters(), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  const value = { ...base, router: { ...base.router, route: { name: "home" as const, panel: "review" as const } } };
  render(<AppContext.Provider value={value}><ProtectionPanel overview={<h2 tabIndex={-1}>FileVault setup</h2>} checklist={null} /></AppContext.Provider>);
  const guidance = screen.getByRole("heading", { name: "FileVault setup" });
  guidance.focus();
  act(() => frame(0));
  expect(document.activeElement).toBe(guidance);
});

it("moves navigation focus to the destination heading when a workspace route changes", () => {
  let frame: FrameRequestCallback = () => {};
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => { frame = callback; return 1; });
  const base = fakeContextValue({ adapters: fakeAdapters(), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  const value = { ...base, router: { ...base.router, route: { name: "home" as const, panel: "review" as const } } };
  const view = render(<AppContext.Provider value={value}><ProtectionPanel overview={null} checklist={null} /></AppContext.Provider>);

  const next = { ...value, router: { ...value.router, route: { name: "home" as const, panel: "email" as const } } };
  view.rerender(<AppContext.Provider value={next}><ProtectionPanel overview={null} checklist={null} /></AppContext.Provider>);
  const heading = screen.getByRole("heading", { name: "Check a message for phishing clues" });
  act(() => frame(0));
  expect(document.activeElement).toBe(heading);
  expect(heading.getAttribute("tabindex")).toBe("-1");
});

it("handles a repeated same-panel task route without stealing a focused citation target", () => {
  let frame: FrameRequestCallback = () => {};
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => { frame = callback; return 1; });
  const base = fakeContextValue({ adapters: fakeAdapters(), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  const value = { ...base, router: { ...base.router, route: { name: "home" as const, panel: "history" as const } } };
  const view = render(<AppContext.Provider value={value}><ProtectionPanel overview={null} checklist={null} /></AppContext.Provider>);
  const heading = screen.getByRole("heading", { name: "Security history" });

  const repeated = { ...value, router: { ...value.router, route: { name: "home" as const, panel: "history" as const } } };
  view.rerender(<AppContext.Provider value={repeated}><ProtectionPanel overview={null} checklist={null} /></AppContext.Provider>);
  const citationTarget = document.createElement("button");
  citationTarget.textContent = "Cited event";
  heading.after(citationTarget);
  citationTarget.focus();
  act(() => frame(0));
  expect(document.activeElement).toBe(citationTarget);

  citationTarget.remove();
  const anotherTask = { ...repeated, router: { ...repeated.router, route: { name: "home" as const, panel: "history" as const, history: { query: { text: "FileVault" } } } } };
  view.rerender(<AppContext.Provider value={anotherTask}><ProtectionPanel overview={null} checklist={null} /></AppContext.Provider>);
  act(() => frame(0));
  expect(document.activeElement).toBe(heading);
});

it("offers a direct resume action for a paused watch and starts it only on request", () => {
  const base = fakeContextValue({ adapters: fakeAdapters(), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  const value = { ...base, router: { ...base.router, route: { name: "home" as const, panel: "watch" as const } } };
  const watch = fakeWatchController({ state: fakeWatchState({ pausedUntil: new Date(Date.now() + 60_000).toISOString() }) });
  render(<AppContext.Provider value={value}><WatchControllerContext.Provider value={watch}><ProtectionPanel overview={null} checklist={null} /></WatchControllerContext.Provider></AppContext.Provider>);
  expect(screen.getByText("Mac watch paused")).toBeTruthy();
  expect(watch.checkNow).not.toHaveBeenCalled();
  const downloads = screen.getByRole("switch", { name: "Watch Downloads for file changes" });
  expect(document.getElementById(downloads.getAttribute("aria-describedby") ?? "")?.textContent).toBe("All of Downloads");
  fireEvent.click(screen.getByRole("button", { name: "Resume Mac watch" }));
  expect(watch.checkNow).toHaveBeenCalledTimes(1);
  expect(value.router.navigate).not.toHaveBeenCalled();
});

it("returns to the queue when the selected Review tab is clicked from a detail view", () => {
  const base = fakeContextValue({ adapters: fakeAdapters(), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  const value = { ...base, router: { ...base.router, route: { name: "home" as const, panel: "files" as const } } };
  render(<AppContext.Provider value={value}><ProtectionPanel overview={null} checklist={null} /></AppContext.Provider>);
  const review = screen.getByRole("tab", { name: "Review", selected: true });
  fireEvent.click(review);
  expect(value.router.replace).toHaveBeenCalledWith({ name: "home", panel: "review" });
});
