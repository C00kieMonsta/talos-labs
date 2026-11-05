import { describe, expect, it } from "vitest";
import { EMPTY_GUIDED_MEMORY, MACOS_CATALOG, UNSIGNED_BUILD, evaluate, tallyOf } from "@talos/core";
import type { GuidedMemory, RuleId } from "@talos/core";
import { NOW, REPORT, planFor } from "../chat/testing";
import { TALLY_COPY } from "../screens/SetAside";
import { asideRows, unreadableCount } from "./aside";

/* The home tells the truth (the owner's report of 2026-10-20): the set-aside rows and the unread count. */

const TO_FIX: readonly RuleId[] = ["TL-MAC-001", "TL-MAC-002", "TL-MAC-003", "TL-MAC-010", "TL-MAC-011", "TL-MAC-022", "TL-MAC-026", "TL-MAC-032"];
const ALL_PUT_OFF: GuidedMemory = { ...EMPTY_GUIDED_MEMORY, snoozed: Object.fromEntries(TO_FIX.map((id) => [id, "2026-10-19T10:00:00.000Z"])) };

describe("asideRows", () => {
  it("the owner's shape: nine rows, put off first with the disk first and its date, the left-alone row last, no row for tech users, Do it now on the put-off rows with a step, Show me how on the by-hand one", () => {
    const plan = planFor(true, ALL_PUT_OFF);
    const tally = tallyOf(plan, REPORT);
    expect(tally.toFix).toEqual([]);
    const rows = asideRows(tally, REPORT, ALL_PUT_OFF, NOW);
    expect(rows).toHaveLength(9);
    expect(rows[0]).toMatchObject({ ruleId: "TL-MAC-001", severity: "critical", reason: "later", doNow: true });
    expect(rows[0]?.note).toMatch(/^Put off until /);
    expect(rows[8]).toMatchObject({ ruleId: "TL-MAC-014", reason: "leftAlone", note: TALLY_COPY.reason.leftAlone, doNow: false });
    expect(rows.some((r) => r.ruleId === "TL-MAC-029")).toBe(false);
    // 011 is fixed by hand since V1 runs no admin command (docs/design/DESIGN-V1-NO-ADMIN.md): its put-off row offers the steps, not Do it now.
    expect(rows.filter((r) => r.doNow).map((r) => r.ruleId)).toHaveLength(7);
    expect(rows.find((r) => r.ruleId === "TL-MAC-011")).toMatchObject({ reason: "later", doNow: false, route: "steps" });
    expect(rows.every((r) => r.doNow === (r.reason === "later" && r.ruleId !== "TL-MAC-011"))).toBe(true);
  });
});

describe("unreadableCount", () => {
  it("0 on dev-machine while the permission line names the one unknown, 1 once it is granted, 3 on the unsigned build", () => {
    const plan = planFor(true);
    expect(unreadableCount(REPORT, plan, false)).toBe(0);
    expect(unreadableCount(REPORT, plan, true)).toBe(1);
    expect(unreadableCount(REPORT, null, false)).toBe(1);
    const unsigned = evaluate(UNSIGNED_BUILD, MACOS_CATALOG, { now: NOW, os: "macos" });
    expect(unreadableCount(unsigned, plan, false)).toBe(3);
  });
});
