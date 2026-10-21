import type { Feature, LicenseState, RuleId, ScanReport } from "@talos/core";
import { entitled, hiddenRuleIds } from "@talos/core";
import type { AppSettings } from "../settings";

export interface Gate {
  readonly licensed: boolean;
  has(feature: Feature): boolean;
  /** hiddenRuleIds(report, licensed): the failing rules shown only as a count. Empty when licensed or before a report. */
  readonly hidden: readonly RuleId[];
  /** True when ruleId is in hidden. */
  isHidden(ruleId: RuleId): boolean;
  /** true while the menu bar watch is part of the full version the person does not hold. */
  readonly watchLocked: boolean;
}

/** The one predicate for every "watch on" string: the person's switch and the licence. */
export function watchActive(settings: Pick<AppSettings, "watch">, gate: Pick<Gate, "watchLocked">): boolean {
  return settings.watch.enabled && !gate.watchLocked;
}

export function buildGate(report: ScanReport | null, license: LicenseState): Gate {
  const licensed = license.status === "valid";
  const hidden = report === null ? [] : hiddenRuleIds(report, licensed);
  const has = (feature: Feature): boolean => entitled(license, feature);
  return {
    licensed,
    has,
    hidden,
    isHidden: (ruleId) => hidden.includes(ruleId),
    watchLocked: !licensed,
  };
}
