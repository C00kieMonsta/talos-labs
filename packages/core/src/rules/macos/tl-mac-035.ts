import type { Evidence } from "../../domain/finding";
import type { Rule } from "../../domain/rule";
import { SIGNATURE_WORDS } from "../../domain/system-state.guard";
import { ev, fail, MACOS_ONLY, pass, section, unknown } from "../helpers";

export const TL_MAC_035: Rule = {
  id: "TL-MAC-035",
  title: "App signature and download mark checks are complete",
  failTitle: "An app is unsigned and has no download mark",
  severity: "medium",
  category: "platform",
  cis: null,
  os: MACOS_ONLY,
  requires: ["platformIntegrity"],
  evidenceKeys: ["bundleCount", "checkedCount", "quarantineCheckedCount", "flaggedCount", "inventoryComplete", "bundlePath", "signature"],
  evidenceVocabulary: { signature: SIGNATURE_WORDS },
  explanation:
    "This check reads app signatures and download marks when available. These details do not prove whether Gatekeeper checked an app or whether it is malicious. Notarization is a separate check.",
  guided: {
    headline: "An app is unsigned and has no download mark",
    why: "Talos found no signature or quarantine mark on this app.",
    verb: "Details",
    done: "Done. Ask someone you trust if you are unsure.",
    where: null,
  },
  fix: {
    summary: "Review the listed app if you do not recognise it.",
    settingsPath: null,
    settingsPane: null,
    commands: [],
    steps: [
      "In Finder, review the listed app's name and location. This finding does not identify it as malware.",
      "If you did not expect the app, verify it through a source you trust before opening it.",
      "If you know and trust the app, no action is required. Talos does not remove anything for you.",
    ],
    verify: "Run a full Mac check to collect a new app result.",
    effort: "ten_minutes",
    sideEffects: "workflow",
    apply: {
      kind: "manual",
      watch: [],
      watchEvery: 5,
      reveal: "file",
    },
  },
  evaluate(state) {
    const apps = section(state, "platformIntegrity").apps;
    if (apps.status !== "ok") {
      return unknown(apps.reason);
    }
    const data = apps.data;
    const evidence: Evidence[] = [
      ev.number("bundleCount", "Apps in the Applications folders", data.bundleCount, "count"),
      ev.number("checkedCount", "Apps whose signature was read", data.checkedCount, "count"),
    ];
    if (data.quarantineCheckedCount !== undefined) {
      evidence.push(ev.number("quarantineCheckedCount", "Apps whose quarantine mark was checked", data.quarantineCheckedCount, "count"));
    }
    evidence.push(ev.number("flaggedCount", "Bundles reported by the app scan", data.flagged.length, "count"));
    if (data.inventoryComplete !== undefined) evidence.push(ev.bool("inventoryComplete", "App inventory was complete", data.inventoryComplete));
    for (const bundle of data.flagged) {
      evidence.push(ev.path("bundlePath", "App", bundle.path));
      evidence.push(ev.enum("signature", "Signature", bundle.signature));
    }
    // A concrete unsigned/unmarked bundle is a finding even when other bundles were not checked.
    const finding = data.flagged.some((bundle) => bundle.signature === "unsigned" && !bundle.quarantined);
    if (finding) return fail(evidence);
    // Signature coverage is explicit. Do not treat the checked prefix as the whole app set.
    const signatureCoverageComplete = data.checkedCount >= data.bundleCount;
    const quarantineCoverageComplete = data.bundleCount === 0
      || (data.quarantineCheckedCount !== undefined && data.quarantineCheckedCount >= data.bundleCount);
    if (data.inventoryComplete !== true || !signatureCoverageComplete || !quarantineCoverageComplete) return unknown("indeterminate", evidence);
    return pass(evidence);
  },
};
