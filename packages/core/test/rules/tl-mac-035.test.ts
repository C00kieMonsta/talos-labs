import { describe, expect, it } from "vitest";
import type { FlaggedBundle, Section, AppsCheck } from "../../src/domain/system-state";
import { HARDENED } from "../../src/fixtures/hardened";
import { TL_MAC_035 } from "../../src/rules/macos/tl-mac-035";
import { describeRule, patchSection, runRule } from "../helpers";

function withApps(apps: Section<AppsCheck>) {
  return patchSection(HARDENED, "platformIntegrity", { apps });
}

function flagged(signature: FlaggedBundle["signature"], quarantined: boolean): FlaggedBundle {
  return { path: "/Applications/Helper.app", name: "Helper.app", signature, quarantined };
}

const ok = (list: readonly FlaggedBundle[]): Section<AppsCheck> => ({ status: "ok", data: { bundleCount: 40, inventoryComplete: true, checkedCount: 40, quarantineCheckedCount: 40, flagged: list } });
const keys = ["bundleCount", "checkedCount", "quarantineCheckedCount", "flaggedCount", "inventoryComplete"];

describeRule(TL_MAC_035, [
  { name: "pass when every bundle signature and quarantine mark was checked", state: HARDENED, status: "pass", keys, kinds: ["number", "number", "number", "number", "bool"] },
  {
    name: "fail on an unsigned bundle with no download mark",
    state: withApps(ok([flagged("unsigned", false)])),
    status: "fail",
    keys: [...keys, "bundlePath", "signature"],
    kinds: ["number", "number", "number", "number", "bool", "path", "enum"],
  },
  { name: "pass with an adhoc bundle as evidence only", state: withApps(ok([flagged("adhoc", false)])), status: "pass", keys: [...keys, "bundlePath", "signature"] },
  { name: "pass when the unsigned bundle still carries the download mark", state: withApps(ok([flagged("unsigned", true)])), status: "pass", keys: [...keys, "bundlePath", "signature"] },
  { name: "pass on a broken signature, never a fail", state: withApps(ok([flagged("invalid", false)])), status: "pass" },
  { name: "unknown with observed counts when the budget left bundles unchecked", state: withApps({ status: "ok", data: { bundleCount: 90, inventoryComplete: true, checkedCount: 60, quarantineCheckedCount: 60, flagged: [] } }), status: "unknown", reason: "indeterminate", keys },
  { name: "fail on a known unsigned unmarked app even when other bundles were unchecked", state: withApps({ status: "ok", data: { bundleCount: 90, inventoryComplete: false, checkedCount: 60, quarantineCheckedCount: 60, flagged: [flagged("unsigned", false)] } }), status: "fail", keys: [...keys, "bundlePath", "signature"] },
  { name: "unknown when signature reads are complete but quarantine coverage is partial", state: withApps({ status: "ok", data: { bundleCount: 90, inventoryComplete: true, checkedCount: 90, quarantineCheckedCount: 60, flagged: [] } }), status: "unknown", reason: "indeterminate", keys },
  { name: "unknown for legacy non-empty app data without quarantine coverage", state: withApps({ status: "ok", data: { bundleCount: 40, checkedCount: 40, flagged: [] } }), status: "unknown", reason: "indeterminate", keys: ["bundleCount", "checkedCount", "flaggedCount"] },
  { name: "unknown when inventory stopped after checking its observed prefix", state: withApps({ status: "ok", data: { bundleCount: 40, inventoryComplete: false, checkedCount: 40, quarantineCheckedCount: 40, flagged: [] } }), status: "unknown", reason: "indeterminate", keys },
  { name: "unknown when inventory completeness was not recorded", state: withApps({ status: "ok", data: { bundleCount: 40, checkedCount: 40, quarantineCheckedCount: 40, flagged: [] } }), status: "unknown", reason: "indeterminate", keys: ["bundleCount", "checkedCount", "quarantineCheckedCount", "flaggedCount"] },
  { name: "unknown when empty inventory coverage is missing", state: withApps({ status: "ok", data: { bundleCount: 0, checkedCount: 0, flagged: [] } }), status: "unknown", reason: "indeterminate", keys: ["bundleCount", "checkedCount", "flaggedCount"] },
  { name: "pass for a fully listed empty app folder without quarantine coverage", state: withApps({ status: "ok", data: { bundleCount: 0, inventoryComplete: true, checkedCount: 0, flagged: [] } }), status: "pass", keys: ["bundleCount", "checkedCount", "flaggedCount", "inventoryComplete"] },
  {
    name: "unknown with the nested reason when the app scan failed",
    state: withApps({ status: "unavailable", reason: "timeout", detail: "bin: codesign" }),
    status: "unknown",
    reason: "timeout",
    keys: [],
  },
]);

describe("TL-MAC-035 text", () => {
  it("is left alone with a Finder reveal, no pane and no CIS section", () => {
    expect(TL_MAC_035.cis).toBeNull();
    expect(TL_MAC_035.fix.apply).toEqual({ kind: "manual", watch: [], watchEvery: 5, reveal: "file" });
    expect(TL_MAC_035.fix.settingsPane).toBeNull();
    expect(TL_MAC_035.guided.verb).toBe("Details");
    expect(TL_MAC_035.evidenceVocabulary["signature"]).toEqual(["apple", "app_store", "developer_id", "adhoc", "unsigned", "invalid"]);
    expect(TL_MAC_035.title).toBe("App signature and download mark checks are complete");
    expect(TL_MAC_035.fix.steps[0]).toBe("In Finder, review the listed app's name and location. This finding does not identify it as malware.");
    const copy = [TL_MAC_035.title, TL_MAC_035.failTitle, TL_MAC_035.explanation, TL_MAC_035.guided.headline, TL_MAC_035.guided.why, TL_MAC_035.fix.verify, ...TL_MAC_035.fix.steps].join(" ");
    expect(copy).not.toMatch(/Gatekeeper (?:never saw|did not check)|(?:was|were) never checked|skipped the usual safety checks/i);
    for (const step of [...TL_MAC_035.fix.steps, TL_MAC_035.fix.summary, TL_MAC_035.guided.done]) expect(step).not.toMatch(/\bdelete\b/i);
  });

  it("emits one path and one signature per flagged bundle, in listing order", () => {
    const result = runRule(TL_MAC_035, withApps(ok([flagged("adhoc", false), { path: "/Users/sam/Applications/Other.app", name: "Other.app", signature: "unsigned", quarantined: false }])));
    expect(result.status).toBe("fail");
    expect(result.evidence.map((e) => e.key)).toEqual([...keys, "bundlePath", "signature", "bundlePath", "signature"]);
    expect(result.evidence[2]?.value).toEqual({ kind: "number", value: 40, unit: "count" });
    expect(result.evidence[3]?.value).toEqual({ kind: "number", value: 2, unit: "count" });
    expect(result.evidence[8]?.value).toEqual({ kind: "enum", value: "unsigned" });
  });
});
