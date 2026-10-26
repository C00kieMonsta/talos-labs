import type { GuidedStep } from "@talos/core";
import { rulePasses } from "../scan/machine";
import type { Core } from "./core";
import { markFixed, writeMemory } from "./core";
import { hoursAfter } from "./memory";

type ShowStep = Extract<GuidedStep, { kind: "show" }>;
export const SETTINGS_OPEN_TIMEOUT_MS = 10_000;

/** "Show me where": open the pane, start the watcher, note a restart rule. */
export function startShow(core: Core, step: ShowStep, bump: () => void): void {
  if (core.phase.kind !== "chat") return;
  if (core.showOpen?.timer != null) clearTimeout(core.showOpen.timer);
  const owner: NonNullable<Core["showOpen"]> = { stepId: step.id, reportId: core.phase.plan.reportId, failed: false, timer: null };
  core.showOpen = owner;
  const current = () => core.showOpen === owner && core.phase.kind === "chat" && core.phase.plan.reportId === owner.reportId && core.phase.active?.id === owner.stepId;
  core.watchSeen = false;
  const clearTimer = () => { if (owner.timer !== null) clearTimeout(owner.timer); owner.timer = null; };
  const failed = () => {
    if (!current() || owner.failed) return;
    clearTimer();
    owner.failed = true;
    bump();
  };
  owner.timer = setTimeout(failed, SETTINGS_OPEN_TIMEOUT_MS);
  void Promise.resolve().then(() => { if (current()) return core.deps.openPane(step.pane); }).then(() => {
    if (!current() || owner.failed) return;
    clearTimer();
    core.scan.startWatch(step.ruleId, { sections: step.watch, everyMs: step.watchEvery });
    if (step.restart && !core.memory.pendingRestart.includes(step.ruleId)) {
      writeMemory(core, { pendingRestart: [...core.memory.pendingRestart, step.ruleId] });
    }
    bump();
  }).catch(failed);
}

/**
 * What the watcher says for a show step: passed, expired (seen running, then gone without a pass: the 10 min cap),
 * or null while it still watches. Notes a watcher seen running on core.watchSeen.
 */
export function readShowOutcome(core: Core, step: ShowStep): "passed" | "expired" | "open_failed" | null {
  const scan = core.scan.scan;
  if (scan.kind !== "ready" && scan.kind !== "rechecking") return null;
  if (core.showOpen?.stepId === step.id && core.showOpen.failed) return "open_failed";
  const watching = scan.watching;
  if (watching !== null && watching.ruleId === step.ruleId) {
    core.watchSeen = true;
    // A manual recheck updates the report without writing the watcher's timestamp.
    return watching.passedAt !== null || rulePasses(scan.report, step.ruleId) ? "passed" : null;
  }
  if (rulePasses(scan.report, step.ruleId)) return "passed";
  return core.watchSeen && watching === null ? "expired" : null;
}

/** The watcher expired: wait 24 h before asking again. */
export function noteWatchExpired(core: Core, step: ShowStep): void {
  core.watchSeen = false;
  writeMemory(core, { waiting: { ...core.memory.waiting, [step.ruleId]: hoursAfter(core.now(), 24) } });
}

/** The watcher passed: stop it and note the rule as fixed. The card's state is the caller's. */
export function markWatchPassed(core: Core, step: ShowStep): void {
  core.scan.stopWatch();
  markFixed(core, [step.ruleId]);
}
