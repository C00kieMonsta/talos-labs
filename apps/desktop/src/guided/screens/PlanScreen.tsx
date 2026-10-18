import type { GuidedPlan } from "@talos/core";
import { SEVERITY_ICONS } from "../../app/icons";
import { Icon } from "../../components/Icon";
import { GuidedModelBlock } from "../../components/GuidedModelBlock";
import { DailyLine, drawsDailyLine } from "../../daily/DailyCard";
import { useDaily } from "../../daily/useDaily";
import { useBrief } from "../../scan/useBrief";
import { GuidedList } from "../GuidedList";
import { StepFrame } from "../StepFrame";
import { PLAN } from "../copy";
import { guidedFor, planText, ruleIdsOf, severityFor } from "../plan";

/** Shown once per check-up: the counts, "Let's go" and the list behind "Show me the list". */
export function PlanScreen({ plan, listOpen, same, progress, onGo, onToggleList }: { plan: GuidedPlan; listOpen: boolean; same: boolean; progress: { done: number; of: number }; onGo(): void; onToggleList(): void }) {
  const { title, body } = planText(plan, same);
  const critical = plan.steps.some((step) => ruleIdsOf(step).some((id) => severityFor(id) === "critical"));
  // The urgent line is singular when the plan names one thing.
  const urgent = critical ? (plan.steps.flatMap(ruleIdsOf).length === 1 ? PLAN.urgentOne : PLAN.urgent) : null;
  const rows = plan.steps.flatMap((step) =>
    ruleIdsOf(step).map((id) => ({ key: `${step.id}:${id}`, text: guidedFor(id).headline, icon: "bullet" as const, tag: step.kind === "show" ? PLAN.showWhere : PLAN.doThis })),
  );
  // The daily line (DESIGN-DAILY section 3): under the body, never a control, not on an act-now day (the fishy flow is the path) and not without a row today.
  const daily = useDaily();
  // The plan reading (DESIGN-AI-PRESENCE moment 1): below the link, so it may land while the screen is on view.
  const brief = useBrief("plan");
  const model = brief.kind === "ready" && brief.value.summary !== null ? <GuidedModelBlock className="guided-plan-brief" text={brief.value.summary} provider={brief.provider} /> : undefined;
  return (
    <StepFrame
      progress={progress}
      title={title}
      body={
        urgent !== null || body.length > 0 ? (
          <>
            {urgent !== null && (
              <p className="guided-urgent">
                <Icon icon={SEVERITY_ICONS.critical} size={16} className="guided-urgent-icon" />
                <span>{urgent}</span>
              </p>
            )}
            {body.length > 0 && <p>{body}</p>}
          </>
        ) : null
      }
      primary={{ label: PLAN.go, onClick: onGo }}
      link={rows.length > 0 ? { label: listOpen ? PLAN.hideList : PLAN.list, onClick: onToggleList } : null}
      model={model}
      className="guided-plan"
    >
      {drawsDailyLine(daily.reading) && <DailyLine reading={daily.reading} />}
      {listOpen && <GuidedList rows={rows} label="The plan" />}
    </StepFrame>
  );
}
