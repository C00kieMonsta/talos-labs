import { aiBadge } from "../app/labels";
import type { ExplainerProvider } from "../settings";
import { ModelText } from "./ModelText";

/**
 * One model block (docs/DESIGN-AI-PRESENCE.md section 5): the text through ModelText as text nodes only, then the
 * full badge. The .guided-model and .chat-badge rules live in styles/chat.css and are global. Never a control.
 */
export function GuidedModelBlock({ text, provider, className }: { text: string; provider: ExplainerProvider; className: string }) {
  return (
    <div className={`guided-model ${className}`}>
      <ModelText text={text} />
      <p className="chat-badge">{aiBadge(provider)}</p>
    </div>
  );
}
