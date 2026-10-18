import type { Rule } from "../../domain/rule";
import { ev, fail, MACOS_ONLY, pass, section } from "../helpers";

export const AIRDROP_VOCABULARY: readonly string[] = ["everyone", "contacts_only", "off", "unset"];

export const TL_MAC_032: Rule = {
  id: "TL-MAC-032",
  title: "AirDrop is limited to people you know",
  failTitle: "AirDrop is open to everyone",
  severity: "medium",
  category: "sharing",
  cis: "2.3.1.1",
  os: MACOS_ONLY,
  requires: ["remoteAccess"],
  evidenceKeys: ["airdrop"],
  evidenceVocabulary: { airdrop: AIRDROP_VOCABULARY },
  explanation:
    "AirDrop set to Everyone lets any Mac, iPhone or iPad nearby offer this Mac a file or a picture with one tap, and the request pops up over whatever you are doing. In a cafe, on a train or in a hotel that means strangers. Contacts Only keeps the same convenience for the people in your address book. The benchmark asks for AirDrop to be off; this check accepts Contacts Only, because that is the setting most people can live with.",
  guided: {
    headline: "Anyone nearby can send you files",
    why: "Strangers can push files and pictures to your Mac.",
    verb: "Turn it off",
    done: "Done. Only people you know can send you files now.",
    where: null,
  },
  fix: {
    summary: "Turn AirDrop off.",
    settingsPath: ["System Settings", "General", "AirDrop & Handoff"],
    settingsPane: "airdrop",
    commands: [],
    steps: [
      "Open System Settings, then General, then AirDrop & Handoff, and set AirDrop to Contacts Only.",
      "If you never use AirDrop, choose No One instead.",
      "The AirDrop menu offers Everyone for 10 Minutes; it switches back on its own, so a one-off choice there is fine.",
    ],
    verify: "Run the check-up again; AirDrop reads Contacts Only or off.",
    effort: "two_minutes",
    sideEffects: "workflow",
    apply: {
      kind: "in_app",
      choice: "none",
      passphrase: false,
      needsPassword: false,
      recheck: ["remoteAccess"],
      confirmTitle: "Turn AirDrop off?",
      confirmVerb: "Turn it off",
      confirmNote: "AirDrop and Handoff restart for a moment.",
      reversible: "You can pick Contacts Only or Everyone again in System Settings > General > AirDrop & Handoff.",
    },
  },
  evaluate(state) {
    const data = section(state, "remoteAccess");
    const evidence = [ev.enum("airdrop", "AirDrop", data.airdrop)];
    return data.airdrop === "everyone" ? fail(evidence) : pass(evidence);
  },
};
