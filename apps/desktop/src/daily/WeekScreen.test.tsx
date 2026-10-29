// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { DailyHistory, WatchState } from "@talos/core";
import { DEV_MACHINE, MACOS_CATALOG, calmRow, evaluate } from "@talos/core";
import type { AppContextValue } from "../app/context";
import { StatefulProvider, fakeAdapters, fakeContextValue, fakeDailyPort, fakeWatchState } from "../app/testing";
import { DEFAULT_SETTINGS } from "../settings";
import { BACK_LABELS } from "../app/labels";
import { DAILY } from "../guided/copy";
import { FishyContext, INERT_FISHY } from "../guided/fishy/controller";
import { INERT_WATCH, WatchControllerContext } from "../watch/watch-controller";
import { WeekRoute, WeekScreen } from "./WeekScreen";
import { EMPTY_BRIEF } from "../scan/machine";
import type { BriefSlot } from "../scan/machine";
import { stubGate } from "../app/gate.testing";

afterEach(() => {
  cleanup();
  delete window.__talosDemoToday;
});

const NOW = "2026-10-17T10:00:00.000Z";
const TODAY = "2026-10-17";
const REPORT = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" });
const GATE = stubGate(true);
const LOOK_ITEM = { signalId: "sig.listener_new_ports" as const, kind: "listener" as const, severity: "high" as const, points: 6, change: "changed" as const, changedAt: NOW, gated: false, snoozedUntil: null, hasStartupEntry: false, isListener: true, actionIds: [], modelSentence: null, modelProvider: null };

function week(): DailyHistory {
  return {
    version: 1,
    days: [
      calmRow("2026-10-11"),
      calmRow("2026-10-12"),
      calmRow("2026-10-13", { checkups: 0, score: null, grade: null }),
      calmRow("2026-10-14", { fixedByApp: 1 }),
      calmRow("2026-10-15"),
      calmRow("2026-10-16", { cycles: 0 }),
      calmRow(TODAY),
    ],
  };
}

function renderWeek(input: { history?: DailyHistory; watch?: WatchState | null; route?: boolean; onboarded?: boolean; scanning?: boolean } = {}) {
  window.__talosDemoToday = TODAY;
  const daily = fakeDailyPort({ load: vi.fn(async () => input.history ?? week()) });
  const scanState = input.scanning === true ? ({ kind: "collecting", startedAt: NOW, sections: {} as never, previous: null } as const) : ({ kind: "idle", last: REPORT } as const);
  const base = fakeContextValue({ adapters: fakeAdapters({ daily }), license: { status: "none" }, gate: GATE, scanState, settings: { ...DEFAULT_SETTINGS, onboarded: input.onboarded ?? true } });
  const value: AppContextValue = { ...base, router: { ...base.router, canGoBack: true, previous: { name: "overview" }, route: input.route === true ? ({ name: "week", returnTo: { name: "overview" } } as never) : { name: "overview" } } };
  const fishy = { ...INERT_FISHY, open: vi.fn() };
  const watch = { ...INERT_WATCH, state: input.watch === undefined ? fakeWatchState() : input.watch };
  const view = render(
    createElement(StatefulProvider, { value }, createElement(WatchControllerContext.Provider, { value: watch }, createElement(FishyContext.Provider, { value: fishy }, input.route === true ? createElement(WeekRoute) : createElement(WeekScreen, { returnTo: { name: "overview" } })))),
  );
  return { ...view, value, fishy, daily };
}

describe("WeekScreen", () => {
  it("draws the title, one Back strip link that calls router.back, the full card, no primary and no guided link on a calm day", async () => {
    const { container, value } = renderWeek();
    expect(container.querySelector(".guided-strip-title")?.textContent).toBe(DAILY.week);
    await waitFor(() => expect(container.querySelector(".daily-card")).not.toBeNull());
    const back = container.querySelector("header.guided-strip button.toolbar-back") as HTMLButtonElement;
    expect(back.getAttribute("aria-label")).toBe(`Back to ${BACK_LABELS.overview}`);
    fireEvent.click(back);
    expect(value.router.back).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll(".guided .button-primary").length).toBe(0);
    expect(container.querySelectorAll(".guided .guided-link").length).toBe(0);
    expect(container.querySelector(".daily-card")?.parentElement?.tagName).toBe("MAIN");
    expect(container.querySelector("ul.daily-day-rows")).not.toBeNull();
  });

  it("the day rows read the date, the word, the score and the note; a day with no cycle shows the dot", async () => {
    const { container } = renderWeek();
    await waitFor(() => expect(container.querySelectorAll("li.daily-day-row").length).toBe(7));
    const rows = Array.from(container.querySelectorAll("li.daily-day-row")).map((li) => li.textContent);
    expect(rows[4]).toBe("Thu 15 Oct · Calm · 72");
    expect(rows[2]).toBe("Tue 13 Oct · Calm · no check-up");
    expect(rows[3]).toBe("Wed 14 Oct · Calm · 72 · 1 thing got fixed");
    expect(container.querySelectorAll("li.daily-day-row")[5]?.querySelector(".daily-day-word")?.textContent).toBe("·");
    expect(rows[6]).toBe("Sat 17 Oct · Calm · 72");
  });

  it("Show me is the one guided link on a live act and opens the fishy flow from the week route; a look goes to the guided home", async () => {
    const act = renderWeek({ watch: fakeWatchState({ rating: "act_now", items: [LOOK_ITEM] }) });
    await waitFor(() => expect(act.container.querySelector(".daily-card")).not.toBeNull());
    const links = act.container.querySelectorAll(".guided .guided-link");
    expect(links.length).toBe(1);
    fireEvent.click(links[0] as HTMLButtonElement);
    expect(act.fishy.open).toHaveBeenCalledWith({ name: "week", returnTo: { name: "overview" } }, "noticed");
    expect(act.container.querySelectorAll(".guided .button-primary").length).toBe(0);
    cleanup();
    const look = renderWeek({ watch: fakeWatchState({ rating: "keep_an_eye", items: [LOOK_ITEM] }) });
    await waitFor(() => expect(look.container.querySelector(".daily-card")).not.toBeNull());
    fireEvent.click(look.container.querySelector(".guided .guided-link") as HTMLButtonElement);
    expect(look.value.router.navigate).toHaveBeenCalledWith({ name: "home" });
  });

  it("draws the shell and no card before the first row, and WeekRoute reads returnTo from the route", async () => {
    const empty = renderWeek({ history: { version: 1, days: [] } });
    await waitFor(() => expect(empty.daily.load).toHaveBeenCalled());
    expect(empty.container.querySelector(".guided-strip-title")?.textContent).toBe(DAILY.week);
    expect(empty.container.querySelector(".daily-card")).toBeNull();
    cleanup();
    const routed = renderWeek({ route: true });
    await waitFor(() => expect(routed.container.querySelector(".daily-card")).not.toBeNull());
  });

  it("keeps Settings reachable during a scan and hides navigation before onboarding", async () => {
    const { container, value } = renderWeek();
    await waitFor(() => expect(container.querySelector(".daily-card")).not.toBeNull());
    const gears = container.querySelectorAll('header.guided-strip nav.app-navigation button[aria-label="Settings"]');
    expect(gears.length).toBe(1);
    fireEvent.click(gears[0] as HTMLButtonElement);
    expect(value.router.navigate).toHaveBeenCalledWith({ name: "settings" });
    cleanup();
    const fresh = renderWeek({ onboarded: false });
    await waitFor(() => expect(fresh.daily.load).toHaveBeenCalled());
    expect(fresh.container.querySelector("button.strip-gear")).toBeNull();
    cleanup();
    const busy = renderWeek({ scanning: true });
    await waitFor(() => expect(busy.daily.load).toHaveBeenCalled());
    const duringScan = busy.container.querySelector<HTMLButtonElement>('nav.app-navigation button[aria-label="Settings"]');
    expect(duringScan?.disabled).toBe(false);
    fireEvent.click(duringScan!);
    expect(busy.value.router.navigate).toHaveBeenCalledWith({ name: "settings" });
  });
});

/* AI presence region (DESIGN-DAILY section 4): the paragraph under everything authored, only for today's key. */
describe("WeekScreen: the day's paragraph", () => {
  const SUMMARY = "The thing you fixed this week closes the door most attacks on a home network try first, and the disk is the one thing still open.";
  function renderWithBrief(key: string | null) {
    window.__talosDemoToday = TODAY;
    const daily = fakeDailyPort({ load: vi.fn(async () => week()) });
    const slot: BriefSlot | null = key === null ? null : { key, kind: "ready", value: { summary: SUMMARY, stepLines: [] }, provider: "chatgpt", reason: null, fromFile: true };
    const base = fakeContextValue({ adapters: fakeAdapters({ daily }), license: { status: "none" }, gate: GATE, scanState: { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: { ...EMPTY_BRIEF, daily: slot } } });
    const value: AppContextValue = { ...base, ai: { ...base.ai, availability: "available" } };
    const watch = { ...INERT_WATCH, state: fakeWatchState() };
    return render(createElement(StatefulProvider, { value }, createElement(WatchControllerContext.Provider, { value: watch }, createElement(FishyContext.Provider, { value: INERT_FISHY }, createElement(WeekScreen, { returnTo: { name: "overview" } })))));
  }

  it("draws the paragraph after the month chart without a badge when the slot holds today, never on the word line, and no link or primary", async () => {
    const { container } = renderWithBrief(TODAY);
    await waitFor(() => expect(container.querySelector(".daily-card .daily-model div.guided-model.daily-brief")).not.toBeNull());
    const block = container.querySelector(".daily-model .guided-model") as HTMLElement;
    expect(block.querySelector(".model-text p")?.textContent).toBe(SUMMARY);
    expect(block.querySelector("p.chat-badge")).toBeNull();
    expect(block?.getAttribute("data-provider")).toBe("chatgpt");
    const month = container.querySelector(".daily-month-label") as HTMLElement;
    expect(month.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector(".daily-word-line .guided-model")).toBeNull();
    expect(container.querySelectorAll(".guided .button-primary").length).toBe(0);
    expect(container.querySelectorAll(".guided .guided-link").length).toBe(0);
  });

  it("draws nothing for another day's key or with no slot", async () => {
    const stale = renderWithBrief("2026-10-16");
    await waitFor(() => expect(stale.container.querySelector(".daily-card")).not.toBeNull());
    expect(stale.container.querySelector(".guided-model")).toBeNull();
    cleanup();
    const none = renderWithBrief(null);
    await waitFor(() => expect(none.container.querySelector(".daily-card")).not.toBeNull());
    expect(none.container.querySelector(".guided-model")).toBeNull();
  });
});
