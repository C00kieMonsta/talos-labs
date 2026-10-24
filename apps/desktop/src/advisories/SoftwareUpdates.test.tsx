// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DemoAdvisories } from "./port";
import { AutomaticSoftwareUpdates, SoftwareUpdateReview } from "./SoftwareUpdates";
afterEach(cleanup);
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
  fireEvent.click(screen.getByRole("checkbox")); fireEvent.click(screen.getByRole("button", { name: "Update with Homebrew" }));
  await waitFor(() => expect(apply).toHaveBeenCalledWith("demo-update-plan", true));
  expect(await screen.findByRole("status")).toHaveProperty("textContent", expect.stringContaining("Update verified"));
});
it("keeps unsupported installations visible and offers no execution", async () => {
  const port = new DemoAdvisories(); const apply = vi.spyOn(port, "applyUpdates");
  vi.spyOn(port, "previewUpdates").mockResolvedValue({ id: "readonly", product: "node", items: [{ version: "20.1.0", path: "/project/node", manager: "nvm", target: null, reason: "update_not_supported" }] });
  draw(port); fireEvent.click(screen.getByRole("button", { name: "Review update" }));
  await screen.findByRole("dialog"); expect(screen.queryByRole("button", { name: "Update with Homebrew" })).toBeNull();
  expect(screen.getByText(/nvm keeps each version separately/)).toBeTruthy(); expect(apply).not.toHaveBeenCalled();
});
it("leaves a failed update visible and requires a fresh review", async () => {
  const port = new DemoAdvisories("node"); vi.spyOn(port, "applyUpdates").mockRejectedValue("update_plan_changed"); draw(port);
  fireEvent.click(screen.getByRole("button", { name: "Review update" })); await screen.findByRole("dialog");
  fireEvent.click(screen.getByRole("button", { name: "Update with Homebrew" }));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("changed"));
  expect(screen.queryByRole("dialog")).toBeNull(); expect(screen.queryByText(/Update verified/)).toBeNull();
});
it("shows expiring approval and revokes future automatic updates", async () => {
  const port = new DemoAdvisories(); await port.applyUpdates("demo", true); const settings = vi.spyOn(port, "updateSettings"); draw(port, true);
  fireEvent.click(await screen.findByRole("button", { name: "Turn off automatic updates" }));
  await waitFor(() => expect(settings).toHaveBeenCalledWith(true));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Turn off automatic updates" })).toBeNull());
});
