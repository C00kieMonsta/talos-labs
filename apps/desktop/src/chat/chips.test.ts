import { describe, expect, it } from "vitest";
import { ACTIVITY, CHAT, JOURNAL } from "../guided/copy";
import { resultSeed } from "../checkup/rows";
import { seedForStep } from "./cards";
import type { ChipFacts } from "./chips";
import { MAX_CHIP_CHARS, MAX_CHIPS, TYPED_ONLY, chipsFor } from "./chips";
import { reduce } from "./reduce";
import type { ChatState } from "./state";
import { ACT_ITEM, AT, REPLY, REPORT, allowedFor, openedAction, planFor, run, stepById } from "./testing";

/* The chip table of DESIGN-HOME-V2 section 3 over DESIGN-SIMPLE section 4: at most three, the typed-only forms never offered, the empty list never offered. */

const PLAN = planFor(true);
const FACTS: ChipFacts = { anyUndone: true, urgentOrHigh: true, urgentLive: true, onDeviceCard: false, ruleCard: true, lookInto: false, closer: false, phase: null, historyDays: 0, licensed: true };
const labels = (state: ChatState, facts: ChipFacts = FACTS) => chipsFor(state, facts).map((c) => c.label);
const ids = (state: ChatState, facts: ChipFacts = FACTS) => chipsFor(state, facts).map((c) => c.id);

/** The opening as the home lands it: the result card in the panel slot. */
const SEED = resultSeed(PLAN, allowedFor(PLAN, true), REPORT, true);
const panel = run([openedAction(PLAN, { resultSeed: SEED })]);
const resultCardId = () => panel.messages.find((m) => m.kind === "card" && m.card.kind === "result")!.id;
/** The old opening with the urgent step's card in the log, for the contexts that follow a log card. */
const opened = run([openedAction(PLAN)]);

describe("chipsFor: the home's rows", () => {
  it("ready offers What will you read? and Does this leave my Mac?; diagnosing What are you reading? and the same, with or without a plan", () => {
    for (const state of [run([]), run([{ type: "phase_opened", at: AT, phase: "ready" }])]) {
      expect(labels(state, { ...FACTS, phase: "ready", anyUndone: false })).toEqual([CHAT.chips.whatRead, CHAT.chips.leavesMac]);
      expect(labels(state, { ...FACTS, phase: "diagnosing", anyUndone: false })).toEqual([CHAT.chips.whatReading, CHAT.chips.leavesMac]);
    }
    expect(labels(panel, { ...FACTS, phase: "diagnosing" })).toEqual([CHAT.chips.whatReading, CHAT.chips.leavesMac]);
  });

  it("the result row: What is urgent?, What did you check?, then Your week with two days of history, else Write this up; nothing urgent drops the first", () => {
    expect(labels(panel)).toEqual([CHAT.chips.whatIsUrgent, JOURNAL.chip, ACTIVITY.chips.writeUp]);
    expect(labels(panel, { ...FACTS, historyDays: 2 })).toEqual([CHAT.chips.whatIsUrgent, JOURNAL.chip, CHAT.chips.yourWeek]);
    expect(labels(panel, { ...FACTS, historyDays: 1 })).toEqual([CHAT.chips.whatIsUrgent, JOURNAL.chip, ACTIVITY.chips.writeUp]);
    expect(labels(panel, { ...FACTS, urgentOrHigh: false })).toEqual([JOURNAL.chip, ACTIVITY.chips.writeUp]);
    // The licence plays no part in the third slot.
    expect(labels(panel, { ...FACTS, historyDays: 2, licensed: false })).toEqual([CHAT.chips.whatIsUrgent, JOURNAL.chip, CHAT.chips.yourWeek]);
    expect(ids(panel)).not.toContain("do_it_for_me");
    expect(ids(panel)).not.toContain("show_list");
  });

  it("working offers What did you check? and the week's; done What's next?, Check again and What did you check?; unlicensed drops Check again; nothing undone drops What's next?", () => {
    const working = reduce(panel, { type: "card_started", cardId: resultCardId() });
    expect(labels(working)).toEqual([JOURNAL.chip, ACTIVITY.chips.writeUp]);
    expect(labels(working, { ...FACTS, historyDays: 3 })).toEqual([JOURNAL.chip, CHAT.chips.yourWeek]);
    const done = reduce(working, { type: "card_result", at: AT, cardId: resultCardId(), outcome: "fixed", line: "Done.", rows: [] });
    expect(labels(done)).toEqual([CHAT.chips.whatsNext, CHAT.chips.checkAgain, JOURNAL.chip]);
    expect(labels(done, { ...FACTS, licensed: false })).toEqual([CHAT.chips.whatsNext, JOURNAL.chip]);
    expect(labels(done, { ...FACTS, anyUndone: false })).toEqual([CHAT.chips.checkAgain, JOURNAL.chip]);
  });

  it("an answered card under the result keeps the offer row: Why?, What's next?, What if I leave it?; derived on this Mac leads with Leave it alone", () => {
    const offer = reduce(panel, { type: "app_answered", at: AT, answer: { headline: CHAT.urgentLead, body: null, label: "answer", cards: [seedForStep(stepById(PLAN, "show:TL-MAC-001"))] } });
    expect(labels(offer)).toEqual([CHAT.chips.why, CHAT.chips.whatsNext, ACTIVITY.chips.whatIf]);
    expect(labels(offer, { ...FACTS, onDeviceCard: true })).toEqual([CHAT.chips.leaveAlone, ACTIVITY.chips.whatIf, CHAT.chips.whatsNext]);
    expect(labels(offer, { ...FACTS, ruleCard: false })).toEqual([CHAT.chips.whatsNext]);
  });

  it("the typed do it for me answer over the opened panel reads the result row: What's next? and Check again, the latter licensed only", () => {
    const ticked = reduce(panel, { type: "app_answered", at: AT, answer: { headline: null, body: CHAT.lines.ticked, label: "result", cards: [] } });
    expect(labels(ticked)).toEqual([CHAT.chips.whatsNext, CHAT.chips.checkAgain]);
    expect(labels(ticked, { ...FACTS, licensed: false })).toEqual([CHAT.chips.whatsNext]);
    expect(labels(ticked, { ...FACTS, anyUndone: false })).toEqual([CHAT.chips.checkAgain]);
  });

  it("the done context drops What's next? while the walk's card is idle in the panel: it is the next step", () => {
    const id = panel.messages.find((m) => m.kind === "card" && m.card.kind === "result")!.id;
    const done = reduce(reduce(panel, { type: "card_started", cardId: id }), { type: "card_result", at: AT, cardId: id, outcome: "fixed", line: "Done.", rows: [] });
    expect(labels(done)).toEqual([CHAT.chips.whatsNext, CHAT.chips.checkAgain, JOURNAL.chip]);
    const walking = reduce(done, { type: "card_appended", at: AT, seed: { ...seedForStep(stepById(PLAN, "show:TL-MAC-026")), slot: "panel" } });
    expect(labels(walking)).toEqual([CHAT.chips.checkAgain, JOURNAL.chip]);
  });

  it("the closing after the end message: Write this up, Check again, What did you check?; nothing at all: Check again and What did you check?", () => {
    const end = reduce(panel, { type: "end_reached", at: AT, title: "6 fixed, 2 still open.", body: null, groups: [], brief: null });
    expect(labels(end, { ...FACTS, anyUndone: false })).toEqual([ACTIVITY.chips.writeUp, CHAT.chips.checkAgain, JOURNAL.chip]);
    expect(labels(end, { ...FACTS, anyUndone: false, licensed: false })).toEqual([ACTIVITY.chips.writeUp, JOURNAL.chip]);
    expect(labels(run([]))).toEqual([CHAT.chips.checkAgain, JOURNAL.chip]);
    expect(labels(run([]), { ...FACTS, licensed: false })).toEqual([JOURNAL.chip]);
  });

  it("the empty list is never offered: no state and no facts produce Show me the list, Do it for me or Where do I start?", () => {
    const states = [run([]), panel, opened, reduce(panel, { type: "end_reached", at: AT, title: "Done.", body: null, groups: [], brief: null })];
    for (const state of states) {
      for (const anyUndone of [true, false]) {
        for (const phase of ["ready", "diagnosing", null] as const) {
          const chips = chipsFor(state, { ...FACTS, anyUndone, phase });
          expect(chips.length).toBeLessThanOrEqual(MAX_CHIPS);
          for (const chip of chips) {
            expect(TYPED_ONLY, chip.id).not.toContain(chip.id);
            expect(chip.label.length, chip.label).toBeLessThanOrEqual(MAX_CHIP_CHARS);
          }
        }
      }
    }
    expect(MAX_CHIPS).toBe(3);
    expect(TYPED_ONLY).toEqual(["do_it_for_me", "show_list", "what_first"]);
  });
});

describe("chipsFor: the rows that follow a log card", () => {
  it("after a settled card: What's next? and Check again; What's next? goes when nothing is left", () => {
    const started = reduce(opened, { type: "card_started", cardId: opened.live as string });
    expect(labels(started)).toEqual([]);
    const done = reduce(started, { type: "card_result", at: AT, cardId: opened.live as string, outcome: "fixed", line: "Done.", rows: [] });
    expect(labels(done)).toEqual([CHAT.chips.whatsNext, CHAT.chips.checkAgain]);
    expect(labels(done, { ...FACTS, anyUndone: false })).toEqual([CHAT.chips.checkAgain]);
  });

  it("while a turn streams there are no chips; with the composer under a limit Why? goes", () => {
    const streaming = reduce(opened, { type: "person_sent", at: AT, text: "why", turnId: "t1" });
    expect(labels(streaming)).toEqual([]);
    const ready = reduce(streaming, { type: "model_ready", at: AT, turnId: "t1", result: REPLY, cards: [seedForStep(stepById(PLAN, "fix:TL-MAC-032"))], related: [], lockedMeta: null });
    expect(labels(ready)[0]).toBe(CHAT.chips.why);
    const limited = reduce(ready, { type: "availability_changed", state: "limit_reached", until: null });
    expect(labels(limited)).toEqual([CHAT.chips.whatsNext, ACTIVITY.chips.whatIf]);
  });

  it("a dropped or stopped turn keeps the chips of the message before the question: never Check again beside Send again", () => {
    const offer = reduce(opened, { type: "app_answered", at: AT, answer: { headline: CHAT.firstLead, body: null, label: "answer", cards: [seedForStep(stepById(PLAN, "show:TL-MAC-026"))] } });
    const asked = reduce(offer, { type: "person_sent", at: AT, text: "hi", turnId: "t1" });
    const dropped = reduce(asked, { type: "model_failed", at: AT, turnId: "t1", reason: "rejected_output", until: null });
    expect(labels(dropped)).toEqual([CHAT.chips.why, CHAT.chips.whatsNext, ACTIVITY.chips.whatIf]);
    const stopped = reduce(asked, { type: "stopped", at: AT, turnId: "t1" });
    expect(labels(stopped)).toEqual(labels(dropped));
    for (const state of [dropped, stopped]) expect(labels(state)).not.toContain(CHAT.chips.checkAgain);
  });

  it("a rows-only list answer lands its body after the rows as a second app message; the list context offers What's next? and Check again, never the list chip", () => {
    const seeds = [seedForStep(stepById(PLAN, "show:TL-MAC-001")), seedForStep(stepById(PLAN, "show:TL-MAC-026"))];
    const listed = reduce(opened, { type: "app_answered", at: AT, answer: { headline: CHAT.list, body: "2 more in the full version.", label: "list", cards: seeds, rowsOnly: true } });
    const tail = listed.messages.slice(-4);
    expect(tail.map((m) => m.kind)).toEqual(["app", "row", "row", "app"]);
    expect(tail[0]?.kind === "app" && tail[0].body).toBeNull();
    expect(tail[3]?.kind === "app" && tail[3].body).toBe("2 more in the full version.");
    expect(labels(listed)).toEqual([CHAT.chips.whatsNext, CHAT.chips.checkAgain]);
    expect(labels(listed, { ...FACTS, anyUndone: false })).toEqual([CHAT.chips.checkAgain]);
  });

  it("after the scope answer: What's next? and Check again, never the chip again", () => {
    const answered = reduce(opened, { type: "app_answered", at: AT, answer: { headline: JOURNAL.lead, body: null, label: "scope", cards: [], scope: { lines: ["Here is what I checked."], gaps: [], hint: null } } });
    expect(labels(answered)).toEqual([CHAT.chips.whatsNext, CHAT.chips.checkAgain]);
    expect(labels(answered, { ...FACTS, onDeviceCard: true })).not.toContain(CHAT.chips.leaveAlone);
  });
});

/* AGENT part B region: the rows of docs/design/DESIGN-AGENT.md 2j, trimmed to three. */
describe("chipsFor: the agent rows", () => {
  it("after Do this later: Ask again tomorrow, What if I leave it?, What's next?, also when the next card was promoted", () => {
    const listed = reduce(opened, { type: "app_answered", at: AT, answer: { headline: null, body: null, label: "answer", cards: [seedForStep(stepById(PLAN, "show:TL-MAC-001")), seedForStep(stepById(PLAN, "show:TL-MAC-026"))] } });
    const snoozed = reduce(listed, { type: "card_result", at: AT, cardId: listed.live as string, outcome: "snoozed", line: "OK.", rows: [] });
    expect(snoozed.live).not.toBe(listed.live);
    expect(labels(snoozed)).toEqual([ACTIVITY.chips.remindTomorrow, ACTIVITY.chips.whatIf, CHAT.chips.whatsNext]);
    const last = reduce(opened, { type: "card_result", at: AT, cardId: opened.live as string, outcome: "snoozed", line: "OK.", rows: [] });
    expect(labels(last, { ...FACTS, anyUndone: false })).toEqual([ACTIVITY.chips.remindTomorrow, ACTIVITY.chips.whatIf]);
  });

  it("after a reminder: What if I leave it?, What's next?; after a what-if answer: Leave it alone, What's next?", () => {
    const snoozed = reduce(opened, { type: "card_result", at: AT, cardId: opened.live as string, outcome: "snoozed", line: "OK.", rows: [] });
    const reminded = reduce(snoozed, { type: "app_answered", at: AT, answer: { headline: ACTIVITY.chips.remindTomorrow, body: "OK.", label: "remind", cards: [] } });
    expect(labels(reminded)).toEqual([ACTIVITY.chips.whatIf, CHAT.chips.whatsNext]);
    const answered = reduce(opened, { type: "app_answered", at: AT, answer: { headline: "What if I leave it?", body: null, label: "what_if", cards: [seedForStep(stepById(PLAN, "show:TL-MAC-001"))] } });
    expect(labels(answered)).toEqual([CHAT.chips.leaveAlone, CHAT.chips.whatsNext]);
  });

  it("after a watch look or act message: Look into this, Watch closer, What's next?; a false fact drops its chip and the next moves up", () => {
    const WATCH: ChipFacts = { ...FACTS, ruleCard: false, lookInto: true, closer: true };
    const noticed = reduce(opened, { type: "watch_noticed", at: AT, item: ACT_ITEM, changedAt: null });
    expect(labels(noticed, WATCH)).toEqual([ACTIVITY.chips.lookInto, ACTIVITY.chips.watchCloser, CHAT.chips.whatsNext]);
    expect(labels(noticed, { ...WATCH, lookInto: false })).toEqual([ACTIVITY.chips.watchCloser, CHAT.chips.whatsNext]);
    const look = reduce(panel, { type: "watch_noticed", at: AT, item: ACT_ITEM, changedAt: ACT_ITEM.changedAt, rating: "look" });
    expect(labels(look, WATCH)).toEqual([ACTIVITY.chips.lookInto, ACTIVITY.chips.watchCloser, CHAT.chips.whatsNext]);
    const fine = reduce(noticed, { type: "card_result", at: AT, cardId: noticed.live as string, outcome: "snoozed", line: CHAT.ok, rows: [] });
    expect(labels(fine, WATCH)).toEqual([ACTIVITY.chips.lookInto, ACTIVITY.chips.watchCloser, CHAT.chips.whatsNext]);
  });

  it("after the round: Watch closer, What's next?, Check again; after the closer line: What's next?", () => {
    const WATCH: ChipFacts = { ...FACTS, ruleCard: false, lookInto: true, closer: true };
    const started = reduce(opened, { type: "round_started", at: AT, roundId: "r1", signalId: ACT_ITEM.signalId, ruleId: null, waiting: false });
    expect(labels(started, WATCH)).toEqual([ACTIVITY.chips.watchCloser, CHAT.chips.whatsNext, CHAT.chips.checkAgain]);
    const rated = reduce(started, { type: "round_rated", at: AT, roundId: "r1", line: ACTIVITY.investigate.act, card: { card: { kind: "watch", ruleId: null, ruleIds: [], severity: "critical" }, step: null, item: ACT_ITEM } });
    expect(labels(rated, WATCH)).toEqual([ACTIVITY.chips.watchCloser, CHAT.chips.whatsNext, CHAT.chips.checkAgain]);
    const closer = reduce(opened, { type: "closer_set", at: AT, line: "I'll check every 15 minutes until 15:40." });
    expect(labels(closer, WATCH)).toEqual([CHAT.chips.whatsNext]);
  });
});
