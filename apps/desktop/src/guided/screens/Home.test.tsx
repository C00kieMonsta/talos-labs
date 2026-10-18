// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { AppContext } from "../../app/context";
import { buildGate } from "../../app/gate";
import { fakeAdapters, fakeContextValue } from "../../app/testing";
import type { GuidedController, GuidedPhase } from "../state";
import { INERT_CHAT_BRIDGE } from "../testing";
import { Home } from "./Home";

vi.mock("../../chat/ChatScreen", () => ({ ChatScreen: () => createElement("div", { className: "guided-chat" }) }));
vi.mock("../../chat/ChatProgress", () => ({ ChatProgress: () => createElement("div", { className: "chat chat-progress-screen" }) }));

afterEach(cleanup);

function controller(phase: GuidedPhase): GuidedController {
  return { phase, progress: { done: 0, of: 0 }, start: vi.fn(), carryOn: vi.fn(), primary: vi.fn(), later: vi.fn(), next: vi.fn(), answer: vi.fn(), toggleList: vi.fn(), enterLicence: vi.fn(async () => undefined), doNext: vi.fn(), goToPaywall: vi.fn(), keepAsking: vi.fn(), accept: vi.fn(), chat: INERT_CHAT_BRIDGE };
}

function draw(phase: GuidedPhase) {
  const value = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: buildGate(null, { status: "none" }), scanState: { kind: "idle", report: null, last: null } });
  const { container } = render(createElement(AppContext.Provider, { value }, createElement(Home, { controller: controller(phase), onStart: vi.fn() })));
  return container;
}

const PLAN = { reportId: "r", steps: [], freeFixes: [], locked: [], leftAlone: [], accepted: [], waiting: [] } as never;

/* P0 (DESIGN-SIMPLE section 1): one screen per phase; the walk-through kinds draw nothing until P2 deletes them. */
describe("Home", () => {
  it("draws the start line for first_run, stopped and failed", () => {
    for (const phase of [{ kind: "first_run" }, { kind: "stopped", cancelled: true }, { kind: "failed", error: "timeout" }] as const) {
      const container = draw(phase);
      expect(container.querySelector(".chat-start-screen"), phase.kind).not.toBeNull();
      expect(container.querySelector("button.chat-start"), phase.kind).not.toBeNull();
      cleanup();
    }
  });

  it("draws the progress line while scanning and the chat once it landed", () => {
    expect(draw({ kind: "scanning" }).querySelector(".chat-progress-screen")).not.toBeNull();
    cleanup();
    expect(draw({ kind: "chat", plan: PLAN, diff: null, active: null, walking: false, resumed: false, reminders: [] }).querySelector(".guided-chat")).not.toBeNull();
  });

  it("draws nothing for the walk-through kinds", () => {
    for (const phase of [{ kind: "welcome" }, { kind: "plan", plan: PLAN, listOpen: false, same: false }, { kind: "end", plan: PLAN, fixed: [] }] as const) {
      expect(draw(phase).querySelector(".chat, .guided-chat"), phase.kind).toBeNull();
      cleanup();
    }
  });
});
