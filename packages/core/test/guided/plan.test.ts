import { describe, expect, it } from "vitest";
import type { RuleId } from "../../src/domain/finding";
import type { ScanReport } from "../../src/domain/report";
import { evaluate } from "../../src/engine/evaluate";
import { ALL_UNAVAILABLE } from "../../src/fixtures/all-unavailable";
import { BATCH_MACHINE } from "../../src/fixtures/batch-machine";
import { DEV_MACHINE } from "../../src/fixtures/dev-machine";
import { FILEVAULT_ON } from "../../src/fixtures/filevault-on";
import { HARDENED } from "../../src/fixtures/hardened";
import { EMPTY_GUIDED_MEMORY } from "../../src/guided/memory";
import { buildGuidedPlan, LEFT_ALONE } from "../../src/guided/plan";
import type { ExplainerProfile } from "../../src/ports/explainer-port";
import { MACOS_CATALOG } from "../../src/rules/macos/index";
import { ev } from "../../src/rules/helpers";
import { ctxFor, NOW } from "../helpers";

const PROFILE: ExplainerProfile = { role: "individual", technical: "low", handlesClientData: false, laptopLeavesHome: true };
const MEDIUM: ExplainerProfile = { ...PROFILE, technical: "medium" };
const DEV = evaluate(DEV_MACHINE, MACOS_CATALOG, ctxFor(DEV_MACHINE));
const HARD = evaluate(HARDENED, MACOS_CATALOG, ctxFor(HARDENED));
const UNAVAILABLE = evaluate(ALL_UNAVAILABLE, MACOS_CATALOG, ctxFor(ALL_UNAVAILABLE));
const LOCKED: RuleId[] = ["TL-MAC-002", "TL-MAC-003", "TL-MAC-010", "TL-MAC-011", "TL-MAC-022", "TL-MAC-026", "TL-MAC-032"];
const FILEVAULT = evaluate(FILEVAULT_ON, MACOS_CATALOG, ctxFor(FILEVAULT_ON));
const BATCH = evaluate(BATCH_MACHINE, MACOS_CATALOG, ctxFor(BATCH_MACHINE));

function gateFor(licensed: boolean) {
  return { licensed };
}



describe("buildGuidedPlan on dev-machine", () => {
  it("unlicensed: the critical disk as a show step, permission, paywall; every other item locked and hidden", () => {
    const plan = buildGuidedPlan(DEV, gateFor(false), PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    expect(plan.steps.map((s) => s.id)).toEqual(["show:TL-MAC-001", "permission:full_disk_access", "paywall"]);
    const paywall = plan.steps[2];
    expect(paywall?.kind === "paywall" && paywall.lockedRuleIds).toEqual(LOCKED);
    expect(plan.locked).toEqual(LOCKED);
    expect(plan.manual).toEqual([]);
    expect(plan.hidden).toEqual([...LOCKED.slice(0, 6), "TL-MAC-029", "TL-MAC-032"]);
    expect(plan.leftAlone).toEqual(["TL-MAC-014"]);
    expect(plan.worthALook).toEqual(["TL-MAC-017", "TL-MAC-023", "TL-MAC-025"]);
    expect(plan.technical).toEqual(["TL-MAC-029"]);
    expect(plan.later).toEqual([]);
    expect(plan.unreadable).toBe(1);
    expect(plan.reportId).toBe(DEV.reportId);
    const shows = plan.steps.filter((s) => s.kind === "show");
    expect(shows.map((s) => s.kind === "show" && s.restart)).toEqual([true]);
    const first = plan.steps[0];
    expect(first?.kind === "show" && [first.pane, first.watch, first.watchEvery]).toEqual(["filevault", ["diskEncryption"], 3000]);
  });

  it("unlicensed on filevault-on: no step for a rule, the same seven locked; licensed: hidden is empty and 011 is by hand", () => {
    const plan = buildGuidedPlan(FILEVAULT, gateFor(false), PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    expect(plan.steps.map((s) => s.id)).toEqual(["permission:full_disk_access", "paywall"]);
    expect(plan.locked).toEqual(LOCKED);
    const paid = buildGuidedPlan(DEV, gateFor(true), PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    expect(paid.hidden).toEqual([]);
    expect(paid.manual).toEqual(["TL-MAC-011"]);
  });

  it("licensed: the AirDrop fix, the panes with the share and the backup question, the restart shows, permission, no paywall", () => {
    const plan = buildGuidedPlan(DEV, gateFor(true), PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    expect(plan.steps.map((s) => s.id)).toEqual([
      "fix:TL-MAC-032",
      "show:TL-MAC-002",
      "show:TL-MAC-022",
      "show:TL-MAC-026",
      "show:TL-MAC-003",
      "show:TL-MAC-001",
      "show:TL-MAC-010",
      "permission:full_disk_access",
    ]);
    const airdrop = plan.steps[0];
    expect(airdrop?.kind === "fix" && [airdrop.choice, airdrop.passphrase]).toEqual([{ kind: "none" }, false]);
    const share = plan.steps[2];
    expect(share?.kind === "show" && share.pane).toBe("sharing");
    const backup = plan.steps[3];
    expect(backup?.kind === "show" && backup.question).toBe("backup_disk");
    const permission = plan.steps[7];
    expect(permission?.kind === "permission" && permission.unlocks).toEqual(["TL-MAC-028"]);
    expect(plan.locked).toEqual([]);
    expect(plan.manual).toEqual(["TL-MAC-011"]);
    expect(plan.technical).toEqual(["TL-MAC-029"]);
  });

  it("licensed on the batch machine: a batch of the screen saver and AirDrop, then the same panes", () => {
    const plan = buildGuidedPlan(BATCH, gateFor(true), PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    expect(plan.steps.map((s) => s.id)).toEqual([
      "batch",
      "show:TL-MAC-002",
      "show:TL-MAC-022",
      "show:TL-MAC-026",
      "show:TL-MAC-003",
      "show:TL-MAC-001",
      "show:TL-MAC-010",
      "permission:full_disk_access",
    ]);
    const batch = plan.steps[0];
    expect(batch?.kind === "batch" && batch.ruleIds).toEqual(["TL-MAC-013", "TL-MAC-032"]);
    expect(plan.manual).toEqual(["TL-MAC-011"]);
    expect(plan.technical).toEqual(["TL-MAC-029", "TL-MAC-030"]);
  });

  it("licensed, technical medium: one fix step per unprotected key after the AirDrop fix", () => {
    const plan = buildGuidedPlan(DEV, gateFor(true), MEDIUM, EMPTY_GUIDED_MEMORY, NOW);
    expect(plan.steps.slice(0, 3).map((s) => s.id)).toEqual([
      "fix:TL-MAC-032",
      "fix:TL-MAC-029:/Users/alice/.ssh/id_ed25519",
      "fix:TL-MAC-029:/Users/alice/.ssh/aws-eu-west-1.pem",
    ]);
    const key = plan.steps[1];
    expect(key?.kind === "fix" && [key.choice, key.passphrase]).toEqual([{ kind: "ssh_key", path: "/Users/alice/.ssh/id_ed25519" }, true]);
    expect(plan.technical).toEqual([]);
  });
});

describe("buildGuidedPlan on the other fixtures", () => {
  it("hardened: no steps, nothing to list", () => {
    const plan = buildGuidedPlan(HARD, gateFor(false), PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    expect(plan.steps).toEqual([]);
    expect([plan.leftAlone, plan.worthALook, plan.technical, plan.later, plan.locked]).toEqual([[], [], [], [], []]);
    expect(plan.unreadable).toBe(0);
  });

  it("all-unavailable: the permission step only, 36 unreadable", () => {
    const plan = buildGuidedPlan(UNAVAILABLE, gateFor(false), PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    expect(plan.steps.map((s) => s.id)).toEqual(["permission:full_disk_access"]);
    expect(plan.unreadable).toBe(36);
  });
});

describe("a failing login-item rule", () => {
  function reportWithNames(names: readonly string[]): ScanReport {
    return { ...HARD, results: HARD.results.map((result) => result.ruleId === "TL-MAC-025" ? {
      ...result,
      status: "fail",
      evidence: [ev.number("loginItemCount", "Apps", names.length, "count"), ...names.map((name) => ev.text("loginItemName", "App", name))],
    } : result) };
  }

  it("plans one named removal per app, without duplicate steps", () => {
    const plan = buildGuidedPlan(reportWithNames(["Slack", "Docker Desktop", "Slack"]), gateFor(true), PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    expect(plan.steps).toEqual([
      { id: "fix:TL-MAC-025:Slack", kind: "fix", ruleId: "TL-MAC-025", choice: { kind: "login_item", name: "Slack" }, passphrase: false },
      { id: "fix:TL-MAC-025:Docker Desktop", kind: "fix", ruleId: "TL-MAC-025", choice: { kind: "login_item", name: "Docker Desktop" }, passphrase: false },
    ]);
    expect(plan.manual).toEqual([]);
  });

  it.each([{ names: [] }, { names: [""] }, { names: ["Bad\nName"] }, { names: ["x".repeat(65)] }])("opens Login Items when there is no usable name: $names", ({ names }) => {
    const plan = buildGuidedPlan(reportWithNames(names), gateFor(true), PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    expect(plan.steps).toEqual([expect.objectContaining({ kind: "show", ruleId: "TL-MAC-025", pane: "login_items", watch: ["loginItems"], watchEvery: 3000 })]);
    expect(plan.manual).toEqual([]);
  });

  it("keeps a failing login item behind the licence gate in free mode", () => {
    const plan = buildGuidedPlan(reportWithNames(["Slack"]), gateFor(false), PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    expect(plan.steps).toEqual([{ id: "paywall", kind: "paywall", lockedRuleIds: ["TL-MAC-025"] }]);
    expect(plan.locked).toEqual(["TL-MAC-025"]);
  });

  it("does not use unrelated text or a path as a login-item choice", () => {
    const report = reportWithNames([]);
    const withOtherEvidence: ScanReport = { ...report, results: report.results.map((result) => result.ruleId === "TL-MAC-025" ? {
      ...result,
      evidence: [ev.text("other", "Other", "Slack"), { key: "privateKey", label: "Key", value: { kind: "path", value: "/Users/alice/.ssh/id" } }],
    } : result) };
    const plan = buildGuidedPlan(withOtherEvidence, gateFor(true), PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    expect(plan.steps).toEqual([expect.objectContaining({ kind: "show", ruleId: "TL-MAC-025", pane: "login_items" })]);
  });

  it("lists an in-app fix by hand when it has neither choice evidence nor a Settings pane", () => {
    const report: ScanReport = { ...HARD, results: HARD.results.map((result) => result.ruleId === "TL-MAC-029" ? { ...result, status: "fail", evidence: [] } : result) };
    const plan = buildGuidedPlan(report, gateFor(true), MEDIUM, EMPTY_GUIDED_MEMORY, NOW);
    expect(plan.steps).toEqual([]);
    expect(plan.manual).toEqual(["TL-MAC-029"]);
  });
});

describe("LEFT_ALONE and the reveal-only rules 035 and 036", () => {
  function failing(ruleId: RuleId): ScanReport {
    return { ...HARD, results: HARD.results.map((r) => (r.ruleId === ruleId ? { ...r, status: "fail", points: 4 } : r)) };
  }

  it("lists 035 and 036 beside the seven older ids", () => {
    expect(LEFT_ALONE).toEqual(["TL-MAC-005", "TL-MAC-014", "TL-MAC-017", "TL-MAC-018", "TL-MAC-024", "TL-MAC-028", "TL-MAC-031", "TL-MAC-035", "TL-MAC-036"]);
  });

  it("017 at review is only worth a look, and a failing 017 is never a step or a batch item", () => {
    const review = buildGuidedPlan(DEV, gateFor(true), PROFILE, EMPTY_GUIDED_MEMORY, NOW);
    expect(review.worthALook).toContain("TL-MAC-017");
    expect(JSON.stringify(review.steps)).not.toContain("TL-MAC-017");
    const report = failing("TL-MAC-017");
    for (const licensed of [true, false]) {
      const plan = buildGuidedPlan(report, gateFor(licensed), PROFILE, EMPTY_GUIDED_MEMORY, NOW);
      expect(plan.leftAlone, `${licensed}`).toEqual(["TL-MAC-017"]);
      expect(JSON.stringify(plan.steps), `${licensed}`).not.toContain("TL-MAC-017");
    }
  });

  it("a failing 035 or 036 lands in leftAlone and never becomes a step, licensed or not", () => {
    for (const ruleId of ["TL-MAC-035", "TL-MAC-036"] as const) {
      const report = failing(ruleId);
      for (const licensed of [true, false]) {
        const plan = buildGuidedPlan(report, gateFor(licensed), PROFILE, EMPTY_GUIDED_MEMORY, NOW);
        expect(plan.leftAlone, `${ruleId} ${licensed}`).toEqual([ruleId]);
        expect(plan.steps.map((s) => s.id), `${ruleId} ${licensed}`).toEqual([]);
        expect(plan.locked, `${ruleId} ${licensed}`).toEqual([]);
      }
    }
  });
});
