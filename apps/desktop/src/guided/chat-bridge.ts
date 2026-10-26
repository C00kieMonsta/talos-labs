import type { ChatOutcome, GuidedStep, RemindWhen, RuleId } from "@talos/core";
import { LATER_ASK_COUNT, acceptRules, planLocked, remindRules, reminderDate } from "@talos/core";
import { lastReport, rulePasses } from "../scan/machine";
import type { PermissionCardState } from "../scan/useCapabilityPoll";
import { createChatStore } from "../chat/store";
import type { Core } from "./core";
import { appendSteps, finalPlan, markFixed, start, writeMemory } from "./core";
import { PERMISSION } from "./copy";
import { daysAfter } from "./memory";
import { findingFor, guidedFor, ruleIdsOf, severityFor } from "./plan";
import { readBatchOutcome, routeFailed, startBatch } from "./runBatch";
import { readCheckOutcome, readFixOutcome, startFix } from "./runFix";
import { reopenForPermission, startPermission } from "./runPermission";
import { markWatchPassed, noteWatchExpired, readShowOutcome, startShow } from "./runShow";
import type { ChatBridge, ChatSettled, ChatSettledState, GuidedPhase } from "./state";

type ChatPhase = Extract<GuidedPhase, { kind: "chat" }>;

function chatPhase(core: Core): ChatPhase | null {
  return core.phase.kind === "chat" ? core.phase : null;
}

function setActive(core: Core, active: GuidedStep | null): void {
  if (active === null || active.kind !== "show") {
    if (core.showOpen?.timer != null) clearTimeout(core.showOpen.timer);
    core.showOpen = null;
  }
  const phase = chatPhase(core);
  if (phase !== null) core.setPhase({ ...phase, active });
}

function stillSnoozed(until: string | undefined, now: string): boolean {
  return until !== undefined && Date.parse(until) > Date.parse(now);
}

/** A batch id whose failed item was routed to its own show step (runBatch.ts routeFailed): the batch need not carry it again. */
function routedToShow(core: Core, step: GuidedStep, id: RuleId): boolean {
  const phase = chatPhase(core);
  return step.kind === "batch" && phase !== null && phase.plan.steps.some((s) => s.kind === "show" && s.ruleId === id);
}

/** A step the chat need not offer again this check-up: fixed, passing, snoozed, accepted, left alone, routed, granted, or a paywall step once licensed. */
export function stepDone(core: Core, step: GuidedStep, permission: PermissionCardState): boolean {
  const now = core.now();
  const { memory } = core;
  if (step.kind === "paywall") return core.deps.gate.licensed;
  if (step.kind === "permission") return permission === "granted" || memory.permissionAskedAt[step.permission] !== undefined;
  const report = lastReport(core.scan.scan);
  return ruleIdsOf(step).every(
    (id) =>
      core.fixed.includes(id) ||
      core.leftAlone.has(id) ||
      memory.accepted[id] !== undefined ||
      stillSnoozed(memory.snoozed[id], now) ||
      (report !== null && rulePasses(report, id)) ||
      routedToShow(core, step, id),
  );
}

/** The ChatOutcome a settled step state maps to. */
export function outcomeOf(state: ChatSettledState): ChatOutcome {
  if (state.kind === "done") return "fixed";
  if (state.kind === "expired") return "watch_expired";
  switch (state.error) {
    case "cancelled":
      return "cancelled";
    case "wrong_password":
      return "wrong_password";
    case "timeout":
      return "timeout";
    case "unreadable":
      return "could_not_check";
    default:
      return "did_not_change";
  }
}

function settled(core: Core, step: GuidedStep, state: ChatSettledState, outcome: ChatOutcome = outcomeOf(state)): ChatSettled {
  setActive(core, null);
  return { step, outcome, state };
}

/**
 * After a batch (a recipe's run is one, DESIGN-ITERATION-5 section 8) the chat plan's batch step keeps only the ids nobody settled:
 * neither fixed, routed to a show step nor left alone. allowed.batch and the recipe's rows shrink with it; an attempted id is never offered again.
 * With nothing left the step stays as it is: stepDone already counts it done, and the walk's count does not jump.
 */
function narrowBatch(core: Core, fixed: readonly RuleId[], routed: readonly RuleId[]): void {
  const phase = chatPhase(core);
  const batch = phase?.plan.steps.find((s) => s.kind === "batch");
  if (phase === null || batch === undefined || batch.kind !== "batch") return;
  const remaining = batch.ruleIds.filter((id) => !fixed.includes(id) && !routed.includes(id) && !core.leftAlone.has(id) && !core.fixed.includes(id));
  if (remaining.length === 0 || remaining.length === batch.ruleIds.length) return;
  core.setPhase({ ...phase, plan: { ...phase.plan, steps: phase.plan.steps.map((s) => (s.kind === "batch" ? { ...s, ruleIds: remaining } : s)) } });
}

/** Clears a settled fix off the machine before a new card starts, as the step primary does on a failed state. */
function clearSettledFix(core: Core): void {
  const scan = core.scan.scan;
  if (scan.kind === "ready" && scan.fixing !== null && (scan.fixing.phase === "done" || scan.fixing.phase === "failed")) core.scan.dismissFix();
}

function run(core: Core, bump: () => void, openPermission: () => void, step: GuidedStep, passphrase?: string): void {
  const phase = chatPhase(core);
  if (phase === null || step.kind === "paywall") return;
  appendSteps(core, [step]);
  if (phase.active?.id !== step.id) core.batchFailures = 0;
  core.watchSeen = false;
  setActive(core, step);
  switch (step.kind) {
    case "batch":
      clearSettledFix(core);
      startBatch(core, step, bump);
      return;
    case "fix":
      clearSettledFix(core);
      startFix(core, step, passphrase, bump);
      return;
    case "show":
      startShow(core, step, bump);
      return;
    case "permission":
      startPermission(openPermission);
      return;
  }
}

function settle(core: Core, permission: PermissionCardState): ChatSettled | null {
  const active = chatPhase(core)?.active ?? null;
  if (active === null) return null;
  if (active.kind === "permission") return permission === "granted" ? settled(core, active, { kind: "done", line: PERMISSION.granted, rows: [] }) : null;
  const scan = core.scan.scan;
  if (scan.kind !== "ready" || scan.fixing === null || core.checking) return null;
  const { fixing } = scan;
  if (fixing.phase !== "done" && fixing.phase !== "failed") return null;
  if (fixing.kind === "batch" && active.kind === "batch") {
    core.scan.dismissFix();
    const read = readBatchOutcome(core, active, fixing);
    if (read.nothingRan && read.state.kind === "failed" && read.state.error === "command_failed") {
      core.batchFailures += 1;
      if (core.batchFailures >= 2) routeFailed(core, active.ruleIds);
    }
    markFixed(core, read.fixed);
    routeFailed(core, read.route);
    narrowBatch(core, read.fixed, read.route);
    return settled(core, active, read.state);
  }
  if (fixing.kind === "single" && active.kind === "fix") {
    core.scan.dismissFix();
    const read = readFixOutcome(active, fixing);
    markFixed(core, read.fixed);
    return settled(core, active, read.state);
  }
  return null;
}

function observeShow(core: Core): ChatSettled | null {
  const active = chatPhase(core)?.active ?? null;
  if (active === null || active.kind !== "show") return null;
  const read = readShowOutcome(core, active);
  if (read === "open_failed") {
    core.showOpen = null;
    return settled(core, active, { kind: "failed", error: "settings_unavailable", batch: false });
  }
  if (read === "passed") {
    markWatchPassed(core, active);
    return settled(core, active, { kind: "done", line: doneLine(active), rows: [] }, "watch_passed");
  }
  if (read === "expired") {
    noteWatchExpired(core, active);
    return settled(core, active, { kind: "expired" });
  }
  return null;
}

function doneLine(step: Extract<GuidedStep, { kind: "show" | "fix" }>): string {
  return guidedFor(step.ruleId).done;
}

async function checkAgain(core: Core, step: GuidedStep): Promise<ChatSettled | null> {
  const scan = core.scan.scan;
  if (chatPhase(core) === null || scan.kind !== "ready") return null;
  if (step.kind === "fix") {
    const finding = findingFor(scan.report, step.ruleId);
    const sections = finding?.fix.apply.kind === "in_app" ? finding.fix.apply.recheck : [];
    setActive(core, step);
    core.checking = true;
    await core.scan.recheck(sections);
    core.checking = false;
    const read = readCheckOutcome(core, step);
    // A scan that is not ready settles nothing; the step must not stay active and pin the chat's offers.
    if (read === null) {
      setActive(core, null);
      return null;
    }
    markFixed(core, read.fixed);
    return settled(core, step, read.state);
  }
  if (step.kind !== "show") return null;
  core.checking = true;
  await core.scan.recheck(step.watch);
  core.checking = false;
  if (chatPhase(core)?.active?.id !== step.id || readShowOutcome(core, step) !== "passed") return null;
  markWatchPassed(core, step);
  return settled(core, step, { kind: "done", line: doneLine(step), rows: [] }, "watch_passed");
}

function clearIfActive(core: Core, step: GuidedStep): void {
  if (chatPhase(core)?.active?.id === step.id) setActive(core, null);
}

function later(core: Core, step: GuidedStep): readonly RuleId[] {
  if (chatPhase(core) === null) return [];
  const now = core.now();
  // The lock lives on the result rows (DESIGN-SIMPLE section 7): a paywall step has nothing to put off.
  if (step.kind === "paywall") return [];
  if (step.kind === "permission") {
    writeMemory(core, { permissionAskedAt: { ...core.memory.permissionAskedAt, [step.permission]: now } });
    clearIfActive(core, step);
    return [];
  }
  const scan = core.scan.scan;
  const rules = ruleIdsOf(step);
  if (scan.kind === "ready" && scan.watching !== null && rules.includes(scan.watching.ruleId)) core.scan.stopWatch();
  const snoozed = { ...core.memory.snoozed };
  const laterCount = { ...core.memory.laterCount };
  for (const id of rules) {
    snoozed[id] = daysAfter(now, 7);
    laterCount[id] = (laterCount[id] ?? 0) + 1;
  }
  writeMemory(core, { snoozed, laterCount });
  clearIfActive(core, step);
  return rules.filter((id) => (laterCount[id] ?? 0) >= LATER_ASK_COUNT);
}

/** The reminder replaces the snooze "Do this later" wrote; laterCount stands so the third-Later ask is not advanced (2f). */
function remindIds(core: Core, rules: readonly RuleId[], when: RemindWhen): void {
  if (chatPhase(core) === null || rules.length === 0) return;
  const next = remindRules(core.memory, rules, reminderDate(core.now(), when));
  writeMemory(core, { snoozed: next.snoozed, reminders: next.reminders });
}

function remind(core: Core, step: GuidedStep, when: RemindWhen): void {
  if (chatPhase(core) === null || step.kind === "paywall" || step.kind === "permission") return;
  const rules = ruleIdsOf(step);
  const scan = core.scan.scan;
  if (scan.kind === "ready" && scan.watching !== null && rules.includes(scan.watching.ruleId)) core.scan.stopWatch();
  remindIds(core, rules, when);
  clearIfActive(core, step);
}

function accept(core: Core, ruleIds: readonly RuleId[]): void {
  const phase = chatPhase(core);
  if (phase === null || ruleIds.length === 0) return;
  writeMemory(core, acceptRules(core.memory, ruleIds, core.now()));
  const accepted = Object.keys(core.memory.accepted) as RuleId[];
  for (const id of ruleIds) core.leftAlone.delete(id);
  core.extras = core.extras.filter((e) => ruleIdsOf(e).some((r) => !accepted.includes(r)));
  if (phase.active !== null && ruleIdsOf(phase.active).every((r) => accepted.includes(r))) setActive(core, null);
}

function answerNo(core: Core, step: GuidedStep): void {
  if (chatPhase(core) === null || step.kind !== "show" || step.question === null) return;
  writeMemory(core, { snoozed: { ...core.memory.snoozed, [step.ruleId]: daysAfter(core.now(), 30) } });
  clearIfActive(core, step);
}

function leaveAlone(core: Core, step: GuidedStep): void {
  if (chatPhase(core) === null) return;
  for (const id of ruleIdsOf(step)) core.leftAlone.add(id);
  clearIfActive(core, step);
}

function unlock(core: Core): readonly GuidedStep[] {
  const phase = chatPhase(core);
  if (phase === null) return [];
  const report = lastReport(core.scan.scan);
  // Runs right after a valid key, so the plan is the full version's whatever the gate reads yet.
  const steps = report === null ? [] : planLocked(report, phase.plan.locked, { licensed: true }, core.deps.settings.profile, core.memory, core.now());
  const have = new Set(phase.plan.steps.map((s) => s.id));
  appendSteps(core, steps);
  const after = chatPhase(core);
  if (after !== null) core.setPhase({ ...after, plan: { ...after.plan, locked: [], hidden: [] } });
  return steps.filter((s) => !have.has(s.id));
}

/** "Do it now" on a put-off rule: its dates leave memory, it leaves the batch step, and its own step joins the plan; null when it cannot run this check-up. */
function bringBack(core: Core, ruleId: RuleId): GuidedStep | null {
  const phase = chatPhase(core);
  const report = lastReport(core.scan.scan);
  if (phase === null || report === null) return null;
  // Unlicensed, only a critical rule comes back: every other one is in the full version.
  if (!core.deps.gate.licensed && severityFor(ruleId) !== "critical") return null;
  const drop = (dates: Readonly<Record<string, string>>) => Object.fromEntries(Object.entries(dates).filter(([id]) => id !== ruleId));
  const patch = { snoozed: drop(core.memory.snoozed), waiting: drop(core.memory.waiting), reminders: drop(core.memory.reminders) };
  // Plan over the cleared dates first, so a rule with no step keeps its put-off date.
  const steps = planLocked(report, [ruleId], { licensed: core.deps.gate.licensed }, core.deps.settings.profile, { ...core.memory, ...patch }, core.now());
  if (steps.length === 0) return null;
  writeMemory(core, patch);
  // A rule put off from the batch has its own step now, so the batch no longer offers it.
  core.setPhase({ ...phase, plan: { ...phase.plan, steps: phase.plan.steps.map((s) => (s.kind === "batch" ? { ...s, ruleIds: s.ruleIds.filter((id) => id !== ruleId) } : s)) } });
  appendSteps(core, steps);
  return steps[0] ?? null;
}

function after<T>(bump: () => void, value: T): T {
  bump();
  return value;
}

/** The bridge's functions, built once over the core ref; the readonly fields are composed per render by useGuided. */
export function buildChatBridge(core: Core, bump: () => void, openPermission: () => void, permission: () => PermissionCardState): Omit<ChatBridge, "plan" | "diff" | "active" | "walking" | "fixed" | "leftAlone" | "doneStepIds" | "permission" | "reminders"> {
  // The paywall step is never open: its locked rows are counted through plan.locked.
  const undone = () => (chatPhase(core)?.plan.steps ?? []).filter((s) => s.kind !== "paywall" && !stepDone(core, s, permission()));
  const transcript = createChatStore();
  return {
    transcript,
    undone,
    nextUndone: () => undone()[0] ?? null,
    atEnd: () => undone().length === 0,
    endPlan: () => {
      const phase = chatPhase(core);
      return phase === null ? null : finalPlan(core, phase.plan);
    },
    memory: () => core.memory,
    run: (step, passphrase) => run(core, bump, openPermission, step, passphrase),
    checkAgain: (step) => checkAgain(core, step),
    settle: () => settle(core, permission()),
    observeShow: () => observeShow(core),
    cancelShow: (step) => {
      if (step.kind !== "show" || chatPhase(core)?.active?.id !== step.id || readShowOutcome(core, step) === "passed") return false;
      core.watchSeen = false;
      if (core.showOpen?.timer != null) clearTimeout(core.showOpen.timer);
      core.showOpen = null;
      setActive(core, null);
      core.scan.stopWatch();
      return true;
    },
    watchingSince: () => {
      const active = chatPhase(core)?.active ?? null;
      const scan = core.scan.scan;
      if (active?.kind !== "show" || scan.kind !== "ready" || scan.watching?.ruleId !== active.ruleId) return null;
      return scan.watching.startedAt;
    },
    // A memory write changes which steps count as done, so each one re-renders the phase.
    later: (step) => after(bump, later(core, step)),
    remind: (step, when) => after(bump, remind(core, step, when)),
    remindRules: (ruleIds, when) => after(bump, remindIds(core, ruleIds, when)),
    accept: (ruleIds) => after(bump, accept(core, ruleIds)),
    answerNo: (step) => after(bump, answerNo(core, step)),
    leaveAlone: (step) => after(bump, leaveAlone(core, step)),
    unlock: () => unlock(core),
    setWalking: (walking) => {
      const phase = chatPhase(core);
      if (phase !== null && phase.walking !== walking) core.setPhase({ ...phase, walking });
    },
    // A fresh check-up drops the transcript (DESIGN-CHAT section 2); the router detours keep it.
    rescan: () => {
      transcript.clear();
      start(core);
    },
    markPermissionAsked: () => {
      if (chatPhase(core) === null) return;
      after(bump, writeMemory(core, { permissionAskedAt: { ...core.memory.permissionAskedAt, full_disk_access: core.now() } }));
    },
    reopen: () => reopenForPermission(core),
    bringBack: (ruleId) => after(bump, bringBack(core, ruleId)),
  };
}
