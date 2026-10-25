import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DemoProtection } from "./port";
import { FileCoverageStatus } from "./FileCoverageStatus";

afterEach(cleanup);

function mount(port = new DemoProtection(), licensed = true) {
  const adapters = fakeAdapters({ protection: port });
  const context = fakeContextValue({ adapters, license: { status: "none" }, gate: stubGate(licensed), scanState: { kind: "idle", last: null } });
  render(<AppContext.Provider value={context}><FileCoverageStatus /></AppContext.Provider>);
  return { adapters, context };
}

describe("Home file coverage status", () => {
  it.each([
    [null, "Off."],
    ["running", "On."],
    ["paused", "Paused."],
    ["gap", "Missed some files."],
  ] as const)("distinguishes monitor state %s", async (fixture, copy) => {
    mount(new DemoProtection(null, fixture));
    expect((await screen.findByText(copy, { exact: true })).tagName).toBe("SMALL");
  });

  it("keeps a failed status read visible as unavailable and links to file settings", async () => {
    const port = new DemoProtection();
    vi.spyOn(port, "status").mockRejectedValue("storage_invalid");
    const { context } = mount(port);
    await screen.findByText("Status unavailable.", { exact: true });
    fireEvent.click(screen.getByRole("button", { name: "Review settings" }));
    expect(context.router.navigate).toHaveBeenCalledWith({ name: "settings", section: "file-protection" });
  });

  it("does not show a paid monitoring feature while it is locked", () => {
    mount(new DemoProtection(), false);
    expect(screen.queryByRole("region", { name: "Downloads monitoring" })).toBeNull();
  });
});
