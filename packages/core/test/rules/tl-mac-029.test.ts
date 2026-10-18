import { describe, expect, it } from "vitest";
import { DEV_MACHINE } from "../../src/fixtures/dev-machine";
import { FRESH_INSTALL } from "../../src/fixtures/fresh-install";
import { HARDENED } from "../../src/fixtures/hardened";
import { TL_MAC_029 } from "../../src/rules/macos/tl-mac-029";
import { describeRule, patchSection, runRule } from "../helpers";

const mixedFormats = patchSection(HARDENED, "ssh", {
  keys: [
    { path: "/Users/sam/.ssh/id_rsa", format: "openssh", encrypted: false, mode: "600" },
    { path: "/Users/sam/.ssh/aws.pem", format: "pem", encrypted: false, mode: "600" },
    { path: "/Users/sam/.ssh/legacy.key", format: "pkcs8", encrypted: false, mode: "600" },
    { path: "/Users/sam/.ssh/id_ed25519", format: "openssh", encrypted: true, mode: "600" },
  ],
});

describeRule(TL_MAC_029, [
  {
    name: "pass when every key has a passphrase",
    state: HARDENED,
    status: "pass",
    keys: ["keyCount", "unprotectedCount", "unrecognisedCount"],
    kinds: ["number", "number", "number"],
  },
  {
    name: "fail with two unprotected keys, the .pem under its own key",
    state: DEV_MACHINE,
    status: "fail",
    keys: ["keyCount", "unprotectedCount", "unrecognisedCount", "keyPath", "pemKeyPath"],
    kinds: ["number", "number", "number", "path", "path"],
  },
  {
    name: "each unprotected key lands under the evidence key for its format",
    state: mixedFormats,
    status: "fail",
    keys: ["keyCount", "unprotectedCount", "unrecognisedCount", "keyPath", "pemKeyPath", "pkcs8KeyPath"],
    kinds: ["number", "number", "number", "path", "path", "path"],
  },
  {
    name: "an unrecognised header is not a failure",
    state: patchSection(HARDENED, "ssh", {
      keys: [{ path: "/Users/sam/.ssh/odd", format: "unknown", encrypted: null, mode: "600" }],
    }),
    status: "pass",
    keys: ["keyCount", "unprotectedCount", "unrecognisedCount"],
  },
  { name: "not applicable with no keys", state: FRESH_INSTALL, status: "not_applicable", keys: [] },
]);

describe("TL-MAC-029 fix commands keep the key format", () => {
  it("has one Step 1 line per path evidence key; only the PEM and PKCS8 ones pass -m", () => {
    const keygen = TL_MAC_029.fix.commands.filter((command) => command.program === "ssh-keygen");
    const byKey = new Map(keygen.map((command) => [command.appliesTo, command.args]));
    expect([...byKey.keys()]).toEqual(["keyPath", "pemKeyPath", "pkcs8KeyPath"]);
    expect(byKey.get("keyPath")).toEqual(["-p", "-f", "{path}"]);
    expect(byKey.get("pemKeyPath")).toEqual(["-p", "-m", "PEM", "-f", "{path}"]);
    expect(byKey.get("pkcs8KeyPath")).toEqual(["-p", "-m", "PKCS8", "-f", "{path}"]);
    for (const command of keygen) expect(command).toMatchObject({ step: 1, interactive: true, needsAdmin: false });
  });

  it("has one Step 3 keychain line per path evidence key, each asking for the passphrase", () => {
    const add = TL_MAC_029.fix.commands.filter((command) => command.program === "ssh-add");
    expect(add.map((command) => command.appliesTo)).toEqual(["keyPath", "pemKeyPath", "pkcs8KeyPath"]);
    for (const command of add) expect(command).toEqual({ program: "ssh-add", args: ["--apple-use-keychain", "{path}"], needsAdmin: false, interactive: true, appliesTo: command.appliesTo, step: 3 });
    expect(TL_MAC_029.fix.steps).toHaveLength(3);
    expect(TL_MAC_029.fix.steps[0]).toMatch(/line under Step 1/);
    expect(TL_MAC_029.fix.steps[2]).toMatch(/line under Step 3/);
  });

  it("puts the dev machine's .pem under pemKeyPath and the OpenSSH key under keyPath", () => {
    const result = runRule(TL_MAC_029, DEV_MACHINE);
    const paths = (key: string) =>
      result.evidence.filter((entry) => entry.key === key).map((entry) => (entry.value.kind === "path" ? entry.value.value : null));
    expect(paths("pemKeyPath")).toEqual(["/Users/alice/.ssh/aws-eu-west-1.pem"]);
    expect(paths("keyPath")).toEqual(["/Users/alice/.ssh/id_ed25519"]);
    expect(paths("pkcs8KeyPath")).toEqual([]);
  });
});

describe("TL-MAC-029 text", () => {
  it("does not claim a single key when the evidence can list several", () => {
    expect(TL_MAC_029.explanation).toContain("At least one of yours is stored with no passphrase");
    expect(TL_MAC_029.explanation).not.toContain(" One of yours");
    expect(TL_MAC_029.fix.summary).not.toContain("ssh-keygen");
  });
});
