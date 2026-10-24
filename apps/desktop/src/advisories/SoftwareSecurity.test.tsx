import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DemoAdvisories } from "./port";
import { SoftwareNotice, SoftwareSecurity } from "./SoftwareSecurity";
afterEach(cleanup);
function mount(port: DemoAdvisories, notice = false) {
  const adapters = fakeAdapters({ advisories: port });
  const context = fakeContextValue({ adapters, license: { status: "none" }, scanState: { kind: "idle", last: null }, gate: stubGate(false) });
  render(<AppContext.Provider value={context}>{notice ? <SoftwareNotice /> : <SoftwareSecurity />}</AppContext.Provider>);
  return context;
}
it("shows one recovery action without scanning, downloading or calling AI", async () => {
  const port = new DemoAdvisories("affected"); const scan = vi.spyOn(port, "scan"); const update = vi.spyOn(port, "update"); const context = mount(port);
  await screen.findByRole("heading", { name: "Review LiteLLM before using it" });
  expect(scan).not.toHaveBeenCalled(); expect(update).not.toHaveBeenCalled(); expect(context.adapters.createExplainer).not.toHaveBeenCalled();
  expect(screen.getByText(/Installed files have not been verified as malicious/)).toBeTruthy();
});
it("keeps the old report after a failed refresh", async () => {
  const port = new DemoAdvisories("affected"); vi.spyOn(port, "update").mockRejectedValue("update_failed"); mount(port);
  await screen.findByRole("heading", { name: "Review LiteLLM before using it" });
  fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("previous data and findings are kept"));
  expect(screen.getByRole("heading", { name: "Review LiteLLM before using it" })).toBeTruthy();
});
it("keeps retained matches and incomplete coverage visible", async () => {
  mount(new DemoAdvisories("partial"));
  expect(await screen.findByText("Some matches are from an earlier check. Recheck to confirm them.")).toBeTruthy();
  expect(screen.getByText(/Some software could not be checked/)).toBeTruthy();
});
it("opens Software directly from a Home notice without a licence", async () => {
  const context = mount(new DemoAdvisories("affected"), true);
  fireEvent.click(await screen.findByRole("button", { name: "Review software" }));
  expect(context.router.navigate).toHaveBeenCalledWith({ name: "software" });
});
it("disables writes when stored records cannot be read", async () => {
  const port = new DemoAdvisories(); vi.spyOn(port, "status").mockRejectedValue("storage_invalid"); mount(port);
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("could not be read"));
  expect((screen.getByRole("button", { name: "Check for updates" }) as HTMLButtonElement).disabled).toBe(true);
});
it("keeps project scope controls under coverage and passes only the native picker choice", async () => {
  const port = new DemoAdvisories(); const scan = vi.spyOn(port, "scan"); mount(port);
  await waitFor(() => expect((screen.getByRole("button", { name: "Check for updates" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByText("Coverage and checked software"));
  fireEvent.click(screen.getByRole("button", { name: "Add project folder" }));
  await waitFor(() => expect(scan).toHaveBeenCalledWith(true));
});
it("opens evidence sources by validated advisory id", async () => {
  const port = new DemoAdvisories("affected"); const open = vi.spyOn(port, "openSource"); mount(port);
  fireEvent.click(await screen.findByText("Review evidence and sources"));
  fireEvent.click(screen.getByRole("button", { name: "Read source advisory" }));
  expect(open).toHaveBeenCalledWith("TALOS-LITELLM-2026-10-21");
});
it("collapses repeated matches into one action while preserving every source", async () => {
  const port = new DemoAdvisories("affected"); const value = await port.status(); const first = value.report!.findings[0]!;
  vi.spyOn(port, "status").mockResolvedValue({ ...value, report: { ...value.report!, findings: Array.from({ length: 30 }, (_, i) => ({ ...first, advisory: { ...first.advisory, id: `DEMO-${i}` } })) } }); mount(port);
  await screen.findByRole("heading", { name: "Review LiteLLM before using it" });
  expect(document.querySelectorAll(".software-group")).toHaveLength(1);
  expect(screen.getByText(/1 installation · 30 advisories/)).toBeTruthy();
  expect(document.querySelector(".software-group details")?.hasAttribute("open")).toBe(false);
  fireEvent.click(screen.getByText("Review evidence and sources"));
  expect(screen.getAllByRole("button", { name: "Read source advisory" })).toHaveLength(30);
});
