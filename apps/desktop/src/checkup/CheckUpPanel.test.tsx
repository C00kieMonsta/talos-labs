// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BATCH_MACHINE, DEV_MACHINE, FILEVAULT_ON, MACOS_CATALOG, SECTION_KEYS, buildAllowed, buildGuidedPlan, evaluate } from "@talos/core";
import type { GuidedMemory, GuidedPlan, RuleId } from "@talos/core";
import { AppContext } from "../app/context";
import { GRADE_LABELS, SCAN_ERROR_LABELS } from "../app/labels";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import type { ChatController } from "../chat/controller";
import { reduce } from "../chat/reduce";
import type { ChatState } from "../chat/state";
import { AT, BATCH_REPORT, NOW, PROFILE, READING, REPORT, allowedFor, allowedForBatch, openedAction, planFor, planForBatch, run, stepById, undoneOf } from "../chat/testing";
import type { UseChat } from "../chat/useChat";
import { ACCEPT, ACTIVITY, BATCH, CHAT, CHECKUP, DAILY, END, FAILED, FIRST_RUN, FIX, PERMISSION, QUESTION, RECIPE, RESULT, SHOW, STOPPED, WATCH_ON } from "../guided/copy";
import { guidedFor } from "../guided/plan";
import type { GuidedController, GuidedPhase } from "../guided/state";
import { INERT_CHAT_BRIDGE } from "../guided/testing";
import { EMPTY_BRIEF } from "../scan/machine";
import type { ScanState } from "../scan/machine";
import type { PermissionCardState } from "../scan/useCapabilityPoll";
import type { PacerView, RowState } from "../scan/useScanPacer";
import { DEFAULT_SETTINGS } from "../settings";
import { CheckUpPanel } from "./CheckUpPanel";
import { HomeBar } from "../guided/screens/HomeBar";
import { panelViewOf } from "./derive";
import { seedForStep } from "../chat/cards";
import { fakeBatchPlan } from "../app/testing";
import { resultSeed } from "./rows";
import { DEV_BUILD_FDA_COPY } from "../screens/Settings";
import { EMPTY_GUIDED_MEMORY } from "@talos/core";
import { stubGate } from "../app/gate.testing";

afterEach(() => {
  cleanup();
  delete window.__talosDemoPace;
});

const READY: ScanState = { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF };
/** The batch machine's scan: its plan starts with batch [TL-MAC-013, TL-MAC-032]; the dev machine's has no batch. */
const READY_B: ScanState = { ...READY, report: BATCH_REPORT, state: BATCH_MACHINE };

function stubController(): ChatController {
  return { reviewRule: vi.fn(() => false), send: vi.fn(() => true), chip: vi.fn(), primary: vi.fn(), link: vi.fn(), checkAgain: vi.fn(), cancelWatch: vi.fn(), promote: vi.fn(), promoteStep: vi.fn(), stop: vi.fn(), licenceAccepted: vi.fn(), navigate: vi.fn(), draftConsumed: vi.fn(), explainState: vi.fn(), save: vi.fn(), toggleRecipe: vi.fn(), toggleLater: vi.fn(), leaveAloneRow: vi.fn(), unlockToggle: vi.fn(), scrollToRow: vi.fn(), permission: vi.fn(), reopen: vi.fn(), settled: vi.fn(), afterSettle: vi.fn(), walkNext: vi.fn(() => false), endIfDone: vi.fn(), resend: vi.fn(), resume: vi.fn() };
}

function chatOf(state: ChatState, controller = stubController(), view: PacerView = pacer()): UseChat {
  // The panel reads the hook's pacer (one reveal timer); the diagnosing cases hand theirs in here.
  return { state, chips: [], controller, busy: false, extras: {}, forced: 0, promoted: 0, scrolledTo: null, reducedMotion: true, restored: false, nearLimit: vi.fn(), pacer: view, noAi: false };
}

function guided(phase: GuidedPhase, plan: GuidedPlan | null, done: readonly string[] = [], fixed: readonly RuleId[] = [], permission: PermissionCardState = "not_granted", memory: GuidedMemory = EMPTY_GUIDED_MEMORY, leftAlone: readonly RuleId[] = []): GuidedController {
  const chat = plan === null ? INERT_CHAT_BRIDGE : { ...INERT_CHAT_BRIDGE, plan, fixed, leftAlone, memory: () => memory, doneStepIds: done, undone: () => undoneOf(plan, done), permission, markPermissionAsked: vi.fn(), run: vi.fn(), reopen: vi.fn() };
  return { phase, start: vi.fn(), chat };
}

type DrawOptions = { licensed?: boolean; scan?: ScanState; developer?: boolean; plan?: GuidedPlan | null; folded?: boolean; done?: readonly string[]; fixed?: readonly RuleId[]; bar?: boolean; permission?: PermissionCardState; bundled?: boolean; asked?: boolean; memory?: GuidedMemory; leftAlone?: readonly RuleId[] };

/** The panel's tree for a phase and a chat state; `draw` renders it and `redraw` re-renders the same root with another. */
function tree(phase: GuidedPhase, chat: UseChat, options: DrawOptions = {}) {
  const licensed = options.licensed ?? true;
  const settings = { ...DEFAULT_SETTINGS, onboarded: true, developer: { ...DEFAULT_SETTINGS.developer, enabled: options.developer === true } };
  const memory = options.memory ?? EMPTY_GUIDED_MEMORY;
  const guidedMemory = options.asked === true ? { ...memory, permissionAskedAt: { full_disk_access: "2026-10-18T10:00:00.000Z" } } : memory;
  const base = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: stubGate(licensed), scanState: options.scan ?? READY, settings, guidedMemory });
  const value = options.bundled === undefined ? base : { ...base, capabilities: { fullDiskAccess: false, automation: "granted" as const, bundled: options.bundled } };
  const controller = guided(phase, options.plan === undefined ? planFor(licensed) : options.plan, options.done, options.fixed, options.permission, guidedMemory, options.leftAlone);
  const onStart = vi.fn();
  const onShowList = vi.fn();
  // The folded bar is Home's to draw at the top of the chat pane; here it sits beside the panel so the window's one-primary rule can be read.
  const view = panelViewOf(controller.phase, chat.state, options.scan ?? READY, licensed, { fixed: 0, undone: 0, watchOn: false });
  const bar = options.bar === true ? createElement(HomeBar, { view, licensed, onStart, handlers: chat.controller, onShowList }) : null;
  const element = createElement(AppContext.Provider, { value }, createElement(CheckUpPanel, { chat, controller, onStart, folded: options.folded }), bar);
  return { element, onStart, onShowList, controller };
}

function draw(phase: GuidedPhase, chat: UseChat, options: DrawOptions = {}) {
  const first = tree(phase, chat, options);
  const { container, rerender } = render(first.element);
  const redraw = (nextPhase: GuidedPhase, nextChat: UseChat, nextOptions: DrawOptions = {}) => rerender(tree(nextPhase, nextChat, nextOptions).element);
  return { container, onStart: first.onStart, onShowList: first.onShowList, controller: first.controller, redraw };
}

const CHAT_PHASE = (plan: GuidedPlan): GuidedPhase => ({ kind: "chat", plan, diff: null, active: null, walking: false, reminders: [] });

function resultState(licensed: boolean, batch = false): { state: ChatState; plan: GuidedPlan; id: string } {
  const plan = batch ? planForBatch(licensed) : planFor(licensed);
  const seed = batch ? resultSeed(plan, allowedForBatch(plan, licensed), BATCH_REPORT, licensed) : resultSeed(plan, allowedFor(plan, licensed), REPORT, licensed);
  const state = run([openedAction(plan, { resultSeed: seed })]);
  const card = state.messages.find((m) => m.kind === "card" && m.card.kind === "result");
  if (card === undefined) throw new Error("no result card");
  return { state, plan, id: card.id };
}

const primaries = (container: HTMLElement) => container.querySelectorAll(".button-primary:not(.quiet)");

function pacer(overrides: Partial<PacerView> = {}, rows: Partial<Record<string, RowState>> = {}): PacerView {
  const all = {} as Record<string, RowState>;
  for (const key of SECTION_KEYS) all[key] = rows[key] ?? "pending";
  return { rows: all as PacerView["rows"], found: { attention: 0, review: 0 }, phase: "areas", progress: 0, revealed: 0, ...overrides };
}

/* DESIGN-HOME-V2 section 2: the panel's ready, diagnosing and result views. */
describe("CheckUpPanel: ready", () => {
  it("first run: the band's title and lead, one primary that calls onStart, the meta line, no status element and no Details", () => {
    const { container, onStart } = draw({ kind: "first_run" }, chatOf(run([])), { plan: null });
    expect(container.querySelector(".panel")?.getAttribute("data-view")).toBe("ready");
    expect(container.querySelector("h1.panel-title")?.textContent).toBe(FIRST_RUN.title);
    expect(container.querySelector(".panel-lead")?.textContent).toBe(FIRST_RUN.body);
    expect(container.querySelector(".eyebrow")?.textContent).toBe(CHECKUP.eyebrow);
    expect(primaries(container)).toHaveLength(1);
    expect(container.querySelector(".panel-foot .meta")?.textContent).toBe(FIRST_RUN.meta);
    expect(container.querySelectorAll("[role='status']")).toHaveLength(0);
    expect(container.querySelector(".guided-link")).toBeNull();
    expect(container.querySelector("[data-testid='hero-spiral']")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: FIRST_RUN.button }));
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("stopped and failed read their lines and call the controller's start; the Developer error line draws on failed only", () => {
    const stopped = draw({ kind: "stopped", cancelled: true }, chatOf(run([])), { plan: null, developer: true });
    expect(stopped.container.querySelector("h1.panel-title")?.textContent).toBe(STOPPED.title);
    expect(stopped.container.querySelector(".panel-lead")).toBeNull();
    expect(stopped.container.querySelector(".panel-foot .meta")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: STOPPED.button }));
    expect(stopped.controller.start).toHaveBeenCalledTimes(1);
    cleanup();
    const failed = draw({ kind: "failed", error: "timeout" }, chatOf(run([])), { plan: null, developer: true });
    expect(failed.container.querySelector("h1.panel-title")?.textContent).toBe(FAILED.title);
    expect(failed.container.querySelector(".panel-lead")?.textContent).toBe(FAILED.body);
    expect(failed.container.querySelector(".panel-foot .meta")?.textContent).toBe(SCAN_ERROR_LABELS.timeout);
    expect(screen.getByRole("button", { name: FAILED.button })).toBeTruthy();
    expect(primaries(failed.container)).toHaveLength(1);
  });
});

describe("CheckUpPanel: diagnosing", () => {
  it("draws the 17 areas with their state, the count, the lock line, no primary, and speaks the progress through explainState", () => {
    const view = pacer({ revealed: 9, progress: 9 / 17, found: { attention: 3, review: 0 } }, { diskEncryption: "attention", firewall: "attention", platformIntegrity: "fine", malwareProtection: "fine", updates: "attention", screenLock: "checking" });
    const controller = stubController();
    const { container } = draw({ kind: "scanning" }, chatOf(run([]), controller, view), { plan: null, scan: { kind: "idle", last: null } });
    expect(container.querySelector(".panel")?.getAttribute("data-view")).toBe("diagnosing");
    expect(container.querySelector("h1.panel-title")?.textContent).toBe(CHECKUP.diagnosingTitle);
    expect(container.querySelector(".panel-lead")?.textContent).toBe("Reading 17 areas. 9 of 17 done.");
    expect(container.querySelectorAll("ul.areas li.area")).toHaveLength(17);
    expect(container.querySelectorAll("li.area[data-s='found']")).toHaveLength(3);
    expect(container.querySelectorAll("li.area[data-s='done']")).toHaveLength(2);
    expect(container.querySelectorAll("li.area[data-s='active']")).toHaveLength(1);
    expect(container.querySelectorAll("li.area[data-s='pending']")).toHaveLength(11);
    expect(container.querySelector("li.area[data-s='found'] .area-text")?.textContent).toBe(CHECKUP.areas.diskEncryption);
    expect(container.querySelector(".panel-count .count")?.textContent).toContain("3");
    expect(container.querySelector(".panel-count .meta")?.textContent).toBe(CHECKUP.foundSoFar);
    expect(container.querySelector(".bar")?.classList.contains("bar-shimmer")).toBe(true);
    expect(container.querySelector(".meta-line")?.textContent).toBe(CHECKUP.privacy);
    expect(container.querySelector(".button-primary")).toBeNull();
    expect(container.querySelector(".panel-foot")).toBeNull();
    expect(container.querySelectorAll("[role='status']")).toHaveLength(0);
    expect(controller.explainState).toHaveBeenCalledWith("Checking your Mac. 9 of 17 areas.");
  });

  it("reads Nearly done in the preparing phase and the Automation line while the login items row prompts; no shimmer under reduced motion", () => {
    const controller = stubController();
    const preparing = draw({ kind: "scanning" }, chatOf(run([]), controller, pacer({ revealed: 17, phase: "preparing", progress: 1 })), { plan: null, scan: { kind: "idle", last: null } });
    expect(preparing.container.querySelector("h1.panel-title")?.textContent).toBe(CHAT.progressPreparing);
    expect(controller.explainState).toHaveBeenCalledWith(CHAT.progressPreparing);
    cleanup();
    window.__talosDemoPace = 0;
    const prompting = draw({ kind: "scanning" }, chatOf(run([]), stubController(), pacer({ revealed: 4 }, { loginItems: "prompting" })), { plan: null, scan: { kind: "idle", last: null } });
    expect(prompting.container.querySelector(".panel-lead")?.textContent).toBe(CHAT.progressPrompting);
    expect(prompting.container.querySelector(".bar")?.classList.contains("bar-shimmer")).toBe(false);
    expect(prompting.container.querySelector(".area.msg-in")).toBeNull();
  });
});

describe("CheckUpPanel: one spinner and the focus after a primary", () => {
  it("draws the spinner on the first active area only: the login items row while it prompts, the hollow dot on the rows the clock has reached", () => {
    const view = pacer({ revealed: 4 }, { diskEncryption: "fine", firewall: "attention", platformIntegrity: "fine", malwareProtection: "fine", loginItems: "prompting", backup: "checking", browsers: "checking", ssh: "checking" });
    const { container } = draw({ kind: "scanning" }, chatOf(run([]), stubController(), view), { plan: null, scan: { kind: "idle", last: null } });
    expect(container.querySelectorAll("li.area[data-s='active']")).toHaveLength(1);
    expect(container.querySelector("li.area[data-s='active'] .area-text")?.textContent).toBe(CHECKUP.areas.loginItems);
    expect(container.querySelectorAll("li.area[data-s='pending']")).toHaveLength(12);
  });

  it("Check my Mac and Fix these for me: the pressed primary unmounts and the band's title takes focus", () => {
    const first = draw({ kind: "first_run" }, chatOf(run([])), { plan: null });
    const start = screen.getByRole("button", { name: FIRST_RUN.button });
    start.focus();
    fireEvent.click(start);
    first.redraw({ kind: "scanning" }, chatOf(run([])), { plan: null, scan: { kind: "idle", last: null } });
    expect(document.activeElement?.classList.contains("panel-title")).toBe(true);
    cleanup();
    const { state, plan, id } = resultState(true);
    const result = draw(CHAT_PHASE(plan), chatOf(state));
    const fix = screen.getByRole("button", { name: BATCH.button });
    fix.focus();
    fireEvent.click(fix);
    result.redraw(CHAT_PHASE(plan), chatOf(reduce(state, { type: "card_started", cardId: id })));
    expect(result.container.querySelector(".panel")?.getAttribute("data-view")).toBe("working");
    expect(document.activeElement?.classList.contains("panel-title")).toBe(true);
  });

  it("a valid licence key: the field held focus, the first row's tick takes it once the locks are gone", () => {
    const free = resultState(false);
    const { container, redraw } = draw(CHAT_PHASE(free.plan), chatOf({ ...free.state, unlockOpen: true }), { licensed: false });
    expect(document.activeElement).toBe(container.querySelector(".licence input"));
    const paid = resultState(true);
    redraw(CHAT_PHASE(paid.plan), chatOf(paid.state), { licensed: true });
    expect(container.querySelector(".licence")).toBeNull();
    expect(document.activeElement).toBe(container.querySelector("li.row input.cb"));
  });
});

describe("CheckUpPanel: result", () => {
  it("licensed: the title with the grade, the urgent line and its icon, the ring, eight rows with seven ticked and their notes, the by-hand row's Show me how, one primary, Details", () => {
    const { state, plan, id } = resultState(true);
    const controller = stubController();
    const { container } = draw(CHAT_PHASE(plan), chatOf(state, controller));
    expect(container.querySelector(".panel")?.getAttribute("data-view")).toBe("result");
    expect(container.querySelector("h1.panel-title")?.textContent).toMatch(/^8 things to fix\. Your Mac: /);
    expect(container.querySelector(".panel-urgent")?.textContent).toBe(RESULT.urgent);
    expect(container.querySelector(".panel-urgent svg")).not.toBeNull();
    expect(container.querySelector(".ring .ring-value")?.textContent).toBeTruthy();
    expect(container.querySelectorAll("ul.rows[data-result] li.row")).toHaveLength(8);
    expect(container.querySelectorAll("li.row input[type='checkbox']:checked")).toHaveLength(7);
    expect(container.querySelector("li.row[data-sev='critical'] .sev")).not.toBeNull();
    // Six panes carry their note; 032 is a plain fix. 011 is fixed by hand: no tick, its link opens the finding.
    expect(container.querySelectorAll(".row-note")).toHaveLength(6);
    expect(container.querySelectorAll(".row-link")).toHaveLength(1);
    expect(container.querySelector("li.row-steps[data-rule-id='TL-MAC-011'] .row-link")?.textContent).toBe(RESULT.showHow);
    expect(container.querySelector(".password")).toBeNull();
    expect(primaries(container)).toHaveLength(1);
    expect(primaries(container)[0]?.textContent).toBe(BATCH.button);
    // The permission line adds its own link under the rows; the foot holds Details alone.
    expect(container.querySelectorAll(".panel-foot .guided-link")).toHaveLength(1);
    expect(container.querySelectorAll("[role='status']")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: BATCH.button }));
    expect(controller.primary).toHaveBeenCalledWith(id);
    fireEvent.click(screen.getByRole("button", { name: END.fullCheckUp }));
    expect(controller.navigate).toHaveBeenCalledWith({ name: "overview" });
    fireEvent.click(container.querySelectorAll("li.row input")[1] as HTMLInputElement);
    expect(controller.toggleRecipe).toHaveBeenCalledWith(id, "TL-MAC-002");
    fireEvent.click(screen.getByRole("button", { name: RESULT.showHow }));
    expect(controller.navigate).toHaveBeenCalledWith({ name: "finding", ruleId: "TL-MAC-011" });
  });

  it("does not carry the top fade from a scrolled result into a fresh working body", () => {
    const { state, plan, id } = resultState(true, true);
    const result = draw(CHAT_PHASE(plan), chatOf(state), { plan, scan: READY_B });
    const before = result.container.querySelector(".panel-body") as HTMLDivElement;
    before.scrollTop = 24;
    fireEvent.scroll(before);
    expect(before.classList.contains("scrolled")).toBe(true);

    result.redraw(CHAT_PHASE(plan), chatOf(reduce(state, { type: "card_started", cardId: id })), { plan, scan: READY_B });
    const after = result.container.querySelector(".panel-body") as HTMLDivElement;
    expect(after).not.toBe(before);
    expect(after.scrollTop).toBe(0);
    expect(after.classList.contains("scrolled")).toBe(false);
  });

  it("marks the body while rows sit below its fold and drops the mark once scrolled to the end", () => {
    const { state, plan } = resultState(true);
    const { container } = draw(CHAT_PHASE(plan), chatOf(state));
    const body = container.querySelector(".panel-body") as HTMLDivElement;
    expect(body.classList.contains("more")).toBe(false);
    // jsdom lays nothing out, so the body's sizes are set by hand.
    Object.defineProperty(body, "scrollHeight", { configurable: true, value: 600 });
    Object.defineProperty(body, "clientHeight", { configurable: true, value: 300 });
    body.scrollTop = 0;
    fireEvent.scroll(body);
    expect(body.classList.contains("more")).toBe(true);
    expect(body.classList.contains("scrolled")).toBe(false);
    body.scrollTop = 300;
    fireEvent.scroll(body);
    expect(body.classList.contains("more")).toBe(false);
    expect(body.classList.contains("scrolled")).toBe(true);
  });

  it("an unticked row draws Leave it alone in place of its note and the link lands the accept card; the row link count is the unticked rows plus the by-hand row", () => {
    const { state, plan, id } = resultState(true);
    const controller = stubController();
    const unticked = reduce(reduce(state, { type: "recipe_toggled", cardId: id, ruleId: "TL-MAC-026" }), { type: "recipe_toggled", cardId: id, ruleId: "TL-MAC-003" });
    const { container } = draw(CHAT_PHASE(plan), chatOf(unticked, controller));
    expect(container.querySelectorAll("li.row.row-unticked")).toHaveLength(2);
    expect(container.querySelectorAll(".row-link")).toHaveLength(3);
    expect(container.querySelectorAll(".row-note")).toHaveLength(4);
    fireEvent.click(container.querySelector("li.row.row-unticked .row-link") as HTMLButtonElement);
    expect(controller.leaveAloneRow).toHaveBeenCalledWith(id, "TL-MAC-026");
  });

  it("free: the disk's row alone, ticked, then the count line with Unlock and no hidden line; Unlock toggles the field, which draws Buy a licence", () => {
    const { state, plan, id } = resultState(false);
    const controller = stubController();
    const { container } = draw(CHAT_PHASE(plan), chatOf(state, controller), { licensed: false });
    expect(container.querySelector("h1.panel-title")?.textContent).toMatch(/^8 things to fix\. Your Mac: /);
    expect(container.querySelector(".panel-urgent")?.textContent).toBe(RESULT.urgentOne);
    expect(container.querySelectorAll("li.row")).toHaveLength(1);
    expect(container.querySelectorAll("li.row-locked")).toHaveLength(0);
    expect(container.querySelectorAll("li.row input:checked")).toHaveLength(1);
    expect(container.querySelector("li.row .row-note")?.textContent).toBe(RESULT.noteShow);
    expect(container.querySelector(".unlock span")?.textContent).toBe("7 more things to fix in the full version.");
    expect(container.querySelector(".panel-note[data-note='hidden']")).toBeNull();
    // The row link count: the unticked rows (none) plus one for Unlock.
    expect(container.querySelectorAll(".row-link")).toHaveLength(1);
    expect(container.querySelector(".licence")).toBeNull();
    // The one ticked row is a pane, so the primary shows where; free never draws Fix these for me (DESIGN-TIERS 1.1).
    expect(primaries(container)[0]?.textContent).toBe(SHOW.button);
    expect(container.textContent).not.toContain(BATCH.button);
    fireEvent.click(screen.getByRole("button", { name: RESULT.unlock }));
    expect(controller.unlockToggle).toHaveBeenCalledWith(id);
    cleanup();
    const open = draw(CHAT_PHASE(plan), chatOf({ ...state, unlockOpen: true }, controller), { licensed: false });
    expect(open.container.querySelector(".licence input")).not.toBeNull();
    expect(open.container.querySelector(".licence .licence-buy")?.textContent).toBe("Buy a licence");
    expect(open.container.querySelectorAll(".row-link")).toHaveLength(0);
    expect(primaries(open.container)).toHaveLength(1);
  });

  it("free with the disk unticked: the primary is a disabled Show me where", () => {
    const { state, plan, id } = resultState(false);
    const unticked = reduce(state, { type: "recipe_toggled", cardId: id, ruleId: "TL-MAC-001" });
    const { container } = draw(CHAT_PHASE(plan), chatOf(unticked), { licensed: false });
    const disabled = container.querySelector(".panel-foot .button-primary[disabled]");
    expect(disabled?.textContent).toBe(SHOW.button);
  });

  it("free on filevault-on: no row, the alone count line, no urgent line, and the Full check-up as the one primary", () => {
    const report = evaluate(FILEVAULT_ON, MACOS_CATALOG, { now: NOW, os: "macos" });
    const plan = buildGuidedPlan(report, { licensed: false }, PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    const allowed = buildAllowed({ plan, report, gate: { licensed: false }, scanReady: true, watchEnabled: false, memory: EMPTY_GUIDED_MEMORY, doneStepIds: [] });
    const state = run([openedAction(plan, { resultSeed: resultSeed(plan, allowed, report, false), licensed: false })]);
    const controller = stubController();
    const scan: ScanState = { ...READY, report, state: FILEVAULT_ON };
    const { container } = draw(CHAT_PHASE(plan), chatOf(state, controller), { licensed: false, plan, scan });
    expect(container.querySelector("h1.panel-title")?.textContent).toBe(`7 things to fix. Your Mac: ${GRADE_LABELS[report.score.grade ?? "poor"]}.`);
    expect(container.querySelector(".panel-urgent")).toBeNull();
    expect(container.querySelectorAll("li.row")).toHaveLength(0);
    expect(container.querySelector(".unlock span")?.textContent).toBe("All 7 are in the full version.");
    expect(primaries(container)).toHaveLength(1);
    expect(primaries(container)[0]?.textContent).toBe(END.fullCheckUp);
    fireEvent.click(primaries(container)[0] as HTMLElement);
    expect(controller.navigate).toHaveBeenCalledWith({ name: "overview" });
    // The chat's opening: the count, then the alone line with Unlock in place of the tick line (DESIGN-TIERS 1.1).
    const opening = state.messages.find((m) => m.kind === "app" && m.label === "opening");
    expect(opening?.kind === "app" && opening.body).toBe("I found 7 things.");
    expect(state.messages.find((m) => m.kind === "notice")).toMatchObject({ text: "All 7 are in the full version.", wayOut: { kind: "link", label: RESULT.unlock, route: { name: "settings" } } });
  });

  it("the accept card in the panel slot holds the one primary and the foot's goes quiet; the folded bar quiets it too", () => {
    const { state, plan, id } = resultState(true);
    const controller = stubController();
    const withAccept = reduce(reduce(state, { type: "recipe_toggled", cardId: id, ruleId: "TL-MAC-026" }), { type: "card_appended", at: AT, seed: { card: { kind: "accept", ruleId: "TL-MAC-026", ruleIds: ["TL-MAC-026"], severity: "medium" }, step: null, item: null, slot: "panel" } });
    const { container } = draw(CHAT_PHASE(plan), chatOf(withAccept, controller));
    expect(container.querySelectorAll(".button-primary")).toHaveLength(2);
    expect(primaries(container)).toHaveLength(1);
    expect(container.querySelector(".walk h2.walk-headline")?.textContent).toBe(CHECKUP.acceptTitle);
    expect(container.querySelector(".walk .walk-why")?.textContent).toBe(CHAT.acceptBody);
    expect(container.querySelector(".panel-foot .button-primary")?.classList.contains("quiet")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: ACCEPT.primary }));
    expect(controller.link).toHaveBeenCalled();
    cleanup();
    const folded = draw(CHAT_PHASE(plan), chatOf(state, controller), { folded: true });
    expect(primaries(folded.container)).toHaveLength(0);
    expect(folded.container.querySelector(".panel-foot .button-primary")?.classList.contains("quiet")).toBe(true);
  });

  it("with nothing ticked the primary is disabled; with nothing to fix the band names the grade and the foot holds Details only", () => {
    const { state, plan, id } = resultState(true);
    // 011 is fixed by hand and has no tick to toggle.
    const none = ["TL-MAC-002", "TL-MAC-032", "TL-MAC-003", "TL-MAC-022", "TL-MAC-026", "TL-MAC-001", "TL-MAC-010"].reduce((s, ruleId) => reduce(s, { type: "recipe_toggled", cardId: id, ruleId: ruleId as never }), state);
    const { container } = draw(CHAT_PHASE(plan), chatOf(none));
    expect((container.querySelector(".panel-foot .button-primary") as HTMLButtonElement).disabled).toBe(true);
    // Seven Leave it alone links and the by-hand row's Show me how.
    expect(container.querySelectorAll(".row-link")).toHaveLength(8);
    cleanup();
    const seed = resultSeed(plan, allowedFor(plan, true), REPORT, true);
    const nothing = run([openedAction(plan, { resultSeed: { ...seed, card: { ...seed.card, ruleIds: [] }, recipe: { document: { ...seed.recipe!.document, run: [], later: [] }, ticked: [], tickedLater: [] } } })]);
    // The live report fails nothing, so the tally agrees with the empty card.
    const passed: ScanState = { ...READY, report: { ...REPORT, results: REPORT.results.map((r) => (r.status === "fail" ? { ...r, status: "pass" as const } : r)), findings: [] } };
    const empty = draw(CHAT_PHASE(plan), chatOf(nothing), { scan: passed });
    expect(empty.container.querySelector("h1.panel-title")?.textContent).toMatch(/^Nothing to fix\. Your Mac: /);
    expect(empty.container.querySelectorAll("li.row")).toHaveLength(0);
    expect(empty.container.querySelector(".button-primary")).toBeNull();
    expect(empty.container.querySelector(".panel-foot .guided-link")?.textContent).toBe(END.fullCheckUp);
  });
});

/* Stage 3 (DESIGN-HOME-V2 section 2): the working, done and closing views and the folded bar. */
/* N7 and N3: the eyebrow's lead word, and the set-aside line under the title that leads to the Full check-up. */
describe("CheckUpPanel: the eyebrow and the aside", () => {
  it("reads Today: before the daily line, Your check-up before the since line, and Your check-up alone otherwise", () => {
    const plan = planFor(true);
    const seed = resultSeed(plan, allowedFor(plan, true), REPORT, true);
    const daily = draw(CHAT_PHASE(plan), chatOf(run([openedAction(plan, { resultSeed: seed, reading: READING })])));
    const eyebrow = daily.container.querySelector(".eyebrow");
    expect(eyebrow?.textContent?.startsWith(`${DAILY.label} `)).toBe(true);
    expect(eyebrow?.textContent).not.toContain(CHECKUP.eyebrow);
    cleanup();
    const diff = { fixed: ["TL-MAC-002"] as never, appeared: [] as never, unreadable: [] };
    const since = draw(CHAT_PHASE(plan), chatOf(run([openedAction(plan, { resultSeed: seed, reading: READING, diff })])));
    expect(since.container.querySelector(".eyebrow")?.textContent).toBe(`${CHECKUP.eyebrow} · Since last time: 1 fixed.`);
    cleanup();
    const plain = draw(CHAT_PHASE(plan), chatOf(run([openedAction(plan, { resultSeed: seed })])));
    expect(plain.container.querySelector(".eyebrow")?.textContent).toBe(CHECKUP.eyebrow);
  });

  it("a put-off row leaves the list and the count, and the aside says it still counts; the aside opens the Full check-up at Set aside", async () => {
    const plan = planFor(true);
    const seed = resultSeed(plan, allowedFor(plan, true), REPORT, true);
    const controller = stubController();
    const memory = { ...EMPTY_GUIDED_MEMORY, snoozed: { "TL-MAC-010": "2099-01-01T00:00:00.000Z" } };
    const { container } = draw(CHAT_PHASE(plan), chatOf(run([openedAction(plan, { resultSeed: seed })]), controller), { memory });
    expect(container.querySelectorAll("li.row")).toHaveLength(7);
    expect(container.querySelector("li.row[data-rule-id='TL-MAC-010']")).toBeNull();
    expect(container.querySelector("h1.panel-title")?.textContent).toBe(RESULT.title.replace("{n}", "7").replace("{grade}", GRADE_LABELS[REPORT.score.grade ?? "poor"]));
    const aside = container.querySelector(".panel-head button.panel-aside");
    expect(aside?.classList.contains("guided-link")).toBe(true);
    expect(aside?.textContent).toMatch(/^\d+ set aside still counts? in the grade\.( It can't go past .+\.)?$/);
    const target = document.createElement("section");
    target.id = "set-aside";
    target.scrollIntoView = vi.fn();
    document.body.appendChild(target);
    fireEvent.click(aside as HTMLElement);
    expect(controller.navigate).toHaveBeenCalledWith({ name: "overview" });
    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    expect(target.scrollIntoView).toHaveBeenCalledWith({ block: "start" });
    target.remove();
  });
});

describe("CheckUpPanel: working, done, closing, the bar", () => {
  const RUN = ["TL-MAC-013", "TL-MAC-032"] as RuleId[];
  const batchPlan = fakeBatchPlan({ items: RUN.map((ruleId) => ({ ruleId, lines: [{ text: "x", privilege: "user" as const }], recheck: [], previous: null })) });
  const fixing = (item: number | null): ScanState => ({ ...READY_B, fixing: { kind: "batch", plan: batchPlan, phase: "running", step: 1, of: 2, item, error: null, outcome: null, byRule: {} } });

  it("working: no checkbox and no primary; the batch rows carry their words; activity rows with at most one running; no password line; the noted rows wait under the label", () => {
    const { state, plan, id } = resultState(true, true);
    const working = reduce(state, { type: "card_started", cardId: id });
    const { container } = draw(CHAT_PHASE(plan), chatOf(working), { plan, scan: fixing(0) });
    expect(container.querySelector(".panel")?.getAttribute("data-view")).toBe("working");
    expect(container.querySelector("h1.panel-title")?.textContent).toBe(BATCH.title.replace("{n}", "2"));
    expect(container.querySelector(".password")).toBeNull();
    expect(container.querySelector(".panel-count .meta")?.textContent).toBe(CHECKUP.doneWord);
    expect(container.querySelectorAll("input[type='checkbox']")).toHaveLength(0);
    expect(container.querySelector(".button-primary")).toBeNull();
    expect(container.querySelector(".panel-foot")).toBeNull();
    const batch = container.querySelectorAll("ul.rows[data-record] li.row:not(.dim)");
    expect(batch).toHaveLength(2);
    expect([...batch].map((li) => li.getAttribute("data-s"))).toEqual(["working", "pending"]);
    expect(batch[0]?.querySelector(".word")?.textContent).toBe(ACTIVITY.words.working);
    expect(batch[1]?.querySelector(".word")).toBeNull();
    const activity = container.querySelectorAll("ul.activity li");
    expect(activity.length).toBeGreaterThan(0);
    expect([...activity].filter((li) => li.getAttribute("data-s") === "working").length).toBeLessThanOrEqual(1);
    expect(container.querySelector("ul.activity")?.textContent).not.toMatch(/password/i);
    expect(container.querySelector("p.label")?.textContent).toBe(BATCH.thenLabel);
    const noted = container.querySelectorAll("li.row.dim");
    expect(noted).toHaveLength(6);
    expect(noted[0]?.querySelector(".row-note")?.textContent).toBe(RESULT.noteShow);
    expect(container.querySelectorAll("[role='status']")).toHaveLength(0);
    cleanup();
    const later = draw(CHAT_PHASE(plan), chatOf(working), { plan, scan: fixing(1) });
    expect([...later.container.querySelectorAll("ul.rows[data-record] li.row:not(.dim)")].map((li) => li.getAttribute("data-s"))).toEqual(["done", "working"]);
    expect(later.container.querySelector(".panel-count .count")?.textContent).toContain("1");
    expect(later.container.querySelectorAll("ul.activity li.spin, ul.activity .spin").length).toBeLessThanOrEqual(1);
  });

  it("done: the record rows with their words, the walk card with its meta, why, one primary and Do this later; the foot draws none", () => {
    const { state, plan, id } = resultState(true, true);
    const controller = stubController();
    // 032 did not change; it has a pane, so its routed show step joins the walk's six.
    const rows = RUN.map((ruleId, i) => ({ ruleId, ok: i !== 1, text: "" }));
    const resolved = reduce(reduce(state, { type: "card_started", cardId: id }), { type: "card_result", at: AT, cardId: id, outcome: "fixed", line: "1 of 2 fixed.", rows });
    const landed = reduce({ ...resolved, walkFilter: [], walking: true }, { type: "card_appended", at: AT, seed: { ...seedForStep(stepById(plan, "show:TL-MAC-026")), slot: "panel" } });
    const { container } = draw(CHAT_PHASE(plan), chatOf(landed, controller), { plan, scan: READY_B, done: ["batch"], fixed: RUN.slice(0, 1) });
    expect(container.querySelector(".panel")?.getAttribute("data-view")).toBe("done");
    expect(container.querySelector("h1.panel-title")?.textContent).toBe(BATCH.doneOne);
    expect(container.querySelector(".panel-lead")?.textContent).toBe(BATCH.walkLead.replace("{n}", "7"));
    expect(container.querySelector(".panel-count .meta")?.textContent).toBe(CHECKUP.leftWithYou);
    const record = container.querySelectorAll("ul.rows[data-record] li.row");
    expect(record).toHaveLength(2);
    expect([...record].map((li) => li.querySelector(".word")?.textContent)).toEqual([ACTIVITY.words.done, ACTIVITY.words.didNotChange]);
    expect(container.querySelector(".walk")?.getAttribute("data-cue")).toBe("none");
    expect(container.querySelector(".walk .meta")?.textContent).toBe("1 of 7 · I'll show you where");
    expect(container.querySelector(".walk h2.walk-headline")?.textContent).toBe(guidedFor("TL-MAC-026").headline);
    expect(container.querySelector(".walk .walk-why")?.textContent).toBeTruthy();
    expect(container.querySelectorAll(".button-primary")).toHaveLength(1);
    // The backup step asks its question first, so the card's labels are the question's.
    expect(container.querySelector(".walk .button-primary")?.textContent).toBe(QUESTION.yes);
    expect(container.querySelector(".walk .guided-link")?.textContent).toBe(QUESTION.no);
    expect(container.querySelector(".panel-foot")).toBeNull();
    expect(container.querySelectorAll("input[type='checkbox']")).toHaveLength(0);
    const walkId = landed.live as string;
    fireEvent.click(screen.getByRole("button", { name: QUESTION.yes }));
    expect(controller.primary).toHaveBeenCalledWith(walkId);
    fireEvent.click(screen.getByRole("button", { name: QUESTION.no }));
    expect(controller.link).toHaveBeenCalledWith(walkId);
    expect(document.activeElement?.classList.contains("walk-headline")).toBe(true);
  });

  it("offers Cancel beside the recheck while a pane is watched, with focus returning to its heading", () => {
    const { state, plan, id } = resultState(true);
    const controller = stubController();
    const resolved = reduce(reduce(state, { type: "card_started", cardId: id }), { type: "card_result", at: AT, cardId: id, outcome: "checked", line: "", rows: [] });
    const landed = reduce({ ...resolved, walking: true }, { type: "card_appended", at: AT, seed: { ...seedForStep(stepById(plan, "show:TL-MAC-001")), slot: "panel" } });
    const walkId = landed.live as string;
    const watching = reduce(reduce(landed, { type: "card_started", cardId: walkId }), { type: "card_result", at: AT, cardId: walkId, outcome: "pane_opened", line: SHOW.opened, rows: [] });
    const { container } = draw(CHAT_PHASE(plan), chatOf(watching, controller), { plan });
    expect(screen.getByRole("button", { name: FIX.seeIfItWorked })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: SHOW.cancel }));
    expect(controller.cancelWatch).toHaveBeenCalledWith(walkId);
    expect(document.activeElement).toBe(container.querySelector("h2.walk-headline"));
    cleanup();
    const cancelled = reduce(watching, { type: "card_watch_cancelled", cardId: walkId });
    draw(CHAT_PHASE(plan), chatOf(cancelled, controller), { plan, scan: { kind: "rechecking", report: REPORT, state: DEV_MACHINE, key: "diskEncryption", watching: null, explain: { kind: "off" }, brief: EMPTY_BRIEF } });
    expect((screen.getByRole("button", { name: "Open FileVault settings" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Do this later" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("closing: the still-open rows with their word and the left-alone row absent; Check again licensed only, quiet while a chat card is live; nothing to fix draws Full check-up alone", () => {
    const { state, plan, id } = resultState(true, true);
    const controller = stubController();
    const rows = RUN.map((ruleId) => ({ ruleId, ok: true, text: "" }));
    const resolved = reduce(reduce(state, { type: "card_started", cardId: id }), { type: "card_result", at: AT, cardId: id, outcome: "fixed", line: "Done.", rows });
    const ended = reduce(resolved, { type: "end_reached", at: AT, title: "x", body: null, groups: [], brief: null });
    // The batch and the panes for 002 and 003 fixed four; 022 was left alone (its step settled), 001 was put off a week; 026, 010 and 011 (by hand) stay open.
    // The permission step is not an item, so it never counts.
    const done = ["batch", "show:TL-MAC-002", "show:TL-MAC-003", "show:TL-MAC-022", "show:TL-MAC-001"];
    const fixed = [...RUN, "TL-MAC-002", "TL-MAC-003"] as RuleId[];
    const closingOptions = { plan, scan: READY_B, done, fixed, leftAlone: ["TL-MAC-022" as const], memory: { ...EMPTY_GUIDED_MEMORY, snoozed: { "TL-MAC-001": "2099-01-01T00:00:00.000Z" } } };
    const { container } = draw(CHAT_PHASE(plan), chatOf(ended, controller), closingOptions);
    expect(container.querySelector(".panel")?.getAttribute("data-view")).toBe("closing");
    expect(container.querySelector("h1.panel-title")?.textContent).toBe("4 fixed, 3 still open.");
    // The test settings keep the watch on, so the next-time line is the watch's.
    expect(container.querySelector(".panel-lead")?.textContent).toBe(WATCH_ON.nextTime);
    expect(container.querySelector(".ring")).not.toBeNull();
    const open = container.querySelectorAll("ul.rows[data-record] li.row");
    expect([...open].map((li) => li.getAttribute("data-rule-id"))).toEqual(["TL-MAC-010", "TL-MAC-026", "TL-MAC-011"]);
    expect(open[0]?.querySelector(".word")?.textContent).toBe(CHECKUP.stillOpen);
    expect(container.querySelector("li.row[data-rule-id='TL-MAC-022']")).toBeNull();
    expect(primaries(container)).toHaveLength(1);
    expect(primaries(container)[0]?.textContent).toBe(CHECKUP.checkAgain);
    fireEvent.click(screen.getByRole("button", { name: CHECKUP.checkAgain }));
    expect(controller.chip).toHaveBeenCalledWith("check_again");
    expect(container.querySelector(".panel-foot .guided-link")?.textContent).toBe(END.fullCheckUp);
    cleanup();
    const quiet = draw(CHAT_PHASE(plan), chatOf({ ...ended, live: "elsewhere" }, controller), closingOptions);
    expect(quiet.container.querySelector(".panel-foot .button-primary")?.classList.contains("quiet")).toBe(true);
    cleanup();
    const free = draw(CHAT_PHASE(plan), chatOf(ended, controller), { ...closingOptions, licensed: false });
    expect(free.container.querySelector(".button-primary")).toBeNull();
    expect(free.container.querySelector(".panel-foot .guided-link")?.textContent).toBe(END.fullCheckUp);
    cleanup();
    const nothing = draw(CHAT_PHASE(plan), chatOf(run([openedAction(plan)]), controller), { plan, scan: READY_B, done: plan.steps.map((s) => s.id) });
    expect(nothing.container.querySelector(".panel")?.getAttribute("data-view")).toBe("closing");
    expect(nothing.container.querySelectorAll("li.row")).toHaveLength(0);
    expect(nothing.container.querySelector(".button-primary")).toBeNull();
    expect(nothing.container.querySelector(".panel-foot .guided-link")?.textContent).toBe(END.fullCheckUp);
  });

  it("the folded bar: the count and grade, the ticked and urgent counts, a small primary that is the window's one while the foot's is quiet, and the chevron", () => {
    const { state, plan, id } = resultState(true);
    const controller = stubController();
    const { container, onShowList } = draw(CHAT_PHASE(plan), chatOf(state, controller), { folded: true, bar: true });
    expect(container.querySelector(".panel-bar")).not.toBeNull();
    expect(container.querySelector(".panel-bar-text")?.textContent).toMatch(/^8 things to fix · /);
    expect(container.querySelector(".panel-bar-text small")?.textContent).toBe("7 ticked · 1 urgent");
    expect(container.querySelector(".panel-bar .badge")?.textContent).toBe("1 urgent");
    expect(primaries(container)).toHaveLength(1);
    expect(container.querySelector(".panel-bar .button-primary")?.textContent).toBe(BATCH.button);
    expect(container.querySelector(".panel-foot .button-primary")?.classList.contains("quiet")).toBe(true);
    fireEvent.click(container.querySelector(".panel-bar .button-primary") as HTMLButtonElement);
    expect(controller.primary).toHaveBeenCalledWith(id);
    fireEvent.click(screen.getByRole("button", { name: CHECKUP.bar.show }));
    expect(onShowList).toHaveBeenCalledTimes(1);
    cleanup();
    // A chat card holding the step (the look card, a typed accept card): the bar's primary goes quiet too, so the window keeps one.
    const behind = draw(CHAT_PHASE(plan), chatOf({ ...state, live: "log-card" }, controller), { folded: true, bar: true });
    expect(behind.container.querySelector(".panel-bar .button-primary.quiet")).not.toBeNull();
    expect(behind.container.querySelectorAll(".button-primary:not(.quiet)")).toHaveLength(0);
    cleanup();
    // While the batch runs the bar stays (the band is still scrolled out) but holds no primary.
    const working = draw(CHAT_PHASE(plan), chatOf(reduce(state, { type: "card_started", cardId: id }), controller), { folded: true, bar: true });
    expect(working.container.querySelector(".panel-bar")).not.toBeNull();
    expect(working.container.querySelectorAll(".panel-bar .button-primary")).toHaveLength(0);
  });
});

/* DESIGN-SIMPLE section 2, kept by DESIGN-HOME-V2 section 5: the Full Disk Access line between the rows and the foot. */
describe("CheckUpPanel: the permission line", () => {
  const notice = (container: HTMLElement) => container.querySelector("p.panel-notice");

  it("ask: the line and Show me where as a link under the rows and above the foot; the panel keeps one primary; asked once, no step run, no recheck", () => {
    const { state, plan } = resultState(true);
    const controller = stubController();
    const { container, controller: guidedController } = draw(CHAT_PHASE(plan), chatOf(state, controller));
    const line = notice(container);
    expect(line?.getAttribute("data-permission")).toBe("ask");
    expect(line?.textContent).toBe(`${PERMISSION.line} ${PERMISSION.button}`);
    // The hidden-for-your-level note sits between the body and this line, outside the scrolling body.
    expect(line?.previousElementSibling?.matches("p.panel-note[data-note='hidden']")).toBe(true);
    expect(line?.previousElementSibling?.previousElementSibling?.classList.contains("panel-body")).toBe(true);
    expect(container.querySelector(".panel-body .panel-note")).toBeNull();
    expect(line?.nextElementSibling?.classList.contains("panel-foot")).toBe(true);
    expect(line?.querySelectorAll("button")).toHaveLength(1);
    expect(line?.querySelector("button")?.classList.contains("guided-link")).toBe(true);
    expect(primaries(container)).toHaveLength(1);
    expect(guidedController.chat.markPermissionAsked).toHaveBeenCalledTimes(1);
    expect(guidedController.chat.run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: PERMISSION.button }));
    expect(controller.permission).toHaveBeenCalledTimes(1);
    expect(controller.reopen).not.toHaveBeenCalled();
  });

  it("watching reads the opened and where lines with no way out, the dev build line when not bundled; reopen offers Quit and reopen; granted reads done", () => {
    const { state, plan } = resultState(true);
    const controller = stubController();
    const watching = draw(CHAT_PHASE(plan), chatOf(state, controller), { permission: "watching", bundled: true });
    expect(notice(watching.container)?.getAttribute("data-permission")).toBe("watching");
    expect(notice(watching.container)?.textContent).toBe(`${PERMISSION.opened} ${PERMISSION.where}`);
    expect(notice(watching.container)?.querySelector("button")).toBeNull();
    cleanup();
    const dev = draw(CHAT_PHASE(plan), chatOf(state, controller), { permission: "watching", bundled: false });
    expect(notice(dev.container)?.textContent).toBe(`${PERMISSION.opened} ${DEV_BUILD_FDA_COPY}`);
    cleanup();
    const reopen = draw(CHAT_PHASE(plan), chatOf(state, controller), { permission: "reopen_needed" });
    expect(notice(reopen.container)?.getAttribute("data-permission")).toBe("reopen");
    expect(notice(reopen.container)?.textContent).toBe(`${PERMISSION.nearly} ${PERMISSION.reopenBody} ${PERMISSION.reopen}`);
    expect(notice(reopen.container)?.querySelectorAll("button")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: PERMISSION.reopen }));
    expect(controller.reopen).toHaveBeenCalledTimes(1);
    expect(controller.permission).not.toHaveBeenCalled();
    cleanup();
    // Granted after the ask (the memory holds the asked-at note): the done line, no way out.
    const granted = draw(CHAT_PHASE(plan), chatOf(state, controller), { permission: "granted", asked: true });
    expect(notice(granted.container)?.getAttribute("data-permission")).toBe("granted");
    expect(notice(granted.container)?.textContent).toBe(PERMISSION.granted);
    expect(notice(granted.container)?.querySelector("button")).toBeNull();
    expect(granted.controller.chat.markPermissionAsked).not.toHaveBeenCalled();
  });

  it("no line when the grant was there at landing, without the step in the plan, or before the result; the closing view keeps it", () => {
    const { state, plan } = resultState(true);
    const landedGranted = draw(CHAT_PHASE(plan), chatOf(state), { permission: "granted" });
    expect(notice(landedGranted.container)).toBeNull();
    expect(landedGranted.controller.chat.markPermissionAsked).not.toHaveBeenCalled();
    cleanup();
    const without = { ...plan, steps: plan.steps.filter((s) => s.kind !== "permission") };
    const noStep = draw(CHAT_PHASE(without), chatOf(state), { plan: without });
    expect(notice(noStep.container)).toBeNull();
    expect(noStep.controller.chat.markPermissionAsked).not.toHaveBeenCalled();
    cleanup();
    const ready = draw({ kind: "first_run" }, chatOf(run([])), { plan });
    expect(notice(ready.container)).toBeNull();
    expect(ready.controller.chat.markPermissionAsked).not.toHaveBeenCalled();
    cleanup();
    const closing = draw(CHAT_PHASE(plan), chatOf(run([openedAction(plan)])), { done: plan.steps.map((s) => s.id) });
    expect(closing.container.querySelector(".panel")?.getAttribute("data-view")).toBe("closing");
    expect(notice(closing.container)?.getAttribute("data-permission")).toBe("ask");
    expect(primaries(closing.container).length).toBeLessThanOrEqual(1);
  });
});

/* Ledger row 34: the recipe JSON left the home panel (the owner's report of 2026-10-20); the chat card draws it in Developer mode. */
describe("CheckUpPanel: no recipe JSON", () => {
  it("draws no block with Developer mode on or off, and keeps one primary", () => {
    for (const developer of [true, false]) {
      const { state, plan } = resultState(true);
      const { container } = draw(CHAT_PHASE(plan), chatOf(state), { developer });
      expect(container.querySelector(".recipe-json")).toBeNull();
      expect(container.textContent).not.toContain(RECIPE.json);
      expect(primaries(container)).toHaveLength(1);
      cleanup();
    }
  });
});

/* The home tells the truth (the owner's report of 2026-10-20): everything put off, the list of what waits, Do it now, the hidden line. */
describe("CheckUpPanel: everything set aside", () => {
  const TO_FIX: readonly RuleId[] = ["TL-MAC-001", "TL-MAC-002", "TL-MAC-003", "TL-MAC-010", "TL-MAC-011", "TL-MAC-022", "TL-MAC-026", "TL-MAC-032"];
  const memory: GuidedMemory = { ...EMPTY_GUIDED_MEMORY, snoozed: Object.fromEntries(TO_FIX.map((id) => [id, "2099-01-01T00:00:00.000Z"])) };
  const plan = planFor(true, memory);
  const state = () => run([openedAction(plan, { resultSeed: resultSeed(plan, allowedFor(plan, true), REPORT, true) })]);

  it("draws the title with the count, the nine rows with the critical mark, Do it now on the eight put off, the hidden line, and no primary", () => {
    const { container } = draw(CHAT_PHASE(plan), chatOf(state()), { plan, memory });
    expect(container.querySelector("h1.panel-title")?.textContent).toBe(`Nothing for me to fix now. 10 wait on you. Your Mac: ${GRADE_LABELS[REPORT.score.grade ?? "poor"]}.`);
    expect(container.querySelector(".panel-urgent")?.textContent).toBe("Still urgent: FileVault is off.");
    const rows = container.querySelectorAll("ul.aside-list > li.row-aside");
    expect(rows).toHaveLength(9);
    expect(container.querySelectorAll(".row-aside .row-link")).toHaveLength(8);
    expect(container.querySelectorAll(".row-aside[data-sev='critical'] svg.sev")).toHaveLength(1);
    expect(container.querySelector(".panel-note[data-note='hidden']")?.textContent).toBe(`${RESULT.hiddenOne} ${RESULT.hiddenLink}`);
    expect(primaries(container)).toHaveLength(0);
  });

  it("Do it now reaches the controller; when it cannot run, the Full check-up opens at Set aside", () => {
    const yes = stubController();
    yes.doNow = vi.fn(() => true);
    const first = draw(CHAT_PHASE(plan), chatOf(state(), yes), { plan, memory });
    fireEvent.click(first.container.querySelector(".row-aside[data-rule-id='TL-MAC-001'] .row-link") as HTMLElement);
    expect(yes.doNow).toHaveBeenCalledWith("TL-MAC-001");
    expect(yes.navigate).not.toHaveBeenCalled();
    cleanup();
    const no = stubController();
    no.doNow = vi.fn(() => false);
    const second = draw(CHAT_PHASE(plan), chatOf(state(), no), { plan, memory });
    fireEvent.click(second.container.querySelector(".row-aside[data-rule-id='TL-MAC-001'] .row-link") as HTMLElement);
    expect(no.navigate).toHaveBeenCalledWith({ name: "overview" });
  });

  it("the hidden line's link opens Settings", () => {
    const controller = stubController();
    const { container } = draw(CHAT_PHASE(plan), chatOf(state(), controller), { plan, memory });
    fireEvent.click(container.querySelector(".panel-note[data-note='hidden'] .guided-link") as HTMLElement);
    expect(controller.navigate).toHaveBeenCalledWith({ name: "settings" });
  });
});
