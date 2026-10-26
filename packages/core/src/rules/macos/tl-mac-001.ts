import type { Rule } from "../../domain/rule";
import { ev, fail, MACOS_ONLY, pass, section } from "../helpers";

export const TL_MAC_001: Rule = {
  id: "TL-MAC-001",
  title: "FileVault is on",
  failTitle: "FileVault is off",
  severity: "critical",
  category: "encryption",
  cis: "2.6.6",
  os: MACOS_ONLY,
  requires: ["diskEncryption"],
  evidenceKeys: ["systemVolumeEncrypted", "method"],
  evidenceVocabulary: { method: ["filevault", "bitlocker", "luks", "none", "unknown"] },
  explanation:
    "Apple silicon and T2 Macs already encrypt internal storage. FileVault adds login-password protection for stored files if your Mac is lost or stolen.",
  guided: {
    headline: "FileVault is off",
    why: "FileVault adds password protection for your stored files if your Mac is lost or stolen.",
    verb: "Show me where",
    done: "Done. FileVault is on.",
    where: "Turn on FileVault. If you create a recovery key, keep it away from this Mac.",
  },
  fix: {
    summary: "Turn on FileVault and choose a way to recover access.",
    settingsPath: ["System Settings", "Privacy & Security", "FileVault"],
    settingsPane: "filevault",
    commands: [],
    steps: [
      "Open System Settings, then Privacy & Security, and scroll to FileVault.",
      "Turn on FileVault and choose iCloud recovery or a recovery key, if your organisation allows the choice.",
      "If you create a recovery key, keep it away from this Mac. Talos never asks for your password or key.",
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
    const evidence = [ev.bool("systemVolumeEncrypted", "FileVault protection enabled", data.systemVolumeEncrypted)];
    if (!data.systemVolumeEncrypted) {
      return fail(evidence);
    }
    // The method row only makes sense once the disk is encrypted.
    return pass([...evidence, ev.enum("method", "Encryption method", data.method)]);
  },
};
