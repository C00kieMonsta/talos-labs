// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ActivityEvent } from "@talos/core";
import { DEV_MACHINE } from "@talos/core";
import { AppContext } from "../app/context";
import { FishyContext, INERT_FISHY } from "../guided/fishy/controller";
import type { FishyController } from "../guided/fishy/controller";
import { fakeAdapters, fakeBatchPlan, fakeContextValue } from "../app/testing";
import { ACTIVITY, BATCH, CHAT, END, EXPLAIN, FISHY, FIX, PERMISSION, QUESTION, RECIPE, SHOW, WATCH } from "../guided/copy";
import { guidedFor } from "../guided/plan";
import type { BriefState, FixingState } from "../scan/machine";
import { EMPTY_BRIEF } from "../scan/machine";
import { ChatCard } from "./ChatCard";
import { chatActivityRow } from "./ChatActivity";
import type { ChatHandlers } from "./handlers";
import type { ChatMessage } from "./state";
import { ACT_ITEM, AT, REPORT, planFor, planForBatch, stepById } from "./testing";
import { seedForStep, watchCard, writeUpCard } from "./cards";
import { stubGate } from "../app/gate.testing";

afterEach(cleanup);

type Card = Extract<ChatMessage, { kind: "card" }>;
const HANDLERS: ChatHandlers = { send: vi.fn(), chip: vi.fn(), primary: vi.fn(), link: vi.fn(), checkAgain: vi.fn(), cancelWatch: vi.fn(), promote: vi.fn(), promoteStep: vi.fn(), stop: vi.fn(), licenceAccepted: vi.fn(), navigate: vi.fn(), draftConsumed: vi.fn(), explainState: vi.fn(), save: vi.fn(), toggleRecipe: vi.fn(), toggleLater: vi.fn(), leaveAloneRow: vi.fn(), unlockToggle: vi.fn(), scrollToRow: vi.fn(), permission: vi.fn(), reopen: vi.fn() };
const PLAN = planFor(true);
/** The dev machine has no batch since V1 runs no admin command; the batch cards come from the batch machine. */
const BATCH_PLAN = planForBatch(true);

function mount(message: Card, options: { fixing?: FixingState | null; licensed?: boolean; aiEnabled?: boolean; extra?: readonly ActivityEvent[]; brief?: BriefState; fishy?: FishyController; developer?: boolean } = {}) {
  const licensed = options.licensed ?? true;
  const base = fakeContextValue({
    adapters: fakeAdapters(),
    license: { status: "none" },
    gate: stubGate(licensed),
    scanState: { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: options.fixing ?? null, watching: null, brief: options.brief ?? EMPTY_BRIEF },
  });
  const value = { ...base, settings: { ...base.settings, explainer: { ...base.settings.explainer, aiEnabled: options.aiEnabled ?? true }, developer: { ...base.settings.developer, enabled: options.developer === true } }, ai: { ...base.ai, availability: "available" as const } };
  const cardEl = createElement(ChatCard, { message, handlers: HANDLERS, extraRows: options.extra ?? [] });
  return render(createElement(AppContext.Provider, { value }, createElement(FishyContext.Provider, { value: options.fishy ?? INERT_FISHY }, cardEl)));
}

function card(seed = seedForStep(stepById(BATCH_PLAN, "batch")), live = true): Card {
  return { id: "c1", kind: "card", at: AT, cardId: "c1", card: seed.card, step: seed.step, item: seed.item, noticedAt: null, slot: "log", recipe: seed.recipe ?? null, state: "idle", live, outcome: null, result: null, rows: [], failure: null, writeUpText: null, copiedAt: null, savedAt: null };
}

const batchFixing = (phase: FixingState["phase"]): FixingState => ({ kind: "batch", plan: fakeBatchPlan(), phase, step: 0, of: 0, item: null, error: null, outcome: null, byRule: {} });

describe("ChatCard", () => {
  it("draws one primary, one link and the Explain disclosure on an idle batch card, with the cue bar only for critical and high", () => {
    const { container } = mount(card());
    expect(container.querySelectorAll(".button-primary")).toHaveLength(1);
    expect(container.querySelectorAll(".guided-link")).toHaveLength(1);
    expect(container.querySelector(".guided-explain summary")?.textContent).toBe(EXPLAIN.open);
    expect(container.querySelector(".chat-card")?.getAttribute("data-kind")).toBe("batch");
    // The batch machine's batch is two medium rules, so it draws no cue bar.
    expect(container.querySelector(".chat-card-high, .chat-card-critical")).toBeNull();
    expect(container.querySelector("h3.chat-headline")?.getAttribute("tabindex")).toBe("-1");
    cleanup();
    const high = mount(card(seedForStep(stepById(PLAN, "show:TL-MAC-002"))));
    expect(high.container.querySelector(".chat-card-high, .chat-card-critical")).not.toBeNull();
    expect(high.container.querySelector(".chat-card")?.getAttribute("data-cue")).toMatch(/^(critical|high)$/);
    cleanup();
    const medium = mount(card(seedForStep(stepById(PLAN, "show:TL-MAC-026"))));
    expect(medium.container.querySelector(".chat-card-high, .chat-card-critical")).toBeNull();
    expect(medium.container.querySelector(".button-primary")?.textContent).toBe(QUESTION.yes);
    expect(medium.container.querySelector(".guided-link")?.textContent).toBe(QUESTION.no);
  });

  it("while working it has no primary and no link, and shows the rows with one running", () => {
    const working: Card = { ...card(), state: "working", live: false };
    const { container } = mount(working, { fixing: { kind: "batch", plan: fakeBatchPlan(), phase: "running", step: 1, of: 1, item: 0, error: null, outcome: null, byRule: {} } });
    expect(container.querySelectorAll(".button-primary")).toHaveLength(0);
    expect(container.querySelectorAll(".guided-link")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: SHOW.cancel })).toBeNull();
    const rows = [...container.querySelectorAll(".chat-activity-row")];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((r) => r.getAttribute("data-state") === "running")).toHaveLength(1);
    for (const r of rows) expect(r.querySelector(".activity-word")?.textContent?.length).toBeGreaterThan(0);
  });

  it("lets a watched pane be cancelled and keeps keyboard focus on its heading", () => {
    const watching: Card = { ...card(seedForStep(stepById(PLAN, "show:TL-MAC-001"))), state: "working", live: false, result: SHOW.opened };
    const { container } = mount(watching);
    expect(screen.getByRole("button", { name: FIX.seeIfItWorked })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: SHOW.cancel }));
    expect(HANDLERS.cancelWatch).toHaveBeenCalledWith(watching.id);
    expect(document.activeElement).toBe(container.querySelector("h3.chat-headline"));
  });

  it("resolved: the result line and the done rows, nothing to press; failed: the failure copy with its one primary and later link", () => {
    const resolved: Card = { ...card(), state: "resolved", live: false, result: "1 of 2 fixed.", rows: [{ ruleId: "TL-MAC-013", ok: true, text: "The screen locks soon." }, { ruleId: "TL-MAC-032", ok: false, text: "AirDrop", tag: "Did not change" }] };
    const { container } = mount(resolved);
    expect(container.querySelector(".chat-result")?.textContent).toContain("1 of 2 fixed.");
    expect(container.querySelectorAll(".guided-row")).toHaveLength(2);
    expect(container.querySelectorAll(".button-primary, .guided-link")).toHaveLength(0);
    cleanup();
    // No V1 fix asks for a password, so the failure is one a password-free fix can meet.
    const failed: Card = { ...card(seedForStep(stepById(PLAN, "fix:TL-MAC-032"))), state: "failed", live: true, result: "", failure: { error: "timeout", batch: false } };
    const f = mount(failed);
    expect(f.container.querySelector(".chat-headline")?.textContent).toBe("Your Mac did not answer.");
    expect(f.container.querySelector(".button-primary")?.textContent).toBe(FIX.tryAgain);
    expect(f.container.querySelector(".guided-link")?.textContent).toBe(FIX.later);
    cleanup();
    const stale: Card = { ...card(), state: "stale", live: false, result: CHAT.staleDone };
    const s = mount(stale);
    expect(s.container.querySelector(".chat-result")?.textContent).toBe(CHAT.staleDone);
    expect(s.container.querySelectorAll(".button-primary, .guided-link, .guided-explain")).toHaveLength(0);
  });

  it("the chooser cards: 022 opens its pane, the 029 passphrase form in place of the primary; permission and lock cards", () => {
    const share = mount(card(seedForStep(stepById(PLAN, "show:TL-MAC-022"))));
    expect(share.container.querySelector(".button-primary")?.textContent).toBe(SHOW.button);
    expect(share.container.querySelector("p.guided-meta-line")).toBeNull();
    cleanup();
    const key = mount(card({ card: { kind: "fix", ruleId: "TL-MAC-029", ruleIds: ["TL-MAC-029"], severity: "high" }, step: { id: "fix:TL-MAC-029:/k", kind: "fix", ruleId: "TL-MAC-029", choice: { kind: "ssh_key", path: "/k" }, passphrase: true }, item: null }));
    expect(key.container.querySelector(".passphrase-form")).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
    expect(key.container.querySelectorAll(".button-primary")).toHaveLength(1);
    expect(key.container.querySelector(".button-primary")?.textContent).toBe(FIX.passphrase);
    cleanup();
    const permission = mount(card(seedForStep(stepById(PLAN, "permission:full_disk_access"))));
    expect(permission.container.querySelector(".button-primary")?.textContent).toBe(PERMISSION.button);
    expect(permission.container.querySelector(".guided-explain")).toBeNull();
  });

  it("the watch card leads with the alert icon and the chat's own rows draw with their state word", () => {
    const seed = { ...watchCard(ACT_ITEM), noticedAt: ACT_ITEM.changedAt };
    const message: Card = { ...card(seed), noticedAt: ACT_ITEM.changedAt };
    const { container } = mount(message);
    expect(container.querySelector("h3.chat-headline .icon")).not.toBeNull();
    expect(container.querySelector(".chat-card")?.getAttribute("data-cue")).toBe("critical");
    expect(container.querySelector(".chat-headline")?.textContent).toContain("Act now:");
    cleanup();
    const watching: Card = { ...card(seedForStep(stepById(PLAN, "show:TL-MAC-001"))), state: "working", live: false, result: "I've opened the right page." };
    const w = mount(watching, { extra: [chatActivityRow("c1", "watching", "running", AT)] });
    const row = w.container.querySelector(".chat-activity-row");
    expect(row?.getAttribute("data-activity")).toBe("watching");
    expect(row?.querySelector(".activity-word")?.textContent).toBe(ACTIVITY.words.watching);
    expect(w.container.querySelector(".guided-link")?.textContent).toBe(FIX.seeIfItWorked);
    expect(w.container.querySelectorAll(".button-primary")).toHaveLength(0);
  });
});

/* AGENT part B region: the write-up card (docs/design/DESIGN-AGENT.md 2g). */
describe("ChatCard: the write-up", () => {
  it("draws the pre, one Copy it primary, one Save as a file… link, no Explain and no live region; Copied shows after a copy, Saved. after a save", () => {
    const text = "Talos Labs check-up, 17 October\nScore 72 out of 100, Fair.";
    const message: Card = { ...card(writeUpCard(text)), writeUpText: text };
    const { container } = mount(message);
    expect(container.querySelector("pre.chat-writeup")?.textContent).toBe(text);
    expect(container.querySelector("pre.chat-writeup")?.getAttribute("tabindex")).toBe("0");
    // One block span per line; the indented items hang (chat.css .chat-writeup-item); the text itself is unchanged.
    const lines = Array.from(container.querySelectorAll("pre.chat-writeup > span.chat-writeup-line"));
    expect(lines.length).toBe(text.split("\n").length);
    expect(lines.map((l) => l.classList.contains("chat-writeup-item"))).toEqual(text.split("\n").map((l) => l.startsWith("  ")));
    expect(lines.map((l) => l.textContent?.replace(/\n$/, ""))).toEqual(text.split("\n"));
    expect(container.querySelectorAll(".button-primary")).toHaveLength(1);
    expect(container.querySelector(".button-primary")?.textContent).toBe(ACTIVITY.writeUp.copy);
    expect(container.querySelectorAll(".guided-link")).toHaveLength(1);
    expect(container.querySelector(".guided-link.chat-writeup-save")?.textContent).toBe(ACTIVITY.writeUp.save);
    expect(container.querySelector(".chat-writeup-saved")).toBeNull();
    (container.querySelector(".chat-writeup-save") as HTMLButtonElement).click();
    expect(HANDLERS.save).toHaveBeenCalledWith("c1");
    expect(container.querySelector(".guided-explain")).toBeNull();
    expect(container.querySelector("[role='status'], [aria-live]")).toBeNull();
    expect(container.querySelector(".chat-card-body")?.textContent).toBe(ACTIVITY.writeUp.lead);
    expect(container.querySelector(".chat-writeup-copied")).toBeNull();
    cleanup();
    const copied = mount({ ...message, copiedAt: AT });
    expect(copied.container.querySelector(".chat-writeup-copied")?.textContent).toBe(ACTIVITY.writeUp.copied);
    cleanup();
    const saved = mount({ ...message, savedAt: AT });
    expect(saved.container.querySelector(".chat-writeup-saved")?.textContent).toBe(ACTIVITY.writeUp.saved);
    expect(saved.container.querySelectorAll(".guided-link")).toHaveLength(1);
    expect(saved.container.querySelector("[role='status'], [aria-live]")).toBeNull();
  });
});

/* AI presence region (DESIGN-AI-PRESENCE moment 2, the chat's form): the cached step line under the card's link. */
describe("ChatCard: the step line", () => {
  const LINE = "You work from cafés, so this is the one strangers on the same Wi-Fi can reach.";
  const batch = stepById(BATCH_PLAN, "batch");
  const first = batch.kind === "batch" ? batch.ruleIds[0]! : "TL-MAC-013";
  const brief = (ruleId: string): BriefState => ({ ...EMPTY_BRIEF, plan: { key: "k", kind: "ready", value: { summary: "s", stepLines: [{ ruleId: ruleId as never, line: LINE }] }, provider: "chatgpt", reason: null, fromFile: false } });

  it("draws the line after the link and before the Explain disclosure on an idle card, without a badge, never between the body and the primary", () => {
    const { container } = mount(card(), { brief: brief(first) });
    const block = container.querySelector("div.guided-model.chat-step-line") as HTMLElement;
    expect(block.querySelector(".model-text p")?.textContent).toBe(LINE);
    expect(block.querySelector("p.chat-badge")).toBeNull();
    expect(block?.getAttribute("data-provider")).toBe("chatgpt");
    const primary = container.querySelector(".chat-card-primary") as HTMLElement;
    const link = container.querySelector(".guided-link") as HTMLElement;
    const explain = container.querySelector(".guided-explain") as HTMLElement;
    expect(primary.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(link.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(block.compareDocumentPosition(explain) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelectorAll(".button-primary")).toHaveLength(1);
  });

  it("a batch card reads its first rule's line; a show card its own; nothing without a line, while working or resolved", () => {
    const show = mount(card(seedForStep(stepById(PLAN, "show:TL-MAC-026"))), { brief: brief("TL-MAC-026") });
    expect(show.container.querySelector(".chat-step-line .model-text p")?.textContent).toBe(LINE);
    cleanup();
    const other = mount(card(), { brief: brief("TL-MAC-026") });
    expect(other.container.querySelector(".chat-step-line")).toBeNull();
    cleanup();
    const working = mount({ ...card(), state: "working", live: false }, { brief: brief(first) });
    expect(working.container.querySelector(".chat-step-line")).toBeNull();
    cleanup();
    const resolved = mount({ ...card(), state: "resolved", live: false, outcome: "fixed", result: "Done." }, { brief: brief(first) });
    expect(resolved.container.querySelector(".chat-step-line")).toBeNull();
  });

  /* Busy slots and "later" (2026-10-18), decision 4: the show card keeps its line while the watcher runs (DESIGN-AI-PRESENCE moment 2, the chat's exception). */
  const showWorking = () => mount({ ...card(seedForStep(stepById(PLAN, "show:TL-MAC-026"))), state: "working", live: false, result: SHOW.opened }, { brief: brief("TL-MAC-026") });

  it("a show card working with the watcher draws its line after Check again and before the disclosure; a working batch card still draws none", () => {
    const { container } = showWorking();
    const root = container.querySelector(".chat-card") as HTMLElement;
    expect(root.getAttribute("data-kind")).toBe("show");
    expect(root.getAttribute("data-state")).toBe("working");
    const block = container.querySelector("div.guided-model.chat-step-line") as HTMLElement;
    expect(block.querySelector(".model-text p")?.textContent).toBe(LINE);
    expect(block.querySelector("p.chat-badge")).toBeNull();
    const link = container.querySelector(".guided-link") as HTMLElement;
    expect(link.textContent).toBe(FIX.seeIfItWorked);
    const explain = container.querySelector(".guided-explain") as HTMLElement;
    expect(link.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(block.compareDocumentPosition(explain) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelectorAll(".button-primary")).toHaveLength(0);
    cleanup();
    const batch = mount({ ...card(), state: "working", live: false }, { brief: brief(first) });
    expect(batch.container.querySelector(".chat-step-line")).toBeNull();
  });
});

/* Iteration 5 section 8: the recipe card's DOM, over the batch machine's batch [TL-MAC-013, TL-MAC-032]. */
describe("ChatCard: the recipe", () => {
  const batch = stepById(BATCH_PLAN, "batch");
  const ids = batch.kind === "batch" ? batch.ruleIds : [];
  const recipe = (ticked: readonly string[], later: { ruleId: "TL-MAC-029" | "TL-MAC-001"; reason: "needs_passphrase" | "settings_link" }[] = [{ ruleId: "TL-MAC-029", reason: "needs_passphrase" }]) => {
    const step = batch.kind === "batch" ? { ...batch, ruleIds: batch.ruleIds.filter((id) => ticked.includes(id)) } : batch;
    return card({ ...seedForStep(step), card: { kind: "batch", ruleId: null, ruleIds: ids, severity: "high" }, recipe: { document: { version: 1, reportId: "r", source: "app", run: ticked as never, later, locked: [] }, ticked: ticked as never, tickedLater: [] } });
  };

  it("idle: the authored headline, one checkbox per row with the model's ticks, no meta line, the 029 row under then, one primary, one link, the foot last; a tap reaches toggleRecipe", () => {
    const { container } = mount(recipe([ids[0]!]));
    const root = container.querySelector(".chat-card") as HTMLElement;
    expect(root.getAttribute("data-kind")).toBe("batch");
    expect(root.getAttribute("data-recipe")).toBe("true");
    expect(container.querySelector(".chat-headline")?.textContent).toBe(RECIPE.title);
    const boxes = [...container.querySelectorAll("ul.guided-list.recipe-list > li > label > input[type=checkbox]")] as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual(ids.map((id) => id === ids[0]));
    const list = container.querySelector("ul.recipe-list") as HTMLElement;
    expect(container.querySelector("p.guided-meta-line")).toBeNull();
    const then = container.querySelector(".chat-recipe-then") as HTMLElement;
    expect(then.textContent).toBe(RECIPE.then);
    expect(list.compareDocumentPosition(then) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([...container.querySelectorAll(".chat-recipe-then + ul.guided-list .guided-row-text")].map((r) => r.textContent)).toEqual([guidedFor("TL-MAC-029").headline]);
    expect(container.querySelectorAll(".button-primary")).toHaveLength(1);
    expect(container.querySelector(".button-primary")?.textContent).toBe(BATCH.button);
    expect(container.querySelectorAll(".guided-link")).toHaveLength(1);
    const foot = container.querySelector(".chat-recipe-rest") as HTMLElement;
    expect(foot.textContent).toBe(ACTIVITY.recipe.rest);
    expect((container.querySelector(".guided-link") as HTMLElement).compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector(".chat-card-body")).toBeNull();
    boxes[1]!.click();
    expect(HANDLERS.toggleRecipe).toHaveBeenCalledWith("c1", ids[1]);
    expect(HANDLERS.primary).not.toHaveBeenCalled();
  });

  it("no meta line, and no foot and no then rows without a later entry; working and resolved draw no checkbox", () => {
    const quiet = mount(recipe(["TL-MAC-032"], []));
    expect(quiet.container.querySelector("p.chat-card-meta")).toBeNull();
    expect(quiet.container.querySelector(".chat-recipe-rest")).toBeNull();
    expect(quiet.container.querySelector(".chat-recipe-then")).toBeNull();
    expect(quiet.container.querySelectorAll("input[type=checkbox]")).toHaveLength(ids.length);
    cleanup();
    const working = mount({ ...recipe([ids[0]!]), state: "working", live: false }, { fixing: batchFixing("running") });
    expect(working.container.querySelectorAll("input[type=checkbox]")).toHaveLength(0);
    expect(working.container.querySelectorAll(".button-primary, .guided-link")).toHaveLength(0);
    // The ticked rows stay on the card while it runs, as plain rows, so "these" points at something.
    expect([...working.container.querySelectorAll("ul.guided-list:not(.recipe-list) .guided-row-text")].map((r) => r.textContent)).toEqual([guidedFor(ids[0]!).headline]);
    cleanup();
    const unticked = mount(recipe([]));
    expect((unticked.container.querySelector(".button-primary") as HTMLButtonElement).disabled).toBe(true);
    expect(unticked.container.querySelectorAll("input[type=checkbox]")).toHaveLength(ids.length);
    cleanup();
    const resolved = mount({ ...recipe(ids), state: "resolved", live: false, outcome: "fixed", result: "Done. 2 things fixed.", rows: ids.map((ruleId) => ({ ruleId, ok: true, text: "x" })) });
    expect(resolved.container.querySelectorAll("input[type=checkbox]")).toHaveLength(0);
    expect(resolved.container.querySelectorAll(":scope > div > ul.guided-list .guided-row, .guided-row")).toHaveLength(ids.length);
    expect(resolved.container.querySelector(".chat-recipe-rest")).toBeNull();
  });

  /* Ledger row 34, moved off the home panel (the owner's report of 2026-10-20): the recipe as read-only JSON with one Copy button. */
  it("the JSON block draws only in Developer mode with something to run, closed, and Copy writes the document", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    expect(mount(recipe([ids[0]!])).container.querySelector(".recipe-json")).toBeNull();
    cleanup();
    expect(mount(recipe([]), { developer: true }).container.querySelector(".recipe-json")).toBeNull();
    cleanup();
    const { container } = mount(recipe([ids[0]!]), { developer: true });
    const block = container.querySelector("details.recipe-json") as HTMLDetailsElement;
    expect(block).not.toBeNull();
    expect(block.open).toBe(false);
    expect(block.querySelector("summary")?.textContent).toBe(RECIPE.json);
    const text = block.querySelector("pre")?.textContent ?? "";
    expect(JSON.parse(text)).toMatchObject({ version: 1, reportId: "r", run: [ids[0]] });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy recipe" }));
    });
    expect(writeText).toHaveBeenCalledWith(text);
    // The block adds no primary and no live region.
    expect(container.querySelectorAll(".button-primary")).toHaveLength(1);
    expect(block.querySelectorAll('[role="status"], [aria-live]:not([aria-live="off"])')).toHaveLength(0);
  });
});

/* CHAT LINES region (DESIGN-HOME-V2 section 3): the link form while the panel lists the step, and the look card from a notification tap. */
describe("ChatCard: the link form and the look card", () => {
  it("a step card the panel lists draws the headline, the body and Show me in the list, no primary, no link, no disclosure", () => {
    const seed = seedForStep(stepById(PLAN, "show:TL-MAC-001"));
    const message: Card = { ...card(seed, false) };
    const { container } = render(createElement(AppContext.Provider, { value: fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: stubGate(true), scanState: { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF } }) }, createElement(ChatCard, { message, handlers: HANDLERS, extraRows: [], panelRows: ["TL-MAC-001", "TL-MAC-002"] })));
    const root = container.querySelector(".chat-card") as HTMLElement;
    expect(root.getAttribute("data-listed")).toBe("true");
    expect(root.getAttribute("data-cue")).toBe("critical");
    expect(root.querySelector("h3.chat-headline")?.textContent).toBe(guidedFor("TL-MAC-001").headline);
    expect(root.querySelectorAll(".button-primary, .guided-explain, .passphrase-form")).toHaveLength(0);
    const links = root.querySelectorAll(".guided-link");
    expect(links).toHaveLength(1);
    expect(links[0]?.textContent).toBe(CHAT.showInList);
    (links[0] as HTMLButtonElement).click();
    expect(HANDLERS.scrollToRow).toHaveBeenCalledWith("TL-MAC-001");
    cleanup();
    // A live card, or one for a rule the panel does not list, keeps its primary.
    expect(mount({ ...message, live: true }).container.querySelectorAll(".button-primary")).toHaveLength(1);
  });

  it("the look card reads the item's headline, the why line, Show me and I know, leave it, with the high cue; the act card keeps the act-now form", () => {
    const look: Card = { ...card({ ...watchCard({ ...ACT_ITEM, severity: "high" }), noticedAt: ACT_ITEM.changedAt, rating: "look" }), noticedAt: ACT_ITEM.changedAt, rating: "look" };
    const { container } = mount(look);
    expect(container.querySelector(".chat-headline")?.textContent).toBe(FISHY.noticed.headline[ACT_ITEM.kind]);
    expect(container.querySelector(".chat-card-body")?.textContent).toBe(WATCH.why[ACT_ITEM.kind]);
    expect(container.querySelector(".button-primary")?.textContent).toBe(WATCH.showMe);
    expect(container.querySelector(".guided-link")?.textContent).toBe(CHAT.lookLink);
    expect(container.querySelector(".chat-card")?.getAttribute("data-cue")).toBe("high");
    expect(container.querySelector(".card-actions")?.children).toHaveLength(2);
    cleanup();
    const act: Card = { ...card({ ...watchCard(ACT_ITEM), noticedAt: ACT_ITEM.changedAt }), noticedAt: ACT_ITEM.changedAt };
    const a = mount(act);
    expect(a.container.querySelector(".chat-headline")?.textContent).toContain("Act now:");
    expect(a.container.querySelector(".button-primary")?.textContent).toBe(WATCH.seeWhatToDo);
    expect(a.container.querySelector(".guided-link")?.textContent).toBe(FISHY.noticed.link);
    cleanup();
    // The person finished the flow for this signal: the act card no longer offers it.
    const done = mount(act, { fishy: { ...INERT_FISHY, resolved: new Set([ACT_ITEM.signalId]) } });
    expect(done.container.querySelector(".button-primary")).toBeNull();
  });

  it("a details card for a rule that passes now draws the done line instead of the problem's why", () => {
    const passing = REPORT.results.find((r) => r.status === "pass")!.ruleId;
    const failing = REPORT.findings[0]!.ruleId;
    const details = (ruleId: typeof passing) => card({ card: { kind: "details", ruleId, ruleIds: [ruleId], severity: null }, step: null, item: null }, false);
    const fine = mount(details(passing));
    expect(fine.container.querySelector(".chat-card-body")?.textContent).toBe(CHAT.staleDone);
    expect(fine.container.querySelector(".button-primary")?.textContent).toBe(END.details);
    cleanup();
    const open = mount(details(failing));
    expect(open.container.querySelector(".chat-card-body")?.textContent).toBe(guidedFor(failing).why);
  });
});
