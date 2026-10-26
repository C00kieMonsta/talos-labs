import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DemoAdvisories } from "./port";
import { ThreatNotice, ThreatWatch } from "./ThreatWatch";
import { DEFAULT_SETTINGS } from "../settings";

afterEach(() => { cleanup(); vi.useRealTimers(); });
function mount(port: DemoAdvisories, notice = false) {
  const context = fakeContextValue({ adapters: fakeAdapters({ advisories: port }), license: { status: "none" }, scanState: { kind: "idle", last: null }, gate: stubGate(false) });
  render(<AppContext.Provider value={context}>{notice ? <ThreatNotice /> : <ThreatWatch />}</AppContext.Provider>);
  return context;
}
it("keeps research off until opted in and describes what leaves the Mac", async () => {
  const port = new DemoAdvisories(); const research = vi.spyOn(port, "research"); const configure = vi.spyOn(port, "configureResearch");
  mount(port); await screen.findByText("Off");
  expect(research).not.toHaveBeenCalled(); expect(configure).not.toHaveBeenCalled();
  expect(screen.getByText(/When threat watch is on, product names go to ChatGPT every six hours/)).toBeTruthy();
  expect((screen.getByRole("switch", { name: "Internet threat watch" })).getAttribute("aria-checked")).toBe("false");
  expect(screen.queryByRole("button", { name: "Research now" })).toBeNull();
});
it("saves the chosen provider and public followed products on opt-in", async () => {
  const port = new DemoAdvisories(); const configure = vi.spyOn(port, "configureResearch"); mount(port);
  fireEvent.click(await screen.findByText("Research settings"));
  fireEvent.click(screen.getByText("Follow a product or cloud service (optional)"));
  await waitFor(() => expect((screen.getByRole("switch", { name: "Internet threat watch" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.change(screen.getByLabelText("Research provider"), { target: { value: "claude_plan" } });
  fireEvent.change(screen.getByLabelText(/Public products or services/), { target: { value: "CloudDatabase\nNewLibrary\nCloudDatabase" } });
  fireEvent.click(screen.getByRole("switch", { name: "Internet threat watch" }));
  await waitFor(() => expect(configure).toHaveBeenCalledWith({ enabled: true, provider: "claude_plan", followed: ["CloudDatabase", "NewLibrary"] }));
  await waitFor(() => expect(screen.getByRole("switch", { name: "Internet threat watch" }).getAttribute("aria-checked")).toBe("true"));
});
it("keeps scheduled research copy tied to saved settings until provider and product edits are saved", async () => {
  const port = new DemoAdvisories();
  await port.configureResearch({ enabled: true, provider: "claude_plan", followed: ["SavedService"] });
  const configure = vi.spyOn(port, "configureResearch");
  const view = render(<AppContext.Provider value={fakeContextValue({ adapters: fakeAdapters({ advisories: port }), license: { status: "none" }, scanState: { kind: "idle", last: null }, gate: stubGate(false) })}><ThreatWatch /></AppContext.Provider>);
  const privacy = await screen.findByText(/When threat watch is on, product names go to Claude plan every six hours/);
  fireEvent.change(screen.getByLabelText("Research provider"), { target: { value: "chatgpt" } });
  fireEvent.click(screen.getByText("Research settings"));
  fireEvent.click(screen.getByText("Follow a product or cloud service (optional)"));
  fireEvent.change(screen.getByLabelText(/Public products or services/), { target: { value: "NewService" } });
  expect(privacy.textContent).toContain("Claude plan");
  expect(screen.getByRole("status").textContent).toContain("Save them to use this provider and product list for scheduled research.");
  expect(screen.getByRole("button", { name: "Save research settings" })).toBeTruthy();
  expect(configure).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Save research settings" }));
  await waitFor(() => expect(configure).toHaveBeenCalledWith({ enabled: true, provider: "chatgpt", followed: ["NewService"] }));
  await screen.findByText(/When threat watch is on, product names go to ChatGPT every six hours/);
  await waitFor(() => expect(screen.queryByText(/Unsaved research settings/)).toBeNull());

  view.unmount();
  mount(port);
  expect(await screen.findByText(/When threat watch is on, product names go to ChatGPT every six hours/)).toBeTruthy();
  await waitFor(() => expect(screen.queryByText(/Unsaved research settings/)).toBeNull());
  fireEvent.click(await screen.findByText("Research settings"));
  fireEvent.click(screen.getByText("Follow a product or cloud service (optional)"));
  expect((screen.getByLabelText(/Public products or services/) as HTMLTextAreaElement).value).toBe("NewService");
});
it("keeps provider and followed-product drafts after a rejected save and permits retry", async () => {
  const port = new DemoAdvisories();
  await port.configureResearch({ enabled: true, provider: "chatgpt", followed: ["SavedService"] });
  const configureSaved = port.configureResearch.bind(port);
  const configure = vi.spyOn(port, "configureResearch").mockRejectedValueOnce("storage_unavailable").mockImplementationOnce(configureSaved);
  mount(port);
  await screen.findByText(/When threat watch is on, product names go to ChatGPT every six hours/);
  fireEvent.change(screen.getByLabelText("Research provider"), { target: { value: "claude_plan" } });
  fireEvent.click(screen.getByText("Research settings"));
  fireEvent.click(screen.getByText("Follow a product or cloud service (optional)"));
  fireEvent.change(screen.getByLabelText(/Public products or services/), { target: { value: "DraftService" } });

  fireEvent.click(screen.getByRole("button", { name: "Save research settings" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Could not confirm that threat watch settings were saved.");
  expect(screen.getByText(/product names go to ChatGPT every six hours/)).toBeTruthy();
  expect((screen.getByLabelText(/Public products or services/) as HTMLTextAreaElement).value).toBe("DraftService");
  expect(screen.getByRole("button", { name: "Save research settings" })).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Save research settings" }));
  await waitFor(() => expect(configure).toHaveBeenCalledTimes(2));
  expect(await screen.findByText(/product names go to Claude plan every six hours/)).toBeTruthy();
});
it("compares followed-product drafts after trimming and deduplicating the same way as Save", async () => {
  const port = new DemoAdvisories();
  await port.configureResearch({ enabled: false, provider: "chatgpt", followed: ["SavedService"] });
  mount(port);
  await screen.findByText(/When threat watch is on, product names go to ChatGPT every six hours/);
  fireEvent.click(screen.getByText("Research settings"));
  fireEvent.click(screen.getByText("Follow a product or cloud service (optional)"));
  const input = screen.getByLabelText(/Public products or services/) as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: " SavedService \nSavedService\n" } });
  expect(screen.queryByText(/Unsaved research settings/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Save research settings" })).toBeNull();

  fireEvent.change(input, { target: { value: " NewService \nNewService\n" } });
  expect(screen.getByText(/Unsaved research settings/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Save research settings" }));
  await waitFor(() => expect(screen.queryByText(/Unsaved research settings/)).toBeNull());
  expect(screen.queryByRole("button", { name: "Save research settings" })).toBeNull();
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
  fireEvent.click(await screen.findByRole("button", { name: "Stop research" })); expect(cancel).toHaveBeenCalledOnce();
  expect((screen.getByRole("switch", { name: "Internet threat watch" }) as HTMLButtonElement).disabled).toBe(true);
});
it("routes relevant research from Home to software security", async () => {
  const port = new DemoAdvisories(); await port.research(); const context = mount(port, true);
  fireEvent.click(await screen.findByRole("button", { name: "Review threat watch" }));
  expect(context.router.navigate).toHaveBeenCalledWith({ name: "software" });
  expect(screen.getByText(/may concern a detected or followed product/)).toBeTruthy();
});
it.each([
  ["off", "Off.", "Set up threat watch", null, false],
  ["never-run", "On. No report yet.", "Review threat watch", null, false],
  ["fresh", "Last research:", "Review threat watch", "alert", true],
  ["stale", "Needs refresh. Last report:", "Review threat watch", "alert", true],
  ["failed", "Latest research failed. Showing last report:", "Review threat watch", "alert", true],
  ["failed-empty", "Latest research failed. No report is available. Last attempt:", "Review threat watch", "alert", true],
])("shows truthful Home research status for %s", async (fixture, label, action, role, hasDate) => {
  const port = new DemoAdvisories(null, fixture); mount(port, true);
  const status = role === null ? (await screen.findByRole("region", { name: "Internet threat watch" })).querySelector("small")! : await screen.findByRole(role);
  expect(status.getAttribute("role")).toBe(role);
  expect(status.textContent).toContain(label);
  expect(screen.getByRole("button", { name: action })).toBeTruthy();
  if (hasDate) expect(status.querySelector("time")?.getAttribute("dateTime")).toBeTruthy();
  else expect(status.querySelector("time")).toBeNull();
});
it("keeps a relevant incident visible with stale cached research", async () => {
  const port = new DemoAdvisories(null, "stale"); mount(port, true);
  const status = await screen.findByRole("alert");
  expect(status.textContent).toContain("Needs refresh. Last report:");
  expect(status.textContent).toContain("may concern a detected or followed product");
});
it("keeps invalid saved report times visible as needing review without rendering a date", async () => {
  const port = new DemoAdvisories(); await port.research(); const value = await port.researchStatus();
  if (!value.report) throw new Error("fixture missing");
  vi.spyOn(port, "researchStatus").mockResolvedValue({ ...value, stale: false, settings: { ...value.settings, enabled: true }, report: { ...value.report, checkedAt: "not-a-timestamp", localProducts: [["ExamplePackage"]] } });
  mount(port, true);
  const status = await screen.findByRole("alert");
  expect(status.textContent).toContain("Needs refresh. Last report time unavailable.");
  expect(status.textContent).toContain("may concern a detected or followed product");
  expect(status.querySelector("time")).toBeNull();
});
it("treats future saved report times as unavailable and preserves failure alert copy", async () => {
  const port = new DemoAdvisories(); await port.research(); const value = await port.researchStatus();
  if (!value.report) throw new Error("fixture missing");
  vi.spyOn(port, "researchStatus").mockResolvedValue({ ...value, stale: false, lastError: "research_provider_unavailable", settings: { ...value.settings, enabled: true }, report: { ...value.report, checkedAt: new Date(Date.now() + 60_000).toISOString(), localProducts: [["ExamplePackage"]] } });
  mount(port, true);
  const status = await screen.findByRole("alert");
  expect(status.textContent).toContain("Latest research failed. Showing last report. Report time unavailable.");
  expect(status.textContent).toContain("may concern a detected or followed product");
  expect(status.querySelector("time")).toBeNull();
});
it("normalizes a valid offset timestamp and keeps a fresh report out of refresh status", async () => {
  const port = new DemoAdvisories(); await port.research(); const value = await port.researchStatus();
  if (!value.report) throw new Error("fixture missing");
  const checkedAt = new Date(Date.now() - 60_000).toISOString().replace("Z", "+00:00");
  vi.spyOn(port, "researchStatus").mockResolvedValue({ ...value, stale: false, settings: { ...value.settings, enabled: true }, report: { ...value.report, checkedAt, localProducts: [["ExamplePackage"]] } });
  mount(port, true);
  const status = await screen.findByRole("alert");
  expect(status.textContent).toContain("Last research:");
  expect(status.textContent).not.toContain("Needs refresh");
  expect(status.querySelector("time")?.getAttribute("dateTime")).toBe(new Date(checkedAt).toISOString());
  expect(status.textContent).toContain("may concern a detected or followed product");
});
it("keeps general awareness separate from detected software", async () => {
  const port = new DemoAdvisories(); await port.research(); const value = await port.researchStatus();
  if (!value.report) throw new Error("fixture missing");
  vi.spyOn(port, "researchStatus").mockResolvedValue({ ...value, report: { ...value.report, localProducts: [[]], followedProducts: [[]] } }); mount(port);
  fireEvent.click(await screen.findByText("ExamplePackage maintainer reports a malicious release"));
  expect(await screen.findByText("General awareness. Local relevance is unknown.")).toBeTruthy();
  expect(screen.queryByText(/Detected product name:/)).toBeNull();
});

it("puts the switch beside its state and shows a connected provider without a connection prompt", async () => {
  const port = new DemoAdvisories();
  const configure = vi.spyOn(port, "configureResearch"); const research = vi.spyOn(port, "research");
  const base = fakeContextValue({ adapters: fakeAdapters({ advisories: port }), license: { status: "none" }, gate: stubGate(true), settings: { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" } }, scanState: { kind: "idle", last: null } });
  const context = { ...base, ai: { ...base.ai, availability: "available" as const } };
  const start = vi.spyOn(context.adapters.aiConnect, "start");
  render(<AppContext.Provider value={context}><ThreatWatch /></AppContext.Provider>);
  await screen.findByText("ChatGPT connected");
  const toggle = screen.getByRole("switch", { name: "Internet threat watch" });
  expect(toggle.closest("details")).toBeNull();
  expect(screen.queryByRole("button", { name: /Connect AI|Open AI controls|Review AI connection/ })).toBeNull();
  fireEvent.click(toggle);
  await waitFor(() => expect(configure).toHaveBeenCalledWith({ enabled: true, provider: "chatgpt", followed: [] }));
  expect(research).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});

it("keeps the verified switch state and report when a settings save fails", async () => {
  const port = new DemoAdvisories(null, "fresh");
  vi.spyOn(port, "configureResearch").mockRejectedValue("storage_unavailable");
  mount(port);
  const toggle = await screen.findByRole("switch", { name: "Internet threat watch" });
  await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
  fireEvent.click(toggle);
  expect((await screen.findByRole("alert")).textContent).toContain("Could not confirm that threat watch settings were saved.");
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(screen.getByText("ExamplePackage maintainer reports a malicious release")).toBeTruthy();
});

it("marks a stalled research status unavailable and keeps its switch disabled", async () => {
  vi.useFakeTimers();
  const port = new DemoAdvisories();
  vi.spyOn(port, "researchStatus").mockImplementation(() => new Promise(() => {}));
  mount(port);
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(screen.getByText("Unavailable")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("could not be read in time");
  expect((screen.getByRole("switch", { name: "Internet threat watch" }) as HTMLButtonElement).disabled).toBe(true);
});
