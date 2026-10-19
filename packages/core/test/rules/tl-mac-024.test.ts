import { describe, expect, it } from "vitest";
import { DEV_MACHINE } from "../../src/fixtures/dev-machine";
import { fixCatalogEntries } from "../../src/rules/fix-catalog";
import { MACOS_CATALOG } from "../../src/rules/macos/index";
import { HARDENED } from "../../src/fixtures/hardened";
import { TL_MAC_024 } from "../../src/rules/macos/tl-mac-024";
import { describeRule, patchSection } from "../helpers";

describeRule(TL_MAC_024, [
  { name: "pass with no items", state: HARDENED, status: "pass", keys: ["orphanCount"], kinds: ["number"] },
  { name: "pass when every program exists", state: DEV_MACHINE, status: "pass", keys: ["orphanCount"] },
  {
    name: "fail when an item points at a missing program",
    state: patchSection(HARDENED, "persistence", {
      items: [
        {
          scope: "user_agent",
          plistPath: "/Users/sam/Library/LaunchAgents/com.old.helper.plist",
          label: "com.old.helper",
          program: "/Applications/Old.app/Contents/MacOS/helper",
          programExists: false,
          runAtLoad: true,
        },
      ],
    }),
    status: "fail",
    keys: ["orphanCount", "orphanPlist", "orphanProgram"],
    kinds: ["number", "path", "path"],
  },
  {
    name: "an item with no program is not an orphan",
    state: patchSection(HARDENED, "persistence", {
      items: [
        {
          scope: "system_daemon",
          plistPath: "/Library/LaunchDaemons/com.example.plist",
          label: "com.example",
          program: null,
          programExists: null,
          runAtLoad: false,
        },
      ],
    }),
    status: "pass",
    keys: ["orphanCount"],
  },
]);

describe("TL-MAC-024 in-app fix", () => {
  it("binds one orphan plist per fix from the orphanPlist evidence, never batches, and may ask for the password", () => {
    const apply = TL_MAC_024.fix.apply;
    expect(apply.kind).toBe("in_app");
    if (apply.kind !== "in_app") return;
    expect(apply.choice).toBe("plist");
    expect(apply.passphrase).toBe(false);
    expect(apply.needsPassword).toBe(true);
    expect(apply.recheck).toEqual(["persistence"]);
    expect(TL_MAC_024.evidenceKeys).toContain("orphanPlist");
    expect(TL_MAC_024.guided.where).toBeNull();
    const entry = fixCatalogEntries({ ...MACOS_CATALOG, rules: [TL_MAC_024] })[0];
    expect(entry).toMatchObject({ kind: "in_app", choice: "plist", batchable: false, needsPassword: true });
  });

  it("says the item is moved aside, never deleted", () => {
    const apply = TL_MAC_024.fix.apply;
    if (apply.kind !== "in_app") throw new Error("in_app");
    for (const text of [TL_MAC_024.fix.summary, apply.confirmTitle, apply.confirmVerb, apply.reversible ?? "", TL_MAC_024.guided.verb, TL_MAC_024.guided.done]) {
      expect(text, text).not.toMatch(/\b(delete|deleted|Bin|Trash)\b/i);
    }
    expect(apply.confirmNote).toBe("Nothing is deleted. Talos Labs keeps it in its own folder.");
  });
});
