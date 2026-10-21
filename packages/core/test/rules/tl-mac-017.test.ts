import { describe, expect, it } from "vitest";
import { DEV_MACHINE } from "../../src/fixtures/dev-machine";
import { FRESH_INSTALL } from "../../src/fixtures/fresh-install";
import { HARDENED } from "../../src/fixtures/hardened";
import { fixCatalogEntries } from "../../src/rules/fix-catalog";
import { MACOS_CATALOG } from "../../src/rules/macos/index";
import { TL_MAC_017 } from "../../src/rules/macos/tl-mac-017";
import { LEFT_ALONE } from "../../src/guided/plan";
import { describeRule, patchSection } from "../helpers";

describeRule(TL_MAC_017, [
  {
    name: "pass when the policy requires 15 characters",
    state: HARDENED,
    status: "pass",
    keys: ["policySet", "minLength", "setByApp"],
    kinds: ["bool", "number", "bool"],
  },
  { name: "pass above 15", state: patchSection(HARDENED, "passwordPolicy", { minLength: 20 }), status: "pass" },
  {
    name: "pass when Talos Labs set the minimum",
    state: patchSection(DEV_MACHINE, "passwordPolicy", { minLength: 15, setByApp: true }),
    status: "pass",
    keys: ["policySet", "minLength", "setByApp"],
    kinds: ["bool", "number", "bool"],
  },
  {
    name: "review with the stock 4-character policy",
    state: DEV_MACHINE,
    status: "review",
    keys: ["policySet", "minLength", "setByApp"],
    kinds: ["bool", "number", "bool"],
  },
  { name: "review at 14", state: patchSection(HARDENED, "passwordPolicy", { minLength: 14 }), status: "review" },
  {
    name: "review when no policy is set",
    state: FRESH_INSTALL,
    status: "review",
    keys: ["policySet", "setByApp"],
    kinds: ["bool", "bool"],
  },
]);

describe("TL-MAC-017 fix text", () => {
  it("keeps the tool name out of the summary every reader sees", () => {
    expect(TL_MAC_017.fix.summary).toBe("Require 15 or more characters for new passwords.");
    expect(TL_MAC_017.fix.steps).toEqual([
      "Choose a login password or passphrase of 15 or more characters.",
      "An administrator can also set the minimum with a management profile.",
    ]);
    expect(TL_MAC_017.fix.steps.join(" ")).not.toMatch(/\b(pwpolicy|Terminal)\b/);
    expect(TL_MAC_017.fix.commands).toEqual([]);
    expect(TL_MAC_017.fix.effort).toBe("two_minutes");
    expect(TL_MAC_017.fix.sideEffects).toBe("workflow");
  });
});

describe("TL-MAC-017 by hand", () => {
  it("is a by-hand rule that watches the password rules and never batches", () => {
    expect(TL_MAC_017.fix.apply).toEqual({ kind: "manual", watch: ["passwordPolicy"], watchEvery: 3, reveal: null });
    expect(TL_MAC_017.fix.settingsPane).toBeNull();
    expect(TL_MAC_017.guided.verb).toBe("Details");
    expect(TL_MAC_017.guided.where).toBeNull();
    expect(TL_MAC_017.guided.done).toBe("Done. New passwords need 15 or more characters.");
    const entry = fixCatalogEntries({ ...MACOS_CATALOG, rules: [TL_MAC_017] })[0];
    expect(entry).toMatchObject({ kind: "manual", choice: null, batchable: false, needsPassword: false, watch: ["passwordPolicy"] });
  });

  it("stays left alone by the guided plan; test/guided/plan.test.ts covers the steps", () => {
    expect(LEFT_ALONE).toContain("TL-MAC-017");
  });
});
