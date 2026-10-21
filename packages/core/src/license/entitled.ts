import type { Feature, LicenseState } from "../ports/license-port";

/** Any valid licence unlocks every feature: all_fixes, recheck, watch and remote_ai. plan and seats are informational in v0.1. */
export function entitled(state: LicenseState, feature: Feature): boolean {
  void feature;
  return state.status === "valid";
}
