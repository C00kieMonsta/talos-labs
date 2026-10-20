import type { Evidence } from "../../domain/finding";
import type { Rule } from "../../domain/rule";
import type { SystemState, UnavailableReason } from "../../domain/system-state";
import { ev, fail, MACOS_ONLY, pass, section, unknown } from "../helpers";

/** enabled is null only when the listeners read failed, so that section's reason explains it. */
function listenerReason(state: SystemState): UnavailableReason | "indeterminate" {
  const listeners = state.sections.listeners;
  return listeners.status === "unavailable" ? listeners.reason : "indeterminate";
}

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
    const evidence: Evidence[] = [];
    if (data.enabled !== null) {
      evidence.push(ev.bool("enabled", "File Sharing on", data.enabled));
    }
    evidence.push(
      ev.number("shareCount", "Shared folders", data.shares.length, "count"),
      ev.number("guestShareCount", "Folders open to Everyone", guestShares.length, "count"),
    );
    for (const share of guestShares) {
      evidence.push(ev.path("sharePath", "Folder open to Everyone", share.path));
    }
    if (guestShares.length === 0) {
      return pass(evidence);
    }
    // A folder open to Everyone fails only while File Sharing is on.
    if (data.enabled === null) {
      return unknown(listenerReason(state), evidence);
    }
    return data.enabled ? fail(evidence) : pass(evidence);
  },
};
