import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { WatchItem, WatchJudge, WatchModelProvider, WatchState } from "@talos/core";
import { formatTime, MODEL_MARK_NAMES } from "../app/labels";
import { FISHY, WATCH } from "../guided/copy";
import { WATCH_WINDOW } from "./copy";
import { watchWindowRows } from "./height";
import { currentJudge, lookEmptyLine, lookEmptyTarget, WatchWindow } from "./WatchWindow";
import type { WatchWindowPort } from "./WatchWindow";

afterEach(cleanup);

const NOW = "2026-10-16T12:00:00.000Z";
const now = () => new Date(NOW);

function ago(minutes: number): string {
  return new Date(new Date(NOW).getTime() - minutes * 60_000).toISOString();
}

const REPORT = { reportId: "r-1", scannedAt: ago(120), score: 72, grade: "fair" } as const;
const NEXT = { reportId: "r-1", ruleId: "TL-MAC-001", kind: "fix" } as const;

const CALM: WatchState = {
  enabled: true,
  licensed: true,
  firstRun: false,
  hiddenLaunch: false,
  rating: "calm",
  since: ago(120),
  lastCheckAt: ago(12),
  checking: false,
  cycleIndex: 3,
  everyMinutes: 60,
  notify: true,
  pausedUntil: null,
  closeWatchUntil: null,
  unavailable: [],
  gated: [],
  items: [],
  nextCheckAt: ago(-48),
  lastChangeAt: ago(3 * 24 * 60),
  ai: { enabled: true, provider: "chatgpt" },
  judge: null,
  recentCount: 0,
  rulesSince: null,
  report: REPORT,
  next: NEXT,
};

function judge(rating: WatchState["rating"], overrides: Partial<WatchJudge> = {}): WatchJudge {
  return { provider: "chatgpt", at: ago(12), rating, reason: "The one thing still open is your unlocked disk, and it matters most on a laptop that leaves the house.", ...overrides };
}

function item(overrides: Partial<WatchItem> = {}): WatchItem {
  return {
    signalId: "sig.persistence_new",
    kind: "persistence",
    severity: "high",
    points: 6,
    change: "appeared",
    changedAt: ago(9),
    gated: false,
    snoozedUntil: null,
    hasStartupEntry: true,
    isListener: false,
    actionIds: ["act.stop_background_program"],
    modelSentence: null,
    modelProvider: null,
    ...overrides,
  };
}

const LOOK: WatchState = { ...CALM, rating: "keep_an_eye", items: [item({ signalId: "sig.dns_manual", kind: "dns", severity: "medium", points: 3, change: "changed" })], recentCount: 1 };
const ACT: WatchState = { ...CALM, rating: "act_now", items: [item(), item({ signalId: "sig.listener_new_ports", kind: "listener", isListener: true }), item({ signalId: "sig.firewall", kind: "guard" })], recentCount: 3 };
const UNREADABLE: WatchState = {
  ...CALM,
  unavailable: [
    { probeId: "probe.listeners", reason: "unsigned_build" },
    { probeId: "probe.remote_access", reason: "unsigned_build" },
    { probeId: "probe.file_sharing", reason: "unsigned_build" },
  ],
};
const FIRST_RUN: WatchState = { ...CALM, firstRun: true, since: null, lastCheckAt: null, cycleIndex: 0, nextCheckAt: null, lastChangeAt: null, report: null, next: null };
const PAUSED: WatchState = { ...CALM, pausedUntil: ago(-48) };
const LOOK_EMPTY: WatchState = { ...CALM, rating: "keep_an_eye", items: [], recentCount: 1, rulesSince: { reportId: "r-1", appeared: 1 } };

interface Fake {
  readonly port: WatchWindowPort;
  readonly openMain: ReturnType<typeof vi.fn>;
  readonly checkNow: ReturnType<typeof vi.fn>;
  push(state: WatchState): void;
}

function fakePort(state: WatchState): Fake {
  const listeners = new Set<(state: WatchState) => void>();
  const openMain = vi.fn(() => Promise.resolve());
  const checkNow = vi.fn(() => Promise.resolve());
  const port: WatchWindowPort = {
    status: () => Promise.resolve(state),
    onState: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    checkNow,
    openMain,
  };
  return { port, openMain, checkNow, push: (next) => listeners.forEach((l) => l(next)) };
}

async function renderWindow(state: WatchState) {
  const fake = fakePort(state);
  render(<WatchWindow port={fake.port} now={now} />);
  await screen.findByText(WATCH.openApp);
  await act(async () => {});
  return fake;
}

function primaries(): string[] {
  return Array.from(document.querySelectorAll(".button-primary")).map((b) => b.textContent ?? "");
}

function text(selector: string): string | null {
  return document.querySelector(selector)?.textContent ?? null;
}

/** The DOM order of the window's rows, by class, for the row-order assertions; the hidden h1 is no row. */
function rows(): string[] {
  const main = document.querySelector("main.watch");
  return Array.from(main?.children ?? [])
    .filter((el) => !el.classList.contains("visually-hidden"))
    .map((el) => el.className.split(" ")[0] ?? "");
}

/** The judge's line as a screen reader reads it: the sentence, then the model's name from the hidden span. */
function marked(reason: string, provider: WatchModelProvider = "chatgpt"): string {
  return `${reason} ${MODEL_MARK_NAMES[provider]}`;
}

/** What every state must hold: at most one primary, no field, no badge, no title, one footer link, and as many rows as height.ts sizes. */
function assertFourRows(state: WatchState): void {
  expect(document.querySelectorAll(".button-primary").length).toBeLessThanOrEqual(1);
  expect(document.querySelector("main.watch [title]")).toBeNull();
  expect(document.querySelector(".guided-model-badge")).toBeNull();
  expect(document.querySelector("input, form, textarea")).toBeNull();
  for (const gone of [".watch-ask", ".watch-connect", ".watch-checkup", ".watch-up-next", ".watch-unreadable", ".watch-item", ".watch-item-headline", ".watch-item-why", ".watch-item-more", ".watch-item-source", ".watch-item-evidence", ".watch-ask-why", ".watch-paused-line", ".watch-first-run"]) {
    expect(document.querySelector(gone), gone).toBeNull();
  }
  const footer = Array.from(document.querySelectorAll(".watch-footer .watch-link")).map((b) => b.textContent);
  expect(footer).toEqual([WATCH.openApp]);
  expect(rows().length).toBe(watchWindowRows(state).length);
}

describe("WatchWindow, calm", () => {
  it("calm: the check-up icon and word, the checked line, Check now, Open Talos Labs, nothing else", async () => {
    await renderWindow(CALM);
    expect(text(".watch-status-word")).toBe(WATCH.calm);
    expect(document.querySelector(".watch-status-act")).toBeNull();
    expect(document.querySelector(".watch-status svg")?.getAttribute("width")).toBe("20");
    expect(text(".watch-meta-checked")).toBe("Checked 10 minutes ago");
    expect(document.querySelector(".watch-meta-next")).toBeNull();
    expect(document.querySelector(".guided-model-line")).toBeNull();
    expect(primaries()).toEqual([WATCH.checkNow]);
    expect(rows()).toEqual(["watch-status", "watch-meta", "button", "watch-footer"]);
    expect(document.body.textContent).not.toContain("Last check-up");
    expect(document.body.textContent).not.toContain("Up next");
    assertFourRows(CALM);
  });

  it("calm with a stray item shows the checked line, never a headline", async () => {
    await renderWindow({ ...CALM, items: [item()] });
    expect(text(".watch-status-word")).toBe(WATCH.calm);
    expect(document.querySelector(".watch-headline")).toBeNull();
    expect(text(".watch-meta-checked")).toBe("Checked 10 minutes ago");
    expect(primaries()).toEqual([WATCH.checkNow]);
  });

  it("draws the judge's sentence as the line, with no badge and no control in it", async () => {
    await renderWindow({ ...CALM, judge: judge("calm") });
    const line = document.querySelector(".guided-model-line.watch-model-line");
    expect(line?.tagName).toBe("P");
    expect(line?.textContent).toBe(marked(judge("calm").reason));
    expect(line?.querySelector(".guided-model-badge")).toBeNull();
    expect(line?.querySelector("button, a, input")).toBeNull();
    // One child: the hidden span with the model's name, as the chat's model blocks carry it.
    expect(Array.from(line?.children ?? []).map((el) => el.outerHTML)).toEqual(['<span class="visually-hidden"> ChatGPT</span>']);
    expect(document.body.textContent).not.toMatch(/Not verified|Written by/);
    expect(document.querySelector(".watch-meta")).toBeNull();
    expect(rows()).toEqual(["watch-status", "guided-model-line", "button", "watch-footer"]);
    assertFourRows({ ...CALM, judge: judge("calm") });
  });

  it("never draws a judge whose rating differs from the state's, nor an On this Mac line on calm", async () => {
    await renderWindow({ ...CALM, judge: judge("keep_an_eye") });
    expect(document.querySelector(".guided-model-line")).toBeNull();
    expect(text(".watch-meta-checked")).toBe("Checked 10 minutes ago");
    cleanup();
    await renderWindow({ ...CALM, ai: { enabled: true, provider: "apple" }, judge: judge("calm", { provider: "apple" }) });
    expect(document.querySelector(".guided-model-line")).toBeNull();
    expect(text(".watch-meta-checked")).toBe("Checked 10 minutes ago");
    expect(currentJudge({ ...CALM, judge: judge("calm", { provider: "apple" }) })).toBeNull();
    expect(currentJudge({ ...LOOK, judge: judge("keep_an_eye", { provider: "apple" }) })).not.toBeNull();
    expect(currentJudge({ ...CALM, judge: judge("calm"), checking: true })).toBeNull();
    expect(currentJudge({ ...CALM, judge: judge("calm"), pausedUntil: ago(-30) })).toBeNull();
  });

  it("unreadable areas, the report, the next step and the AI switch draw nothing", async () => {
    await renderWindow({ ...UNREADABLE, ai: { enabled: false, provider: null }, report: null, next: null });
    expect(rows()).toEqual(["watch-status", "watch-meta", "button", "watch-footer"]);
    expect(document.body.textContent).not.toContain("couldn't check");
    expect(document.body.textContent).not.toContain("Connect");
    assertFourRows(UNREADABLE);
  });

  it("calm with no check yet reads the next-check line as its one line", async () => {
    await renderWindow({ ...CALM, lastCheckAt: null });
    expect(document.querySelector(".watch-meta-checked")).toBeNull();
    expect(text(".watch-meta-next")).toBe("Next check in about an hour");
    cleanup();
    await renderWindow({ ...CALM, lastCheckAt: null, closeWatchUntil: ago(-40) });
    expect(text(".watch-meta-next")).toBe(`Checking every 15 minutes until ${formatTime(ago(-40))}`);
  });

  it("Check now asks for a check and opens nothing", async () => {
    const fake = await renderWindow(CALM);
    fireEvent.click(screen.getByRole("button", { name: WATCH.checkNow }));
    expect(fake.checkNow).toHaveBeenCalledTimes(1);
    expect(fake.openMain).not.toHaveBeenCalled();
  });
});

describe("WatchWindow, look", () => {
  it("look: the info word with the count, the top headline as the line, Show me, no why, no more, no link", async () => {
    await renderWindow(LOOK);
    expect(text(".watch-status-word")).toBe(WATCH.lookOne);
    expect(text(".watch-headline")).toBe(FISHY.noticed.headline.dns);
    expect(document.body.textContent).not.toContain(WATCH.why.dns);
    expect(document.querySelector(".watch-meta")).toBeNull();
    expect(primaries()).toEqual([WATCH.showMe]);
    expect(rows()).toEqual(["watch-status", "watch-headline", "button", "watch-footer"]);
    assertFourRows(LOOK);
  });

  it("two items: the count in the word, the top headline alone", async () => {
    await renderWindow({ ...LOOK, items: [LOOK.items[0] as WatchItem, item({ signalId: "sig.backup_auto", kind: "backup" })] });
    expect(text(".watch-status-word")).toBe("2 things to look at");
    expect(text(".watch-headline")).toBe(FISHY.noticed.headline.dns);
    expect(document.body.textContent).not.toContain("more thing");
  });

  it("the judge's sentence replaces the headline when it rated look; a calm judge is not drawn", async () => {
    await renderWindow({ ...LOOK, judge: judge("keep_an_eye", { reason: "Two start-up changes in a day is more than this Mac usually sees." }) });
    expect(text(".guided-model-line")).toBe(marked("Two start-up changes in a day is more than this Mac usually sees."));
    expect(document.querySelector(".watch-headline")).toBeNull();
    expect(rows()).toEqual(["watch-status", "guided-model-line", "button", "watch-footer"]);
    cleanup();
    await renderWindow({ ...LOOK, judge: judge("calm") });
    expect(document.querySelector(".guided-model-line")).toBeNull();
    expect(text(".watch-headline")).toBe(FISHY.noticed.headline.dns);
  });

  it("Show me opens the main window on the chat's watch card", async () => {
    const fake = await renderWindow(LOOK);
    fireEvent.click(screen.getByRole("button", { name: WATCH.showMe }));
    expect(fake.openMain).toHaveBeenCalledWith("watch");
    expect(fake.openMain).toHaveBeenCalledTimes(1);
    expect(fake.checkNow).not.toHaveBeenCalled();
  });

  it("look with no item: the appeared count, else the changes of the last day, and Show me opening home or the week", async () => {
    const fake = await renderWindow(LOOK_EMPTY);
    expect(text(".watch-status-word")).toBe(WATCH.look);
    expect(WATCH.look).not.toMatch(/\b(one|\d+)\b/i);
    expect(text(".watch-look-empty")).toBe("Your last check-up found 1 new thing.");
    expect(primaries()).toEqual([WATCH.showMe]);
    expect(rows()).toEqual(["watch-status", "watch-look-empty", "button", "watch-footer"]);
    assertFourRows(LOOK_EMPTY);
    fireEvent.click(screen.getByRole("button", { name: WATCH.showMe }));
    expect(fake.openMain).toHaveBeenCalledWith("home");
    expect(lookEmptyLine({ ...LOOK_EMPTY, rulesSince: { reportId: "r-1", appeared: 3 } })).toBe("Your last check-up found 3 new things.");
    expect(lookEmptyLine({ ...LOOK_EMPTY, rulesSince: { reportId: "r-1", appeared: 0 } })).toBe("1 change so far today.");
    expect(lookEmptyLine({ ...LOOK_EMPTY, rulesSince: null, recentCount: 4 })).toBe("4 changes so far today.");
    expect(lookEmptyTarget({ ...LOOK_EMPTY, rulesSince: { reportId: "r-1", appeared: 2 } })).toBe("home");
    expect(lookEmptyTarget({ ...LOOK_EMPTY, rulesSince: null })).toBe("week");
    cleanup();
    const changes = await renderWindow({ ...LOOK_EMPTY, rulesSince: null, recentCount: 23 });
    expect(text(".watch-look-empty")).toBe("23 changes so far today.");
    fireEvent.click(screen.getByRole("button", { name: WATCH.showMe }));
    expect(changes.openMain).toHaveBeenCalledWith("week");
    cleanup();
    await renderWindow({ ...LOOK_EMPTY, judge: judge("keep_an_eye") });
    expect(text(".guided-model-line")).toBe(marked(judge("keep_an_eye").reason));
    expect(document.querySelector(".watch-look-empty")).toBeNull();
  });
});

describe("WatchWindow, act now", () => {
  it("act: the critical octagon in the critical colour, the top headline, See what to do, no source line", async () => {
    await renderWindow(ACT);
    const status = document.querySelector(".watch-status");
    expect(status?.classList.contains("watch-status-act")).toBe(true);
    expect(status?.querySelector("svg")).not.toBeNull();
    expect(text(".watch-status-word")).toBe(WATCH.act);
    expect(text(".watch-headline")).toBe(FISHY.noticed.headline.persistence);
    expect(document.body.textContent).not.toContain(WATCH.sourceAct);
    expect(document.body.textContent).not.toContain(FISHY.evidence);
    expect(primaries()).toEqual([WATCH.seeWhatToDo]);
    expect(rows()).toEqual(["watch-status", "watch-headline", "button", "watch-footer"]);
    assertFourRows(ACT);
  });

  it("the judge's sentence is the line for an act_now judge only", async () => {
    await renderWindow({ ...ACT, judge: judge("act_now", { reason: "A new start-up program and a new open port appeared within the same hour." }) });
    expect(rows()).toEqual(["watch-status", "guided-model-line", "button", "watch-footer"]);
    expect(text(".guided-model-line")).toBe(marked("A new start-up program and a new open port appeared within the same hour."));
    cleanup();
    await renderWindow({ ...ACT, judge: judge("keep_an_eye") });
    expect(document.querySelector(".guided-model-line")).toBeNull();
  });

  it("See what to do opens the main window on the chat's watch card", async () => {
    const fake = await renderWindow(ACT);
    fireEvent.click(screen.getByRole("button", { name: WATCH.seeWhatToDo }));
    expect(fake.openMain).toHaveBeenCalledWith("watch");
    expect(fake.openMain).toHaveBeenCalledTimes(1);
    expect(fake.checkNow).not.toHaveBeenCalled();
  });

  it("act with no item draws the count line and Show me, so one button always holds", async () => {
    const state = { ...CALM, rating: "act_now" as const, recentCount: 2, judge: judge("act_now") };
    const fake = await renderWindow(state);
    expect(text(".guided-model-line")).toBe(marked(judge("act_now").reason));
    expect(primaries()).toEqual([WATCH.showMe]);
    fireEvent.click(screen.getByRole("button", { name: WATCH.showMe }));
    expect(fake.openMain).toHaveBeenCalledWith("week");
    cleanup();
    await renderWindow({ ...state, judge: null });
    expect(text(".watch-look-empty")).toBe("2 changes so far today.");
    assertFourRows({ ...state, judge: null });
  });
});

describe("WatchWindow, first run, paused and checking", () => {
  it("first run: the sentence, Check now, Open Talos Labs; no status word, no line, no login link", async () => {
    const fake = await renderWindow(FIRST_RUN);
    expect(text(".watch-first-run-text")).toBe(WATCH.firstRun);
    expect(document.querySelector(".watch-status")).toBeNull();
    expect(document.querySelector(".watch-meta")).toBeNull();
    // The old first-run login link is gone with its string.
    expect(document.body.textContent).not.toContain("log in");
    expect(primaries()).toEqual([WATCH.checkNow]);
    expect(rows()).toEqual(["watch-first-run-text", "button", "watch-footer"]);
    assertFourRows(FIRST_RUN);
    fireEvent.click(screen.getByRole("button", { name: WATCH.checkNow }));
    expect(fake.checkNow).toHaveBeenCalledTimes(1);
    expect(fake.openMain).not.toHaveBeenCalled();
  });

  it("paused: the pause icon with the time, the checked line, Check now, nothing else", async () => {
    await renderWindow(PAUSED);
    expect(text(".watch-status-word")).toBe(`Paused until ${formatTime(PAUSED.pausedUntil as string)}`);
    expect(document.querySelector(".watch-status-act")).toBeNull();
    expect(document.querySelector(".watch-status svg")).not.toBeNull();
    expect(text(".watch-meta-checked")).toBe("Checked 10 minutes ago");
    expect(document.body.textContent).not.toContain("when the hour is up");
    expect(primaries()).toEqual([WATCH.checkNow]);
    expect(rows()).toEqual(["watch-status", "watch-meta", "button", "watch-footer"]);
    assertFourRows(PAUSED);
  });

  it("paused with items and a judge still draws only the pause, and drops the critical colour", async () => {
    await renderWindow({ ...ACT, pausedUntil: ago(-30), judge: judge("act_now") });
    expect(document.querySelector(".watch-headline")).toBeNull();
    expect(document.querySelector(".guided-model-line")).toBeNull();
    expect(text(".watch-meta-checked")).toBe("Checked 10 minutes ago");
    expect(primaries()).toEqual([WATCH.checkNow]);
    expect(text(".watch-status-word")).toContain("Paused until");
    expect(document.querySelector(".watch-status")?.classList.contains("watch-status-act")).toBe(false);
  });

  it("Check now while paused lifts the pause through the same command", async () => {
    const fake = await renderWindow(PAUSED);
    fireEvent.click(screen.getByRole("button", { name: WATCH.checkNow }));
    expect(fake.checkNow).toHaveBeenCalledTimes(1);
  });

  it("shows Checking now with the static spinner as the line in every state, in place of the judge or the headline", async () => {
    await renderWindow({ ...CALM, checking: true, judge: judge("calm") });
    const checking = document.querySelector(".watch-meta-checking");
    expect(checking?.textContent).toBe(WATCH.checking);
    expect(checking?.getAttribute("role")).toBe("status");
    expect(checking?.querySelector("svg")).not.toBeNull();
    expect(checking?.querySelector("svg.spin")).toBeNull();
    expect(document.querySelector(".guided-model-line")).toBeNull();
    expect(document.querySelector(".watch-meta-checked")).toBeNull();
    expect(rows()).toEqual(["watch-status", "watch-meta", "button", "watch-footer"]);
    cleanup();
    await renderWindow({ ...LOOK, checking: true });
    expect(text(".watch-meta-checking")).toBe(WATCH.checking);
    expect(document.querySelector(".watch-headline")).toBeNull();
    expect(primaries()).toEqual([WATCH.showMe]);
    cleanup();
    await renderWindow({ ...ACT, checking: true, judge: judge("act_now") });
    expect(text(".watch-meta-checking")).toBe(WATCH.checking);
    expect(primaries()).toEqual([WATCH.seeWhatToDo]);
  });

  it("while a check runs the button reads Checking…, aria-disabled and busy, a press asks for nothing, and Check now comes back when the cycle lands", async () => {
    const fake = await renderWindow({ ...CALM, checking: true });
    const button = screen.getByRole("button", { name: WATCH_WINDOW.checkingButton });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.getAttribute("aria-busy")).toBe("true");
    // aria-disabled, not disabled, so the focused button keeps focus.
    expect(button.hasAttribute("disabled")).toBe(false);
    for (let i = 0; i < 4; i += 1) fireEvent.click(button);
    expect(fake.checkNow).not.toHaveBeenCalled();
    act(() => fake.push({ ...CALM, checking: false, lastCheckAt: ago(1) }));
    const back = screen.getByRole("button", { name: WATCH.checkNow });
    expect(back.getAttribute("aria-disabled")).toBe("false");
    expect(back.getAttribute("aria-busy")).toBe("false");
    fireEvent.click(back);
    expect(fake.checkNow).toHaveBeenCalledTimes(1);
  });

  it("a press turns busy on the state that says a check runs, keeps focus, and taps meanwhile ask for nothing", async () => {
    const fake = await renderWindow(CALM);
    const button = screen.getByRole("button", { name: WATCH.checkNow });
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    act(() => fake.push({ ...CALM, checking: true }));
    expect(button.textContent).toBe(WATCH_WINDOW.checkingButton);
    expect(document.activeElement).toBe(button);
    for (let i = 0; i < 3; i += 1) fireEvent.click(button);
    expect(fake.checkNow).toHaveBeenCalledTimes(1);
  });

  it("the first run and a pause draw the busy button while a check runs; Show me and See what to do stay pressable", async () => {
    await renderWindow({ ...FIRST_RUN, checking: true });
    expect(text(".watch-first-run-text")).toBe(WATCH.firstRun);
    expect(primaries()).toEqual([WATCH_WINDOW.checkingButton]);
    cleanup();
    await renderWindow({ ...PAUSED, checking: true });
    expect(primaries()).toEqual([WATCH_WINDOW.checkingButton]);
    cleanup();
    const look = await renderWindow({ ...LOOK, checking: true });
    expect(screen.getByRole("button", { name: WATCH.showMe }).getAttribute("aria-disabled")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: WATCH.showMe }));
    expect(look.openMain).toHaveBeenCalledWith("watch");
    cleanup();
    await renderWindow({ ...ACT, checking: true });
    expect(screen.getByRole("button", { name: WATCH.seeWhatToDo }).getAttribute("aria-disabled")).toBe("false");
  });

  it("a launch with a saved baseline draws the last rating and the checking line until the first cycle lands, never the first-run sentence", async () => {
    // Rust's launch_state: firstRun false with a saved cycle, the saved rating, no check yet this run.
    const launch: WatchState = { ...CALM, checking: true, lastCheckAt: null, nextCheckAt: null, judge: null };
    const fake = await renderWindow(launch);
    expect(document.querySelector(".watch-first-run-text")).toBeNull();
    expect(text(".watch-status-word")).toBe(WATCH.calm);
    expect(text(".watch-meta-checking")).toBe(WATCH.checking);
    expect(primaries()).toEqual([WATCH_WINDOW.checkingButton]);
    act(() => fake.push({ ...launch, checking: false, lastCheckAt: ago(1) }));
    expect(document.querySelector(".watch-first-run-text")).toBeNull();
    expect(text(".watch-meta-checked")).toBe(WATCH.checkedJustNow);
    expect(primaries()).toEqual([WATCH.checkNow]);
    cleanup();
    await renderWindow({ ...launch, rating: "keep_an_eye", items: [], recentCount: 1 });
    expect(document.querySelector(".watch-first-run-text")).toBeNull();
    expect(text(".watch-status-word")).toBe(WATCH.look);
    expect(text(".watch-meta-checking")).toBe(WATCH.checking);
  });

  it("rounds to five minutes, then hours, and reads just now under the first step", async () => {
    await renderWindow({ ...CALM, lastCheckAt: ago(1) });
    expect(text(".watch-meta-checked")).toBe(WATCH.checkedJustNow);
    cleanup();
    await renderWindow({ ...CALM, lastCheckAt: ago(33) });
    expect(text(".watch-meta-checked")).toBe("Checked 35 minutes ago");
    cleanup();
    await renderWindow({ ...CALM, lastCheckAt: ago(60 * 5 + 10) });
    expect(text(".watch-meta-checked")).toBe("Checked 5 hours ago");
  });
});

describe("WatchWindow, the buttons and focus", () => {
  it("the footer link opens the main window on home and is not a guided link", async () => {
    const fake = await renderWindow(CALM);
    const footer = document.querySelector(".watch-footer");
    expect(Array.from(footer?.querySelectorAll("button") ?? []).map((b) => b.textContent)).toEqual([WATCH.openApp]);
    expect(footer?.querySelector(".guided-link")).toBeNull();
    expect(footer?.querySelector(".button-primary")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: WATCH.openApp }));
    expect(fake.openMain).toHaveBeenCalledWith("home");
    expect(fake.openMain).toHaveBeenCalledTimes(1);
    expect(fake.checkNow).not.toHaveBeenCalled();
  });

  it("follows a pushed state change from calm to act", async () => {
    const fake = await renderWindow(CALM);
    expect(primaries()).toEqual([WATCH.checkNow]);
    act(() => fake.push(ACT));
    expect(text(".watch-status-word")).toBe(WATCH.act);
    expect(primaries()).toEqual([WATCH.seeWhatToDo]);
    expect(text(".watch-headline")).toBe(FISHY.noticed.headline.persistence);
  });

  it("keeps the status live region as one node across a rating change and remounts only the inner span", async () => {
    const fake = await renderWindow(CALM);
    const status = document.querySelector(".watch-status[role='status']");
    const inner = status?.querySelector(".watch-status-inner");
    expect(inner?.querySelector(".watch-status-icon")).not.toBeNull();
    expect(inner?.querySelector(".watch-status-word")?.textContent).toBe(WATCH.calm);
    act(() => fake.push(ACT));
    const after = document.querySelector(".watch-status[role='status']");
    expect(after).toBe(status);
    expect(after?.classList.contains("watch-status-act")).toBe(true);
    const innerAfter = after?.querySelector(".watch-status-inner");
    expect(innerAfter).not.toBe(inner);
    expect(innerAfter?.querySelector(".watch-status-word")?.textContent).toBe(WATCH.act);
    expect(after?.querySelectorAll(".watch-status-inner").length).toBe(1);
    // A check with the same rating keeps the span too: only the rating keys it.
    act(() => fake.push({ ...ACT, checking: true }));
    expect(document.querySelector(".watch-status-inner")).toBe(innerAfter);
  });

  it("opens Protection for a local alert without a licence", async () => {
    const fake = await renderWindow({ ...ACT, licensed: false });
    fireEvent.click(screen.getByRole("button", { name: WATCH.seeWhatToDo }));
    expect(fake.openMain).toHaveBeenCalledWith("protection");
  });

  it("is busy until the first state", () => {
    const listeners = new Set<(state: WatchState) => void>();
    const port: WatchWindowPort = {
      status: () => new Promise(() => undefined),
      onState: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      checkNow: vi.fn(() => Promise.resolve()),
      openMain: vi.fn(() => Promise.resolve()),
    };
    render(<WatchWindow port={port} now={now} />);
    expect(document.querySelector("main.watch")?.getAttribute("aria-busy")).toBe("true");
    expect(primaries()).toEqual([]);
    act(() => listeners.forEach((l) => l(CALM)));
    expect(document.querySelector("main.watch")?.getAttribute("aria-busy")).toBeNull();
    expect(primaries()).toEqual([WATCH.checkNow]);
  });

  it("focus lands on the button on the first state and on every window focus", async () => {
    await renderWindow(CALM);
    expect(document.activeElement?.classList.contains("watch-primary")).toBe(true);
    (document.activeElement as HTMLElement).blur();
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(document.activeElement?.classList.contains("watch-primary")).toBe(true);
    cleanup();
    await renderWindow(LOOK);
    expect(document.activeElement?.textContent).toBe(WATCH.showMe);
    cleanup();
    await renderWindow(FIRST_RUN);
    expect(document.activeElement?.textContent).toBe(WATCH.checkNow);
  });

  it("every state draws one primary, four rows after the first run, no field, no badge and no title", async () => {
    const states = [CALM, LOOK, ACT, UNREADABLE, FIRST_RUN, PAUSED, LOOK_EMPTY, { ...ACT, firstRun: true }, { ...CALM, judge: judge("calm") }, { ...LOOK, judge: judge("keep_an_eye") }, { ...ACT, judge: judge("act_now") }, { ...CALM, rating: "keep_an_eye" as const }, { ...LOOK, checking: true }];
    for (const state of states) {
      await renderWindow(state);
      expect(primaries().length, JSON.stringify(state.rating)).toBe(1);
      assertFourRows(state);
      cleanup();
    }
  });

  it("names the window with one visually hidden h1, Talos Labs, in every state and while busy, and it is no row", async () => {
    const states = [CALM, LOOK, ACT, FIRST_RUN, PAUSED, LOOK_EMPTY, { ...LOOK, judge: judge("keep_an_eye") }, { ...LOOK, checking: true }];
    for (const state of states) {
      await renderWindow(state);
      const headings = document.querySelectorAll("h1, h2, h3, [role='heading']");
      expect(headings.length).toBe(1);
      const h1 = document.querySelector("main.watch > h1");
      expect(h1?.textContent).toBe(WATCH_WINDOW.heading);
      expect(h1?.className).toBe("visually-hidden");
      expect(document.querySelector("main.watch")?.firstElementChild).toBe(h1);
      // The rows and their budgets are what height.ts and tray::rows_for size, without the heading.
      expect(rows().length).toBe(watchWindowRows(state).length);
      cleanup();
    }
    expect(WATCH_WINDOW.heading).toBe("Talos Labs");
    const port: WatchWindowPort = {
      status: () => new Promise(() => undefined),
      onState: () => () => undefined,
      checkNow: vi.fn(() => Promise.resolve()),
      openMain: vi.fn(() => Promise.resolve()),
    };
    render(<WatchWindow port={port} now={now} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Talos Labs");
  });

  it("the judge's hidden mark names the model that wrote the sentence: Apple Intelligence, ChatGPT or Claude", async () => {
    for (const provider of ["apple", "chatgpt", "claude_plan"] as const) {
      await renderWindow({ ...LOOK, ai: { enabled: true, provider }, judge: judge("keep_an_eye", { provider }) });
      const mark = document.querySelector(".watch-model-line > span.visually-hidden");
      expect(mark?.textContent?.trim()).toBe(MODEL_MARK_NAMES[provider]);
      expect(text(".watch-model-line")).toBe(marked(judge("keep_an_eye").reason, provider));
      cleanup();
    }
    expect([MODEL_MARK_NAMES.apple, MODEL_MARK_NAMES.chatgpt, MODEL_MARK_NAMES.claude_plan]).toEqual(["Apple Intelligence", "ChatGPT", "Claude"]);
  });

  it("the look notification body is the fixed string the window never draws", async () => {
    await renderWindow(LOOK);
    expect(document.body.textContent).not.toContain(WATCH_WINDOW.lookNotification);
  });
});
