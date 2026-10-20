// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { DEV_MACHINE, MACOS_CATALOG, buildScope, evaluate } from "@talos/core";
import { weekSeed } from "../adapters/demo-journal-seed";
import { COVERAGE, JOURNAL } from "../guided/copy";
import { ChatScope } from "./ChatScope";
import { reduce } from "./reduce";
import { scopeLines, type ScopeLinesOptions } from "./scope-lines";
import type { ChatMessage } from "./state";
import { AT, openedAction, planFor, run } from "./testing";

afterEach(cleanup);

type App = Extract<ChatMessage, { kind: "app" }>;

// A local-time NOW keeps the week seed's check-up (NOW - 3 h) on the same local day in every zone.
const NOW = new Date(2026, 9, 18, 15, 0, 0);
const REPORT = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: "2026-10-18T08:00:00.000Z", os: "macos" });

/** The scope message as the reducer lands it from the controller's app_answered. */
function answered(entries: ReturnType<typeof weekSeed>, watchOn = true, watch: ScopeLinesOptions["watch"] = null): App {
  const { headline, scope } = scopeLines(buildScope(entries, REPORT, NOW), { watchOn, watch });
  const state = reduce(run([openedAction(planFor(true))]), { type: "app_answered", at: AT, answer: { headline, body: null, label: "scope", cards: [], scope } });
  return state.messages[state.messages.length - 1] as App;
}

function draw(message: App) {
  const onNavigate = vi.fn();
  const { container } = render(createElement(ChatScope, { message, onNavigate }));
  return { app: container.querySelector('.chat-app[data-label="scope"]') as HTMLElement, onNavigate };
}

describe("ChatScope", () => {
  it("draws the headline, one p per line, the five gaps as li under the lead, the hint and the Settings link; no card, no primary, no machine text", () => {
    const { app, onNavigate } = draw(answered(weekSeed(NOW)));
    expect(app).not.toBeNull();
    expect(app.querySelector("h2.chat-headline")?.textContent).toBe(JOURNAL.lead);
    const lines = [...app.querySelectorAll(".chat-scope > p")].map((p) => p.textContent);
    expect(lines).toHaveLength(9);
    expect(lines[0]).toBe(JOURNAL.source);
    expect(lines[1]).toMatch(/^Last full check: today at \d\d:\d\d\. I read 15 of 17 areas\.$/);
    expect(lines[7]).toBe(JOURNAL.gapsLead);
    expect(lines[8]).toBe(JOURNAL.exportHint);
    const gaps = [...app.querySelectorAll("ul.chat-scope-gaps li")].map((li) => li.textContent);
    expect(gaps).toEqual(Object.values(COVERAGE.gaps).map((pair) => pair[0]));
    const lead = app.querySelectorAll(".chat-scope > p")[7] as Element;
    expect(lead.nextElementSibling?.classList.contains("chat-scope-gaps")).toBe(true);
    const link = app.querySelector("button.guided-link") as HTMLButtonElement;
    expect(link.textContent).toBe(JOURNAL.openSettings);
    link.click();
    expect(onNavigate).toHaveBeenCalledWith({ name: "settings" });
    expect(app.querySelector(".button-primary, .chat-card")).toBeNull();
    expect(app.textContent).not.toMatch(/\/|TL-MAC-|sig\.|probe\./);
  });

  it("the empty journal draws the one line with no headline, no list and no link", () => {
    const { app } = draw(answered([]));
    expect(app.querySelector("h2.chat-headline")).toBeNull();
    expect([...app.querySelectorAll(".chat-scope > p")].map((p) => p.textContent)).toEqual([JOURNAL.empty]);
    expect(app.querySelector("ul.chat-scope-gaps")).toBeNull();
    expect(app.querySelector("button.guided-link")).toBeNull();
  });

  it("the watch-off case carries the off-now line with the past cycles in place of the count line", () => {
    const { app } = draw(answered(weekSeed(NOW), false, { recentCount: 2, lastCheckAt: new Date(NOW.getTime() - 12 * 60_000).toISOString() }));
    const lines = [...app.querySelectorAll(".chat-scope > p")].map((p) => p.textContent);
    expect(lines).toContain("The menu bar watch is off now. It ran 168 times in 8 days and saw 2 real changes today.");
    expect(lines.some((l) => l?.startsWith("The menu bar watch ran"))).toBe(false);
  });
});
