import type { RuleId } from "@talos/core";
import { SEVERITY_ICONS } from "../app/icons";
import { Icon } from "../components/Icon";
import { RESULT } from "../guided/copy";
import type { AsideRow } from "./aside";

/** The set-aside items under an empty list: the mark on a critical or high row, the headline, the reason line, "Do it now" on a put-off row. */
export function AsideRows({ rows, onDoNow }: { rows: readonly AsideRow[]; onDoNow(ruleId: RuleId): void }) {
  return (
    <ul className="rows aside-list">
      {rows.map((row) => (
        <li key={row.ruleId} className="row row-aside" data-sev={row.severity} data-rule-id={row.ruleId} data-reason={row.reason}>
          {(row.severity === "critical" || row.severity === "high") && <Icon icon={SEVERITY_ICONS[row.severity]} size={16} className="sev" />}
          <span className="row-text">{row.text}</span>
          <span className="row-note">{row.note}</span>
          {row.doNow && (
            <button type="button" className="row-link" aria-label={`${RESULT.doNow}, ${row.text}`} onClick={() => onDoNow(row.ruleId)}>
              {RESULT.doNow}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
