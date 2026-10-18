// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement, createRef } from "react";
import { cleanup, render } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { ACTIVITY, CHAT } from "../guided/copy";
import { guidedFor, planText } from "../guided/plan";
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

afterEach(cleanup);

const HANDLERS: ChatHandlers = { send: vi.fn(), chip: vi.fn(), primary: vi.fn(), link: vi.fn(), checkAgain: vi.fn(), promote: vi.fn(), promoteStep: vi.fn(), stop: vi.fn(), licenceAccepted: vi.fn(), navigate: vi.fn(), draftConsumed: vi.fn(), explainState: vi.fn(), save: vi.fn(), toggleRecipe: vi.fn() };

function mount(state: ChatState, restored = false, extras: Record<string, ActivityEvent[]> = {}, modelLines = false) {
  const value = fakeContextValue({
    adapters: fakeAdapters(),
    license: { status: "none" },
    gate: { licensed: true, freeFixes: [], has: () => true, fixLocked: () => false, explainLocked: () => false, watchLocked: false },
    scanState: { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF },
  });
  const logRef = createRef<HTMLDivElement>();
  const tree = createElement(AppContext.Provider, { value }, createElement(ChatTranscript, { messages: state.messages, handlers: HANDLERS, extras, logRef, headlineRef: () => undefined, restored, modelLines }));
  return render(tree);
}

const PLAN = planFor(true);

describe("ChatTranscript", () => {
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
    expect(labels).toEqual([`${CHAT.exchangeApp}: ${planText(PLAN, false).title}`, `${CHAT.exchangeYou} Why does the disk matter?`]);
    expect(container.querySelectorAll(".guided-model")).toHaveLength(1);
    expect(container.querySelectorAll(".chat-badge")).toHaveLength(0);
    expect(container.textContent).not.toContain("Not verified");
    expect(container.querySelector(".chat-person")?.textContent).toBe("Why does the disk matter?");
  });

  it("draws one divider after a gap over ten minutes and none under it", () => {
    const base = run([openedAction(PLAN)]);
    const soon = reduce(base, { type: "person_sent", at: AT + 600_000, text: "hi", turnId: "t1" });
    expect(mount(soon).container.querySelectorAll(".chat-divider")).toHaveLength(0);
    cleanup();
    const later = reduce(base, { type: "person_sent", at: AT + 600_001, text: "hi", turnId: "t2" });
    expect(mount(later).container.querySelectorAll(".chat-divider")).toHaveLength(1);
  });

  it("exchangesOf starts a new exchange at a person turn, the end message and the watch card only", () => {
    const messages: readonly ChatMessage[] = run([openedAction(PLAN), { type: "end_reached", at: AT, title: "Done.", body: null, groups: [], brief: null }]).messages;
    expect(exchangesOf(messages).map((e) => e.messages.length)).toEqual([2, 1]);
  });
});

/* AGENT part B region: the reminder lead and the walk checklist (docs/DESIGN-AGENT.md 2c, 2f). */
describe("ChatTranscript: the agent's app messages", () => {
  it("renders the lead before the headline and the checklist with the progress line, three rows, the count, and tappable pending rows", () => {
    const opened = run([openedAction(PLAN, { reminders: ["TL-MAC-002"] })]);
    const steps = PLAN.steps.filter((s) => s.kind !== "paywall");
    const walking = reduce(opened, { type: "app_answered", at: AT, answer: { headline: CHAT.chips.doItForMe, body: ACTIVITY.plan.lead, label: "walk", checklist: walkChecklist(steps), cards: [seedForStep(steps.find((s) => s.id === "show:TL-MAC-001")!)], walking: true } });
    const { container } = mount(walking);
    const lead = container.querySelector(".chat-app-lead");
    expect(lead?.textContent).toBe(ACTIVITY.remind.due.replace("{headline}", guidedFor("TL-MAC-002").headline));
    expect(lead?.nextElementSibling?.classList.contains("chat-headline")).toBe(true);
    const of = walkChecklist(steps).of;
    expect(container.querySelector(".chat-walk-progress")?.textContent).toBe(`0 of ${of} done`);
    expect(container.querySelectorAll(".chat-walk > li")).toHaveLength(3);
    expect(container.querySelector(".chat-walk > li.guided-row-running .guided-row-spinner")).not.toBeNull();
    expect(container.querySelector(".chat-walk .spin")).toBeNull();
    expect(container.querySelectorAll("button.chat-walk-row")).toHaveLength(2);
    expect(container.querySelector(".chat-walk-more")?.textContent).toBe(ACTIVITY.rows.more.replace("{n}", String(of - 3)));
    (container.querySelector("button.chat-walk-row") as HTMLButtonElement).click();
    expect(HANDLERS.promoteStep).toHaveBeenCalledWith("batch");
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
