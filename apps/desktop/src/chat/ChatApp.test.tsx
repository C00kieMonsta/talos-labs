// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { ActivityEvent, DailyReading } from "@talos/core";
import { ACTIVITY } from "../guided/copy";
import { ChatApp } from "./ChatApp";
import { reduce } from "./reduce";
import type { ChatMessage } from "./state";
import { ACT_ITEM, AT, READING, openedAction, planFor, run } from "./testing";

afterEach(cleanup);

type App = Extract<ChatMessage, { kind: "app" }>;

function opening(reading: DailyReading | null): App {
  return run([openedAction(planFor(true), { reading })]).messages[0] as App;
}

function draw(message: App) {
  const { container } = render(createElement(ChatApp, { message }));
  const app = container.querySelector(".chat-app") as HTMLElement;
  return { app, line: app.querySelector("p.guided-daily") };
}

/* The opening's first line (docs/DESIGN-CHAT-UI.md section 4, DESIGN-DAILY section 3): the plan screen's line, same words, same classes, no control. */
describe("ChatApp", () => {
  it("draws the reading first, before the headline, as the plan screen's p.guided-daily with the icon, the word and the clause", () => {
    const { app, line } = draw(opening(READING));
    expect(line).not.toBeNull();
    expect(app.firstElementChild).toBe(line);
    expect(line?.querySelector("svg")).not.toBeNull();
    expect(line?.querySelector("span.daily-word")?.textContent).toBe("Calm.");
    expect(line?.querySelector("span.daily-clause")?.textContent).toBe("Day 3 of nothing changed.");
    expect(line?.children.length).toBe(3);
    expect(line?.querySelectorAll("button, a").length).toBe(0);
    expect(line?.textContent).not.toContain("72");
    expect(app.querySelector("h2.chat-headline")?.textContent).toMatch(/^I found \d+ things to fix\.$/);
    expect(line?.compareDocumentPosition(app.querySelector("h2.chat-headline") as Element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("draws nothing for no reading, an act-now day or a day with rows but no word, and the headline stays first", () => {
    for (const reading of [null, { ...READING, kind: "act" as const, word: "Act now." }, { ...READING, kind: "none" as const, word: "", clause: "" }]) {
      const { app, line } = draw(opening(reading));
      expect(line).toBeNull();
      expect(app.firstElementChild?.matches("h2.chat-headline")).toBe(true);
      cleanup();
    }
  });
});

/* DESIGN-SIMPLE P0: the opening carries the one "Details" link into the Overview; P1 moves it onto the result card. */
describe("ChatApp: the opening's Details link", () => {
  it("draws one guided-link named Details on the opening only, and navigates to the Overview", () => {
    const onNavigate = vi.fn();
    const { container } = render(createElement(ChatApp, { message: opening(null), onNavigate }));
    const links = container.querySelectorAll("button.guided-link.chat-details");
    expect(links.length).toBe(1);
    expect(links[0]?.textContent).toBe("Details");
    fireEvent.click(links[0] as HTMLButtonElement);
    expect(onNavigate).toHaveBeenCalledWith({ name: "overview" });
    cleanup();
    const ended = { ...opening(null), label: "end" as const };
    expect(render(createElement(ChatApp, { message: ended, onNavigate })).container.querySelector(".chat-details")).toBeNull();
    cleanup();
    expect(render(createElement(ChatApp, { message: opening(null) })).container.querySelector(".chat-details")).toBeNull();
  });
});

/* AGENT part B, chat side (docs/DESIGN-AGENT.md 2b, 2e): the investigation message and the closer message. */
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
