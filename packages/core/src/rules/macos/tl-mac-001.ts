import type { Rule } from "../../domain/rule";
import { ev, fail, MACOS_ONLY, pass, section } from "../helpers";

export const TL_MAC_001: Rule = {
  id: "TL-MAC-001",
  title: "Your disk is encrypted",
  failTitle: "Your disk is not encrypted",
  severity: "critical",
  category: "encryption",
  cis: "2.6.6",
  os: MACOS_ONLY,
  requires: ["diskEncryption"],
  evidenceKeys: ["systemVolumeEncrypted", "method"],
  evidenceVocabulary: { method: ["filevault", "bitlocker", "luks", "none", "unknown"] },
  explanation:
    "FileVault scrambles everything on your disk so it can only be read with your password. Without it, anyone who takes the Mac, or just its drive, can read your files from another computer.",
  guided: {
    headline: "Your disk is not locked",
    why: "If your Mac is lost or stolen, anyone can read your files.",
    verb: "Show me where",
    done: "Done. Your disk is locked.",
    where: "Click \"Turn On\" next to FileVault and write down the recovery key. Your Mac may restart.",
  },
  fix: {
    summary: "Turn on FileVault and write down the recovery key.",
    settingsPath: ["System Settings", "Privacy & Security", "FileVault"],
    settingsPane: "filevault",
    commands: [],
    steps: [
      "Open System Settings, then Privacy & Security, and scroll to FileVault.",
      "Click Turn On, enter your password and write down the recovery key it shows you.",
      "Leave the Mac plugged in; encryption finishes in the background and may ask for a restart.",
    ],
    verify: "Privacy & Security shows FileVault as on and the check-up passes.",
    effort: "ten_minutes",
    sideEffects: "restart",
    apply: {
      kind: "deep_link",
      pane: "filevault",
      watch: ["diskEncryption"],
      watchEvery: 3,
      reveal: null,
    },
  },
  evaluate(state) {
    const data = section(state, "diskEncryption");
    const evidence = [ev.bool("systemVolumeEncrypted", "System disk encrypted", data.systemVolumeEncrypted)];
    if (!data.systemVolumeEncrypted) {
      return fail(evidence);
    }
    // The method row only makes sense once the disk is encrypted.
    return pass([...evidence, ev.enum("method", "Encryption method", data.method)]);
  },
};
