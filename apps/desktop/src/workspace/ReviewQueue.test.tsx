import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DemoProtection, type FileProtection } from "../protection/port";
import { ReviewQueue, useFileEvidence } from "./ReviewQueue";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DemoAdvisories } from "../advisories/port";
import { DEFAULT_SETTINGS } from "../settings";
import { DEV_MACHINE } from "@talos/core";

afterEach(() => { cleanup(); vi.useRealTimers(); });

it("keeps missing checks explicit instead of presenting an empty queue as a completed check", async () => {
  const value = fakeContextValue({ adapters: fakeAdapters(), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  render(<AppContext.Provider value={value}><ReviewQueue /></AppContext.Provider>);
  await screen.findByText("Some checks have no saved result.");
  expect(screen.queryByText("No saved file or software alerts to review.")).toBeNull();
});

it.each([
  { gaps: ["A selected folder could not be read."], unevaluated: 0, hasFinding: false },
  { gaps: [], unevaluated: 1, hasFinding: false },
  { gaps: ["A selected folder could not be read."], unevaluated: 0, hasFinding: true },
  { gaps: [], unevaluated: 1, hasFinding: true },
])("keeps partial software coverage visible in the beginner queue: %j", async ({ gaps, unevaluated, hasFinding }) => {
  const advisories = new DemoAdvisories("node");
  const saved = await advisories.status();
  vi.spyOn(advisories, "status").mockResolvedValue({ ...saved, report: { ...saved.report!, gaps, unevaluated, findings: hasFinding ? saved.report!.findings : [] } });
  const value = fakeContextValue({ adapters: fakeAdapters({ advisories }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "evaluating", state: DEV_MACHINE, previous: null } });
  render(<AppContext.Provider value={value}><ReviewQueue /></AppContext.Provider>);
  await screen.findByRole("heading", { name: hasFinding ? "A software update needs review" : "Some software could not be checked" });
  expect(screen.getByText(hasFinding ? "Some software could not be checked. The review explains the next steps." : "The software check is incomplete. Open the review for the next steps.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Review software" })).toBeTruthy();
  expect(screen.queryByText("No saved file or software alerts to review.")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Review software" }));
  expect(value.router.navigate).toHaveBeenCalledWith({ name: "home", panel: "software" });
});

it.each([
  ["partial", 0, false, false],
  ["cancelled", 0, false, false],
  ["failed", 0, false, false],
  ["completed", 1, false, false],
  ["completed", 0, true, false],
  ["partial", 0, false, true],
] as const)("keeps incomplete file checks visible: %s, skipped=%s, limited=%s, detection=%s", async (status, skipped, limited, hasDetection) => {
  const protection = new DemoProtection(hasDetection ? "detected" : null);
  const saved = await protection.status();
  const lastScan = (await new DemoProtection("busy").status()).lastScan!;
  vi.spyOn(protection, "status").mockResolvedValue({ ...saved, lastScan: { ...lastScan, status, skipped, limited } });
  const value = fakeContextValue({ adapters: fakeAdapters({ protection }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "evaluating", state: DEV_MACHINE, previous: null } });
  render(<AppContext.Provider value={value}><ReviewQueue /></AppContext.Provider>);
  await screen.findByRole("heading", { name: hasDetection ? "A file needs your attention" : "Some files could not be checked" });
  expect(screen.getByText(hasDetection ? "Some files could not be checked. The review explains the next steps." : "The last file check is incomplete. Open the review for the next steps.")).toBeTruthy();
  expect(screen.queryByText("No saved file or software alerts to review.")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: hasDetection ? "Review file detections" : "Review file check" }));
  expect(value.router.navigate).toHaveBeenCalledWith({ name: "home", panel: "files" });
});

it.each([false, true])("keeps the first check focused while preserving saved file alerts=%s", async (hasAlert) => {
  const value = fakeContextValue({ adapters: fakeAdapters({ protection: new DemoProtection(hasAlert ? "detected" : "missing") }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "evaluating", state: DEV_MACHINE, previous: null } });
  render(<AppContext.Provider value={value}><ReviewQueue /></AppContext.Provider>);
  await act(async () => {});
  if (hasAlert) expect(screen.getByRole("heading", { name: "A file needs your attention" })).toBeTruthy();
  else expect(screen.queryByRole("heading", { name: "What needs your attention" })).toBeNull();
});

it("keeps unretained signature matches visible even without a saved incident during the first check", async () => {
  const protection = new DemoProtection("incident-capacity");
  const scan = vi.spyOn(protection, "scan");
  const value = fakeContextValue({ adapters: fakeAdapters({ protection }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "evaluating", state: DEV_MACHINE, previous: null } });
  render(<AppContext.Provider value={value}><ReviewQueue /></AppContext.Provider>);
  await screen.findByRole("heading", { name: "File matches could not be saved" });
  expect(screen.getByText(/1 signature match could not be saved because the file alert history is full/)).toBeTruthy();
  expect(screen.queryByText("No saved file or software alerts to review.")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Review file check" }));
  expect(value.router.navigate).toHaveBeenCalledWith({ name: "home", panel: "files" });
  expect(scan).not.toHaveBeenCalled();
});

it("retains the last unretained-match warning when a later status read fails", async () => {
  const protection = new DemoProtection("incident-capacity");
  let changed = () => {};
  vi.spyOn(protection, "subscribe").mockImplementation(listener => { changed = listener; return () => {}; });
  const status = vi.spyOn(protection, "status");
  const value = fakeContextValue({ adapters: fakeAdapters({ protection }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  render(<AppContext.Provider value={value}><ReviewQueue /></AppContext.Provider>);
  await screen.findByRole("heading", { name: "File matches could not be saved" });
  status.mockRejectedValue("storage_unavailable");
  act(() => changed());
  await screen.findByRole("heading", { name: "A saved file check needs review" });
  expect(screen.getByText(/1 signature match could not be saved.*This earlier result may be out of date/)).toBeTruthy();
  expect(screen.queryByText("No saved file or software alerts to review.")).toBeNull();
});

it.each([false, true])("keeps an earlier unretained match in Review when latest report is absent=%s", async absent => {
  const protection = new DemoProtection("historical-capacity");
  const saved = await protection.status();
  vi.spyOn(protection, "status").mockResolvedValue({ ...saved, lastScan: absent ? null : saved.lastScan });
  const scan = vi.spyOn(protection, "scan");
  const value = fakeContextValue({ adapters: fakeAdapters({ protection }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "evaluating", state: DEV_MACHINE, previous: null } });
  render(<AppContext.Provider value={value}><ReviewQueue /></AppContext.Provider>);
  await screen.findByRole("heading", { name: "File matches could not be saved" });
  expect(screen.getByText(/Earlier file check: 1 signature match could not be saved/)).toBeTruthy();
  expect(screen.queryByText("No saved file or software alerts to review.")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "View file check history" }));
  expect(value.router.navigate).toHaveBeenCalledWith({ name: "home", panel: "history" });
  expect(scan).not.toHaveBeenCalled();
});

it("shows local actions without mounting security news in the default view", async () => {
  const advisories = new DemoAdvisories("node", "current");
  const researchStatus = vi.spyOn(advisories, "researchStatus");
  const research = vi.spyOn(advisories, "research");
  const value = fakeContextValue({ adapters: fakeAdapters({ advisories, protection: new DemoProtection("detected") }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  render(<AppContext.Provider value={value}><ReviewQueue /></AppContext.Provider>);
  await screen.findByRole("heading", { name: "A software update needs review" });
  expect(screen.getByRole("heading", { name: "A file needs your attention" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Review software" })).toBeTruthy();
  expect(screen.queryByText("ExamplePackage maintainer reports a malicious release")).toBeNull();
  expect(researchStatus).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Security news" }).closest("details")?.open).toBe(false);
  fireEvent.click(screen.getByText("More checks and security news"));
  fireEvent.click(screen.getByRole("button", { name: "Security news" }));
  expect(value.router.navigate).toHaveBeenCalledWith({ name: "home", panel: "research" });
  expect(research).not.toHaveBeenCalled();
});

it("retains the detailed research view when an expert profile was chosen", async () => {
  const advisories = new DemoAdvisories("node", "current");
  const value = fakeContextValue({ adapters: fakeAdapters({ advisories }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null }, settings: { ...DEFAULT_SETTINGS, profile: { ...DEFAULT_SETTINGS.profile, technical: "high" } } });
  render(<AppContext.Provider value={value}><ReviewQueue /></AppContext.Provider>);
  await screen.findByText("ExamplePackage maintainer reports a malicious release");
  expect(screen.getByRole("heading", { name: "Node.js needs attention" })).toBeTruthy();
});

it.each([true, false])("preserves a clear malicious-software instruction when current=%s", async (current) => {
  const advisories = new DemoAdvisories("affected");
  const saved = await advisories.status();
  const report = saved.report!;
  vi.spyOn(advisories, "status").mockResolvedValue({ ...saved, report: { ...report, findings: report.findings.map(finding => ({ ...finding, current, sha256: "a".repeat(64), advisory: { ...finding.advisory, kind: "malicious_artifact" } })) } });
  const value = fakeContextValue({ adapters: fakeAdapters({ advisories }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  render(<AppContext.Provider value={value}><ReviewQueue /></AppContext.Provider>);
  await screen.findByRole("heading", { name: current ? "Malicious software was found" : "An earlier malware alert needs review" });
  expect(screen.getByText(current ? "Do not run this copy. Open the review for the next steps." : "If you still have that copy, do not run it until it has been checked again.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Review software" })).toBeTruthy();
});

it("keeps a saved malware alert visible without claiming the latest check confirmed it", async () => {
  const advisories = new DemoAdvisories("affected");
  const saved = await advisories.status();
  const report = saved.report!;
  vi.spyOn(advisories, "status").mockResolvedValue({ ...saved, lastError: "inventory_unavailable", report: { ...report, findings: report.findings.map(finding => ({ ...finding, advisory: { ...finding.advisory, kind: "malicious_artifact" } })) } });
  const value = fakeContextValue({ adapters: fakeAdapters({ advisories }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  render(<AppContext.Provider value={value}><ReviewQueue /></AppContext.Provider>);
  await screen.findByRole("heading", { name: "A saved malware alert needs review" });
  expect(screen.queryByRole("heading", { name: "Malicious software was found" })).toBeNull();
  expect(screen.getByText(/Do not run the affected copy. The latest check did not finish/)).toBeTruthy();
});

it("preserves a saved file warning after status becomes unavailable without claiming a fresh detection", async () => {
  const protection = new DemoProtection("detected");
  const saved = await protection.status();
  let changed = () => {};
  vi.spyOn(protection, "subscribe").mockImplementation(listener => { changed = listener; return () => {}; });
  vi.spyOn(protection, "status").mockResolvedValueOnce(saved).mockRejectedValue("storage_unavailable");
  const value = fakeContextValue({ adapters: fakeAdapters({ protection }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  render(<AppContext.Provider value={value}><ReviewQueue /></AppContext.Provider>);
  await screen.findByRole("heading", { name: "A file needs your attention" });
  await act(async () => { changed(); });
  await screen.findByRole("heading", { name: "A saved file alert needs review" });
  expect(screen.getByText("Do not open the affected file until it has been checked again. Saved file status could not be read.")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "A file needs your attention" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Review file detections" }));
  expect(value.router.navigate).toHaveBeenCalledWith({ name: "home", panel: "files" });
});

it("rejects a late old file reply after newer incident evidence arrives", async () => {
  const port = new DemoProtection("detected");
  const older = await port.status();
  const newer = { ...older, incidents: [] };
  let release!: (value: FileProtection) => void;
  let changed = () => {};
  vi.spyOn(port, "subscribe").mockImplementation(listener => { changed = listener; return () => {}; });
  vi.spyOn(port, "status").mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockResolvedValue(newer);
  const { result } = renderHook(() => useFileEvidence(port));
  await waitFor(() => expect(port.status).toHaveBeenCalledTimes(1));
  await act(async () => { changed(); });
  await act(async () => { release(older); });
  await waitFor(() => expect(port.status).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(result.current.value).toEqual(newer));
});

it("marks a missed read unavailable, ignores its late success and recovers on a new status event", async () => {
  vi.useFakeTimers();
  const port = new DemoProtection("detected");
  const saved = await port.status();
  let release!: (value: FileProtection) => void;
  let changed = () => {};
  vi.spyOn(port, "subscribe").mockImplementation(listener => { changed = listener; return () => {}; });
  vi.spyOn(port, "status").mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockResolvedValue(saved);
  const { result } = renderHook(() => useFileEvidence(port));
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(result.current.unavailable).toBe(true);
  await act(async () => { release(saved); });
  expect(result.current.value).toBeNull();
  expect(result.current.unavailable).toBe(true);
  await act(async () => { changed(); });
  expect(result.current.value).toEqual(saved);
  expect(result.current.unavailable).toBe(false);
});
