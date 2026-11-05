// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import type { ActivityEvent, DailyReading } from "@talos/core";
import { ACTIVITY, BATCH, CHAT } from "../guided/copy";
import { resultSeed } from "../checkup/rows";
import { ChatApp } from "./ChatApp";
import { reduce } from "./reduce";
import type { ChatMessage } from "./state";
import { ACT_ITEM, AT, READING, REPORT, allowedFor, openedAction, planFor, run } from "./testing";

afterEach(cleanup);

type App = Extract<ChatMessage, { kind: "app" }>;

const PLAN = planFor(true);
const SEED = resultSeed(PLAN, allowedFor(PLAN, true), REPORT, true);

function opening(reading: DailyReading | null): App {
  return run([openedAction(PLAN, { reading, resultSeed: SEED })]).messages[0] as App;
}

function draw(message: App) {
  const { container } = render(createElement(ChatApp, { message }));
  const app = container.querySelector(".chat-app") as HTMLElement;
  return { app, line: app.querySelector("p.guided-daily") };
}

/* CHAT LINES region (DESIGN-HOME-V2 section 3): the opening is two paragraphs with no headline, no daily line, no since rows, no urgent line and no Details link. */
describe("ChatApp", () => {
  it("draws the opening's two lines as paragraphs and nothing else, whatever the reading", () => {
    for (const reading of [READING, null, { ...READING, kind: "act" as const, word: "Act now." }]) {
      const { app, line } = draw(opening(reading));
      expect(line).toBeNull();
      expect(app.querySelector("h2.chat-headline")).toBeNull();
      const paragraphs = [...app.querySelectorAll("p.chat-app-body")].map((p) => p.textContent);
      expect(paragraphs).toHaveLength(2);
      expect(paragraphs[0]).toMatch(/^I found \d+ things\. One is urgent: /);
      expect(paragraphs[1]).toBe(CHAT.lines.tick.replace("{button}", BATCH.button));
      expect(app.querySelectorAll("button, a, .guided-urgent, .guided-list, .chat-details")).toHaveLength(0);
      expect(app.classList.contains("msg-body")).toBe(true);
      cleanup();
    }
  });

  it("keeps the since diff and the reading on the message for the panel's eyebrow without drawing them", () => {
    const message = run([openedAction(PLAN, { resultSeed: SEED, reading: READING, diff: { fixed: ["TL-MAC-002"], appeared: [], regressed: [], unchanged: [] } as never })]).messages[0] as App;
    expect(message.reading).toEqual(READING);
    expect(message.since).not.toBeNull();
    const { app } = draw(message);
    expect(app.querySelectorAll("p.chat-app-body")).toHaveLength(2);
    expect(app.querySelector(".guided-list")).toBeNull();
  });
});

/* AGENT part B, chat side (docs/design/DESIGN-AGENT.md 2b, 2e): the investigation message and the closer message. */
describe("ChatApp: the round and the closer", () => {
  const probe = (id: string, status: ActivityEvent["status"], outcome: ActivityEvent["outcome"], modelLine: string | null = null): ActivityEvent => ({ id: `r1:${id}`, cardId: "r1", kind: "probe", status, at: AT, endedAt: status === "running" ? null : AT, ruleId: null, count: null, step: null, of: null, probeId: id as ActivityEvent["probeId"], sectionKey: null, outcome, modelLine });
  const started = reduce(run([openedAction(planFor(true))]), { type: "round_started", at: AT, roundId: "r1", signalId: ACT_ITEM.signalId, ruleId: null, waiting: true });
  const roundMessage = (state = started) => state.messages.find((m): m is App => m.kind === "app" && m.label === "round")!;
  const drawRound = (message: App, activity: readonly ActivityEvent[], modelLines: boolean) => render(createElement(ChatApp, { message, activity, modelLines })).container.querySelector(".chat-app") as HTMLElement;

  it("draws the wait line with no rows while queued, then the lead with rows, the model line only under the row that has one and only with a judge, the state line last, and no control", () => {
    const empty = drawRound(roundMessage(), [], true);
    expect(empty.getAttribute("data-label")).toBe("round");
    expect(empty.querySelector("h2.chat-headline")?.textContent).toBe(ACTIVITY.chips.lookInto);
    expect(empty.querySelector("p.chat-app-body")?.textContent).toBe(ACTIVITY.investigate.wait);
    expect(empty.querySelector("ul.chat-activity")).toBeNull();
    expect(empty.querySelector(".chat-round-state")).toBeNull();
    cleanup();
    const rows = [probe("probe.persistence", "done", "changed", "A new start-up item is the pair worth checking."), probe("probe.listeners", "done", "same"), probe("probe.scheduled_jobs", "failed", "unavailable")];
    const live = drawRound(roundMessage(), rows, true);
    expect(live.querySelector("p.chat-app-body")?.textContent).toBe(ACTIVITY.investigate.lead);
    const items = live.querySelectorAll('ul.chat-activity[role="list"] > li.chat-activity-row[data-activity="probe"]');
    expect(items).toHaveLength(3);
    expect([...items].map((li) => li.querySelector(".activity-word")?.textContent)).toEqual(["changed", "same", "couldn't check"]);
    const lines = live.querySelectorAll("p.guided-model-line");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.parentElement).toBe(items[0]);
    expect(lines[0]?.querySelector("span.guided-model-badge")).toBeNull();
    expect(lines[0]?.textContent).toBe("A new start-up item is the pair worth checking.");
    expect(live.querySelector(".chat-round-state")).toBeNull();
    expect(live.querySelectorAll(".button-primary, .guided-link, button.chat-chip, [aria-live], [role='status']")).toHaveLength(0);
    cleanup();
    expect(drawRound(roundMessage(), rows, false).querySelector("p.guided-model-line")).toBeNull();
    cleanup();
    const rated = reduce(started, { type: "round_rated", at: AT, roundId: "r1", line: ACTIVITY.investigate.calm, card: null });
    const done = drawRound(roundMessage(rated), rows, true);
    expect(done.querySelector("p.chat-app-body.chat-round-state")?.textContent).toBe(ACTIVITY.investigate.calm);
    expect(done.lastElementChild?.classList.contains("chat-round-state")).toBe(true);
    expect(done.querySelector("p.chat-app-body")?.textContent).toBe(ACTIVITY.investigate.lead);
  });

  it("draws the closer message as the headline and one ok row with the until line", () => {
    const closer = reduce(run([openedAction(planFor(true))]), { type: "closer_set", at: AT, line: "I'll check every 15 minutes until 15:40." });
    const message = closer.messages.at(-1) as App;
    const { container } = render(createElement(ChatApp, { message }));
    const app = container.querySelector(".chat-app") as HTMLElement;
    expect(app.getAttribute("data-label")).toBe("closer");
    expect(app.querySelector("h2.chat-headline")?.textContent).toBe(ACTIVITY.closer.headline);
    expect(app.querySelectorAll("li.guided-row")).toHaveLength(1);
    expect(app.querySelector("li.guided-row-ok .guided-row-text")?.textContent).toBe("I'll check every 15 minutes until 15:40.");
    expect(app.querySelectorAll(".button-primary, .guided-link, button.chat-chip")).toHaveLength(0);
  });
});
