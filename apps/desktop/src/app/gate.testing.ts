import type { LicenseState, ScanReport } from "@talos/core";
import { buildGate } from "./gate";
import type { Gate } from "./gate";

/** A valid key's state for tests; nothing checks its signature here. */
export const VALID_TEST_LICENSE: LicenseState = {
  status: "valid",
  payload: { v: 1, lid: "TEST", product: "talos-desktop", plan: "personal", seats: 1, issuedAt: "2026-01-01", updatesUntil: "2027-01-01", tag: "00000000" },
};

/** A Gate for tests, built by buildGate so it follows the shape; licensed with a fixed valid key, or none. */
export function stubGate(licensed: boolean, report: ScanReport | null = null): Gate {
  return buildGate(report, licensed ? VALID_TEST_LICENSE : { status: "none" });
}
