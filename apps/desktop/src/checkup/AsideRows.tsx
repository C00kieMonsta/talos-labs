import type { RuleId } from "@talos/core";
import { useApp } from "../app/context";
import { SEVERITY_ICONS } from "../app/icons";
import type { ChatHandlers } from "../chat/handlers";
import { Icon } from "../components/Icon";
import { RESULT, SHOW } from "../guided/copy";
import type { AsideRow } from "./aside";
import { asideLockedLineOf } from "./rows";
import { UnlockLine } from "./UnlockLine";

export interface AsideRowsProps {
  readonly rows: readonly AsideRow[];
  onDoNow(ruleId: RuleId): void;
  /** The free version's set-aside items drawn only as a count line (DESIGN-TIERS 1.2); 0 when licensed. */
  readonly lockedCount: number;
  readonly cardId: string;
  readonly unlockOpen: boolean;
  readonly handlers: Pick<ChatHandlers, "unlockToggle" | "licenceAccepted" | "navigate">;
}

/** The set-aside items under an empty list: the mark on a critical or high row, the headline, the reason line, "Do it now" or the do-it-yourself link, then the free count line. */
export function AsideRows({ rows, onDoNow, lockedCount, cardId, unlockOpen, handlers }: AsideRowsProps) {
  const { adapters } = useApp();
  const line = asideLockedLineOf(lockedCount, rows.length === 0);
  return (
    <>
      {rows.length > 0 && (
        <ul className="rows aside-list">
          {rows.map((row) => {
            const pane = row.route === "pane" ? row.pane : null;
            return (
              <li key={row.ruleId} className="row row-aside" data-sev={row.severity} data-rule-id={row.ruleId} data-reason={row.reason}>
                {(row.severity === "critical" || row.severity === "high") && <Icon icon={SEVERITY_ICONS[row.severity]} size={16} className="sev" />}
                <span className="row-text">{row.text}</span>
                <span className="row-note">{row.note}</span>
                {row.doNow && (
                  <button type="button" className="row-link" aria-label={`${RESULT.doNow}, ${row.text}`} onClick={() => onDoNow(row.ruleId)}>
                    {RESULT.doNow}
                  </button>
                )}
                {/* "Show me where" opens the pane and changes nothing; "Show me how" opens the finding's steps. */}
                {pane !== null && (
                  <button type="button" className="row-link" aria-label={`${SHOW.button}, ${row.text}`} onClick={() => void adapters.openSettingsPane(pane).catch(() => undefined)}>
                    {SHOW.button}
                  </button>
                )}
                {row.route === "steps" && (
                  <button type="button" className="row-link" aria-label={`${RESULT.showHow}, ${row.text}`} onClick={() => handlers.navigate({ name: "finding", ruleId: row.ruleId })}>
                    {RESULT.showHow}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {line !== null && <UnlockLine text={line} cardId={cardId} open={unlockOpen} handlers={handlers} alone={rows.length === 0} />}
    </>
  );
}
