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

describe("TL-MAC-024 by hand", () => {
  it("is a by-hand rule that reveals the orphan plist, watches persistence and never batches", () => {
    expect(TL_MAC_024.fix.apply).toEqual({ kind: "manual", watch: ["persistence"], watchEvery: 3, reveal: "plist" });
    expect(TL_MAC_024.evidenceKeys).toContain("orphanPlist");
    expect(TL_MAC_024.guided.verb).toBe("Details");
    expect(TL_MAC_024.guided.where).toBeNull();
    const entry = fixCatalogEntries({ ...MACOS_CATALOG, rules: [TL_MAC_024] })[0];
    expect(entry).toMatchObject({ kind: "manual", choice: null, batchable: false, watch: ["persistence"] });
  });

  it("the steps are the whole route: find the file, move it to the Bin, restart", () => {
    expect(TL_MAC_024.fix.steps).toHaveLength(3);
    expect(TL_MAC_024.fix.steps[1]).toContain("Bin");
    expect(TL_MAC_024.fix.steps.join(" ")).not.toMatch(/Talos Labs|Developer mode|put it back/i);
  });

  it("the summary and the done line describe the by-hand route, not an in-app move", () => {
    expect(TL_MAC_024.fix.summary).toBe("Move the item that points at a missing program to the Bin.");
    expect(TL_MAC_024.guided.done).toBe("Done. No item looks for a missing file.");
    for (const text of [TL_MAC_024.fix.summary, TL_MAC_024.guided.done]) {
      expect(text).not.toMatch(/aside|Talos|put it back/i);
    }
  });
});
