import type { GuidedStep, RuleId } from "@talos/core";
import type { FixingState } from "../scan/machine";
import { rulePasses } from "../scan/machine";
import type { Core } from "./core";
import type { StepState } from "./state";
import { guidedFor } from "./plan";

type FixStep = Extract<GuidedStep, { kind: "fix" }>;
type SingleFixing = Extract<FixingState, { kind: "single" }>;

/** The card's verb: preview then apply, no sheet. 029 passes the typed passphrase. */
export function startFix(core: Core, step: FixStep, passphrase: string | undefined, bump: () => void): void {
  void (async () => {
    await core.scan.previewFix(step.ruleId, step.choice);
    await core.scan.applyFix(passphrase);
    bump();
  })();
}

export type SettledState = Extract<StepState, { kind: "done" | "failed" }>;

/** The settled single fix as the step's state, pure. */
export function readFixOutcome(step: FixStep, fixing: SingleFixing): { state: SettledState; fixed: readonly RuleId[] } {
  if (fixing.phase === "failed") return { state: { kind: "failed", error: fixing.error ?? "command_failed", step: fixing.step, batch: false }, fixed: [] };
  if (fixing.result === "pass") return { state: { kind: "done", line: guidedFor(step.ruleId).done, rows: [] }, fixed: [step.ruleId] };
  return { state: { kind: "failed", error: fixing.result ?? "still_failing", step: null, batch: false }, fixed: [] };
}

/** After the recheck landed: done when the rule passes, else still failing. Pure; null when no report is held. */
export function readCheckOutcome(core: Core, step: FixStep): { state: SettledState; fixed: readonly RuleId[] } | null {
  const scan = core.scan.scan;
  if (scan.kind !== "ready") return null;
  if (rulePasses(scan.report, step.ruleId)) return { state: { kind: "done", line: guidedFor(step.ruleId).done, rows: [] }, fixed: [step.ruleId] };
  return { state: { kind: "failed", error: "still_failing", step: null, batch: false }, fixed: [] };
}
