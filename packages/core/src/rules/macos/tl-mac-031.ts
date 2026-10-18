import type { Evidence } from "../../domain/finding";
import type { Rule } from "../../domain/rule";
import { ev, fail, MACOS_ONLY, pass, section } from "../helpers";

export const SECRET_PATTERN_VOCABULARY: readonly string[] = [
  "aws_access_key_id",
  "aws_secret_access_key",
  "github_token",
  "npm_token",
  "netrc_password",
  "private_key_block",
  "llm_api_key",
  "slack_token",
  "docker_auth",
  "generic_secret_assignment",
];

export const TL_MAC_031: Rule = {
  id: "TL-MAC-031",
  title: "No password or key is stored in a plain-text config file",
  failTitle: "A password or key is stored in a plain-text config file",
  severity: "high",
  category: "developer",
  cis: null,
  os: MACOS_ONLY,
  requires: ["dotfiles"],
  evidenceKeys: ["hitCount", "unreadableCount", "pattern", "hitPath", "line"],
  evidenceVocabulary: { pattern: SECRET_PATTERN_VOCABULARY },
  explanation:
    "A start-up or tool config file holds what looks like a password or key. These files are plain text, so any program running as you can read them. Only the kind and line number were kept, never the value.",
  guided: {
    headline: "A password is saved in a plain text file",
    why: "Anything that reads the file gets the password.",
    verb: "Details",
    done: "Done. The file no longer holds a password.",
    where: null,
  },
  fix: {
    summary: "Move the secret into the Keychain, then replace the old one.",
    settingsPath: null,
    settingsPane: null,
    commands: [{ program: "chmod", args: ["600", "{path}"], needsAdmin: false, interactive: false, appliesTo: "hitPath", step: 5 }],
    steps: [
      "Open the file listed in the evidence and go to the line shown.",
      "For a shell start-up file, move the value into the macOS Keychain or a password manager, then delete the line.",
      "For a tool's own config file, keep the line and swap the secret for a short-lived one.",
      "Treat the old secret as exposed: create a new one with the service that issued it and revoke the old one.",
      "Run the line under Step 5 so only you can read the file.",
    ],
    verify: "Run the check-up again; the hit count is 0.",
    effort: "ten_minutes",
    sideEffects: "workflow",
    apply: {
      kind: "manual",
      watch: ["dotfiles"],
      watchEvery: 5,
      reveal: "file",
    },
  },
  evaluate(state) {
    const data = section(state, "dotfiles");
    const evidence: Evidence[] = [
      ev.number("hitCount", "Secrets found", data.hits.length, "count"),
      ev.number("unreadableCount", "Files that could not be read", data.unreadable.length, "count"),
    ];
    for (const hit of data.hits) {
      evidence.push(ev.enum("pattern", "Kind of secret", hit.pattern));
      evidence.push(ev.path("hitPath", "File", hit.path));
      evidence.push(ev.number("line", "Line", hit.line, null));
    }
    return data.hits.length === 0 ? pass(evidence) : fail(evidence);
  },
};
