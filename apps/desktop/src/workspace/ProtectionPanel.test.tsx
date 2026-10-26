import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue, fakeWatchController, fakeWatchState } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { WatchControllerContext } from "../watch/watch-controller";
import { ProtectionPanel } from "./ProtectionPanel";

vi.mock("../chat/ChatLive", () => ({ useChatLive: () => ({ chat: { state: {}, controller: { chip: vi.fn() } } }) }));
afterEach(cleanup);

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
