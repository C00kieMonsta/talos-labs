import { describe, expect, it } from "vitest";
import type { JournalEntry } from "../../src/journal/types";
import { createSecurityMemoryIndex, querySecurityMemory } from "../../src/journal/security-memory";

function activity(at: string, over: Record<string, unknown> = {}): JournalEntry {
  return { v: 1, at, kind: "security_activity", activity: "scan_completed", source: "file_scan", outcome: "completed", scope: "downloads", ...over } as JournalEntry;
}

function report(at: string, ruleId = "TL-MAC-001"): JournalEntry {
  return {
    v: 1, at, kind: "report_saved", why: "landing", score: 80,
    counts: { pass: 0, fail: 1, review: 0, unknown: 0, not_applicable: 0 },
    rules: [{ ruleId, status: "fail" }], fixed: [], appeared: [],
  } as JournalEntry;
}

describe("querySecurityMemory", () => {
  const now = new Date("2026-10-28T12:00:00.000Z");

  it("matches all normalized Unicode terms across fixed copy, source labels and catalog labels", () => {
    const rows = [activity("2026-10-28T10:00:00.000Z"), report("2026-10-28T11:00:00.000Z", "TL-MAC-002")];
    expect(querySecurityMemory(rows, { text: "ＦＩＲＥＷＡＬＬ" }, { now }).items).toHaveLength(1);
    expect(querySecurityMemory(rows, { text: "FILE DOWNLOADS", source: "files" }, { now }).items).toHaveLength(1);
    expect(querySecurityMemory(rows, { text: "firewall settings", source: "settings" }, { now }).items).toHaveLength(1);
    expect(querySecurityMemory(rows, { text: "firewall nonexistent" }, { now })).toMatchObject({ items: [], total: 0, error: null });
  });

  it("matches exact opaque references but ignores unprojected journal content", () => {
    const subjectId = "0123456789abcdef0123456789abcdef";
    const row = activity("2026-10-28T10:00:00.000Z", {
      activity: "detection_recorded", outcome: "detected", detections: 1,
      subjectId, testFile: false, fileName: "private-message-needle.txt", modelText: "PRIVATE NEEDLE",
    });
    expect(querySecurityMemory([row], { text: subjectId }, { now }).total).toBe(1);
    expect(querySecurityMemory([row], { text: "private-message-needle" }, { now }).total).toBe(0);
    expect(querySecurityMemory([row], { text: "private needle" }, { now }).total).toBe(0);
  });

  it("uses local calendar windows for today, yesterday and the last seven days", () => {
    const current = new Date(2026, 9, 28, 12, 0, 0);
    const localStamp = (daysAgo: number) => {
      const date = new Date(current);
      date.setDate(date.getDate() - daysAgo);
      date.setHours(9, 0, 0, 0);
      return date.toISOString();
    };
    const rows = [
      activity(localStamp(0)),
      activity(localStamp(1)),
      activity(localStamp(6)),
      activity(localStamp(7)),
      activity(new Date(current.getTime() + 60_000).toISOString()),
      activity("2026-02-31T12:00:00.000Z"),
    ];
    expect(querySecurityMemory(rows, { window: "today" }, { now: current }).total).toBe(1);
    expect(querySecurityMemory(rows, { window: "yesterday" }, { now: current }).total).toBe(1);
    expect(querySecurityMemory(rows, { window: "week" }, { now: current }).total).toBe(3);
    expect(querySecurityMemory(rows, { window: "all" }, { now: current }).total).toBe(4);
  });

  it("returns newest matches first and separates total matches from the result limit", () => {
    const rows = [0, 1, 2, 3].map(index => activity(`2026-10-28T${String(index + 8).padStart(2, "0")}:00:00.000Z`));
    const result = querySecurityMemory(rows, { source: "files" }, { now, limit: 2 });
    expect(result.total).toBe(4);
    expect(result.items).toHaveLength(2);
    expect(result.items.map(item => item.at)).toEqual(["2026-10-28T11:00:00.000Z", "2026-10-28T10:00:00.000Z"]);
  });

  it("keeps Monday-start this week separate from a rolling seven-day window", () => {
    const current = new Date(2026, 10, 2, 12, 0, 0);
    const monday = new Date(2026, 10, 2, 0, 0, 0);
    const previousSunday = new Date(monday.getTime() - 1);
    const rows = [activity(monday.toISOString()), activity(previousSunday.toISOString())];
    const result = querySecurityMemory(rows, { window: "this_week" }, { now: current });
    expect(result.error).toBeNull();
    expect(result.items.map(item => item.at)).toEqual([monday.toISOString()]);
    expect(querySecurityMemory(rows, { window: "week" }, { now: current }).total).toBe(2);
  });

  it("includes the current Sunday in the week that began on the previous Monday", () => {
    const current = new Date(2026, 9, 25, 23, 0, 0);
    const monday = new Date(2026, 9, 19, 0, 0, 0);
    const beforeMonday = new Date(monday.getTime() - 1);
    const rows = [activity(current.toISOString()), activity(monday.toISOString()), activity(beforeMonday.toISOString())];
    const result = querySecurityMemory(rows, { window: "this_week" }, { now: current });
    expect(result.items.map(item => item.at)).toEqual([current.toISOString(), monday.toISOString()]);
  });

  it("pages through the bounded match list without changing total", () => {
    const rows = [0, 1, 2, 3].map(index => activity(`2026-10-28T${String(index + 8).padStart(2, "0")}:00:00.000Z`));
    const first = querySecurityMemory(rows, { source: "files" }, { now, limit: 2 });
    const second = querySecurityMemory(rows, { source: "files" }, { now, limit: 2, offset: 2 });
    expect(first.total).toBe(4);
    expect(second.total).toBe(4);
    expect(second.items.map(item => item.at)).toEqual(["2026-10-28T09:00:00.000Z", "2026-10-28T08:00:00.000Z"]);
  });

  it("filters exact evidence references before counting and paging related events", () => {
    const subjectId = "0123456789abcdef0123456789abcdef";
    const relatedQuery = { source: "files" as const, evidenceRef: `subject:${subjectId}` };
    const rows = [
      activity("2026-10-28T11:00:00.000Z", { activity: "detection_recorded", outcome: "detected", detections: 1, subjectId, testFile: false }),
      activity("2026-10-28T10:00:00.000Z", { activity: "scan_completed", outcome: "completed" }),
      activity("2026-10-28T09:00:00.000Z", { activity: "item_moved_aside", outcome: "succeeded", subjectId }),
    ];
    const first = querySecurityMemory(rows, relatedQuery, { now, limit: 1 });
    const second = querySecurityMemory(rows, relatedQuery, { now, limit: 1, offset: 1 });
    expect(first.total).toBe(2);
    expect(second.total).toBe(2);
    expect(first.query.evidenceRef).toBe(relatedQuery.evidenceRef);
    expect(first.items[0]?.title).toBe("File detection recorded");
    expect(second.items[0]?.title).toBe("Item moved aside");
  });

  it("reuses one frozen projection for equivalent pages and locates citations within full filtered results", () => {
    const subjectId = "0123456789abcdef0123456789abcdef";
    const rows = [
      activity("2026-10-28T11:00:00.000Z", { activity: "detection_recorded", outcome: "detected", detections: 1, subjectId, testFile: false }),
      activity("2026-10-28T10:00:00.000Z", { activity: "scan_completed", outcome: "completed" }),
      activity("2026-10-28T09:00:00.000Z", { activity: "item_moved_aside", outcome: "succeeded", subjectId }),
    ];
    const query = { source: "files" as const, evidenceRef: `subject:${subjectId}` };
    const index = createSecurityMemoryIndex(rows, { now });
    const page = index.query(query, { limit: 1, offset: 1 });
    expect(page).toEqual(querySecurityMemory(rows, query, { now, limit: 1, offset: 1 }));
    expect(Object.isFrozen(page.items[0])).toBe(true);
    expect(Object.isFrozen(page.items[0]?.evidenceRefs)).toBe(true);
    expect(index.locate(query, page.items[0]!.id)).toBe(1);
    expect(index.locate({ source: "settings" }, page.items[0]!.id)).toBeNull();
    expect(index.locate(query, "missing-event-id")).toBeNull();
  });

  it("keeps the factory clock and bound errors fixed for the snapshot", () => {
    const rows = [activity("2026-10-28T11:00:00.000Z"), activity("2026-10-28T12:01:00.000Z")];
    const index = createSecurityMemoryIndex(rows, { now });
    expect(index.query({ window: "today" }).total).toBe(1);
    expect(index.query({}, { limit: 51 }).error).toBe("invalid_limit");
    expect(index.query({}, { offset: 2001 }).error).toBe("invalid_offset");
    expect(createSecurityMemoryIndex(rows, { now: new Date(Number.NaN) }).query({}).error).toBe("invalid_clock");
    expect(createSecurityMemoryIndex([...rows, ...Array(2000).fill(rows[0]!)], { now }).query({}).error).toBe("too_many_entries");
  });

  it("reports invalid query and result bounds instead of silently truncating", () => {
    const rows = [activity("2026-10-28T10:00:00.000Z")];
    expect(querySecurityMemory(rows, { text: "x".repeat(201) }, { now }).error).toBe("query_too_long");
    expect(querySecurityMemory(rows, { text: " ".repeat(201) }, { now }).error).toBe("query_too_long");
    expect(querySecurityMemory(rows, { text: "one two three four five six seven eight nine" }, { now }).error).toBe("too_many_terms");
    expect(querySecurityMemory(rows, { text: "!!!" }, { now }).error).toBe("empty_query");
    expect(querySecurityMemory(rows, { source: "other" as never }, { now }).error).toBe("invalid_source");
    expect(querySecurityMemory(rows, { window: "month" as never }, { now }).error).toBe("invalid_window");
    expect(querySecurityMemory(rows, { evidenceRef: 23 as never }, { now }).error).toBe("invalid_reference");
    expect(querySecurityMemory(rows, { evidenceRef: "x".repeat(201) }, { now }).error).toBe("invalid_reference");
    expect(querySecurityMemory(rows, {}, { now, limit: 51 }).error).toBe("invalid_limit");
    expect(querySecurityMemory(rows, {}, { now, offset: -1 }).error).toBe("invalid_offset");
    expect(querySecurityMemory(rows, {}, { now, offset: 1.5 }).error).toBe("invalid_offset");
    expect(querySecurityMemory(rows, {}, { now, offset: 2001 }).error).toBe("invalid_offset");
    expect(querySecurityMemory([...rows, ...Array(2000).fill(rows[0]!)], {}, { now }).error).toBe("too_many_entries");
    expect(querySecurityMemory(rows, {}, { now: new Date(Number.NaN) }).error).toBe("invalid_clock");
  });

  it("bounds query and reference code points without expanding oversized strings", () => {
    const rows = [activity("2026-10-28T10:00:00.000Z")];
    const maxQuery = `a${"😀".repeat(199)}`;
    expect(querySecurityMemory(rows, { text: maxQuery }, { now }).error).toBeNull();
    expect(querySecurityMemory(rows, { text: `${maxQuery}😀` }, { now }).query.text).toBe("");
    const maxReference = "😀".repeat(200);
    expect(querySecurityMemory(rows, { evidenceRef: maxReference }, { now }).query.evidenceRef).toBe(maxReference);
    const oversizedQuery = `a${"😀".repeat(200)}${"x".repeat(1_000_000)}`;
    const queryResult = querySecurityMemory(rows, { text: oversizedQuery }, { now });
    expect(queryResult.error).toBe("query_too_long");
    expect(queryResult.query.text).toBe("");
    const referenceResult = querySecurityMemory(rows, { evidenceRef: `${maxReference}😀${"x".repeat(1_000_000)}` }, { now });
    expect(referenceResult.error).toBe("invalid_reference");
    expect(referenceResult.query).not.toHaveProperty("evidenceRef");
  });
});
