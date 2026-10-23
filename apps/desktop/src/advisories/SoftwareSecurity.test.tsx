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

it("reads saved findings without scanning, downloading or calling AI", async () => {
  const port = new DemoAdvisories("affected");
  const scan = vi.spyOn(port, "scan"); const update = vi.spyOn(port, "update");
  const context = mount(port);
  await screen.findByText("LiteLLM release associated with malicious wheels");
  expect(scan).not.toHaveBeenCalled(); expect(update).not.toHaveBeenCalled();
  expect(context.adapters.createExplainer).not.toHaveBeenCalled();
  expect(screen.getByText(/does not prove the installed files are malicious/)).toBeTruthy();
});

it("keeps the old report and download age visible after a failed refresh", async () => {
  const port = new DemoAdvisories("affected"); vi.spyOn(port, "update").mockRejectedValue("update_failed");
  mount(port);
  await screen.findByText("LiteLLM release associated with malicious wheels");
  fireEvent.click(screen.getByRole("button", { name: "Update advisories" }));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("previous data and findings are kept"));
  expect(screen.getByText("LiteLLM release associated with malicious wheels")).toBeTruthy();
  expect(screen.getByText(/Upstream advisories have not been downloaded/)).toBeTruthy();
});

it("distinguishes an incomplete recheck from a current observation", async () => {
  mount(new DemoAdvisories("partial"));
  expect(await screen.findByText("The software check is incomplete.")).toBeTruthy();
  expect(screen.getByText(/incomplete recheck could not resolve this record/)).toBeTruthy();
  expect(screen.queryByText(/No matches in the checked installations/)).toBeNull();
});

it("routes a Home alert to software security without a licence", async () => {
  const context = mount(new DemoAdvisories("affected"), true);
  fireEvent.click(await screen.findByRole("button", { name: "Review software security" }));
  expect(context.router.navigate).toHaveBeenCalledWith({ name: "settings", section: "software-security" });
});

it("shows unreadable stored results as an alert and disables writes", async () => {
  const port = new DemoAdvisories(); vi.spyOn(port, "status").mockRejectedValue("storage_invalid");
  mount(port);
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("could not be read"));
  expect((screen.getByRole("button", { name: "Check software" }) as HTMLButtonElement).disabled).toBe(true);
});

it("permits only one scan, passes scope choices, and resolves empty results within the supported scope", async () => {
  const port = new DemoAdvisories(); const scan = vi.spyOn(port, "scan"); mount(port);
  await waitFor(() => expect((screen.getByRole("button", { name: "Choose project folder" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Choose project folder" }));
  await waitFor(() => expect(scan).toHaveBeenCalledWith(true));
  expect(await screen.findByText(/No matches in the checked installations/)).toBeTruthy();
  expect(screen.getByText(/supported locations and advisory data only/)).toBeTruthy();
});

it("opens only the advisory id through the native port", async () => {
  const port = new DemoAdvisories("affected"); const open = vi.spyOn(port, "openSource"); mount(port);
  fireEvent.click(await screen.findByRole("button", { name: "Read source advisory" }));
  expect(open).toHaveBeenCalledWith("TALOS-LITELLM-2026-10-21");
});

it("keeps a failed background check visible beside the previous result", async () => {
  const port = new DemoAdvisories();
  const status = await port.status();
  vi.spyOn(port, "status").mockResolvedValue({ ...status, stale: false, lastError: "storage_limit", report: { checkedAt: new Date().toISOString(), assets: [], findings: [], gaps: [], unevaluated: 0 } });
  mount(port, true);
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("last software security check did not finish"));
});

it("keeps large result sets readable while preserving the full count", async () => {
  const port = new DemoAdvisories("affected");
  const value = await port.status();
  const first = value.report?.findings[0];
  if (value.report === null || first === undefined) throw new Error("fixture missing");
  vi.spyOn(port, "status").mockResolvedValue({ ...value, report: { ...value.report, findings: Array.from({ length: 30 }, (_, i) => ({ ...first, advisory: { ...first.advisory, id: `TALOS-FIXTURE-${i}` } })) } });
  mount(port);
  const more = await screen.findByRole("button", { name: "Show 5 more matches" });
  expect(screen.getAllByRole("heading", { name: "LiteLLM release associated with malicious wheels", level: 4 })).toHaveLength(25);
  fireEvent.click(more);
  expect(screen.getAllByRole("heading", { name: "LiteLLM release associated with malicious wheels", level: 4 })).toHaveLength(30);
});
