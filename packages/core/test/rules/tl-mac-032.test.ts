import { describe, expect, it } from "vitest";
import { DEV_MACHINE } from "../../src/fixtures/dev-machine";
import { FRESH_INSTALL } from "../../src/fixtures/fresh-install";
import { HARDENED } from "../../src/fixtures/hardened";
import { AIRDROP_VOCABULARY, TL_MAC_032 } from "../../src/rules/macos/tl-mac-032";
import { describeRule, patchSection } from "../helpers";

describeRule(TL_MAC_032, [
  { name: "pass on Contacts Only", state: HARDENED, status: "pass", keys: ["airdrop"], kinds: ["enum"] },
  { name: "fail on Everyone", state: DEV_MACHINE, status: "fail", keys: ["airdrop"], kinds: ["enum"] },
  { name: "pass on Off", state: patchSection(HARDENED, "remoteAccess", { airdrop: "off" }), status: "pass", keys: ["airdrop"] },
  { name: "pass when the key is unset", state: FRESH_INSTALL, status: "pass", keys: ["airdrop"] },
]);

describe("TL-MAC-032 text", () => {
  it("is a partial pin on 2.3.1.1 with an in-app fix that keeps the AirDrop pane and declares every mode", () => {
    expect(TL_MAC_032.cis).toBe("2.3.1.1");
    expect(TL_MAC_032.fix.apply).toEqual({
      kind: "in_app",
      choice: "none",
      passphrase: false,
      needsPassword: false,
      recheck: ["remoteAccess"],
      confirmTitle: "Turn AirDrop off?",
      confirmVerb: "Turn it off",
      confirmNote: "AirDrop and Handoff restart for a moment.",
      reversible: "You can pick Contacts Only again in the same pane.",
    });
    expect(TL_MAC_032.fix.settingsPane).toBe("airdrop");
    expect(TL_MAC_032.fix.summary).toBe("Turn AirDrop off.");
    expect(TL_MAC_032.evidenceVocabulary["airdrop"]).toEqual(AIRDROP_VOCABULARY);
    expect(AIRDROP_VOCABULARY).toEqual(["everyone", "contacts_only", "off", "unset"]);
    expect(TL_MAC_032.guided.headline).toBe("Anyone nearby can send you files");
    expect(TL_MAC_032.guided.verb).toBe("Turn it off");
    expect(TL_MAC_032.guided.where).toBeNull();
    expect(TL_MAC_032.fix.steps[0]).toContain("Contacts Only");
    expect(TL_MAC_032.fix.steps).toHaveLength(2);
    expect(TL_MAC_032.fix.steps[1]).toContain("No One");
    expect(TL_MAC_032.guided.done).toBe("Done. AirDrop is off, so nobody can send you files.");
  });
});
