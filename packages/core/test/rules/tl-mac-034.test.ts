import { describe, expect, it } from "vitest";
import { DEV_MACHINE } from "../../src/fixtures/dev-machine";
import { HARDENED } from "../../src/fixtures/hardened";
import { TL_MAC_034 } from "../../src/rules/macos/tl-mac-034";
import { describeRule, patchSection } from "../helpers";

describeRule(TL_MAC_034, [
  { name: "pass when off", state: HARDENED, status: "pass", keys: ["internetSharing", "internetSharingServiceLoaded"], kinds: ["enum", "bool"] },
  { name: "pass when the domain is absent", state: DEV_MACHINE, status: "pass", keys: ["internetSharing", "internetSharingServiceLoaded"], kinds: ["enum", "bool"] },
  { name: "fail when on", state: patchSection(HARDENED, "remoteAccess", { internetSharing: true }), status: "fail", keys: ["internetSharing", "internetSharingServiceLoaded"], kinds: ["enum", "bool"] },
  { name: "fail when the daemon is running with the switch off", state: patchSection(HARDENED, "remoteAccess", { internetSharingService: { serviceLoaded: true, listeningPort: null } }), status: "fail", keys: ["internetSharing", "internetSharingServiceLoaded"], kinds: ["enum", "bool"] },
  { name: "pass when the daemon state is unknown", state: patchSection(HARDENED, "remoteAccess", { internetSharingService: { serviceLoaded: null, listeningPort: null } }), status: "pass", keys: ["internetSharing"], kinds: ["enum"] },
  { name: "pass when the daemon field is null", state: patchSection(HARDENED, "remoteAccess", { internetSharingService: null }), status: "pass", keys: ["internetSharing"], kinds: ["enum"] },
]);

describe("TL-MAC-034 text", () => {
  it("cites 2.3.3.7 with an admin in-app fix that keeps the Sharing pane and the tri vocabulary declared", () => {
    expect(TL_MAC_034.cis).toBe("2.3.3.7");
    expect(TL_MAC_034.fix.apply).toEqual({
      kind: "in_app",
      choice: "none",
      passphrase: false,
      needsPassword: true,
      recheck: ["remoteAccess"],
      confirmTitle: "Keep its internet to itself?",
      confirmVerb: "Turn it off",
      confirmNote: "Devices that share this Mac's internet drop off.",
      reversible: "You can turn it back on in System Settings > General > Sharing > Internet Sharing.",
    });
    expect(TL_MAC_034.fix.sideEffects).toBe("workflow");
    expect(TL_MAC_034.fix.settingsPane).toBe("sharing");
    expect(TL_MAC_034.fix.summary).toBe("Turn Internet Sharing off.");
    expect(TL_MAC_034.evidenceVocabulary["internetSharing"]).toEqual(["true", "false", "unset"]);
    expect(TL_MAC_034.guided.headline).toBe("Your Mac is passing its internet on to others");
    expect(TL_MAC_034.guided.verb).toBe("Turn it off");
    expect(TL_MAC_034.guided.where).toBeNull();
  });
});
