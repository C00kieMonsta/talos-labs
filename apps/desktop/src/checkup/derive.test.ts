import { describe, expect, it } from "vitest";
import { BATCH_MACHINE, DEV_MACHINE, EMPTY_GUIDED_MEMORY, tallyOf } from "@talos/core";
import { reduce } from "../chat/reduce";
import type { ChatState } from "../chat/state";
import { AT, BATCH_REPORT, NOW, READING, REPORT, allowedFor, allowedForBatch, openedAction, planFor, planForBatch, run } from "../chat/testing";
import { asideRows } from "./aside";
import { GRADE_LABELS } from "../app/labels";
import { BATCH, CHECKUP, END, FAILED, FIRST_RUN, FIX, PERMISSION, RESULT, SHOW, STOPPED, WATCH_ON } from "../guided/copy";
import { DEV_BUILD_FDA_COPY } from "../screens/Settings";
import { seedForStep } from "../chat/cards";
import { stepById } from "../chat/testing";
import { EMPTY_BRIEF } from "../scan/machine";
import type { ScanState } from "../scan/machine";
import { batchRows, hasPermissionStep, notedRows, panelViewOf, permissionLine, recordRowsOf, sinceLine, walkIndexOf } from "./derive";
import { fakeBatchPlan } from "../app/testing";
import { resultRows } from "./rows";
import { resultSeed } from "./rows";

/* DESIGN-HOME-V2 section 2: one pure function picks the panel's view from the phase, the chat state and the scan. */

const PLAN = planFor(true);
const SEED = resultSeed(PLAN, allowedFor(PLAN, true), REPORT, true);
const READY: ScanState = { kind: "ready", report: REPORT, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF };
const CHAT_PHASE = { kind: "chat", plan: PLAN, diff: null, active: null, walking: false, reminders: [] } as const;
const opened = (): ChatState => run([openedAction(PLAN, { resultSeed: SEED })]);
const resultId = (state: ChatState) => state.messages.find((m) => m.kind === "card" && m.card.kind === "result")!.id;
const GRADE = GRADE_LABELS[REPORT.score.grade ?? "poor"];
// The batch machine: batch [TL-MAC-013, TL-MAC-032] first, then the dev machine's panes (the dev machine's plan has no batch).
const PLAN_B = planForBatch(true);
const SEED_B = resultSeed(PLAN_B, allowedForBatch(PLAN_B, true), BATCH_REPORT, true);
const READY_B: ScanState = { ...READY, report: BATCH_REPORT, state: BATCH_MACHINE };
const PHASE_B = { ...CHAT_PHASE, plan: PLAN_B } as const;
const openedB = (): ChatState => run([openedAction(PLAN_B, { resultSeed: SEED_B })]);

describe("panelViewOf", () => {
  it("ready: the three variants read their title, lead and button; the primary goes quiet while a chat card is live", () => {
    const empty = run([]);
    const first = panelViewOf({ kind: "first_run" }, empty, { kind: "idle", last: null }, true);
    expect(first).toMatchObject({ kind: "ready", variant: "first_run", band: { title: FIRST_RUN.title, lead: FIRST_RUN.body }, button: FIRST_RUN.button, quiet: false });
    expect(panelViewOf({ kind: "stopped", cancelled: true }, empty, { kind: "idle", last: null }, true)).toMatchObject({ kind: "ready", variant: "stopped", band: { title: STOPPED.title, lead: null }, button: STOPPED.button });
    expect(panelViewOf({ kind: "failed", error: "timeout" }, empty, { kind: "idle", last: null }, true)).toMatchObject({ kind: "ready", variant: "failed", error: "timeout", band: { title: FAILED.title, lead: FAILED.body }, button: FAILED.button });
    expect(panelViewOf({ kind: "first_run" }, { ...empty, live: "m9" }, { kind: "idle", last: null }, true)).toMatchObject({ quiet: true });
  });

  it("diagnosing: the scanning phase, the band's title and a shimmering bar; the pacer fills the rest", () => {
    expect(panelViewOf({ kind: "scanning" }, run([]), { kind: "idle", last: null }, true)).toMatchObject({ kind: "diagnosing", band: { title: CHECKUP.diagnosingTitle, bar: { shimmer: true } } });
  });

  it("result: the idle result card's rows, the title with the count and the grade, the urgent line, the ring and the fix primary", () => {
    const view = panelViewOf(CHAT_PHASE, opened(), READY, true);
    expect(view.kind).toBe("result");
    if (view.kind !== "result") return;
    expect(view.rows).toHaveLength(8);
    expect(view.band.title).toBe(RESULT.title.replace("{n}", "8").replace("{grade}", GRADE));
    expect(view.band.urgent).toBe(RESULT.urgent);
    expect(view.band.right).toMatchObject({ kind: "ring", grade: REPORT.score.grade });
    expect(view.band.eyebrow).toEqual({ since: null, reading: null, dropWord: true, dropIcon: false });
    expect(view.primary).toBe(BATCH.button);
    expect(view.quiet).toBe(false);
    expect(view.lockedCount).toBe(0);
    expect(view.walk).toBeNull();
    expect(view.nothing).toBe(false);
  });

  it("result: the since line from the diff, Show me where with only pane rows ticked, no primary with nothing ticked, quiet while a log card is live", () => {
    const diff = { fixed: ["TL-MAC-002", "TL-MAC-003"] as never, appeared: ["TL-MAC-029"] as never, unreadable: [] };
    const since = panelViewOf(CHAT_PHASE, run([openedAction(PLAN, { resultSeed: SEED, diff })]), READY, true);
    expect(since.band.eyebrow.since).toBe("Since last time: 2 fixed, 1 new.");
    const s0 = opened();
    const id = resultId(s0);
    // 032 is the dev machine's one in-app fix; without it every ticked row is a pane.
    const panes = reduce(s0, { type: "recipe_toggled", cardId: id, ruleId: "TL-MAC-032" });
    expect(panelViewOf(CHAT_PHASE, panes, READY, true)).toMatchObject({ kind: "result", primary: "Show me where" });
    const none = SEED.recipe!.tickedLater.filter((ruleId) => ruleId !== "TL-MAC-032").reduce((s, ruleId) => reduce(s, { type: "recipe_toggled", cardId: id, ruleId }), panes);
    expect(panelViewOf(CHAT_PHASE, none, READY, true)).toMatchObject({ kind: "result", primary: null });
    const quiet = panelViewOf(CHAT_PHASE, { ...s0, live: "elsewhere" }, READY, true);
    expect(quiet).toMatchObject({ kind: "result", quiet: true });
  });

  it("result: the accept card in the panel slot is the walk slot and the foot goes quiet; a failed batch reads Try again over the rows", () => {
    const s0 = opened();
    const s1 = reduce(s0, { type: "card_appended", at: AT, seed: { card: { kind: "accept", ruleId: "TL-MAC-026", ruleIds: ["TL-MAC-026"], severity: "medium" }, step: null, item: null, slot: "panel" } });
    const view = panelViewOf(CHAT_PHASE, s1, READY, true);
    expect(view.kind).toBe("result");
    if (view.kind !== "result") return;
    expect(view.walk?.card.kind).toBe("accept");
    expect(view.quiet).toBe(true);
    const id = resultId(s0);
    const failed = reduce(reduce(s0, { type: "card_started", cardId: id }), { type: "card_result", at: AT, cardId: id, outcome: "fixed", line: "", rows: [], failure: { error: "cancelled", batch: true } });
    expect(panelViewOf(CHAT_PHASE, failed, READY, true)).toMatchObject({ kind: "result", primary: FIX.tryAgain, failure: { title: "The fix was stopped." } });
  });

  it("working: the batch's count; done and closing after the result card resolved", () => {
    const s0 = openedB();
    const id = resultId(s0);
    const working = reduce(s0, { type: "card_started", cardId: id });
    const w = panelViewOf(PHASE_B, working, READY_B, true);
    expect(w).toMatchObject({ kind: "working", band: { title: BATCH.title.replace("{n}", "2"), right: { kind: "count", of: 2, word: CHECKUP.doneWord }, bar: { shimmer: true } } });
    const resolved = reduce(working, { type: "card_result", at: AT, cardId: id, outcome: "fixed", line: "Done. 2 things fixed.", rows: SEED_B.recipe!.document.run.map((ruleId) => ({ ruleId, ok: true, text: "" })) });
    const done = panelViewOf(PHASE_B, resolved, READY_B, true, { fixed: 2, undone: 6, watchOn: false });
    expect(done).toMatchObject({ kind: "done", band: { title: BATCH.done.replace("{n}", "2"), lead: BATCH.walkLead.replace("{n}", "6"), right: { kind: "count", value: 6, of: null, word: CHECKUP.leftWithYou } } });
    const closing = panelViewOf(PHASE_B, resolved, READY_B, true, { fixed: 8, undone: 0, watchOn: true });
    expect(closing).toMatchObject({ kind: "closing", band: { title: RESULT.closingAll, lead: WATCH_ON.nextTime }, nothing: false });
    const ended = reduce(resolved, { type: "end_reached", at: AT, title: "x", body: null, groups: [], brief: null });
    expect(panelViewOf(PHASE_B, ended, READY_B, true, { fixed: 6, undone: 2, watchOn: false })).toMatchObject({ kind: "closing", band: { title: "6 fixed, 2 still open.", lead: END.nextTime }, fixed: 6, open: 2 });
    expect(panelViewOf(PHASE_B, ended, READY_B, true, { fixed: 0, undone: 2, watchOn: false }).band.title).toBe("Nothing fixed, 2 still open.");
    // Nothing fixed and nothing open (only panes ticked, every one routed or left alone): the band reads the controller's nothing line.
    expect(panelViewOf(PHASE_B, ended, READY_B, true, { fixed: 0, undone: 0, watchOn: false }).band.title).toBe(END.nothing);
  });

  it("nothing to fix: the title names the grade with no rows and no primary; no result card at all is the closing view", () => {
    const nothing = run([openedAction(PLAN, { resultSeed: { ...SEED, card: { ...SEED.card, ruleIds: [] }, recipe: { document: { ...SEED.recipe!.document, run: [], later: [], locked: [] }, ticked: [], tickedLater: [] } } })]);
    expect(panelViewOf(CHAT_PHASE, nothing, READY, true)).toMatchObject({ kind: "result", nothing: true, primary: null, rows: [], band: { title: RESULT.titleNone.replace("{grade}", GRADE), urgent: null } });
    expect(panelViewOf(CHAT_PHASE, run([openedAction(PLAN)]), READY, true)).toMatchObject({ kind: "closing", nothing: true });
  });

  it("sinceLine omits a zero part and the singular forms read as one", () => {
    expect(sinceLine(null)).toBeNull();
    expect(sinceLine({ fixed: [], appeared: [], unreadable: [] })).toBeNull();
    expect(sinceLine({ fixed: ["TL-MAC-002"] as never, appeared: [], unreadable: [] })).toBe("Since last time: 1 fixed.");
    expect(sinceLine({ fixed: [], appeared: ["TL-MAC-002", "TL-MAC-003"] as never, unreadable: [] })).toBe("Since last time: 2 new.");
  });
});

/* Stage 3 (DESIGN-HOME-V2 section 2): the working words, the record, the walk index, the noted rows and the closing rows. */
describe("the working, done and closing views", () => {
  const RUN = SEED_B.recipe!.document.run;
  const plan = fakeBatchPlan({ items: RUN.map((ruleId) => ({ ruleId, lines: [{ text: "x", privilege: "user" as const }], recheck: [], previous: null })) });
  const batch = (extra: Partial<Extract<ScanState, { kind: "ready" }>["fixing"] & { kind: "batch" }>) => ({ kind: "batch" as const, plan, phase: "running" as const, step: 1, of: 2, item: null, error: null, outcome: null, byRule: {}, ...extra });

  it("batchRows: every row pending before the machine reports; a running item marks the earlier ones done; the outcome and the verdict win", () => {
    expect(RUN).toEqual(["TL-MAC-013", "TL-MAC-032"]);
    expect(batchRows(RUN, null).map((r) => r.word)).toEqual(["pending", "pending"]);
    expect(batchRows(RUN, batch({})).map((r) => r.word)).toEqual(["pending", "pending"]);
    expect(batchRows(RUN, batch({ item: 1 })).map((r) => r.word)).toEqual(["done", "working"]);
    const outcome = { ok: false, error: null, items: [{ ruleId: RUN[0]!, status: "done" as const, error: null, step: null }, { ruleId: RUN[1]!, status: "failed" as const, error: "command_failed" as const, step: null }] };
    expect(batchRows(RUN, batch({ phase: "rechecking", item: 1, outcome })).map((r) => r.word)).toEqual(["done", "did_not_change"]);
    expect(batchRows(RUN, batch({ phase: "done", item: 1, outcome, byRule: { [RUN[0]!]: "still_failing" } })).map((r) => r.word)).toEqual(["did_not_change", "did_not_change"]);
    expect(batchRows(RUN, batch({})).every((r) => r.text.length > 0 && r.note === null)).toBe(true);
  });

  it("the working view counts the done rows, keeps the noted rows in plan order with their notes, and reads preparing until the machine reports", () => {
    const s0 = openedB();
    const id = resultId(s0);
    const working = reduce(s0, { type: "card_started", cardId: id });
    const order = PLAN_B.steps.flatMap((s) => (s.kind === "batch" ? s.ruleIds : s.kind === "fix" || s.kind === "show" ? [s.ruleId] : []));
    const w = panelViewOf(PHASE_B, working, { ...READY_B, fixing: batch({ item: 1 }) }, true, { fixed: 0, undone: 2, order, watchOn: false });
    expect(w.kind).toBe("working");
    if (w.kind !== "working") return;
    expect(w.rows.map((r) => r.word)).toEqual(["done", "working"]);
    expect(w.band.right).toMatchObject({ kind: "count", value: 1, of: 2, word: CHECKUP.doneWord });
    expect(w.band.bar).toEqual({ fraction: 0.5, shimmer: true });
    expect(w.preparing).toBe(false);
    expect(w.noted.map((r) => r.ruleId)).toEqual(order.filter((id) => SEED_B.recipe!.tickedLater.includes(id)));
    expect(w.noted.map((r) => r.note)).toEqual(["show", "show", "show", "show", "show", "show"]);
    expect(panelViewOf(PHASE_B, working, READY_B, true)).toMatchObject({ kind: "working", preparing: true, band: { right: { value: 0, of: 2 } } });
    const rows = resultRows(RUN.concat(SEED_B.recipe!.tickedLater), SEED_B.recipe!);
    // With no plan order the noted rows keep the list's severity order.
    expect(notedRows(rows, SEED_B.recipe!, []).map((r) => r.ruleId)).toEqual(rows.filter((r) => SEED_B.recipe!.tickedLater.includes(r.ruleId)).map((r) => r.ruleId));
  });

  it("the record keeps the batch rows first and each settled walk card's rows; the walk index counts the cards settled since the batch, plus the pane a failed row was routed to", () => {
    const s0 = openedB();
    const id = resultId(s0);
    const rows = RUN.map((ruleId, i) => ({ ruleId, ok: i !== 1, text: "" }));
    const resolved = reduce(reduce(s0, { type: "card_started", cardId: id }), { type: "card_result", at: AT, cardId: id, outcome: "fixed", line: "1 of 2 fixed.", rows });
    const card = resolved.messages.find((m) => m.kind === "card" && m.id === id)!;
    if (card.kind !== "card") return;
    expect(recordRowsOf(resolved).map((r) => [r.ruleId, r.word])).toEqual(rows.map((r) => [r.ruleId, r.ok ? "done" : "did_not_change"]));
    // 032 (the second batch row) has a pane, so its routed show step joins the walk's six.
    expect(walkIndexOf(resolved, card, card.recipe!)).toEqual({ i: 1, n: 7 });
    const landed = reduce(resolved, { type: "card_appended", at: AT, seed: { ...seedForStep(stepById(PLAN_B, "show:TL-MAC-026")), slot: "panel" } });
    const done = panelViewOf(PHASE_B, landed, READY_B, true, { fixed: 1, undone: 7, watchOn: false });
    expect(done).toMatchObject({ kind: "done", index: { i: 1, n: 7 }, band: { title: BATCH.doneOne, lead: BATCH.walkLead.replace("{n}", "7"), right: { kind: "count", value: 7, of: null, word: CHECKUP.leftWithYou } } });
    if (done.kind !== "done") return;
    expect(done.walk?.card.ruleId).toBe("TL-MAC-026");
    expect(done.record).toHaveLength(2);
    const settled = reduce(reduce(landed, { type: "card_started", cardId: landed.live! }), { type: "card_result", at: AT, cardId: landed.live!, outcome: "watch_passed", line: "Done.", rows: [] });
    expect(walkIndexOf(settled, card, card.recipe!)).toEqual({ i: 2, n: 7 });
    expect(recordRowsOf(settled).at(-1)).toMatchObject({ ruleId: "TL-MAC-026", word: "done" });
    const snoozed = reduce(reduce(landed, { type: "card_started", cardId: landed.live! }), { type: "card_result", at: AT, cardId: landed.live!, outcome: "snoozed", line: "OK.", rows: [] });
    expect(recordRowsOf(snoozed).at(-1)).toMatchObject({ ruleId: "TL-MAC-026", word: "still_open" });
    // A failed walk card stays in the slot, not in the record.
    const failed = reduce(reduce(landed, { type: "card_started", cardId: landed.live! }), { type: "card_result", at: AT, cardId: landed.live!, outcome: "did_not_change", line: "", rows: [], failure: { error: "command_failed", batch: false } });
    expect(panelViewOf(PHASE_B, failed, READY_B, true, { fixed: 1, undone: 7, watchOn: false })).toMatchObject({ kind: "done", walk: { state: "failed" } });
    expect(recordRowsOf(failed)).toHaveLength(2);
  });

  it("with only panes ticked the done band's title is the walk's lead; the closing view lists the still-open ids in severity order and none with nothing left", () => {
    const s0 = openedB();
    const id = resultId(s0);
    const unticked = RUN.reduce((s, ruleId) => reduce(s, { type: "recipe_toggled", cardId: id, ruleId }), s0);
    const checked = reduce(unticked, { type: "card_result", at: AT, cardId: id, outcome: "checked", line: "", rows: [] });
    const walking = reduce({ ...checked, walkFilter: ["TL-MAC-026"], walking: true }, { type: "card_appended", at: AT, seed: { ...seedForStep(stepById(PLAN_B, "show:TL-MAC-026")), slot: "panel" } });
    expect(panelViewOf(PHASE_B, walking, READY_B, true, { fixed: 0, undone: 9, watchOn: false })).toMatchObject({ kind: "done", band: { title: BATCH.walkTitle.replace("{n}", "6"), lead: BATCH.walkLead.replace("{n}", "6") }, record: [] });
    const ended = reduce(checked, { type: "end_reached", at: AT, title: "x", body: null, groups: [], brief: null });
    const closing = panelViewOf(CHAT_PHASE, ended, READY, true, { fixed: 6, undone: 2, openIds: ["TL-MAC-010", "TL-MAC-001", "TL-MAC-001"], watchOn: true });
    expect(closing).toMatchObject({ kind: "closing", band: { title: "6 fixed, 2 still open.", lead: WATCH_ON.nextTime }, nothing: false });
    if (closing.kind !== "closing") return;
    expect(closing.rows.map((r) => [r.ruleId, r.word])).toEqual([["TL-MAC-001", "still_open"], ["TL-MAC-010", "still_open"]]);
    expect(panelViewOf(CHAT_PHASE, run([openedAction(PLAN)]), READY, true, { fixed: 0, undone: 0, openIds: ["TL-MAC-001"], watchOn: false })).toMatchObject({ kind: "closing", nothing: true, rows: [] });
  });
});

/* DESIGN-TIERS 1.1 and 1.2: the free version's result, closing and set-aside views on the dev machine. */
describe("the free version's views", () => {
  const PLAN_F = planFor(false);
  const SEED_F = resultSeed(PLAN_F, allowedFor(PLAN_F, false), REPORT, false);
  const PHASE_F = { ...CHAT_PHASE, plan: PLAN_F } as const;
  const TALLY_F = tallyOf(PLAN_F, REPORT);

  it("the result draws the disk alone, counts 8, holds 7 for the count line and no hidden line", () => {
    const state = run([openedAction(PLAN_F, { resultSeed: SEED_F, licensed: false })]);
    const view = panelViewOf(PHASE_F, state, READY, false, { fixed: 0, undone: 1, watchOn: false, tally: TALLY_F });
    expect(view.kind).toBe("result");
    if (view.kind !== "result") return;
    expect(view.rows.map((r) => r.ruleId)).toEqual(["TL-MAC-001"]);
    expect(view.count).toBe(8);
    expect(view.lockedCount).toBe(7);
    expect(view.band.title).toBe(RESULT.title.replace("{n}", "8").replace("{grade}", GRADE));
    expect(view.band.urgent).toBe(RESULT.urgentOne);
    expect(view.primary).toBe(SHOW.button);
    expect(view.hiddenLine).toBeNull();
    expect(view.licensed).toBe(false);
    expect(view.checkMore).toBe(true);
  });

  it("the closing names the drawn items only and counts the rest", () => {
    const state = run([openedAction(PLAN_F, { resultSeed: SEED_F, licensed: false })]);
    const id = resultId(state);
    const checked = reduce(state, { type: "card_result", at: AT, cardId: id, outcome: "checked", line: "", rows: [] });
    const ended = reduce(checked, { type: "end_reached", at: AT, title: "x", body: null, groups: [], brief: null });
    const open = panelViewOf(PHASE_F, ended, READY, false, { fixed: 0, undone: 1, watchOn: false, tally: TALLY_F });
    expect(open).toMatchObject({ kind: "closing", band: { title: "Nothing fixed, 8 still open." }, lockedCount: 7, cardId: id });
    if (open.kind === "closing") expect(open.rows.map((r) => r.ruleId)).toEqual(["TL-MAC-001"]);
    const fixed = panelViewOf(PHASE_F, ended, READY, false, { fixed: 1, settledIds: ["TL-MAC-001"], undone: 0, watchOn: false, tally: TALLY_F });
    expect(fixed).toMatchObject({ kind: "closing", band: { title: "1 fixed, 7 still open." }, rows: [], lockedCount: 7 });
  });

  it("everything put off: the disk and 014 are rows, Do it now on the disk alone, eight in the count line, no hidden line", () => {
    const later = "2099-01-01T00:00:00.000Z";
    const memory = { ...EMPTY_GUIDED_MEMORY, snoozed: Object.fromEntries(["TL-MAC-001", "TL-MAC-002", "TL-MAC-003", "TL-MAC-010", "TL-MAC-011", "TL-MAC-022", "TL-MAC-026", "TL-MAC-032"].map((r) => [r, later])) };
    const plan = planFor(false, memory);
    const tally = tallyOf(plan, REPORT);
    const aside = asideRows(tally, REPORT, memory, NOW, false);
    expect(aside.map((r) => [r.ruleId, r.doNow, r.route])).toEqual([
      ["TL-MAC-001", true, null],
      ["TL-MAC-014", false, null],
    ]);
    const state = run([openedAction(plan, { resultSeed: resultSeed(plan, allowedFor(plan, false), REPORT, false), licensed: false })]);
    const view = panelViewOf({ ...CHAT_PHASE, plan }, state, READY, false, { fixed: 0, undone: 0, watchOn: false, tally, aside });
    expect(view).toMatchObject({ kind: "result", count: 0, asideLockedCount: 8, hiddenLine: null });
    if (view.kind === "result") expect(view.asideRows.map((r) => r.ruleId)).toEqual(["TL-MAC-001", "TL-MAC-014"]);
  });

  it("a chosen critical row carries the pane route, licensed or not", () => {
    const memory = { ...EMPTY_GUIDED_MEMORY, accepted: { "TL-MAC-001": NOW } };
    for (const licensed of [true, false]) {
      const tally = tallyOf(planFor(licensed, memory), REPORT);
      const row = asideRows(tally, REPORT, memory, NOW, licensed).find((r) => r.ruleId === "TL-MAC-001");
      expect(row).toMatchObject({ reason: "accepted", doNow: false, route: "pane", pane: "filevault" });
    }
  });
});

/* N8: the done band's counter counts down what is left with the person. */
describe("the done band counts down", () => {
  it("walking from 1 of 3 to 3 of 3 reads 3, 2, 1 left with you", () => {
    const panes = ["TL-MAC-026", "TL-MAC-001", "TL-MAC-010"] as const;
    const seed = { ...SEED, recipe: { ...SEED.recipe!, ticked: [], tickedLater: [...panes] } };
    let s = run([openedAction(PLAN, { resultSeed: seed })]);
    const id = resultId(s);
    s = reduce(s, { type: "card_result", at: AT, cardId: id, outcome: "checked", line: "", rows: [] });
    s = { ...s, walkFilter: [...panes], walking: true };
    const read: [number, string][] = [];
    for (const ruleId of panes) {
      s = reduce(s, { type: "card_appended", at: AT, seed: { ...seedForStep(stepById(PLAN, `show:${ruleId}`)), slot: "panel" } });
      const view = panelViewOf(CHAT_PHASE, s, READY, true, { fixed: 0, undone: 3, watchOn: false });
      if (view.kind !== "done" || view.band.right?.kind !== "count") throw new Error(view.kind);
      read.push([view.band.right.value, view.band.right.word]);
      const live = s.live as string;
      s = reduce(reduce(s, { type: "card_started", cardId: live }), { type: "card_result", at: AT, cardId: live, outcome: "watch_passed", line: "Done.", rows: [] });
    }
    expect(read).toEqual([
      [3, CHECKUP.leftWithYou],
      [2, CHECKUP.leftWithYou],
      [1, CHECKUP.leftWithYou],
    ]);
  });
});

/* DESIGN-SIMPLE section 2: the Full Disk Access line, mirrored off the bridge's permission state. */
describe("permissionLine", () => {
  it("null without the step; else ask, watching, reopen and granted with at most one way out", () => {
    expect(hasPermissionStep(PLAN)).toBe(true);
    expect(permissionLine(null, "not_granted")).toBeNull();
    expect(permissionLine({ ...PLAN, steps: PLAN.steps.filter((s) => s.kind !== "permission") }, "not_granted")).toBeNull();
    expect(permissionLine(PLAN, "not_granted")).toEqual({ kind: "ask", text: PERMISSION.line, wayOut: { label: PERMISSION.button, action: "permission" } });
    expect(permissionLine(PLAN, "not_determined")).toMatchObject({ kind: "ask" });
    expect(permissionLine(PLAN, "watching")).toEqual({ kind: "watching", text: `${PERMISSION.opened} ${PERMISSION.where}`, wayOut: null });
    expect(permissionLine(PLAN, "watching", false)).toEqual({ kind: "watching", text: `${PERMISSION.opened} ${DEV_BUILD_FDA_COPY}`, wayOut: null });
    expect(permissionLine(PLAN, "reopen_needed")).toEqual({ kind: "reopen", text: `${PERMISSION.nearly} ${PERMISSION.reopenBody}`, wayOut: { label: PERMISSION.reopen, action: "reopen" } });
    expect(permissionLine(PLAN, "granted")).toEqual({ kind: "granted", text: PERMISSION.granted, wayOut: null });
    for (const state of ["not_granted", "watching", "reopen_needed", "granted", "prompting"] as const) {
      const line = permissionLine(PLAN, state);
      expect(line, state).not.toBeNull();
      expect(line?.wayOut === null || typeof line?.wayOut.label === "string", state).toBe(true);
    }
  });
});

/* The home tells the truth (the owner's report of 2026-10-20): nothing left to fix while items are set aside. */
describe("panelViewOf: everything set aside", () => {
  const TO_FIX = ["TL-MAC-001", "TL-MAC-002", "TL-MAC-003", "TL-MAC-010", "TL-MAC-011", "TL-MAC-022", "TL-MAC-026", "TL-MAC-032"] as const;
  const memory = { ...EMPTY_GUIDED_MEMORY, snoozed: Object.fromEntries(TO_FIX.map((id) => [id, "2026-10-19T10:00:00.000Z"])) };
  const plan = planFor(true, memory);
  const tally = tallyOf(plan, REPORT);
  const aside = asideRows(tally, REPORT, memory, NOW);
  const phase = { ...CHAT_PHASE, plan } as const;
  const state = run([openedAction(plan, { resultSeed: resultSeed(plan, allowedFor(plan, true), REPORT, true), reading: READING })]);
  // The result card resolved and the end reached, so the panel shows the closing view.
  const endedOf = (): ChatState => {
    const id = resultId(state);
    const resolved = reduce(reduce(state, { type: "card_started", cardId: id }), { type: "card_result", at: AT, cardId: id, outcome: "fixed", line: "x", rows: [] });
    return reduce(resolved, { type: "end_reached", at: AT, title: "x", body: null, groups: [], brief: null });
  };

  it("the title counts what waits on the person with the grade, the critical item is still urgent, the calm word and icon go, the rows and the hidden line draw", () => {
    const view = panelViewOf(phase, state, READY, true, { fixed: 0, undone: 0, watchOn: false, tally, aside, unreadable: 0 });
    if (view.kind !== "result") throw new Error(view.kind);
    expect(view.count).toBe(0);
    expect(view.asideCount).toBe(10);
    expect(view.band.title).toBe(`Nothing for me to fix now. 10 wait on you. Your Mac: ${GRADE}.`);
    expect(view.band.urgent).toBe(RESULT.asideUrgent.replace("{headline}", "your disk is not locked"));
    expect(view.band.aside).toBe(RESULT.setAside.replace("{n}", "10"));
    expect(view.band.eyebrow).toMatchObject({ reading: READING, dropWord: true, dropIcon: true });
    expect(view.asideRows).toHaveLength(9);
    expect(view.hiddenLine).toBe(RESULT.hiddenOne);
    expect(view.unreadableLine).toBeNull();
  });

  it("the rows are not drawn while anything is left to fix; with no row at all the hidden line drops more; the unread line counts", () => {
    const view = panelViewOf(CHAT_PHASE, opened(), READY, true, { fixed: 0, undone: 0, watchOn: false, tally: tallyOf(PLAN, REPORT), aside, unreadable: 3 });
    if (view.kind !== "result") throw new Error(view.kind);
    expect(view.asideRows).toEqual([]);
    expect(view.hiddenLine).toBe(RESULT.hiddenOne);
    expect(view.unreadableLine).toBe("I couldn't check 3 things.");
    const onlyTechnical = { ...tally, setAside: { later: [], accepted: [], leftAlone: [], technical: ["TL-MAC-029" as const] } };
    const alone = panelViewOf(phase, state, READY, true, { fixed: 0, undone: 0, watchOn: false, tally: onlyTechnical, aside: [] });
    if (alone.kind !== "result") throw new Error(alone.kind);
    expect(alone.band.title).toBe(`Nothing for me to fix now. 1 waits on you. Your Mac: ${GRADE}.`);
    expect(alone.hiddenLine).toBe(RESULT.hiddenAloneOne);
    expect(alone.band.urgent).toBeNull();
  });

  it("the closing with only accepted or left-alone items counts what waits, never the nothing line", () => {
    const quiet = { ...tally, toFix: [], capHeldBy: [], setAside: { later: [], accepted: ["TL-MAC-003" as const], leftAlone: ["TL-MAC-010" as const, "TL-MAC-011" as const], technical: [] } };
    const ended = endedOf();
    for (const fixed of [0, 2]) {
      const view = panelViewOf(phase, ended, READY, true, { fixed, undone: 0, watchOn: false, tally: quiet });
      expect(view).toMatchObject({ kind: "closing", band: { title: "Nothing for me to fix now. 3 wait on you.", aside: RESULT.setAside.replace("{n}", "3") } });
    }
    const noCard = panelViewOf(CHAT_PHASE, run([openedAction(PLAN)]), READY, true, { fixed: 0, undone: 0, watchOn: false, tally: quiet });
    expect(noCard).toMatchObject({ kind: "closing", band: { title: `Nothing for me to fix now. 3 wait on you. Your Mac: ${GRADE}.` } });
  });

  it("the closing names a put-off critical item on an uncapped score and leaves it to heldBy on a capped one", () => {
    const putOff = { ...tally, toFix: [], capHeldBy: [], setAside: { later: ["TL-MAC-001" as const], accepted: [], leftAlone: [], technical: [] } };
    const ended = endedOf();
    const view = panelViewOf(phase, ended, READY, true, { fixed: 0, undone: 0, watchOn: false, tally: putOff });
    expect(view.kind).toBe("closing");
    expect(view.band.urgent).toBe("Still urgent: your disk is not locked.");
    expect(view.band.eyebrow).toMatchObject({ dropIcon: true });
    const capped = panelViewOf(phase, ended, READY, true, { fixed: 0, undone: 0, watchOn: false, tally: { ...putOff, capHeldBy: ["TL-MAC-001" as const] } });
    expect(capped.band.urgent).toBeNull();
  });

  it("the calm icon goes over a Poor or At risk grade with nothing set aside, and stays over a Good one", () => {
    const withReading = run([openedAction(PLAN, { resultSeed: SEED, reading: READING })]);
    const graded = (grade: "poor" | "at_risk" | "good"): ScanState => ({ ...READY, report: { ...REPORT, score: { ...REPORT.score, grade } } });
    for (const grade of ["poor", "at_risk"] as const) {
      const view = panelViewOf(CHAT_PHASE, withReading, graded(grade), true);
      expect(view.band.eyebrow).toMatchObject({ reading: READING, dropIcon: true });
    }
    expect(panelViewOf(CHAT_PHASE, withReading, graded("good"), true).band.eyebrow).toMatchObject({ reading: READING, dropIcon: false });
  });
});
