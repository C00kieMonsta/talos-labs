import { describe, expect, it } from "vitest";
import type { RuleId } from "@talos/core";
import { ACTIVITY, RECIPE } from "../guided/copy";
import { openWalkRow, syncWalk, visibleWalkRows, walkChecklist } from "./walk";
import { AT, openedAction, planFor, run, stepById } from "./testing";
import { seedForStep } from "./cards";
import { reduce } from "./reduce";

/* AGENT part B region: the "Do them all" checklist rows (docs/DESIGN-AGENT.md 2c). */
describe("the walk checklist", () => {
  const PLAN_L = planFor(true);
  it("a step put off with Do this later keeps its pending icon and tag but leaves the visible slots and the count", () => {
    const steps = PLAN_L.steps.filter((s) => s.kind !== "paywall");
    const checklist = walkChecklist(steps);
    const opened = run([openedAction(PLAN_L)]);
    const landed = reduce(opened, { type: "card_appended", at: AT, seed: seedForStep(stepById(PLAN_L, "show:TL-MAC-001")) });
    const snoozed = reduce(landed, { type: "card_result", at: AT, cardId: landed.live as string, outcome: "snoozed", line: "OK.", rows: [] });
    const synced = syncWalk(checklist, snoozed.messages);
    const row = synced.rows.find((r) => r.stepId === "show:TL-MAC-001");
    expect(row).toMatchObject({ icon: "pending", tag: ACTIVITY.rows.anotherDay });
    expect(openWalkRow(row!)).toBe(false);
    const visible = visibleWalkRows(synced);
    expect(visible.rows.some((r) => r.stepId === "show:TL-MAC-001")).toBe(false);
    expect(visible.rows.length + visible.more).toBe(synced.rows.filter(openWalkRow).length);
    expect(synced.done).toBe(0);
  });

  it("the live row says Waiting for you while idle and working once started, so no spinner stands without a word", () => {
    const steps = PLAN_L.steps.filter((s) => s.kind !== "paywall");
    const checklist = walkChecklist(steps);
    const opened = run([openedAction(PLAN_L)]);
    const live = opened.messages.find((m) => m.kind === "card" && m.live)!;
    const idle = syncWalk(checklist, opened.messages).rows.find((r) => r.stepId === (live.kind === "card" ? live.step?.id : ""));
    expect(idle).toMatchObject({ icon: "running", tag: ACTIVITY.rows.waitingForYou });
    const started = reduce(opened, { type: "card_started", cardId: live.id });
    const working = syncWalk(checklist, started.messages).rows.find((r) => r.stepId === idle?.stepId);
    expect(working).toMatchObject({ icon: "running", tag: ACTIVITY.words.working });
    for (const row of syncWalk(checklist, started.messages).rows) if (row.icon === "running") expect(row.tag).toBeDefined();
    expect(visibleWalkRows(syncWalk(checklist, started.messages)).rows.every((r) => r.icon !== "running" || r.tag !== undefined)).toBe(true);
  });
});

/* Iteration 5 section 8: a recipe's run and the narrowed batch after it share the step id "batch". */
describe("the walk checklist after a recipe", () => {
  const PLAN_L = planFor(true);
  it("a resolved recipe card over two ids followed by an idle batch card over the other two: the ran rows are done, the live card's rows wait, the rest pend", () => {
    const steps = PLAN_L.steps.filter((s) => s.kind !== "paywall");
    const checklist = walkChecklist(steps);
    const batch = stepById(PLAN_L, "batch");
    if (batch.kind !== "batch") throw new Error("no batch");
    const [a, b, c, d] = batch.ruleIds as [RuleId, RuleId, RuleId, RuleId];
    const opened = run([openedAction(PLAN_L)]);
    const recipe = reduce(opened, { type: "card_appended", at: AT, seed: { ...seedForStep({ ...batch, ruleIds: [a, c] }), card: { kind: "batch", ruleId: null, ruleIds: batch.ruleIds, severity: "high" } } });
    const started = reduce(recipe, { type: "card_started", cardId: recipe.live as string });
    const done = reduce(started, { type: "card_result", at: AT, cardId: recipe.live as string, outcome: "fixed", line: "Done. 2 things fixed.", rows: [{ ruleId: a, ok: true, text: "x" }, { ruleId: c, ok: true, text: "y" }] });
    const next = reduce(done, { type: "card_appended", at: AT, seed: seedForStep({ ...batch, ruleIds: [b, d] }) });
    const synced = syncWalk(checklist, next.messages);
    const icon = (id: RuleId) => synced.rows.find((r) => r.ruleId === id)?.icon;
    expect([icon(a), icon(c)]).toEqual(["ok", "ok"]);
    expect(synced.rows.find((r) => r.ruleId === b)).toMatchObject({ icon: "running", tag: ACTIVITY.rows.waitingForYou });
    expect(synced.rows.find((r) => r.ruleId === d)).toMatchObject({ icon: "running", tag: ACTIVITY.rows.waitingForYou });
    expect(synced.done).toBe(2);
    // Before the narrowed card lands, the unticked ids are pending, not read off the recipe's outcome.
    const between = syncWalk(checklist, done.messages);
    expect(between.rows.find((r) => r.ruleId === b)?.icon).toBe("pending");
    expect(between.done).toBe(2);
  });

  it("an idle recipe card folds its rows to one checklist row under its headline and its later ids out of the next two; the fold lifts once it runs", () => {
    const steps = PLAN_L.steps.filter((s) => s.kind !== "paywall");
    const checklist = walkChecklist(steps);
    const batch = stepById(PLAN_L, "batch");
    if (batch.kind !== "batch") throw new Error("no batch");
    const document = { version: 1 as const, reportId: PLAN_L.reportId, source: "app" as const, run: batch.ruleIds, later: [{ ruleId: "TL-MAC-022" as RuleId, reason: "needs_choice" as const }], locked: [] };
    const opened = run([openedAction(PLAN_L)]);
    const landed = reduce(opened, { type: "card_appended", at: AT, seed: { ...seedForStep(batch), recipe: { document, ticked: batch.ruleIds } } });
    const synced = syncWalk(checklist, landed.messages);
    expect(synced.rows.filter((r) => r.stepId === "batch").every((r) => r.folded === true && r.icon === "running")).toBe(true);
    expect(synced.rows.find((r) => r.ruleId === "TL-MAC-022")).toMatchObject({ icon: "pending", folded: true });
    const visible = visibleWalkRows(synced);
    expect(visible.rows.filter((r) => r.stepId === "batch")).toHaveLength(1);
    expect(visible.rows[0]).toMatchObject({ stepId: "batch", text: RECIPE.title, icon: "running", tag: ACTIVITY.rows.waitingForYou });
    expect(visible.rows.some((r) => r.ruleId === "TL-MAC-022")).toBe(false);
    expect(visible.rows).toHaveLength(3);
    expect(visible.rows.length + visible.more).toBe(synced.rows.filter(openWalkRow).length);
    const started = reduce(landed, { type: "card_started", cardId: landed.live as string });
    const working = syncWalk(checklist, started.messages);
    expect(working.rows.some((r) => r.folded === true)).toBe(false);
    expect(visibleWalkRows(working).rows.filter((r) => r.stepId === "batch")).toHaveLength(batch.ruleIds.length);
  });
});
