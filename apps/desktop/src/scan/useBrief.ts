import { useEffect } from "react";
import type { Checkup, CheckupStepLine, RuleId } from "@talos/core";
import { useApp } from "../app/context";
import type { BriefMoment, BriefProvider } from "./machine";

/** What a screen reads of a brief slot (docs/design/DESIGN-AI-PRESENCE.md section 2, the state machines). */
export type BriefView = { readonly kind: "hidden" } | { readonly kind: "writing" } | { readonly kind: "failed" } | { readonly kind: "ready"; readonly value: Checkup; readonly provider: BriefProvider; readonly key: string };

const HIDDEN: BriefView = { kind: "hidden" };

/**
 * The slot for `moment`: hidden when AI is off, the provider is not available, no report is held, or the slot is
 * null. A recheck carries the brief too, so a step's recheck does not blank the reading. A slot served from the file
 * before anything probed asks for the probe once, as the Explain disclosure does.
 */
export function useBrief(moment: BriefMoment): BriefView {
  const { scan, settings, ai } = useApp();
  const state = scan.scan;
  const slot = state.kind === "ready" || state.kind === "rechecking" ? state.brief[moment] : null;
  const aiEnabled = settings.explainer.aiEnabled;
  const availability = ai.availability;
  useEffect(() => {
    if (aiEnabled && slot !== null && availability === null) void ai.probe();
  }, [aiEnabled, slot, availability, ai]);
  if (!aiEnabled || availability !== "available" || slot === null) return HIDDEN;
  if (slot.kind === "writing") return { kind: "writing" };
  if (slot.kind === "failed" || slot.value === null || slot.provider === null) return { kind: "failed" };
  return { kind: "ready", value: slot.value, provider: slot.provider, key: slot.key };
}

/** The cached line for one rule, or null when the plan reading is not ready or has none for it. */
export function stepLineFor(view: BriefView, ruleId: RuleId | null): CheckupStepLine | null {
  if (view.kind !== "ready" || ruleId === null) return null;
  return view.value.stepLines.find((line) => line.ruleId === ruleId) ?? null;
}
