import type { Evidence } from "../../domain/finding";
import type { Rule } from "../../domain/rule";
import { ev, fail, MACOS_ONLY, pass, section } from "../helpers";

export const TL_MAC_022: Rule = {
  id: "TL-MAC-022",
  title: "No shared folder is open to Everyone",
  failTitle: "A shared folder is open to Everyone",
  severity: "high",
  category: "sharing",
  cis: "2.13.2",
  os: MACOS_ONLY,
  requires: ["fileSharing"],
  evidenceKeys: ["enabled", "shareCount", "guestShareCount", "sharePath"],
  evidenceVocabulary: {},
  explanation:
    "File Sharing is on and a shared folder gives Everyone access, so a guest with no password can open it over the network. On a cafe or hotel network that means strangers.",
  guided: {
    headline: "A shared folder has no password",
    why: "Anyone on your network can open it without a password.",
    verb: "Ask for a password",
    done: "Done. The folder needs a password now.",
    where: null,
  },
  fix: {
    summary: "Set Everyone to No Access on the folder, or turn File Sharing off.",
    settingsPath: ["System Settings", "General", "Sharing", "File Sharing"],
    settingsPane: "sharing",
    commands: [],
    steps: [
      "In Sharing, click the (i) next to File Sharing, select the folder shown and set Everyone to No Access.",
      "Or, if you do not share files from this Mac, switch File Sharing off altogether.",
    ],
    verify: "Run the check-up again; no folder is open to Everyone, or File Sharing is off.",
    effort: "two_minutes",
    sideEffects: "workflow",
    apply: {
      kind: "in_app",
      choice: "share",
      passphrase: false,
      needsPassword: true,
      recheck: ["fileSharing", "listeners"],
      confirmTitle: "Make this folder ask for a password?",
      confirmVerb: "Ask for a password",
      confirmNote: "People will still be able to open it with a password.",
      reversible: "You can open it to everyone again under General > Sharing > File Sharing.",
    },
  },
  evaluate(state) {
    const data = section(state, "fileSharing");
    const guestShares = data.shares.filter((share) => share.guestAccess);
    const evidence: Evidence[] = [
      ev.bool("enabled", "File Sharing on", data.enabled),
      ev.number("shareCount", "Shared folders", data.shares.length, "count"),
      ev.number("guestShareCount", "Folders open to Everyone", guestShares.length, "count"),
    ];
    for (const share of guestShares) {
      evidence.push(ev.path("sharePath", "Folder open to Everyone", share.path));
    }
    const ok = !data.enabled || guestShares.length === 0;
    return ok ? pass(evidence) : fail(evidence);
  },
};
