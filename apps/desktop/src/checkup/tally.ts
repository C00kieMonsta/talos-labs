import { useMemo } from "react";
import type { ExplainerProfile, GuidedMemory, GuidedPlan, GuidedStep, RuleId, ScanReport, Tally } from "@talos/core";
import { buildGuidedPlan, tallyOf } from "@talos/core";
import { useApp } from "../app/context";
import type { ChatState } from "../chat/state";
import type { ChatBridge, GuidedController } from "../guided/state";
import { lastReport } from "../scan/machine";

/**
 * The one count behind every "to fix" number (the owner's report of 2026-10-19). The landing plan keeps a put-off step in
 * plan.steps, so the tally is taken over a plan rebuilt from the live report, memory and licence.
 * Rules left alone this check-up move out of the steps into leftAlone. toFix plus every setAside group stays equal to failing,
 * so a rule that starts failing mid-check-up is counted, and the panel draws it as an added row (rows.ts withAddedRows).
 */
export function liveTally(_plan: GuidedPlan, report: ScanReport, licensed: boolean, profile: ExplainerProfile, memory: GuidedMemory, now: string, sessionLeftAlone: readonly RuleId[]): Tally {
  const fresh = buildGuidedPlan(report, { licensed }, profile, memory, now);
  const eligible = new Set<RuleId>([...fresh.locked, ...fresh.manual]);
  for (const step of fresh.steps) {
    if (step.kind === "batch") for (const id of step.ruleIds) eligible.add(id);
    else if (step.kind === "fix" || step.kind === "show") eligible.add(step.ruleId);
  }
  const away = new Set(sessionLeftAlone.filter((id) => eligible.has(id)));
  const steps: GuidedStep[] = [];
  for (const step of fresh.steps) {
    if (step.kind === "batch") {
      const ruleIds = step.ruleIds.filter((id) => !away.has(id));
      if (ruleIds.length > 0) steps.push({ ...step, ruleIds });
    } else if ((step.kind === "fix" || step.kind === "show") && away.has(step.ruleId)) continue;
    else steps.push(step);
  }
  const rebuilt: GuidedPlan = { ...fresh, steps, locked: fresh.locked.filter((id) => !away.has(id)), manual: fresh.manual.filter((id) => !away.has(id)), leftAlone: [...fresh.leftAlone, ...away] };
  return tallyOf(rebuilt, report);
}

/** The tally the panel, the folded bar and the chat's closing line all read; null outside the chat phase or without a report. The chat state is unused, kept for the callers. */
export function chatTally(bridge: ChatBridge, report: ScanReport | null, licensed: boolean, profile: ExplainerProfile, _chat: ChatState, now: string): Tally | null {
  const plan = bridge.plan;
  if (plan === null || report === null) return null;
  return liveTally(plan, report, licensed, profile, bridge.memory(), now, bridge.leftAlone);
}

/** chatTally over the app's live report, licence and profile. */
export function usePanelTally(controller: GuidedController, chat: ChatState): Tally | null {
  const { scan, gate, settings, guidedMemory } = useApp();
  const bridge = controller.chat;
  const report = lastReport(scan.scan);
  const licensed = gate.licensed;
  const { profile } = settings;
  // guidedMemory is a dependency so a memory write outside the bridge recounts too.
  return useMemo(() => chatTally(bridge, report, licensed, profile, chat, new Date().toISOString()), [bridge, report, licensed, profile, chat, guidedMemory]);
}
