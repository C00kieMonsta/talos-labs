// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement, createRef } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { ACTIVITY, CHAT } from "../guided/copy";
import { guidedFor } from "../guided/plan";
import { seedForStep } from "./cards";
import { walkChecklist } from "./walk";
import { ChatTranscript, exchangesOf } from "./ChatTranscript";
import type { ChatHandlers } from "./handlers";
import { reduce } from "./reduce";
import type { ChatMessage, ChatState } from "./state";
import { ACT_ITEM, AT, REPLY, REPORT, openedAction, planFor, run } from "./testing";
import { DEV_MACHINE } from "@talos/core";
import type { ActivityEvent } from "@talos/core";
import { EMPTY_BRIEF } from "../scan/machine";
import { stubGate } from "../app/gate.testing";

afterEach(cleanup);

const HANDLERS: ChatHandlers = { send: vi.fn(), chip: vi.fn(), primary: vi.fn(), link: vi.fn(), checkAgain: vi.fn(), cancelWatch: vi.fn(), promote: vi.fn(), promoteStep: vi.fn(), stop: vi.fn(), licenceAccepted: vi.fn(), navigate: vi.fn(), draftConsumed: vi.fn(), explainState: vi.fn(), save: vi.fn(), toggleRecipe: vi.fn(), toggleLater: vi.fn(), leaveAloneRow: vi.fn(), unlockToggle: vi.fn(), scrollToRow: vi.fn(), permission: vi.fn(), reopen: vi.fn() };

function mount(state: ChatState, restored = false, extras: Record<string, ActivityEvent[]> = {}, modelLines = false, now = AT + 1000) {
  const value = fakeContextValue({
    adapters: fakeAdapters(),
    license: { status: "none" },
    gate: stubGate(true),
    scanState: { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF },
  });
  const logRef = createRef<HTMLDivElement>();
  const tree = createElement(AppContext.Provider, { value }, createElement(ChatTranscript, { messages: state.messages, handlers: HANDLERS, extras, logRef, headlineRef: () => undefined, restored, modelLines, now }));
  return render(tree);
}

const PLAN = planFor(true);

describe("ChatTranscript", () => {
  it("places the result action only on its current opening and replaces the generic Guide me hint", () => {
    const original = run([openedAction(PLAN)]).messages.find(message => message.kind === "app" && message.label === "opening")!;
    const current = { ...original, id: "current-result" };
    const onClick = vi.fn();
    const { container } = render(createElement(ChatTranscript, { messages: [original, current], handlers: HANDLERS, extras: {}, logRef: createRef<HTMLDivElement>(), headlineRef: () => undefined, resultAction: { messageId: current.id, label: "Set up FileVault", description: "Review the setup steps.", disabled: false, onClick } }));
    const action = screen.getByRole("button", { name: "Set up FileVault" });
    const openings = container.querySelectorAll('.chat-app[data-label="opening"]');
    expect(openings[0]?.contains(action)).toBe(false);
    expect(openings[1]?.contains(action)).toBe(true);
    expect(openings[1]?.textContent).not.toContain(CHAT.lines.tick);
    fireEvent.click(action);
    expect(onClick).toHaveBeenCalledOnce();
  });
  it.each(["idle", "working", "failed"] as const)("hides the current opening's generic hint while a panel step is %s, even without live focus", (state) => {
    const opened = run([openedAction(PLAN)]);
    const opening = opened.messages.find(message => message.kind === "app" && message.label === "opening")!;
    const withStep = reduce(opened, { type: "card_appended", at: AT, seed: { ...seedForStep(PLAN.steps.find(step => step.kind === "show")!), slot: "panel" } });
    const card = [...withStep.messages].reverse().find(message => message.kind === "card")!;
    const older = { ...opening, id: "older", body: CHAT.lines.tick };
    const current = { ...opening, id: "current", body: CHAT.lines.tick };
    const messages = [older, current, { ...card, state, live: false }];
    const { container } = render(createElement(ChatTranscript, { messages, handlers: HANDLERS, extras: {}, logRef: createRef<HTMLDivElement>(), headlineRef: () => undefined }));
    const openings = container.querySelectorAll('.chat-app[data-label="opening"]');
    expect(openings[0]?.textContent).toContain(CHAT.lines.tick);
    expect(openings[1]?.textContent).not.toContain(CHAT.lines.tick);
  });
  it("does not let a previous check-up's panel step hide the new opening's hint", () => {
    const opened = run([openedAction(PLAN)]);
    const opening = opened.messages.find(message => message.kind === "app" && message.label === "opening")!;
    const withStep = reduce(opened, { type: "card_appended", at: AT, seed: { ...seedForStep(PLAN.steps.find(step => step.kind === "show")!), slot: "panel" } });
    const card = [...withStep.messages].reverse().find(message => message.kind === "card")!;
    const messages = [opening, { ...card, state: "working" as const, live: false }, { ...opening, id: "new-result", body: CHAT.lines.tick }];
    const { container } = render(createElement(ChatTranscript, { messages, handlers: HANDLERS, extras: {}, logRef: createRef<HTMLDivElement>(), headlineRef: () => undefined }));
    expect(container.querySelectorAll('.chat-app[data-label="opening"]')[1]?.textContent).toContain(CHAT.lines.tick);
  });
  it("a restored transcript flags the log so its cards skip the arrival fade; a fresh one does not", () => {
    const state = run([openedAction(PLAN)]);
    expect(mount(state, true).container.querySelector(".chat")?.getAttribute("data-restored")).toBe("true");
    expect(mount(state).container.querySelector(".chat")?.hasAttribute("data-restored")).toBe(false);
  });

  it("is a region named Conversation with no log role and no live region inside it", () => {
    const state = run([openedAction(PLAN), { type: "person_sent", at: AT, text: "Why?", turnId: "t1" }, { type: "model_partial", at: AT, turnId: "t1", text: "Because" }]);
    const { container } = mount(state);
    const log = container.querySelector(".chat");
    expect(log?.getAttribute("role")).toBe("region");
    expect(log?.getAttribute("aria-label")).toBe(CHAT.conversation);
    expect(container.querySelector("[role='log']")).toBeNull();
    expect(container.querySelector("[role='status']")).toBeNull();
    for (const el of container.querySelectorAll("[aria-live]")) expect(el.getAttribute("aria-live")).toBe("off");
  });

  it("groups turns into exchanges labelled by the person's words or Talos Labs, with no badge under the model's text", () => {
    const state = run([openedAction(PLAN), { type: "person_sent", at: AT, text: "Why does the disk matter?", turnId: "t1" }, { type: "model_ready", at: AT, turnId: "t1", result: REPLY, cards: [], related: [], lockedMeta: null }]);
    const { container } = mount(state);
    const labels = [...container.querySelectorAll("section.chat-exchange")].map((s) => s.getAttribute("aria-label"));
    // The opening has no headline (DESIGN-HOME-V2 section 3), so its exchange is named from its first line.
    const opening = state.messages[0];
    const firstLine = opening?.kind === "app" ? (opening.body ?? "").split("\n")[0] : "";
    expect(labels).toEqual([`${CHAT.exchangeApp}: ${firstLine}`, `${CHAT.exchangeYou} Why does the disk matter?`]);
    expect(container.querySelectorAll(".guided-model")).toHaveLength(1);
    expect(container.querySelectorAll(".chat-badge")).toHaveLength(0);
    expect(container.textContent).not.toContain("Not verified");
    expect(container.querySelector(".chat-person")?.textContent).toBe("Why does the disk matter?");
  });

  /* CHAT LINES region (DESIGN-HOME-V2 section 3): the day divider, the avatar column and the grouping. */
  it("draws Today before the opening, a day-and-time divider before a look card, and no ten-minute divider", () => {
    const base = run([openedAction(PLAN)]);
    const later = reduce(base, { type: "person_sent", at: AT + 600_001, text: "hi", turnId: "t2" });
    const { container } = mount(later);
    const days = container.querySelectorAll(".chat-day");
    expect(days).toHaveLength(1);
    expect(days[0]?.textContent).toBe(CHAT.today);
    expect(container.querySelector(".chat-divider")).toBeNull();
    expect(days[0]?.nextElementSibling?.classList.contains("chat-exchange")).toBe(true);
    cleanup();
    // The reducer's clock is 2026-10-16T10:00Z (a Friday); the divider reads the weekday and the time when the opening is not today.
    const old = run([openedAction(PLAN, { at: AT - 7 * 24 * 60 * 60 * 1000 })]);
    expect(mount(old).container.querySelector(".chat-day")?.textContent).not.toBe(CHAT.today);
    cleanup();
    const look = reduce(base, { type: "watch_noticed", at: AT + 1000, item: ACT_ITEM, changedAt: ACT_ITEM.changedAt, rating: "look" });
    const l = mount(look).container;
    const lookDays = l.querySelectorAll(".chat-day");
    expect(lookDays).toHaveLength(2);
    expect(lookDays[1]?.textContent).toMatch(/, \d\d:\d\d$/);
    expect(l.querySelector('.chat-app[data-label="watch"] .chat-app-body')?.textContent).toMatch(/^Something to look at\. I saw this at /);
    expect(l.querySelector(".chat-card[data-kind='watch'] .button-primary")?.textContent).toBe("Show me");
  });

  it("every turn is a .msg with the avatar column on the app side and the bubble on the person's; a repeated side is grouped with the mark hidden", () => {
    const state = run([openedAction(PLAN), { type: "person_sent", at: AT, text: "ok", turnId: "t1" }, { type: "stopped", at: AT, turnId: "t1" }, { type: "person_sent", at: AT, text: "and the firewall?", turnId: "t2" }, { type: "model_ready", at: AT, turnId: "t2", result: REPLY, cards: [], related: [], lockedMeta: null }]);
    const { container } = mount(state);
    const msgs = [...container.querySelectorAll(".msg")];
    // With no result seed the opening lands the urgent step's card under its lines, as a grouped app turn.
    expect(msgs.map((m) => m.className)).toEqual(["msg msg-app", "msg msg-app grouped", "msg msg-person", "msg msg-person grouped", "msg msg-app"]);
    expect(msgs[0]?.querySelector(".avatar svg")).not.toBeNull();
    expect(msgs[1]?.querySelector(".avatar svg")).toBeNull();
    expect(msgs[2]?.querySelector(".avatar")).toBeNull();
    expect(msgs[2]?.querySelector(".bubble")?.textContent).toBe("ok");
    expect(msgs[4]?.querySelector(".msg-body.guided-model")).not.toBeNull();
    // A card lands as its own grouped app turn with an empty avatar, so the text column holds it.
    const withCard = reduce(state, { type: "card_appended", at: AT, seed: seedForStep(PLAN.steps.find((s) => s.id === "show:TL-MAC-026")!) });
    cleanup();
    const c = mount(withCard).container;
    const last = [...c.querySelectorAll(".msg")].at(-1);
    expect(last?.className).toBe("msg msg-app grouped");
    expect(last?.querySelector(".avatar svg")).toBeNull();
    expect(last?.querySelector(".msg-body .chat-card")).not.toBeNull();
  });

  it("exchangesOf starts a new exchange at a person turn, the end message and the watch card only", () => {
    const messages: readonly ChatMessage[] = run([openedAction(PLAN), { type: "end_reached", at: AT, title: "Done.", body: null, groups: [], brief: null }]).messages;
    expect(exchangesOf(messages).map((e) => e.messages.length)).toEqual([2, 1]);
  });

  it("two headline-less app exchanges carry two names, each the app's name and the turn's first line", () => {
    const state = run([openedAction(PLAN), { type: "end_reached", at: AT, title: "Done.", body: null, groups: [], brief: null }]);
    const { container } = mount(state);
    const labels = [...container.querySelectorAll("section.chat-exchange")].map((s) => s.getAttribute("aria-label"));
    expect(labels).toHaveLength(2);
    expect(labels[1]).toBe(`${CHAT.exchangeApp}: Done.`);
    expect(labels[0]).toMatch(new RegExp(`^${CHAT.exchangeApp}: .`));
    expect(new Set(labels).size).toBe(2);
    expect(labels).not.toContain(CHAT.exchangeApp);
  });

  it("the same words typed twice name two exchanges, the second with its count", () => {
    const state = run([
      openedAction(PLAN),
      { type: "person_sent", at: AT, text: "do it for me", turnId: "t1" },
      { type: "model_ready", at: AT, turnId: "t1", result: REPLY, cards: [], related: [], lockedMeta: null },
      { type: "person_sent", at: AT, text: "do it for me", turnId: "t2" },
      { type: "model_ready", at: AT, turnId: "t2", result: REPLY, cards: [], related: [], lockedMeta: null },
    ]);
    const { container } = mount(state);
    const labels = [...container.querySelectorAll("section.chat-exchange")].map((s) => s.getAttribute("aria-label"));
    expect(labels.slice(1)).toEqual([`${CHAT.exchangeYou} do it for me`, `${CHAT.exchangeYou} do it for me (2)`]);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

/* AGENT part B region: the reminder lead and the walk checklist (docs/design/DESIGN-AGENT.md 2c, 2f). */
describe("ChatTranscript: the agent's app messages", () => {
  it("renders the lead before the headline and the checklist with the progress line, three rows, the count, and tappable pending rows", () => {
    const opened = run([openedAction(PLAN, { reminders: ["TL-MAC-002"] })]);
    const steps = PLAN.steps.filter((s) => s.kind !== "paywall");
    const walking = reduce(opened, { type: "app_answered", at: AT, answer: { headline: CHAT.chips.doItForMe, body: ACTIVITY.plan.lead, label: "walk", checklist: walkChecklist(steps), cards: [seedForStep(steps.find((s) => s.id === "show:TL-MAC-001")!)], walking: true } });
    const { container } = mount(walking);
    const lead = container.querySelector(".chat-app-lead");
    expect(lead?.textContent).toBe(ACTIVITY.remind.due.replace("{headline}", guidedFor("TL-MAC-002").headline));
    // The opening has no headline (DESIGN-HOME-V2 section 3): its first line follows the lead.
    expect(lead?.nextElementSibling?.classList.contains("chat-app-body")).toBe(true);
    const of = walkChecklist(steps).of;
    expect(container.querySelector(".chat-walk-progress")?.textContent).toBe(`0 of ${of} done`);
    expect(container.querySelectorAll(".chat-walk > li")).toHaveLength(3);
    expect(container.querySelector(".chat-walk > li.guided-row-running .guided-row-spinner")).not.toBeNull();
    expect(container.querySelector(".chat-walk .spin")).toBeNull();
    expect(container.querySelectorAll("button.chat-walk-row")).toHaveLength(2);
    expect(container.querySelector(".chat-walk-more")?.textContent).toBe(ACTIVITY.rows.more.replace("{n}", String(of - 3)));
    (container.querySelector("button.chat-walk-row") as HTMLButtonElement).click();
    expect(HANDLERS.promoteStep).toHaveBeenCalledWith("fix:TL-MAC-032");
    expect(container.querySelector("[role='status'], [aria-live]:not([aria-live='off'])")).toBeNull();
  });

  /* AGENT part B, chat side: a round's rows are keyed by its roundId, and the round message starts no exchange. */
  it("hands a round message extras[roundId] with its model lines and a card extras[cardId]; the round stays inside the chip's exchange", () => {
    const opened = run([openedAction(PLAN)]);
    const echoed = reduce(opened, { type: "chip_pressed", at: AT, chipId: "look_into", text: "Look into this" });
    const started = reduce(echoed, { type: "round_started", at: AT, roundId: "demo-round-1", signalId: ACT_ITEM.signalId, ruleId: null, waiting: false });
    const row: ActivityEvent = { id: "demo-round-1:probe.persistence", cardId: "demo-round-1", kind: "probe", status: "done", at: AT, endedAt: AT, ruleId: null, count: null, step: null, of: null, probeId: "probe.persistence", sectionKey: null, outcome: "changed", modelLine: "A new start-up item is the pair worth checking." };
    const { container } = mount(started, false, { "demo-round-1": [row], [opened.live as string]: [] }, true);
    const round = container.querySelector('.chat-app[data-label="round"]') as HTMLElement;
    expect(round.querySelectorAll('li.chat-activity-row[data-activity="probe"]')).toHaveLength(1);
    expect(round.querySelector("p.guided-model-line")?.textContent).toBe(row.modelLine);
    expect(round.querySelector(".guided-model-badge")).toBeNull();
    expect(container.querySelectorAll(".chat-card .chat-activity-row")).toHaveLength(0);
    expect(container.querySelectorAll(".chat-card p.guided-model-line")).toHaveLength(0);
    const exchanges = exchangesOf(started.messages);
    expect(exchanges).toHaveLength(2);
    expect(exchanges[1]?.person).toBe("Look into this");
    expect(exchanges[1]?.messages.map((m) => m.kind)).toEqual(["person", "app"]);
  });
});
