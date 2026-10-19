import { parseLicense } from "@talos/core";
import { describe, expect, it } from "vitest";
import { LICENSE_PUBLIC_KEY_HEX } from "./public-key";
import { createVerifier } from "./verifier";
import { EXPECTED_KEY, VECTOR_PAYLOAD, VECTOR_PUBLIC_KEY_HEX } from "./vector";

/** Pins this app to the shop's issuer: the key the shop's test produces must parse here. */
describe("the shared vector", () => {
  it("accepts the shop's fixed key under the fixture public key", () => {
    const state = parseLicense(EXPECTED_KEY, createVerifier(VECTOR_PUBLIC_KEY_HEX), "2026-10-18", new Set());
    expect(state).toEqual({ status: "valid", payload: VECTOR_PAYLOAD });
  });

  it("is a build_too_new past updatesUntil and revoked when listed", () => {
    const verify = createVerifier(VECTOR_PUBLIC_KEY_HEX);
    expect(parseLicense(EXPECTED_KEY, verify, "2027-10-19", new Set())).toEqual({
      status: "invalid",
      reason: "build_too_new",
    });
    expect(parseLicense(EXPECTED_KEY, verify, "2026-10-18", new Set([VECTOR_PAYLOAD.lid]))).toEqual({
      status: "invalid",
      reason: "revoked",
    });
  });

  it("is not the shipped key", () => {
    expect(VECTOR_PUBLIC_KEY_HEX).not.toBe(LICENSE_PUBLIC_KEY_HEX);
  });
});
