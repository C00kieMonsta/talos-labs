import { describe, expect, it } from "vitest";
import { DEV_MACHINE } from "../../src/fixtures/dev-machine";
import { fixCatalogEntries } from "../../src/rules/fix-catalog";
import { MACOS_CATALOG } from "../../src/rules/macos/index";
import { HARDENED } from "../../src/fixtures/hardened";
import { TL_MAC_025 } from "../../src/rules/macos/tl-mac-025";
import { describeRule } from "../helpers";

describeRule(TL_MAC_025, [
  { name: "pass with no login items", state: HARDENED, status: "pass", keys: ["loginItemCount"], kinds: ["number"] },
  {
    name: "review with two login items",
    state: DEV_MACHINE,
    status: "review",
    keys: ["loginItemCount", "loginItemName", "loginItemName"],
    kinds: ["number", "text", "text"],
  },
]);

describe("TL-MAC-025 in-app fix", () => {
  it("binds one login item per fix from the loginItemName evidence, at user level, never batched", () => {
    const apply = TL_MAC_025.fix.apply;
    expect(apply.kind).toBe("in_app");
    if (apply.kind !== "in_app") return;
    expect(apply.choice).toBe("login_item");
    expect(apply.passphrase).toBe(false);
    expect(apply.needsPassword).toBe(false);
    expect(apply.recheck).toEqual(["loginItems"]);
    expect(TL_MAC_025.evidenceKeys).toContain("loginItemName");
    // The pane stays so a fix that cannot bind the name falls back to Login Items.
    expect(TL_MAC_025.fix.settingsPane).toBe("login_items");
    expect(TL_MAC_025.guided.where).toBeNull();
    const entry = fixCatalogEntries({ ...MACOS_CATALOG, rules: [TL_MAC_025] })[0];
    expect(entry).toMatchObject({ kind: "in_app", choice: "login_item", batchable: false, needsPassword: false });
  });
});
