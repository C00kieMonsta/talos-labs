import type { Finding, RuleId } from "@talos/core";
import type { MouseEvent } from "react";
import { FIX_COST_ICONS, ICONS, SEVERITY_ICONS } from "../app/icons";
import type { FixCostKey } from "../app/icons";
import { UNKNOWN_REASON_LABELS } from "../app/labels";
import { Icon } from "./Icon";
import { SeverityBadge } from "./SeverityBadge";

export const FIX_COST_LABELS: Readonly<Record<FixCostKey, string>> = {
  in_app: "Fix in app",
  deep_link: "Open System Settings",
  manual: "Steps",
};

/** The fix-cost word's key; without in-app fixes an in-app rule reads as its pane, else as steps. */
export function costKeyFor(finding: Pick<Finding, "fix">, inApp: boolean): FixCostKey {
  const kind = finding.fix.apply.kind;
  if (kind !== "in_app" || inApp) return kind;
  return finding.fix.settingsPane !== null ? "deep_link" : "manual";
}

/**
 * A finding row: the 27 px severity mark, the headline over its reason line and the fix-cost
 * word, the severity tag at the right, a chevron at the end. The headline link stretches over the row,
 * so the whole row opens the finding; the action lives on the finding, where the fix card leads with it.
 */
export function FindingCard({
  finding,
  rank,
  reasonLabel,
  pill,
  note,
  inApp = true,
  onOpen,
}: {
  finding: Finding;
  rank?: number;
  /** Replaces the generic reason label for an unknown finding. */
  reasonLabel?: string;
  /** "Left alone": the person chose to leave this check (DESIGN-ACCEPT.md section 3, item 7). */
  pill?: string;
  /** A line under the headline, such as why the row is set aside. */
  note?: string;
  /** False while in-app fixes are in the full version the person does not hold. */
  inApp?: boolean;
  onOpen(ruleId: RuleId): void;
}) {
  const kind = costKeyFor(finding, inApp);
  function open(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    onOpen(finding.ruleId);
  }
  return (
    <article className={`finding-row finding-card finding-${finding.status} finding-sev-${finding.severity}`} data-rule-id={finding.ruleId}>
      <span className={`finding-mark finding-mark-${finding.severity}`} aria-hidden="true">
        <Icon icon={SEVERITY_ICONS[finding.severity]} />
      </span>
      <div className="finding-row-content">
        <a className="finding-card-title" href={`#finding/${finding.ruleId}`} onClick={open}>
          {finding.headline}
        </a>
        <div className="finding-row-meta">
          {finding.status === "unknown" && finding.unknownReason !== null && (
            <p className="finding-card-reason">{reasonLabel ?? UNKNOWN_REASON_LABELS[finding.unknownReason]}</p>
          )}
          {note !== undefined && <p className="finding-card-note">{note}</p>}
          <span className="finding-card-cost">
            <Icon icon={FIX_COST_ICONS[kind]} />
            {FIX_COST_LABELS[kind]}
          </span>
        </div>
      </div>
      <div className="finding-row-trail">
        {pill !== undefined && <span className="badge badge-left-alone">{pill}</span>}
        {rank !== undefined && (
          <span className="badge badge-rank">
            AI #{rank}
            <span className="visually-hidden">, suggested by your AI</span>
          </span>
        )}
        <SeverityBadge severity={finding.severity} icon={false} />
      </div>
      <Icon icon={ICONS.chevronRight} className="finding-card-chevron" />
    </article>
  );
}

/** Three inset bars where a row will land. */
export function FindingCardSkeleton() {
  return (
    <div className="finding-row finding-card finding-card-skeleton skeleton" role="status" aria-live="polite">
      <span className="skeleton-bar" aria-hidden="true" />
      <span className="skeleton-bar" aria-hidden="true" />
      <span className="skeleton-bar" aria-hidden="true" />
      <span className="visually-hidden">Loading</span>
    </div>
  );
}
