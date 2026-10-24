import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DemoAdvisories } from "./port";
import { ThreatNotice, ThreatWatch } from "./ThreatWatch";

afterEach(cleanup);
function mount(port: DemoAdvisories, notice = false) {
  const context = fakeContextValue({ adapters: fakeAdapters({ advisories: port }), license: { status: "none" }, scanState: { kind: "idle", last: null }, gate: stubGate(false) });
  render(<AppContext.Provider value={context}>{notice ? <ThreatNotice /> : <ThreatWatch />}</AppContext.Provider>);
  return context;
}
it("keeps research off until opted in and describes what leaves the Mac", async () => {
  const port = new DemoAdvisories(); const research = vi.spyOn(port, "research"); const configure = vi.spyOn(port, "configureResearch");
  mount(port); await screen.findByText("Off");
  fireEvent.click(screen.getByText("Set up threat watch"));
  expect(research).not.toHaveBeenCalled(); expect(configure).not.toHaveBeenCalled();
  expect(screen.getByText(/Product names go to your chosen AI provider/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Research now" })).toBeNull();
});
it("saves the chosen provider and public followed products on opt-in", async () => {
  const port = new DemoAdvisories(); const configure = vi.spyOn(port, "configureResearch"); mount(port);
  fireEvent.click(await screen.findByText("Set up threat watch"));
  fireEvent.click(screen.getByText("Follow a product or cloud service (optional)"));
  await waitFor(() => expect((screen.getByRole("button", { name: "Enable threat watch" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.change(screen.getByLabelText("Research provider"), { target: { value: "claude_plan" } });
  fireEvent.change(screen.getByLabelText(/Public products or services/), { target: { value: "CloudDatabase\nNewLibrary\nCloudDatabase" } });
  fireEvent.click(screen.getByRole("button", { name: "Enable threat watch" }));
  await waitFor(() => expect(configure).toHaveBeenCalledWith({ enabled: true, provider: "claude_plan", followed: ["CloudDatabase", "NewLibrary"] }));
  expect(await screen.findByRole("button", { name: "Turn off threat watch" })).toBeTruthy();
});
it("researches new product categories and labels detected names as unverified exposure", async () => {
  const port = new DemoAdvisories(); await port.configureResearch({ enabled: true, provider: "chatgpt", followed: [] });
  const research = vi.spyOn(port, "research"); mount(port);
  fireEvent.click(await screen.findByRole("button", { name: "Research now" }));
  expect(await screen.findByText("ExamplePackage maintainer reports a malicious release")).toBeTruthy();
  expect(research).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText("ExamplePackage maintainer reports a malicious release"));
  expect(screen.getByText(/Version and exposure need verification/)).toBeTruthy();
});
it("preserves the last report and its timestamp after research fails", async () => {
  const port = new DemoAdvisories(); await port.configureResearch({ enabled: true, provider: "chatgpt", followed: [] }); await port.research();
  vi.spyOn(port, "research").mockRejectedValue("research_rejected"); mount(port);
  fireEvent.click(await screen.findByRole("button", { name: "Research now" }));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("previous report is kept"));
  expect(screen.getByText("ExamplePackage maintainer reports a malicious release")).toBeTruthy();
});
it("opens stored sources by indices without sending an AI-authored URL to the opener", async () => {
  const port = new DemoAdvisories(); await port.research(); const open = vi.spyOn(port, "openResearchSource"); mount(port);
  fireEvent.click(await screen.findByText("ExamplePackage maintainer reports a malicious release"));
  fireEvent.click(await screen.findByRole("button", { name: "Read source 1" })); expect(open).toHaveBeenCalledWith(0, 0);
});
it("supports stopping a native run and disables overlapping settings changes", async () => {
  const port = new DemoAdvisories(); const value = await port.researchStatus();
  vi.spyOn(port, "researchStatus").mockResolvedValue({ ...value, busy: true }); const cancel = vi.spyOn(port, "cancel"); mount(port);
  fireEvent.click(await screen.findByText("Set up threat watch"));
  fireEvent.click(await screen.findByRole("button", { name: "Stop research" })); expect(cancel).toHaveBeenCalledOnce();
  expect((screen.getByRole("button", { name: "Enable threat watch" }) as HTMLButtonElement).disabled).toBe(true);
});
it("routes relevant research from Home to software security", async () => {
  const port = new DemoAdvisories(); await port.research(); const context = mount(port, true);
  fireEvent.click(await screen.findByRole("button", { name: "Review threat watch" }));
  expect(context.router.navigate).toHaveBeenCalledWith({ name: "software" });
  expect(screen.getByText(/may concern a detected or followed product/)).toBeTruthy();
});
it("keeps general awareness separate from detected software", async () => {
  const port = new DemoAdvisories(); await port.research(); const value = await port.researchStatus();
  if (!value.report) throw new Error("fixture missing");
  vi.spyOn(port, "researchStatus").mockResolvedValue({ ...value, report: { ...value.report, localProducts: [[]], followedProducts: [[]] } }); mount(port);
  fireEvent.click(await screen.findByText("ExamplePackage maintainer reports a malicious release"));
  expect(await screen.findByText("General awareness. Local relevance is unknown.")).toBeTruthy();
  expect(screen.queryByText(/Detected product name:/)).toBeNull();
});
