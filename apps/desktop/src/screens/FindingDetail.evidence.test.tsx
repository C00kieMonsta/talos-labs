import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MACOS_CATALOG, type ScanReport } from "@talos/core";
import { AppContext } from "../app/context";
import { stubGate } from "../app/gate.testing";
import { fakeAdapters, fakeContextValue, fakeFinding, fakeReport } from "../app/testing";
import { DEFAULT_SETTINGS } from "../settings";
import { EXPLANATION_LEAD, FindingDetail } from "./FindingDetail";
import { WATCH_LABEL } from "../components/FixCard";

afterEach(cleanup);

function draw(report: ScanReport | null) {
  const value = fakeContextValue({ adapters: fakeAdapters(), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: report }, settings: { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, aiEnabled: false } } });
  const start = vi.spyOn(value.scan, "start");
  render(<AppContext.Provider value={value}><FindingDetail ruleId="TL-MAC-035" /></AppContext.Provider>);
  return { value, start };
}

it.each([null, fakeReport([])])("does not turn a catalog entry without a saved observation into a pass", report => {
  const { value, start } = draw(report);
  expect(screen.getByRole("heading", { name: "No saved result for this check" })).toBeTruthy();
  expect(screen.getByText("Couldn't check")).toBeTruthy();
  expect(screen.queryByText("Passed")).toBeNull();
  expect(screen.queryByText(/This check passed/)).toBeNull();
  expect(screen.queryByRole("heading", { name: "How to fix it" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Check this item again" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open Mac check" }));
  expect(value.router.navigate).toHaveBeenCalledWith({ name: "home", panel: "review" });
  expect(start).not.toHaveBeenCalled();
  expect(value.adapters.createExplainer).not.toHaveBeenCalled();
});

it("retains a recorded passing observation and its numeric evidence", () => {
  const rule = MACOS_CATALOG.rules.find(item => item.id === "TL-MAC-035")!;
  const report = fakeReport([]);
  draw({ ...report, results: [{ ruleId: rule.id, status: "pass", unknownReason: null, points: 0, evidence: [...["bundleCount", "checkedCount", "quarantineCheckedCount"].map(key => ({ key, label: key, value: { kind: "number" as const, value: 12, unit: "count" as const } })), { key: "inventoryComplete", label: "App inventory was complete", value: { kind: "bool", value: true } }] }] });
  expect(screen.getByRole("heading", { name: rule.title })).toBeTruthy();
  expect(screen.getByText("Passed")).toBeTruthy();
  expect(screen.getAllByRole("cell", { name: "12" })).toHaveLength(3);
  expect(screen.queryByText("No saved result for this check")).toBeNull();
  expect(screen.getByText(/Saved observation from/)).toBeTruthy();
});

it("keeps old app passes without coverage unknown and offers a full Mac check", () => {
  const report = fakeReport([], ["TL-MAC-035"]);
  const { value, start } = draw(report);
  expect(screen.getByRole("heading", { name: /^Couldn't check whether/ })).toBeTruthy();
  expect(screen.queryByText("Passed")).toBeNull();
  expect(screen.queryByRole("button", { name: "Check this item again" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open Mac check" }));
  expect(value.router.navigate).toHaveBeenCalledWith({ name: "home", panel: "review" });
  expect(start).not.toHaveBeenCalled();
});

it("uses current app copy and never offers a settings poll as an app rescan", () => {
  const base = fakeFinding({ ruleId: "TL-MAC-035", status: "fail", headline: "Old launch-history claim", explanation: "This app was never checked by Gatekeeper." });
  const old = { ...base, fix: { ...base.fix, apply: { kind: "manual" as const, watch: ["platformIntegrity" as const], watchEvery: 5, reveal: null } } };
  const { value } = draw(fakeReport([old]));
  expect(screen.queryByText("Old launch-history claim")).toBeNull();
  expect(screen.queryByText("This app was never checked by Gatekeeper.")).toBeNull();
  expect(screen.queryByRole("button", { name: WATCH_LABEL })).toBeNull();
  expect(screen.queryByRole("button", { name: "Check this item again" })).toBeNull();
  expect(screen.getByRole("heading", { name: "Refresh the app check" })).toBeTruthy();
  expect(value.scan.startWatch).not.toHaveBeenCalled();
});

it("keeps an unknown result and its reason when the separate findings list lacks the row", () => {
  const report = fakeReport([]);
  draw({ ...report, results: [{ ruleId: "TL-MAC-035", status: "unknown", unknownReason: "permission_denied", points: 0, evidence: [] }] });
  expect(screen.getByRole("heading", { name: /^Couldn't check whether/ })).toBeTruthy();
  expect(screen.getByText("Permission was denied")).toBeTruthy();
  expect(screen.queryByText("Passed")).toBeNull();
});

it("describes a partial app inventory as observed evidence with lower-bound counts", () => {
  const report = fakeReport([]);
  draw({ ...report, results: [{ ruleId: "TL-MAC-035", status: "unknown", unknownReason: "indeterminate", points: 0, evidence: [
    { key: "bundleCount", label: "Apps listed", value: { kind: "number", value: 12, unit: "count" } },
    { key: "checkedCount", label: "Signatures read", value: { kind: "number", value: 12, unit: "count" } },
    { key: "quarantineCheckedCount", label: "Download marks read", value: { kind: "number", value: 12, unit: "count" } },
    { key: "inventoryComplete", label: "Inventory complete", value: { kind: "bool", value: false } },
  ] }] });
  expect(screen.getByText(/The listed app count is a lower bound/)).toBeTruthy();
  expect(screen.getByText("This saved check has incomplete coverage. The text below says what it looks for.")).toBeTruthy();
  expect(screen.queryByText(EXPLANATION_LEAD.unknown!)).toBeNull();
});
