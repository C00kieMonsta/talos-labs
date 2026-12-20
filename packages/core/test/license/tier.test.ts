import { describe, expect, it } from "vitest";
import type { Finding } from "../../src/domain/finding";
import { evaluate } from "../../src/engine/evaluate";
import { FIXTURES } from "../../src/fixtures/index";
import { DEV_MACHINE } from "../../src/fixtures/dev-machine";
import { FRESH_INSTALL } from "../../src/fixtures/fresh-install";
import { HARDENED } from "../../src/fixtures/hardened";
import { LEFT_ALONE } from "../../src/guided/plan";
import { hiddenRuleIds, providerEntitled, shownInFull } from "../../src/license/tier";
import { MACOS_CATALOG } from "../../src/rules/macos/index";
import { ctxFor } from "../helpers";

const report = (state: typeof DEV_MACHINE) => evaluate(state, MACOS_CATALOG, ctxFor(state));
const finding = (over: Partial<Finding>): Pick<Finding, "ruleId" | "status" | "severity"> => ({ ruleId: "TL-MAC-002", status: "fail", severity: "high", ...over });

describe("shownInFull", () => {
  it("shows everything with a licence", () => {
    expect(shownInFull(finding({}), true)).toBe(true);
  });

  it("free: a failing critical or LEFT_ALONE rule in full, any other failing rule as a count, every other status in full", () => {
    expect(shownInFull(finding({ severity: "critical", ruleId: "TL-MAC-001" }), false)).toBe(true);
    expect(shownInFull(finding({ ruleId: "TL-MAC-035", severity: "medium" }), false)).toBe(true);
    expect(shownInFull(finding({}), false)).toBe(false);
    expect(shownInFull(finding({ status: "review" }), false)).toBe(true);
    expect(shownInFull(finding({ status: "unknown" }), false)).toBe(true);
  });
});

describe("hiddenRuleIds", () => {
  it("is empty with a licence", () => {
    expect(hiddenRuleIds(report(DEV_MACHINE), true)).toEqual([]);
  });

  it("lists the dev machine's and a fresh install's hidden rules in report order", () => {
    expect(hiddenRuleIds(report(DEV_MACHINE), false)).toEqual(["TL-MAC-002", "TL-MAC-003", "TL-MAC-010", "TL-MAC-011", "TL-MAC-022", "TL-MAC-026", "TL-MAC-029", "TL-MAC-032"]);
    expect(hiddenRuleIds(report(FRESH_INSTALL), false)).toEqual(["TL-MAC-002", "TL-MAC-003", "TL-MAC-026"]);
    expect(hiddenRuleIds(report(HARDENED), false)).toEqual([]);
  });

  it("never holds a critical, a LEFT_ALONE or a non-failing rule, on every fixture", () => {
    for (const [name, state] of Object.entries(FIXTURES)) {
      const r = report(state);
      for (const id of hiddenRuleIds(r, false)) {
        const f = r.findings.find((x) => x.ruleId === id);
        expect(f?.status, `${name} ${id}`).toBe("fail");
        expect(f?.severity, `${name} ${id}`).not.toBe("critical");
        expect(LEFT_ALONE.includes(id), `${name} ${id}`).toBe(false);
      }
    }
  });
});

describe("providerEntitled", () => {
  it("On this Mac needs no licence; every remote or developer provider needs one", () => {
    expect(providerEntitled("apple", false)).toBe(true);
    expect(providerEntitled("local_admin", false)).toBe(true);
    expect(providerEntitled("local_server", false)).toBe(true);
    for (const p of ["chatgpt", "claude_plan", "claude", "ollama"] as const) {
      expect(providerEntitled(p, false), p).toBe(false);
      expect(providerEntitled(p, true), p).toBe(true);
    }
  });
});
