import { describe, expect, it } from "vitest";
import { evaluate, HARDENED, DEV_MACHINE, MACOS_CATALOG } from "@talos/core";
import type { ScanReport, WatchState } from "@talos/core";
import { DemoProtection, EMPTY_PROTECTION } from "../protection/port";
import { DemoAdvisories } from "../advisories/port";
import { buildAssistantBriefing, coverageLabel, evidenceTime } from "./assistant-briefing";
import type { BriefingEvidence } from "./assistant-briefing";
import { fakeWatchState } from "../app/testing";

const NOW = Date.parse("2026-10-29T10:00:00.000Z");
const AT = "2026-10-29T09:00:00.000Z";
function report(state = HARDENED): ScanReport {
  const result = evaluate(state, MACOS_CATALOG, { now: AT, os: "macos" });
  return { ...result, collectedAt: AT };
}
function evidence(overrides: Partial<BriefingEvidence> = {}): BriefingEvidence {
  return { report: report(), checking: false, checkFailed: false, accepted: [], files: EMPTY_PROTECTION, filesUnavailable: false,
    software: null, softwareUnavailable: false, watch: null, watchLicensed: true, now: NOW, ...overrides };
}
function watch(overrides: Partial<WatchState> = {}): WatchState { return fakeWatchState({ enabled: true, licensed: true, lastCheckAt: AT, ...overrides }); }

describe("security briefing evidence", () => {
  it("keeps missing, unknown, incomplete and off coverage separate from current evidence", () => {
    const value = buildAssistantBriefing(evidence({ report: null, files: EMPTY_PROTECTION, software: null, watch: watch({ enabled: false }) }));
    expect(value.coverage.map(c => [c.source, c.state])).toEqual([["settings", "not_checked"], ["files", "not_checked"], ["software", "checking"], ["watch", "off"]]);
    expect(value.summary).not.toMatch(/safe|protected|clean/i);
    expect(value.coverage[0]?.observedAt).toBeNull();
  });

  it.each([null, "invalid", "2027-10-29T10:00:00Z", "1960-01-01T00:00:00Z"])("does not treat invalid or future evidence as current: %s", value => {
    expect(evidenceTime(value, NOW)).toBeNull();
    const settings = { ...report(), collectedAt: value ?? "" };
    expect(buildAssistantBriefing(evidence({ report: settings })).coverage[0]?.state).not.toBe("current");
  });

  it("dates evidence from collection rather than report evaluation", () => {
    const old = { ...report(), collectedAt: "2026-10-20T09:00:00Z", scannedAt: AT };
    const value = buildAssistantBriefing(evidence({ report: old }));
    expect(value.coverage[0]?.state).toBe("stale");
    expect(value.coverage[0]?.observedAt).toBe("2026-10-20T09:00:00.000Z");
  });

  it("keeps earlier findings visible while checking and after a failed refresh", () => {
    const checking = buildAssistantBriefing(evidence({ report: report(DEV_MACHINE), checking: true }));
    expect(checking.title).toBe("Building your security picture");
    expect(checking.suggestions.find(s => s.id === "TL-MAC-001")?.reason).toContain("Earlier settings evidence");
    const failed = buildAssistantBriefing(evidence({ report: report(DEV_MACHINE), checkFailed: true }));
    expect(failed.coverage[0]?.state).toBe("unavailable");
    expect(failed.suggestions.find(s => s.id === "TL-MAC-001")?.reason).toContain("latest check did not finish");
  });

  it("does not repeatedly propose a setting the person accepted", () => {
    const saved = report(DEV_MACHINE);
    const accepted = saved.findings.filter(f => f.status === "fail").map(f => f.ruleId);
    const value = buildAssistantBriefing(evidence({ report: saved, accepted }));
    expect(value.suggestions.every(s => !accepted.includes(s.id as typeof accepted[number]))).toBe(true);
  });

  it("puts saved file detections before lower priority settings and counts only pending incidents", async () => {
    const files = await new DemoProtection("detected").status();
    const value = buildAssistantBriefing(evidence({ report: report(DEV_MACHINE), files }));
    expect(value.suggestions[0]?.route).toEqual({ name: "home", panel: "files" });
    const resolved = { ...files, incidents: files.incidents.map(i => ({ ...i, state: "restored" as const })) };
    expect(buildAssistantBriefing(evidence({ files: resolved })).suggestions.some(s => s.id === "files")).toBe(false);
  });

  it("keeps unretained file matches actionable even when no incident was saved", async () => {
    const files = await new DemoProtection("incident-capacity").status();
    const value = buildAssistantBriefing(evidence({ files }));
    expect(value.suggestions[0]?.id).toBe("files");
    expect(value.suggestions[0]?.reason).toContain("could not be retained");
    expect(value.coverage.find(c => c.source === "files")?.state).toBe("attention");
  });

  it("retains earlier software leads when its latest status is unavailable", async () => {
    const software = await new DemoAdvisories("node").status();
    const value = buildAssistantBriefing(evidence({ software, softwareUnavailable: true }));
    expect(value.coverage.find(c => c.source === "software")?.state).toBe("unavailable");
    expect(value.suggestions.find(s => s.id === "software")?.reason).toContain("latest check did not finish");
  });

  it("does not infer complete file coverage from a completed scan with skipped files", async () => {
    const files = await new DemoProtection("busy").status();
    expect(files.lastScan).not.toBeNull();
    const value = buildAssistantBriefing(evidence({ files: { ...files, busy: false, lastScan: { ...files.lastScan!, status: "completed", skipped: 1, limited: false } } }));
    expect(value.coverage.find(c => c.source === "files")?.state).toBe("partial");
  });

  it("does not infer current watch observations from a calm rating with no valid time", () => {
    const value = buildAssistantBriefing(evidence({ watch: watch({ lastCheckAt: "invalid", rating: "calm", unavailable: [] }) }));
    expect(value.coverage.find(c => c.source === "watch")?.state).toBe("unavailable");
  });

  it("keeps paused, unlicensed and incomplete watch states explicit", () => {
    const paused = buildAssistantBriefing(evidence({ watch: watch({ pausedUntil: "2026-10-29T11:00:00Z" }) }));
    expect(paused.coverage.find(c => c.source === "watch")?.state).toBe("off");
    const locked = buildAssistantBriefing(evidence({ watch: watch(), watchLicensed: false }));
    expect(locked.coverage.find(c => c.source === "watch")?.state).toBe("unavailable");
    const partial = buildAssistantBriefing(evidence({ watch: watch({ unavailable: [{ probeId: "probe.listeners", reason: "permission_denied" }] }) }));
    expect(partial.coverage.find(c => c.source === "watch")?.state).toBe("partial");
  });

  it("builds only closed coverage states and aggregate counts for the dedicated model task", async () => {
    const privateText = "PRIVATE_EMAIL_SUBJECT_and_secret_path";
    const files = await new DemoProtection("detected").status();
    const software = await new DemoAdvisories("node").status();
    const value = buildAssistantBriefing(evidence({ report: { ...report(DEV_MACHINE), reportId: privateText },
      files: { ...files, incidents: files.incidents.map(i => ({ ...i, original: privateText, name: privateText, signature: privateText })) },
      software: { ...software, roots: [privateText], report: { ...software.report!, gaps: [privateText], findings: software.report!.findings.map(f => ({ ...f, asset: { ...f.asset, path: privateText }, advisory: { ...f.advisory, title: privateText, source: privateText } })) } } }));
    expect(JSON.stringify(value.modelInput)).not.toContain(privateText);
    expect(value.modelInput.observations.map(row => row.source)).toEqual(["settings", "files", "software", "watch"]);
    expect(value.modelInput.observations.find(row => row.source === "files")).toMatchObject({ counts: { pendingAlerts: expect.any(Number), unretainedMatches: 0 } });
    expect(value.modelInput.observations.find(row => row.source === "software")).toMatchObject({ counts: { advisoryMatches: expect.any(Number) } });
    expect(value.suggestions.length).toBeLessThanOrEqual(3);
    expect(JSON.stringify(value.modelInput).length).toBeLessThan(1_000);
  });

  it("uses null rather than zero when a source has no saved observation and keys accepted IDs locally", () => {
    const saved = report(DEV_MACHINE);
    const failures = saved.findings.filter(f => f.status === "fail").map(f => f.ruleId);
    const first = buildAssistantBriefing(evidence({ report: saved, accepted: failures.slice(0, 1), files: null, software: null, watch: null }));
    const second = buildAssistantBriefing(evidence({ report: saved, accepted: failures.slice(1, 2), files: null, software: null, watch: null }));
    expect(first.modelInput.observations.find(row => row.source === "files")).toMatchObject({ counts: { pendingAlerts: null, unretainedMatches: null } });
    expect(first.modelInput.observations.find(row => row.source === "software")).toMatchObject({ counts: { advisoryMatches: null } });
    expect(first.modelInput.observations.find(row => row.source === "watch")).toMatchObject({ counts: { observedChanges: null, unavailableProbes: null } });
    expect(first.key).not.toBe(second.key);
  });

  it("keeps coverage vocabulary closed and readable", () => {
    expect(coverageLabel("not_checked")).toBe("Not checked");
    expect(coverageLabel("partial")).toBe("Partial coverage");
  });
});
