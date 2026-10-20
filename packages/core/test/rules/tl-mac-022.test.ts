import { describe, expect, it } from "vitest";
import { DEV_MACHINE } from "../../src/fixtures/dev-machine";
import { HARDENED } from "../../src/fixtures/hardened";
import { UNSIGNED_BUILD } from "../../src/fixtures/unsigned-build";
import { TL_MAC_022 } from "../../src/rules/macos/tl-mac-022";
import { describeRule, patchSection } from "../helpers";

describeRule(TL_MAC_022, [
  {
    name: "pass when File Sharing is off",
    state: HARDENED,
    status: "pass",
    keys: ["enabled", "shareCount", "guestShareCount"],
    kinds: ["bool", "number", "number"],
  },
  {
    name: "fail when a share is open to Everyone and sharing is on",
    state: DEV_MACHINE,
    status: "fail",
    keys: ["enabled", "shareCount", "guestShareCount", "sharePath"],
    kinds: ["bool", "number", "number", "path"],
  },
  {
    name: "pass when sharing is on but no share is open to Everyone",
    state: patchSection(HARDENED, "fileSharing", { enabled: true, shares: [{ path: "/Users/sam/Public", guestAccess: false }] }),
    status: "pass",
    keys: ["enabled", "shareCount", "guestShareCount"],
  },
  {
    name: "pass when a share is open to Everyone but sharing is off",
    state: patchSection(HARDENED, "fileSharing", { enabled: false, shares: [{ path: "/Users/sam/Public", guestAccess: true }] }),
    status: "pass",
    keys: ["enabled", "shareCount", "guestShareCount", "sharePath"],
  },
  {
    name: "unknown with the listeners reason when a share is open to Everyone and the socket table is hidden",
    state: UNSIGNED_BUILD,
    status: "unknown",
    reason: "permission_denied",
    keys: ["shareCount", "guestShareCount", "sharePath"],
    kinds: ["number", "number", "path"],
  },
  {
    name: "pass when the socket table is hidden and no share is open to Everyone",
    state: patchSection(UNSIGNED_BUILD, "fileSharing", { shares: [{ path: "/Users/alice/Public", guestAccess: false }] }),
    status: "pass",
    keys: ["shareCount", "guestShareCount"],
  },
  {
    name: "pass when the socket table is hidden and nothing is shared",
    state: patchSection(UNSIGNED_BUILD, "fileSharing", { shares: [] }),
    status: "pass",
    keys: ["shareCount", "guestShareCount"],
  },
  {
    name: "unknown indeterminate when enabled is null but the listeners section read",
    state: patchSection(DEV_MACHINE, "fileSharing", { enabled: null }),
    status: "unknown",
    reason: "indeterminate",
    keys: ["shareCount", "guestShareCount", "sharePath"],
  },
]);

describe("TL-MAC-022 text matches what the rule reads", () => {
  it("cites 2.13.2 only and sends the user to the folder's Everyone setting", () => {
    expect(TL_MAC_022.cis).toBe("2.13.2");
    expect(TL_MAC_022.fix.settingsPane).toBe("sharing");
    expect(TL_MAC_022.fix.steps[0]).toContain("Everyone to No Access");
  });

  it("never sends the reader to the Users & Groups guest switch, which the rule does not read", () => {
    expect(TL_MAC_022.fix.steps.some((step) => step.includes("guest"))).toBe(false);
    expect(TL_MAC_022.fix.steps).toHaveLength(2);
    expect(TL_MAC_022.fix.settingsPath).not.toContain("Users & Groups");
  });
});
