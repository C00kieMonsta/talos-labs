import { describe, expect, it } from "vitest";
import { buildSecurityTimeline } from "../../src/journal/security-timeline";
import { parseJournalEntry } from "../../src/journal/parse";
import { buildScope } from "../../src/journal/scope";
import type { JournalEntry } from "../../src/journal/types";
import { MACOS_CATALOG } from "../../src/rules/macos/index";

const now = new Date("2026-10-27T12:00:00.000Z");
const stamp = "2026-10-27T11:00:00.000Z";
const entry = (event: Record<string, unknown>, at = stamp): JournalEntry => ({ v: 1, at, ...event }) as JournalEntry;

describe("security timeline", () => {
  it("projects closed security activities and rejects malformed or identifying payloads", () => {
    const parsed = parseJournalEntry({ v: 1, at: stamp, kind: "security_activity", activity: "detection_recorded", source: "file_scan", outcome: "detected", scope: "downloads", detections: 1, subjectId: "0123456789abcdef0123456789abcdef", testFile: false }, MACOS_CATALOG);
    expect(parsed?.kind).toBe("security_activity");
    expect(parseJournalEntry({ v: 1, at: stamp, kind: "security_activity", activity: "scan_completed", source: "file_scan", outcome: "completed", fileName: "secret.dmg" }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ v: 1, at: stamp, kind: "security_activity", activity: "scan_completed", source: "file_scan", outcome: "completed", subjectId: "0123456789abcdef0123456789abcdef" }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ v: 1, at: stamp, kind: "security_activity", activity: "scan_completed", source: "file_scan", outcome: "completed", itemsChecked: 4_294_967_296 }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ v: 1, at: stamp, kind: "security_activity", activity: "scan_completed", source: "file_scan", outcome: "completed", testFile: false }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ v: 1, at: stamp, kind: "security_activity", activity: "detection_recorded", source: "file_scan", outcome: "detected", subjectId: "0123456789abcdef0123456789abcdef", testFile: false }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ v: 1, at: stamp, kind: "security_activity", activity: "detection_recorded", source: "file_scan", outcome: "detected", detections: 1, testFile: true }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ v: 1, at: stamp, kind: "security_activity", activity: "detection_recorded", source: "file_monitor", outcome: "detected", detections: 1, subjectId: "0123456789abcdef0123456789abcdef", testFile: false }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ v: 1, at: stamp, kind: "security_activity", activity: "item_moved_aside", source: "file_scan", outcome: "failed", subjectId: "0123456789abcdef0123456789abcdef" }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ v: 1, at: stamp, kind: "security_activity", activity: "software_update_recorded", source: "software_inventory", outcome: "succeeded" }, MACOS_CATALOG)).toBeNull();
  });

  it("matches native cross-field validity rules for each activity", () => {
    const base = { v: 1, at: stamp, kind: "security_activity" };
    const valid = [
      { activity: "scan_completed", source: "file_scan", outcome: "partial" },
      { activity: "detection_recorded", source: "file_scan", outcome: "detected", detections: 1, subjectId: "0123456789abcdef0123456789abcdef", testFile: false },
      { activity: "item_moved_aside", source: "file_scan", outcome: "succeeded", subjectId: "0123456789abcdef0123456789abcdef" },
      { activity: "item_restored", source: "file_scan", outcome: "partial", subjectId: "0123456789abcdef0123456789abcdef" },
      { activity: "process_response_recorded", source: "file_monitor", outcome: "failed", subjectId: "0123456789abcdef0123456789abcdef" },
      { activity: "software_check_completed", source: "software_inventory", outcome: "cancelled" },
      { activity: "software_update_recorded", source: "software_update", outcome: "succeeded" },
      { activity: "software_research_completed", source: "advisory_research", outcome: "failed" },
    ];
    for (const event of valid) expect(parseJournalEntry({ ...base, ...event }, MACOS_CATALOG)).not.toBeNull();
  });

  it("sorts newest first, omits future and noise entries, and uses fixed copy", () => {
    const rows = buildSecurityTimeline([
      entry({ kind: "checkup_finished", durationMs: 10, cancelled: false, sections: [{ key: "firewall", ok: true }] }, "2026-10-27T10:00:00.000Z"),
      entry({ kind: "security_activity", activity: "software_check_completed", source: "software_inventory", outcome: "partial", itemsChecked: 6, skipped: 2 }, "2026-10-27T11:30:00.000Z"),
      entry({ kind: "app_opened", how: "launch", hidden: false }, "2026-10-27T11:45:00.000Z"),
      entry({ kind: "security_activity", activity: "detection_recorded", source: "file_scan", outcome: "detected", detections: 1, testFile: false, subjectId: "0123456789abcdef0123456789abcdef" }, "2026-10-27T12:01:00.000Z"),
      entry({ kind: "security_activity", activity: "detection_recorded", source: "file_monitor", outcome: "detected" }, "2026-02-31T11:00:00.000Z"),
    ], { now });
    expect(rows.map((row) => row.title)).toEqual(["Software check incomplete", "Checkup completed"]);
    expect(rows[0]).toMatchObject({ source: "software", severity: "notice", coverage: "partial", summary: "Talos recorded an incomplete operation. 6 items checked. 2 items skipped." });
    expect(rows.at(0)?.id).toMatch(/^journal:v2:/);
  });

  it("keeps canonical IDs stable across prefix rotation and distinct for changed same-time payloads", () => {
    const completed = entry({ kind: "security_activity", activity: "scan_completed", source: "file_scan", outcome: "completed", scope: "downloads" });
    const failed = entry({ kind: "security_activity", activity: "scan_completed", source: "file_scan", outcome: "failed", scope: "downloads" });
    const prefix = entry({ kind: "checkup_finished", durationMs: 10, cancelled: false, sections: [{ key: "firewall", ok: true }] }, "2026-10-27T10:00:00.000Z");
    const original = buildSecurityTimeline([prefix, completed], { now });
    const rotated = buildSecurityTimeline([completed], { now });
    const sameTimeDifferentPayloads = buildSecurityTimeline([completed, failed], { now });
    expect(original.find(row => row.title === "File scan completed")?.id).toBe(rotated[0]?.id);
    const completeRow = sameTimeDifferentPayloads.find(row => row.title === "File scan completed");
    const failedRow = sameTimeDifferentPayloads.find(row => row.title === "File scan failed");
    expect(completeRow?.id).not.toBe(failedRow?.id);
    expect(completeRow?.id).toMatch(/^journal:v2:/);
  });

  it("uses only its fixed projection in the citation ID and suffixes identical projections", () => {
    const row = entry({ kind: "security_activity", activity: "scan_completed", source: "file_scan", outcome: "completed", privatePath: "/Users/private/secret" });
    const rows = buildSecurityTimeline([row, row], { now });
    expect(rows[0]?.id).not.toBe(rows[1]?.id);
    expect(rows.every(({ id }) => !id.includes("private") && !id.includes("secret"))).toBe(true);
    const baseIds = rows.map(({ id }) => id.replace(/:\d+$/u, ""));
    const suffixes = rows.map(({ id }) => id.slice(id.lastIndexOf(":") + 1)).sort();
    expect(new Set(baseIds).size).toBe(1);
    expect(suffixes).toEqual(["0", "1"]);
  });

  it("links only explicit shared identifiers, never nearby events", () => {
    const rows = buildSecurityTimeline([
      entry({ kind: "watch_signal", signalId: "signal.persistence", action: "not_mine" }, "2026-10-27T11:00:00.000Z"),
      entry({ kind: "watch_investigation", roundId: "012345abcdef", signalId: "signal.listener", judge: "answered", modelChosen: [], appChosen: [], rating: "act_now" }, "2026-10-27T11:00:01.000Z"),
      entry({ kind: "security_activity", activity: "detection_recorded", source: "file_scan", outcome: "detected", detections: 1, testFile: false, subjectId: "0123456789abcdef0123456789abcdef" }, "2026-10-27T11:00:02.000Z"),
    ], { now });
    expect(rows.at(0)?.evidenceRefs).toEqual(["subject:0123456789abcdef0123456789abcdef"]);
    expect(rows.at(1)?.evidenceRefs).toEqual(["signal:signal.listener", "round:012345abcdef"]);
    expect(rows.at(2)?.evidenceRefs).toEqual(["signal:signal.persistence"]);
    expect(rows.at(0)?.evidenceRefs).not.toContain("signal:signal.listener");
  });

  it("labels EICAR test detections as tests", () => {
    const [row] = buildSecurityTimeline([
      entry({ kind: "security_activity", activity: "detection_recorded", source: "file_scan", outcome: "detected", detections: 1, subjectId: "0123456789abcdef0123456789abcdef", testFile: true }),
    ], { now });
    expect(row).toMatchObject({ title: "Test file detected", summary: "A security test file was detected. 1 detection." });
  });

  it("does not label a failed research run or interrupted response as completed", () => {
    const rows = buildSecurityTimeline([
      entry({ kind: "security_activity", activity: "software_research_completed", source: "advisory_research", outcome: "failed" }),
      entry({ kind: "security_activity", activity: "scan_completed", source: "file_scan", outcome: "cancelled" }),
      entry({ kind: "security_activity", activity: "item_restored", source: "file_scan", outcome: "partial", subjectId: "a".repeat(32) }),
    ], { now });
    expect(rows.map(row => row.title)).toEqual(["File restore incomplete", "File scan stopped", "Software research failed"]);
    expect(rows.every(row => row.coverage !== "complete")).toBe(true);
  });

  it("treats skipped watch probes as incomplete coverage", () => {
    const [row] = buildSecurityTimeline([entry({
      kind: "watch_cycle", index: 1, trigger: "timer", durationMs: 100,
      probes: { same: [], changed: ["probe.firewall"], unavailable: [], skipped: ["probe.library_apps"], derived: [] },
      signalsChanged: 1, rating: "keep_an_eye", floor: "calm", ceiling: "act_now", judge: "not_called", notified: false,
    })], { now });
    expect(row).toMatchObject({ title: "Security check found changes", coverage: "partial" });
  });

  it("shows unrun batch commands and unknown check results", () => {
    const rows = buildSecurityTimeline([
      entry({ kind: "batch_applied", items: [{ id: "TL-MAC-001", status: "not_run" }], admin: 0, backend: "user", durationMs: 1 }),
      entry({ kind: "report_saved", why: "landing", score: null, counts: { pass: 0, fail: 0, review: 0, unknown: 3, not_applicable: 0 }, rules: [], fixed: [], appeared: [] }, "2026-10-27T10:00:00.000Z"),
    ], { now });
    expect(rows[0]).toMatchObject({ title: "Security commands did not run", summary: "Commands completed: 0; failed: 0; not run: 1. A recheck is needed to verify the settings." });
    expect(rows[1]?.summary).toContain("3 unknown");
    expect(rows[1]?.coverage).toBe("partial");
  });

  it("handles invalid clocks and clamps the result limit", () => {
    const rows = [entry({ kind: "security_activity", activity: "scan_completed", source: "file_scan", outcome: "completed" })];
    expect(buildSecurityTimeline(rows, { now: new Date(Number.NaN) })).toEqual([]);
    expect(buildSecurityTimeline(rows, { now, limit: 0 })).toEqual([]);
  });

  it("names the recorded file scope rather than suggesting the whole Mac was checked", () => {
    const [row] = buildSecurityTimeline([
      entry({ kind: "security_activity", activity: "scan_completed", source: "file_scan", outcome: "completed", scope: "downloads", itemsChecked: 1, detections: 0 }),
    ], { now });
    expect(row?.summary).toBe("Talos recorded a completed check. 1 item checked. 0 detections. Scope: Downloads.");
  });

  it("raises check severity when the recorded result includes detections", () => {
    const rows = buildSecurityTimeline([
      entry({ kind: "security_activity", activity: "scan_completed", source: "file_scan", outcome: "completed", detections: 1 }),
      entry({ kind: "security_activity", activity: "software_check_completed", source: "software_inventory", outcome: "completed", detections: 2 }),
    ], { now });

    expect(rows.map(({ severity }) => severity)).toEqual(["warning", "warning"]);
    expect(rows.map(({ summary }) => summary)).toEqual([
      "Talos recorded a completed check. 2 detections.",
      "Talos recorded a completed check. 1 detection.",
    ]);
  });

  it("keeps local security activity out of model scope", () => {
    const localOnly = entry({ kind: "security_activity", activity: "detection_recorded", source: "file_scan", outcome: "detected", detections: 1, subjectId: "0123456789abcdef0123456789abcdef", testFile: false });
    expect(buildScope([localOnly], null, now)).toEqual(buildScope([], null, now));
  });

  it("excludes day markers created only for local security activity from model scope", () => {
    const marker: JournalEntry = { v: 1, at: stamp, kind: "day_started", date: "2026-10-27" };
    const localOnly = entry({ kind: "security_activity", activity: "detection_recorded", source: "file_scan", outcome: "detected", detections: 1, subjectId: "0123456789abcdef0123456789abcdef", testFile: false });
    expect(buildScope([marker, localOnly], null, now)).toEqual(buildScope([], null, now));

    const regular: JournalEntry = { v: 1, at: "2026-10-27T11:01:00.000Z", kind: "app_opened", how: "launch", hidden: false };
    expect(buildScope([marker, localOnly, regular], null, now)).toEqual(buildScope([{ ...marker, at: regular.at }, regular], null, now));
  });

  it("normalizes a marker created by excluded activity to the first scoped event", () => {
    const marker: JournalEntry = { v: 1, at: "2026-10-27T00:01:00.000Z", kind: "day_started", date: "2026-10-27" };
    const localOnly = entry({ kind: "security_activity", activity: "detection_recorded", source: "file_scan", outcome: "detected", detections: 1, subjectId: "0123456789abcdef0123456789abcdef", testFile: false }, "2026-10-27T00:02:00.000Z");
    const regular: JournalEntry = { v: 1, at: "2026-10-27T23:59:00.000Z", kind: "app_opened", how: "launch", hidden: false };
    const scopedNow = new Date("2026-10-29T00:01:00.000Z");
    const actual = buildScope([marker, localOnly, regular], null, scopedNow);
    const expected = buildScope([{ ...marker, at: regular.at }, regular], null, scopedNow);

    expect(actual).toEqual(expected);
    expect(actual.window).toMatchObject({ from: regular.at, days: 1, lines: 2 });
  });
});
