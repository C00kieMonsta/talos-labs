import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ALL_UNAVAILABLE, DEV_MACHINE, FILEVAULT_ON, EMPTY_GUIDED_MEMORY, MACOS_CATALOG, buildAllowed, buildGuidedPlan, evaluate } from "@talos/core";
import { AppContext } from "../../app/context";
import { stubGate } from "../../app/gate.testing";
import { fakeAdapters, fakeContextValue } from "../../app/testing";
import { EMPTY_BRIEF, pendingSections } from "../../scan/machine";
import { NOW, PROFILE, allowedFor, openedAction, planFor, REPORT, run, undoneOf } from "../../chat/testing";
import { resultSeed } from "../../checkup/rows";
import type { ChatController } from "../../chat/controller";
import { seedForStep } from "../../chat/cards";
import { reduce } from "../../chat/reduce";
import type { UseChat } from "../../chat/useChat";
import type { GuidedController, GuidedPhase } from "../state";
import { INERT_CHAT_BRIDGE } from "../testing";
import { Home } from "./Home";
import { DEFAULT_SETTINGS } from "../../settings";
const flags = vi.hoisted(() => ({ chat: null as unknown }));
vi.mock("../../chat/ChatLive", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../chat/ChatLive")>();
  return { ...actual, useChatLive: () => ({ chat: flags.chat, setScrollToRow: vi.fn() }) };
});
vi.mock("../../chat/ChatScreen", () => ({ ChatScreen: ({ onScrollToRow, resultAction }: { onScrollToRow?: (id: string) => void; resultAction?: { label: string; disabled: boolean; onClick(): void } }) => <div className="guided-chat"><button onClick={() => onScrollToRow?.("TL-MAC-001")}>Show me in the list</button>{resultAction && <button disabled={resultAction.disabled} onClick={resultAction.onClick}>{resultAction.label}</button>}</div> }));
afterEach(cleanup);
function draw(result = true, phase?: GuidedPhase, report = REPORT, chatBusy = false, activeStep = false, detailed = false, collecting = false) {
  const methods = new Map<PropertyKey, ReturnType<typeof vi.fn>>();
  const handlers = new Proxy({} as ChatController, { get: (_, name) => { if (!methods.has(name)) methods.set(name, vi.fn(() => name === "explainState" ? undefined : false)); return methods.get(name); } });
  const plan = result ? buildGuidedPlan(report, { licensed: true }, PROFILE, EMPTY_GUIDED_MEMORY, NOW) : planFor(true);
  const allowed = result ? buildAllowed({ plan, report, gate: { licensed: true }, scanReady: true, watchEnabled: true, memory: EMPTY_GUIDED_MEMORY, doneStepIds: [], watchItems: [] }) : allowedFor(plan, true);
  let state = result ? run([openedAction(plan, { resultSeed: resultSeed(plan, allowed, report, true) })]) : run([]);
  if (activeStep) state = reduce(state, { type: "card_appended", at: Date.parse(NOW), seed: { ...seedForStep(plan.steps.find(step => step.kind === "show")!), slot: "panel" } });
  flags.chat = { state, controller: handlers, chips: [], busy: chatBusy, extras: {}, forced: 0, promoted: 0, scrolledTo: null, reducedMotion: true, restored: false, nearLimit: vi.fn(), pacer: { rows: {}, found: { attention: 0, review: 0 }, phase: "areas", progress: 0, revealed: 0 }, noAi: false } as unknown as UseChat;
  const controller: GuidedController = { phase: phase ?? (result ? { kind: "chat", plan, diff: null, active: null, walking: false, reminders: [] } : { kind: "first_run" }), start: vi.fn(), chat: result ? { ...INERT_CHAT_BRIDGE, plan, undone: () => undoneOf(plan) } : INERT_CHAT_BRIDGE };
  const sections = { ...pendingSections(), firewall: "ok" as const, diskEncryption: "started" as const };
  const context = fakeContextValue({ license: { status: "none" }, adapters: fakeAdapters(), gate: stubGate(true), settings: detailed ? { ...DEFAULT_SETTINGS, profile: { ...DEFAULT_SETTINGS.profile, technical: "high" } } : undefined, scanState: collecting ? { kind: "collecting", startedAt: NOW, sections, previous: null } : result ? { kind: "ready", report, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF } : { kind: "idle", last: null } });
  const start = vi.fn(); render(<AppContext.Provider value={context}><Home controller={controller} onStart={start} /></AppContext.Provider>);
  return { start, controller, handlers, context };
}
it("starts with one check action and keeps the full panel out of the default view", () => {
  const h = draw(false); fireEvent.click(screen.getByRole("button", { name: "Check my Mac" })); expect(h.start).toHaveBeenCalledOnce();
  expect(screen.getByRole("heading", { name: "Your Mac check" })).toBeTruthy();
  expect(screen.getByText("Not checked yet")).toBeTruthy();
  expect(screen.getByText("The check-up reviews selected Mac settings. File and software checks are separate.")).toBeTruthy();
  expect(document.querySelector("#home-checklist")?.hasAttribute("hidden")).toBe(true);
});
it("shows measured collector progress while the first check runs", () => {
  const h = draw(false, { kind: "scanning" }, REPORT, false, false, false, true);
  expect(screen.getByRole("status").textContent).toContain("Checking your Mac settings. 1 of 17 areas complete, 1 in progress.");
  expect((screen.getByLabelText("Check-up areas complete") as HTMLProgressElement).value).toBe(1);
  expect(screen.queryByRole("button", { name: "Check my Mac" })).toBeNull();
  expect(h.handlers.explainState).not.toHaveBeenCalled();
});
it("keeps unknown checks visible when there are no pending fixes", () => {
  const unknownReport = evaluate(ALL_UNAVAILABLE, MACOS_CATALOG, { now: NOW, os: "macos" });
  draw(true, undefined, unknownReport);
  expect(screen.getByText("No pending setting fixes")).toBeTruthy();
  expect(screen.getByText("Some checks still need review. Open the checklist for details.")).toBeTruthy();
});
it("offers guided review with one action and leaves execution to normal confirmations", () => {
  const h = draw(); fireEvent.click(screen.getByRole("button", { name: "Guide me" }));
  expect(h.handlers.send).toHaveBeenCalledWith("Guide me"); expect(h.handlers.primary).not.toHaveBeenCalled();
  expect(document.querySelector(".pane-chat")?.previousElementSibling).toBeNull();
});
it("offers the FileVault steps beside the result and reveals its panel without applying a setting", () => {
  const h = draw();
  vi.mocked(h.handlers.reviewRule).mockReturnValue(true);
  fireEvent.click(screen.getByRole("button", { name: "Set up FileVault" }));
  expect(h.handlers.reviewRule).toHaveBeenCalledWith("TL-MAC-001");
  expect(h.handlers.primary).not.toHaveBeenCalled();
  expect(h.handlers.send).not.toHaveBeenCalled();
  expect(document.querySelector("#home-checklist")?.hasAttribute("hidden")).toBe(false);
});
it("disables the FileVault shortcut while another chat action is busy", () => {
  const h = draw(true, undefined, REPORT, true);
  const button = screen.getByRole("button", { name: "Set up FileVault" }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  expect(h.handlers.reviewRule).not.toHaveBeenCalled();
});
it("omits the FileVault shortcut when its result is unavailable", () => {
  const report = evaluate(ALL_UNAVAILABLE, MACOS_CATALOG, { now: NOW, os: "macos" });
  draw(true, undefined, report);
  expect(screen.queryByRole("button", { name: "Set up FileVault" })).toBeNull();
});
it("omits the FileVault shortcut once FileVault is verified on", () => {
  const report = evaluate(FILEVAULT_ON, MACOS_CATALOG, { now: NOW, os: "macos" });
  draw(true, undefined, report);
  expect(screen.queryByRole("button", { name: "Set up FileVault" })).toBeNull();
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
  fireEvent.click(screen.getByRole("button", { name: "See all results" }));
  expect(document.querySelector("#home-checklist")?.hasAttribute("hidden")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Hide all results" }));
  expect(document.querySelector(".guided-chat")).toBe(chat);
  expect(document.querySelector("#home-checklist")?.hasAttribute("hidden")).toBe(true);
});
it("reveals the checklist when the guide points at a row", () => {
  draw(); fireEvent.click(screen.getByRole("button", { name: "Show me in the list" }));
  expect(document.querySelector("#home-checklist")?.hasAttribute("hidden")).toBe(false);
});
it("reveals a requested checklist row while preserving the current focused step for Return", () => {
  const h = draw(true, undefined, REPORT, false, true);
  expect(document.querySelector(".panel-guidance")).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show me in the list" }));
  expect(document.querySelector(".panel-guidance")).toBeNull();
  expect(document.querySelector("#home-checklist")?.hasAttribute("hidden")).toBe(false);
  expect(document.querySelector('#home-checklist [data-rule-id="TL-MAC-001"]')).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Return to current step" }));
  expect(document.querySelector(".panel-guidance")).not.toBeNull();
  expect(h.handlers.primary).not.toHaveBeenCalled();
});
it("links directly to all security checks", () => {
  const h = draw(true, undefined, REPORT, false, false, true); fireEvent.click(screen.getByRole("button", { name: "All checks" }));
  expect(h.context.router.navigate).toHaveBeenCalledWith({ name: "overview" });
});
it("asks the chat for protection status without starting a scan or fix", () => {
  const h = draw(true, undefined, REPORT, false, false, true); const scan = vi.spyOn(h.context.adapters.protection, "scan"); const act = vi.spyOn(h.context.adapters.protection, "act");
  fireEvent.click(screen.getByRole("button", { name: "Protection status" }));
  expect(h.handlers.send).toHaveBeenCalledOnce();
  expect(h.handlers.send).toHaveBeenCalledWith("Protection status");
  expect(h.handlers.primary).not.toHaveBeenCalled();
  expect(scan).not.toHaveBeenCalled(); expect(act).not.toHaveBeenCalled();
});
it("disables Protection status while the chat is busy", () => {
  draw(true, undefined, REPORT, true, false, true);
  expect((screen.getByRole("button", { name: "Protection status" }) as HTMLButtonElement).disabled).toBe(true);
});
it("keeps one plain results control in the default guided view", () => {
  draw();
  expect(screen.getByRole("button", { name: "See all results" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "All checks" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Protection status" })).toBeNull();
});
