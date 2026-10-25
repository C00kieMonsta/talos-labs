// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DemoAdvisories } from "./port";
import { AutomaticSoftwareUpdates, SoftwareUpdateReview } from "./SoftwareUpdates";
afterEach(cleanup);

it("copies one useful handoff note for many project versions while keeping their paths collapsed", async () => {
  const writeText = vi.fn(async (_text: string) => undefined);
  Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText}});
  const port=new DemoAdvisories();
  vi.spyOn(port,"previewUpdates").mockResolvedValue({id:"project-review",product:"node",items:["20.16.0","22.11.0"].map(version=>({version,path:`/Users/demo/.nvm/versions/node/v${version}/include/node/node_version.h`,manager:"nvm",target:null,reason:"update_not_supported"}))});
  draw(port);fireEvent.click(screen.getByRole("button",{name:"Review update"}));
  await screen.findByRole("dialog");fireEvent.click(screen.getByRole("button",{name:"Copy update instructions"}));
  await waitFor(()=>expect(writeText).toHaveBeenCalledTimes(1));
  const note=writeText.mock.calls[0]?.[0];
  expect(note).toContain("Please help me update Node.js on this Mac.");expect(note).toContain("test the projects");
  expect(note).toContain("20.16.0");expect(note).toContain("22.11.0");
  expect((screen.getByText("Technical details (2 copies)").closest("details") as HTMLDetailsElement).open).toBe(false);
});
function draw(port = new DemoAdvisories("node"), automatic = false) {
  const value = fakeContextValue({ adapters: fakeAdapters({ advisories: port }), license: { status: "none" }, gate: stubGate(false), scanState: { kind: "idle", last: null } });
  render(<AppContext.Provider value={value}>{automatic ? <AutomaticSoftwareUpdates /> : <SoftwareUpdateReview product="node" />}</AppContext.Provider>);
  return port;
}
it("prepares a review without updating and confirms only a native plan id", async () => {
  const port = new DemoAdvisories("node"); const preview = vi.spyOn(port, "previewUpdates"); const apply = vi.spyOn(port, "applyUpdates"); draw(port);
  expect(preview).not.toHaveBeenCalled(); expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Review update" }));
  await screen.findByRole("dialog", { name: "Update Node.js" });
  expect(preview).toHaveBeenCalledWith("node"); expect(apply).not.toHaveBeenCalled();
  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByRole("checkbox")); fireEvent.click(screen.getByRole("button", { name: "Update Node.js" }));
  await waitFor(() => expect(apply).toHaveBeenCalledWith("demo-update-plan", true));
  expect(await screen.findByRole("status")).toHaveProperty("textContent", expect.stringContaining("Update verified"));
});
it("keeps unsupported installations visible and offers no execution", async () => {
  const port = new DemoAdvisories(); const apply = vi.spyOn(port, "applyUpdates");
  vi.spyOn(port, "previewUpdates").mockResolvedValue({ id: "readonly", product: "node", items: [{ version: "20.1.0", path: "/project/node", manager: "nvm", target: null, reason: "update_not_supported" }] });
  draw(port); fireEvent.click(screen.getByRole("button", { name: "Review update" }));
  await screen.findByRole("dialog"); expect(screen.queryByRole("button", { name: "Update Node.js" })).toBeNull();
  expect(screen.getByRole("heading", {name:"Get help updating this software"})).toBeTruthy();
  expect(screen.getByText(/Installing the latest Node.js app will not update those copies/)).toBeTruthy();
  expect(screen.getByRole("button", {name:"Copy update instructions"})).toBeTruthy();
  expect((screen.getByText("Technical details (1 copy)").closest("details") as HTMLDetailsElement).open).toBe(false);
  expect(apply).not.toHaveBeenCalled();
});
it("leaves a failed update visible and requires a fresh review", async () => {
  const port = new DemoAdvisories("node"); vi.spyOn(port, "applyUpdates").mockRejectedValue("update_plan_changed"); draw(port);
  fireEvent.click(screen.getByRole("button", { name: "Review update" })); await screen.findByRole("dialog");
  fireEvent.click(screen.getByRole("button", { name: "Update Node.js" }));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("changed"));
  expect(screen.queryByRole("dialog")).toBeNull(); expect(screen.queryByText(/Update verified/)).toBeNull();
});
it("shows expiring approval and revokes future automatic updates", async () => {
  const port = new DemoAdvisories(); await port.applyUpdates("demo", true); const settings = vi.spyOn(port, "updateSettings"); draw(port, true);
  fireEvent.click(await screen.findByRole("button", { name: "Turn off automatic updates" }));
  await waitFor(() => expect(settings).toHaveBeenCalledWith(true));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Turn off automatic updates" })).toBeNull());
});

it("does not restore an old approval snapshot from a read started before revocation", async () => {
  const port = new DemoAdvisories(); await port.applyUpdates("demo", true);
  const approved = await port.updateSettings();
  let changed = () => {};
  vi.spyOn(port, "subscribe").mockImplementation(listener => { changed = listener; return () => {}; });
  let reads = 0;
  let release!: (value: typeof approved) => void;
  const stale = new Promise<typeof approved>(resolve => { release = resolve; });
  const updateSettings = vi.spyOn(port, "updateSettings").mockImplementation((disable = false) => {
    if (disable) return Promise.resolve({ ...approved, grants: [] });
    reads += 1;
    return reads === 1 ? Promise.resolve(approved) : stale;
  });
  draw(port, true);
  await screen.findByRole("button", { name: "Turn off automatic updates" });
  act(() => changed());
  await waitFor(() => expect(updateSettings).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByRole("button", { name: "Turn off automatic updates" }));
  await waitFor(() => expect(updateSettings).toHaveBeenCalledWith(true));
  await act(async () => { release(approved); await stale; });
  await waitFor(() => expect(screen.queryByRole("button", { name: "Turn off automatic updates" })).toBeNull());
  expect(screen.queryByText(/Automatic updates approved for/)).toBeNull();
});

it("shows pending revocation once and applies its confirmed response", async () => {
  const port = new DemoAdvisories(); await port.applyUpdates("demo", true);
  const approved = await port.updateSettings(); const revoked = { ...approved, grants: [] };
  let release!: (value: typeof revoked) => void;
  const pending = new Promise<typeof revoked>(resolve => { release = resolve; });
  const updateSettings = vi.spyOn(port, "updateSettings").mockImplementation((disable = false) => disable ? pending : Promise.resolve(approved));
  const apply = vi.spyOn(port, "applyUpdates"); const preview = vi.spyOn(port, "previewUpdates");
  draw(port, true);
  fireEvent.click(await screen.findByRole("button", { name: "Turn off automatic updates" }));
  expect(await screen.findByRole("status")).toHaveProperty("textContent", expect.stringContaining("Turning off automatic update approval"));
  const button = screen.getByRole("button", { name: "Turning off automatic updates…" }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  expect(updateSettings.mock.calls.filter(([disable]) => disable === true)).toHaveLength(1);
  await act(async () => { release(revoked); await pending; });
  await waitFor(() => expect(screen.queryByRole("button", { name: "Turn off automatic updates" })).toBeNull());
  expect(apply).not.toHaveBeenCalled(); expect(preview).not.toHaveBeenCalled();
});

it("keeps the last known approval and offers retry when revocation fails", async () => {
  const port = new DemoAdvisories(); await port.applyUpdates("demo", true);
  const approved = await port.updateSettings();
  const updateSettings = vi.spyOn(port, "updateSettings").mockImplementation((disable = false) => {
    if (disable) return updateSettings.mock.calls.filter(([value]) => value === true).length === 1 ? Promise.reject("storage_invalid") : Promise.resolve({ ...approved, grants: [] });
    return Promise.resolve(approved);
  });
  draw(port, true);
  fireEvent.click(await screen.findByRole("button", { name: "Turn off automatic updates" }));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("Check the approval status again"));
  expect(screen.getByText(/Automatic updates approved for 1 Homebrew package/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Turn off automatic updates" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Turn off automatic updates" })).toBeNull());
  expect(updateSettings.mock.calls.filter(([value]) => value === true)).toHaveLength(2);
});

it("clears a settings read error after a successful subscribed read", async () => {
  const port = new DemoAdvisories();
  const saved = await port.updateSettings(); let changed = () => {};
  vi.spyOn(port, "subscribe").mockImplementation(listener => { changed = listener; return () => {}; });
  let reads = 0;
  vi.spyOn(port, "updateSettings").mockImplementation(async () => { reads += 1; if (reads === 1) throw new Error("read failed"); return saved; });
  const apply = vi.spyOn(port, "applyUpdates"); const preview = vi.spyOn(port, "previewUpdates");
  draw(port, true);
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("could not be read"));
  act(() => changed());
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(apply).not.toHaveBeenCalled(); expect(preview).not.toHaveBeenCalled();
});
