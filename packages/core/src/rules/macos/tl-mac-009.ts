import type { Rule } from "../../domain/rule";
import { ev, fail, MACOS_ONLY, notFalse, pass, section, TRI_VOCABULARY } from "../helpers";

export const TL_MAC_009: Rule = {
  id: "TL-MAC-009",
  title: "Security fixes install automatically",
  failTitle: "Security fixes do not install automatically",
  severity: "high",
  category: "updates",
  cis: "1.5",
  os: MACOS_ONLY,
  requires: ["updates"],
  evidenceKeys: ["autoInstallSecurityResponses"],
  evidenceVocabulary: { autoInstallSecurityResponses: TRI_VOCABULARY },
  explanation:
    "Security Responses are small, urgent fixes Apple sends between full updates, often for holes already under attack. Leaving this off means the fastest fixes Apple ships never reach you.",
  guided: {
    headline: "Safety fixes do not install on their own",
    why: "Apple sends small urgent fixes between updates, and these should just happen.",
    verb: "Show me where",
    done: "Done. Safety fixes install on their own.",
    where: "Click the (i) next to \"Automatic Updates\", then switch on \"Install Security Responses\".",
  },
  fix: {
    summary: "Let Apple's urgent fixes install on their own.",
    settingsPath: ["System Settings", "General", "Software Update"],
    settingsPane: "software_update",
    commands: [
      {
        program: "defaults",
        args: ["write", "/Library/Preferences/com.apple.SoftwareUpdate", "ConfigDataInstall", "-bool", "true"],
        needsAdmin: true,
        interactive: false,
        appliesTo: null,
      },
      {
        program: "defaults",
        args: ["write", "/Library/Preferences/com.apple.SoftwareUpdate", "CriticalUpdateInstall", "-bool", "true"],
        needsAdmin: true,
        interactive: false,
        appliesTo: null,
      },
    ],
    steps: [
      "Open System Settings, then General, then Software Update, and click the (i) next to Automatic Updates.",
      "Switch on Install Security Responses and system files.",
    ],
    verify: "Install Security Responses and system files shows as on.",
    effort: "two_minutes",
    sideEffects: "none",
    apply: {
      kind: "deep_link",
      pane: "software_update",
      watch: ["updates"],
      watchEvery: 3,
      reveal: null,
    },
  },
  evaluate(state) {
    const data = section(state, "updates");
    const evidence = [
      ev.tri("autoInstallSecurityResponses", "Install Security Responses", data.autoInstallSecurityResponses),
    ];
    return notFalse(data.autoInstallSecurityResponses) ? pass(evidence) : fail(evidence);
  },
};
