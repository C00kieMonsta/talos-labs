// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { DailyHistory, GuidedMemory, GuidedPlan, RuleId, ScanReport, WatchState } from "@talos/core";
import { ALL_UNAVAILABLE, DEV_MACHINE, EMPTY_GUIDED_MEMORY, FILEVAULT_ON, HARDENED, MACOS_CATALOG, buildDayDocument, buildGuidedPlan, calmRow, evaluate, readingFor, tallyOf } from "@talos/core";
import { fakeWatchState } from "../app/testing";
import { DEFAULT_SETTINGS } from "../settings";
import { DAILY, FISHY } from "../guided/copy";
import { DailyCard, openLine } from "./DailyCard";
import type { DailyCardSize } from "./DailyCard";

afterEach(cleanup);

const NOW = "2026-10-17T10:00:00.000Z";
const NOON = new Date(2026, 9, 17, 12, 0, 0, 0);
const TODAY = "2026-10-17";
const REPORT = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" });
const CLEAN = evaluate(HARDENED, MACOS_CATALOG, { now: NOW, os: "macos" });
const SCORE_ON_WORD_LINE = /\d+, (Good|Fair|Poor|At risk)/;

function planFor(report: ScanReport): GuidedPlan {
  return buildGuidedPlan(report, { freeFixes: [], licensed: true }, DEFAULT_SETTINGS.profile, EMPTY_GUIDED_MEMORY, NOW);
}

function calmHistory(days = 30): DailyHistory {
  return { version: 1, days: Array.from({ length: days }, (_, i) => calmRow(new Date(Date.UTC(2026, 9, 17 - (days - 1) + i)).toISOString().slice(0, 10))) };
}

/** openLine over the tally of a plan, as the screens pass it. */
function lineOf(plan: GuidedPlan | null, report: ScanReport): string | null {
  return openLine(plan === null ? null : tallyOf(plan, report), report);
}

function renderCard(input: { size: DailyCardSize; history?: DailyHistory; watch?: WatchState | null; report?: ScanReport | null; plan?: GuidedPlan | null; onWeek?(): void; onShowMe?(kind: "act" | "look"): void; model?: string }) {
  const history = input.history ?? calmHistory();
  const doc = buildDayDocument(history, NOON);
  const report = input.report === undefined ? REPORT : input.report;
  const watch = input.watch === undefined ? fakeWatchState() : input.watch;
  const reading = readingFor(doc, watch, report, DAILY, true);
  if (reading === null) throw new Error("no reading");
  const plan = input.plan === undefined ? (report === null ? null : planFor(report)) : input.plan;
  const tally = plan === null || report === null ? null : tallyOf(plan, report);
  const view = render(createElement(DailyCard, { size: input.size, reading, doc, tally, report, onWeek: input.onWeek, onShowMe: input.onShowMe, model: input.model }));
  return { ...view, reading, doc };
}

function wordLine(container: HTMLElement): HTMLElement {
  return (container.querySelector(".guided-daily") ?? container.querySelector(".daily-word-line")) as HTMLElement;
}

describe("DailyCard", () => {
  it("line is one p.guided-daily with the icon, the word and the clause, and no button", () => {
    const { container } = renderCard({ size: "line" });
    const line = container.querySelector("p.guided-daily") as HTMLElement;
    expect(line).not.toBeNull();
    expect(container.firstElementChild).toBe(line);
    expect(line.querySelector("svg")).not.toBeNull();
    expect(line.querySelector("span.daily-word")?.textContent).toBe("Calm.");
    expect(line.querySelector("span.daily-clause")?.textContent).toBe("Day 30 of nothing changed.");
    expect(line.children.length).toBe(3);
    expect(container.querySelectorAll("button").length).toBe(0);
    expect(container.querySelector(".daily-card")).toBeNull();
    expect(container.querySelector(".daily-bars")).toBeNull();
  });

  it("card and full are section.card.daily-card with the kind, the held line, the open line, the score line and the week bars", () => {
    for (const size of ["card", "full"] as const) {
      const { container, unmount } = renderCard({ size });
      const card = container.querySelector("section.card.daily-card") as HTMLElement;
      expect(card.getAttribute("data-daily")).toBe("calm");
      const line = card.querySelector(".daily-word-line") as HTMLElement;
      expect(line.querySelector("svg")).not.toBeNull();
      expect(line.querySelector("span.daily-word")?.textContent).toBe("Calm.");
      expect(card.querySelector(".daily-held")?.textContent).toBe(`${REPORT.score.counts.pass} of ${REPORT.results.length - REPORT.score.counts.not_applicable} checks held.`);
      expect(card.querySelector(".daily-score")?.textContent).toBe("72, Fair.");
      expect(card.querySelector(".daily-fog")).toBeNull();
      expect(card.querySelectorAll("svg.daily-bars").length).toBe(size === "full" ? 2 : 1);
      expect(card.querySelectorAll("svg.daily-bars")[0]?.querySelectorAll("rect.daily-bar").length).toBe(7);
      unmount();
    }
  });

  it("the word line never carries the score: no digit in the word, no score pattern on the line, in every size", () => {
    for (const size of ["line", "card", "full"] as const) {
      const { container, unmount } = renderCard({ size });
      const line = wordLine(container);
      expect(line.querySelector("span.daily-word")?.textContent).not.toMatch(/\d/);
      expect(line.textContent).not.toMatch(SCORE_ON_WORD_LINE);
      unmount();
    }
  });

  it("the open line names the first item to fix, else the first one put off, reads allHeld with nothing failing, and is omitted with no plan", () => {
    const headline = (id: RuleId | undefined) => REPORT.findings.find((f) => f.ruleId === id)?.headline ?? "";
    const plan = planFor(REPORT);
    const tally = tallyOf(plan, REPORT);
    expect(tally.toFix.length).toBeGreaterThan(0);
    const still = `Still open: ${headline(tally.toFix[0])}.`;
    expect(lineOf(plan, REPORT)).toBe(still);
    // Never a set-aside item, even one nextAction would raise.
    for (const id of Object.values(tally.setAside).flat()) expect(still).not.toContain(headline(id));
    const { container } = renderCard({ size: "card", plan });
    expect(container.querySelector(".daily-open")?.textContent).toBe(still);
    cleanup();
    const memory = (key: "snoozed" | "accepted"): GuidedMemory => ({ ...EMPTY_GUIDED_MEMORY, [key]: Object.fromEntries(tally.toFix.map((id) => [id, "2099-01-01T00:00:00.000Z"])) });
    // Everything to fix put off: the line names the first put-off item.
    const putOff = buildGuidedPlan(REPORT, { freeFixes: [], licensed: true }, DEFAULT_SETTINGS.profile, memory("snoozed"), NOW);
    const later = tallyOf(putOff, REPORT);
    expect(later.toFix).toEqual([]);
    expect(lineOf(putOff, REPORT)).toBe(DAILY.putOff.replace("{headline}", headline(later.setAside.later[0])));
    expect(lineOf(putOff, REPORT)).toMatch(/^Put off: .+\.$/);
    // Everything chosen or left alone: nothing open and nothing put off, so no line.
    expect(lineOf(buildGuidedPlan(REPORT, { freeFixes: [], licensed: true }, DEFAULT_SETTINGS.profile, memory("accepted"), NOW), REPORT)).toBeNull();
    expect(lineOf(planFor(CLEAN), CLEAN)).toBe(DAILY.allHeld);
    expect(renderCard({ size: "card", report: CLEAN }).container.querySelector(".daily-open")?.textContent).toBe(DAILY.allHeld);
    cleanup();
    // An unscored check-up (nothing read) never reads allHeld: its counts.fail is 0 only because every check is unknown.
    const unscored = evaluate(ALL_UNAVAILABLE, MACOS_CATALOG, { now: NOW, os: "macos" });
    expect(unscored.score.value).toBeNull();
    expect(lineOf(planFor(unscored), unscored)).toBeNull();
    expect(lineOf(null, REPORT)).toBeNull();
    expect(renderCard({ size: "card", plan: null }).container.querySelector(".daily-open")).toBeNull();
  });

  it("free: the open line names only a drawn item, else counts the hidden ones as the band does, and says nothing over hidden items put off", () => {
    const free = (report: ScanReport, memory: GuidedMemory = EMPTY_GUIDED_MEMORY) => buildGuidedPlan(report, { licensed: false }, DEFAULT_SETTINGS.profile, memory, NOW);
    // 001 fails and is drawn: the line names it.
    expect(lineOf(free(REPORT), REPORT)).toBe("Still open: Your disk is not locked.");
    // 001 passes: every item to fix is hidden, and n is the band's 7, not the 8 hidden items with 029.
    const locked = evaluate(FILEVAULT_ON, MACOS_CATALOG, { now: NOW, os: "macos" });
    const tally = tallyOf(free(locked), locked);
    expect(tally.toFix.length).toBe(7);
    expect(tally.hidden.length).toBe(8);
    expect(lineOf(free(locked), locked)).toBe("7 things still open.");
    // Only hidden items put off: nothing to name, so no line.
    const putOff: GuidedMemory = { ...EMPTY_GUIDED_MEMORY, snoozed: Object.fromEntries(tally.toFix.map((id) => [id, "2099-01-01T00:00:00.000Z"])) };
    const later = tallyOf(free(locked, putOff), locked);
    expect(later.toFix).toEqual([]);
    expect(later.setAside.later.length).toBeGreaterThan(0);
    expect(lineOf(free(locked, putOff), locked)).toBeNull();
  });

  it("free: day two with no watch reads the free clause on the card", () => {
    const doc = buildDayDocument({ version: 1, days: [calmRow("2026-10-16"), calmRow(TODAY, { cycles: 0 })] }, NOON);
    const reading = readingFor(doc, null, REPORT, DAILY, false);
    expect(reading?.kind).toBe("checked");
    expect(reading?.clause).toBe(DAILY.clause.checkedFree);
    if (reading === null) throw new Error("no reading");
    const { container } = render(createElement(DailyCard, { size: "line", reading, doc, tally: null, report: REPORT }));
    expect(container.querySelector(".daily-clause")?.textContent).toBe("I read it when you opened me.");
  });

  it("Your week is a link-button in card only and calls onWeek", () => {
    const onWeek = vi.fn();
    const { container } = renderCard({ size: "card", onWeek });
    const button = container.querySelector("button.link-button") as HTMLButtonElement;
    expect(button.textContent).toBe(DAILY.week);
    fireEvent.click(button);
    expect(onWeek).toHaveBeenCalledTimes(1);
    expect(container.querySelector("button.guided-link")).toBeNull();
    cleanup();
    expect(renderCard({ size: "full" }).container.querySelector("button.link-button")).toBeNull();
    cleanup();
    expect(renderCard({ size: "line" }).container.querySelector("button.link-button")).toBeNull();
  });

  it("Show me is one guided-link in full only, on a live look or act, and goes where the window's primary goes", () => {
    const look = fakeWatchState({ rating: "keep_an_eye", items: [{ signalId: "sig.listener_new_ports", kind: "listener", severity: "high", points: 6, change: "changed", changedAt: NOW, gated: false, snoozedUntil: null, hasStartupEntry: false, isListener: true, actionIds: [], modelSentence: null, modelProvider: null }] });
    const onShowMe = vi.fn();
    const { container } = renderCard({ size: "full", watch: look, onShowMe });
    const links = container.querySelectorAll("button.guided-link");
    expect(links.length).toBe(1);
    expect(links[0]?.textContent).toBe(DAILY.showMe);
    fireEvent.click(links[0] as HTMLButtonElement);
    expect(onShowMe).toHaveBeenCalledWith("look");
    expect(container.querySelector(".daily-word-line span.daily-clause")?.textContent).toBe(DAILY.clause.lookOne);
    cleanup();
    const act = fakeWatchState({ rating: "act_now", items: look.items });
    const acted = renderCard({ size: "full", watch: act, onShowMe });
    fireEvent.click(acted.container.querySelector("button.guided-link") as HTMLButtonElement);
    expect(onShowMe).toHaveBeenLastCalledWith("act");
    expect(acted.container.querySelector("span.daily-clause")?.textContent).toBe(`${FISHY.noticed.headline.listener}.`);
    cleanup();
    expect(renderCard({ size: "card", watch: act }).container.querySelector("button.guided-link")).toBeNull();
    cleanup();
    expect(renderCard({ size: "full" }).container.querySelector("button.guided-link")).toBeNull();
    cleanup();
    // The act word never shows without a live watch.
    expect(renderCard({ size: "full", watch: fakeWatchState({ rating: "act_now", licensed: false }) }).container.querySelector("span.daily-word")?.textContent).toBe("Calm.");
  });

  it("a live act takes the cue bar through data-daily and the critical class on the word and its icon, never the clause", () => {
    const act = fakeWatchState({ rating: "act_now" });
    const { container } = renderCard({ size: "card", watch: act });
    const card = container.querySelector(".daily-card") as HTMLElement;
    expect(card.getAttribute("data-daily")).toBe("act");
    const line = card.querySelector(".daily-word-line") as HTMLElement;
    expect(line.classList.contains("daily-act")).toBe(false);
    expect(line.querySelector("svg.daily-act")).not.toBeNull();
    expect(line.querySelector("span.daily-word.daily-act")?.textContent).toBe("Act now.");
    expect(line.querySelector("span.daily-clause")?.classList.contains("daily-act")).toBe(false);
    cleanup();
    expect(renderCard({ size: "card" }).container.querySelector(".daily-card")?.getAttribute("data-daily")).toBe("calm");
  });

  it("full draws the day rows under the week bars, This month with 30 slots, and the model paragraph under everything authored", () => {
    const { container } = renderCard({ size: "full", model: "A paragraph from section 4." });
    const bars = container.querySelectorAll("svg.daily-bars");
    expect(bars[1]?.querySelectorAll("rect.daily-bar").length).toBe(30);
    expect(bars[1]?.getAttribute("height")).toBe("72");
    expect(bars[0]?.getAttribute("height")).toBe("56");
    expect(container.querySelector(".daily-month-label")?.textContent).toBe(DAILY.thisMonth);
    expect(container.querySelector(".daily-week-label")?.textContent).toBe(DAILY.thisWeek);
    const rows = container.querySelectorAll("ul.daily-day-rows > li.daily-day-row");
    expect(rows.length).toBe(7);
    expect(rows[5]?.textContent).toBe("Fri 16 Oct · Calm · 72");
    const model = container.querySelector(".daily-model") as HTMLElement;
    expect(model.textContent).toBe("A paragraph from section 4.");
    const card = container.querySelector(".daily-card") as HTMLElement;
    const children = Array.from(card.children);
    // Week bars, the week's day rows, then the month (the section 3 mock-ups), then the paragraph.
    const index = (selector: string) => children.indexOf(card.querySelector(selector) as HTMLElement);
    expect(index(".daily-week")).toBeLessThan(index("ul.daily-day-rows"));
    expect(index("ul.daily-day-rows")).toBeLessThan(index(".daily-month-label"));
    expect(index(".daily-month-label")).toBeLessThan(index(".daily-month-label ~ svg.daily-bars"));
    expect(children.indexOf(model)).toBeGreaterThan(index(".daily-month-label ~ svg.daily-bars"));
    cleanup();
    expect(renderCard({ size: "card" }).container.querySelector("ul.daily-day-rows")).toBeNull();
  });

  it("none (rows, but none today) draws no word line and no plan line; the card keeps the held line, the open line and the bars", () => {
    const yesterdayOnly: DailyHistory = { version: 1, days: [calmRow("2026-10-16")] };
    for (const watch of [null, fakeWatchState(), fakeWatchState({ enabled: false })]) {
      const line = renderCard({ size: "line", history: yesterdayOnly, watch });
      expect(line.reading.kind).toBe("none");
      expect(line.container.querySelector(".guided-daily")).toBeNull();
      expect(line.container.childElementCount).toBe(0);
      cleanup();
      const card = renderCard({ size: "card", history: yesterdayOnly, watch });
      const section = card.container.querySelector("section.card.daily-card") as HTMLElement;
      expect(section.getAttribute("data-daily")).toBe("none");
      expect(section.querySelector(".daily-word-line")).toBeNull();
      expect(section.querySelector(".daily-word")).toBeNull();
      expect(section.querySelector("svg.daily-word-icon")).toBeNull();
      const held = section.querySelector(".daily-held") as HTMLElement;
      expect(held.textContent).toBe(DAILY.noCheckup);
      expect(section.getAttribute("aria-labelledby")).toBe(held.id);
      expect(section.querySelector(".daily-open")).not.toBeNull();
      expect(section.querySelectorAll("svg.daily-bars").length).toBe(1);
      cleanup();
    }
  });

  it("a check-up that ran unscored draws no held line: neither 0 of n nor noCheckup", () => {
    const unscored = evaluate(ALL_UNAVAILABLE, MACOS_CATALOG, { now: NOW, os: "macos" });
    const fog: DailyHistory = { version: 1, days: [...calmHistory(3).days.slice(0, 2), { ...calmRow(TODAY), score: null, grade: null, cycles: 0 }] };
    const { container } = renderCard({ size: "full", history: fog, report: unscored });
    expect(container.querySelector(".daily-card")?.getAttribute("data-daily")).toBe("fog");
    expect(container.querySelector(".daily-held")).toBeNull();
    expect(container.textContent).not.toMatch(/\b0 of \d+ checks held\./);
    expect(container.textContent).not.toContain(DAILY.noCheckup);
    expect(container.querySelector(".daily-open")).toBeNull();
  });

  it("the fog line shows only in fog, the move line joins the score line, and a day without a check-up reads noCheckup", () => {
    const fog: DailyHistory = { version: 1, days: [...calmHistory(3).days.slice(0, 2), { ...calmRow(TODAY), checkups: 0, score: null, grade: null, cycles: 4, unavailableMax: 27 }] };
    const fogged = renderCard({ size: "card", history: fog });
    expect(fogged.container.querySelector(".daily-card")?.getAttribute("data-daily")).toBe("fog");
    expect(fogged.container.querySelector(".daily-fog")?.textContent).toBe("I couldn't check 27 areas.");
    expect(fogged.container.querySelector(".daily-held")?.textContent).toBe(DAILY.noCheckup);
    expect(fogged.container.querySelector(".daily-score")).toBeNull();
    cleanup();
    const up: DailyHistory = { version: 1, days: [calmRow("2026-10-16", { score: 68 }), calmRow(TODAY)] };
    const moved = renderCard({ size: "card", history: up });
    expect(moved.container.querySelector(".daily-score")?.textContent).toBe("72, Fair. Up 4 since last time.");
    expect(moved.container.querySelector(".daily-fog")).toBeNull();
  });
});
