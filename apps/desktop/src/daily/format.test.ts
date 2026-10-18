import { describe, expect, it } from "vitest";
import { formatDayRow } from "../app/labels";

describe("formatDayRow", () => {
  it("gives the weekday, the day and the month with no comma", () => {
    expect(formatDayRow("2026-10-15")).toBe("Thu 15 Oct");
    expect(formatDayRow("2026-10-17")).toBe("Sat 17 Oct");
    expect(formatDayRow("2026-03-01")).toBe("Sun 1 Mar");
  });

  it("holds across the clock change and returns a bad key as given", () => {
    expect(formatDayRow("2026-10-25")).toBe("Sun 25 Oct");
    expect(formatDayRow("2026-10-26")).toBe("Mon 26 Oct");
    expect(formatDayRow("not a day")).toBe("not a day");
    expect(formatDayRow("")).toBe("");
  });
});
