import { afterEach, describe, expect, it } from "vitest";
import type { FixChoice, Rule, RuleId, SystemState } from "@talos/core";
import { DEV_MACHINE, HARDENED, MACOS_CATALOG, evaluate } from "@talos/core";
import { createDemoAdapters } from "./demo";
import { applyDemoFix, DEMO_FIX_EFFECTS } from "./demo-fix-effects";

const NOW = { now: "2026-10-15T10:00:00.000Z", os: "macos" } as const;

function statuses(state: SystemState): Map<RuleId, string> {
  return new Map(evaluate(state, MACOS_CATALOG, NOW).results.map((r) => [r.ruleId, r.status]));
}

const IN_APP: readonly Rule[] = MACOS_CATALOG.rules.filter((rule) => rule.fix.apply.kind === "in_app");

/** In-app rules that still take the hardened-section fallback: the orphan plist and login item fixes, whose choices were changing while this was written. */
const NO_EFFECT_YET: readonly RuleId[] = ["TL-MAC-024", "TL-MAC-025"];

/** Rules another fix moves by design. 018 reports port 445 once no share is open to Everyone (tl-mac-018.ts). */
const MOVES: Readonly<Partial<Record<RuleId, readonly RuleId[]>>> = { "TL-MAC-022": ["TL-MAC-018"] };

/** Every path a person could pick on the dev machine, one fix each: the shares open to Everyone, the keys without a passphrase. */
function choicesFor(rule: Rule): FixChoice[] {
  if (rule.fix.apply.kind !== "in_app") return [{ kind: "none" }];
  const { sections } = DEV_MACHINE;
  switch (rule.fix.apply.choice) {
    case "share":
      return sections.fileSharing.status === "ok"
        ? sections.fileSharing.data.shares.filter((s) => s.guestAccess).map((s) => ({ kind: "share", path: s.path }))
        : [];
    case "ssh_key":
      return sections.ssh.status === "ok"
        ? sections.ssh.data.keys.filter((k) => k.encrypted === false).map((k) => ({ kind: "ssh_key", path: k.path }))
        : [];
    default:
      return [{ kind: "none" }];
  }
}

afterEach(() => {
  delete window.__talosDemoCalls;
});

describe("a demo fix changes only what its catalogue row changes", () => {
  it("fixing TL-MAC-011 passes 011 and leaves the waiting update (010) failing", async () => {
    const adapters = createDemoAdapters({ fixture: "dev-machine", fixDelayMs: 0, collectDelayMs: 0 });
    const before = statuses(await adapters.systemState.collect());
    expect(before.get("TL-MAC-010")).toBe("fail");
    expect(before.get("TL-MAC-011")).toBe("fail");
    const plan = await adapters.fixes.preview("TL-MAC-011", { kind: "none" });
    expect(plan.recheck).toEqual(["updates"]);
    expect(await adapters.fixes.apply(plan.planId, {})).toEqual({ ok: true });
    const after = statuses(await adapters.systemState.collect());
    expect(after.get("TL-MAC-011")).toBe("pass");
    expect(after.get("TL-MAC-010")).toBe("fail");
    const updates = await adapters.systemState.collectSection("updates");
    expect(updates.status === "ok" && updates.data.pendingCount).toBe(1);
  });

  it("the same holds when 011 lands in a batch", async () => {
    const adapters = createDemoAdapters({ fixture: "dev-machine", fixDelayMs: 0, collectDelayMs: 0 });
    const plan = await adapters.fixes.previewBatch(["TL-MAC-002", "TL-MAC-011"]);
    expect((await adapters.fixes.applyBatch(plan.planId)).ok).toBe(true);
    const after = statuses(await adapters.systemState.collect());
    expect(after.get("TL-MAC-002")).toBe("pass");
    expect(after.get("TL-MAC-011")).toBe("pass");
    expect(after.get("TL-MAC-010")).toBe("fail");
  });

  it("every in-app rule has an effect that passes its rule and moves no other rule on the dev machine", () => {
    expect(IN_APP.length).toBeGreaterThan(0);
    const missing = IN_APP.filter((rule) => DEMO_FIX_EFFECTS[rule.id] === undefined).map((rule) => rule.id);
    expect(missing.filter((id) => !NO_EFFECT_YET.includes(id)), "in-app rules with no demo effect").toEqual([]);
    const base = statuses(DEV_MACHINE);
    for (const rule of IN_APP) {
      if (DEMO_FIX_EFFECTS[rule.id] === undefined) continue;
      const recheck = rule.fix.apply.kind === "in_app" ? rule.fix.apply.recheck : [];
      const sections = choicesFor(rule).reduce((s, choice) => applyDemoFix(s, { ruleId: rule.id, choice, recheck }), DEV_MACHINE.sections);
      const after = statuses({ ...DEV_MACHINE, sections });
      expect([after.get(rule.id), rule.id]).toEqual([base.get(rule.id) === "not_applicable" ? "not_applicable" : "pass", rule.id]);
      for (const [id, status] of base) {
        if (id === rule.id || MOVES[rule.id]?.includes(id)) continue;
        expect([id, after.get(id)], `fixing ${rule.id}`).toEqual([id, status]);
      }
    }
  });

  it("a per-key fix changes only the key it ran on", () => {
    const sections = applyDemoFix(DEV_MACHINE.sections, { ruleId: "TL-MAC-029", choice: { kind: "ssh_key", path: "/Users/alice/.ssh/id_ed25519" }, recheck: ["ssh"] });
    expect(sections.ssh.status === "ok" && sections.ssh.data.keys.map((k) => [k.path, k.encrypted])).toEqual([
      ["/Users/alice/.ssh/id_ed25519", true],
      ["/Users/alice/.ssh/aws-eu-west-1.pem", false],
    ]);
    expect(statuses({ ...DEV_MACHINE, sections }).get("TL-MAC-029")).toBe("fail");
  });

  it("a rule with no effect, or a section with no data, falls back to the hardened section", () => {
    const sections = applyDemoFix(DEV_MACHINE.sections, { ruleId: "TL-MAC-999", choice: { kind: "none" }, recheck: ["updates"] });
    expect(sections.updates).toBe(HARDENED.sections.updates);
    const unavailable = { ...DEV_MACHINE.sections, updates: { status: "unavailable", reason: "timeout", detail: null } } as const;
    expect(applyDemoFix(unavailable, { ruleId: "TL-MAC-011", choice: { kind: "none" }, recheck: ["updates"] }).updates).toBe(HARDENED.sections.updates);
  });
});
