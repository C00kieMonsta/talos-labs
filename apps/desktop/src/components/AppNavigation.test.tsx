// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { pendingSections } from "../scan/machine";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { AppContext } from "../app/context";
import { AppNavigation } from "./AppNavigation";

afterEach(cleanup);

it("keeps destinations and task navigation enabled while a check is collecting", () => {
  const context = fakeContextValue({
    adapters: fakeAdapters(),
    license: { status: "none" },
    gate: stubGate(true),
    scanState: { kind: "collecting", startedAt: new Date().toISOString(), sections: pendingSections(), previous: null },
  });
  render(<AppContext.Provider value={context}><AppNavigation /></AppContext.Provider>);

  for (const name of ["Guide", "Security", "Storage", "Passwords", "Settings", "Tasks"]) {
    expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(false);
  }
  expect(screen.getByRole("button", { name: "Stop check" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Stop check" }));
  expect(context.scan.cancel).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Guide" }));
  expect(context.router.root).toHaveBeenCalledWith({ name: "home" });
});

it("opens the storage workspace from main navigation", () => {
  const context = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: stubGate(true), scanState: { kind: "idle", last: null } });
  render(<AppContext.Provider value={context}><AppNavigation /></AppContext.Provider>);
  fireEvent.click(screen.getByRole("button", { name: "Storage" }));
  expect(context.router.navigate).toHaveBeenCalledWith({ name: "storage" });
});

it("opens password review without starting a scan", () => {
  const context = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: stubGate(true), scanState: { kind: "idle", last: null } });
  render(<AppContext.Provider value={context}><AppNavigation /></AppContext.Provider>);
  fireEvent.click(screen.getByRole("button", { name: "Passwords" }));
  expect(context.router.navigate).toHaveBeenCalledWith({ name: "passwords" });
  expect(context.scan.start).not.toHaveBeenCalled();
});

it("honors an explicit route-level disabled prop", () => {
  const context = fakeContextValue({
    adapters: fakeAdapters(),
    license: { status: "none" },
    gate: stubGate(true),
    scanState: { kind: "idle", last: null },
  });
  render(<AppContext.Provider value={context}><AppNavigation disabled /></AppContext.Provider>);
  expect((screen.getByRole("button", { name: "Guide" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Tasks" }) as HTMLButtonElement).disabled).toBe(true);
});
