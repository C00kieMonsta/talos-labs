// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { DEV_MACHINE, EMPTY_GUIDED_MEMORY, FRESH_INSTALL, MACOS_CATALOG, SECTION_KEYS, buildAllowed, buildGuidedPlan, evaluate, freeFixRuleIds } from "@talos/core";
import type { GuidedMemory, GuidedPlan } from "@talos/core";
import { GRADE_LABELS } from "../../app/labels";
import { AppContext } from "../../app/context";
import { buildGate } from "../../app/gate";
import { fakeAdapters, fakeContextValue } from "../../app/testing";
import type { ChatController } from "../../chat/controller";
import type { ChatState } from "../../chat/state";
import { NOW, PROFILE, REPORT, allowedFor, openedAction, planFor, run, undoneOf } from "../../chat/testing";
import type { UseChat } from "../../chat/useChat";
import { resultSeed } from "../../checkup/rows";
import { CHECKUP } from "../copy";
import type { GuidedController, GuidedPhase } from "../state";
import { INERT_CHAT_BRIDGE } from "../testing";
import { EMPTY_BRIEF } from "../../scan/machine";
import type { ScanState } from "../../scan/machine";
import type { PacerView, RowState } from "../../scan/useScanPacer";
import { Home } from "./Home";

const flags = vi.hoisted(() => ({ chat: null as unknown, pacer: null as unknown }));
// The chat pane is the chat stage's; the home pins only that it is mounted once, beside the panel, with the one status element.
vi.mock("../../chat/ChatScreen", () => ({
  ChatScreen: ({ onScrollToRow }: { onScrollToRow?: (ruleId: string) => void }) =>
    createElement("div", { className: "guided-chat" }, createElement("button", { type: "button", className: "fake-show", onClick: () => onScrollToRow?.("TL-MAC-001") }, "Show me in the list"), createElement("div", { role: "status" })),
}));
vi.mock("../../chat/useChat", () => ({ useChat: () => flags.chat }));
// The home reads the chat that lives above the routes (chat/ChatLive.tsx).
vi.mock("../../chat/ChatLive", () => ({ useChatLive: () => ({ chat: flags.chat, setScrollToRow: () => undefined }) }));
vi.mock("../../scan/useScanPacer", () => ({ useScanPacer: () => flags.pacer }));

/** jsdom has no IntersectionObserver: a stub the test drives by hand. */
class FakeObserver {
  static last: FakeObserver | null = null;
  readonly observed: Element[] = [];
  constructor(readonly callback: (entries: { isIntersecting: boolean }[]) => void) {
    FakeObserver.last = this;
  }
  observe(el: Element) {
    this.observed.push(el);
  }
  disconnect() {
    return undefined;
  }
  fire(isIntersecting: boolean) {
    this.callback([{ isIntersecting }]);
  }
}

let stacked = false;

beforeEach(() => {
  stacked = false;
  FakeObserver.last = null;
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  window.matchMedia = ((query: string) => ({ matches: query.includes("max-width") && stacked, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
  flags.pacer = pacer();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function pacer(overrides: Partial<PacerView> = {}): PacerView {
  const all = {} as Record<string, RowState>;
  for (const key of SECTION_KEYS) all[key] = "pending";
  return { rows: all as PacerView["rows"], found: { attention: 0, review: 0 }, phase: "areas", progress: 0, revealed: 0, ...overrides };
}

function stubController(): ChatController {
  return { send: vi.fn(() => true), chip: vi.fn(), primary: vi.fn(), link: vi.fn(), checkAgain: vi.fn(), promote: vi.fn(), promoteStep: vi.fn(), stop: vi.fn(), licenceAccepted: vi.fn(), navigate: vi.fn(), draftConsumed: vi.fn(), explainState: vi.fn(), save: vi.fn(), toggleRecipe: vi.fn(), toggleLater: vi.fn(), leaveAloneRow: vi.fn(), unlockToggle: vi.fn(), scrollToRow: vi.fn(), permission: vi.fn(), reopen: vi.fn(), settled: vi.fn(), afterSettle: vi.fn(), walkNext: vi.fn(() => false), endIfDone: vi.fn(), resend: vi.fn(), resume: vi.fn() };
}

function chatOf(state: ChatState, controller = stubController()): UseChat {
  return { state, chips: [], controller, busy: false, extras: {}, forced: 0, promoted: 0, scrolledTo: null, reducedMotion: true, restored: false, nearLimit: vi.fn(), pacer: pacer(), noAi: false };
}

function controllerFor(phase: GuidedPhase, plan: GuidedPlan | null, memory: GuidedMemory = EMPTY_GUIDED_MEMORY): GuidedController {
  const chat = plan === null ? INERT_CHAT_BRIDGE : { ...INERT_CHAT_BRIDGE, plan, undone: () => undoneOf(plan), memory: () => memory };
  return { phase, start: vi.fn(), chat };
}

const READY: ScanState = { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF };

function resultState(): { state: ChatState; plan: GuidedPlan } {
  const plan = planFor(true);
  return { state: run([openedAction(plan, { resultSeed: resultSeed(plan, allowedFor(plan, true), REPORT, true) })]), plan };
}

function draw(phase: GuidedPhase, input: { chat?: UseChat; plan?: GuidedPlan | null; scan?: ScanState; licensed?: boolean; memory?: GuidedMemory } = {}) {
  flags.chat = input.chat ?? chatOf(run([]));
  const licensed = input.licensed ?? (input.plan !== undefined && input.plan !== null);
  const gate = licensed ? { licensed: true, freeFixes: [], has: () => true, fixLocked: () => false, explainLocked: () => false, watchLocked: false } : buildGate(null, { status: "none" });
  const memory = input.memory ?? EMPTY_GUIDED_MEMORY;
  const value = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate, scanState: input.scan ?? { kind: "idle", report: null, last: null }, guidedMemory: memory });
  const controller = controllerFor(phase, input.plan ?? null, memory);
  const onStart = vi.fn();
  const { container } = render(createElement(AppContext.Provider, { value }, createElement(Home, { controller, onStart })));
  return { container, controller, onStart };
}

const CHAT = (plan: GuidedPlan): GuidedPhase => ({ kind: "chat", plan, diff: null, active: null, walking: false, reminders: [] });

/* DESIGN-HOME-V2 section 1: the panel and the chat in every phase, the chat mounted once, one status element, the bar only when folded. */
describe("Home", () => {
  it("draws the panel and the chat in the ready phases and while scanning, with one status element and no bar", () => {
    const phases: GuidedPhase[] = [{ kind: "first_run" }, { kind: "stopped", cancelled: true }, { kind: "failed", error: "timeout" }, { kind: "scanning" }];
    for (const phase of phases) {
      const { container } = draw(phase);
      expect(container.querySelector(".home-split > .pane-panel > .panel"), phase.kind).not.toBeNull();
      expect(container.querySelector(".panel")?.getAttribute("data-view"), phase.kind).toBe(phase.kind === "scanning" ? "diagnosing" : "ready");
      expect(container.querySelectorAll(".home-split > .pane-chat > .guided-chat"), phase.kind).toHaveLength(1);
      expect(container.querySelectorAll("[role='status']"), phase.kind).toHaveLength(1);
      expect(container.querySelector(".panel-bar"), phase.kind).toBeNull();
      expect(container.querySelector(".pane-chat")?.getAttribute("aria-label")).toBe("Ask Talos");
      cleanup();
    }
  });

  it("the first run's button calls onStart; the stopped one calls the controller's start", () => {
    const first = draw({ kind: "first_run" });
    fireEvent.click(first.container.querySelector(".panel-foot .button-primary") as HTMLButtonElement);
    expect(first.onStart).toHaveBeenCalledTimes(1);
    cleanup();
    const stopped = draw({ kind: "stopped", cancelled: true });
    fireEvent.click(stopped.container.querySelector(".panel-foot .button-primary") as HTMLButtonElement);
    expect(stopped.controller.start).toHaveBeenCalledTimes(1);
    expect(stopped.onStart).not.toHaveBeenCalled();
  });

  it("the panel and the chat pane are two landmarks with their own names, and no two named regions on the home share one", () => {
    const { state, plan } = resultState();
    const { container } = draw(CHAT(plan), { chat: chatOf(state), plan, scan: READY });
    expect(container.querySelector("section.panel")?.getAttribute("aria-label")).toBe(CHECKUP.eyebrow);
    expect(container.querySelector("section.pane-chat")?.getAttribute("aria-label")).toBe("Ask Talos");
    const names = [...container.querySelectorAll("[role='region'], section[aria-label]")].map((el) => el.getAttribute("aria-label"));
    expect(names.length).toBeGreaterThanOrEqual(2);
    expect(new Set(names).size).toBe(names.length);
  });

  it("once the check landed the panel draws the result beside the chat, and the chat's Show me in the list flashes the panel row", () => {
    const { state, plan } = resultState();
    const { container } = draw(CHAT(plan), { chat: chatOf(state), plan, scan: READY });
    expect(container.querySelector(".panel")?.getAttribute("data-view")).toBe("result");
    expect(container.querySelectorAll(".panel .row").length).toBeGreaterThan(0);
    expect(container.querySelectorAll(".button-primary:not(.quiet)")).toHaveLength(1);
    expect(container.querySelector(".panel-bar")).toBeNull();
    Element.prototype.scrollIntoView = vi.fn();
    fireEvent.click(container.querySelector("button.fake-show") as HTMLButtonElement);
    expect(container.querySelector(".panel .row[data-rule-id='TL-MAC-001']")?.getAttribute("data-flash")).toBe("true");
  });

  it("stacked and scrolled past the band, the bar is drawn with the one primary and the foot's goes quiet; the chevron scrolls the band back", () => {
    stacked = true;
    const { state, plan } = resultState();
    const { container } = draw(CHAT(plan), { chat: chatOf(state), plan, scan: READY });
    const observer = FakeObserver.last;
    expect(observer).not.toBeNull();
    expect(observer?.observed[0]?.classList.contains("panel-head")).toBe(true);
    expect(container.querySelector(".panel-bar")).toBeNull();
    act(() => observer?.fire(false));
    const bar = container.querySelector(".pane-chat > .panel-bar");
    expect(bar).not.toBeNull();
    expect(bar?.querySelector(".panel-bar-text small")?.textContent).toContain(CHECKUP.bar.ticked.replace("{n}", String(container.querySelectorAll(".panel .cb:checked").length)));
    expect(container.querySelectorAll(".button-primary:not(.quiet)")).toHaveLength(1);
    expect(container.querySelector(".panel-bar .button-primary:not(.quiet)")).not.toBeNull();
    expect(container.querySelector(".panel-foot .button-primary.quiet")).not.toBeNull();
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    fireEvent.click(bar?.querySelector("button[title='Show the list']") as HTMLButtonElement);
    expect(scroll).toHaveBeenCalledTimes(1);
    act(() => observer?.fire(true));
    expect(container.querySelector(".panel-bar")).toBeNull();
    expect(container.querySelector(".panel-foot .button-primary.quiet")).toBeNull();
  });

  /* N5: the folded bar's count is the band's, locked rows included, and one item reads in the singular. */
  it("unlicensed, the folded bar counts what the band counts, the locked rows included", () => {
    stacked = true;
    const plan = planFor(false);
    const state = run([openedAction(plan, { resultSeed: resultSeed(plan, allowedFor(plan, false), REPORT, false), licensed: false })]);
    const { container } = draw(CHAT(plan), { chat: chatOf(state), plan, scan: READY, licensed: false });
    act(() => FakeObserver.last?.fire(false));
    const grade = GRADE_LABELS[REPORT.score.grade ?? "poor"];
    const rows = container.querySelectorAll(".panel li.row[data-rule-id]").length;
    expect(container.querySelectorAll(".panel li.row-locked").length).toBeGreaterThan(0);
    expect(container.querySelector("h1.panel-title")?.textContent).toBe(`${rows} things to fix. Your Mac: ${grade}.`);
    expect(container.querySelector(".panel-bar-text")?.firstChild?.textContent).toBe(`${rows} things to fix · ${grade}`);
  });

  it("the owner's state (fresh-install, licensed, 001 and 002 put off, 003 left): the band and the folded bar both read 1 thing to fix", () => {
    stacked = true;
    const report = evaluate(FRESH_INSTALL, MACOS_CATALOG, { now: NOW, os: "macos" });
    const memory: GuidedMemory = { ...EMPTY_GUIDED_MEMORY, snoozed: { "TL-MAC-001": "2099-01-01T00:00:00.000Z", "TL-MAC-002": "2099-01-01T00:00:00.000Z" }, accepted: { "TL-MAC-003": NOW } };
    const gateIn = { freeFixes: freeFixRuleIds(report), licensed: true };
    const plan = buildGuidedPlan(report, gateIn, PROFILE, memory, NOW);
    const allowed = buildAllowed({ plan, report, gate: gateIn, scanReady: true, watchEnabled: true, memory, doneStepIds: [], watchItems: [] });
    const state = run([openedAction(plan, { resultSeed: resultSeed(plan, allowed, report, true) })]);
    const scan: ScanState = { kind: "ready", report, state: FRESH_INSTALL, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF };
    const { container } = draw(CHAT(plan), { chat: chatOf(state), plan, scan, memory });
    act(() => FakeObserver.last?.fire(false));
    const grade = GRADE_LABELS[report.score.grade ?? "poor"];
    expect(container.querySelectorAll(".panel li.row[data-rule-id]")).toHaveLength(1);
    expect(container.querySelector("h1.panel-title")?.textContent).toBe(`1 thing to fix. Your Mac: ${grade}.`);
    expect(container.querySelector(".panel-bar-text")?.firstChild?.textContent).toBe(`1 thing to fix · ${grade}`);
    expect(container.querySelector(".panel-head .panel-aside")).not.toBeNull();
  });

  it("wide, the band scrolling out never folds", () => {
    const { state, plan } = resultState();
    const { container } = draw(CHAT(plan), { chat: chatOf(state), plan, scan: READY });
    act(() => FakeObserver.last?.fire(false));
    expect(container.querySelector(".panel-bar")).toBeNull();
  });

});
