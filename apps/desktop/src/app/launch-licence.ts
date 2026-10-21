import type { LicenseState } from "@talos/core";
import { adapters } from "./container";

/** The licence read before the first render (DESIGN-TIERS 2.7); read is false when the read failed or ran past its limit. */
export interface LaunchLicence {
  readonly state: LicenseState;
  readonly read: boolean;
}

/** How long main.tsx waits for the licence before it mounts App anyway. */
export const LAUNCH_LICENCE_MS = 3000;

/** Reads the licence before App mounts, so the first render already uses the explainer the licence allows. */
export function readLaunchLicence(limitMs: number = LAUNCH_LICENCE_MS): Promise<LaunchLicence> {
  const none: LaunchLicence = { state: { status: "none" }, read: false };
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(none), limitMs);
    adapters.license.current().then(
      (state) => {
        clearTimeout(timer);
        resolve({ state, read: true });
      },
      () => {
        clearTimeout(timer);
        resolve(none);
      },
    );
  });
}
