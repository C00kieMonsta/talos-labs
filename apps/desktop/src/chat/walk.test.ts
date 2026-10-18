import { describe, expect, it } from "vitest";
import type { RuleId } from "@talos/core";
import { ACTIVITY } from "../guided/copy";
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
});
