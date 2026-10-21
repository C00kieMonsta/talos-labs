import { describe, expect, it } from "vitest";
import { BATCH_MACHINE, EMPTY_GUIDED_MEMORY, MACOS_CATALOG, buildAllowed, buildGuidedPlan, evaluate } from "@talos/core";
import { NOW, PROFILE, REPORT, allowedFor, planFor } from "../chat/testing";
import { BATCH, CHAT, RESULT, SHOW } from "../guided/copy";
import type { Tally } from "@talos/core";
import { asideLockedLineOf, asideUrgentOf, criticalAside, drawnCount, hiddenLineOf, laterRowIds, lockedLineOf, primaryLabel, resultRows, resultSeed, unreadableLineOf, urgentOf } from "./rows";

/* DESIGN-SIMPLE section 3, re-targeted on the panel: the result card's rows on the dev-machine fixture, licensed and free. */

function seedFor(licensed: boolean) {
  const plan = planFor(licensed);
  const allowed = allowedFor(plan, licensed);
  const seed = resultSeed(plan, allowed, REPORT, licensed);
  if (seed.recipe === undefined) throw new Error("no recipe");
  return { plan, allowed, seed, recipe: seed.recipe, rows: resultRows(seed.card.ruleIds, seed.recipe) };
}

describe("resultSeed and resultRows", () => {
  it("licensed: eight rows in severity then catalogue order; the panes note where, 032 a plain fix, 011 by hand with no tick; no batch on the dev machine", () => {
    const { seed, recipe, rows } = seedFor(true);
    expect(seed.card.kind).toBe("result");
    expect(seed.slot).toBe("panel");
    expect(rows.map((r) => r.ruleId)).toEqual(["TL-MAC-001", "TL-MAC-002", "TL-MAC-010", "TL-MAC-022", "TL-MAC-026", "TL-MAC-032", "TL-MAC-003", "TL-MAC-011"]);
    // No V1 fix needs the password: the former admin fixes are panes (docs/DESIGN-V1-NO-ADMIN.md).
    expect(rows.map((r) => r.note)).toEqual(["show", "show", "show", "show", "show", null, "show", "steps"]);
    expect(rows.map((r) => r.ticked)).toEqual([true, true, true, true, true, true, true, false]);
    expect(rows[0]?.severity).toBe("critical");
    expect(recipe.document.run).toEqual([]);
    expect(recipe.tickedLater).toEqual(["TL-MAC-002", "TL-MAC-022", "TL-MAC-026", "TL-MAC-003", "TL-MAC-001", "TL-MAC-010", "TL-MAC-032"]);
    // The permission step's ids are never a row.
    expect(laterRowIds(recipe.document)).not.toContain("TL-MAC-028");
    expect(seed.step).toBeNull();
    expect(drawnCount(seed.card.ruleIds, recipe)).toBe(8);
    expect(urgentOf(rows)).toBe(RESULT.urgent);
  });

  it("the batch machine: the screen lock and AirDrop run as one batch, the step narrowed to the run", () => {
    const report = evaluate(BATCH_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" });
    const plan = buildGuidedPlan(report, { licensed: true }, PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    const allowed = buildAllowed({ plan, report, gate: { licensed: true }, scanReady: true, watchEnabled: true, memory: EMPTY_GUIDED_MEMORY, doneStepIds: [] });
    const seed = resultSeed(plan, allowed, report, true);
    const recipe = seed.recipe!;
    expect(recipe.document.run).toEqual(["TL-MAC-013", "TL-MAC-032"]);
    expect(recipe.ticked).toEqual(recipe.document.run);
    expect(seed.step).toMatchObject({ kind: "batch", ruleIds: ["TL-MAC-013", "TL-MAC-032"] });
    expect(drawnCount(seed.card.ruleIds, recipe)).toBe(9);
  });

  it("free: the disk's row alone, ticked, with its pane note; the seven others are the document's locked ids, the count still eight", () => {
    const { seed, recipe, rows } = seedFor(false);
    expect(rows.map((r) => [r.ruleId, r.note, r.ticked])).toEqual([["TL-MAC-001", "show", true]]);
    expect(recipe.document.run).toEqual([]);
    expect(recipe.document.locked).toEqual(["TL-MAC-002", "TL-MAC-003", "TL-MAC-010", "TL-MAC-011", "TL-MAC-022", "TL-MAC-026", "TL-MAC-032"]);
    expect(recipe.tickedLater).toEqual(["TL-MAC-001"]);
    expect(seed.step).toBeNull();
    expect(drawnCount(seed.card.ruleIds, recipe)).toBe(8);
    expect(primaryLabel(rows)).toBe(SHOW.button);
    expect(urgentOf(rows)).toBe(RESULT.urgentOne);
  });

  it("the free count lines: the more form under a row, the alone form with none, the set-aside form, null with nothing hidden", () => {
    expect(lockedLineOf(7, false)).toBe("7 more things to fix in the full version.");
    expect(lockedLineOf(1, false)).toBe(CHAT.moreLockedOne);
    expect(lockedLineOf(7, true)).toBe("All 7 are in the full version.");
    expect(lockedLineOf(1, true)).toBe("It is in the full version.");
    expect(lockedLineOf(0, false)).toBeNull();
    expect(asideLockedLineOf(8, false)).toBe("8 more in the full version.");
    expect(asideLockedLineOf(1, false)).toBe("1 more in the full version.");
    expect(asideLockedLineOf(2, true)).toBe("All 2 are in the full version.");
    expect(asideLockedLineOf(0, true)).toBeNull();
  });

  it("a by-hand row has the steps note and no tick, and never counts toward the primary", () => {
    const { seed } = seedFor(true);
    const recipe = { ...seed.recipe!, document: { ...seed.recipe!.document, later: [...seed.recipe!.document.later.filter((l) => l.ruleId !== "TL-MAC-001"), { ruleId: "TL-MAC-001" as const, reason: "by_hand" as const }] }, tickedLater: seed.recipe!.tickedLater.filter((id) => id !== "TL-MAC-001") };
    const rows = resultRows(["TL-MAC-001"], recipe);
    expect(rows).toMatchObject([{ ruleId: "TL-MAC-001", note: "steps", ticked: false }]);
    expect(primaryLabel(rows)).toBeNull();
  });

  it("the primary reads Fix these for me with a run or a fix row ticked, Show me where with only pane rows, nothing with nothing", () => {
    const { rows } = seedFor(true);
    expect(primaryLabel(rows)).toBe(BATCH.button);
    const panesOnly = rows.map((r) => ({ ...r, ticked: r.note === "show" }));
    expect(primaryLabel(panesOnly)).toBe(SHOW.button);
    expect(primaryLabel(rows.map((r) => ({ ...r, ticked: false })))).toBeNull();
    // The plain AirDrop fix alone changes the Mac, so it reads the batch button.
    expect(primaryLabel(rows.map((r) => ({ ...r, ticked: r.ruleId === "TL-MAC-032" })))).toBe(BATCH.button);
    expect(urgentOf(rows.filter((r) => r.severity !== "critical"))).toBeNull();
    expect(urgentOf(rows.slice(0, 1))).toBe(RESULT.urgentOne);
  });

});

/* The home tells the truth (the owner's report of 2026-10-20): the set-aside helpers. */
describe("the set-aside helpers", () => {
  const tally = (capHeldBy: Tally["capHeldBy"] = []): Tally => ({
    toFix: [],
    setAside: { later: ["TL-MAC-002", "TL-MAC-001"], accepted: [], leftAlone: ["TL-MAC-014"], technical: ["TL-MAC-029"] },
    failing: ["TL-MAC-001", "TL-MAC-002", "TL-MAC-014", "TL-MAC-029"],
    capHeldBy,
    hidden: [],
  });

  it("criticalAside finds the set-aside critical item across every reason; none without a tally", () => {
    expect(criticalAside(tally())).toEqual(["TL-MAC-001"]);
    expect(criticalAside(null)).toEqual([]);
    expect(criticalAside({ ...tally(), setAside: { later: ["TL-MAC-002"], accepted: [], leftAlone: [], technical: [] } })).toEqual([]);
  });

  it("asideUrgentOf names it while the score is not capped, and leaves it to heldBy when it is", () => {
    expect(asideUrgentOf(tally())).toBe("Still urgent: your disk is not locked.");
    expect(asideUrgentOf(tally(["TL-MAC-001"]))).toBeNull();
    expect(asideUrgentOf(null)).toBeNull();
  });

  it("hiddenLineOf and unreadableLineOf read nothing at 0, the singular at 1, the count above", () => {
    expect(hiddenLineOf(0)).toBeNull();
    expect(hiddenLineOf(1)).toBe(RESULT.hiddenOne);
    expect(hiddenLineOf(2)).toBe("2 more are hidden for your level.");
    expect(hiddenLineOf(1, true)).toBe("1 is hidden for your level.");
    expect(hiddenLineOf(2, true)).toBe("2 are hidden for your level.");
    expect(unreadableLineOf(0)).toBeNull();
    expect(unreadableLineOf(1)).toBe("I couldn't check 1 thing.");
    expect(unreadableLineOf(3)).toBe("I couldn't check 3 things.");
  });
});
