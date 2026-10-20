import type { Evidence } from "@talos/core";
import { Icon } from "./Icon";
import { ICONS } from "../app/icons";
import { POLICY_UNDO } from "./fix-copy";

export const POLICY_UNDO_HEADING = "Set by Talos Labs";
export const POLICY_UNDO_BODY = "Talos Labs set this password minimum. You can take it off again.";

/** True when the 017 evidence says the minimum on this Mac is the one Talos Labs added. */
export function setByApp(evidence: readonly Evidence[]): boolean {
  return evidence.some((e) => e.key === "setByApp" && e.value.kind === "bool" && e.value.value);
}

/** The 017 undo on the check's own page; it works after a relaunch because the collector reads the entry. */
export function PolicyUndoCard({ busy, onUndo }: { busy: boolean; onUndo(): void }) {
  return (
    <section className="card fix-card" aria-labelledby="policy-undo-heading">
      <h2 id="policy-undo-heading">{POLICY_UNDO_HEADING}</h2>
      <p>{POLICY_UNDO_BODY}</p>
      <div className="fix-action-row">
        <button
          type="button"
          className="button"
          onClick={() => {
            if (!busy) onUndo();
          }}
          aria-disabled={busy}
        >
          <Icon icon={ICONS.fix} /> {POLICY_UNDO.verb}…
        </button>
        <span className="fix-action-caption muted small">macOS may ask for your password.</span>
      </div>
    </section>
  );
}
