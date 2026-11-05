import { describe, expect, it } from "vitest";
import type { GuidedStep, RuleId } from "@talos/core";
import { convertedShowStep } from "@talos/core";
import { ACTIVITY, RECIPE } from "../guided/copy";
import { inWalk, nextWalkStep, openWalkRow, syncWalk, visibleWalkRows, walkChecklist } from "./walk";
import { AT, PROFILE, openedAction, planFor, planForBatch, run, stepById } from "./testing";
import { seedForStep } from "./cards";
import { reduce } from "./reduce";

/* AGENT part B region: the "Do them all" checklist rows (docs/design/DESIGN-AGENT.md 2c). */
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

/* Iteration 5 section 8: a recipe's run and the narrowed batch after it share the step id "batch". The batch machine has one. */
describe("the walk checklist after a recipe", () => {
  const PLAN_L = planForBatch(true);
  it("a resolved recipe card over one id followed by an idle batch card over the other: the ran row is done, the live card's row waits, the rest pend", () => {
    const steps = PLAN_L.steps.filter((s) => s.kind !== "paywall");
    const checklist = walkChecklist(steps);
    const batch = stepById(PLAN_L, "batch");
    if (batch.kind !== "batch") throw new Error("no batch");
    const [a, b] = batch.ruleIds as [RuleId, RuleId];
    const opened = run([openedAction(PLAN_L)]);
    const recipe = reduce(opened, { type: "card_appended", at: AT, seed: { ...seedForStep({ ...batch, ruleIds: [a] }), card: { kind: "batch", ruleId: null, ruleIds: batch.ruleIds, severity: "high" } } });
    const started = reduce(recipe, { type: "card_started", cardId: recipe.live as string });
    const done = reduce(started, { type: "card_result", at: AT, cardId: recipe.live as string, outcome: "fixed", line: "Done. 1 thing fixed.", rows: [{ ruleId: a, ok: true, text: "x" }] });
    const next = reduce(done, { type: "card_appended", at: AT, seed: seedForStep({ ...batch, ruleIds: [b] }) });
    const synced = syncWalk(checklist, next.messages);
    expect(synced.rows.find((r) => r.ruleId === a)?.icon).toBe("ok");
    expect(synced.rows.find((r) => r.ruleId === b)).toMatchObject({ icon: "running", tag: ACTIVITY.rows.waitingForYou });
    expect(synced.rows.filter((r) => r.stepId !== "batch").every((r) => r.icon === "pending")).toBe(true);
    expect(synced.done).toBe(1);
    // Before the narrowed card lands, the unticked id is pending, not read off the recipe's outcome.
    const between = syncWalk(checklist, done.messages);
    expect(between.rows.find((r) => r.ruleId === b)?.icon).toBe("pending");
    expect(between.done).toBe(1);
  });

  it("an idle recipe card folds its rows to one checklist row under its headline and its later ids out of the next two; the fold lifts once it runs", () => {
    // The technical profile keeps 029's passphrase steps in the plan: the one later entry the card asks about.
    const plan = planForBatch(true, undefined, { ...PROFILE, technical: "high" });
    const steps = plan.steps.filter((s) => s.kind !== "paywall");
    const checklist = walkChecklist(steps);
    const batch = stepById(plan, "batch");
    if (batch.kind !== "batch") throw new Error("no batch");
    const document = { version: 1 as const, reportId: plan.reportId, source: "app" as const, run: batch.ruleIds, later: [{ ruleId: "TL-MAC-029" as RuleId, reason: "needs_passphrase" as const }], locked: [] };
    const opened = run([openedAction(plan)]);
    const landed = reduce(opened, { type: "card_appended", at: AT, seed: { ...seedForStep(batch), recipe: { document, ticked: batch.ruleIds, tickedLater: [] } } });
    const synced = syncWalk(checklist, landed.messages);
    expect(synced.rows.filter((r) => r.stepId === "batch").every((r) => r.folded === true && r.icon === "running")).toBe(true);
    expect(synced.rows.filter((r) => r.ruleId === "TL-MAC-029")).toHaveLength(2);
    expect(synced.rows.filter((r) => r.ruleId === "TL-MAC-029").every((r) => r.icon === "pending" && r.folded === true)).toBe(true);
    const visible = visibleWalkRows(synced);
    expect(visible.rows.filter((r) => r.stepId === "batch")).toHaveLength(1);
    expect(visible.rows[0]).toMatchObject({ stepId: "batch", text: RECIPE.title, icon: "running", tag: ACTIVITY.rows.waitingForYou });
    expect(visible.rows.some((r) => r.ruleId === "TL-MAC-029")).toBe(false);
    expect(visible.rows).toHaveLength(3);
    expect(visible.rows.length + visible.more).toBe(synced.rows.filter(openWalkRow).length);
    const started = reduce(landed, { type: "card_started", cardId: landed.live as string });
    const working = syncWalk(checklist, started.messages);
    expect(working.rows.some((r) => r.folded === true)).toBe(false);
    expect(visibleWalkRows(working).rows.filter((r) => r.stepId === "batch")).toHaveLength(batch.ruleIds.length);
  });
});

/* WALK region (DESIGN-HOME-V2 section 2, stage 3): the panel's walk over the ticked noted rows, after the batch machine's batch. */
describe("the panel's walk", () => {
  const PLAN_L = planForBatch(true);
  const steps = PLAN_L.steps.filter((s) => s.kind !== "paywall");
  const ruleOf = (s: GuidedStep) => (s.kind === "fix" || s.kind === "show" ? s.ruleId : null);
  const never = () => false;
  const noted = steps.filter((s) => s.kind === "fix" || s.kind === "show").map((s) => s.ruleId);

  it("with no filter every step is inside; with one, only a step whose rules are all ticked, never the permission step or the batch's remainder", () => {
    const batch = stepById(PLAN_L, "batch");
    expect(steps.every((s) => inWalk(s, null, never))).toBe(true);
    expect(inWalk(batch, noted, never)).toBe(false);
    expect(inWalk(stepById(PLAN_L, "show:TL-MAC-001"), noted, never)).toBe(true);
    expect(inWalk(stepById(PLAN_L, "show:TL-MAC-001"), noted.filter((id) => id !== "TL-MAC-001"), never)).toBe(false);
    const permission = steps.find((s) => s.kind === "permission");
    if (permission !== undefined) expect(inWalk(permission, noted, never)).toBe(false);
    expect(inWalk(batch, [], (s) => s.id === "batch")).toBe(true);
  });

  it("runs the noted rows in plan order from the cursor, skips an unticked row, and ends with null once nothing is left inside the filter", () => {
    const order = steps.filter((s) => noted.includes(ruleOf(s) as never)).map((s) => s.id);
    const first = nextWalkStep(PLAN_L.steps, steps, noted, "batch", never);
    expect(first?.id).toBe(order[0]);
    const second = nextWalkStep(PLAN_L.steps, steps, noted, first!.id, never);
    expect(second?.id).toBe(order[1]);
    // The second row unticked: the walk goes from the first straight to the third.
    const skipped = noted.filter((id) => id !== ruleOf(second!));
    expect(nextWalkStep(PLAN_L.steps, steps, skipped, first!.id, never)?.id).toBe(order[2]);
    // A deferred step leaves undone, so the walk never offers it again; the last one wraps to nothing.
    const left = steps.filter((s) => s.id !== order[0] && s.id !== order[1] && s.id !== order[2]);
    expect(nextWalkStep(PLAN_L.steps, left, noted, order[2]!, never)?.id).toBe(order[3]);
    const last = order.at(-1)!;
    const onlyLast = steps.filter((s) => !order.slice(0, -1).includes(s.id));
    expect(nextWalkStep(PLAN_L.steps, onlyLast, noted, order.at(-2)!, never)?.id).toBe(last);
    expect(nextWalkStep(PLAN_L.steps, onlyLast.filter((s) => s.id !== last), noted, last, never)).toBeNull();
    expect(nextWalkStep(PLAN_L.steps, steps, [], "batch", never)).toBeNull();
  });

  it("a batch row that did not change and was routed to its pane is offered first, inside any filter, even an empty one", () => {
    const routed = (s: GuidedStep) => s.kind === "show" && s.ruleId === "TL-MAC-013";
    const show = convertedShowStep("TL-MAC-013")!;
    const withRouted = [...steps, show];
    expect(nextWalkStep([...PLAN_L.steps, show], withRouted, [], "batch", routed)?.id).toBe("show:TL-MAC-013");
    expect(nextWalkStep([...PLAN_L.steps, show], withRouted, noted, "batch", routed)?.id).toBe("show:TL-MAC-013");
    expect(nextWalkStep([...PLAN_L.steps, show], withRouted, null, "batch", routed)?.id).toBe("show:TL-MAC-013");
  });
});
