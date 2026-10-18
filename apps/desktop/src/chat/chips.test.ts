import { describe, expect, it } from "vitest";
import { ACTIVITY, CHAT, JOURNAL } from "../guided/copy";
import { seedForStep } from "./cards";
import type { ChipFacts } from "./chips";
import { MAX_CHIP_CHARS, MAX_CHIPS, chipsFor } from "./chips";
import { reduce } from "./reduce";
import { ACT_ITEM, AT, REPLY, openedAction, planFor, run, stepById } from "./testing";

const PLAN = planFor(true);
const FACTS: ChipFacts = { anyUndone: true, urgentOrHigh: true, urgentLive: true, onDeviceCard: false, ruleCard: true, lookInto: false, closer: false };
const labels = (state: ReturnType<typeof run>, facts: ChipFacts = FACTS) => chipsFor(state, facts).map((c) => c.label);

describe("chipsFor", () => {
  const opened = run([openedAction(PLAN)]);

  it("the opening leads with Do it for me (one chip in place of Do them all and Fix what you can); with the urgent card live What is urgent? drops and the list takes its slot; nothing critical asks what first", () => {
    expect(labels(opened)).toEqual([CHAT.chips.doItForMe, CHAT.chips.showList, ACTIVITY.chips.writeUp]);
    expect(labels(opened, { ...FACTS, urgentLive: false })).toEqual([CHAT.chips.doItForMe, CHAT.chips.whatIsUrgent, ACTIVITY.chips.writeUp, CHAT.chips.showList]);
    expect(labels(opened, { ...FACTS, urgentOrHigh: false })).toEqual([CHAT.chips.doItForMe, CHAT.chips.whatFirst, ACTIVITY.chips.writeUp, CHAT.chips.showList]);
    expect(labels(opened, { ...FACTS, anyUndone: false })).toEqual([CHAT.chips.showList, CHAT.chips.checkAgain, JOURNAL.chip]);
    expect(labels(opened)).not.toContain("Do them all");
    expect(labels(opened)).not.toContain("Fix what you can");
  });

  it("What is urgent? and Where do I start? never both appear, and never more than four chips of 25 characters", () => {
    for (const urgentOrHigh of [true, false]) {
      for (const urgentLive of [true, false]) {
        const chips = chipsFor(opened, { ...FACTS, urgentOrHigh, urgentLive });
        expect(chips.length).toBeLessThanOrEqual(MAX_CHIPS);
        expect(chips.some((c) => c.id === "what_is_urgent") && chips.some((c) => c.id === "what_first")).toBe(false);
        for (const chip of chips) expect(chip.label.length).toBeLessThanOrEqual(MAX_CHIP_CHARS);
      }
    }
  });

  it("after a result: What's next?, the list and Check again; What's next? goes when nothing is left", () => {
    const started = reduce(opened, { type: "card_started", cardId: opened.live as string });
    expect(labels(started)).toEqual([]);
    const done = reduce(started, { type: "card_result", at: AT, cardId: opened.live as string, outcome: "fixed", line: "Done.", rows: [] });
    expect(labels(done)).toEqual([CHAT.chips.whatsNext, CHAT.chips.showList, CHAT.chips.checkAgain]);
    expect(labels(done, { ...FACTS, anyUndone: false })).toEqual([CHAT.chips.showList, CHAT.chips.checkAgain]);
  });

  it("after an app answer offering a card: Why?, What's next?, the list; derived on this Mac leads with Leave it alone; a batch has no rule to ask about", () => {
    const offer = reduce(opened, { type: "app_answered", at: AT, answer: { headline: CHAT.firstLead, body: null, label: "answer", cards: [seedForStep(stepById(PLAN, "show:TL-MAC-026"))] } });
    expect(labels(offer)).toEqual([CHAT.chips.why, CHAT.chips.whatsNext, CHAT.chips.showList]);
    expect(labels(offer, { ...FACTS, onDeviceCard: true })).toEqual([CHAT.chips.leaveAlone, ACTIVITY.chips.whatIf, CHAT.chips.whatsNext, CHAT.chips.showList]);
    const batch = reduce(opened, { type: "app_answered", at: AT, answer: { headline: CHAT.firstLead, body: null, label: "answer", cards: [seedForStep(stepById(PLAN, "batch"))] } });
    expect(labels(batch, { ...FACTS, ruleCard: false })).toEqual([CHAT.chips.whatsNext, CHAT.chips.showList]);
  });

  it("a card promoted after a result keeps the result's chips; the lock card never offers Why? or Leave it alone", () => {
    const listed = reduce(opened, { type: "app_answered", at: AT, answer: { headline: null, body: null, label: "answer", cards: [seedForStep(stepById(PLAN, "batch")), seedForStep(stepById(PLAN, "fix:TL-MAC-022:/Users/alice/Public"))] } });
    const started = reduce(listed, { type: "card_started", cardId: listed.live as string });
    const done = reduce(started, { type: "card_result", at: AT, cardId: listed.live as string, outcome: "fixed", line: "Done.", rows: [] });
    expect(done.live).not.toBe(listed.live);
    expect(labels(done)).toEqual([CHAT.chips.whatsNext, CHAT.chips.showList, CHAT.chips.checkAgain]);
    const lock = reduce(opened, { type: "lock_shown", at: AT, ruleIds: ["TL-MAC-003", "TL-MAC-011"] });
    expect(labels(lock, { ...FACTS, ruleCard: false })).toEqual([CHAT.chips.whatsNext, CHAT.chips.showList, CHAT.chips.checkAgain]);
    expect(labels(lock, { ...FACTS, ruleCard: false, onDeviceCard: true })).not.toContain(CHAT.chips.leaveAlone);
  });

  it("while a turn streams there are no chips; with the composer under a limit the action chips stay and Why? goes", () => {
    const streaming = reduce(opened, { type: "person_sent", at: AT, text: "why", turnId: "t1" });
    expect(labels(streaming)).toEqual([]);
    const ready = reduce(streaming, { type: "model_ready", at: AT, turnId: "t1", result: REPLY, cards: [seedForStep(stepById(PLAN, "batch"))], related: [], lockedMeta: null });
    expect(labels(ready)[0]).toBe(CHAT.chips.why);
    const limited = reduce(ready, { type: "availability_changed", state: "limit_reached", until: null });
    expect(labels(limited)).toEqual([CHAT.chips.whatsNext, CHAT.chips.showList]);
  });

  it("a dropped or stopped turn keeps the chips of the message before the question: never Check again beside Send again", () => {
    const offer = reduce(opened, { type: "app_answered", at: AT, answer: { headline: CHAT.firstLead, body: null, label: "answer", cards: [seedForStep(stepById(PLAN, "show:TL-MAC-026"))] } });
    const asked = reduce(offer, { type: "person_sent", at: AT, text: "hi", turnId: "t1" });
    const dropped = reduce(asked, { type: "model_failed", at: AT, turnId: "t1", reason: "rejected_output", until: null });
    expect(labels(dropped)).toEqual([CHAT.chips.why, CHAT.chips.whatsNext, CHAT.chips.showList]);
    const stopped = reduce(asked, { type: "stopped", at: AT, turnId: "t1" });
    expect(labels(stopped)).toEqual([CHAT.chips.why, CHAT.chips.whatsNext, CHAT.chips.showList]);
    const fromOpening = reduce(reduce(opened, { type: "person_sent", at: AT, text: "hi", turnId: "t1" }), { type: "model_failed", at: AT, turnId: "t1", reason: "rejected_output", until: null });
    expect(labels(fromOpening)).toEqual(labels(opened));
    for (const state of [dropped, stopped, fromOpening]) expect(labels(state)).not.toContain(CHAT.chips.checkAgain);
  });

  it("a rows-only list answer lands its body after the rows as a second app message; the list context offers What's next? and Check again, never the list chip", () => {
    const seeds = [seedForStep(stepById(PLAN, "show:TL-MAC-001")), seedForStep(stepById(PLAN, "show:TL-MAC-026"))];
    const listed = reduce(opened, { type: "app_answered", at: AT, answer: { headline: CHAT.list, body: "2 more in the full version.", label: "list", cards: seeds, rowsOnly: true } });
    const tail = listed.messages.slice(-4);
    expect(tail.map((m) => m.kind)).toEqual(["app", "row", "row", "app"]);
    expect(tail[0]?.kind === "app" && tail[0].body).toBeNull();
    expect(tail[0]?.kind === "app" && tail[0].headline).toBe(CHAT.list);
    expect(tail[3]?.kind === "app" && tail[3].body).toBe("2 more in the full version.");
    expect(tail[3]?.kind === "app" && tail[3].label).toBe("list");
    expect(labels(listed)).toEqual([CHAT.chips.whatsNext, CHAT.chips.checkAgain]);
    expect(labels(listed, { ...FACTS, anyUndone: false })).toEqual([CHAT.chips.checkAgain]);
    const bare = reduce(opened, { type: "app_answered", at: AT, answer: { headline: CHAT.list, body: null, label: "list", cards: seeds, rowsOnly: true } });
    expect(bare.messages.slice(-3).map((m) => m.kind)).toEqual(["app", "row", "row"]);
    expect(labels(bare)).toEqual([CHAT.chips.whatsNext, CHAT.chips.checkAgain]);
  });

  it("after the end message and after the watch's act-now card", () => {
    const end = reduce(opened, { type: "end_reached", at: AT, title: "Your Mac is in good shape.", body: null, groups: [], brief: null });
    expect(labels(end, { ...FACTS, anyUndone: false })).toEqual([ACTIVITY.chips.writeUp, CHAT.chips.showList, CHAT.chips.checkAgain, JOURNAL.chip]);
    const noticed = reduce(opened, { type: "watch_noticed", at: AT, item: ACT_ITEM, changedAt: null });
    expect(labels(noticed, { ...FACTS, ruleCard: false })).toEqual([CHAT.chips.whatsNext, CHAT.chips.showList]);
  });
});

/* JOURNAL region (DESIGN-JOURNAL section 5): the "What did you check?" chip's three seats and the scope row. */
describe("chipsFor: the journal chip", () => {
  const opened = run([openedAction(PLAN)]);
  const SCOPE = { lines: ["Here is what I checked."], gaps: [], hint: null };

  it("sits third with nothing to fix and fourth after the end message; the offer row does not gain it", () => {
    expect(labels(opened, { ...FACTS, anyUndone: false })).toEqual([CHAT.chips.showList, CHAT.chips.checkAgain, JOURNAL.chip]);
    expect(labels(run([]))).toEqual([CHAT.chips.showList, CHAT.chips.checkAgain, JOURNAL.chip]);
    const end = reduce(opened, { type: "end_reached", at: AT, title: "Done.", body: null, groups: [], brief: null });
    expect(labels(end)).toEqual([ACTIVITY.chips.writeUp, CHAT.chips.showList, CHAT.chips.checkAgain, JOURNAL.chip]);
    const offer = reduce(opened, { type: "app_answered", at: AT, answer: { headline: CHAT.firstLead, body: null, label: "answer", cards: [seedForStep(stepById(PLAN, "show:TL-MAC-026"))] } });
    expect(labels(offer, { ...FACTS, onDeviceCard: true })).toEqual([CHAT.chips.leaveAlone, ACTIVITY.chips.whatIf, CHAT.chips.whatsNext, CHAT.chips.showList]);
    expect(labels(opened)).not.toContain(JOURNAL.chip);
  });

  it("after the scope answer: What's next?, the list, Check again, never the chip again and never more than four", () => {
    const answered = reduce(opened, { type: "app_answered", at: AT, answer: { headline: JOURNAL.lead, body: null, label: "scope", cards: [], scope: SCOPE } });
    expect(labels(answered)).toEqual([CHAT.chips.whatsNext, CHAT.chips.showList, CHAT.chips.checkAgain]);
    expect(labels(answered, { ...FACTS, anyUndone: false })).toEqual([CHAT.chips.showList, CHAT.chips.checkAgain]);
    expect(labels(answered, { ...FACTS, onDeviceCard: true })).not.toContain(CHAT.chips.leaveAlone);
    for (const state of [opened, answered, run([])]) {
      for (const anyUndone of [true, false]) {
        const chips = chipsFor(state, { ...FACTS, anyUndone });
        expect(chips.length).toBeLessThanOrEqual(MAX_CHIPS);
        for (const chip of chips) expect(chip.label.length, chip.label).toBeLessThanOrEqual(MAX_CHIP_CHARS);
      }
    }
  });
});

/* AGENT part B region: the rows of docs/DESIGN-AGENT.md 2j. */
describe("chipsFor: the agent rows", () => {
  const opened = run([openedAction(PLAN)]);
  const everyState = () => {
    const started = reduce(opened, { type: "card_started", cardId: opened.live as string });
    const fixed = reduce(started, { type: "card_result", at: AT, cardId: opened.live as string, outcome: "fixed", line: "Done.", rows: [] });
    const snoozed = reduce(opened, { type: "card_result", at: AT, cardId: opened.live as string, outcome: "snoozed", line: "OK.", rows: [] });
    const whatIf = reduce(opened, { type: "app_answered", at: AT, answer: { headline: "What if I leave it?", body: null, label: "what_if", cards: [seedForStep(stepById(PLAN, "show:TL-MAC-001"))] } });
    const end = reduce(opened, { type: "end_reached", at: AT, title: "Done.", body: null, groups: [], brief: null });
    const noticed = reduce(opened, { type: "watch_noticed", at: AT, item: ACT_ITEM, changedAt: null });
    return [opened, started, fixed, snoozed, whatIf, end, noticed];
  };

  it("after Do this later: Ask again tomorrow, What if I leave it?, What's next?, the list, also when the next card was promoted", () => {
    const listed = reduce(opened, { type: "app_answered", at: AT, answer: { headline: null, body: null, label: "answer", cards: [seedForStep(stepById(PLAN, "show:TL-MAC-001")), seedForStep(stepById(PLAN, "show:TL-MAC-026"))] } });
    const snoozed = reduce(listed, { type: "card_result", at: AT, cardId: listed.live as string, outcome: "snoozed", line: "OK.", rows: [] });
    expect(snoozed.live).not.toBe(listed.live);
    expect(labels(snoozed)).toEqual([ACTIVITY.chips.remindTomorrow, ACTIVITY.chips.whatIf, CHAT.chips.whatsNext, CHAT.chips.showList]);
    const last = reduce(opened, { type: "card_result", at: AT, cardId: opened.live as string, outcome: "snoozed", line: "OK.", rows: [] });
    expect(labels(last, { ...FACTS, anyUndone: false })).toEqual([ACTIVITY.chips.remindTomorrow, ACTIVITY.chips.whatIf, CHAT.chips.showList]);
  });

  it("after a reminder: What if I leave it?, What's next?, the list; no Why? about the rule put off and no second reminder chip", () => {
    const snoozed = reduce(opened, { type: "card_result", at: AT, cardId: opened.live as string, outcome: "snoozed", line: "OK.", rows: [] });
    const reminded = reduce(snoozed, { type: "app_answered", at: AT, answer: { headline: ACTIVITY.chips.remindTomorrow, body: "OK.", label: "remind", cards: [] } });
    expect(labels(reminded)).toEqual([ACTIVITY.chips.whatIf, CHAT.chips.whatsNext, CHAT.chips.showList]);
    expect(labels(reminded, { ...FACTS, anyUndone: false })).toEqual([ACTIVITY.chips.whatIf, CHAT.chips.showList]);
  });

  it("a declined batch offers the reminder chips as a declined single card does", () => {
    const listed = reduce(opened, { type: "app_answered", at: AT, answer: { headline: null, body: null, label: "answer", cards: [seedForStep(stepById(PLAN, "batch"))] } });
    const snoozed = reduce(listed, { type: "card_result", at: AT, cardId: listed.live as string, outcome: "snoozed", line: "OK.", rows: [] });
    expect(labels(snoozed, { ...FACTS, ruleCard: false })).toEqual([ACTIVITY.chips.remindTomorrow, ACTIVITY.chips.whatIf, CHAT.chips.whatsNext, CHAT.chips.showList]);
  });

  it("after a what-if answer: Leave it alone, What's next?, the list, and the what-if chip is not repeated", () => {
    const answered = reduce(opened, { type: "app_answered", at: AT, answer: { headline: "What if I leave it?", body: null, label: "what_if", cards: [seedForStep(stepById(PLAN, "show:TL-MAC-001"))] } });
    expect(labels(answered)).toEqual([CHAT.chips.leaveAlone, CHAT.chips.whatsNext, CHAT.chips.showList]);
  });

  it("never more than four chips, every label at or under 25 characters, in every state", () => {
    for (const state of everyState()) {
      for (const onDeviceCard of [true, false]) {
        const chips = chipsFor(state, { ...FACTS, onDeviceCard });
        expect(chips.length).toBeLessThanOrEqual(MAX_CHIPS);
        for (const chip of chips) expect(chip.label.length, chip.label).toBeLessThanOrEqual(MAX_CHIP_CHARS);
      }
    }
  });

  /* Chat side (2026-10-18): the watch, round and closer contexts of 2j. */
  it("after a watch look or act message: Look into this, Watch closer, What's next?, the list; a false fact drops its chip and the next moves up", () => {
    const WATCH: ChipFacts = { ...FACTS, ruleCard: false, lookInto: true, closer: true };
    const noticed = reduce(opened, { type: "watch_noticed", at: AT, item: ACT_ITEM, changedAt: null });
    expect(labels(noticed, WATCH)).toEqual([ACTIVITY.chips.lookInto, ACTIVITY.chips.watchCloser, CHAT.chips.whatsNext, CHAT.chips.showList]);
    expect(labels(noticed, { ...WATCH, lookInto: false })).toEqual([ACTIVITY.chips.watchCloser, CHAT.chips.whatsNext, CHAT.chips.showList]);
    expect(labels(noticed, { ...WATCH, closer: false })).toEqual([ACTIVITY.chips.lookInto, CHAT.chips.whatsNext, CHAT.chips.showList]);
    // "This is fine, I know it": the resolved card still offers the watch chips while the item is live.
    const fine = reduce(noticed, { type: "card_result", at: AT, cardId: noticed.live as string, outcome: "snoozed", line: CHAT.ok, rows: [] });
    expect(labels(fine, WATCH)).toEqual([ACTIVITY.chips.lookInto, ACTIVITY.chips.watchCloser, CHAT.chips.whatsNext, CHAT.chips.showList]);
    // The fishy flow's recover line reads the same.
    const recovered = reduce(opened, { type: "watch_returned", at: AT, ran: true });
    expect(labels(recovered, WATCH)).toEqual([ACTIVITY.chips.lookInto, ACTIVITY.chips.watchCloser, CHAT.chips.whatsNext, CHAT.chips.showList]);
  });

  it("after the round: Watch closer, What's next?, the list, Check again, also under the watch card the round appended; after the closer line: What's next?, the list", () => {
    const WATCH: ChipFacts = { ...FACTS, ruleCard: false, lookInto: true, closer: true };
    const started = reduce(opened, { type: "round_started", at: AT, roundId: "r1", signalId: ACT_ITEM.signalId, ruleId: null, waiting: false });
    expect(labels(started, WATCH)).toEqual([ACTIVITY.chips.watchCloser, CHAT.chips.whatsNext, CHAT.chips.showList, CHAT.chips.checkAgain]);
    const rated = reduce(started, { type: "round_rated", at: AT, roundId: "r1", line: ACTIVITY.investigate.act, card: { card: { kind: "watch", ruleId: null, ruleIds: [], severity: "critical" }, step: null, item: ACT_ITEM } });
    expect(labels(rated, WATCH)).toEqual([ACTIVITY.chips.watchCloser, CHAT.chips.whatsNext, CHAT.chips.showList, CHAT.chips.checkAgain]);
    expect(labels(rated, { ...WATCH, closer: false })).not.toContain(ACTIVITY.chips.watchCloser);
    const closer = reduce(opened, { type: "closer_set", at: AT, line: "I'll check every 15 minutes until 15:40." });
    expect(labels(closer, WATCH)).toEqual([CHAT.chips.whatsNext, CHAT.chips.showList]);
    for (const state of [started, rated, closer]) for (const lookInto of [true, false]) expect(chipsFor(state, { ...WATCH, lookInto }).length).toBeLessThanOrEqual(MAX_CHIPS);
  });
});
