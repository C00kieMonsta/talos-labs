import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DemoProtection, type ProtectionPort } from "./port";
import { FileProtectionSection } from "./FileProtectionSection";
afterEach(cleanup);
function mount(port: ProtectionPort, licensed = true) {
  const adapters = fakeAdapters({ protection: port });
  render(<AppContext.Provider value={fakeContextValue({ adapters, license: { status: "none" }, scanState: { kind: "idle", last: null }, gate: stubGate(licensed) })}><FileProtectionSection /></AppContext.Provider>);
  return adapters;
}
describe("file protection", () => {
  it("reads status without scanning or calling a model", async () => {
    const port = new DemoProtection(); const scan = vi.spyOn(port, "scan");
    const adapters = mount(port);
    await screen.findByRole("button", { name: "Update detection rules" });
    expect(scan).not.toHaveBeenCalled(); expect(adapters.createExplainer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Check files" }));
    await screen.findByText(/File check finished/);
    expect(scan).toHaveBeenCalledTimes(1); expect(scan).toHaveBeenCalledWith("downloads");
    expect(adapters.createExplainer).not.toHaveBeenCalled();
  });
  it("never offers a scan with missing or stale rules", async () => {
    mount(new DemoProtection("stale"));
    await screen.findByText(/Rules need an update/);
    expect((screen.getByRole("button", { name: "Check files" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("requires confirmation for move and restore, with undo available without a licence", async () => {
    const port = new DemoProtection("detected");const action = vi.spyOn(port, "act");
    mount(port);
    await screen.findByRole("heading", { name: "Scanner test file detected" });
    fireEvent.click(screen.getByRole("button", { name: "Move file aside" }));
    expect(action).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm move" }));
    await screen.findByText("Moved aside. The file is no longer at its original location.");
    expect(action).toHaveBeenCalledWith("a".repeat(32), false);
    cleanup();mount(port, false);
    fireEvent.click(await screen.findByRole("button", { name: "Put it back" }));
    const confirmation = screen.getByRole("group", { name: "Confirm restore" });
    expect(action).toHaveBeenCalledTimes(1);
    fireEvent.click(within(confirmation).getByRole("button", { name: "Confirm put back" }));
    await screen.findByText("The file was put back. Its detection record is kept.");
    expect(action).toHaveBeenCalledWith("a".repeat(32), true);
  });
  it("keeps storage failures visible instead of drawing an empty detection list", async () => {
    const port = new DemoProtection();vi.spyOn(port, "status").mockRejectedValue("storage_invalid");mount(port);
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("saved detection records"));
  });
  it("keeps monitoring opt-out available while a file check runs", async () => {
    const port=new DemoProtection();const value=await port.status();
    vi.spyOn(port,"status").mockResolvedValue({...value,busy:true,monitor:{enabled:true,running:true,coverageGap:false,lastError:null}});
    const watch=vi.spyOn(port,"watch");mount(port);
    const toggle=screen.getByRole("switch",{name:"Watch Downloads for file changes"});
    await waitFor(()=>expect((toggle as HTMLInputElement).disabled).toBe(false));fireEvent.click(toggle);
    await waitFor(()=>expect(watch).toHaveBeenCalledWith(false));
  });
  it("refuses a second scan while the native worker is busy", async () => {
    const port = new DemoProtection();const initial = await port.status();vi.spyOn(port, "status").mockResolvedValue({ ...initial, busy: true });
    const scan = vi.spyOn(port, "scan");mount(port);
    await screen.findByRole("button", { name: "Stop" });
    fireEvent.click(screen.getByRole("button", { name: "Check files" }));
    expect(scan).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Check files" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
