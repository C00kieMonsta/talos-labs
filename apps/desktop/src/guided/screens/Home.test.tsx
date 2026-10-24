import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DEV_MACHINE } from "@talos/core";
import { AppContext } from "../../app/context";
import { stubGate } from "../../app/gate.testing";
import { fakeAdapters, fakeContextValue } from "../../app/testing";
import { EMPTY_BRIEF } from "../../scan/machine";
import { allowedFor, openedAction, planFor, REPORT, run, undoneOf } from "../../chat/testing";
import { resultSeed } from "../../checkup/rows";
import type { ChatController } from "../../chat/controller";
import type { UseChat } from "../../chat/useChat";
import type { GuidedController, GuidedPhase } from "../state";
import { INERT_CHAT_BRIDGE } from "../testing";
import { Home } from "./Home";
const flags = vi.hoisted(() => ({ chat: null as unknown }));
vi.mock("../../chat/ChatLive", () => ({ useChatLive: () => ({ chat: flags.chat, setScrollToRow: vi.fn() }) }));
vi.mock("../../chat/ChatScreen", () => ({ ChatScreen: ({ onScrollToRow }: { onScrollToRow?: (id: string) => void }) => <div className="guided-chat"><button onClick={() => onScrollToRow?.("TL-MAC-001")}>Show me in the list</button></div> }));
afterEach(cleanup);
function draw(result = true, phase?: GuidedPhase) {
  const methods = new Map<PropertyKey, ReturnType<typeof vi.fn>>();
  const handlers = new Proxy({} as ChatController, { get: (_, name) => { if (!methods.has(name)) methods.set(name, vi.fn(() => false)); return methods.get(name); } });
  const plan = planFor(true);
  const state = result ? run([openedAction(plan, { resultSeed: resultSeed(plan, allowedFor(plan, true), REPORT, true) })]) : run([]);
  flags.chat = { state, controller: handlers, chips: [], busy: false, extras: {}, forced: 0, promoted: 0, scrolledTo: null, reducedMotion: true, restored: false, nearLimit: vi.fn(), pacer: { rows: {}, found: { attention: 0, review: 0 }, phase: "areas", progress: 0, revealed: 0 }, noAi: false } as unknown as UseChat;
  const controller: GuidedController = { phase: phase ?? (result ? { kind: "chat", plan, diff: null, active: null, walking: false, reminders: [] } : { kind: "first_run" }), start: vi.fn(), chat: result ? { ...INERT_CHAT_BRIDGE, plan, undone: () => undoneOf(plan) } : INERT_CHAT_BRIDGE };
  const context = fakeContextValue({ license: { status: "none" }, adapters: fakeAdapters(), gate: stubGate(true), scanState: result ? { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF } : { kind: "idle", last: null } });
  const start = vi.fn(); render(<AppContext.Provider value={context}><Home controller={controller} onStart={start} /></AppContext.Provider>);
  return { start, controller, handlers, context };
}
it("starts with one check action and keeps the full panel out of the default view", () => {
  const h = draw(false); fireEvent.click(screen.getByRole("button", { name: "Check my Mac" })); expect(h.start).toHaveBeenCalledOnce();
  expect(document.querySelector("#home-checklist")?.hasAttribute("hidden")).toBe(true);
});
it("offers guided review with one action and leaves execution to normal confirmations", () => {
  const h = draw(); fireEvent.click(screen.getByRole("button", { name: "Guide me" }));
  expect(h.handlers.send).toHaveBeenCalledWith("Guide me"); expect(h.handlers.primary).not.toHaveBeenCalled();
  expect(document.querySelector(".pane-chat")?.previousElementSibling).toBeNull();
});
it("shows the scan failure and retry without opening the checklist", () => {
  const h = draw(false, { kind: "failed", error: "timeout" });
  expect(screen.getByRole("heading", { name: "I couldn't finish checking." })).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("too long");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(h.controller.start).toHaveBeenCalledOnce();
});
it("opens and closes the checklist without replacing the chat", () => {
  draw(); const chat = document.querySelector(".guided-chat");
  fireEvent.click(screen.getByRole("button", { name: "View checklist" }));
  expect(document.querySelector("#home-checklist")?.hasAttribute("hidden")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Hide checklist" }));
  expect(document.querySelector(".guided-chat")).toBe(chat);
  expect(document.querySelector("#home-checklist")?.hasAttribute("hidden")).toBe(true);
});
it("reveals the checklist when the guide points at a row", () => {
  draw(); fireEvent.click(screen.getByRole("button", { name: "Show me in the list" }));
  expect(document.querySelector("#home-checklist")?.hasAttribute("hidden")).toBe(false);
});
it("links directly to all security checks", () => {
  const h = draw(); fireEvent.click(screen.getByRole("button", { name: "All checks" }));
  expect(h.context.router.navigate).toHaveBeenCalledWith({ name: "overview" });
});
