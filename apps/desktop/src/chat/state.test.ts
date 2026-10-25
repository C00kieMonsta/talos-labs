import { aiStatus } from "./ai-status";
import { describe, expect, it } from "vitest";
import { ALL_UNAVAILABLE, EMPTY_GUIDED_MEMORY, MACOS_CATALOG, buildGuidedPlan, evaluate } from "@talos/core";
import type { ExplainerFailure } from "@talos/core";
import { ACTIVITY, BATCH, CHAT, END, EXPLAIN, FISHY, SHOW } from "../guided/copy";
import { guidedFor } from "../guided/plan";
import { seedForStep } from "./cards";
import { walkChecklist } from "./walk";
import { reduce } from "./reduce";
import type { ChatAction, ChatMessage, ChatState } from "./state";
import { initialChatState } from "./state";
import { resultSeed } from "../checkup/rows";
import { ACT_ITEM, AT, BATCH_REPORT, NOW, PROFILE, READING, REPLY, REPORT, allowedFor, allowedForBatch, openedAction, planFor, planForBatch, run, stepById, undoneOf } from "./testing";

const PLAN_L = planFor(true);
const COMPLETE_PLAN_L = { ...PLAN_L, unreadable: 0, worthALook: [] };
const PLAN_F = planFor(false);
/** The dev machine has no batch since V1 runs no admin command; the batch cases read the batch machine. */
const PLAN_B = planForBatch(true);

const FAILURES: readonly ExplainerFailure[] = ["not_configured", "no_api_key", "network", "auth", "timeout", "rejected_output", "refused", "unknown", "unavailable", "too_long", "cancelled", "busy", "needs_sign_in", "limit_reached", "provider_unavailable"];

function cards(state: ChatState) {
  return state.messages.filter((m): m is Extract<ChatMessage, { kind: "card" }> => m.kind === "card");
}

function kinds(state: ChatState): string[] {
  return state.messages.map((m) => m.kind);
}

const sent: ChatAction = { type: "person_sent", at: AT, text: "Why does the disk matter?", turnId: "t1" };

/* Busy slots and "later" (2026-10-18): a busy on a fresh turn queues it. */
const busyFailed: ChatAction = { type: "model_failed", at: AT, turnId: "t1", reason: "busy", until: null };

/* CHAT LINES region (DESIGN-HOME-V2 section 3): the opening is two lines under the day divider; the ready and diagnosing turns sit above it. */
describe("reduce: the opening", () => {
  const SEED = resultSeed(PLAN_L, allowedFor(PLAN_L, true), REPORT, true);

  it("draws the count and the urgent row's headline, then the tick line, with no headline, no urgent field and the result card in the panel", () => {
    const state = run([openedAction(PLAN_L, { resultSeed: SEED })]);
    const app = state.messages[0];
    expect(app?.kind).toBe("app");
    if (app?.kind !== "app") return;
    expect(app.label).toBe("opening");
    expect(app.headline).toBeNull();
    expect(app.urgent).toBeNull();
    const lines = app.body?.split("\n") ?? [];
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(CHAT.lines.result.replace("{n}", String(SEED.card.ruleIds.length)).replace("{headline}", "your disk is not locked"));
    expect(lines[1]).toBe(CHAT.lines.tick);
    expect(lines[1]).toBe(CHAT.lines.tick.replace("{button}", BATCH.button));
    const result = cards(state).find((c) => c.card.kind === "result");
    expect(result?.slot).toBe("panel");
    expect(state.live).toBe(result?.id);
    expect(state.announce.text).toBe(lines[0]);
    expect(app.rows).toEqual([]);
  });

  it("the tick line names the panel's primary: Show me where for a pane-only seed and unlicensed; no tick line without a seed", () => {
    const recipe = SEED.recipe;
    if (recipe === undefined) throw new Error("no recipe");
    const panes = { ...SEED, recipe: { ...recipe, ticked: [], tickedLater: ["TL-MAC-001", "TL-MAC-010", "TL-MAC-026"] as const } };
    const paneLines = (run([openedAction(PLAN_L, { resultSeed: panes })]).messages[0] as Extract<ChatMessage, { kind: "app" }>).body?.split("\n") ?? [];
    expect(paneLines[1]).toBe("Choose Guide me to review the next steps.");
    expect(paneLines[1]).toBe(CHAT.lines.tick.replace("{button}", SHOW.button));
    const free = resultSeed(PLAN_F, allowedFor(PLAN_F, false), REPORT, false);
    const freeLines = (run([openedAction(PLAN_F, { resultSeed: free, licensed: false })]).messages[0] as Extract<ChatMessage, { kind: "app" }>).body?.split("\n") ?? [];
    // Unlicensed, the one drawn row is the disk's pane (DESIGN-TIERS 1.3).
    expect(freeLines[1]).toBe(CHAT.lines.tick.replace("{button}", SHOW.button));
    // The log path has no list to tick in.
    expect((run([openedAction(PLAN_L)]).messages[0] as Extract<ChatMessage, { kind: "app" }>).body?.split("\n")).toHaveLength(1);
  });

  it("without a result seed the critical step's card lands in the log as live; the batch, then the first step, when nothing is critical", () => {
    const state = run([openedAction(PLAN_L)]);
    const live = cards(state).find((c) => c.live);
    expect(live?.card.ruleId).toBe("TL-MAC-001");
    expect(live?.slot).toBe("log");
    // The batch machine's plan has the batch, so with the disk gone it leads.
    const noCritical = undoneOf(PLAN_B).filter((s) => !(s.kind === "show" && s.ruleId === "TL-MAC-001"));
    const batch = run([openedAction(PLAN_B, { undone: noCritical })]);
    expect(cards(batch).find((c) => c.live)?.card.kind).toBe("batch");
    expect((batch.messages[0] as Extract<ChatMessage, { kind: "app" }>).body?.split("\n")[0]).toBe(CHAT.lines.resultCalm.replace("{n}", String(noCritical.flatMap((s) => (s.kind === "batch" ? s.ruleIds : s.kind === "fix" || s.kind === "show" ? [s.ruleId] : [])).length)));
    const noBatch = noCritical.filter((s) => s.kind !== "batch");
    const first = run([openedAction(PLAN_B, { undone: noBatch })]);
    expect(cards(first).find((c) => c.live)?.step?.id).toBe(noBatch[0]?.id);
    // The dev machine has no batch: with the disk gone its first step, the AirDrop fix, leads.
    const devFirst = run([openedAction(PLAN_L, { undone: undoneOf(PLAN_L).filter((s) => !(s.kind === "show" && s.ruleId === "TL-MAC-001")) })]);
    expect(cards(devFirst).find((c) => c.live)?.step?.id).toBe("fix:TL-MAC-032");
  });

  it("with nothing to fix says so in one line and draws no card; the diff and the reading ride on the message, with no rows", () => {
    const nothing = run([openedAction(COMPLETE_PLAN_L, { undone: [], plan: { ...COMPLETE_PLAN_L, steps: [] } })]);
    const app = nothing.messages[0] as Extract<ChatMessage, { kind: "app" }>;
    expect(app.body).toBe(CHAT.lines.resultNone);
    expect(app.headline).toBeNull();
    expect(cards(nothing)).toHaveLength(0);
    const diff = { fixed: ["TL-MAC-002" as const], appeared: ["TL-MAC-029" as const], unreadable: [] };
    const since = run([openedAction(PLAN_L, { diff, reading: READING })]);
    const opening = since.messages[0] as Extract<ChatMessage, { kind: "app" }>;
    expect(opening.rows).toEqual([]);
    expect(opening.since).toBe(diff);
    expect(opening.reading).toBe(READING);
  });

  it("names unknown and review checks when no fixes are pending, including mixed coverage", () => {
    const allUnknown = evaluate(ALL_UNAVAILABLE, MACOS_CATALOG, { now: NOW, os: "macos" });
    const unknownPlan = buildGuidedPlan(allUnknown, { licensed: true }, PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    const unknown = run([openedAction(unknownPlan, { undone: [] })]);
    expect(unknown.messages.find((m) => m.kind === "app" && m.label === "opening")).toMatchObject({ body: CHAT.lines.resultIncomplete });
    const diagnosing = run([{ type: "phase_opened", at: AT, phase: "ready" }, { type: "phase_opened", at: AT, phase: "diagnosing" }, openedAction(unknownPlan, { undone: [] })]);
    expect(diagnosing.messages.find((m) => m.kind === "app" && m.label === "phase" && m.body === CHAT.lines.diagnosedIncomplete)).toBeTruthy();

    const mixed = { ...COMPLETE_PLAN_L, steps: [], unreadable: 1, worthALook: ["TL-MAC-001" as const] };
    const mixedOpening = run([openedAction(mixed, { undone: [] })]).messages.find((m) => m.kind === "app" && m.label === "opening");
    expect(mixedOpening).toMatchObject({ body: CHAT.lines.resultIncomplete });
  });

  it("keeps set-aside wording and adds review context when coverage is incomplete", () => {
    const review = { ...COMPLETE_PLAN_L, steps: [], worthALook: ["TL-MAC-001" as const] };
    const opening = run([openedAction(review, { undone: [], aside: 2 })]).messages.find((m) => m.kind === "app" && m.label === "opening");
    expect(opening).toMatchObject({ body: `${CHAT.lines.resultAside.replace("{n}", "2")}\n${CHAT.lines.resultIncomplete}` });
  });

  it("the opening carries no brief block; brief_ready with turnId brief still lands once under it", () => {
    const withBrief = run([openedAction(PLAN_L, { brief: { text: "Your Mac goes out with you.", provider: "chatgpt" } })]);
    expect(kinds(withBrief).slice(0, 2)).toEqual(["app", "card"]);
    const later = run([openedAction(PLAN_L), { type: "brief_ready", at: AT, turnId: "brief", key: "p", text: "Later.", provider: "chatgpt" }]);
    expect(kinds(later).slice(0, 3)).toEqual(["app", "model", "card"]);
    expect(later.messages[1]?.kind === "model" && later.messages[1].streaming).toBe(false);
  });

  it("the ready turn starts the transcript; diagnosing groups under it; the person's turn before the result stays above the opening", () => {
    const ready = run([{ type: "phase_opened", at: AT, phase: "ready" }]);
    expect(ready.messages).toHaveLength(1);
    expect(ready.messages[0]).toMatchObject({ kind: "app", label: "phase", headline: null, body: CHAT.lines.ready.join("\n") });
    expect(ready.announce.text).toBe(CHAT.lines.ready[0]);
    // The same line twice is one turn.
    expect(reduce(ready, { type: "phase_opened", at: AT, phase: "ready" })).toBe(ready);
    const diagnosing = reduce(ready, { type: "phase_opened", at: AT, phase: "diagnosing" });
    expect(kinds(diagnosing)).toEqual(["app", "app"]);
    expect(diagnosing.messages[1]).toMatchObject({ kind: "app", label: "phase", body: CHAT.lines.diagnosing.join("\n") });
    // The panel's progress line is the one status while a check runs; the diagnosing turn is not read out over it.
    expect(diagnosing.announce).toBe(ready.announce);
    const asked = reduce(diagnosing, { type: "chip_pressed", at: AT, text: "Does this leave my Mac?" });
    const landed = reduce(asked, openedAction(COMPLETE_PLAN_L, { resultSeed: SEED }));
    expect(kinds(landed)).toEqual(["app", "app", "person", "app", "card"]);
    expect(landed.messages[3]).toMatchObject({ kind: "app", label: "opening" });
    expect(landed.messages.at(-1)).toMatchObject({ kind: "card", slot: "panel" });    // The diagnosing turn reads in the past once the result lands under it; the ready turn stays as it was.
    expect(landed.messages[1]).toMatchObject({ kind: "app", label: "phase", body: CHAT.lines.diagnosed });
    expect(landed.messages[0]).toMatchObject({ body: CHAT.lines.ready.join("\n") });
  });

  it("with nothing to fix the opening counts what is set aside (the owner's report of 2026-10-20), else it keeps the none line", () => {
    const empty = (aside?: number) => run([openedAction(COMPLETE_PLAN_L, { undone: [], aside })]).messages.find((m) => m.kind === "app" && m.label === "opening");
    expect(empty(6)).toMatchObject({ body: "Nothing for me to fix now. 6 wait on you." });
    expect(empty(1)).toMatchObject({ body: CHAT.lines.resultAsideOne });
    expect(empty(0)).toMatchObject({ body: CHAT.lines.resultNone });
    expect(empty()).toMatchObject({ body: CHAT.lines.resultNone });
  });

  it("ready after a stopped or failed check starts over; diagnosing after a landed result starts over too", () => {
    const landed = run([{ type: "phase_opened", at: AT, phase: "ready" }, openedAction(PLAN_L, { resultSeed: SEED }), sent]);
    const again = reduce(landed, { type: "phase_opened", at: AT, phase: "diagnosing" });
    expect(kinds(again)).toEqual(["app"]);
    expect(again.messages[0]).toMatchObject({ label: "phase", body: CHAT.lines.diagnosing.join("\n") });
    expect(again.stream.kind).toBe("idle");
    expect(again.live).toBeNull();
    const stopped = reduce(reduce(run([{ type: "phase_opened", at: AT, phase: "ready" }]), { type: "phase_opened", at: AT, phase: "diagnosing" }), { type: "phase_opened", at: AT, phase: "ready" });
    expect(kinds(stopped)).toEqual(["app"]);
    expect(stopped.messages[0]).toMatchObject({ body: CHAT.lines.ready.join("\n") });
  });

  it("opened again over a landed transcript replaces it, readies a busy composer and keeps a limit line", () => {
    const twice = run([openedAction(PLAN_L), sent, openedAction(PLAN_F)]);
    expect(kinds(twice)).toEqual(["app", "card"]);
    expect(twice.stream.kind).toBe("idle");
    expect(twice.composer.kind).toBe("ready");
    const limited = run([openedAction(PLAN_L), { type: "availability_changed", state: "limit_reached", until: null }, openedAction(PLAN_F)]);
    expect(limited.composer.kind).toBe("limit");
  });

  it("opened carries the daily reading on the opening message, or null before the first row", () => {
    const withReading = run([openedAction(PLAN_L, { reading: READING })]);
    const opening = withReading.messages[0] as Extract<ChatMessage, { kind: "app" }>;
    expect(opening.label).toBe("opening");
    expect(opening.reading).toBe(READING);
    const without = run([openedAction(PLAN_L)]);
    expect((without.messages[0] as Extract<ChatMessage, { kind: "app" }>).reading).toBeNull();
    // Only the opening carries it: a later app message does not.
    const answered = reduce(withReading, { type: "app_answered", at: AT, answer: { headline: null, body: "Later.", label: "answer" } });
    expect((answered.messages.at(-1) as Extract<ChatMessage, { kind: "app" }>).reading).toBeNull();
  });

  it("reading_changed lands the reading on the opening after the fact, leaves an equal line untouched and needs an opening", () => {
    const opened = run([openedAction(PLAN_L)]);
    const landed = reduce(opened, { type: "reading_changed", reading: READING });
    expect((landed.messages[0] as Extract<ChatMessage, { kind: "app" }>).reading).toBe(READING);
    expect(landed.messages.length).toBe(opened.messages.length);
    // The same kind, word and clause: the state is the same object, so a restored transcript stays restored.
    expect(reduce(landed, { type: "reading_changed", reading: { ...READING, streak: 4 } })).toBe(landed);
    const changed = reduce(landed, { type: "reading_changed", reading: { ...READING, clause: "Day 4 of nothing changed." } });
    expect((changed.messages[0] as Extract<ChatMessage, { kind: "app" }>).reading?.clause).toBe("Day 4 of nothing changed.");
    expect(reduce(initialChatState("chatgpt"), { type: "reading_changed", reading: READING })).toEqual(initialChatState("chatgpt"));
  });

  it("opened while a turn waits readies the composer, idles the stream and puts the new opening first", () => {
    const state = run([openedAction(PLAN_L), sent, openedAction(PLAN_F)]);
    expect(state.composer.kind).toBe("ready");
    expect(state.stream.kind).toBe("idle");
    expect(state.messages[0]?.kind === "app" && state.messages[0].label).toBe("opening");
    expect(state.messages.some((m) => m.kind === "person" || m.kind === "model")).toBe(false);
  });

  it("a look card from a notification tap lands its lead under a watch label, then the card with the look rating; the act form keeps no lead", () => {
    const look = reduce(run([openedAction(PLAN_L, { resultSeed: SEED })]), { type: "watch_noticed", at: AT, item: ACT_ITEM, changedAt: ACT_ITEM.changedAt, rating: "look" });
    const tail = look.messages.slice(-2);
    expect(tail[0]).toMatchObject({ kind: "app", label: "watch", headline: null });
    expect(tail[0]?.kind === "app" && tail[0].body).toMatch(/^Something to look at\. I saw this at .+\. I have not deleted anything\.$/);
    expect(tail[1]).toMatchObject({ kind: "card", rating: "look", live: true });
    expect(look.live).toBe(tail[1]?.id);
    const act = reduce(run([openedAction(PLAN_L, { resultSeed: SEED })]), { type: "watch_noticed", at: AT, item: ACT_ITEM, changedAt: null });
    expect(act.messages.at(-1)).toMatchObject({ kind: "card" });
    expect(act.messages.at(-2)?.kind).not.toBe("app");
  });
});

describe("reduce: model turns", () => {
  it("person_sent appends the turn and an empty streaming block, counts the call and announces Writing", () => {
    const state = run([openedAction(PLAN_L), sent]);
    expect(kinds(state).slice(-2)).toEqual(["person", "model"]);
    expect(state.stream).toEqual({ kind: "waiting", turnId: "t1", since: AT });
    expect(state.composer.kind).toBe("busy");
    expect(state.calls).toBe(1);
    expect(state.announce.text).toBe(CHAT.writing);
    const model = state.messages[state.messages.length - 1];
    expect(model?.kind === "model" && model.streaming && model.text === "").toBe(true);
  });

  it("a second send while a turn streams is ignored; a partial for another turn is ignored", () => {
    const state = run([openedAction(PLAN_L), sent, { ...sent, turnId: "t2" }, { type: "model_partial", at: AT + 1, turnId: "t2", text: "nope" }]);
    expect(kinds(state).filter((k) => k === "person")).toHaveLength(1);
    expect(state.messages.find((m) => m.kind === "model")?.kind === "model" && state.messages.find((m) => m.kind === "model" && m.text === "nope")).toBeFalsy();
  });

  it("partials grow the block, still-waiting flags it and the next partial clears it, ready lands the cards", () => {
    const partial = run([openedAction(PLAN_L), sent, { type: "model_still_waiting", turnId: "t1" }]);
    expect(partial.messages.at(-1)?.kind === "model" && partial.messages.at(-1)?.kind === "model" && (partial.messages.at(-1) as Extract<ChatMessage, { kind: "model" }>).stillWaiting).toBe(true);
    expect(partial.announce.text).toBe(CHAT.stillWaiting.chatgpt);
    const grown = reduce(partial, { type: "model_partial", at: AT + 100, turnId: "t1", text: "The disk" });
    const block = grown.messages.at(-1) as Extract<ChatMessage, { kind: "model" }>;
    expect(block.text).toBe("The disk");
    expect(block.stillWaiting).toBe(false);
    expect(grown.stream).toEqual({ kind: "streaming", turnId: "t1", since: AT, lastPartialAt: AT + 100 });
    const seed = seedForStep(stepById(PLAN_L, "show:TL-MAC-026"));
    const other = { card: { kind: "details" as const, ruleId: "TL-MAC-022" as const, ruleIds: ["TL-MAC-022" as const], severity: "medium" as const }, step: null, item: null };
    const ready = reduce(grown, { type: "model_ready", at: AT + 200, turnId: "t1", result: { ...REPLY, outsideScope: true }, cards: [seed], related: [other], lockedMeta: CHAT.moreLockedOne });
    // The outside line is the app's own notice under the model block, not part of it.
    expect(kinds(ready).slice(-5)).toEqual(["model", "notice", "card", "row", "notice"]);
    expect(ready.stream.kind).toBe("idle");
    expect(ready.composer.kind).toBe("ready");
    expect(cards(ready).filter((c) => c.live)).toHaveLength(1);
    expect(cards(ready).find((c) => c.live)?.card.ruleId).toBe("TL-MAC-026");
    expect((ready.messages.find((m) => m.kind === "model" && m.turnId === "t1") as Extract<ChatMessage, { kind: "model" }>).outsideScope).toBe(true);
    expect(ready.announce.text).toContain(CHAT.doneWriting);
  });

  it("stopped removes the block, keeps the turn with the meta and Send again, and frees the composer", () => {
    const state = run([openedAction(PLAN_L), sent, { type: "model_partial", at: AT, turnId: "t1", text: "The" }, { type: "stopped", at: AT, turnId: "t1" }]);
    expect(kinds(state).filter((k) => k === "model")).toHaveLength(0);
    const person = state.messages.find((m) => m.kind === "person") as Extract<ChatMessage, { kind: "person" }>;
    expect(person.stopped).toBe(true);
    expect(person.resend).toBe(true);
    expect(state.stream.kind).toBe("idle");
    expect(state.composer.kind).toBe("ready");
    expect(state.announce.text).toBe(CHAT.stopped);
    // Stopped for a turn that is not running is ignored.
    expect(reduce(state, { type: "stopped", at: AT, turnId: "t9" })).toBe(state);
  });

  it("model_still_waiting after a partial is still honoured and the next partial clears it", () => {
    const block = (s: ChatState) => s.messages.at(-1) as Extract<ChatMessage, { kind: "model" }>;
    const partial = run([openedAction(PLAN_L), sent, { type: "model_partial", at: AT + 100, turnId: "t1", text: "The" }]);
    const waiting = reduce(partial, { type: "model_still_waiting", turnId: "t1" });
    expect(block(waiting).stillWaiting).toBe(true);
    expect(block(waiting).text).toBe("The");
    expect(waiting.stream.kind).toBe("streaming");
    expect(waiting.announce.text).toBe(CHAT.stillWaiting.chatgpt);
    const again = reduce(waiting, { type: "model_partial", at: AT + 9000, turnId: "t1", text: "The disk" });
    expect(block(again).stillWaiting).toBe(false);
    expect(block(again).text).toBe("The disk");
  });

  it("model_failed covers every ExplainerFailure, leaves the stream idle and never marks the turn stopped", () => {
    // busy on a fresh turn queues the turn instead (the later describe).
    for (const reason of FAILURES.filter((r) => r !== "busy")) {
      const state = run([openedAction(PLAN_L), sent, { type: "model_partial", at: AT, turnId: "t1", text: "The" }, { type: "model_failed", at: AT, turnId: "t1", reason, until: null }]);
      expect(state.stream.kind, reason).toBe("idle");
      expect(kinds(state).filter((k) => k === "model"), reason).toHaveLength(0);
      const person = state.messages.find((m) => m.kind === "person") as Extract<ChatMessage, { kind: "person" }>;
      const notice = state.messages.at(-1);
      if (reason === "cancelled") {
        expect(person.stopped).toBe(true);
        continue;
      }
      expect(person.stopped, reason).toBe(false);
      expect(notice?.kind, reason).toBe("notice");
      if (notice?.kind !== "notice") continue;
      expect(state.announce.text).toBe(notice.text);
      switch (reason) {
        case "limit_reached":
          expect(state.composer).toEqual({ kind: "limit", provider: "chatgpt", until: null });
          expect(notice.text).toBe(`${EXPLAIN.limit.chatgpt} ${EXPLAIN.limitBack}`);
          expect(notice.wayOut).toBeNull();
          break;
        case "needs_sign_in":
        case "auth":
        case "no_api_key":
        case "not_configured":
          expect(state.composer).toEqual({ kind: "signed_out", provider: "chatgpt" });
          expect(notice.wayOut?.kind).toBe("link");
          break;
        case "provider_unavailable":
        case "timeout":
        case "network":
        case "unavailable":
          expect(state.composer.kind).toBe("ready");
          expect(notice.text).toBe(aiStatus("chatgpt", "available", true, reason).text);
          expect(notice.wayOut).toEqual({ kind: "chip", label: CHAT.tryAgain, action: "try_again" });
          // The notice's "Try again" is the one way out; the turn draws no "Send again".
          expect(person.resend).toBe(false);
          break;
        case "too_long":
          expect(notice.text).toBe(CHAT.tooLong);
          break;
        default:
          expect(notice.text).toBe(CHAT.couldNotUse);
          expect(state.composer.kind).toBe("ready");
      }
    }
  });

  it("names Claude's reset time, and the on-device line on this Mac", () => {
    const until = "2026-10-16T15:00:00.000Z";
    const claude = run([openedAction(PLAN_L, { provider: "claude_plan" }), sent, { type: "model_failed", at: AT, turnId: "t1", reason: "limit_reached", until }], "claude_plan");
    expect((claude.messages.at(-1) as Extract<ChatMessage, { kind: "notice" }>).text).toMatch(new RegExp(`^${EXPLAIN.limit.claude_plan} ${EXPLAIN.limitBackAtPrefix}.+\\.$`));
    const apple = run([openedAction(PLAN_L, { provider: "apple" }), sent, { type: "model_failed", at: AT, turnId: "t1", reason: "timeout", until: null }], "apple");
    expect((apple.messages.at(-1) as Extract<ChatMessage, { kind: "notice" }>).text).toBe("Your AI took too long to answer.");
  });

  it("availability back to available after a limit re-enables the field and marks every failed turn for resend", () => {
    const limited = run([openedAction(PLAN_L), sent, { type: "model_failed", at: AT, turnId: "t1", reason: "limit_reached", until: null }]);
    const back = reduce(limited, { type: "availability_changed", state: "available", until: null });
    expect(back.composer.kind).toBe("ready");
    expect((back.messages.find((m) => m.kind === "person") as Extract<ChatMessage, { kind: "person" }>).resend).toBe(true);
    expect(reduce(back, { type: "availability_changed", state: "available", until: null })).toBe(back);
    expect(reduce(back, { type: "availability_changed", state: "needs_sign_in", until: null }).composer.kind).toBe("signed_out");
    expect(reduce(back, { type: "availability_changed", state: "off", until: null }).composer.kind).toBe("ready");
  });
});

describe("reduce: cards, rows, the lock and the watch", () => {
  const opened = run([openedAction(PLAN_L)]);
  const liveId = opened.live as string;
  const fix = seedForStep(stepById(PLAN_L, "fix:TL-MAC-032"));
  const share = seedForStep(stepById(PLAN_L, "show:TL-MAC-022"));

  it("app_answered lands the first card live, demotes the old idle card to a row and keeps the rest as rows", () => {
    const state = reduce(opened, { type: "app_answered", at: AT, answer: { headline: null, body: null, label: "answer", cards: [fix, share] } });
    expect(kinds(state)).toEqual(["app", "row", "app", "card", "row"]);
    expect(cards(state).filter((c) => c.live)).toHaveLength(1);
    expect(state.live).not.toBe(liveId);
    expect(state.messages[1]?.kind === "row" && state.messages[1].headline).toBe("Your disk is not locked");
  });

  it("card_started sets working and clears live; a second card cannot start; live is null while working", () => {
    const state = reduce(opened, { type: "card_started", cardId: liveId });
    expect(state.working).toBe(liveId);
    expect(state.live).toBeNull();
    const second = reduce(reduce(state, { type: "card_appended", at: AT, seed: fix }), { type: "card_started", cardId: "m9" });
    expect(second.working).toBe(liveId);
    expect(reduce(state, { type: "card_started", cardId: "nope" })).toBe(state);
  });

  it("cancelling a watched pane keeps the current card live and leaves the walk and its remaining rows intact", () => {
    const working = reduce({ ...opened, walking: true }, { type: "card_started", cardId: liveId });
    const watching = reduce(working, { type: "card_result", at: AT, cardId: liveId, outcome: "pane_opened", line: SHOW.opened, rows: [] });
    const cancelled = reduce(watching, { type: "card_watch_cancelled", cardId: liveId });
    expect(cards(cancelled).find((c) => c.id === liveId)).toMatchObject({ state: "idle", live: true, result: null, outcome: null });
    expect(cancelled.working).toBeNull();
    expect(cancelled.live).toBe(liveId);
    expect(cancelled.walking).toBe(true);
    expect(cancelled.messages).toHaveLength(watching.messages.length);
    expect(cancelled.announce.text).toBe(SHOW.cancelled);
    expect(reduce(cancelled, { type: "card_watch_cancelled", cardId: liveId })).toBe(cancelled);
    const withFix = reduce(opened, { type: "app_answered", at: AT, answer: { headline: null, body: null, label: "answer", cards: [fix] } });
    const runningFix = reduce(withFix, { type: "card_started", cardId: withFix.live as string });
    expect(runningFix.working).not.toBeNull();
    expect(reduce(runningFix, { type: "card_watch_cancelled", cardId: runningFix.working ?? "missing" })).toBe(runningFix);
  });

  it("card_result resolves the working card, announces the line and promotes the next row to live", () => {
    const listed = reduce(opened, { type: "app_answered", at: AT, answer: { headline: null, body: null, label: "answer", cards: [fix, share] } });
    const working = reduce(listed, { type: "card_started", cardId: listed.live as string });
    const done = reduce(working, { type: "card_result", at: AT, cardId: working.working as string, outcome: "fixed", line: "Done. 1 thing fixed.", rows: [] });
    expect(done.working).toBeNull();
    const resolved = cards(done).find((c) => c.result === "Done. 1 thing fixed.");
    expect(resolved?.state).toBe("resolved");
    expect(resolved?.live).toBe(false);
    // The row that came with the fix (022) stepped up as a new live card at the end; the opening's disk row stays a row.
    expect(done.messages.at(-1)?.kind).toBe("card");
    expect(cards(done).find((c) => c.live)?.card.ruleId).toBe("TL-MAC-022");
    expect(resolved?.outcome).toBe("fixed");
    expect(kinds(done).filter((k) => k === "row")).toHaveLength(1);
    expect(done.announce.text).toBe("Done. 1 thing fixed.");
    // A result for a card that is not working or idle is ignored.
    expect(reduce(done, { type: "card_result", at: AT, cardId: resolved?.id as string, outcome: "fixed", line: "x", rows: [] })).toBe(done);
  });

  it("a failed result keeps the card live with its primary; pane_opened keeps it working; walking defers promotion", () => {
    const working = reduce(opened, { type: "card_started", cardId: liveId });
    const failed = reduce(working, { type: "card_result", at: AT, cardId: liveId, outcome: "did_not_change", line: "That did not work.", rows: [], failure: { error: "command_failed", batch: false } });
    expect(cards(failed)[0]?.state).toBe("failed");
    expect(failed.live).toBe(liveId);
    const paneOpened = reduce(working, { type: "card_result", at: AT, cardId: liveId, outcome: "pane_opened", line: SHOW.opened, rows: [] });
    expect(cards(paneOpened)[0]?.state).toBe("working");
    expect(paneOpened.working).toBe(liveId);
    const listed = reduce(opened, { type: "app_answered", at: AT, answer: { headline: null, body: null, label: "answer", cards: [fix, share], walking: true } });
    expect(listed.walking).toBe(true);
    const walking = reduce(listed, { type: "card_started", cardId: listed.live as string });
    const settled = reduce(walking, { type: "card_result", at: AT, cardId: listed.live as string, outcome: "fixed", line: "Done.", rows: [] });
    expect(settled.live).toBeNull();
    expect(kinds(settled).filter((k) => k === "row")).toHaveLength(2);
    const promoted = reduce(settled, { type: "row_promoted", at: AT, rowId: "m5" });
    expect(promoted.live).not.toBeNull();
    expect(kinds(promoted).filter((k) => k === "row")).toHaveLength(1);
  });

  it("card_stale collapses an idle card and frees live", () => {
    const stale = reduce(opened, { type: "card_stale", at: AT, cardId: liveId, line: CHAT.staleDone });
    expect(cards(stale)[0]?.state).toBe("stale");
    expect(stale.live).toBeNull();
  });

  it("watch_noticed appends the act-now card live, demotes the idle card, with and without a time", () => {
    const noticed = reduce(opened, { type: "watch_noticed", at: AT, item: ACT_ITEM, changedAt: ACT_ITEM.changedAt });
    expect(kinds(noticed)).toEqual(["app", "row", "card"]);
    const card = cards(noticed)[0];
    expect(card?.card.kind).toBe("watch");
    expect(card?.live).toBe(true);
    expect(card?.noticedAt).toBe(ACT_ITEM.changedAt);
    expect(noticed.announce.text).toBe(CHAT.actHeadline.replace("{headline}", "a new program started running on its own"));
    const noTime = reduce(opened, { type: "watch_noticed", at: AT, item: { ...ACT_ITEM, changedAt: null }, changedAt: null });
    expect(cards(noTime)[0]?.noticedAt).toBeNull();
    const returned = reduce(noticed, { type: "watch_returned", at: AT, ran: true });
    expect((returned.messages.at(-1) as Extract<ChatMessage, { kind: "app" }>).body).toBe(FISHY.recover.body);
    expect(reduce(noticed, { type: "watch_returned", at: AT, ran: false })).toBe(noticed);
  });

  it("the end message, the guard, drafts and the counter", () => {
    const end = reduce(opened, { type: "end_reached", at: AT, title: "Your Mac is in good shape.", body: END.nextTime, groups: [{ label: "Still waiting", rows: [] }], brief: null });
    expect((end.messages.at(-1) as Extract<ChatMessage, { kind: "app" }>).label).toBe("end");
    expect(end.announce.text).toBe("Your Mac is in good shape.");
    const guard = reduce(opened, { type: "guard_refused", at: AT, text: CHAT.guard });
    expect(guard.messages.at(-1)).toMatchObject({ kind: "notice", text: CHAT.guard, wayOut: null });
    const draft = reduce(opened, { type: "draft_received", text: "why", autoSend: false });
    expect(draft.draft).toBe("why");
    expect(reduce(draft, { type: "draft_consumed" }).draft).toBeNull();
    expect(reduce(opened, { type: "counter_near_limit", left: 60 }).announce.text).toBe("60 left");
    expect(reduce(opened, { type: "chip_pressed", at: AT, chipId: "show_list", text: CHAT.chips.showList }).messages.at(-1)).toMatchObject({ kind: "person", source: "chip" });
  });

  it("preserves a bounded composer draft across provider changes and clears the old provider's failure", () => {
    const draft = reduce({ ...opened, lastFailure: "timeout" }, { type: "composer_draft_changed", text: "Keep this question" });
    const switched = reduce(draft, { type: "provider_changed", provider: "apple" });
    expect(switched.composerDraft).toBe("Keep this question");
    expect(switched.lastFailure).toBeNull();
  });

  it("never throws on an event that does not apply to the empty state", () => {
    const empty = initialChatState("chatgpt");
    const actions: ChatAction[] = [
      { type: "model_partial", at: AT, turnId: "x", text: "" },
      { type: "model_ready", at: AT, turnId: "x", result: REPLY, cards: [], related: [], lockedMeta: null },
      { type: "model_failed", at: AT, turnId: "x", reason: "unknown", until: null },
      { type: "stopped", at: AT, turnId: "x" },
      { type: "card_started", cardId: "x" },
      { type: "card_result", at: AT, cardId: "x", outcome: "fixed", line: "", rows: [] },
      { type: "row_promoted", at: AT, rowId: "x" },
      { type: "card_stale", at: AT, cardId: "x", line: "" },
      { type: "brief_ready", at: AT, turnId: "brief", key: "p", text: "", provider: "chatgpt" },
      { type: "walk_ended" },
    ];
    for (const action of actions) expect(reduce(empty, action), action.type).toStrictEqual(empty);
  });
});

describe("reduce: promotion after a settled, failed or stale card", () => {
  const opened = run([openedAction(PLAN_L)]);
  const liveId = opened.live as string;
  const fix = seedForStep(stepById(PLAN_L, "fix:TL-MAC-032"));
  const share = seedForStep(stepById(PLAN_L, "show:TL-MAC-022"));
  const failed = reduce(reduce(opened, { type: "card_started", cardId: liveId }), { type: "card_result", at: AT, cardId: liveId, outcome: "did_not_change", line: "That did not work.", rows: [], failure: { error: "command_failed", batch: false } });

  it("a failed card takes Do this later or Next as its result and loses its primary", () => {
    const later = reduce(failed, { type: "card_result", at: AT, cardId: liveId, outcome: "snoozed", line: "OK, I'll remind you another day.", rows: [] });
    expect(cards(later)[0]?.state).toBe("resolved");
    expect(cards(later)[0]?.outcome).toBe("snoozed");
    expect(later.live).toBeNull();
    expect(reduce(later, { type: "card_result", at: AT, cardId: liveId, outcome: "snoozed", line: "x", rows: [] })).toBe(later);
  });

  it("a failed card covers its rule: a related row for it adds nothing and the card keeps its primary", () => {
    const next = run([openedAction(PLAN_L), { type: "card_started", cardId: liveId }, { type: "card_result", at: AT, cardId: liveId, outcome: "did_not_change", line: "That did not work.", rows: [], failure: { error: "command_failed", batch: false } }, sent, { type: "model_ready", at: AT, turnId: "t1", result: REPLY, cards: [], related: [{ card: { kind: "details", ruleId: "TL-MAC-001", ruleIds: ["TL-MAC-001"], severity: "critical" }, step: null, item: null }], lockedMeta: null }]);
    expect(kinds(next).filter((k) => k === "row")).toHaveLength(0);
    expect(cards(next)[0]?.state).toBe("failed");
    expect(next.live).toBe(liveId);
  });

  it("a failed card demotes to a row when a new card lands, so one card holds the primary", () => {
    const next = reduce(failed, { type: "app_answered", at: AT, answer: { headline: null, body: null, label: "answer", cards: [fix] } });
    expect(next.messages.filter((m) => m.kind === "card" && m.live)).toHaveLength(1);
    expect(cards(next).filter((c) => c.state === "idle")).toHaveLength(1);
    expect(next.messages[1]?.kind).toBe("row");
  });

  it("card_stale promotes the next row and drops rows for the same rule; while walking it leaves live null", () => {
    const listed = reduce(opened, { type: "app_answered", at: AT, answer: { headline: null, body: null, label: "answer", cards: [fix, share] } });
    const stale = reduce(listed, { type: "card_stale", at: AT, cardId: listed.live as string, line: CHAT.staleDone });
    expect(stale.live).not.toBeNull();
    expect(cards(stale).find((c) => c.live)?.card.ruleId).toBe("TL-MAC-022");
    expect(cards(stale).find((c) => c.id === listed.live)?.outcome).toBe("stale");
    const walking = reduce(reduce(opened, { type: "app_answered", at: AT, answer: { headline: null, body: null, label: "answer", cards: [fix, share], walking: true } }), { type: "card_stale", at: AT, cardId: "m4", line: CHAT.staleDone });
    expect(walking.live).toBeNull();
    expect(kinds(walking).filter((k) => k === "row")).toHaveLength(2);
  });

  it("an accept card for the live card's rule replaces it: the demoted row goes at landing, and the result leaves no stale card", () => {
    const accept = reduce(opened, { type: "app_answered", at: AT, answer: { headline: null, body: null, label: "answer", cards: [{ card: { kind: "accept", ruleId: "TL-MAC-001", ruleIds: ["TL-MAC-001"], severity: "critical" }, step: null, item: null }] } });
    expect(kinds(accept)).toEqual(["app", "app", "card"]);
    const done = reduce(accept, { type: "card_result", at: AT, cardId: accept.live as string, outcome: "accepted", line: CHAT.accepted, rows: [] });
    expect(done.live).toBeNull();
    expect(kinds(done)).toEqual(["app", "app", "card"]);
  });

  it("watch_noticed while a card works lands as a row; the result promotes the watch row before any older row", () => {
    const listed = reduce(opened, { type: "app_answered", at: AT, answer: { headline: null, body: null, label: "answer", cards: [fix, share] } });
    const working = reduce(listed, { type: "card_started", cardId: listed.live as string });
    const noticed = reduce(working, { type: "watch_noticed", at: AT, item: ACT_ITEM, changedAt: null });
    expect(noticed.live).toBeNull();
    expect(noticed.messages.at(-1)?.kind).toBe("row");
    const done = reduce(noticed, { type: "card_result", at: AT, cardId: listed.live as string, outcome: "fixed", line: "Done.", rows: [] });
    expect(cards(done).find((c) => c.live)?.card.kind).toBe("watch");
  });

  it("a related row reads Details: and explain_state announces", () => {
    const seed = { card: { kind: "details" as const, ruleId: "TL-MAC-026" as const, ruleIds: ["TL-MAC-026" as const], severity: "medium" as const }, step: null, item: null };
    const ready = run([openedAction(PLAN_L), sent, { type: "model_ready", at: AT, turnId: "t1", result: REPLY, cards: [], related: [seed], lockedMeta: null }]);
    const row = ready.messages.at(-1);
    expect(row?.kind === "row" && row.headline).toBe(CHAT.detailsRow.replace("{headline}", guidedFor("TL-MAC-026").headline));
    expect(reduce(ready, { type: "explain_state", text: EXPLAIN.waiting }).announce.text).toBe(EXPLAIN.waiting);
  });
});

/* AGENT part B region: the reminder lead and the "Do them all" checklist (docs/DESIGN-AGENT.md 2c, 2f). */
describe("reduce: the agent's opening lead and the walk checklist", () => {
  it("opened with due reminders renders one lead line per id before the headline, and none without", () => {
    const state = run([openedAction(PLAN_L, { reminders: ["TL-MAC-002", "TL-MAC-001"] })]);
    const app = state.messages[0];
    expect(app?.kind === "app" && app.lead).toBe(`${ACTIVITY.remind.due.replace("{headline}", guidedFor("TL-MAC-002").headline)} ${ACTIVITY.remind.due.replace("{headline}", guidedFor("TL-MAC-001").headline)}`);
    expect(app?.kind === "app" && app.checklist).toBeNull();
    // The reminded step's card is the live one, ahead of the critical disk.
    expect(cards(state).find((c) => c.live)?.card.ruleIds).toContain("TL-MAC-002");
    const plain = run([openedAction(PLAN_L)]);
    expect(plain.messages[0]?.kind === "app" && plain.messages[0].lead).toBeNull();
  });

  it("the walk checklist follows the cards: the live row runs, a result ticks it and announces the progress line, a later row reads Another day", () => {
    const opened = run([openedAction(PLAN_B)]);
    const steps = undoneOf(PLAN_B);
    const walking = reduce(opened, { type: "app_answered", at: AT, answer: { headline: CHAT.chips.doItForMe, body: ACTIVITY.plan.lead, label: "walk", checklist: walkChecklist(steps), cards: [seedForStep(stepById(PLAN_B, "batch"))], walking: true } });
    const walk = () => {
      const m = walking.messages.find((x) => x.kind === "app" && x.label === "walk");
      return m?.kind === "app" ? m.checklist : null;
    };
    const batchIds = stepById(PLAN_B, "batch");
    expect(walk()?.of).toBe(walkChecklist(steps).rows.length);
    expect(walk()?.rows.filter((r) => r.icon === "running").map((r) => r.stepId)).toEqual(batchIds.kind === "batch" ? batchIds.ruleIds.map(() => "batch") : []);
    const started = reduce(walking, { type: "card_started", cardId: walking.live as string });
    const rows = batchIds.kind === "batch" ? batchIds.ruleIds.map((ruleId, i) => ({ ruleId, ok: i === 0, text: "x", ...(i === 0 ? {} : { tag: END.didNotChange }) })) : [];
    const done = reduce(started, { type: "card_result", at: AT, cardId: walking.live as string, outcome: "fixed", line: "Done.", rows });
    const after = done.messages.find((x) => x.kind === "app" && x.label === "walk");
    const checklist = after?.kind === "app" ? after.checklist : null;
    expect(checklist?.done).toBe(1);
    expect(checklist?.rows[0]?.icon).toBe("ok");
    expect(checklist?.rows[1]?.icon).toBe("failed");
    expect(checklist?.rows[1]?.tag).toBe(END.didNotChange);
    expect(done.announce.text).toBe(`1 of ${checklist?.of} done`);
    expect(done.messages[0]).toBe(walking.messages[0]);
    expect(done.walking).toBe(true);
    const next = reduce(done, { type: "card_appended", at: AT, seed: seedForStep(stepById(PLAN_B, "show:TL-MAC-001")) });
    const snoozed = reduce(next, { type: "card_result", at: AT, cardId: next.live as string, outcome: "snoozed", line: "OK.", rows: [] });
    const later = snoozed.messages.find((x) => x.kind === "app" && x.label === "walk");
    const row = later?.kind === "app" ? later.checklist?.rows.find((r) => r.stepId === "show:TL-MAC-001") : undefined;
    expect(row).toMatchObject({ icon: "pending", tag: ACTIVITY.rows.anotherDay });
  });
});

/* Seamless chat pass: no empty block, no repeated row, resend on a dropped reply, details rows wait to be tapped. */
describe("reduce: the seamless chat pass", () => {
  const opened = run([openedAction(PLAN_L)]);
  const details = (ruleId: "TL-MAC-026" | "TL-MAC-022") => ({ card: { kind: "details" as const, ruleId, ruleIds: [ruleId], severity: "medium" as const }, step: null, item: null });
  const rowsFor = (state: ChatState, ruleId: string) => state.messages.filter((m) => m.kind === "row" && m.seed.card.ruleId === ruleId);

  it("a related row is never repeated: not twice in one reply, not for the live card's rule, and not again when the what-if card lands for it", () => {
    const ready = run([openedAction(PLAN_L), sent, { type: "model_ready", at: AT, turnId: "t1", result: REPLY, cards: [], related: [details("TL-MAC-026"), details("TL-MAC-026")], lockedMeta: null }]);
    expect(rowsFor(ready, "TL-MAC-026")).toHaveLength(1);
    // The opening's disk card is live, so a related row for the disk adds nothing.
    const disk = { card: { kind: "details" as const, ruleId: "TL-MAC-001" as const, ruleIds: ["TL-MAC-001" as const], severity: "critical" as const }, step: null, item: null };
    const covered = run([openedAction(PLAN_L), sent, { type: "model_ready", at: AT, turnId: "t1", result: REPLY, cards: [], related: [disk], lockedMeta: null }]);
    expect(rowsFor(covered, "TL-MAC-001")).toHaveLength(0);
    // The what-if answer lands a details card for the same rule: the row goes and the card lands, so the rule is drawn once.
    const whatIf = reduce(ready, { type: "app_answered", at: AT, answer: { headline: "x", body: null, label: "what_if", cards: [details("TL-MAC-026")] } });
    expect(rowsFor(whatIf, "TL-MAC-026")).toHaveLength(0);
    expect(cards(whatIf).filter((c) => c.card.ruleId === "TL-MAC-026" && c.live)).toHaveLength(1);
    const later = reduce(whatIf, { type: "card_appended", at: AT, seed: seedForStep(stepById(PLAN_L, "fix:TL-MAC-032")) });
    expect(rowsFor(later, "TL-MAC-026")).toHaveLength(1);
  });

  it("a reply pointing at the live card's own rule draws that rule once: a live idle card, no row, in this turn and after a row tap", () => {
    const named = (state: ChatState) => state.messages.filter((m) => (m.kind === "card" || m.kind === "row") && (m.kind === "card" ? m.card : m.seed.card).ruleIds.includes("TL-MAC-001"));
    const again = run([openedAction(PLAN_L), sent, { type: "model_ready", at: AT, turnId: "t1", result: REPLY, cards: [seedForStep(stepById(PLAN_L, "show:TL-MAC-001"))], related: [], lockedMeta: null }]);
    expect(named(again)).toHaveLength(1);
    expect(named(again)[0]).toMatchObject({ kind: "card", state: "idle", live: true });
    const list = undoneOf(PLAN_L).map((step) => seedForStep(step));
    const listed = reduce(opened, { type: "app_answered", at: AT, answer: { headline: null, body: null, label: "answer", cards: list, rowsOnly: true } });
    const row = listed.messages.find((m) => m.kind === "row" && m.seed.card.ruleIds.includes("TL-MAC-001")) as Extract<ChatMessage, { kind: "row" }>;
    const tapped = reduce(listed, { type: "row_promoted", at: AT, rowId: row.id });
    expect(named(tapped)).toHaveLength(1);
    expect(named(tapped)[0]).toMatchObject({ kind: "card", live: true });
  });

  it("left_mid_turn ends the turn as stopped does, with the detour flag on the person's turn and nothing for a stale id", () => {
    const state = run([openedAction(PLAN_L), sent, { type: "model_partial", at: AT, turnId: "t1", text: "The" }, { type: "left_mid_turn", at: AT, turnId: "t1" }]);
    expect(kinds(state).filter((k) => k === "model")).toHaveLength(0);
    const person = state.messages.find((m) => m.kind === "person") as Extract<ChatMessage, { kind: "person" }>;
    expect(person).toMatchObject({ stopped: true, resend: true, detour: true });
    expect(state.stream.kind).toBe("idle");
    expect(state.composer.kind).toBe("ready");
    expect(reduce(state, { type: "left_mid_turn", at: AT, turnId: "t9" })).toBe(state);
  });

  it("rejected_output, refused and unknown give the turn Send again; a provider failure keeps its own way out", () => {
    for (const reason of ["rejected_output", "refused", "unknown"] as const) {
      const state = run([openedAction(PLAN_L), sent, { type: "model_failed", at: AT, turnId: "t1", reason, until: null }]);
      const person = state.messages.find((m) => m.kind === "person") as Extract<ChatMessage, { kind: "person" }>;
      expect(person.resend, reason).toBe(true);
      expect(state.messages.at(-1)?.kind === "notice" && (state.messages.at(-1) as Extract<ChatMessage, { kind: "notice" }>).wayOut).toBeNull();
    }
    const limit = run([openedAction(PLAN_L), sent, { type: "model_failed", at: AT, turnId: "t1", reason: "limit_reached", until: null }]);
    expect((limit.messages.find((m) => m.kind === "person") as Extract<ChatMessage, { kind: "person" }>).resend).toBe(false);
  });

  it("a details row with no step does not step up when a card settles; a step row still does; a tap still promotes it", () => {
    const listed = run([openedAction(PLAN_L), sent, { type: "model_ready", at: AT, turnId: "t1", result: REPLY, cards: [], related: [details("TL-MAC-026")], lockedMeta: null }]);
    const working = reduce(listed, { type: "card_started", cardId: opened.live as string });
    const done = reduce(working, { type: "card_result", at: AT, cardId: opened.live as string, outcome: "fixed", line: "Done.", rows: [] });
    expect(done.live).toBeNull();
    expect(rowsFor(done, "TL-MAC-026")).toHaveLength(1);
    const row = rowsFor(done, "TL-MAC-026")[0] as Extract<ChatMessage, { kind: "row" }>;
    const tapped = reduce(done, { type: "row_promoted", at: AT, rowId: row.id });
    expect(cards(tapped).find((c) => c.live)?.card.ruleId).toBe("TL-MAC-026");
    const withStep = reduce(working, { type: "card_appended", at: AT, seed: seedForStep(stepById(PLAN_L, "show:TL-MAC-022")) });
    const settled = reduce(withStep, { type: "card_result", at: AT, cardId: opened.live as string, outcome: "fixed", line: "Done.", rows: [] });
    expect(cards(settled).find((c) => c.live)?.card.ruleId).toBe("TL-MAC-022");
  });
});

/* AGENT part B, chat side (2026-10-18): the round events, the closer line, the saved word, the recover label. */
describe("reduce: the investigation round", () => {
  const WATCH_SEED = { card: { kind: "watch" as const, ruleId: null, ruleIds: [], severity: "critical" as const }, step: null, item: ACT_ITEM };
  const round = (state: ChatState) => state.messages.find((m): m is Extract<ChatMessage, { kind: "app" }> => m.kind === "app" && m.label === "round");

  it("round_started appends the round message with the chip's headline and announces the lead, or the wait line while queued", () => {
    const started = reduce(run([openedAction(PLAN_L)]), { type: "round_started", at: AT, roundId: "r1", signalId: ACT_ITEM.signalId, ruleId: null, waiting: false });
    const message = round(started);
    expect(message?.headline).toBe(ACTIVITY.chips.lookInto);
    expect(message?.body).toBeNull();
    expect(message?.round).toEqual({ roundId: "r1", signalId: ACT_ITEM.signalId, ruleId: null, waiting: false, state: null, refusal: null });
    // The same ack answered twice draws one round message.
    expect(reduce(started, { type: "round_started", at: AT + 1, roundId: "r1", signalId: ACT_ITEM.signalId, ruleId: null, waiting: false })).toBe(started);
    expect(started.announce.text).toBe(ACTIVITY.investigate.lead);
    expect(started.live).toBe(run([openedAction(PLAN_L)]).live);
    const waiting = reduce(run([openedAction(PLAN_L)]), { type: "round_started", at: AT, roundId: "r2", signalId: ACT_ITEM.signalId, ruleId: null, waiting: true });
    expect(waiting.announce.text).toBe(ACTIVITY.investigate.wait);
  });

  it("round_rated writes the state line, lands the act card live and demotes the idle disk card to a row; an unknown round is ignored", () => {
    const opened = run([openedAction(PLAN_L)]);
    const started = reduce(opened, { type: "round_started", at: AT, roundId: "r1", signalId: ACT_ITEM.signalId, ruleId: null, waiting: true });
    const rated = reduce(started, { type: "round_rated", at: AT + 1, roundId: "r1", line: ACTIVITY.investigate.act, card: WATCH_SEED });
    expect(round(rated)?.round).toMatchObject({ waiting: false, state: ACTIVITY.investigate.act });
    expect(rated.announce.text).toBe(ACTIVITY.investigate.act);
    const live = cards(rated).find((c) => c.live);
    expect(live?.card.kind).toBe("watch");
    expect(live?.item).toBe(ACT_ITEM);
    expect(rated.messages.some((m) => m.kind === "row" && m.seed.card.ruleId === "TL-MAC-001")).toBe(true);
    expect(cards(rated).filter((c) => c.card.kind !== "watch" && c.state === "idle")).toHaveLength(0);
    const calm = reduce(started, { type: "round_rated", at: AT + 1, roundId: "r1", line: ACTIVITY.investigate.calm, card: null });
    expect(cards(calm).find((c) => c.live)?.id).toBe(opened.live);
    expect(round(calm)?.round?.state).toBe(ACTIVITY.investigate.calm);
    expect(reduce(started, { type: "round_rated", at: AT + 1, roundId: "r9", line: ACTIVITY.investigate.calm, card: null })).toBe(started);
  });

  it("a round rated act under an idle watch card for the same item replaces that card rather than doubling it", () => {
    const noticed = reduce(run([openedAction(PLAN_L)]), { type: "watch_noticed", at: AT, item: ACT_ITEM, changedAt: null });
    const started = reduce(noticed, { type: "round_started", at: AT, roundId: "r1", signalId: ACT_ITEM.signalId, ruleId: null, waiting: false });
    const rated = reduce(started, { type: "round_rated", at: AT + 1, roundId: "r1", line: ACTIVITY.investigate.act, card: WATCH_SEED });
    const watchCards = cards(rated).filter((c) => c.card.kind === "watch");
    expect(watchCards).toHaveLength(1);
    expect(watchCards[0]?.live).toBe(true);
    expect(rated.messages.filter((m) => m.kind === "row" && m.seed.card.kind === "watch")).toHaveLength(0);
    expect(rated.live).toBe(watchCards[0]?.id);
  });

  it("round_refused is a notice: Settings on watch_off, no way out otherwise; a second one for the same round is a second notice", () => {
    const opened = run([openedAction(PLAN_L)]);
    const off = reduce(opened, { type: "round_refused", at: AT, roundId: null, reason: "watch_off" });
    expect(off.messages.at(-1)).toMatchObject({ kind: "notice", text: ACTIVITY.refuse.watch_off, wayOut: { kind: "link", label: ACTIVITY.links.settings, route: { name: "settings" } } });
    expect(off.announce.text).toBe(ACTIVITY.refuse.watch_off);
    for (const reason of ["full_version", "full_version_recheck", "cap_reached", "limit_reached", "busy", "no_item"] as const) {
      const refused = reduce(opened, { type: "round_refused", at: AT, roundId: "r1", reason });
      expect(refused.messages.at(-1)).toMatchObject({ kind: "notice", text: ACTIVITY.refuse[reason], wayOut: null });
    }
    const twice = reduce(reduce(opened, { type: "round_refused", at: AT, roundId: "r1", reason: "cap_reached" }), { type: "round_refused", at: AT, roundId: "r1", reason: "cap_reached" });
    expect(twice.messages.filter((m) => m.kind === "notice")).toHaveLength(2);
  });

  it("a cap or limit refusal for a round on screen reads inside the round above its state line, said once; watch_off for it stays a notice", () => {
    const started = reduce(run([openedAction(PLAN_L)]), { type: "round_started", at: AT, roundId: "r1", signalId: ACT_ITEM.signalId, ruleId: null, waiting: false });
    const capped = reduce(started, { type: "round_refused", at: AT + 1, roundId: "r1", reason: "cap_reached" });
    expect(round(capped)?.round?.refusal).toBe(ACTIVITY.refuse.cap_reached);
    expect(capped.messages.filter((m) => m.kind === "notice")).toHaveLength(0);
    expect(capped.announce.text).toBe(ACTIVITY.refuse.cap_reached);
    const again = reduce(capped, { type: "round_refused", at: AT + 2, roundId: "r1", reason: "cap_reached" });
    expect(again.messages).toHaveLength(capped.messages.length);
    expect(round(again)?.round?.refusal).toBe(ACTIVITY.refuse.cap_reached);
    const rated = reduce(capped, { type: "round_rated", at: AT + 3, roundId: "r1", line: ACTIVITY.investigate.calm, card: null });
    expect(round(rated)?.round).toMatchObject({ refusal: ACTIVITY.refuse.cap_reached, state: ACTIVITY.investigate.calm });
    const off = reduce(started, { type: "round_refused", at: AT + 1, roundId: "r1", reason: "watch_off" });
    expect(off.messages.at(-1)).toMatchObject({ kind: "notice", text: ACTIVITY.refuse.watch_off });
    expect(round(off)?.round?.refusal).toBeNull();
    const other = reduce(started, { type: "round_refused", at: AT + 1, roundId: "r9", reason: "limit_reached" });
    expect(other.messages.at(-1)).toMatchObject({ kind: "notice", text: ACTIVITY.refuse.limit_reached });
  });

  it("card_appended with a watch seed over an idle watch card for the same item leaves one card and no row for it", () => {
    const noticed = reduce(run([openedAction(PLAN_L)]), { type: "watch_noticed", at: AT, item: ACT_ITEM, changedAt: null });
    const again = reduce(noticed, { type: "card_appended", at: AT + 1, seed: WATCH_SEED });
    const watchCards = cards(again).filter((c) => c.card.kind === "watch");
    expect(watchCards).toHaveLength(1);
    expect(watchCards[0]?.live).toBe(true);
    expect(again.messages.filter((m) => m.kind === "row" && m.seed.card.kind === "watch")).toHaveLength(0);
    expect(again.messages.at(-1)?.id).toBe(watchCards[0]?.id);
  });

  it("closer_set draws one ok row with the until line under the closer headline; card_saved sets savedAt on a card and ignores anything else", () => {
    const opened = run([openedAction(PLAN_L)]);
    const closer = reduce(opened, { type: "closer_set", at: AT, line: "I'll check every 15 minutes until 15:40." });
    const message = closer.messages.at(-1);
    expect(message).toMatchObject({ kind: "app", label: "closer", headline: ACTIVITY.closer.headline, body: null, rows: [{ key: "until", text: "I'll check every 15 minutes until 15:40.", icon: "ok" }] });
    expect(closer.announce.text).toBe("I'll check every 15 minutes until 15:40.");
    expect(closer.live).toBe(opened.live);
    const saved = reduce(opened, { type: "card_saved", at: AT, cardId: opened.live as string });
    expect(cards(saved).find((c) => c.id === opened.live)?.savedAt).toBe(AT);
    expect(cards(opened).find((c) => c.id === opened.live)?.savedAt).toBeNull();
    expect(reduce(opened, { type: "card_saved", at: AT, cardId: "m1" }).messages).toEqual(opened.messages);
  });

  it("the fishy flow's recover line is labelled recover", () => {
    const returned = reduce(run([openedAction(PLAN_L)]), { type: "watch_returned", at: AT, ran: true });
    expect(returned.messages.at(-1)).toMatchObject({ kind: "app", label: "recover", body: FISHY.recover.body });
  });
});

/* AI presence region (DESIGN-AI-PRESENCE moments 1 and 3): the two readings as model blocks, once each. */
describe("reduce: the readings", () => {
  it("brief_ready with turnId brief lands once under the opening; a second is ignored; before the opening it is ignored", () => {
    const once = run([openedAction(PLAN_L), { type: "brief_ready", at: AT, turnId: "brief", key: "p", text: "First.", provider: "chatgpt" }, { type: "brief_ready", at: AT, turnId: "brief", key: "p", text: "Second.", provider: "chatgpt" }]);
    const models = once.messages.filter((m) => m.kind === "model");
    expect(models).toHaveLength(1);
    expect(models[0]?.kind === "model" && models[0].text).toBe("First.");
    expect(models[0]?.kind === "model" && models[0].turnId).toBe("brief");
    expect(run([{ type: "brief_ready", at: AT, turnId: "brief", key: "p", text: "Early.", provider: "chatgpt" }]).messages).toEqual([]);
    const carried = run([openedAction(PLAN_L, { brief: { text: "Opened with it.", provider: "chatgpt" } }), { type: "brief_ready", at: AT, turnId: "brief", key: "p", text: "Again.", provider: "chatgpt" }]);
    expect(carried.messages.filter((m) => m.kind === "model")).toHaveLength(1);
  });

  it("brief_ready with turnId end is ignored: the end reading is no longer drawn (DESIGN-HOME-V2 section 3)", () => {
    const ended = reduce(run([openedAction(PLAN_L)]), { type: "end_reached", at: AT, title: "Your Mac is in good shape.", body: END.nextTime, groups: [], brief: null });
    expect(reduce(ended, { type: "brief_ready", at: AT, turnId: "end", key: "e1", text: "Closed.", provider: "chatgpt" })).toBe(ended);
    expect(ended.messages.at(-1)).toMatchObject({ kind: "app", label: "end", groups: [] });
  });
});

/* Iteration 5 section 8: the recipe card's ticks and rows in the reducer, over the batch machine's two batch rows. */
describe("the recipe card in the reducer", () => {
  const batch = stepById(PLAN_B, "batch");
  const ids = batch.kind === "batch" ? batch.ruleIds : [];
  const [a, b] = ids;
  const document = { version: 1 as const, reportId: PLAN_B.reportId, source: "app" as const, run: ids, later: [], locked: [] };
  const seed = { ...seedForStep(batch), recipe: { document, ticked: ids, tickedLater: [] } };
  const opened = run([openedAction(PLAN_B)]);
  const landed = reduce(opened, { type: "card_appended", at: AT, seed });
  const id = landed.live as string;

  it("a tapped row flips its tick and narrows the step behind the card; ticks keep the row order; a working card ignores the tap", () => {
    const off = reduce(landed, { type: "recipe_toggled", cardId: id, ruleId: a! });
    const card = cards(off).find((x) => x.id === id)!;
    expect(card.recipe?.ticked).toEqual([b]);
    expect(card.card.ruleIds).toEqual(ids);
    expect(card.step).toMatchObject({ id: "batch", ruleIds: [b] });
    // The first row ticked again goes back first, not after the second.
    const on = reduce(off, { type: "recipe_toggled", cardId: id, ruleId: a! });
    expect(cards(on).find((x) => x.id === id)?.recipe?.ticked).toEqual(ids);
    const working = reduce(landed, { type: "card_started", cardId: id });
    expect(reduce(working, { type: "recipe_toggled", cardId: id, ruleId: b! })).toBe(working);
  });

  it("narrowing drops the rows that left allowed.batch from the card, its ticks and its step; the same list again changes nothing", () => {
    const narrowed = reduce(landed, { type: "recipe_narrowed", at: AT, ruleIds: [b!] });
    const card = cards(narrowed).find((x) => x.id === id)!;
    expect(card.card.ruleIds).toEqual([b]);
    expect(card.recipe?.ticked).toEqual([b]);
    expect(card.step).toMatchObject({ ruleIds: [b] });
    expect(card.state).toBe("idle");
    expect(reduce(narrowed, { type: "recipe_narrowed", at: AT, ruleIds: [b!] })).toBe(narrowed);
    expect(reduce(landed, { type: "recipe_narrowed", at: AT, ruleIds: ids })).toBe(landed);
  });

  it("a card left with no row collapses to the stale line and frees the live slot; a demoted row keeps its ticks, narrows too and goes when empty", () => {
    const stale = reduce(landed, { type: "recipe_narrowed", at: AT, ruleIds: [] });
    expect(cards(stale).find((x) => x.id === id)).toMatchObject({ state: "stale", result: CHAT.staleDone, live: false });
    expect(stale.live).not.toBe(id);
    const ticked = reduce(landed, { type: "recipe_toggled", cardId: id, ruleId: a! });
    // Another card lands live: the recipe becomes a row with its ticks.
    const demoted = reduce(ticked, { type: "card_appended", at: AT, seed: seedForStep(stepById(PLAN_B, "show:TL-MAC-001")) });
    const row = demoted.messages.find((m) => m.kind === "row" && m.seed.step?.id === "batch");
    expect(row?.kind === "row" && row.seed.recipe?.ticked).toEqual([b]);
    const rowNarrowed = reduce(demoted, { type: "recipe_narrowed", at: AT, ruleIds: [b!] });
    const after = rowNarrowed.messages.find((m) => m.kind === "row" && m.seed.step?.id === "batch");
    expect(after?.kind === "row" && after.seed.card.ruleIds).toEqual([b]);
    expect(after?.kind === "row" && after.seed.recipe?.ticked).toEqual([b]);
    // Promoted back, the card carries the narrowed rows and ticks.
    const back = reduce(rowNarrowed, { type: "row_promoted", at: AT, rowId: after!.id });
    expect(cards(back).find((x) => x.live)).toMatchObject({ card: { ruleIds: [b] }, recipe: { ticked: [b] } });
    const gone = reduce(demoted, { type: "recipe_narrowed", at: AT, ruleIds: [] });
    expect(gone.messages.some((m) => m.kind === "row" && m.seed.step?.id === "batch")).toBe(false);
  });

  it("a demoted recipe row counts its ticked rows in its headline and recounts after narrowing; every row unticked narrows the step to nothing", () => {
    const all = reduce(landed, { type: "card_appended", at: AT, seed: seedForStep(stepById(PLAN_B, "show:TL-MAC-001")) });
    const allRow = all.messages.find((m) => m.kind === "row" && m.seed.step?.id === "batch");
    expect(allRow?.kind === "row" && allRow.headline).toBe("I can fix 2 things for you now.");
    const narrowed = reduce(all, { type: "recipe_narrowed", at: AT, ruleIds: [b!] });
    const after = narrowed.messages.find((m) => m.kind === "row" && m.seed.step?.id === "batch");
    expect(after?.kind === "row" && after.headline).toBe("I can fix 1 thing for you now.");
    // The count is the ticked rows, not the rows drawn.
    const ticked = reduce(landed, { type: "recipe_toggled", cardId: id, ruleId: a! });
    const demoted = reduce(ticked, { type: "card_appended", at: AT, seed: seedForStep(stepById(PLAN_B, "show:TL-MAC-001")) });
    const row = demoted.messages.find((m) => m.kind === "row" && m.seed.step?.id === "batch");
    expect(row?.kind === "row" && row.seed.card.ruleIds).toEqual(ids);
    expect(row?.kind === "row" && row.headline).toBe("I can fix 1 thing for you now.");
    const none = ids.reduce((s, ruleId) => reduce(s, { type: "recipe_toggled", cardId: id, ruleId }), landed);
    expect(cards(none).find((x) => x.id === id)).toMatchObject({ state: "idle", recipe: { ticked: [] }, step: { ruleIds: [] } });
  });
});

/* Busy slots and "later" (2026-10-18): busy never reads as "didn't answer" on a fresh turn; the turn waits for the explain slot. */
describe("reduce: the busy slot", () => {
  const person = (state: ChatState) => state.messages.find((m) => m.kind === "person") as Extract<ChatMessage, { kind: "person" }>;
  const notice = (state: ChatState) => state.messages.find((m) => m.kind === "notice") as Extract<ChatMessage, { kind: "notice" }> | undefined;
  const model = (state: ChatState) => state.messages.find((m) => m.kind === "model") as Extract<ChatMessage, { kind: "model" }> | undefined;
  const queued = (state: ChatState) => state.stream as unknown as { kind: string; turnId?: string; text?: string; retried?: true };

  it("busy on a fresh turn: the app line with no way out before the model block, the partial dropped, the turn kept, the stream queued and retried", () => {
    const state = run([openedAction(PLAN_L), sent, { type: "model_partial", at: AT, turnId: "t1", text: "The" }, busyFailed]);
    expect(kinds(state).slice(-3)).toEqual(["person", "notice", "model"]);
    expect(notice(state)?.text).toBe(CHAT.busyExplain);
    expect(notice(state)?.wayOut).toBeNull();
    expect(person(state)).toMatchObject({ stopped: false, resend: false, text: "Why does the disk matter?" });
    expect(model(state)).toMatchObject({ text: "", streaming: true, stillWaiting: false });
    expect(queued(state)).toMatchObject({ kind: "queued", turnId: "t1", text: "Why does the disk matter?", retried: true });
    expect(state.composer.kind).toBe("busy");
    expect(state.calls).toBe(1);
    expect(state.announce.text).toBe(CHAT.busyExplain);
  });

  it("turn_queued at zero calls draws the turn, the line and the Writing block with no call; turn_resumed counts the call once", () => {
    const queuedState = run([openedAction(PLAN_L), { type: "turn_queued", at: AT, text: "Why?", turnId: "t1" }]);
    expect(kinds(queuedState).slice(-3)).toEqual(["person", "notice", "model"]);
    expect(person(queuedState)).toMatchObject({ source: "typed", text: "Why?", stopped: false, resend: false });
    expect(notice(queuedState)?.text).toBe(CHAT.busyExplain);
    expect(model(queuedState)).toMatchObject({ turnId: "t1", text: "", streaming: true });
    expect(queued(queuedState)).toMatchObject({ kind: "queued", turnId: "t1", text: "Why?" });
    expect(queued(queuedState).retried).toBeUndefined();
    expect(queuedState.composer.kind).toBe("busy");
    expect(queuedState.calls).toBe(0);
    // A second queue or send while one waits is ignored.
    expect(reduce(queuedState, { type: "turn_queued", at: AT, text: "Again?", turnId: "t2" })).toBe(queuedState);
    expect(reduce(queuedState, { type: "person_sent", at: AT, text: "Again?", turnId: "t2" })).toBe(queuedState);
    const resumed = reduce(queuedState, { type: "turn_resumed", at: AT + 1, turnId: "t1" });
    expect(resumed.stream).toMatchObject({ kind: "waiting", turnId: "t1" });
    expect(resumed.calls).toBe(1);
    expect(kinds(resumed)).toEqual(kinds(queuedState));
    expect(reduce(resumed, { type: "turn_resumed", at: AT + 2, turnId: "t1" })).toBe(resumed);
    expect(reduce(queuedState, { type: "turn_resumed", at: AT + 1, turnId: "t9" })).toBe(queuedState);
  });

  it("a busy after the one re-send is the busy line with Try again, never did_not_answer; the retried flag rides turn_resumed", () => {
    const first = run([openedAction(PLAN_L), { type: "turn_queued", at: AT, text: "Why?", turnId: "t1" }, { type: "turn_resumed", at: AT, turnId: "t1" }, busyFailed]);
    expect(queued(first)).toMatchObject({ kind: "queued", turnId: "t1", retried: true });
    expect(first.calls).toBe(1);
    const second = reduce(first, { type: "turn_resumed", at: AT, turnId: "t1" });
    expect(second.stream).toMatchObject({ kind: "waiting", turnId: "t1", retried: true });
    expect(second.calls).toBe(2);
    const failed = reduce(second, busyFailed);
    expect(failed.stream.kind).toBe("idle");
    expect(failed.composer.kind).toBe("ready");
    expect(kinds(failed).filter((k) => k === "model")).toHaveLength(0);
    const last = failed.messages.at(-1);
    expect(last?.kind === "notice" && last.text).toBe(CHAT.busyExplain);
    expect(last?.kind === "notice" && last.wayOut).toEqual({ kind: "chip", label: CHAT.tryAgain, action: "try_again" });
    expect(failed.messages.some((m) => m.kind === "notice" && m.text === EXPLAIN.didNotAnswer.chatgpt)).toBe(false);
    expect(person(failed)).toMatchObject({ stopped: false, resend: false });
    expect(failed.calls).toBe(2);
  });

  it("the queued stream is in flight: Stop, leaving and a new opening end it; still-waiting and partials ignore it", () => {
    const queuedState = run([openedAction(PLAN_L), { type: "turn_queued", at: AT, text: "Why?", turnId: "t1" }]);
    const stoppedState = reduce(queuedState, { type: "stopped", at: AT, turnId: "t1" });
    expect(stoppedState.stream.kind).toBe("idle");
    expect(stoppedState.composer.kind).toBe("ready");
    expect(person(stoppedState)).toMatchObject({ stopped: true, resend: true });
    expect(kinds(stoppedState).filter((k) => k === "model")).toHaveLength(0);
    expect(stoppedState.announce.text).toBe(CHAT.stopped);
    const left = reduce(queuedState, { type: "left_mid_turn", at: AT, turnId: "t1" });
    expect(left.stream.kind).toBe("idle");
    expect(person(left)).toMatchObject({ stopped: true, resend: true, detour: true });
    const reopened = reduce(queuedState, openedAction(PLAN_F));
    expect(reopened.stream.kind).toBe("idle");
    expect(reopened.composer.kind).toBe("ready");
    expect(reduce(queuedState, { type: "model_still_waiting", turnId: "t1" })).toBe(queuedState);
    expect(reduce(queuedState, { type: "model_partial", at: AT, turnId: "t1", text: "The" })).toBe(queuedState);
    // A failure other than busy while queued is the normal notice, so a cancelled queue never strands the composer.
    const other = reduce(queuedState, { type: "model_failed", at: AT, turnId: "t1", reason: "timeout", until: null });
    expect(other.stream.kind).toBe("idle");
    expect(other.composer.kind).toBe("ready");
  });
});

/* CHECKUP region (DESIGN-SIMPLE section 3, re-targeted on the panel): the result card's six actions and the slot rule, on the batch machine so run rows exist. */
describe("the result card", () => {
  const seedL = resultSeed(PLAN_B, allowedForBatch(PLAN_B, true), BATCH_REPORT, true);
  const opened = () => run([openedAction(PLAN_B, { resultSeed: seedL })]);
  const result = (state: ChatState) => cards(state).find((c) => c.card.kind === "result")!;

  it("the opening lands the result card in the panel slot as the live card and no step card; a null seed keeps the old opening", () => {
    const state = opened();
    expect(cards(state)).toHaveLength(1);
    expect(result(state)).toMatchObject({ slot: "panel", state: "idle", live: true, recipe: { ticked: seedL.recipe?.ticked, tickedLater: seedL.recipe?.tickedLater } });
    expect(state.live).toBe(result(state).id);
    expect(state.walkFilter).toBeNull();
    expect(state.unlockOpen).toBe(false);
    expect(cards(run([openedAction(PLAN_B)]))[0]?.card.kind).not.toBe("result");
  });

  it("a panel card is never demoted to a row: a card landing in the log takes the primary and the result card stays idle", () => {
    const state = reduce(opened(), { type: "card_appended", at: AT, seed: seedForStep(stepById(PLAN_B, "show:TL-MAC-001")) });
    expect(kinds(state).filter((k) => k === "row")).toHaveLength(0);
    expect(result(state)).toMatchObject({ state: "idle", live: false, slot: "panel" });
    expect(state.live).not.toBe(result(state).id);
  });

  it("recipe_toggled flips a run row's tick and narrows the step; on a later row it flips tickedLater and leaves the step alone", () => {
    const s0 = opened();
    const id = result(s0).id;
    const s1 = reduce(s0, { type: "recipe_toggled", cardId: id, ruleId: "TL-MAC-032" });
    expect(result(s1).recipe?.ticked).toEqual(["TL-MAC-013"]);
    expect(result(s1).step).toMatchObject({ ruleIds: ["TL-MAC-013"] });
    const s2 = reduce(s1, { type: "recipe_toggled", cardId: id, ruleId: "TL-MAC-026" });
    expect(result(s2).recipe?.tickedLater).toEqual(["TL-MAC-002", "TL-MAC-022", "TL-MAC-003", "TL-MAC-001", "TL-MAC-010"]);
    expect(result(s2).recipe?.ticked).toEqual(result(s1).recipe?.ticked);
    expect(result(s2).step).toEqual(result(s1).step);
    const s3 = reduce(s2, { type: "recipe_toggled_later", cardId: id, ruleId: "TL-MAC-026" });
    expect(result(s3).recipe?.tickedLater).toEqual(["TL-MAC-002", "TL-MAC-022", "TL-MAC-026", "TL-MAC-003", "TL-MAC-001", "TL-MAC-010"]);
  });

  it("recipe_ticked_all ticks every run and later row; a working card ignores every tick", () => {
    const s0 = opened();
    const id = result(s0).id;
    const none = ["TL-MAC-013", "TL-MAC-032", "TL-MAC-022"].reduce((s, ruleId) => reduce(s, { type: "recipe_toggled", cardId: id, ruleId: ruleId as never }), s0);
    expect(result(none).recipe?.ticked).toEqual([]);
    expect(result(none).recipe?.tickedLater).toEqual(["TL-MAC-002", "TL-MAC-026", "TL-MAC-003", "TL-MAC-001", "TL-MAC-010"]);
    const all = reduce(none, { type: "recipe_ticked_all", cardId: id });
    expect(result(all).recipe?.ticked).toEqual(seedL.recipe?.ticked);
    expect(result(all).recipe?.tickedLater).toEqual(seedL.recipe?.tickedLater);
    const working = reduce(all, { type: "card_started", cardId: id });
    expect(reduce(working, { type: "recipe_toggled", cardId: id, ruleId: "TL-MAC-013" })).toBe(working);
  });

  it("row_left_alone removes the row from the ids, the ticks and the document, and drops the resolved panel accept card", () => {
    const s0 = opened();
    const id = result(s0).id;
    const s1 = reduce(s0, { type: "card_appended", at: AT, seed: { card: { kind: "accept", ruleId: "TL-MAC-026", ruleIds: ["TL-MAC-026"], severity: "medium" }, step: null, item: null, slot: "panel" } });
    const accept = cards(s1).find((c) => c.card.kind === "accept")!;
    expect(accept.slot).toBe("panel");
    expect(s1.live).toBe(accept.id);
    const s2 = reduce(s1, { type: "card_result", at: AT, cardId: accept.id, outcome: "accepted", line: CHAT.accepted, rows: [] });
    const s3 = reduce(s2, { type: "row_left_alone", at: AT, cardId: id, ruleId: "TL-MAC-026" });
    expect(result(s3).card.ruleIds).not.toContain("TL-MAC-026");
    expect(result(s3).recipe?.tickedLater).not.toContain("TL-MAC-026");
    expect(result(s3).recipe?.document.later.map((l) => l.ruleId)).not.toContain("TL-MAC-026");
    expect(cards(s3).some((c) => c.card.kind === "accept")).toBe(false);
    expect(result(s3).card.ruleIds).toHaveLength(seedL.card.ruleIds.length - 1);
  });

  it("recipe_unlocked redraws the card over the new document with the locks gone and the new rows ticked; unlock_toggled flips the field", () => {
    // The batch machine unlicensed: the licence brings its batch, so the unlocked card has run rows.
    const planF = planForBatch(false);
    const seedF = resultSeed(planF, allowedForBatch(planF, false), BATCH_REPORT, false);
    const s0 = run([openedAction(planF, { resultSeed: seedF })]);
    const id = result(s0).id;
    expect(result(s0).recipe?.document.locked).toHaveLength(8);
    const s1 = reduce(s0, { type: "unlock_toggled", cardId: id });
    expect(s1.unlockOpen).toBe(true);
    const document = { ...seedF.recipe!.document, run: ["TL-MAC-013", "TL-MAC-032"] as never, later: [...seedF.recipe!.document.later, { ruleId: "TL-MAC-022" as never, reason: "settings_link" as const }, { ruleId: "TL-MAC-026" as never, reason: "settings_link" as const }], locked: [] };
    const s2 = reduce(s1, { type: "recipe_unlocked", at: AT, cardId: id, document, ticked: document.run, later: ["TL-MAC-001", "TL-MAC-010", "TL-MAC-002", "TL-MAC-022", "TL-MAC-026"], step: { id: "batch", kind: "batch", ruleIds: document.run } });
    expect(s2.unlockOpen).toBe(false);
    expect(result(s2).recipe?.document.locked).toEqual([]);
    expect(result(s2).recipe?.ticked).toEqual(document.run);
    expect(result(s2).recipe?.tickedLater).toEqual(["TL-MAC-001", "TL-MAC-010", "TL-MAC-002", "TL-MAC-022", "TL-MAC-026"]);
    expect(result(s2).card.ruleIds).toHaveLength(7);
    expect(result(s2).step).toMatchObject({ kind: "batch", ruleIds: document.run });
    // A row unticked before Unlock stays unticked; only the unlocked rows come ticked.
    const unticked = reduce(s1, { type: "recipe_toggled_later", cardId: id, ruleId: "TL-MAC-001" });
    expect(result(unticked).recipe?.tickedLater).toEqual([]);
    const s3 = reduce(unticked, { type: "recipe_unlocked", at: AT, cardId: id, document, ticked: document.run, later: ["TL-MAC-001", "TL-MAC-010", "TL-MAC-002", "TL-MAC-022", "TL-MAC-026"], step: { id: "batch", kind: "batch", ruleIds: document.run } });
    expect(result(s3).recipe?.tickedLater).toEqual(["TL-MAC-010", "TL-MAC-002", "TL-MAC-022", "TL-MAC-026"]);
  });

  it("the free opening counts the locked rows with the band: eight things, the urgent headline from the one drawn row", () => {
    const seedF = resultSeed(PLAN_F, allowedFor(PLAN_F, false), REPORT, false);
    expect(seedF.card.ruleIds).toEqual(["TL-MAC-001"]);
    const state = run([openedAction(PLAN_F, { resultSeed: seedF })]);
    const app = state.messages[0];
    expect(app?.kind === "app" && app.body?.split("\n")[0]).toBe(CHAT.lines.result.replace("{n}", "8").replace("{headline}", "your disk is not locked"));
  });

  it("walk_filter_set starts the walk over the filter and walk_ended clears it; recipe_narrowed keeps the later rows and never stales the card while one remains", () => {
    const s0 = opened();
    const s1 = reduce(s0, { type: "walk_filter_set", filter: ["TL-MAC-022"] });
    expect(s1.walking).toBe(true);
    expect(s1.walkFilter).toEqual(["TL-MAC-022"]);
    const s2 = reduce(s1, { type: "walk_ended" });
    expect(s2.walking).toBe(false);
    expect(s2.walkFilter).toBeNull();
    const narrowed = reduce(s0, { type: "recipe_narrowed", at: AT, ruleIds: [] });
    expect(result(narrowed)).toMatchObject({ state: "idle" });
    expect(result(narrowed).recipe?.ticked).toEqual([]);
    expect(result(narrowed).recipe?.document.run).toEqual([]);
    expect(result(narrowed).recipe?.tickedLater).toEqual(seedL.recipe?.tickedLater);
    // Only the run rows go: the later rows stay, the by-hand 011 with them.
    expect(result(narrowed).card.ruleIds).toEqual(seedL.card.ruleIds.filter((id) => !seedL.recipe!.document.run.includes(id)));
    expect(result(narrowed).card.ruleIds).toContain("TL-MAC-011");
    const same = reduce(s0, { type: "recipe_narrowed", at: AT, ruleIds: seedL.recipe!.document.run });
    expect(same).toBe(s0);
    // 013 accepted shrinks the batch to 032 alone, now its own fix step: its row stays as a later row, ticked.
    const single = reduce(s0, { type: "recipe_narrowed", at: AT, ruleIds: [], single: ["TL-MAC-032"] });
    expect(result(single).recipe?.document.run).toEqual([]);
    expect(result(single).card.ruleIds).toContain("TL-MAC-032");
    expect(result(single).card.ruleIds).not.toContain("TL-MAC-013");
    expect(result(single).recipe?.tickedLater).toEqual([...seedL.recipe!.tickedLater, "TL-MAC-032"]);
  });
});
