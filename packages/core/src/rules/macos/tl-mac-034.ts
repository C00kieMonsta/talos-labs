import type { Rule } from "../../domain/rule";
import { ev, fail, MACOS_ONLY, pass, section, TRI_VOCABULARY } from "../helpers";

export const TL_MAC_034: Rule = {
  id: "TL-MAC-034",
  title: "Internet Sharing is off",
  failTitle: "Internet Sharing is on",
  severity: "medium",
  category: "sharing",
  cis: "2.3.3.7",
  os: MACOS_ONLY,
  requires: ["remoteAccess"],
  evidenceKeys: ["internetSharing", "internetSharingServiceLoaded"],
  evidenceVocabulary: { internetSharing: TRI_VOCABULARY },
  explanation:
    "Internet Sharing turns this Mac into a router for other devices over Wi-Fi, Ethernet or Bluetooth. Every device that joins sits one hop from this Mac's files, and the Wi-Fi it creates is visible to anyone nearby.",
  guided: {
    headline: "Your Mac is passing its internet on to others",
    why: "Anyone on your network could use that to get in.",
    verb: "Turn it off",
    done: "Done. Your Mac keeps its internet to itself now.",
    where: null,
  },
  fix: {
    summary: "Turn Internet Sharing off.",
    settingsPath: ["System Settings", "General", "Sharing", "Internet Sharing"],
    settingsPane: "sharing",
    commands: [],
    steps: ["Open System Settings, then General, then Sharing, and switch Internet Sharing off."],
    verify: "Sharing shows Internet Sharing off and the check-up passes.",
    effort: "two_minutes",
    sideEffects: "workflow",
    apply: {
      kind: "in_app",
      choice: "none",
      passphrase: false,
      needsPassword: true,
      recheck: ["remoteAccess"],
      confirmTitle: "Keep its internet to itself?",
      confirmVerb: "Turn it off",
      confirmNote: "Devices that share this Mac's internet drop off.",
      reversible: "You can switch it on again in System Settings > General > Sharing.",
    },
  },
  evaluate(state) {
    const data = section(state, "remoteAccess");
    const evidence = [ev.tri("internetSharing", "Internet Sharing on", data.internetSharing)];
    // The daemon row is drawn whenever launchctl answered, so a fail with the switch off is explained.
    const serviceLoaded = data.internetSharingService?.serviceLoaded ?? null;
    if (serviceLoaded !== null) {
      evidence.push(ev.bool("internetSharingServiceLoaded", "Internet Sharing service running", serviceLoaded));
    }
    return data.internetSharing === true || serviceLoaded === true ? fail(evidence) : pass(evidence);
  },
};
