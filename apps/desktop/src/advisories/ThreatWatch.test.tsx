import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DemoAdvisories } from "./port";
import { ThreatNotice, ThreatWatch } from "./ThreatWatch";
import { DEFAULT_SETTINGS } from "../settings";

afterEach(() => { cleanup(); vi.useRealTimers(); });
function mount(port: DemoAdvisories, notice = false, connected = false, technical: "low" | "medium" | "high" = "low") {
  const settings = { ...DEFAULT_SETTINGS, profile: { ...DEFAULT_SETTINGS.profile, technical }, explainer: { ...DEFAULT_SETTINGS.explainer, ...(connected ? { provider: "chatgpt" as const } : {}) } };
  const base = fakeContextValue({ adapters: fakeAdapters({ advisories: port }), license: { status: "none" }, scanState: { kind: "idle", last: null }, gate: stubGate(false), settings });
  const context = connected ? { ...base, ai: { ...base.ai, availability: "available" as const, probe: vi.fn(async () => "available" as const) } } : base;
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
  fireEvent.change(screen.getByLabelText("Research provider"), { target: { value: "claude_plan" } });
  fireEvent.change(screen.getByLabelText(/Public products or services/), { target: { value: "CloudDatabase\nNewLibrary\nCloudDatabase" } });
  const toggle = screen.getByRole("switch", { name: "Internet threat watch" }) as HTMLButtonElement;
  expect(toggle.disabled).toBe(true);
  const reason = screen.getByText("Save or discard these changes before turning threat watch on.");
  expect(toggle.getAttribute("aria-describedby")).toBe(reason.id);
  fireEvent.click(screen.getByRole("button", { name: "Save research settings" }));
  await waitFor(() => expect(configure).toHaveBeenCalledWith({ enabled: false, provider: "claude_plan", followed: ["CloudDatabase", "NewLibrary"] }));
  await waitFor(() => expect(toggle.disabled).toBe(false));
  fireEvent.click(screen.getByRole("switch", { name: "Internet threat watch" }));
  await waitFor(() => expect(configure).toHaveBeenCalledWith({ enabled: true, provider: "claude_plan", followed: ["CloudDatabase", "NewLibrary"] }));
  await waitFor(() => expect(screen.getByRole("switch", { name: "Internet threat watch" }).getAttribute("aria-checked")).toBe("true"));
});
it("turns monitoring off with saved settings and preserves unrelated drafts", async () => {
  const port = new DemoAdvisories();
  await port.configureResearch({ enabled: true, provider: "chatgpt", followed: ["SavedService"] });
  const configure = vi.spyOn(port, "configureResearch");
  const research = vi.spyOn(port, "research");
  mount(port, false, true);
  await screen.findByText("ChatGPT connected");
  fireEvent.change(screen.getByLabelText("Research provider"), { target: { value: "claude_plan" } });
  fireEvent.click(screen.getByText("Research settings"));
  fireEvent.click(screen.getByText("Follow a product or cloud service (optional)"));
  fireEvent.change(screen.getByLabelText(/Public products or services/), { target: { value: "DraftService" } });
  expect(screen.getByText(/Unsaved research settings/)).toBeTruthy();

  fireEvent.click(screen.getByRole("switch", { name: "Internet threat watch" }));
  await waitFor(() => expect(configure).toHaveBeenCalledWith({ enabled: false, provider: "chatgpt", followed: ["SavedService"] }));
  await waitFor(() => expect(screen.getByRole("switch", { name: "Internet threat watch" }).getAttribute("aria-checked")).toBe("false"));
  expect((screen.getByLabelText("Research provider") as HTMLSelectElement).value).toBe("claude_plan");
  expect((screen.getByLabelText(/Public products or services/) as HTMLTextAreaElement).value).toBe("DraftService");
  expect(screen.getByText(/Unsaved research settings/)).toBeTruthy();
  expect(screen.getByText(/product names go to ChatGPT every six hours/)).toBeTruthy();
  expect(research).not.toHaveBeenCalled();
});
it("keeps scheduled research copy tied to saved settings until provider and product edits are saved", async () => {
  const port = new DemoAdvisories();
  await port.configureResearch({ enabled: true, provider: "claude_plan", followed: ["SavedService"] });
  const configure = vi.spyOn(port, "configureResearch");
  const research = vi.spyOn(port, "research");
  const base = fakeContextValue({ adapters: fakeAdapters({ advisories: port }), license: { status: "none" }, scanState: { kind: "idle", last: null }, gate: stubGate(false), settings: { ...DEFAULT_SETTINGS, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" } } });
  const context = { ...base, ai: { ...base.ai, availability: "available" as const, probe: vi.fn(async () => "available" as const) } };
  const view = render(<AppContext.Provider value={context}><ThreatWatch /></AppContext.Provider>);
  const privacy = await screen.findByText(/When threat watch is on, product names go to Claude plan every six hours/);
  fireEvent.change(screen.getByLabelText("Research provider"), { target: { value: "chatgpt" } });
  fireEvent.click(screen.getByText("Research settings"));
  fireEvent.click(screen.getByText("Follow a product or cloud service (optional)"));
  fireEvent.change(screen.getByLabelText(/Public products or services/), { target: { value: "NewService" } });
  expect(privacy.textContent).toContain("Claude plan");
  expect(screen.getByText(/Unsaved research settings/).textContent).toContain("Save them before the next research run.");
  expect(screen.getByRole("button", { name: "Save research settings" })).toBeTruthy();
  expect((screen.getByRole("button", { name: "Research now" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText("Save research settings before running research.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Research now" }));
  expect(research).not.toHaveBeenCalled();
  expect(configure).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Save research settings" }));
  await waitFor(() => expect(configure).toHaveBeenCalledWith({ enabled: true, provider: "chatgpt", followed: ["NewService"] }));
  await screen.findByText(/When threat watch is on, product names go to ChatGPT every six hours/);
  await waitFor(() => expect(screen.queryByText(/Unsaved research settings/)).toBeNull());
  await screen.findByText("ChatGPT connected");
  fireEvent.click(screen.getByRole("button", { name: "Research now" }));
  await waitFor(() => expect(research).toHaveBeenCalledOnce());
  expect(configure).toHaveBeenCalledTimes(1);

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
it("waits for saved settings before checking a provider connection", async () => {
  const port = new DemoAdvisories();
  await port.configureResearch({ enabled: true, provider: "claude_plan", followed: [] });
  const saved = await port.researchStatus();
  let finishStatus!: (status: typeof saved) => void;
  vi.spyOn(port, "researchStatus").mockReturnValue(new Promise((resolve) => { finishStatus = resolve; }));
  const adapters = fakeAdapters({ advisories: port });
  const createExplainer = vi.spyOn(adapters, "createExplainer");
  const context = fakeContextValue({ adapters, license: { status: "none" }, scanState: { kind: "idle", last: null }, gate: stubGate(false) });
  render(<AppContext.Provider value={context}><ThreatWatch /></AppContext.Provider>);
  expect(await screen.findByRole("status")).toHaveProperty("textContent", expect.stringContaining("Reading saved threat watch settings"));
  expect(screen.queryByLabelText("Research provider")).toBeNull();
  expect(createExplainer).not.toHaveBeenCalled();

  await act(async () => finishStatus(saved));
  await screen.findByText("Claude plan connection not verified");
  expect(createExplainer).toHaveBeenCalledWith(expect.objectContaining({ provider: "claude_plan" }));
  expect(createExplainer).not.toHaveBeenCalledWith(expect.objectContaining({ provider: "chatgpt" }));
});
it("keeps Research now disabled with sign-in recovery and discards drafts without saving", async () => {
  const port = new DemoAdvisories();
  await port.configureResearch({ enabled: true, provider: "chatgpt", followed: ["SavedService"] });
  const configure = vi.spyOn(port, "configureResearch");
  const research = vi.spyOn(port, "research");
  const adapters = fakeAdapters({ advisories: port });
  const createExplainer = vi.spyOn(adapters, "createExplainer");
  const base = fakeContextValue({ adapters, license: { status: "none" }, scanState: { kind: "idle", last: null }, gate: stubGate(false), settings: { ...DEFAULT_SETTINGS, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" } } });
  const probe = vi.fn(async () => "needs_sign_in" as const);
  const context = { ...base, ai: { ...base.ai, availability: null, probe } };
  render(<AppContext.Provider value={context}><ThreatWatch /></AppContext.Provider>);
  await screen.findByText("ChatGPT needs sign-in");
  const researchNow = screen.getByRole("button", { name: "Research now" }) as HTMLButtonElement;
  expect(researchNow.disabled).toBe(true);
  expect(screen.getByText("Sign in to ChatGPT before running research.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Open AI controls" })).toBeTruthy();

  fireEvent.change(screen.getByLabelText("Research provider"), { target: { value: "claude_plan" } });
  fireEvent.click(screen.getByText("Research settings"));
  fireEvent.click(screen.getByText("Follow a product or cloud service (optional)"));
  fireEvent.change(screen.getByLabelText(/Public products or services/), { target: { value: "DraftService" } });
  expect(screen.getByText("ChatGPT needs sign-in. Save to check Claude plan.")).toBeTruthy();
  expect(researchNow.disabled).toBe(true);
  expect(probe).toHaveBeenCalledOnce();
  expect(createExplainer).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  expect((screen.getByLabelText("Research provider") as HTMLSelectElement).value).toBe("chatgpt");
  expect((screen.getByLabelText(/Public products or services/) as HTMLTextAreaElement).value).toBe("SavedService");
  expect(screen.queryByText(/Unsaved research settings/)).toBeNull();
  expect(configure).not.toHaveBeenCalled();
  expect(research).not.toHaveBeenCalled();
  expect(probe).toHaveBeenCalledOnce();
});
it("keeps Stop research available when a run starts while edits are unsaved", async () => {
  const port = new DemoAdvisories();
  await port.configureResearch({ enabled: true, provider: "chatgpt", followed: ["SavedService"] });
  const saved = await port.researchStatus();
  let statusChanged: () => void = () => undefined;
  vi.spyOn(port, "subscribe").mockImplementation((listener) => { statusChanged = listener; return () => undefined; });
  const cancel = vi.spyOn(port, "cancel");
  const configure = vi.spyOn(port, "configureResearch");
  mount(port, false, true);
  await screen.findByText("ChatGPT connected");
  fireEvent.change(screen.getByLabelText("Research provider"), { target: { value: "claude_plan" } });
  fireEvent.click(screen.getByText("Research settings"));
  fireEvent.click(screen.getByText("Follow a product or cloud service (optional)"));
  fireEvent.change(screen.getByLabelText(/Public products or services/), { target: { value: "DraftService" } });
  expect(screen.getByText(/Unsaved research settings/)).toBeTruthy();

  vi.spyOn(port, "researchStatus").mockResolvedValue({ ...saved, busy: true });
  await act(async () => { statusChanged(); await Promise.resolve(); });
  fireEvent.click(await screen.findByRole("button", { name: "Stop research" }));
  expect(cancel).toHaveBeenCalledOnce();
  expect(configure).not.toHaveBeenCalled();
  expect(screen.getByText(/Unsaved research settings/)).toBeTruthy();
});
it("researches new product categories and labels detected names as unverified exposure", async () => {
  const port = new DemoAdvisories(); await port.configureResearch({ enabled: true, provider: "chatgpt", followed: [] });
  const research = vi.spyOn(port, "research"); mount(port, false, true);
  await screen.findByText("ChatGPT connected");
  await waitFor(() => expect((screen.getByRole("button", { name: "Research now" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(await screen.findByRole("button", { name: "Research now" }));
  const researchDetails = await screen.findByText("Research details (1 report)");
  expect(screen.getByText("These reports have not been confirmed to affect your Mac.")).toBeTruthy();
  expect((researchDetails.closest("details") as HTMLDetailsElement).open).toBe(false);
  fireEvent.click(researchDetails);
  expect((researchDetails.closest("details") as HTMLDetailsElement).open).toBe(true);
  expect(research).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText("ExamplePackage maintainer reports a malicious release"));
  expect(screen.getByText(/Version and exposure need verification/)).toBeTruthy();
});
it("preserves the last report and its timestamp after research fails", async () => {
  const port = new DemoAdvisories(); await port.configureResearch({ enabled: true, provider: "chatgpt", followed: [] }); await port.research();
  vi.spyOn(port, "research").mockRejectedValue("research_rejected"); mount(port, false, true);
  await screen.findByText("ChatGPT connected");
  fireEvent.click(await screen.findByRole("button", { name: "Research now" }));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("previous report is kept"));
  const researchDetails = screen.getByText("Research details (1 report)");
  expect((researchDetails.closest("details") as HTMLDetailsElement).open).toBe(false);
  fireEvent.click(researchDetails);
  expect((researchDetails.closest("details") as HTMLDetailsElement).open).toBe(true);
});
it("opens stored sources by indices without sending an AI-authored URL to the opener", async () => {
  const port = new DemoAdvisories(); await port.research(); const open = vi.spyOn(port, "openResearchSource"); mount(port);
  fireEvent.click(await screen.findByText("Research details (1 report)"));
  fireEvent.click(await screen.findByText("ExamplePackage maintainer reports a malicious release"));
  fireEvent.click(await screen.findByRole("button", { name: "Read source 1" })); expect(open).toHaveBeenCalledWith(0, 0);
});
it("opens research headlines by default for high-technical profiles", async () => {
  const port = new DemoAdvisories(); await port.research(); mount(port, false, false, "high");
  const researchDetails = await screen.findByText("Research details (1 report)");
  expect((researchDetails.closest("details") as HTMLDetailsElement).open).toBe(true);
  expect((researchDetails.closest("details") as HTMLDetailsElement).open).toBe(true);
  const coverage = screen.getByText("Technical details: research coverage");
  expect((coverage.closest("details") as HTMLDetailsElement).open).toBe(true);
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
it.each(["not-a-timestamp", "2026-02-31T12:00:00Z"])("keeps invalid saved report time %s visible as needing review without rendering a date", async checkedAt => {
  const port = new DemoAdvisories(); await port.research(); const value = await port.researchStatus();
  if (!value.report) throw new Error("fixture missing");
  vi.spyOn(port, "researchStatus").mockResolvedValue({ ...value, stale: false, settings: { ...value.settings, enabled: true }, report: { ...value.report, checkedAt, localProducts: [["ExamplePackage"]] } });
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
  fireEvent.click(await screen.findByText("Research details (1 report)"));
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
  expect((screen.getByText("Research details (1 report)").closest("details") as HTMLDetailsElement).open).toBe(false);
});

it("marks a stalled research status unavailable and keeps its switch disabled", async () => {
  vi.useFakeTimers();
  const port = new DemoAdvisories();
  vi.spyOn(port, "researchStatus").mockImplementation(() => new Promise(() => {}));
  mount(port);
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(screen.getByText("Unavailable")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("could not be read in time");
  expect(screen.queryByRole("switch", { name: "Internet threat watch" })).toBeNull();
});
it("offers a manual saved-status retry after a read failure without starting research or probing AI", async () => {
  const port = new DemoAdvisories();
  const readStatus = port.researchStatus.bind(port);
  const read = vi.spyOn(port, "researchStatus").mockRejectedValueOnce("status_timeout").mockImplementation(readStatus);
  const research = vi.spyOn(port, "research");
  const base = fakeContextValue({ adapters: fakeAdapters({ advisories: port }), license: { status: "none" }, scanState: { kind: "idle", last: null }, gate: stubGate(false) });
  const probe = vi.fn(async () => "available" as const);
  const context = { ...base, ai: { ...base.ai, probe } };
  render(<AppContext.Provider value={context}><ThreatWatch /></AppContext.Provider>);
  expect((await screen.findByRole("alert")).textContent).toContain("could not be read in time");
  fireEvent.click(screen.getByRole("button", { name: "Retry status check" }));
  await screen.findByText("Off");
  expect(read).toHaveBeenCalledTimes(2);
  expect(probe).not.toHaveBeenCalled();
  expect(research).not.toHaveBeenCalled();
});
it("restores saved controls after retrying a failed post-save status read", async () => {
  const port = new DemoAdvisories();
  vi.spyOn(port, "subscribe").mockImplementation(() => () => undefined);
  const readStatus = port.researchStatus.bind(port);
  const read = vi.spyOn(port, "researchStatus").mockImplementation(readStatus);
  mount(port);
  await screen.findByText("Off");
  read.mockRejectedValueOnce("status_timeout");
  fireEvent.click(screen.getByRole("switch", { name: "Internet threat watch" }));
  expect((await screen.findByRole("alert")).textContent).toContain("could not be read in time");
  expect(screen.getByRole("button", { name: "Retry status check" })).toBeTruthy();
  expect((screen.getByRole("switch", { name: "Internet threat watch" }) as HTMLButtonElement).disabled).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "Retry status check" }));
  await screen.findByText("On · every six hours");
  expect(read).toHaveBeenCalledTimes(3);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry status check" })).toBeNull();
});
