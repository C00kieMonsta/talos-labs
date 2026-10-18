import { describe, expect, it } from "vitest";
import { DAY_KEY_PATTERN, daysBetween, isDayKey, localDayKey, shiftDayKey } from "../../src/daily/day";

const LONDON = "Europe/London";
const AUCKLAND = "Pacific/Auckland";

describe("localDayKey", () => {
  it("the 25-hour day: both sides of the UK clock change on 2026-10-25 are one key", () => {
    expect(localDayKey(new Date("2026-10-24T23:30:00.000Z"), LONDON)).toBe("2026-10-25");
    expect(localDayKey(new Date("2026-10-25T00:30:00.000Z"), LONDON)).toBe("2026-10-25");
    expect(localDayKey(new Date("2026-10-25T02:30:00.000Z"), LONDON)).toBe("2026-10-25");
    expect(localDayKey(new Date("2026-10-24T22:59:00.000Z"), LONDON)).toBe("2026-10-24");
  });

  it("23:59 and 00:01 local are different keys", () => {
    expect(localDayKey(new Date("2026-10-17T22:59:00.000Z"), LONDON)).toBe("2026-10-17");
    expect(localDayKey(new Date("2026-10-17T23:01:00.000Z"), LONDON)).toBe("2026-10-18");
  });

  it("the same instant is a different key in London and in Auckland", () => {
    const instant = new Date("2026-10-17T11:30:00.000Z");
    expect(localDayKey(instant, LONDON)).toBe("2026-10-17");
    expect(localDayKey(instant, AUCKLAND)).toBe("2026-10-18");
  });

  it("the system zone gives a key that matches the pattern and is a real date", () => {
    const key = localDayKey(new Date());
    expect(DAY_KEY_PATTERN.test(key)).toBe(true);
    expect(isDayKey(key)).toBe(true);
  });

  it("UTC keys are ISO dates", () => {
    expect(localDayKey(new Date("2026-01-05T00:00:00.000Z"), "UTC")).toBe("2026-01-05");
  });
});

describe("isDayKey", () => {
  it("accepts real dates and rejects the rest", () => {
    expect(isDayKey("2026-10-17")).toBe(true);
    expect(isDayKey("2024-02-29")).toBe(true);
    expect(isDayKey("2026-02-30")).toBe(false);
    expect(isDayKey("2026-02-29")).toBe(false);
    expect(isDayKey("2026-13-01")).toBe(false);
    expect(isDayKey("2026-00-10")).toBe(false);
    expect(isDayKey("2026-10-00")).toBe(false);
    expect(isDayKey("2026-1-5")).toBe(false);
    expect(isDayKey("2026-10-17T00:00:00Z")).toBe(false);
    expect(isDayKey("yesterday")).toBe(false);
    expect(isDayKey(20261017)).toBe(false);
    expect(isDayKey(null)).toBe(false);
  });
});

describe("daysBetween", () => {
  it("counts calendar days across both clock changes", () => {
    expect(daysBetween("2026-10-24", "2026-10-26")).toBe(2);
    expect(daysBetween("2026-03-28", "2026-03-30")).toBe(2);
  });

  it("is zero on the same day, negative backwards and crosses years", () => {
    expect(daysBetween("2026-10-17", "2026-10-17")).toBe(0);
    expect(daysBetween("2026-10-17", "2026-10-16")).toBe(-1);
    expect(daysBetween("2025-12-31", "2026-01-01")).toBe(1);
    expect(daysBetween("2026-02-28", "2026-03-01")).toBe(1);
  });
});

describe("shiftDayKey", () => {
  it("steps one day at a time across the clock change", () => {
    expect(shiftDayKey("2026-10-24", 1)).toBe("2026-10-25");
    expect(shiftDayKey("2026-10-25", 1)).toBe("2026-10-26");
    expect(shiftDayKey("2026-10-26", -2)).toBe("2026-10-24");
    expect(shiftDayKey("2026-03-29", -1)).toBe("2026-03-28");
    expect(shiftDayKey("2026-03-28", 2)).toBe("2026-03-30");
  });

  it("crosses months and years and agrees with daysBetween", () => {
    expect(shiftDayKey("2026-01-01", -1)).toBe("2025-12-31");
    expect(shiftDayKey("2026-02-28", 1)).toBe("2026-03-01");
    expect(shiftDayKey("2026-10-17", 0)).toBe("2026-10-17");
    expect(daysBetween("2026-10-17", shiftDayKey("2026-10-17", -89))).toBe(-89);
  });
});
