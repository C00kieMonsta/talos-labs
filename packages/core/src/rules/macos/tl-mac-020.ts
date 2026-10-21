import type { Rule } from "../../domain/rule";
import { ev, MACOS_ONLY, pass, section } from "../helpers";
import { remoteServiceOutcome } from "./tl-mac-019";

export const TL_MAC_020: Rule = {
  id: "TL-MAC-020",
  title: "Screen Sharing is off",
  failTitle: "Screen Sharing is on",
  severity: "high",
  category: "remote_access",
  cis: "2.3.3.1",
  os: MACOS_ONLY,
  requires: ["remoteAccess"],
  evidenceKeys: ["serviceLoaded", "listeningPort", "coveredByRemoteManagement"],
  evidenceVocabulary: {},
  explanation:
    "Screen Sharing lets another computer see and control your screen over the network. Left on, it is a way for anyone with your password to use the Mac as if they were sitting at it.",
  guided: {
    headline: "Others can see your screen over the network",
    why: "Screen Sharing lets someone watch and control your Mac.",
    verb: "Show me where",
    done: "Done. Screen Sharing is off.",
    where: "If \"Remote Management\" is on, switch it off first. Then switch off \"Screen Sharing\".",
  },
  fix: {
    summary: "Turn off Screen Sharing in the Sharing settings.",
    settingsPath: ["System Settings", "General", "Sharing", "Screen Sharing"],
    settingsPane: "sharing",
    commands: [],
    steps: [
      "Open System Settings, then General, then Sharing.",
      "If Remote Management is on, switch that off first; it includes Screen Sharing and keeps its switch greyed out.",
      "Switch off Screen Sharing.",
    ],
    verify: "Sharing shows Screen Sharing off, and the check-up no longer reports port 5900.",
    effort: "two_minutes",
    sideEffects: "none",
    apply: {
      kind: "deep_link",
      pane: "sharing",
      watch: ["remoteAccess", "listeners"],
      watchEvery: 3,
      reveal: null,
    },
  },
  evaluate(state) {
    const data = section(state, "remoteAccess");
    const outcome = remoteServiceOutcome(data.screenSharing);
    // Remote Management serves port 5900 itself; rule 021 carries that finding.
    if (data.remoteManagement?.serviceLoaded === true) {
      return pass([...outcome.evidence, ev.bool("coveredByRemoteManagement", "Included in Remote Management", true)]);
    }
    return outcome;
  },
};
