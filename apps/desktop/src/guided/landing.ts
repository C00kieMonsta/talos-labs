import type { CheckupPrevious, ExplainerProfile, GuidedPlan, GuidedStep, RuleId, ScanReport } from "@talos/core";
import { CHECKUP_LIMITS, MACOS_CATALOG, buildGuidedPlan, clearAcceptedThatPass, clearReminders, diffReports, dueFirst, reminderDue, toExplainerContext } from "@talos/core";
import { recordDailyLanding } from "../daily/record";
import { rulePasses } from "../scan/machine";
import type { Core } from "./core";
import { writeMemory } from "./core";
import { mergePlan, ruleIdsOf } from "./plan";

/** A check that passed takes its acceptance with it (DESIGN-ACCEPT.md section 3, item 10); 027 and 010 keep theirs. */
function clearPassedAcceptances(core: Core, report: ScanReport): void {
  const cleared = clearAcceptedThatPass(core.memory, report);
  if (cleared !== core.memory) writeMemory(core, { accepted: cleared.accepted });
}

/* AI presence region (docs/DESIGN-AI-PRESENCE.md moment 1): the plan reading's key and its request. */

/** One id per batch, fix or show step in step order (a batch's first rule), at most 10. */
export function stepRuleIdsOf(plan: GuidedPlan): RuleId[] {
  const ids: RuleId[] = [];
  for (const step of plan.steps) {
    if (ids.length >= CHECKUP_LIMITS.maxStepRuleIds) break;
    const id = step.kind === "batch" ? step.ruleIds[0] : step.kind === "fix" || step.kind === "show" ? step.ruleId : undefined;
    if (id !== undefined && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** What the model saw: the catalogue version, the profile, the score, the step ids, and the previous lists and score or "first". */
export function planKeyFor(report: ScanReport, profile: ExplainerProfile, stepRuleIds: readonly RuleId[], previous: CheckupPrevious | null): string {
  const who = `${profile.role}|${profile.technical}|${profile.handlesClientData}|${profile.laptopLeavesHome}`;
  const before = previous === null ? "first" : `${previous.score ?? "null"}|${previous.fixed.join(",")}|${previous.appeared.join(",")}|${previous.unreadable.join(",")}`;
  return `${report.catalogVersion}|${who}|${report.score.value ?? "null"}|${stepRuleIds.join(",")}|${before}`;
}

/** Reads last-brief.json for this landing, then asks for the plan reading when the plan has steps; useScan decides whether a call is made. */
function requestPlanBrief(core: Core, report: ScanReport, plan: GuidedPlan, diff: { readonly fixed: readonly RuleId[]; readonly appeared: readonly RuleId[]; readonly unreadable: readonly RuleId[] }): void {
  const { profile } = core.deps.settings;
  const previous: CheckupPrevious | null = core.previousReport === null ? null : { score: core.previousReport.score.value, fixed: diff.fixed, appeared: diff.appeared, unreadable: diff.unreadable };
  const stepRuleIds = stepRuleIdsOf(plan);
  const planKey = planKeyFor(report, profile, stepRuleIds, previous);
  void core.scan.loadBriefs(planKey, stepRuleIds).catch(() => undefined);
  if (stepRuleIds.length === 0) return;
  const context = toExplainerContext(report, MACOS_CATALOG, profile, Object.keys(core.memory.accepted) as RuleId[]);
  void core.scan.brief("plan", { moment: "plan", context, stepRuleIds, fixedRuleIds: [], nextRuleId: null, previous }, planKey).catch(() => undefined);
}

/** The paced scan landed: freeze the free set, diff against the previous report, open the chat (DESIGN-SIMPLE section 1: the one home). */
export function landed(core: Core, report: ScanReport): void {
  clearPassedAcceptances(core, report);
  const { gate, settings } = core.deps;
  const now = core.now();
  const plan = buildGuidedPlan(report, { freeFixes: gate.freeFixes, licensed: gate.licensed }, settings.profile, core.memory, now);
  const diff = diffReports(core.previousReport, report, core.memory.pendingRestart);
  /* DAILY region: one landing row per landed(), counts only (docs/DESIGN-DAILY.md section 2). */
  recordDailyLanding(report, diff);
  requestPlanBrief(core, report, plan, diff);
  const pendingRestart = core.memory.pendingRestart.filter((id) => !rulePasses(report, id));
  if (pendingRestart.length !== core.memory.pendingRestart.length) writeMemory(core, { pendingRestart });
  core.plannedReport = report;
  core.ofFloor = plan.steps.length;
  core.batchFailures = 0;
  core.watchSeen = false;
  core.paywallMoved = false;
  core.checking = false;
  const changed = diff.fixed.length + diff.appeared.length + diff.unreadable.length > 0;
  /* AGENT part B region (2f): a due reminder is said once in the opening and its step goes first; one whose rule passes is cleared silently. */
  const due = reminderDue(core.memory, report, now);
  const passed = (Object.keys(core.memory.reminders) as RuleId[]).filter((id) => rulePasses(report, id));
  const cleared = clearReminders(core.memory, [...due, ...passed]);
  if (cleared !== core.memory) writeMemory(core, { reminders: cleared.reminders });
  core.setPhase({ kind: "chat", plan: { ...plan, steps: dueFirst(plan.steps, due) }, diff: changed ? diff : null, active: null, walking: false, resumed: false, reminders: due });
}

/** A recheck, a watch tick or a fix changed the report: rebuild with the frozen free set and keep the chat's place. */
export function rebuilt(core: Core, report: ScanReport): void {
  const { phase } = core;
  if (phase.kind !== "chat") return;
  clearPassedAcceptances(core, report);
  const { gate, settings } = core.deps;
  const old = phase.plan;
  const fresh = buildGuidedPlan(report, { freeFixes: old.freeFixes, licensed: gate.licensed }, settings.profile, core.memory, core.now());
  core.plannedReport = report;
  const steps = releaseAskedAgain(core, old, fresh, null);
  // The chat keeps every step it has shown, settled or not, as the passed prefix: the transcript's cards keep their ids.
  const index = steps.kept.length;
  const held: GuidedPlan = { ...old, steps: steps.kept };
  // A recheck keeps the check-up's reportId, which the chat keys its transcript and its opening on; a fresh check-up lands elsewhere with a new one.
  const plan: GuidedPlan = { ...mergePlan({ old: held, index, pinCurrent: false, fresh, report, extras: core.extras, leftAlone: core.leftAlone }), reportId: old.reportId };
  core.ofFloor = Math.max(core.ofFloor, plan.steps.length);
  core.setPhase({ ...phase, plan, active: phase.active === null || plan.steps.some((s) => s.id === phase.active?.id) ? phase.active : null });
}

/**
 * A rule accepted before and not now ("Ask me again", a reset) gives up the passed step it was accepted on,
 * so the merge proposes its fresh step again instead of treating the rule as already handled. The step the
 * person is on is never released. Returns the steps to merge from and the index moved back past the gaps.
 */
function releaseAskedAgain(core: Core, old: GuidedPlan, fresh: GuidedPlan, current: number | null): { kept: GuidedStep[]; index: number } {
  // The plan's list is fresh at the end; mid-run it lags an accept, which the controller's last save holds.
  const before = new Set<RuleId>([...old.accepted, ...(Object.keys(core.lastSaved?.accepted ?? {}) as RuleId[])]);
  const proposed = new Set(fresh.steps.flatMap(ruleIdsOf));
  const again = new Set([...before].filter((id) => core.memory.accepted[id] === undefined && proposed.has(id)));
  if (again.size === 0) return { kept: [...old.steps], index: current ?? old.steps.length };
  const released = (step: GuidedStep, i: number) => i !== current && ruleIdsOf(step).some((id) => again.has(id));
  const kept = old.steps.filter((step, i) => !released(step, i));
  const gaps = old.steps.slice(0, current ?? old.steps.length).filter(released).length;
  return { kept, index: (current ?? old.steps.length) - gaps };
}
