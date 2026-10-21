import { describe, expect, it } from "vitest";
import { entitled } from "../../src/license/entitled";
import type { Feature, LicenseState } from "../../src/ports/license-port";

const FEATURES: readonly Feature[] = ["all_fixes", "recheck", "watch", "remote_ai"];

describe("entitled", () => {
  const valid: LicenseState = {
    status: "valid",
    payload: { v: 1, lid: "x", product: "talos-desktop", plan: "personal", seats: 1, issuedAt: "2026-10-15", updatesUntil: "2027-10-15", tag: "00000000" },
  };
  const business: LicenseState = { ...valid, payload: { ...valid.payload, plan: "business", seats: 5 } };
  const states: readonly LicenseState[] = [
    { status: "none" },
    { status: "invalid", reason: "signature" },
    { status: "invalid", reason: "build_too_new" },
    { status: "invalid", reason: "revoked" },
    valid,
    business,
  ];

  it("matrix: every feature follows the valid status", () => {
    for (const state of states) {
      for (const feature of FEATURES) {
        expect(entitled(state, feature), `${state.status} ${feature}`).toBe(state.status === "valid");
      }
    }
  });

  it("explainer is no longer a feature", () => {
    // @ts-expect-error "explainer" was never a Feature; remote AI is remote_ai (DESIGN-TIERS 2.1).
    expect(entitled(valid, "explainer")).toBe(true);
  });
});
