import { useState } from "react";
import type { RuleId } from "@talos/core";
import { GuidedModelBlock } from "../components/GuidedModelBlock";
import { stepLineFor, useBrief } from "../scan/useBrief";
import type { ExplainerProvider } from "../settings";

/**
 * One line for you on a step (docs/DESIGN-AI-PRESENCE.md moment 2), captured at mount: a line that lands while the
 * step is on view waits for the next step, so nothing shifts. It goes when the reading goes (AI off, Disconnect).
 */
export function StepLine({ ruleId }: { ruleId: RuleId | null }) {
  const view = useBrief("plan");
  const [captured] = useState<{ readonly text: string; readonly provider: ExplainerProvider } | null>(() => {
    const line = stepLineFor(view, ruleId);
    return line === null || view.kind !== "ready" ? null : { text: line.line, provider: view.provider };
  });
  if (captured === null || view.kind !== "ready") return null;
  return <GuidedModelBlock className="guided-step-line" text={captured.text} provider={captured.provider} />;
}
