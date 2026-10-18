import type { ExplainerProvider } from "../settings";
import { ModelText } from "./ModelText";

/**
 * One model block (docs/DESIGN-AI-PRESENCE.md section 5): the text through ModelText as text nodes only under the
 * left rule. No badge since 2026-10-18; data-provider names the model for the harness. Never a control.
 */
export function GuidedModelBlock({ text, provider, className }: { text: string; provider: ExplainerProvider; className: string }) {
  return (
    <div className={`guided-model ${className}`} data-provider={provider}>
      <ModelText text={text} />
    </div>
  );
}
