// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { seedForStep } from "../chat/cards";
import type { ChatMessage } from "../chat/state";
import { AT, planFor, run } from "../chat/testing";
import { WalkCard } from "./WalkCard";

afterEach(cleanup);
type Card = Extract<ChatMessage, { kind: "card" }>;
const step = planFor(true).steps.find(step => step.id === "show:TL-MAC-001")!;
const idle = run([{ type: "card_appended", at: AT, seed: { ...seedForStep(step), slot: "panel" } }]).messages.find((message): message is Card => message.kind === "card")!;
const working: Card = { ...idle, state: "working", live: false };
const failed: Card = { ...working, state: "failed", failure: { error: "settings_unavailable", batch: false } };

function draw(initial: Card) {
  const value = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: stubGate(true), scanState: { kind: "idle", last: null } });
  const handlers = { primary: vi.fn(), link: vi.fn(), checkAgain: vi.fn(), cancelWatch: vi.fn() };
  const tree = (card: Card) => <AppContext.Provider value={value}><textarea aria-label="Question" /><div data-testid="step-container" tabIndex={-1}><WalkCard card={card} index={null} handlers={handlers} /></div></AppContext.Provider>;
  const view = render(tree(initial));
  return { ...view, redraw: (card: Card) => view.rerender(tree(card)) };
}

it("keeps keyboard focus on the step when its pressed settings action disappears", () => {
  const view = draw(idle);
  screen.getByRole("button", { name: "Open FileVault settings" }).focus();
  view.redraw(working);
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "FileVault is off" }));
});

it("focuses the failure headline when the pending launch control disappears", () => {
  const view = draw(working);
  screen.getByRole("button", { name: "Cancel" }).focus();
  view.redraw(failed);
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "I couldn't open System Settings." }));
});

it("preserves focus when the person moves to their question before a launch fails", () => {
  const view = draw(working);
  const question = screen.getByRole("textbox", { name: "Question" });
  question.focus();
  view.redraw(failed);
  expect(document.activeElement).toBe(question);
});

it("recovers heading focus when the webview falls back to the containing panel", () => {
  const view = draw(working);
  screen.getByTestId("step-container").focus();
  view.redraw(failed);
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "I couldn't open System Settings." }));
});
