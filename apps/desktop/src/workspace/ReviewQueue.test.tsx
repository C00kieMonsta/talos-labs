import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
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

it.each([false, true])("keeps the first check focused while preserving saved file alerts=%s", async (hasAlert) => {
  const value = fakeContextValue({ adapters: fakeAdapters({ protection: new DemoProtection(hasAlert ? "detected" : "missing") }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "evaluating", state: DEV_MACHINE, previous: null } });
  render(<AppContext.Provider value={value}><ReviewQueue /></AppContext.Provider>);
  await act(async () => {});
  if (hasAlert) expect(screen.getByRole("heading", { name: "A file needs your attention" })).toBeTruthy();
  else expect(screen.queryByRole("heading", { name: "What needs your attention" })).toBeNull();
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

it("rejects a late old file reply after newer incident evidence arrives", async () => {
  const port = new DemoProtection("detected");
  const older = await port.status();
  const newer = { ...older, incidents: [] };
  let release!: (value: FileProtection) => void;
  let changed = () => {};
  vi.spyOn(port, "subscribe").mockImplementation(listener => { changed = listener; return () => {}; });
  vi.spyOn(port, "status").mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockResolvedValue(newer);
  const { result } = renderHook(() => useFileEvidence(port));
  await act(async () => {});
  await act(async () => { changed(); });
  expect(result.current.value).toEqual(newer);
  await act(async () => { release(older); });
  expect(result.current.value?.incidents).toHaveLength(0);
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
