import type { Evidence } from "../../domain/finding";
import type { Rule } from "../../domain/rule";
import { ev, fail, MACOS_ONLY, pass, section } from "../helpers";

export const TL_MAC_024: Rule = {
  id: "TL-MAC-024",
  title: "No background program points at a missing file",
  failTitle: "A background program points at a missing file",
  severity: "medium",
  category: "persistence",
  cis: null,
  os: MACOS_ONLY,
  requires: ["persistence"],
  evidenceKeys: ["orphanCount", "orphanPlist", "orphanProgram"],
  evidenceVocabulary: {},
  explanation:
    "A background item on this Mac is set to run a program that no longer exists, usually left by a deleted app. An attacker who gets a file there later would have it started for them, with no extra setup.",
  guided: {
    headline: "A background program looks for a file that is missing",
    why: "A bad program could put itself in that spot later.",
    verb: "Move it aside",
    done: "Done. The item is moved aside.",
    where: null,
  },
  fix: {
    summary: "Move the item that points at a missing program aside.",
    settingsPath: null,
    settingsPane: null,
    commands: [],
    steps: [
      "In Finder, choose Go, then Go to Folder, and paste the plist path shown in the evidence.",
      "Move that plist file to the Bin. You may be asked for an administrator password for files under /Library.",
      "Restart the Mac, or log out and back in, so the item is no longer loaded.",
    ],
    verify: "Run the check-up again; the orphan count is 0.",
    effort: "two_minutes",
    sideEffects: "none",
    apply: {
      kind: "in_app",
      choice: "plist",
      passphrase: false,
      // macOS asks only for the two system folders; each plan says which.
      needsPassword: true,
      recheck: ["persistence"],
      confirmTitle: "Move this start-up item aside?",
      confirmVerb: "Move it aside",
      confirmNote: "Nothing is deleted. Talos Labs keeps it in its own folder.",
      reversible: "You can put it back from Developer mode in Settings.",
    },
  },
  evaluate(state) {
    const data = section(state, "persistence");
    const orphans = data.items.filter((item) => item.programExists === false);
    const evidence: Evidence[] = [ev.number("orphanCount", "Items pointing at a missing program", orphans.length, "count")];
    for (const item of orphans) {
      evidence.push(ev.path("orphanPlist", "Item file", item.plistPath));
      if (item.program !== null) {
        evidence.push(ev.path("orphanProgram", "Missing program", item.program));
      }
    }
    return orphans.length === 0 ? pass(evidence) : fail(evidence);
  },
};
