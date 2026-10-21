import type { RuleId, RuleResult, SettingsPane } from "../domain/finding";
import type { ScanReport } from "../domain/report";
import type { Rule } from "../domain/rule";
import type { SectionKey } from "../domain/system-state";
import { hiddenRuleIds } from "../license/tier";
import type { ExplainerProfile } from "../ports/explainer-port";
import type { FixChoice } from "../ports/fix-port";
import { MACOS_CATALOG } from "../rules/macos/index";
import type { GuidedMemory } from "./memory";

/** Poll interval for a show step converted from a failed in-app fix. */
export const WATCH_EVERY_MS = 3000;

/** Never a step; listed under "Things I left alone" when failing. */
export const LEFT_ALONE: readonly RuleId[] = ["TL-MAC-005", "TL-MAC-014", "TL-MAC-017", "TL-MAC-018", "TL-MAC-024", "TL-MAC-028", "TL-MAC-031", "TL-MAC-035", "TL-MAC-036"];

/** The "Do this later" count at which the step asks whether to stop; "No, keep asking" resets it. */
export const LATER_ASK_COUNT = 3;

/** Rules that pass and fail on their own cycle; a pass does not clear their acceptance. */
export const KEEP_ACCEPTED_THROUGH_PASS: readonly RuleId[] = ["TL-MAC-027", "TL-MAC-010"];

const PERMISSION_ASK_MS = 30 * 24 * 60 * 60 * 1000;

export type GuidedStep =
  | { readonly id: "batch"; readonly kind: "batch"; readonly ruleIds: readonly RuleId[] }
  | { readonly id: string; readonly kind: "fix"; readonly ruleId: RuleId; readonly choice: FixChoice; readonly passphrase: boolean }
  | {
      readonly id: string;
      readonly kind: "show";
      readonly ruleId: RuleId;
      readonly pane: SettingsPane;
      readonly watch: readonly SectionKey[];
      /** Milliseconds. */
      readonly watchEvery: number;
      readonly restart: boolean;
      readonly question: "backup_disk" | null;
    }
  | { readonly id: "permission:full_disk_access"; readonly kind: "permission"; readonly permission: "full_disk_access"; readonly unlocks: readonly RuleId[] }
  | { readonly id: "paywall"; readonly kind: "paywall"; readonly lockedRuleIds: readonly RuleId[] };

export interface GuidedPlan {
  readonly reportId: string;
  readonly steps: readonly GuidedStep[];
  /** Rule ids per end-screen line. */
  readonly leftAlone: readonly RuleId[];
  readonly worthALook: readonly RuleId[];
  readonly technical: readonly RuleId[];
  readonly later: readonly RuleId[];
  /** Eligible rules held for the full version: unlicensed, every eligible rule that is not critical. Empty when licensed. */
  readonly locked: readonly RuleId[];
  /** Eligible rules with no step, fixed by hand: a manual rule, or, unlicensed, a critical in-app rule with no Settings pane. */
  readonly manual: readonly RuleId[];
  /** hiddenRuleIds(report, licensed): locked plus every set-aside rule that is neither critical nor in LEFT_ALONE. Empty when licensed. */
  readonly hidden: readonly RuleId[];
  /** Failing rules the person chose to leave alone; never a step. */
  readonly accepted: readonly RuleId[];
  readonly unreadable: number;
}

export interface GuidedGate {
  readonly licensed: boolean;
}

interface Row {
  readonly rule: Rule;
  readonly result: RuleResult;
  /** Catalog position, the tie-breaker everywhere. */
  readonly index: number;
}

type Bucket = "accepted" | "eligible" | "left_alone" | "technical" | "later";

const RULES_BY_ID = new Map<RuleId, Rule>(MACOS_CATALOG.rules.map((rule) => [rule.id, rule]));

function rows(report: ScanReport): Row[] {
  const out: Row[] = [];
  report.results.forEach((result, index) => {
    const rule = RULES_BY_ID.get(result.ruleId);
    if (rule !== undefined) {
      out.push({ rule, result, index });
    }
  });
  return out;
}

function isPast(until: string | undefined, now: string): boolean {
  return until === undefined || Date.parse(until) <= Date.parse(now);
}

function bucketFor(row: Row, profile: ExplainerProfile, memory: GuidedMemory, now: string): Bucket {
  const id = row.rule.id;
  if (memory.accepted[id] !== undefined) {
    return "accepted";
  }
  if (LEFT_ALONE.includes(id)) {
    return "left_alone";
  }
  // A critical rule is never hidden for the level: the free version shows every critical by name.
  if (row.rule.category === "developer" && profile.technical === "low" && row.rule.severity !== "critical") {
    return "technical";
  }
  if (!isPast(memory.snoozed[id], now) || !isPast(memory.waiting[id], now)) {
    return "later";
  }
  return "eligible";
}

function byPoints(a: Row, b: Row): number {
  return b.result.points - a.result.points || a.index - b.index;
}

function isBatchable(rule: Rule): boolean {
  const apply = rule.fix.apply;
  return apply.kind === "in_app" && (apply.choice === "none" || apply.choice === "all_ssh_keys") && !apply.passphrase;
}

function showStep(rule: Rule, pane: SettingsPane, watch: readonly SectionKey[], watchEvery: number): GuidedStep {
  return {
    id: `show:${rule.id}`,
    kind: "show",
    ruleId: rule.id,
    pane,
    watch,
    watchEvery,
    restart: rule.fix.sideEffects === "restart",
    question: rule.id === "TL-MAC-026" ? "backup_disk" : null,
  };
}

function fixSteps(row: Row): GuidedStep[] {
  const apply = row.rule.fix.apply;
  if (apply.kind !== "in_app") {
    return [];
  }
  const steps: GuidedStep[] = [];
  for (const entry of row.result.evidence) {
    let choice: FixChoice;
    let target: string;
    if (apply.choice === "login_item" && entry.key === "loginItemName" && entry.value.kind === "text" && /^[A-Za-z0-9 ._-]{1,64}$/.test(entry.value.value)) {
      target = entry.value.value;
      choice = { kind: "login_item", name: target };
    } else if (apply.choice === "ssh_key" && entry.value.kind === "path") {
      target = entry.value.value;
      choice = { kind: "ssh_key", path: target };
    } else {
      continue;
    }
    const id = `fix:${row.rule.id}:${target}`;
    if (!steps.some((step) => step.id === id)) steps.push({ id, kind: "fix", ruleId: row.rule.id, choice, passphrase: apply.passphrase });
  }
  if (steps.length === 0) {
    const fallback = yourselfStep(row.rule);
    if (fallback !== null) steps.push(fallback);
  }
  return steps;
}

/** Ordering rule steps 1 to 4 over eligible unlocked rows. */
function planSteps(unlocked: readonly Row[]): GuidedStep[] {
  const steps: GuidedStep[] = [];
  const batchable = unlocked.filter((row) => isBatchable(row.rule)).sort(byPoints);
  if (batchable.length >= 2) {
    steps.push({ id: "batch", kind: "batch", ruleIds: batchable.map((row) => row.rule.id) });
  } else if (batchable.length === 1) {
    const [only] = batchable;
    if (only !== undefined) {
      steps.push({ id: `fix:${only.rule.id}`, kind: "fix", ruleId: only.rule.id, choice: { kind: "none" }, passphrase: false });
    }
  }
  const withChoice = unlocked.filter((row) => row.rule.fix.apply.kind === "in_app" && !isBatchable(row.rule)).sort(byPoints);
  for (const row of withChoice) {
    steps.push(...fixSteps(row));
  }
  const deepLinks = unlocked.filter((row) => row.rule.fix.apply.kind === "deep_link").sort(byPoints);
  for (const restart of [false, true]) {
    for (const row of deepLinks) {
      const apply = row.rule.fix.apply;
      if (apply.kind === "deep_link" && (row.rule.fix.sideEffects === "restart") === restart) {
        steps.push(showStep(row.rule, apply.pane, apply.watch, apply.watchEvery * 1000));
      }
    }
  }
  return steps;
}

/** The show step a rule gets when the person does it themselves, or null when it has no pane and is done by hand. */
function yourselfStep(rule: Rule): GuidedStep | null {
  const apply = rule.fix.apply;
  if (apply.kind === "deep_link") return showStep(rule, apply.pane, apply.watch, apply.watchEvery * 1000);
  if (apply.kind === "in_app" && rule.fix.settingsPane !== null) return showStep(rule, rule.fix.settingsPane, apply.recheck, WATCH_EVERY_MS);
  return null;
}

/** Unlicensed: no batch and no fix step, ever; a show step per row with a pane, by points, restart rows last. */
function yourselfSteps(unlocked: readonly Row[]): GuidedStep[] {
  const steps: GuidedStep[] = [];
  const sorted = [...unlocked].sort(byPoints);
  for (const restart of [false, true]) {
    for (const row of sorted) {
      if ((row.rule.fix.sideEffects === "restart") !== restart) continue;
      const step = yourselfStep(row.rule);
      if (step !== null) steps.push(step);
    }
  }
  return steps;
}

/** The rows that get no step in the gate's mode and are fixed by hand. */
function byHand(unlocked: readonly Row[], steps: readonly GuidedStep[]): RuleId[] {
  const planned = new Set<RuleId>();
  for (const step of steps) {
    if (step.kind === "batch") {
      for (const id of step.ruleIds) planned.add(id);
    } else if (step.kind === "fix" || step.kind === "show") {
      planned.add(step.ruleId);
    }
  }
  return unlocked.filter((row) => !planned.has(row.rule.id)).map((row) => row.rule.id);
}

function failing(report: ScanReport, profile: ExplainerProfile, memory: GuidedMemory, now: string): Record<Bucket, Row[]> {
  const out: Record<Bucket, Row[]> = { accepted: [], eligible: [], left_alone: [], technical: [], later: [] };
  for (const row of rows(report)) {
    if (row.result.status === "fail") {
      out[bucketFor(row, profile, memory, now)].push(row);
    }
  }
  return out;
}

function needsFullDiskAccess(report: ScanReport): RuleId[] {
  return report.results
    .filter((result) => result.status === "unknown" && result.unknownReason === "needs_full_disk_access")
    .map((result) => result.ruleId);
}

export function buildGuidedPlan(report: ScanReport, gate: GuidedGate, profile: ExplainerProfile, memory: GuidedMemory, now: string): GuidedPlan {
  const buckets = failing(report, profile, memory, now);
  // Unlicensed, only the critical rows are planned, and the person does them; the rest wait for the full version.
  const unlocked = buckets.eligible.filter((row) => gate.licensed || row.rule.severity === "critical");
  const locked = buckets.eligible.filter((row) => !unlocked.includes(row)).map((row) => row.rule.id);
  const steps = gate.licensed ? planSteps(unlocked) : yourselfSteps(unlocked);
  const unlocks = needsFullDiskAccess(report);
  const askedAt = memory.permissionAskedAt.full_disk_access;
  if (unlocks.length > 0 && (askedAt === undefined || Date.parse(now) - Date.parse(askedAt) > PERMISSION_ASK_MS)) {
    steps.push({ id: "permission:full_disk_access", kind: "permission", permission: "full_disk_access", unlocks });
  }
  if (locked.length > 0) {
    steps.push({ id: "paywall", kind: "paywall", lockedRuleIds: locked });
  }
  return {
    reportId: report.reportId,
    steps,
    leftAlone: buckets.left_alone.map((row) => row.rule.id),
    worthALook: report.results.filter((result) => result.status === "review").map((result) => result.ruleId),
    technical: buckets.technical.map((row) => row.rule.id),
    later: buckets.later.map((row) => row.rule.id),
    locked,
    manual: byHand(unlocked, steps),
    hidden: hiddenRuleIds(report, gate.licensed),
    accepted: buckets.accepted.map((row) => row.rule.id),
    unreadable: report.results.filter((result) => result.status === "unknown").length,
  };
}

/** The given eligible rules planned by the same ordering, in the gate's mode: after a key (unlock) or for "Do it now" (bringBack). */
export function planLocked(report: ScanReport, ruleIds: readonly RuleId[], gate: GuidedGate, profile: ExplainerProfile, memory: GuidedMemory, now: string): readonly GuidedStep[] {
  const wanted = failing(report, profile, memory, now).eligible.filter((row) => ruleIds.includes(row.rule.id));
  return gate.licensed ? planSteps(wanted) : yourselfSteps(wanted.filter((row) => row.rule.severity === "critical"));
}

/**
 * The show step a rule becomes when its batch item or single fix failed: a deep link keeps its
 * own pane and watch; an in-app rule with a pane watches fix.apply.recheck. Null when it has no pane.
 */
export function convertedShowStep(ruleId: RuleId): GuidedStep | null {
  const rule = RULES_BY_ID.get(ruleId);
  return rule === undefined ? null : yourselfStep(rule);
}
