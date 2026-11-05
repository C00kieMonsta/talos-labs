import { MODEL_MARK_NAMES } from "../app/labels";
import type { ExplainerProvider } from "../settings";
import { ModelText } from "./ModelText";

/**
 * One model block (docs/design/DESIGN-AI-PRESENCE.md section 5): the text through ModelText as text nodes only under the
 * left rule. The hidden mark names the model for screen readers; data-provider names it for the harness. Never a control.
 */
export function GuidedModelBlock({ text, provider, className }: { text: string; provider: ExplainerProvider; className: string }) {
  return (
    <div className={`guided-model ${className}`} data-provider={provider}>
      <span className="visually-hidden">{MODEL_MARK_NAMES[provider]}</span>
      <ModelText text={text} />
    </div>
  );
}
