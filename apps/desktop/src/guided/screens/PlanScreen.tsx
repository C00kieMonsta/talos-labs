import type { GuidedPlan } from "@talos/core";
import { SEVERITY_ICONS } from "../../app/icons";
import { Icon } from "../../components/Icon";
import { DailyCard } from "../../daily/DailyCard";
import { useDaily } from "../../daily/useDaily";
import { GuidedList } from "../GuidedList";
import { StepFrame } from "../StepFrame";
import { PLAN } from "../copy";
import { guidedFor, planText, ruleIdsOf, severityFor } from "../plan";

/** Shown once per check-up: the counts, "Let's go" and the list behind "Show me the list". */
export function PlanScreen({ plan, listOpen, same, progress, onGo, onToggleList }: { plan: GuidedPlan; listOpen: boolean; same: boolean; progress: { done: number; of: number }; onGo(): void; onToggleList(): void }) {
  const { title, body } = planText(plan, same);
  const urgent = plan.steps.some((step) => ruleIdsOf(step).some((id) => severityFor(id) === "critical"));
  const rows = plan.steps.flatMap((step) =>
    ruleIdsOf(step).map((id) => ({ key: `${step.id}:${id}`, text: guidedFor(id).headline, icon: "bullet" as const, tag: step.kind === "show" ? PLAN.showWhere : PLAN.doThis })),
  );
  // The daily line (DESIGN-DAILY section 3): under the body, never a control, not on an act-now day (the fishy flow is the path) and not without a row today.
  const daily = useDaily();
  return (
    <StepFrame
      progress={progress}
      title={title}
      body={
        urgent || body.length > 0 ? (
          <>
            {urgent && (
              <p className="guided-urgent">
                <Icon icon={SEVERITY_ICONS.critical} size={16} className="guided-urgent-icon" />
                <span>{PLAN.urgent}</span>
              </p>
            )}
            {body.length > 0 && <p>{body}</p>}
          </>
        ) : null
      }
      primary={{ label: PLAN.go, onClick: onGo }}
      link={rows.length > 0 ? { label: PLAN.list, onClick: onToggleList } : null}
      className="guided-plan"
    >
      {daily.reading !== null && daily.reading.kind !== "act" && daily.reading.kind !== "none" && <DailyCard size="line" reading={daily.reading} doc={daily.doc} plan={plan} report={daily.report} />}
      {listOpen && <GuidedList rows={rows} label="The plan" />}
    </StepFrame>
  );
}
