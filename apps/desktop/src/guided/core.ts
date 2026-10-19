import type { GuidedMemory, GuidedPlan, GuidedStep, RuleId, ScanReport } from "@talos/core";
import { buildGuidedPlan } from "@talos/core";
import { recordDailyFix } from "../daily/record";
import { lastReport } from "../scan/machine";
import type { ScanController } from "../scan/useScan";
import type { GuidedDeps, GuidedPhase } from "./state";
import { ruleIdsOf } from "./plan";

/**
 * What the action modules share. Fields are mutable so a callback that fires after an await sees the
 * latest values; `setPhase` updates the ref and the React state together.
 */
export interface Core {
  phase: GuidedPhase;
  memory: GuidedMemory;
  /** The last value handed to saveMemory, to tell a lagging deps.memory from an outside change. */
  lastSaved: GuidedMemory | null;
  deps: GuidedDeps;
  scan: ScanController;
  /** Converted show steps and the steps the licence unlocked; kept across rebuilds while their rule fails. */
  extras: GuidedStep[];
  /** Rules the person moved past without a fix this check-up. */
  leftAlone: Set<RuleId>;
  /** Rules fixed in this run, for the closing line. */
  fixed: RuleId[];
  /** The report held before the launch scan, for "since last time". */
  previousReport: ScanReport | null;
  /** The last report the controller built a plan from; a different object means a rebuild is due. */
  plannedReport: ScanReport | null;
  /** The walk's total never goes down within a check-up. */
  ofFloor: number;
  /** command_failed outcomes in a row on the current batch step. */
  batchFailures: number;
  /** True after a watcher was seen running for the current step, so a null watcher means it expired. */
  watchSeen: boolean;
  /** A free recheck is in flight for the current step ("Check again"). */
  checking: boolean;
  /** True from the first collecting render until the report lands, so the previous report is captured once. */
  inScan: boolean;
  setPhase(phase: GuidedPhase): void;
  now(): string;
}

export function writeMemory(core: Core, patch: Partial<GuidedMemory>): void {
  core.memory = { ...core.memory, ...patch };
  core.lastSaved = core.memory;
  core.deps.saveMemory(core.memory);
}

/** The step in flight: the chat's live card. */
export function currentStep(core: Core): GuidedStep | null {
  const { phase } = core;
  return phase.kind === "chat" ? phase.active : null;
}

/** The closing's lists, rebuilt with the latest memory so a rule snoozed this run counts as still open. */
export function finalPlan(core: Core, plan: GuidedPlan): GuidedPlan {
  const report = lastReport(core.scan.scan);
  if (report === null) return plan;
  const { gate, settings } = core.deps;
  const fresh = buildGuidedPlan(report, { freeFixes: plan.freeFixes, licensed: gate.licensed }, settings.profile, core.memory, core.now());
  const extra = [...core.leftAlone].filter((r) => !fresh.leftAlone.includes(r) && !fresh.accepted.includes(r) && report.findings.some((f) => f.ruleId === r));
  // The closing keeps the check-up's reportId, so the chat finds its transcript on the way back.
  return { ...fresh, reportId: plan.reportId, steps: plan.steps, leftAlone: [...fresh.leftAlone, ...extra], locked: plan.locked.length === 0 && gate.licensed ? [] : fresh.locked };
}

/** "Check my Mac", "Try again" on the failed and stopped lines, and "Check again" from the chat: a fresh check-up. */
export function start(core: Core): void {
  core.extras = [];
  core.leftAlone = new Set();
  core.fixed = [];
  core.ofFloor = 0;
  core.batchFailures = 0;
  core.watchSeen = false;
  core.previousReport = lastReport(core.scan.scan);
  core.setPhase({ kind: "scanning" });
  void core.scan.start();
}

export function markFixed(core: Core, ruleIds: readonly RuleId[]): void {
  const added = ruleIds.filter((id) => !core.fixed.includes(id));
  for (const id of added) core.fixed.push(id);
  // The day's "fixed by the app" count; a failed write changes nothing on screen.
  if (added.length > 0) void recordDailyFix(added.length);
}

/** Appends steps after the chat's plan; duplicates by id are dropped. */
export function appendSteps(core: Core, steps: readonly GuidedStep[]): void {
  const { phase } = core;
  if (phase.kind !== "chat") return;
  const have = new Set(phase.plan.steps.map((s) => s.id));
  const fresh = steps.filter((s) => !have.has(s.id));
  for (const s of fresh) if (!core.extras.some((e) => e.id === s.id)) core.extras.push(s);
  if (fresh.length === 0) return;
  const plan = { ...phase.plan, steps: [...phase.plan.steps, ...fresh] };
  core.ofFloor = Math.max(core.ofFloor, plan.steps.length);
  core.setPhase({ ...phase, plan });
}

/** Rules of the current step that still fail in the held report. */
export function stillFailing(core: Core, report: ScanReport): readonly RuleId[] {
  const step = currentStep(core);
  if (step === null) return [];
  return ruleIdsOf(step).filter((id) => report.findings.some((f) => f.ruleId === id));
}
