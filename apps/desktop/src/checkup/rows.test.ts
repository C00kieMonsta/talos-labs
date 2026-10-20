import { describe, expect, it } from "vitest";
import { REPORT, allowedFor, planFor } from "../chat/testing";
import { BATCH, RESULT, SHOW } from "../guided/copy";
import { drawnCount, laterRowIds, needsPassword, primaryLabel, resultRows, resultSeed, urgentOf } from "./rows";

/* DESIGN-SIMPLE section 3, re-targeted on the panel: the result card's rows on the dev-machine fixture, licensed and free. */

function seedFor(licensed: boolean) {
  const plan = planFor(licensed);
  const allowed = allowedFor(plan, licensed);
  const seed = resultSeed(plan, allowed, REPORT, licensed);
  if (seed.recipe === undefined) throw new Error("no recipe");
  return { plan, allowed, seed, recipe: seed.recipe, rows: resultRows(seed.card.ruleIds, seed.recipe, licensed) };
}

describe("resultSeed and resultRows", () => {
  it("licensed: eight rows in severity then catalogue order, the notes on 001, 010, 026 and 022, every row ticked, the batch step narrowed to the run", () => {
    const { seed, recipe, rows } = seedFor(true);
    expect(seed.card.kind).toBe("result");
    expect(seed.slot).toBe("panel");
    expect(rows.map((r) => r.ruleId)).toEqual(["TL-MAC-001", "TL-MAC-002", "TL-MAC-010", "TL-MAC-022", "TL-MAC-026", "TL-MAC-032", "TL-MAC-003", "TL-MAC-011"]);
    expect(rows.map((r) => r.note)).toEqual(["show", null, "show", "choice", "show", null, null, null]);
    expect(rows.every((r) => r.ticked && !r.locked)).toBe(true);
    expect(rows[0]?.severity).toBe("critical");
    expect(recipe.document.run).toEqual(["TL-MAC-002", "TL-MAC-032", "TL-MAC-003", "TL-MAC-011"]);
    expect(recipe.ticked).toEqual(recipe.document.run);
    expect(recipe.tickedLater).toEqual(["TL-MAC-022", "TL-MAC-026", "TL-MAC-001", "TL-MAC-010"]);
    // The permission step's ids are never a row.
    expect(laterRowIds(recipe.document)).not.toContain("TL-MAC-028");
    expect(seed.step).toMatchObject({ kind: "batch", ruleIds: recipe.document.run });
    expect(drawnCount(seed.card.ruleIds, recipe, true)).toBe(8);
    expect(urgentOf(rows)).toBe(RESULT.urgent);
  });

  it("free: the three free rows ticked first (the lone firewall fix as a plain row), five locked rows after them with no note, the count still eight", () => {
    const { seed, recipe, rows } = seedFor(false);
    expect(rows.map((r) => [r.ruleId, r.locked])).toEqual([
      ["TL-MAC-001", false],
      ["TL-MAC-002", false],
      ["TL-MAC-010", false],
      ["TL-MAC-022", true],
      ["TL-MAC-026", true],
      ["TL-MAC-032", true],
      ["TL-MAC-003", true],
      ["TL-MAC-011", true],
    ]);
    expect(rows.filter((r) => r.ticked)).toHaveLength(3);
    expect(rows.filter((r) => r.locked).every((r) => r.note === null && !r.ticked)).toBe(true);
    expect(recipe.document.run).toEqual([]);
    expect(recipe.tickedLater).toEqual(["TL-MAC-001", "TL-MAC-010", "TL-MAC-002"]);
    expect(seed.step).toBeNull();
    expect(drawnCount(seed.card.ruleIds, recipe, false)).toBe(8);
    // Licensed, the same document draws no lock.
    expect(resultRows(seed.card.ruleIds, recipe, true)).toHaveLength(3);
  });

  it("the primary reads Fix these for me with a run or a fix row ticked, Show me where with only pane rows, nothing with nothing", () => {
    const { rows } = seedFor(true);
    expect(primaryLabel(rows)).toBe(BATCH.button);
    const panesOnly = rows.map((r) => ({ ...r, ticked: r.note === "show" }));
    expect(primaryLabel(panesOnly)).toBe(SHOW.button);
    expect(primaryLabel(rows.map((r) => ({ ...r, ticked: false })))).toBeNull();
    // A ticked choice row alone is a Mac-changing step, so it reads the batch button.
    expect(primaryLabel(rows.map((r) => ({ ...r, ticked: r.note === "choice" })))).toBe(BATCH.button);
    expect(urgentOf(rows.filter((r) => r.severity !== "critical"))).toBeNull();
    expect(urgentOf(rows.slice(0, 1))).toBe(RESULT.urgentOne);
  });

  it("needsPassword follows the catalogue over the ticked rows and never asks with nothing ticked", () => {
    const { recipe } = seedFor(true);
    expect(needsPassword(REPORT, recipe.ticked)).toBe(true);
    expect(needsPassword(REPORT, [])).toBe(false);
    expect(needsPassword(null, ["TL-MAC-002"])).toBe(true);
  });
});
