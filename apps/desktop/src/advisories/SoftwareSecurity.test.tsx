import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DEFAULT_SETTINGS } from "../settings";
import { DemoAdvisories } from "./port";
import { SoftwareNotice, SoftwareSecurity } from "./SoftwareSecurity";
afterEach(cleanup);
function mount(port: DemoAdvisories, notice = false, technical: "low" | "medium" | "high" = "low") {
  const adapters = fakeAdapters({ advisories: port });
  const settings = { ...DEFAULT_SETTINGS, profile: { ...DEFAULT_SETTINGS.profile, technical } };
  const context = fakeContextValue({ adapters, settings, license: { status: "none" }, scanState: { kind: "idle", last: null }, gate: stubGate(false) });
  render(<AppContext.Provider value={context}>{notice ? <SoftwareNotice /> : <SoftwareSecurity />}</AppContext.Provider>);
  return context;
}
it("shows one recovery action without scanning, downloading or calling AI", async () => {
  const port = new DemoAdvisories("affected"); const scan = vi.spyOn(port, "scan"); const update = vi.spyOn(port, "update"); const context = mount(port);
  await screen.findByRole("heading", { name: "Review LiteLLM before using it" });
  expect(scan).not.toHaveBeenCalled(); expect(update).not.toHaveBeenCalled(); expect(context.adapters.createExplainer).not.toHaveBeenCalled();
  expect(screen.getByText(/Installed files have not been verified as malicious/)).toBeTruthy();
});
it("keeps verified software findings actionable while hiding version matrices and paths by default", async () => {
  const port = new DemoAdvisories("node"); mount(port);
  await screen.findByRole("heading", { name: "Update Node.js" });
  expect(screen.getByText("The next step will show whether Talos can update Node.js for you.")).toBeTruthy();
  expect(screen.queryByText(/copies need review/)).toBeNull();
  expect(screen.getByRole("button", { name: "Review update" })).toBeTruthy();
  const technical = screen.getByText("Technical details and sources").closest("details") as HTMLDetailsElement;
  const coverage = screen.getByText(/Technical details: coverage and checked software/).closest("details") as HTMLDetailsElement;
  expect(technical.open).toBe(false);
  expect(coverage.open).toBe(false);
  expect(screen.getByText(/Technical details: coverage and checked software/)).toBeTruthy();
});
it("shows detailed inventories for the high-technical profile", async () => {
  mount(new DemoAdvisories("node"), false, "high");
  await screen.findByRole("heading", { name: "Update Node.js" });
  expect((screen.getByText("Technical details and sources").closest("details") as HTMLDetailsElement).open).toBe(true);
  expect((screen.getByText(/Technical details: coverage and checked software/).closest("details") as HTMLDetailsElement).open).toBe(true);
});
it("turns a reported malicious release into a review and recovery action", async () => {
  const port = new DemoAdvisories("affected");
  const preview = vi.spyOn(port, "previewUpdates");
  mount(port);
  await screen.findByRole("heading", { name: "Review LiteLLM before using it" });
  expect(screen.getByText(/The installed copy has not been verified as malicious/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Review update" }));
  await screen.findByRole("dialog", { name: "Update LiteLLM" });
  expect(preview).toHaveBeenCalledWith("litellm");
  expect(screen.getByRole("heading", { name: "Get help updating this software" })).toBeTruthy();
  expect(screen.getByText(/Talos cannot update these LiteLLM copies directly/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Copy update instructions" })).toBeTruthy();
  expect((screen.getByText("Technical details (1 copy)").closest("details") as HTMLDetailsElement).open).toBe(false);
});
it("keeps a verified malicious copy closed and offers static recovery steps without starting actions", async () => {
  const port = new DemoAdvisories("node");
  const value = await port.status();
  const finding = value.report!.findings[0]!;
  vi.spyOn(port, "status").mockResolvedValue({ ...value, report: { ...value.report!, findings: [{ ...finding, advisory: { ...finding.advisory, kind: "malicious_artifact" as const } }] } });
  const update = vi.spyOn(port, "update");
  const scan = vi.spyOn(port, "scan");
  mount(port);
  await screen.findByRole("heading", { name: "Malicious code found in Node.js" });
  expect(screen.getByText(/Do not run this copy/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Review recovery steps" }));
  expect(screen.getByText("If this copy ran and could access your accounts, use a trusted device to change those passwords and tokens.")).toBeTruthy();
  expect(screen.getByText("Ask the app or project owner to remove this copy and install a trusted release.")).toBeTruthy();
  expect(update).not.toHaveBeenCalled();
  expect(scan).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Review update" })).toBeNull();
});
it("labels historical malware findings and saved alerts without implying a new detection", async () => {
  const port = new DemoAdvisories("node");
  const value = await port.status();
  const finding = value.report!.findings[0]!;
  const historical = { ...finding, current: false };
  vi.spyOn(port, "status").mockResolvedValue({ ...value, report: { ...value.report!, findings: [{ ...historical, advisory: { ...historical.advisory, kind: "malicious_artifact" as const } }] } });
  mount(port);
  await screen.findByRole("heading", { name: "Earlier malware alert for Node.js" });
  expect(screen.getByText("If you still have this copy, do not run it until it has been checked again.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Review recovery steps" }));
  expect(screen.getByText("If this copy ran and could access your accounts, use a trusted device to change those passwords and tokens.")).toBeTruthy();
  expect(screen.getByText("If you still have this copy, ask the app or project owner to remove it and install a trusted release.")).toBeTruthy();
});
it("keeps an earlier malware alert visible after a failed saved-status read", async () => {
  const port = new DemoAdvisories("node");
  const value = await port.status();
  const finding = value.report!.findings[0]!;
  vi.spyOn(port, "status").mockResolvedValueOnce({ ...value, report: { ...value.report!, findings: [{ ...finding, advisory: { ...finding.advisory, kind: "malicious_artifact" as const } }] } }).mockRejectedValue("storage_unavailable");
  mount(port);
  await screen.findByRole("heading", { name: "Malicious code found in Node.js" });
  fireEvent.click(screen.getByText(/Technical details: coverage and checked software/));
  fireEvent.click(screen.getByRole("button", { name: "Recheck local software" }));
  await screen.findByRole("alert");
  await screen.findByRole("heading", { name: "Saved malware alert for Node.js" });
  expect(screen.getByText("If you still have this copy, do not run it until it has been checked again.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Review recovery steps" }));
  expect(screen.getByText("If this copy ran and could access your accounts, use a trusted device to change those passwords and tokens.")).toBeTruthy();
  expect(screen.getByText("If you still have this copy, ask the app or project owner to remove it and install a trusted release.")).toBeTruthy();
});
it("keeps the old report after a failed refresh", async () => {
  const port = new DemoAdvisories("affected"); vi.spyOn(port, "update").mockRejectedValue("update_failed"); mount(port);
  await screen.findByRole("heading", { name: "Review LiteLLM before using it" });
  fireEvent.click(screen.getByRole("button", { name: "Refresh alerts" }));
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
  expect((screen.getByRole("button", { name: "Refresh alerts" }) as HTMLButtonElement).disabled).toBe(true);
});
it("keeps project scope controls under coverage and passes only the native picker choice", async () => {
  const port = new DemoAdvisories(); const scan = vi.spyOn(port, "scan"); mount(port);
  await waitFor(() => expect((screen.getByRole("button", { name: "Refresh alerts" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByText(/Technical details: coverage and checked software/));
  fireEvent.click(screen.getByRole("button", { name: "Add project folder" }));
  await waitFor(() => expect(scan).toHaveBeenCalledWith(true));
});
it("opens evidence sources by validated advisory id", async () => {
  const port = new DemoAdvisories("affected"); const open = vi.spyOn(port, "openSource"); mount(port);
  fireEvent.click(await screen.findByText("Technical details and sources"));
  fireEvent.click(screen.getByRole("button", { name: "Read source advisory" }));
  expect(open).toHaveBeenCalledWith("TALOS-LITELLM-2026-10-21");
});
it("collapses repeated matches into one action while preserving every source", async () => {
  const port = new DemoAdvisories("affected"); const value = await port.status(); const first = value.report!.findings[0]!;
  vi.spyOn(port, "status").mockResolvedValue({ ...value, report: { ...value.report!, findings: Array.from({ length: 30 }, (_, i) => ({ ...first, advisory: { ...first.advisory, id: `DEMO-${i}` } })) } }); mount(port);
  await screen.findByRole("heading", { name: "Review LiteLLM before using it" });
  expect(document.querySelectorAll(".software-group")).toHaveLength(1);
  expect(document.querySelector(".software-group details")?.hasAttribute("open")).toBe(false);
  expect(screen.queryByText(/copies need review/)).toBeNull();
  fireEvent.click(screen.getByText("Technical details and sources"));
  expect(screen.getAllByRole("button", { name: "Read source advisory" })).toHaveLength(30);
});
