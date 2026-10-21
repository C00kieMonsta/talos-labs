import { describe, expect, it } from "vitest";
import type { GuidedMemory, GuidedPlan, RuleId, ScanReport, SystemState } from "@talos/core";
import { ALL_UNAVAILABLE, DEV_MACHINE, EMPTY_GUIDED_MEMORY, FRESH_INSTALL, HARDENED, MACOS_CATALOG, buildAllowed, buildGuidedPlan, drawnIds, evaluate, freeFixRuleIds, hiddenCount, setAsideCount, tallyOf } from "@talos/core";
import { reduce } from "../chat/reduce";
import { NOW, PROFILE, fakeBridge, openedAction, run } from "../chat/testing";
import { CHAT, END, RESULT } from "../guided/copy";
import { panelViewOf } from "./derive";
import { barText } from "../guided/screens/HomeBar";
import { GRADE_LABELS } from "../app/labels";
import { lowerFirst } from "../chat/cards";
import { guidedFor } from "../guided/plan";
import { closingTitle, countOf, drawnCount, resultRows, resultSeed, settledOf, stillOpen } from "./rows";
import { chatTally, liveTally } from "./tally";
import { asideRows } from "./aside";
import type { ScanState } from "../scan/machine";
import { EMPTY_BRIEF } from "../scan/machine";
import type { GuidedPhase } from "../guided/state";

const LATER = "2099-01-01T00:00:00.000Z";
const FIXTURES: ReadonlyArray<readonly [string, SystemState]> = [
  ["dev-machine", DEV_MACHINE],
  ["fresh-install", FRESH_INSTALL],
  ["hardened", HARDENED],
  ["all-unavailable", ALL_UNAVAILABLE],
];

const reportOf = (state: SystemState): ScanReport => evaluate(state, MACOS_CATALOG, { now: NOW, os: "macos" });

function landing(report: ScanReport, licensed: boolean, memory: GuidedMemory = EMPTY_GUIDED_MEMORY) {
  const gate = { freeFixes: freeFixRuleIds(report), licensed };
  const plan = buildGuidedPlan(report, gate, PROFILE, memory, NOW);
  const allowed = buildAllowed({ plan, report, gate, scanReady: true, watchEnabled: true, memory, doneStepIds: [], watchItems: [] });
  const seed = resultSeed(plan, allowed, report, licensed);
  if (seed.recipe === undefined) throw new Error("no recipe");
  return { plan, seed, recipe: seed.recipe };
}

const readyScan = (report: ScanReport, state: SystemState): ScanState => ({ kind: "ready", report, state, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF });
const chatPhase = (plan: GuidedPlan): GuidedPhase => ({ kind: "chat", plan, diff: null, active: null, walking: false, reminders: [] });

/* N2: the panel's rows at landing are the tally's toFix, in the same order, for every stock fixture. */
describe("the panel's rows are tally.toFix at landing", () => {
  for (const [name, state] of FIXTURES) {
    for (const licensed of [true, false]) {
      it(`${name}, ${licensed ? "licensed" : "unlicensed"}`, () => {
        const report = reportOf(state);
        const { plan, seed, recipe } = landing(report, licensed);
        const tally = tallyOf(plan, report);
        const drawn = resultRows(seed.card.ruleIds, recipe).map((r) => r.ruleId);
        const listed = [...seed.card.ruleIds, ...(licensed ? [] : recipe.document.locked.filter((id) => !seed.card.ruleIds.includes(id)))];
        expect(new Set(listed)).toEqual(new Set(tally.toFix));
        // The drawn rows are toFix less the free version's hidden ones; the count line holds the rest (DESIGN-TIERS 2.4).
        expect(drawn).toEqual(drawnIds(tally.toFix, tally));
        expect(drawn.length + hiddenCount(tally.toFix, tally)).toBe(tally.toFix.length);
        expect(drawnCount(seed.card.ruleIds, recipe)).toBe(tally.toFix.length);
        // The live rebuild agrees at landing; the band counts the drawn rows and the count line together.
        const live = liveTally(plan, report, licensed, PROFILE, EMPTY_GUIDED_MEMORY, NOW, []);
        expect(live.toFix).toEqual(tally.toFix);
        expect(countOf(live, -1)).toBe(drawn.length + hiddenCount(live.toFix, live));
      });
    }
  }
});

describe("liveTally", () => {
  const report = reportOf(DEV_MACHINE);

  it("follows a put-off the landing plan still holds as a step: the rule moves to later and leaves toFix", () => {
    const plan = buildGuidedPlan(report, { freeFixes: freeFixRuleIds(report), licensed: true }, PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    const memory = { ...EMPTY_GUIDED_MEMORY, snoozed: { "TL-MAC-001": LATER } };
    // tallyOf over the landing plan still counts it; the rebuild does not.
    expect(tallyOf(plan, report).toFix).toContain("TL-MAC-001");
    const live = liveTally(plan, report, true, PROFILE, memory, NOW, []);
    expect(live.toFix).not.toContain("TL-MAC-001");
    expect(live.setAside.later).toContain("TL-MAC-001");
  });

  it("moves the rules left alone this check-up out of the steps and into leftAlone, a batch row included", () => {
    const plan = buildGuidedPlan(report, { freeFixes: freeFixRuleIds(report), licensed: true }, PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    const live = liveTally(plan, report, true, PROFILE, EMPTY_GUIDED_MEMORY, NOW, ["TL-MAC-022", "TL-MAC-002"]);
    expect(live.toFix).not.toContain("TL-MAC-022");
    expect(live.toFix).not.toContain("TL-MAC-002");
    expect(live.setAside.leftAlone).toEqual(expect.arrayContaining(["TL-MAC-022", "TL-MAC-002"]));
    const aside = Object.values(live.setAside).flat();
    expect(new Set([...live.toFix, ...aside])).toEqual(new Set(live.failing));
  });

  it("keeps the frozen free set: unlicensed, a fourth rule never joins the free rows when one of them passes", () => {
    const plan = buildGuidedPlan(report, { freeFixes: freeFixRuleIds(report), licensed: false }, PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    const live = liveTally(plan, report, false, PROFILE, EMPTY_GUIDED_MEMORY, NOW, []);
    expect(live.toFix).toEqual(tallyOf(plan, report).toFix);
  });
});

/* A recheck adds a failing rule mid-check-up: the tally keeps it, the panel draws it as an added row, and the counts still add up. */
describe("a rule that starts failing after the landing", () => {
  it("is counted and drawn; toFix plus set aside equals failing; the count, the rows and the closing agree", () => {
    const report = reportOf(DEV_MACHINE);
    const { plan, seed } = landing(report, true);
    const state = run([openedAction(plan, { resultSeed: seed })]);
    const passing = report.results.find((r) => r.status === "pass" && MACOS_CATALOG.rules.some((rule) => rule.id === r.ruleId && rule.severity !== "info"));
    if (passing === undefined) throw new Error("no passing rule");
    const finding = report.findings[0];
    if (finding === undefined) throw new Error("no finding");
    // A synthetic recheck: one passing rule now fails, with a finding so the plan can step it.
    const recheck: ScanReport = {
      ...report,
      results: report.results.map((r) => (r.ruleId === passing.ruleId ? { ...r, status: "fail" as const } : r)),
      findings: [...report.findings, { ...finding, ruleId: passing.ruleId }],
    };
    const { bridge } = fakeBridge(plan);
    const tally = chatTally(bridge, recheck, true, PROFILE, state, NOW);
    if (tally === null) throw new Error("no tally");
    // The tally screenTally hands the Overview and the list of all checks keeps the invariant.
    expect(tally.toFix.length + setAsideCount(tally)).toBe(tally.failing.length);
    expect([...tally.toFix, ...Object.values(tally.setAside).flat()]).toContain(passing.ruleId);
    const view = panelViewOf(chatPhase(plan), state, readyScan(recheck, DEV_MACHINE), true, { fixed: 0, undone: 0, watchOn: false, tally, settledIds: [] });
    if (view.kind !== "result") throw new Error(view.kind);
    expect(view.count).toBe(view.rows.length);
    expect(new Set(view.rows.map((r) => r.ruleId))).toEqual(new Set(tally.toFix));
    if (tally.toFix.includes(passing.ruleId)) {
      const added = view.rows.find((r) => r.ruleId === passing.ruleId);
      expect(added?.added).toBe(true);
      expect(added?.ticked).toBe(false);
    }
    expect(stillOpen(tally, []).length).toBe(view.count);
  });
});

/* N4: the closing's forms, in items, never steps. */
describe("closingTitle and stillOpen", () => {
  it("reads the nothing line, the later forms, all done, and the fixed and open forms", () => {
    expect(closingTitle({ fixed: 0, open: 0, later: 0 })).toBe(END.nothing);
    expect(closingTitle({ fixed: 2, open: 0, later: 0 })).toBe(RESULT.closingAll);
    expect(closingTitle({ fixed: 2, open: 0, later: 1 })).toBe("All done for now. 1 put off for later.");
    expect(closingTitle({ fixed: 0, open: 0, later: 3 })).toBe("All done for now. 3 put off for later.");
    expect(closingTitle({ fixed: 0, open: 4, later: 3 })).toBe("Nothing fixed, 4 still open.");
    expect(closingTitle({ fixed: 1, open: 4, later: 0 })).toBe("1 fixed, 4 still open.");
    expect(closingTitle({ fixed: 0, open: 0, later: 0, aside: 1 })).toBe(RESULT.titleAsideOne);
    expect(closingTitle({ fixed: 2, open: 0, later: 0, aside: 5 })).toBe("Nothing for me to fix now. 5 wait on you.");
    expect(closingTitle({ fixed: 0, open: 0, later: 2, aside: 5 })).toBe("All done for now. 2 put off for later.");
    expect(closingTitle({ fixed: 0, open: 3, later: 0, aside: 5 })).toBe("Nothing fixed, 3 still open.");
  });

  it("a batch of four left undone reads four, not one; the permission step never counts", () => {
    const report = reportOf(DEV_MACHINE);
    const { plan, seed } = landing(report, true);
    const batch = plan.steps.find((s) => s.kind === "batch");
    if (batch?.kind !== "batch") throw new Error("no batch");
    expect(batch.ruleIds).toHaveLength(4);
    // Every step settled but the batch and the permission step; the later rows were put off.
    const memory = { ...EMPTY_GUIDED_MEMORY, snoozed: Object.fromEntries(seed.card.ruleIds.filter((id) => !batch.ruleIds.includes(id)).map((id) => [id, LATER])) as GuidedMemory["snoozed"] };
    const { bridge, control } = fakeBridge(plan, { memory: () => memory });
    control.done = plan.steps.filter((s) => s.kind !== "batch" && s.kind !== "permission").map((s) => s.id);
    expect(bridge.undone().map((s) => s.kind)).toEqual(["batch", "permission"]);
    const state = run([openedAction(plan, { resultSeed: seed })]);
    const tally = chatTally(bridge, report, true, PROFILE, state, NOW);
    if (tally === null) throw new Error("no tally");
    const open = stillOpen(tally, settledOf(bridge));
    expect(open).toHaveLength(4);
    expect(closingTitle({ fixed: 0, open: open.length, later: tally.setAside.later.length })).toBe("Nothing fixed, 4 still open.");
  });
});

/* The owner's state (2026-10-19): fresh-install, licensed, 001 and 002 put off, 003 left by choice. One count everywhere. */
describe("the owner's state", () => {
  const report = reportOf(FRESH_INSTALL);
  const memory: GuidedMemory = { ...EMPTY_GUIDED_MEMORY, snoozed: { "TL-MAC-001": LATER, "TL-MAC-002": LATER }, accepted: { "TL-MAC-003": NOW } };
  const { plan, seed } = landing(report, true, memory);

  it("one item to fix and three set aside, the same n for tallyOf and the rebuild", () => {
    const tally = liveTally(plan, report, true, PROFILE, memory, NOW, []);
    expect(tally.toFix).toHaveLength(1);
    expect(tallyOf(plan, report).toFix).toEqual(tally.toFix);
    expect(tally.setAside.later).toEqual(["TL-MAC-001", "TL-MAC-002"]);
    expect(tally.setAside.accepted).toEqual(["TL-MAC-003"]);
    expect(setAsideCount(tally)).toBeGreaterThanOrEqual(3);
    // The opening's first line carries the same count.
    const opening = run([openedAction(plan, { resultSeed: seed })]).messages[0];
    expect(opening?.kind === "app" && opening.body?.split("\n")[0]).toBe(CHAT.lines.resultCalmOne);
    const rows = resultRows(seed.card.ruleIds, seed.recipe!);
    expect(rows.map((r) => r.ruleId)).toEqual(tally.toFix);
  });

  it("the band, the folded bar and the closing read 1; the aside names the critical item holding the grade, else the set-aside count", () => {
    const state = run([openedAction(plan, { resultSeed: seed })]);
    const { bridge, control } = fakeBridge(plan, { memory: () => memory });
    const tally = chatTally(bridge, report, true, PROFILE, state, NOW);
    if (tally === null) throw new Error("no tally");
    const scan = readyScan(report, FRESH_INSTALL);
    if (report.score.grade === null) throw new Error("unscored");
    const grade = GRADE_LABELS[report.score.grade];
    const view = panelViewOf(chatPhase(plan), state, scan, true, { fixed: 0, undone: 1, watchOn: false, tally, settledIds: settledOf(bridge) });
    if (view.kind !== "result") throw new Error(view.kind);
    expect(view.band.title).toBe(`1 thing to fix. Your Mac: ${grade}.`);
    expect(view.count).toBe(1);
    expect(view.rows).toHaveLength(1);
    expect(barText(view).title).toBe(`1 thing to fix · ${grade}`);
    // The count of set-aside items, then the critical one holding the grade.
    expect(tally.capHeldBy).toEqual(["TL-MAC-001"]);
    expect(view.band.aside).toBe(`4 set aside still count in the grade. It can't go past ${grade} while ${lowerFirst(guidedFor("TL-MAC-001").headline)}.`);
    expect(view.band.aside).toBe(`4 set aside still count in the grade. It can't go past Poor while your disk is not locked.`);
    // The closing with nothing done: the band and the controller's helper give the same line, still counting the one item.
    const cardId = state.live as string;
    const resolved = reduce(reduce(state, { type: "card_started", cardId }), { type: "card_result", at: 0, cardId, outcome: "fixed", line: "Done.", rows: [] });
    const ended = reduce(resolved, { type: "end_reached", at: 0, title: "x", body: null, groups: [], brief: null });
    const closing = panelViewOf(chatPhase(plan), ended, scan, true, { fixed: 0, undone: 1, watchOn: false, tally, settledIds: settledOf(bridge) });
    expect(closing.band.title).toBe("Nothing fixed, 1 still open.");
    expect(closing.band.title).toBe(closingTitle({ fixed: 0, open: stillOpen(tally, settledOf(bridge)).length, later: tally.setAside.later.length }));
    // Put off the last one too: nothing is open and three wait for later.
    const after = { ...memory, snoozed: { ...memory.snoozed, [tally.toFix[0] as RuleId]: LATER } };
    const { bridge: later } = fakeBridge(plan, { memory: () => after });
    const laterTally = chatTally(later, report, true, PROFILE, state, NOW);
    if (laterTally === null) throw new Error("no tally");
    control.done = plan.steps.map((s) => s.id);
    expect(closingTitle({ fixed: 0, open: stillOpen(laterTally, settledOf(later)).length, later: laterTally.setAside.later.length })).toBe("All done for now. 3 put off for later.");    // Nothing left to fix (the owner's report of 2026-10-20): the band and the folded bar count what waits, the bar draws no ticked count and marks the critical one.
    const waiting = panelViewOf(chatPhase(plan), state, scan, true, { fixed: 0, undone: 0, watchOn: false, tally: laterTally, aside: asideRows(laterTally, report, after, NOW) });
    if (waiting.kind !== "result") throw new Error(waiting.kind);
    const n = setAsideCount(laterTally);
    expect(waiting.band.title).toBe(`Nothing for me to fix now. ${n} wait on you. Your Mac: ${grade}.`);
    expect(barText(waiting)).toEqual({ title: `${n} wait on you · ${grade}`, ticked: null, urgent: 1 });
  });

  it("a first check-up with empty memory never says the person put anything off", () => {
    const fresh = landing(report, true);
    const { bridge } = fakeBridge(fresh.plan);
    const state = run([openedAction(fresh.plan, { resultSeed: fresh.seed })]);
    const tally = chatTally(bridge, report, true, PROFILE, state, NOW);
    if (tally === null) throw new Error("no tally");
    const view = panelViewOf(chatPhase(fresh.plan), state, readyScan(report, FRESH_INSTALL), true, { fixed: 0, undone: 1, watchOn: false, tally, settledIds: [] });
    expect(view.band.aside ?? "").not.toMatch(/put off|you left/);
  });

  it("the list of rule ids carries no put-off or chosen rule", () => {
    const ids: readonly RuleId[] = seed.card.ruleIds;
    for (const id of ["TL-MAC-001", "TL-MAC-002", "TL-MAC-003"] as const) expect(ids).not.toContain(id);
  });
});
