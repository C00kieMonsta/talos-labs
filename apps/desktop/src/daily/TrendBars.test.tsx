// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { buildDayDocument, calmRow, trendLabel, trendRows } from "@talos/core";
import { DAILY } from "../guided/copy";
import { TrendBars, barTitle, barWidth, slotCentre } from "./TrendBars";

afterEach(cleanup);

const TODAY = "2026-10-17";
const NOON = new Date(2026, 9, 17, 12, 0, 0, 0);
/** Three rows in the last seven days: Monday, Wednesday and today. */
const HISTORY = { version: 1 as const, days: [calmRow("2026-10-12", { score: 68 }), calmRow("2026-10-14", { score: 70 }), calmRow(TODAY)] };

function renderBars(props: Partial<Parameters<typeof TrendBars>[0]> = {}) {
  const rows = trendRows(HISTORY, TODAY, 7);
  const doc = buildDayDocument(HISTORY, NOON);
  return render(createElement(TrendBars, { rows, label: trendLabel(doc, DAILY, 7), height: 56, today: true, ...props }));
}

describe("TrendBars", () => {
  it("draws 7 slots from 3 rows: 4 null dashes and 3 bars", () => {
    const { container } = renderBars();
    expect(container.querySelectorAll(".daily-bars rect.daily-bar").length).toBe(7);
    expect(container.querySelectorAll(".daily-bars rect.daily-bar-null").length).toBe(4);
    expect(container.querySelectorAll(".daily-bars rect.daily-bar:not(.daily-bar-null)").length).toBe(3);
  });

  it("a null slot is a 2 by 6 dash on the baseline in the track colour", () => {
    const { container } = renderBars();
    const dash = container.querySelector("rect.daily-bar-null") as SVGRectElement;
    expect(dash.getAttribute("width")).toBe("6");
    expect(dash.getAttribute("height")).toBe("2");
    expect(dash.getAttribute("fill")).toBe("var(--ring-track)");
    expect(Number(dash.getAttribute("y")) + 2).toBe(55);
    expect(dash.querySelector("title")?.textContent).toBe(`Sun 11 Oct: ${DAILY.trendNull}`);
    expect(Array.from(container.querySelectorAll("rect.daily-bar-null title")).map((t) => t.textContent)).toEqual(["Sun 11 Oct: no check-up", "Tue 13 Oct: no check-up", "Thu 15 Oct: no check-up", "Fri 16 Oct: no check-up"]);
  });

  it("today's bar carries the one value label and the ring colour; past bars are tertiary", () => {
    const { container } = renderBars();
    const texts = container.querySelectorAll("text");
    expect(texts.length).toBe(1);
    expect(texts[0]?.textContent).toBe("72");
    expect(texts[0]?.getAttribute("fill")).toBe("var(--fg-secondary)");
    const today = container.querySelector("rect.daily-bar-today") as SVGRectElement;
    expect(today.getAttribute("fill")).toBe("var(--gradient-ring-mid)");
    expect(today.querySelector("title")?.textContent).toBe("Sat 17 Oct: 72, Fair");
    const past = Array.from(container.querySelectorAll("rect.daily-bar:not(.daily-bar-null):not(.daily-bar-today)"));
    expect(past.length).toBe(2);
    for (const bar of past) expect(bar.getAttribute("fill")).toBe("var(--fg-tertiary)");
    expect(renderBars({ today: false }).container.querySelectorAll("text").length).toBe(0);
  });

  it("the aria-label lists every value with no check-up for a null, and the svg is an image", () => {
    const { container } = renderBars();
    const svg = container.querySelector("svg.daily-bars") as SVGSVGElement;
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe("Scores over the last 7 days: no check-up, 68, no check-up, 70, no check-up, no check-up, 72.");
    expect(svg.getAttribute("viewBox")).toBeNull();
    expect(svg.getAttribute("width")).toBe("100%");
    expect(svg.getAttribute("height")).toBe("56");
  });

  it("the svg has no viewBox, so the bars hold their px size in any column: slots by percentage, the bar shifted by half its width", () => {
    const { container } = renderBars();
    const bars = Array.from(container.querySelectorAll("rect.daily-bar")) as SVGRectElement[];
    expect(bars.map((bar) => bar.getAttribute("x"))).toEqual([slotCentre(0, 7), slotCentre(1, 7), slotCentre(2, 7), slotCentre(3, 7), slotCentre(4, 7), slotCentre(5, 7), slotCentre(6, 7)]);
    expect(slotCentre(0, 7)).toBe(`${50 / 7}%`);
    expect(slotCentre(6, 7)).toBe(`${650 / 7}%`);
    const today = container.querySelector("rect.daily-bar-today") as SVGRectElement;
    expect(today.getAttribute("width")).toBe("24");
    expect(today.parentElement?.getAttribute("transform")).toBe("translate(-12 0)");
    const dash = container.querySelector("rect.daily-bar-null") as SVGRectElement;
    expect(dash.parentElement?.getAttribute("transform")).toBe("translate(-3 0)");
    expect(container.querySelector("line.daily-baseline")?.getAttribute("x2")).toBe("100%");
    expect(container.querySelector("text")?.getAttribute("x")).toBe(slotCentre(6, 7));
    cleanup();
    const month = renderBars({ rows: Array.from({ length: 30 }, (_, i) => ({ date: `2026-09-${String(i + 1).padStart(2, "0")}`, score: 72, grade: "fair" as const })), height: 72 }).container;
    expect(month.querySelector("svg.daily-bars")?.getAttribute("height")).toBe("72");
    expect(month.querySelector("rect.daily-bar")?.getAttribute("width")).toBe("12");
  });

  it("the fixed scale puts 50 at half the height of 100, and the bar width is clamped 6..24", () => {
    const rows = [
      { date: "2026-10-16", score: 100, grade: "good" as const },
      { date: TODAY, score: 50, grade: "poor" as const },
    ];
    const { container } = render(createElement(TrendBars, { rows, label: "x", height: 72, today: false }));
    const [full, half] = Array.from(container.querySelectorAll("rect.daily-bar")) as SVGRectElement[];
    // Each rect runs 4 px past the baseline and is clipped there.
    const visible = (rect: SVGRectElement) => Number(rect.getAttribute("height")) - 4;
    expect(visible(half!)).toBeCloseTo(visible(full!) / 2, 5);
    expect(Number(full!.getAttribute("y")) + visible(full!)).toBe(71);
    expect(barWidth(7)).toBe(24);
    expect(barWidth(30)).toBe(12);
    expect(barWidth(200)).toBe(6);
    expect(barTitle({ date: "2026-10-15", score: 70, grade: "fair" })).toBe("Thu 15 Oct: 70, Fair");
  });
});
