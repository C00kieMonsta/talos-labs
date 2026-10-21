import { describe, expect, it } from "vitest";
import type { RuleId } from "../../src/domain/finding";
import { evaluate } from "../../src/engine/evaluate";
import { buildAllowed, type Allowed, type AllowedSource } from "../../src/chat/allowed";
import type { ChatIntent } from "../../src/chat/intents";
import { RECIPE_LIMITS, buildRecipe, type RecipeDocument } from "../../src/chat/recipe";
import { validateChat } from "../../src/explainer/validate";
import { DEV_MACHINE } from "../../src/fixtures/dev-machine";
import { EMPTY_GUIDED_MEMORY } from "../../src/guided/memory";
import { buildGuidedPlan, type GuidedGate, type GuidedPlan, type GuidedStep } from "../../src/guided/plan";
import { freeFixRuleIds } from "../../src/license/entitled";
import type { ExplainerProfile } from "../../src/ports/explainer-port";
import { MACOS_CATALOG } from "../../src/rules/macos/index";
import { ctxFor, NOW } from "../helpers";

// The technical profile keeps 029 as a fix step, so the plan carries a share (022), a passphrase (029), four panes and the permission step.
const PROFILE: ExplainerProfile = { role: "individual", technical: "high", handlesClientData: false, laptopLeavesHome: true };
const DEV = evaluate(DEV_MACHINE, MACOS_CATALOG, ctxFor(DEV_MACHINE));

function sourceFor(licensed: boolean, overrides: Partial<AllowedSource> = {}): AllowedSource {
  const gate: GuidedGate = { freeFixes: freeFixRuleIds(DEV), licensed };
  const plan = buildGuidedPlan(DEV, gate, PROFILE, EMPTY_GUIDED_MEMORY, NOW);
  return { plan, report: DEV, gate, scanReady: true, watchEnabled: true, memory: EMPTY_GUIDED_MEMORY, doneStepIds: [], ...overrides };
}

const LICENSED = sourceFor(true);
const ALLOWED = buildAllowed(LICENSED);
const INTENT: ChatIntent = { kind: "fix_recipe", ruleId: null, signalId: null, when: null, ruleIds: ["TL-MAC-003", "TL-MAC-022", "TL-MAC-002"] };
const MODEL = buildRecipe(LICENSED.plan, ALLOWED, DEV, INTENT);
const APP = buildRecipe(LICENSED.plan, ALLOWED, DEV, null);

describe("buildRecipe, one case per field of the recipe document (DESIGN-ITERATION-5 section 8)", () => {
  it("the plan under test: a batch of four, a share, two passphrase keys, three panes and the permission step", () => {
    expect(LICENSED.plan.steps.map((step) => step.id)).toEqual([
      "batch",
      "fix:TL-MAC-022:/Users/alice/Public",
      "fix:TL-MAC-029:/Users/alice/.ssh/id_ed25519",
      "fix:TL-MAC-029:/Users/alice/.ssh/aws-eu-west-1.pem",
      "show:TL-MAC-026",
      "show:TL-MAC-001",
      "show:TL-MAC-010",
      "permission:full_disk_access",
    ]);
    expect(ALLOWED.batch).toEqual(["TL-MAC-002", "TL-MAC-032", "TL-MAC-003", "TL-MAC-011"]);
  });

  it("version is 1", () => {
    expect(MODEL.version).toBe(1);
    expect(APP.version).toBe(1);
  });

  it("reportId equals report.reportId", () => {
    expect(MODEL.reportId).toBe(DEV.reportId);
    expect(buildRecipe(LICENSED.plan, ALLOWED, { reportId: "r-2" }, null).reportId).toBe("r-2");
  });

  it('source is "model" with an intent and "app" without', () => {
    expect(MODEL.source).toBe("model");
    expect(APP.source).toBe("app");
  });

  it("run is the intent's ids that are in allowed.batch, in the intent's order, deduped, at most 16; every batch id when the app composes", () => {
    expect(MODEL.run).toEqual(["TL-MAC-003", "TL-MAC-002"]);
    expect(APP.run).toEqual(["TL-MAC-002", "TL-MAC-032", "TL-MAC-003", "TL-MAC-011"]);
    for (const document of [MODEL, APP]) {
      for (const id of document.run) expect(ALLOWED.batch).toContain(id);
      expect(new Set(document.run).size).toBe(document.run.length);
    }
    const doubled: ChatIntent = { ...INTENT, ruleIds: ["TL-MAC-002", "TL-MAC-002", "TL-MAC-011"] };
    expect(buildRecipe(LICENSED.plan, ALLOWED, DEV, doubled).run).toEqual(["TL-MAC-002", "TL-MAC-011"]);
    expect(buildRecipe(LICENSED.plan, ALLOWED, DEV, { ...INTENT, ruleIds: ["TL-MAC-022"] }).run).toEqual([]);
    expect(buildRecipe(LICENSED.plan, ALLOWED, DEV, { ...INTENT, ruleIds: null }).run).toEqual([]);
    const ids = DEV.results.slice(0, 20).map((r) => r.ruleId);
    const wide: Allowed = { ...ALLOWED, batch: ids };
    expect(buildRecipe(LICENSED.plan, wide, DEV, { ...INTENT, ruleIds: ids }).run).toEqual(ids.slice(0, RECIPE_LIMITS.maxRun));
    expect(buildRecipe(LICENSED.plan, wide, DEV, null).run).toHaveLength(16);
  });

  it("run follows allowed.batch, not the intent: an id that left the list is not run", () => {
    const narrowed: Allowed = { ...ALLOWED, batch: ["TL-MAC-011"] };
    expect(buildRecipe(LICENSED.plan, narrowed, DEV, INTENT).run).toEqual([]);
    expect(buildRecipe(LICENSED.plan, narrowed, DEV, null).run).toEqual(["TL-MAC-011"]);
  });

  it("later carries needs_choice for 022, needs_passphrase for 029, settings_link for a show step and permission for the full-disk-access step, in plan order", () => {
    const expected = [
      { ruleId: "TL-MAC-022", reason: "needs_choice" },
      { ruleId: "TL-MAC-029", reason: "needs_passphrase" },
      { ruleId: "TL-MAC-029", reason: "needs_passphrase" },
      { ruleId: "TL-MAC-026", reason: "settings_link" },
      { ruleId: "TL-MAC-001", reason: "settings_link" },
      { ruleId: "TL-MAC-010", reason: "settings_link" },
      { ruleId: "TL-MAC-028", reason: "permission" },
    ];
    expect(MODEL.later).toEqual(expected);
    // The intent does not shape later: the app's recipe has the same list.
    expect(APP.later).toEqual(expected);
  });

  it("later follows the allow-lists: a done or passing step leaves it, and a choice-free fix step is never a later entry", () => {
    const done = buildAllowed(sourceFor(true, { doneStepIds: ["fix:TL-MAC-022:/Users/alice/Public", "show:TL-MAC-001"] }));
    const document = buildRecipe(LICENSED.plan, done, DEV, null);
    expect(document.later.map((entry) => entry.ruleId)).toEqual(["TL-MAC-029", "TL-MAC-029", "TL-MAC-026", "TL-MAC-010", "TL-MAC-028"]);
    const single: GuidedPlan = { ...LICENSED.plan, steps: [{ id: "fix:TL-MAC-011", kind: "fix", ruleId: "TL-MAC-011", choice: { kind: "none" }, passphrase: false }] };
    const singleAllowed = buildAllowed(sourceFor(true, { plan: single }));
    expect(singleAllowed.fix).toEqual(["TL-MAC-011"]);
    expect(buildRecipe(single, singleAllowed, DEV, null).later).toEqual([]);
  });

  it("later holds 32 entries at most", () => {
    const shows: GuidedStep[] = [];
    const ids: RuleId[] = [];
    for (let i = 0; i < 40; i += 1) {
      const ruleId = `TL-MAC-${String(i + 1).padStart(3, "0")}` as RuleId;
      ids.push(ruleId);
      shows.push({ id: `show:${ruleId}:${i}`, kind: "show", ruleId, pane: "security", watch: [], watchEvery: 3000, restart: false, question: null });
    }
    const plan: GuidedPlan = { ...LICENSED.plan, steps: shows };
    const allowed: Allowed = { ...ALLOWED, show: ids };
    const document = buildRecipe(plan, allowed, DEV, null);
    expect(document.later).toHaveLength(RECIPE_LIMITS.maxLater);
    expect(document.later).toHaveLength(32);
    expect(document.later[0]).toEqual({ ruleId: "TL-MAC-001", reason: "settings_link" });
  });

  it("locked equals plan.locked, at most 36", () => {
    expect(MODEL.locked).toEqual([]);
    const free = sourceFor(false);
    const freeAllowed = buildAllowed(free);
    expect(free.plan.locked.length).toBeGreaterThan(0);
    expect(buildRecipe(free.plan, freeAllowed, DEV, null).locked).toEqual(free.plan.locked);
    const every = DEV.results.map((r) => r.ruleId);
    expect(buildRecipe({ ...free.plan, locked: [...every, ...every] }, freeAllowed, DEV, null).locked).toHaveLength(RECIPE_LIMITS.maxLocked);
    expect(RECIPE_LIMITS.maxLocked).toBe(MACOS_CATALOG.rules.length);
  });

  it("the document has no key outside the six, in the schema's order", () => {
    expect(Object.keys(MODEL)).toEqual(["version", "reportId", "source", "run", "later", "locked"]);
    expect(Object.keys(APP)).toEqual(["version", "reportId", "source", "run", "later", "locked"]);
    for (const entry of MODEL.later) expect(Object.keys(entry)).toEqual(["ruleId", "reason"]);
  });

  it("round-trips a validated fix_recipe intent: the ids the validator kept are the ids the document runs", () => {
    const raw = { reply: "The firewall and updates first; the login item can wait.", relatedRuleIds: [], outsideScope: false, intents: [{ kind: "fix_recipe", ruleId: null, signalId: null, when: null, ruleIds: ["TL-MAC-002", "TL-MAC-999", "TL-MAC-011", "TL-MAC-022"] }] };
    const result = validateChat(raw, DEV, ALLOWED, []);
    expect(result.ok).toBe(true);
    const intent = result.ok ? result.value.intents[0] : undefined;
    expect(intent?.ruleIds).toEqual(["TL-MAC-002", "TL-MAC-011", "TL-MAC-022"]);
    const document: RecipeDocument = buildRecipe(LICENSED.plan, ALLOWED, DEV, intent ?? null);
    expect(document.source).toBe("model");
    expect(document.run).toEqual(["TL-MAC-002", "TL-MAC-011"]);
    expect(document.later[0]).toEqual({ ruleId: "TL-MAC-022", reason: "needs_choice" });
  });
});

describe("buildRecipe on the free dev machine (DESIGN-TIERS 2.5)", () => {
  it("runs nothing, lists the disk's pane and the permission, and holds the locked ids (029 too, for the technical profile)", () => {
    const free = sourceFor(false);
    const doc = buildRecipe(free.plan, buildAllowed(free), DEV, null);
    expect(doc.run).toEqual([]);
    expect(doc.later).toEqual([
      { ruleId: "TL-MAC-001", reason: "settings_link" },
      { ruleId: "TL-MAC-028", reason: "permission" },
    ]);
    expect(doc.locked).toEqual(["TL-MAC-002", "TL-MAC-003", "TL-MAC-010", "TL-MAC-011", "TL-MAC-022", "TL-MAC-026", "TL-MAC-029", "TL-MAC-032"]);
  });

  it("adds a by_hand entry for each manual rule the chat may explain", () => {
    const free = sourceFor(false);
    const plan: GuidedPlan = { ...free.plan, manual: ["TL-MAC-001"], steps: free.plan.steps.filter((s) => s.kind !== "show") };
    const doc = buildRecipe(plan, buildAllowed({ ...free, plan }), DEV, null);
    expect(doc.later).toContainEqual({ ruleId: "TL-MAC-001", reason: "by_hand" });
  });
});
