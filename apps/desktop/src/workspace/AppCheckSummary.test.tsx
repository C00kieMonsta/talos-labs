import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Evidence, RuleResult, RuleStatus, ScanReport } from "@talos/core";
import { DEV_MACHINE, SECTION_KEYS } from "@talos/core";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DEFAULT_SETTINGS } from "../settings";
import { AppCheckSummary, appCheckObservedAt, deriveAppCheckSummary } from "./AppCheckSummary";
import { ReviewQueue } from "./ReviewQueue";

afterEach(() => { cleanup(); vi.useRealTimers(); });

function number(key: string, value: number): Evidence {
  return { key, label: key, value: { kind: "number", value, unit: "count" } };
}

function boolean(key: string, value: boolean): Evidence {
  return { key, label: key, value: { kind: "bool", value } };
}

function appResult(status: RuleStatus, evidence: readonly Evidence[]): RuleResult {
  return { ruleId: "TL-MAC-035", status, evidence, unknownReason: status === "unknown" ? "indeterminate" : null, points: status === "fail" ? 4 : 0 };
}

function report(result?: RuleResult, collectedAt = "2026-10-28T12:00:00.000Z"): ScanReport {
  const sections = Object.fromEntries(SECTION_KEYS.map((key) => [key, { status: "ok" as const }])) as ScanReport["sections"];
  return {
    schemaVersion: 1,
    reportId: "app-check-review",
    scannedAt: "2026-10-28T12:01:00.000Z",
    collectedAt,
    coreVersion: "0.1.0",
    catalogVersion: "0.3.3",
    cisEdition: "test",
    platform: DEV_MACHINE.host,
    sections,
    score: { value: 90, grade: "good", deducted: 0, cappedByCritical: false, complete: true, counts: { pass: 1, fail: 0, review: 0, unknown: 0, not_applicable: 0 } },
    results: result === undefined ? [] : [result],
    findings: [],
  };
}

function renderSummary(input: { saved?: ScanReport | null; placement?: "active" | "complete" }) {
  const value = fakeContextValue({ adapters: fakeAdapters(), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: input.saved ?? null }, settings: { ...DEFAULT_SETTINGS, onboarded: true } });
  return { value, ...render(<AppContext.Provider value={value}><AppCheckSummary report={input.saved ?? null} placement={input.placement ?? "active"} /></AppContext.Provider>) };
}

const completeEvidence = [number("bundleCount", 12), number("checkedCount", 12), number("quarantineCheckedCount", 12), boolean("inventoryComplete", true)];

it("shows only neutral counts, scope and observation time for an active saved app result", () => {
  const result = appResult("fail", [
    ...completeEvidence,
    { key: "bundlePath", label: "App", value: { kind: "path", value: "/Applications/PrivateApp.app" } },
    { key: "signature", label: "Signature", value: { kind: "enum", value: "unsigned" } },
  ]);
  const { container, value } = renderSummary({ saved: report(result) });
  const card = container.querySelector('[data-kind="app-signatures"]');
  expect(card).toBeTruthy();
  expect(card?.textContent).toContain("at least one app with no code signature and no download mark");
  expect(card?.textContent).toContain("Signatures read for 12 of 12 listed apps");
  expect(card?.textContent).toContain("Download marks read for 12 of 12 listed apps");
  expect(card?.textContent).toContain("Saved observation from");
  expect(card?.textContent).not.toContain("PrivateApp");
  expect(card?.textContent).not.toContain("/Applications/PrivateApp.app");
  expect(card?.textContent).toContain("does not assess malware");
  fireEvent.click(screen.getByRole("button", { name: "See app check details" }));
  expect(value.router.navigate).toHaveBeenCalledWith({ name: "finding", ruleId: "TL-MAC-035" });
  expect(value.scan.start).not.toHaveBeenCalled();
  expect(value.adapters.createExplainer).not.toHaveBeenCalled();
});

it.each(["unknown", "review"] as const)("keeps %s statuses visible without claiming malware", (status) => {
  renderSummary({ saved: report(appResult(status, [number("bundleCount", 8), number("checkedCount", 4)])) });
  expect(screen.getByRole("heading", { name: status === "unknown" ? "Could not check all apps" : "App check found something to review" })).toBeTruthy();
  expect(screen.getByText(/does not cover every app|does not show that an app is malware/)).toBeTruthy();
});

it("treats pass with absent or impossible coverage as incomplete, never as a complete pass", () => {
  const partial = report(appResult("pass", [number("bundleCount", 5), number("checkedCount", 5)]));
  expect(deriveAppCheckSummary(partial).kind).toBe("active");
  expect(deriveAppCheckSummary(report(appResult("pass", [number("bundleCount", 5), number("checkedCount", 6), number("quarantineCheckedCount", 5)]))).kind).toBe("active");
  const missingInventory = report(appResult("pass", completeEvidence.filter((item) => item.key !== "inventoryComplete")));
  const limitedInventory = report(appResult("pass", [...completeEvidence.filter((item) => item.key !== "inventoryComplete"), boolean("inventoryComplete", false)]));
  expect(deriveAppCheckSummary(missingInventory).kind).toBe("active");
  expect(deriveAppCheckSummary(limitedInventory).kind).toBe("active");
  const limitedText = renderSummary({ saved: limitedInventory }).container.textContent;
  expect(limitedText).toContain("Listed app counts are lower bounds");
  expect(limitedText).toContain("12 listed apps");
  const { container } = renderSummary({ saved: partial });
  expect(container.querySelector('[data-kind="app-signatures"]')?.textContent).toContain("Some apps could not be fully checked");
});

it("rejects malformed quarantine coverage even when the inventory is empty", () => {
  const emptyInventory = [number("bundleCount", 0), number("checkedCount", 0), boolean("inventoryComplete", true)];
  expect(deriveAppCheckSummary(report(appResult("pass", emptyInventory))).kind).toBe("complete");
  expect(deriveAppCheckSummary(report(appResult("pass", [...emptyInventory, number("quarantineCheckedCount", 0)]))).kind).toBe("complete");
  for (const quarantine of [number("quarantineCheckedCount", 1), number("quarantineCheckedCount", -1), { key: "quarantineCheckedCount", label: "bad", value: { kind: "text" as const, value: "unknown" } }]) {
    expect(deriveAppCheckSummary(report(appResult("pass", [...emptyInventory, quarantine]))).kind).toBe("active");
  }
  expect(deriveAppCheckSummary(report(appResult("pass", [...emptyInventory, number("quarantineCheckedCount", 0), { key: "quarantineCheckedCount", label: "bad", value: { kind: "text" as const, value: "unknown" } }]))).kind).toBe("active");
  expect(deriveAppCheckSummary(report(appResult("pass", [number("bundleCount", 1_000_001), number("checkedCount", 1_000_001), number("quarantineCheckedCount", 1_000_001), boolean("inventoryComplete", true)]))).kind).toBe("active");
});

it("keeps a complete pass out of the active queue and offers the details link only in the collapsed placement", () => {
  const saved = report(appResult("pass", completeEvidence));
  expect(renderSummary({ saved, placement: "active" }).container.firstChild).toBeNull();
  cleanup();
  renderSummary({ saved, placement: "complete" });
  expect(screen.getByRole("button", { name: "Review app check" })).toBeTruthy();
  expect(screen.getByText(/Saved observation from/)).toBeTruthy();
});

it("shows missing saved evidence truthfully and validates observation timestamps", () => {
  expect(deriveAppCheckSummary(null).kind).toBe("missing");
  const { container, value } = renderSummary({ saved: null });
  expect(container.textContent).toContain("No saved app check");
  expect(container.textContent).toContain("Run a Mac check to collect an app signature result.");
  expect(container.textContent).toContain("Observation time unavailable");
  fireEvent.click(screen.getByRole("button", { name: "See app check details" }));
  expect(value.router.navigate).toHaveBeenCalledWith({ name: "finding", ruleId: "TL-MAC-035" });
  expect(value.scan.start).not.toHaveBeenCalled();
  expect(appCheckObservedAt("not-a-time", Date.parse("2026-10-29T00:00:00.000Z"))).toBe("Observation time unavailable");
  expect(appCheckObservedAt("2026-10-30T00:00:00.000Z", Date.parse("2026-10-29T00:00:00.000Z"))).toBe("Observation time unavailable");
  expect(appCheckObservedAt("2026-10-28T12:00:00.000Z", Number.NaN)).toBe("Observation time unavailable");
});

it("wires incomplete app evidence into the beginner queue and complete evidence under More checks", async () => {
  const saved = report(appResult("pass", completeEvidence));
  const value = fakeContextValue({ adapters: fakeAdapters(), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: saved }, settings: { ...DEFAULT_SETTINGS, onboarded: true } });
  const { container } = render(<AppContext.Provider value={value}><ReviewQueue /></AppContext.Provider>);
  await screen.findByText("Some checks have no saved result.");
  expect(container.querySelector('[data-kind="app-signatures"]')).toBeNull();
  expect(container.querySelector(".workspace-more-checks")?.hasAttribute("open")).toBe(false);
  fireEvent.click(screen.getByText("More checks and security news"));
  fireEvent.click(screen.getByRole("button", { name: "Review app check" }));
  expect(value.router.navigate).toHaveBeenCalledWith({ name: "finding", ruleId: "TL-MAC-035" });
  expect(value.scan.start).not.toHaveBeenCalled();
});
