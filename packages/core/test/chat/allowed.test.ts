import { describe, expect, it } from "vitest";
import type { RuleId } from "../../src/domain/finding";
import type { ScanReport } from "../../src/domain/report";
import { evaluate } from "../../src/engine/evaluate";
import { BATCH_MACHINE } from "../../src/fixtures/batch-machine";
import { DEV_MACHINE } from "../../src/fixtures/dev-machine";
import { EMPTY_GUIDED_MEMORY, type GuidedMemory } from "../../src/guided/memory";
import { buildGuidedPlan, type GuidedGate, type GuidedPlan } from "../../src/guided/plan";
import type { ExplainerProfile } from "../../src/ports/explainer-port";
import { MACOS_CATALOG } from "../../src/rules/macos/index";
import { WATCH_AGENT_PORTS_READY, buildAllowed, cardsFromRelated, lockedFor, stillAllowed, toAllowedInput, type Allowed, type AllowedSource } from "../../src/chat/allowed";
import { ctxFor, NOW } from "../helpers";

const PROFILE: ExplainerProfile = { role: "individual", technical: "low", handlesClientData: false, laptopLeavesHome: true };
const DEV = evaluate(DEV_MACHINE, MACOS_CATALOG, ctxFor(DEV_MACHINE));
const BATCH = evaluate(BATCH_MACHINE, MACOS_CATALOG, ctxFor(BATCH_MACHINE));
const AT = "2026-10-10T09:00:00.000Z";
const WATCH_ITEMS = ["sig.persistence_new", "sig.persistence_in_temp_or_hidden"] as const;
const AGENT_KINDS = ["investigate", "close_watch", "remind_rule", "write_up", "what_if"] as const;

function gateFor(licensed: boolean): GuidedGate {
  return { licensed };
}

function sourceFor(licensed: boolean, memory: GuidedMemory = EMPTY_GUIDED_MEMORY, overrides: Partial<AllowedSource> = {}, report: ScanReport = DEV): AllowedSource {
  const gate = gateFor(licensed);
  const plan = buildGuidedPlan(report, gate, PROFILE, memory, NOW);
  return { plan, report, gate, scanReady: true, watchEnabled: true, memory, doneStepIds: [], watchItems: WATCH_ITEMS, ...overrides };
}

function undoneIds(plan: GuidedPlan, done: readonly string[] = []): RuleId[] {
  const out: RuleId[] = [];
  for (const step of plan.steps) {
    if (done.includes(step.id)) continue;
    if (step.kind === "batch") out.push(...step.ruleIds);
    if (step.kind === "fix" || step.kind === "show") out.push(step.ruleId);
  }
  return [...new Set(out)];
}

describe("buildAllowed on the licensed dev machine", () => {
  const source = sourceFor(true);
  const allowed = buildAllowed(source);
  // The batch machine, for the cases that need a batch step.
  const batchSource = sourceFor(true, EMPTY_GUIDED_MEMORY, {}, BATCH);
  const batched = buildAllowed(batchSource);

  it("fix, show and batch are subsets of the undone step ids; explain and snooze add the by-hand rules", () => {
    expect(allowed.fix).toEqual(["TL-MAC-032"]);
    expect(allowed.batch).toEqual([]);
    expect(allowed.show).toEqual(["TL-MAC-002", "TL-MAC-022", "TL-MAC-026", "TL-MAC-003", "TL-MAC-001", "TL-MAC-010"]);
    expect(batched.fix).toEqual([]);
    expect(batched.batch).toEqual(["TL-MAC-013", "TL-MAC-032"]);
    expect(batched.show).toEqual(allowed.show);
    for (const [src, out] of [[source, allowed], [batchSource, batched]] as const) {
      const undone = undoneIds(src.plan);
      expect(src.plan.manual).toEqual(["TL-MAC-011"]);
      expect(out.explain).toEqual([...undone, ...src.plan.manual]);
      for (const list of [out.fix, out.show, out.batch]) {
        for (const id of list) expect(undone).toContain(id);
      }
      for (const id of out.snooze) expect(out.explain).toContain(id);
    }
  });

  it("details is every rule id in the report; accepted and snoozed mirror the plan", () => {
    expect(allowed.details).toEqual(DEV.results.map((r) => r.ruleId));
    expect(allowed.accepted).toEqual(source.plan.accepted);
    expect(allowed.snoozed).toEqual(source.plan.later);
  });

  it("kinds holds every kind when the scan is ready and the watch is on, the two watch-agent kinds behind the constant", () => {
    const gated = WATCH_AGENT_PORTS_READY ? ["investigate", "close_watch"] : [];
    expect(allowed.kinds).toEqual([
      "fix_rule",
      "fix_batch",
      "fix_recipe",
      "show_where",
      "explain_rule",
      "open_details",
      "show_list",
      "rescan",
      "change_ai",
      "snooze_rule",
      "accept_rule",
      "open_watch",
      ...gated,
      "remind_rule",
      "write_up",
      "what_if",
    ]);
    for (const kind of ["remind_rule", "write_up", "what_if"]) expect(allowed.kinds).toContain(kind);
    expect(allowed.kinds.includes("investigate")).toBe(WATCH_AGENT_PORTS_READY);
    expect(allowed.kinds.includes("close_watch")).toBe(WATCH_AGENT_PORTS_READY);
    expect(allowed.investigate).toEqual(WATCH_AGENT_PORTS_READY ? [...WATCH_ITEMS] : []);
  });

  it("the constant is true now that the watch port exists; the second argument still reaches both branches", () => {
    expect(WATCH_AGENT_PORTS_READY).toBe(true);
    const ready = buildAllowed(source, true);
    // 2e: at 15 minutes the closer watch leaves kinds and investigate stays.
    const every15 = buildAllowed({ ...source, watchEveryMinutes: 15 }, true).kinds;
    expect(every15).not.toContain("close_watch");
    expect(every15).toContain("investigate");
    expect(buildAllowed({ ...source, watchEveryMinutes: 60 }, true).kinds).toContain("close_watch");
    expect(ready.kinds.slice(-5)).toEqual([...AGENT_KINDS]);
    expect(ready.investigate).toEqual([...WATCH_ITEMS]);
    expect(buildAllowed({ ...source, watchItems: [...WATCH_ITEMS, "sig.persistence_new"] }, true).investigate).toEqual([...WATCH_ITEMS]);
    const noWatch = buildAllowed({ ...source, watchEnabled: false }, true);
    expect(noWatch.kinds).not.toContain("investigate");
    expect(noWatch.kinds).not.toContain("close_watch");
    expect(noWatch.investigate).toEqual([]);
    const { watchItems, ...withoutItems } = source;
    void watchItems;
    const noItems = buildAllowed(withoutItems, true);
    expect(noItems.investigate).toEqual([]);
    expect(noItems.kinds).toContain("investigate");
    const closed = buildAllowed(source, false);
    expect(closed.kinds).not.toContain("investigate");
    expect(closed.investigate).toEqual([]);
  });

  it("remind is the snoozable undone ids plus plan.later minus accepted; whatIf is every failing rule in report order", () => {
    expect(allowed.remind).toEqual(allowed.snooze);
    expect(allowed.whatIf).toEqual(DEV.results.filter((r) => r.status === "fail").map((r) => r.ruleId));
    expect(allowed.whatIf).toContain("TL-MAC-001");
    expect(allowed.whatIf).toContain("TL-MAC-014");
    expect(allowed.whatIf).not.toContain("TL-MAC-004");
    const memory: GuidedMemory = {
      ...EMPTY_GUIDED_MEMORY,
      laterCount: { "TL-MAC-022": 3 },
      snoozed: { "TL-MAC-010": "2026-12-01T00:00:00.000Z" },
      accepted: { "TL-MAC-026": AT },
    };
    const out = buildAllowed(sourceFor(true, memory));
    expect(out.remind).not.toContain("TL-MAC-022");
    expect(out.remind).toContain("TL-MAC-010");
    expect(out.remind).not.toContain("TL-MAC-026");
    expect(out.whatIf).toContain("TL-MAC-026");
    expect(out.whatIf).toContain("TL-MAC-010");
  });

  it("a done step leaves every action list", () => {
    const done = buildAllowed({ ...batchSource, doneStepIds: ["batch", "show:TL-MAC-001"] });
    expect(done.batch).toEqual([]);
    expect(done.show).toEqual(["TL-MAC-002", "TL-MAC-022", "TL-MAC-026", "TL-MAC-003", "TL-MAC-010"]);
    expect(done.explain).not.toContain("TL-MAC-013");
    expect(done.explain).not.toContain("TL-MAC-032");
    expect(done.explain).not.toContain("TL-MAC-001");
    expect(done.snooze).not.toContain("TL-MAC-001");
    expect(done.accept).not.toContain("TL-MAC-001");
    expect(done.details).toContain("TL-MAC-001");
  });

  it("snooze drops ids with laterCount at 3; accept adds plan.later and drops memory.accepted", () => {
    const memory: GuidedMemory = {
      ...EMPTY_GUIDED_MEMORY,
      laterCount: { "TL-MAC-022": 3, "TL-MAC-001": 2 },
      snoozed: { "TL-MAC-010": "2026-12-01T00:00:00.000Z" },
      accepted: { "TL-MAC-026": AT },
    };
    const src = sourceFor(true, memory);
    const out = buildAllowed(src);
    expect(src.plan.later).toEqual(["TL-MAC-010"]);
    expect(src.plan.accepted).toEqual(["TL-MAC-026"]);
    expect(out.snooze).not.toContain("TL-MAC-022");
    expect(out.snooze).toContain("TL-MAC-001");
    expect(out.accept).toContain("TL-MAC-010");
    expect(out.accept).not.toContain("TL-MAC-026");
    for (const list of [out.fix, out.show, out.batch, out.explain, out.snooze]) {
      expect(list).not.toContain("TL-MAC-010");
      expect(list).not.toContain("TL-MAC-026");
      for (const id of src.plan.leftAlone) expect(list).not.toContain(id);
    }
  });

  it("fix, show and batch are empty and their kinds absent when the scan is not ready", () => {
    // The dev machine has a fix and the batch machine a batch, so each list has something to empty.
    for (const src of [source, batchSource]) {
      const out = buildAllowed({ ...src, scanReady: false });
      expect(out.fix).toEqual([]);
      expect(out.show).toEqual([]);
      expect(out.batch).toEqual([]);
      expect(out.explain).toEqual([...undoneIds(src.plan), ...src.plan.manual]);
      expect(out.kinds).not.toContain("fix_rule");
      expect(out.kinds).not.toContain("fix_batch");
      expect(out.kinds).not.toContain("fix_recipe");
      expect(out.kinds).not.toContain("show_where");
      expect(out.kinds).toContain("open_watch");
    }
  });

  it("an id whose rule passes in the held report leaves every action list, so a recipe run on some of the batch narrows allowed.batch without a plan rebuild", () => {
    // The batch is 013 and 032; after a recipe fixed 013 the recheck's report passes it and the plan is the old one.
    const fixed = new Set<RuleId>(["TL-MAC-013"]);
    const rechecked: ScanReport = { ...BATCH, results: BATCH.results.map((r) => (fixed.has(r.ruleId) ? { ...r, status: "pass", points: 0 } : r)) };
    const out = buildAllowed({ ...batchSource, report: rechecked });
    expect(batchSource.plan.steps.find((step) => step.kind === "batch")?.ruleIds).toEqual(["TL-MAC-013", "TL-MAC-032"]);
    expect(out.batch).toEqual(["TL-MAC-032"]);
    for (const list of [out.fix, out.show, out.explain, out.snooze, out.accept, out.remind]) {
      for (const id of fixed) expect(list).not.toContain(id);
    }
    expect(out.details).toContain("TL-MAC-013");
    expect(buildAllowed({ ...batchSource, report: { ...rechecked, results: rechecked.results.map((r) => (r.ruleId === "TL-MAC-032" ? { ...r, status: "pass", points: 0 } : r)) } }).batch).toEqual([]);
  });

  it("open_watch leaves kinds when the watch is off", () => {
    expect(buildAllowed({ ...source, watchEnabled: false }).kinds).not.toContain("open_watch");
  });

  it("toAllowedInput drops accepted and snoozed and nothing else, in the serialised key order", () => {
    expect(Object.keys(toAllowedInput(allowed))).toEqual(["fix", "batch", "show", "explain", "details", "snooze", "accept", "investigate", "remind", "whatIf", "kinds"]);
  });
});

describe("buildAllowed on the free dev machine (DESIGN-TIERS 2.5)", () => {
  const HIDDEN = ["TL-MAC-002", "TL-MAC-003", "TL-MAC-010", "TL-MAC-011", "TL-MAC-022", "TL-MAC-026", "TL-MAC-029", "TL-MAC-032"];

  it("offers no fix and no batch, shows the disk, and keeps every hidden id off details and what-if", () => {
    const allowed = buildAllowed(sourceFor(false));
    expect(allowed.fix).toEqual([]);
    expect(allowed.batch).toEqual([]);
    expect(allowed.show).toEqual(["TL-MAC-001"]);
    for (const id of HIDDEN) {
      expect(allowed.details).not.toContain(id);
      expect(allowed.whatIf).not.toContain(id);
      expect(allowed.explain).not.toContain(id);
    }
    expect(allowed.details).toContain("TL-MAC-001");
    expect(allowed.details).toContain("TL-MAC-014");
    expect(allowed.whatIf).toEqual(["TL-MAC-001", "TL-MAC-014"]);
  });

  it("with every to-fix item put off, no hidden id reaches accept, remind or snoozed", () => {
    const later = "2099-01-01T00:00:00.000Z";
    const memory: GuidedMemory = { ...EMPTY_GUIDED_MEMORY, snoozed: Object.fromEntries(["TL-MAC-001", ...HIDDEN].map((id) => [id, later])) };
    const allowed = buildAllowed(sourceFor(false, memory));
    for (const id of HIDDEN) {
      expect(allowed.accept).not.toContain(id);
      expect(allowed.remind).not.toContain(id);
      expect(allowed.snoozed).not.toContain(id);
    }
    expect(allowed.snoozed).toEqual(["TL-MAC-001"]);
    expect(allowed.remind).toContain("TL-MAC-001");
  });
});

describe("lockedFor", () => {
  it("is plan.hidden only for an unlicensed gate", () => {
    const free = sourceFor(false);
    expect(lockedFor(free.plan, free.gate)).toEqual(free.plan.hidden);
    expect(lockedFor(free.plan, free.gate)).toEqual(["TL-MAC-002", "TL-MAC-003", "TL-MAC-010", "TL-MAC-011", "TL-MAC-022", "TL-MAC-026", "TL-MAC-029", "TL-MAC-032"]);
    const paid = sourceFor(true);
    expect(lockedFor(paid.plan, paid.gate)).toEqual([]);
  });
});

describe("cardsFromRelated", () => {
  const base = buildAllowed(sourceFor(true));
  const allowed: Allowed = { ...base, accepted: ["TL-MAC-014"], snoozed: [] };

  it("prefers fix, then show, then details per id, at most three, in allowed order, accepted dropped", () => {
    // 032 fix, 001 show, 029 details only, 014 accepted, plus 010 and 026 shows: five candidates after the drop.
    const out = cardsFromRelated(["TL-MAC-029", "TL-MAC-014", "TL-MAC-001", "TL-MAC-032", "TL-MAC-010", "TL-MAC-026"], allowed);
    expect(out).toEqual([
      { kind: "fix_rule", ruleId: "TL-MAC-032" },
      { kind: "show_where", ruleId: "TL-MAC-026" },
      { kind: "show_where", ruleId: "TL-MAC-001" },
    ]);
    expect(cardsFromRelated(["TL-MAC-029", "TL-MAC-014"], allowed)).toEqual([{ kind: "open_details", ruleId: "TL-MAC-029" }]);
  });

  it("falls to details when the scan is not ready and ignores unknown ids", () => {
    const notReady = buildAllowed(sourceFor(true, EMPTY_GUIDED_MEMORY, { scanReady: false }));
    expect(cardsFromRelated(["TL-MAC-022", "TL-MAC-999" as RuleId], notReady)).toEqual([{ kind: "open_details", ruleId: "TL-MAC-022" }]);
    expect(cardsFromRelated([], allowed)).toEqual([]);
  });

});

describe("stillAllowed", () => {
  const allowed = buildAllowed(sourceFor(true));
  const batched = buildAllowed(sourceFor(true, EMPTY_GUIDED_MEMORY, {}, BATCH));

  it("checks the kind and the id's list", () => {
    expect(stillAllowed({ kind: "fix_rule", ruleId: "TL-MAC-032" }, allowed)).toBe(true);
    expect(stillAllowed({ kind: "fix_rule", ruleId: "TL-MAC-001" }, allowed)).toBe(false);
    expect(stillAllowed({ kind: "show_where", ruleId: "TL-MAC-001" }, allowed)).toBe(true);
    expect(stillAllowed({ kind: "fix_rule", ruleId: null }, allowed)).toBe(false);
    // The dev machine has no batch; the batch machine's is 013 and 032.
    expect(stillAllowed({ kind: "fix_batch", ruleId: null }, allowed)).toBe(false);
    expect(stillAllowed({ kind: "fix_batch", ruleId: null }, batched)).toBe(true);
    expect(stillAllowed({ kind: "fix_batch", ruleId: null }, { ...batched, batch: [] })).toBe(false);
    expect(stillAllowed({ kind: "rescan", ruleId: null }, allowed)).toBe(true);
  });

  it("a recipe stays allowed while one of its ids is in allowed.batch and not once every id left it", () => {
    const recipe = { kind: "fix_recipe", ruleId: null, ruleIds: ["TL-MAC-013", "TL-MAC-032"] } as const;
    expect(stillAllowed(recipe, batched)).toBe(true);
    expect(stillAllowed(recipe, { ...batched, batch: ["TL-MAC-030", "TL-MAC-032"] })).toBe(true);
    expect(stillAllowed(recipe, { ...batched, batch: ["TL-MAC-030"] })).toBe(false);
    expect(stillAllowed(recipe, { ...batched, batch: [] })).toBe(false);
    expect(stillAllowed({ kind: "fix_recipe", ruleId: null, ruleIds: [] }, batched)).toBe(false);
    expect(stillAllowed({ kind: "fix_recipe", ruleId: null, ruleIds: null }, batched)).toBe(false);
    expect(stillAllowed({ kind: "fix_recipe", ruleId: null }, batched)).toBe(false);
    // An id in allowed.fix alone does not hold a recipe, even beside a batch: the card's rows are allowed.batch.
    expect(stillAllowed({ kind: "fix_recipe", ruleId: null, ruleIds: ["TL-MAC-032"] }, { ...allowed, batch: ["TL-MAC-013"] })).toBe(false);
    expect(stillAllowed(recipe, { ...batched, kinds: batched.kinds.filter((k) => k !== "fix_recipe") })).toBe(false);
    expect(stillAllowed({ kind: "open_watch", ruleId: null }, { ...batched, kinds: batched.kinds.filter((k) => k !== "open_watch") })).toBe(false);
  });

  it("the agent kinds: remind and what_if by their lists, write_up by kinds, investigate by signal or details id, the gated two by kinds", () => {
    expect(stillAllowed({ kind: "remind_rule", ruleId: "TL-MAC-022", when: "tomorrow" }, allowed)).toBe(true);
    expect(stillAllowed({ kind: "remind_rule", ruleId: "TL-MAC-014", when: "tomorrow" }, allowed)).toBe(false);
    expect(stillAllowed({ kind: "what_if", ruleId: "TL-MAC-014" }, allowed)).toBe(true);
    expect(stillAllowed({ kind: "what_if", ruleId: "TL-MAC-004" }, allowed)).toBe(false);
    expect(stillAllowed({ kind: "write_up", ruleId: null }, allowed)).toBe(true);
    expect(stillAllowed({ kind: "write_up", ruleId: null }, { ...allowed, kinds: allowed.kinds.filter((k) => k !== "write_up") })).toBe(false);
    expect(stillAllowed({ kind: "close_watch", ruleId: null }, allowed)).toBe(WATCH_AGENT_PORTS_READY);
    expect(stillAllowed({ kind: "investigate", ruleId: null, signalId: "sig.persistence_new" }, allowed)).toBe(WATCH_AGENT_PORTS_READY);
    const ready = buildAllowed(sourceFor(true), true);
    expect(stillAllowed({ kind: "close_watch", ruleId: null }, ready)).toBe(true);
    expect(stillAllowed({ kind: "investigate", ruleId: null, signalId: "sig.persistence_new" }, ready)).toBe(true);
    expect(stillAllowed({ kind: "investigate", ruleId: null, signalId: "sig.listener_new_ports" }, ready)).toBe(false);
    expect(stillAllowed({ kind: "investigate", ruleId: "TL-MAC-004", signalId: null }, ready)).toBe(true);
    expect(stillAllowed({ kind: "investigate", ruleId: null, signalId: null }, ready)).toBe(false);
  });
});
