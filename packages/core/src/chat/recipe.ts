import type { RuleId } from "../domain/finding";
import type { GuidedPlan } from "../guided/plan";
import type { Allowed } from "./allowed";
import type { ChatIntent } from "./intents";

/** The caps of the recipe document in DESIGN-ITERATION-5 section 8: the batchable set, the plan's one-at-a-time steps, the catalogue. */
export const RECIPE_LIMITS = { maxRun: 16, maxLater: 32, maxLocked: 36 } as const;

/** Why a step follows one card at a time; from the step's own shape, never from the model. */
export type LaterReason = "needs_choice" | "needs_passphrase" | "settings_link" | "permission" | "by_hand";

export interface RecipeLater {
  readonly ruleId: RuleId;
  readonly reason: LaterReason;
}

/** What the app derives after validation, draws as the checklist and shows read-only in Developer mode. Only run reaches Rust. */
export interface RecipeDocument {
  readonly version: 1;
  readonly reportId: string;
  /** "model" when a fix_recipe intent was given, "app" for the chip and the plainOutput paths. */
  readonly source: "model" | "app";
  /** The ticked batchable ids, each in allowed.batch, deduped, at most 16. */
  readonly run: readonly RuleId[];
  /** The plan's remaining steps in plan order, each with its reason, at most 32. */
  readonly later: readonly RecipeLater[];
  /** plan.locked; never drawn on the card. */
  readonly locked: readonly RuleId[];
}

/** The ids the model named that are still batchable; every id in allowed.batch when the app composes. */
function runFor(allowed: Allowed, intent: ChatIntent | null): RuleId[] {
  const named = intent === null ? allowed.batch : (intent.ruleIds ?? []).filter((id) => allowed.batch.includes(id));
  return [...new Set(named)].slice(0, RECIPE_LIMITS.maxRun);
}

/** Plan order; a fix step with a passphrase or a choice, a show step, and the permission step's unlocked ids; a choice-free fix step is not a later entry. Then the by-hand rules. */
function laterFor(plan: GuidedPlan, allowed: Allowed): RecipeLater[] {
  const out: RecipeLater[] = [];
  for (const step of plan.steps) {
    if (step.kind === "fix" && allowed.fix.includes(step.ruleId)) {
      if (step.passphrase) out.push({ ruleId: step.ruleId, reason: "needs_passphrase" });
      else if (step.choice.kind !== "none") out.push({ ruleId: step.ruleId, reason: "needs_choice" });
    } else if (step.kind === "show" && allowed.show.includes(step.ruleId)) {
      out.push({ ruleId: step.ruleId, reason: "settings_link" });
    } else if (step.kind === "permission") {
      for (const ruleId of step.unlocks) out.push({ ruleId, reason: "permission" });
    }
  }
  for (const ruleId of plan.manual) if (allowed.explain.includes(ruleId)) out.push({ ruleId, reason: "by_hand" });
  return out.slice(0, RECIPE_LIMITS.maxLater);
}

/** Pure. The document of DESIGN-ITERATION-5 section 8 from the plan, the allow-lists and the validated intent, or none for the app's own recipe. */
export function buildRecipe(plan: GuidedPlan, allowed: Allowed, report: { readonly reportId: string }, intent: ChatIntent | null): RecipeDocument {
  return {
    version: 1,
    reportId: report.reportId,
    source: intent === null ? "app" : "model",
    run: runFor(allowed, intent),
    later: laterFor(plan, allowed),
    locked: plan.locked.slice(0, RECIPE_LIMITS.maxLocked),
  };
}
