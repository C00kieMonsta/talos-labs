import { describe, expect, it } from "vitest";
import type { ActivityEvent, ActivityState } from "@talos/core";
import { EMPTY_ACTIVITY, activityLabel, reduceActivity, rowsFor } from "@talos/core";
import { fakeBatchPlan, fakePlan } from "../app/testing";
import type { FixingState } from "../scan/machine";
import { ACTIVITY_STRINGS } from "./ActivityList";
import { activityWord } from "./activityWord";
import { fixEvents } from "./fixActivity";

const CARD = "TL-MAC-002";

function lines(rows: readonly ActivityEvent[]): string[] {
  return rows.map((r) => `${activityLabel(r, ACTIVITY_STRINGS)} · ${activityWord(r)}`);
}

/** Folds each phase through the reducer, asserting at most one running row after every step. */
function walk(phases: readonly (FixingState | null)[], preparingFirst = true): string[][] {
  let state: ActivityState = EMPTY_ACTIVITY;
  const seen: string[][] = [];
  const steps: { fixing: FixingState | null; preparing: boolean }[] = [];
  if (preparingFirst) steps.push({ fixing: null, preparing: true });
  for (const fixing of phases) steps.push({ fixing, preparing: false });
  steps.forEach(({ fixing, preparing }, i) => {
    for (const event of fixEvents({ cardId: CARD, fixing, preparing, now: 1000 + i })) state = reduceActivity(state, event);
    const rows = rowsFor(state, CARD);
    expect(rows.filter((r) => r.status === "running").length).toBeLessThanOrEqual(1);
    seen.push(lines(rows));
  });
  return seen;
}

const airdrop = fakePlan({ ruleId: "TL-MAC-032" });
const screenLock = fakePlan({ ruleId: "TL-MAC-013", lines: [{ text: "a", privilege: "user" }, { text: "b", privilege: "user" }] });

function single(plan = airdrop, phase: FixingState["phase"], extra: Partial<Extract<FixingState, { kind: "single" }>> = {}): FixingState {
  return { kind: "single", plan, phase, step: 1, of: plan.lines.length, error: null, result: null, ...extra };
}

describe("fixEvents, single", () => {
  it("an in-app fix: preparing, the verb row, checking, then done", () => {
    const seen = walk([single(airdrop, "confirm"), single(airdrop, "running"), single(airdrop, "rechecking"), single(airdrop, "done", { result: "pass" })]);
    expect(seen[0]).toEqual(["Getting ready · working"]);
    expect(seen[1]).toEqual(["Getting ready · working"]);
    expect(seen[2]).toEqual(["Getting ready · done", "Turning it off · 1 of 1"]);
    expect(seen[3]).toEqual(["Getting ready · done", "Turning it off · done", "Checking it worked · working"]);
    expect(seen[4]).toEqual(["Getting ready · done", "Turning it off · done", "Checking it worked · done"]);
  });

  it("a fix with two lines counts its steps", () => {
    const seen = walk([single(screenLock, "running", { step: 1, of: 2 }), single(screenLock, "running", { step: 2, of: 2 })]);
    expect(seen[1]).toEqual(["Getting ready · done", "Locking it sooner · 1 of 2"]);
    expect(seen[2]).toEqual(["Getting ready · done", "Locking it sooner · 2 of 2"]);
  });

  it("still_failing ends the recheck row failed; command_failed marks the verb row and leaves no recheck row", () => {
    const failing = walk([single(airdrop, "rechecking"), single(airdrop, "done", { result: "still_failing" })]);
    expect(failing[2]?.at(-1)).toBe("Checking it worked · not changed yet");
    const broken = walk([single(airdrop, "running"), single(airdrop, "failed", { error: "command_failed" })]);
    expect(broken[2]).toEqual(["Getting ready · done", "Turning it off · did not change"]);
    const expired = walk([single(airdrop, "failed", { error: "plan_expired" })]);
    expect(expired[1]).toEqual(["Getting ready · did not change"]);
  });
});

describe("fixEvents, batch", () => {
  const plan = fakeBatchPlan({
    items: [
      { ruleId: "TL-MAC-013", lines: [{ text: "a", privilege: "user" }], recheck: ["screenLock"], previous: null },
      { ruleId: "TL-MAC-032", lines: [{ text: "b", privilege: "user" }], recheck: ["remoteAccess"], previous: null },
    ],
  });
  function batch(phase: FixingState["phase"], extra: Partial<Extract<FixingState, { kind: "batch" }>> = {}): FixingState {
    return { kind: "batch", plan, phase, step: 1, of: 2, item: null, error: null, outcome: null, byRule: {}, ...extra };
  }

  it("walks preparing, each item in turn and the recheck", () => {
    const seen = walk([batch("confirm"), batch("running"), batch("running", { step: 1, of: 1, item: 0 }), batch("running", { step: 1, of: 1, item: 1 }), batch("rechecking", { item: 1 }), batch("done", { item: 1 })]);
    expect(seen[2]).toEqual(["Getting ready · working"]);
    expect(seen[3]).toEqual(["Getting ready · done", "Locking it sooner · 1 of 1"]);
    expect(seen[4]).toEqual(["Getting ready · done", "Locking it sooner · done", "Turning it off · 1 of 1"]);
    expect(seen[5]).toEqual(["Getting ready · done", "Locking it sooner · done", "Turning it off · done", "Checking it worked · working"]);
    expect(seen[6]?.at(-1)).toBe("Checking it worked · done");
  });

  it("a cancelled run stops the running item; a partial batch still rechecks", () => {
    const stopped = walk([batch("running", { step: 1, of: 1, item: 0 }), batch("failed", { item: 0, error: "cancelled" })]);
    expect(stopped[2]).toEqual(["Getting ready · done", "Locking it sooner · stopped"]);
    const outcome = { ok: false as const, items: [{ ruleId: "TL-MAC-032" as const, status: "failed" as const, error: "command_failed" as const, step: 0 }], error: null };
    const partial = walk([batch("running", { step: 1, of: 1, item: 1 }), batch("failed", { item: 1, error: null, outcome })]);
    expect(partial[2]).toEqual(["Getting ready · done", "Locking it sooner · done", "Turning it off · did not change", "Checking it worked · done"]);
  });

  it("a failed item reads did not change during the recheck once the outcome rides along", () => {
    const outcome = { ok: false as const, items: [{ ruleId: "TL-MAC-032" as const, status: "failed" as const, error: "command_failed" as const, step: 0 }], error: null };
    const seen = walk([batch("running", { step: 1, of: 1, item: 1 }), batch("rechecking", { item: 1, outcome })]);
    expect(seen[2]).toEqual(["Getting ready · done", "Locking it sooner · done", "Turning it off · did not change", "Checking it worked · working"]);
  });

  it("the recheck row fails when no item passed, from the verdicts", () => {
    const all = (verdict: "still_failing" | "unreadable" | "pass") => ({ "TL-MAC-013": verdict, "TL-MAC-032": verdict });
    const failing = walk([batch("rechecking", { item: 1 }), batch("done", { item: 1, byRule: all("still_failing") })]);
    expect(failing[2]?.at(-1)).toBe("Checking it worked · not changed yet");
    const unreadable = walk([batch("rechecking", { item: 1 }), batch("done", { item: 1, byRule: all("unreadable") })]);
    expect(unreadable[2]?.at(-1)).toBe("Checking it worked · couldn't check");
    const mixed = walk([batch("rechecking", { item: 1 }), batch("done", { item: 1, byRule: { ...all("still_failing"), "TL-MAC-032": "pass" } })]);
    expect(mixed[2]?.at(-1)).toBe("Checking it worked · done");
  });

  it("keeps the preparing row working until the first item reports", () => {
    const one = fakeBatchPlan({ items: [{ ruleId: "TL-MAC-013", lines: [{ text: "d", privilege: "user" }], recheck: ["screenLock"], previous: null }] });
    const base = { kind: "batch" as const, plan: one, phase: "running" as const, step: 1, of: 1, item: null, error: null, outcome: null, byRule: {} };
    const seen = walk([base, { ...base, item: 0 }]);
    expect(seen[1]).toEqual(["Getting ready · working"]);
    expect(seen[2]).toEqual(["Getting ready · done", "Locking it sooner · 1 of 1"]);
  });
});
