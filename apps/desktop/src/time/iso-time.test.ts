import { describe, expect, it } from "vitest";
import { parseIsoTime } from "./iso-time";

describe("parseIsoTime", () => {
  it("parses complete UTC and offset instants with up to nanosecond fractions", () => {
    expect(parseIsoTime("2026-10-18T12:34:56Z")).toBe(Date.UTC(2026, 9, 18, 12, 34, 56));
    expect(parseIsoTime("2026-10-18T12:34:56.1Z")).toBe(Date.UTC(2026, 9, 18, 12, 34, 56, 100));
    expect(parseIsoTime("2026-10-18T12:34:56.123456789+02:30")).toBe(Date.UTC(2026, 9, 18, 10, 4, 56, 123));
    expect(parseIsoTime("2026-10-18T12:34:56.123456789-02:30")).toBe(Date.UTC(2026, 9, 18, 15, 4, 56, 123));
  });

  it("rejects rollover dates, invalid clock values, missing zones, and excess precision", () => {
    for (const value of [
      "2026-02-29T12:00:00Z",
      "2024-02-30T12:00:00Z",
      "2026-04-31T12:00:00Z",
      "2026-10-18T24:00:00Z",
      "2026-10-18T12:60:00Z",
      "2026-10-18T12:00:60Z",
      "2026-10-18T12:00:00",
      "2026-10-18T12:00:00+24:00",
      "2026-10-18T12:00:00+01:60",
      "2026-10-18T12:00:00.1234567890Z",
      "2026-10-18T12:00:00Z ",
    ]) {
      expect(parseIsoTime(value), value).toBeNull();
    }
    expect(parseIsoTime(null)).toBeNull();
  });

  it("accepts leap days and returns future instants without applying recency policy", () => {
    expect(parseIsoTime("2024-02-29T00:00:00Z")).toBe(Date.UTC(2024, 1, 29));
    expect(parseIsoTime("2099-01-01T00:00:00Z")).toBe(Date.UTC(2099, 0, 1));
  });
});
