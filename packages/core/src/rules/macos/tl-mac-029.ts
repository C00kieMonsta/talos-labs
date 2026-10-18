import type { Evidence } from "../../domain/finding";
import type { Rule } from "../../domain/rule";
import type { SshKey } from "../../domain/system-state";
import { ev, fail, MACOS_ONLY, notApplicable, pass, section } from "../helpers";

/** PEM and PKCS#8 keys get their own evidence key so the fix command keeps their format. */
function keyPathEvidence(key: SshKey): Evidence {
  switch (key.format) {
    case "pem":
      return ev.path("pemKeyPath", "Key file (PEM)", key.path);
    case "pkcs8":
      return ev.path("pkcs8KeyPath", "Key file (PKCS#8)", key.path);
    default:
      return ev.path("keyPath", "Key file", key.path);
  }
}

export const TL_MAC_029: Rule = {
  id: "TL-MAC-029",
  title: "SSH keys are protected by a passphrase",
  failTitle: "An SSH key has no passphrase",
  severity: "high",
  category: "developer",
  cis: null,
  os: MACOS_ONLY,
  requires: ["ssh"],
  evidenceKeys: ["keyCount", "unprotectedCount", "unrecognisedCount", "keyPath", "pemKeyPath", "pkcs8KeyPath"],
  evidenceVocabulary: {},
  explanation:
    "An SSH key is a file that logs you in to servers and services such as GitHub without a password. At least one of yours is stored with no passphrase, so anyone who copies the file, through malware, a stolen backup or a shared Mac, can use it as you straight away. Adding a passphrase means the file alone is useless to them.",
  guided: {
    headline: "A login key for other computers has no password",
    why: "Anyone who copies the key file can log in as you.",
    verb: "Add a password",
    done: "Done. The key has a password.",
    where: null,
  },
  fix: {
    summary: "Add a passphrase to each unprotected SSH key.",
    settingsPath: null,
    settingsPane: null,
    commands: [
      {
        program: "ssh-keygen",
        args: ["-p", "-f", "{path}"],
        needsAdmin: false,
        interactive: true,
        appliesTo: "keyPath",
        step: 1,
      },
      {
        program: "ssh-keygen",
        args: ["-p", "-m", "PEM", "-f", "{path}"],
        needsAdmin: false,
        interactive: true,
        appliesTo: "pemKeyPath",
        step: 1,
      },
      {
        program: "ssh-keygen",
        args: ["-p", "-m", "PKCS8", "-f", "{path}"],
        needsAdmin: false,
        interactive: true,
        appliesTo: "pkcs8KeyPath",
        step: 1,
      },
      {
        program: "ssh-add",
        args: ["--apple-use-keychain", "{path}"],
        needsAdmin: false,
        interactive: false,
        appliesTo: "keyPath",
        step: 3,
      },
      {
        program: "ssh-add",
        args: ["--apple-use-keychain", "{path}"],
        needsAdmin: false,
        interactive: false,
        appliesTo: "pemKeyPath",
        step: 3,
      },
      {
        program: "ssh-add",
        args: ["--apple-use-keychain", "{path}"],
        needsAdmin: false,
        interactive: false,
        appliesTo: "pkcs8KeyPath",
        step: 3,
      },
    ],
    steps: [
      "Run the line under Step 1 for each key. It asks for the old passphrase (Return if none), then a new one twice.",
      "Pick a passphrase you can remember; a few unrelated words works well.",
      "To stop typing it every time, run the line under Step 3 once per key.",
    ],
    verify: "Run the check-up again; the unprotected key count is 0.",
    effort: "two_minutes",
    sideEffects: "workflow",
    apply: {
      kind: "in_app",
      choice: "ssh_key",
      passphrase: true,
      needsPassword: false,
      recheck: ["ssh"],
      confirmTitle: "Add a passphrase to this key?",
      confirmVerb: "Add passphrase",
      confirmNote: null,
      reversible: null,
    },
  },
  evaluate(state) {
    const data = section(state, "ssh");
    if (data.keys.length === 0) {
      return notApplicable();
    }
    const unprotected = data.keys.filter((key) => key.encrypted === false);
    const unrecognised = data.keys.filter((key) => key.encrypted === null);
    const evidence: Evidence[] = [
      ev.number("keyCount", "SSH keys found", data.keys.length, "count"),
      ev.number("unprotectedCount", "Keys without a passphrase", unprotected.length, "count"),
      ev.number("unrecognisedCount", "Keys in an unrecognised format", unrecognised.length, "count"),
    ];
    for (const key of unprotected) {
      evidence.push(keyPathEvidence(key));
    }
    return unprotected.length === 0 ? pass(evidence) : fail(evidence);
  },
};
