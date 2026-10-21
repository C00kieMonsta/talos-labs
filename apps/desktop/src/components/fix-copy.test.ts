import { describe, expect, it } from "vitest";
import { hasBannedGuidedWord, type FixError } from "@talos/core";
import { ACTION_LABELS, fixErrorCopy, recheckCopy } from "./fix-copy";

/** Every FixError word; the Record type fails to compile when a word is added or removed. */
const ERRORS: Readonly<Record<FixError, true>> = {
  cancelled: true,
  wrong_password: true,
  command_failed: true,
  timeout: true,
  plan_expired: true,
  precondition_changed: true,
  not_in_catalog: true,
  invalid_choice: true,
  invalid_input: true,
  busy: true,
};

/** The never list from the copy rules; "command" and "points" come from hasBannedGuidedWord. */
const NEVER = /\b(safe|protected|secure|clean|fine)\b/i;

/** Every text fixErrorCopy and recheckCopy can return, with the inputs that produced it. */
function everyText(): { readonly label: string; readonly text: string }[] {
  const out: { label: string; text: string }[] = [];
  for (const error of Object.keys(ERRORS) as FixError[]) {
    for (const step of [null, 0, 1, 4]) {
      for (const developer of [false, true]) {
        for (const hasPane of [false, true]) {
          const label = `${error} step=${String(step)} dev=${String(developer)} pane=${String(hasPane)}`;
          out.push({ label, text: fixErrorCopy(error, step, developer, hasPane).text });
        }
      }
    }
  }
  for (const result of ["still_failing", "unreadable"] as const) {
    for (const hasPane of [false, true]) {
      out.push({ label: `recheck ${result} pane=${String(hasPane)}`, text: recheckCopy(result, hasPane).text });
    }
  }
  for (const [action, label] of Object.entries(ACTION_LABELS)) {
    out.push({ label: `action ${action}`, text: label });
  }
  return out;
}

describe("fix error copy", () => {
  it("walks every branch with no banned word, no never word, no step 0 and no em-dash", () => {
    const texts = everyText();
    expect(new Set(texts.map((t) => t.text)).size).toBeGreaterThan(14);
    for (const { label, text } of texts) {
      expect(hasBannedGuidedWord(text), `${label}: ${text}`).toBe(false);
      expect(text, label).not.toMatch(NEVER);
      expect(text, label).not.toMatch(/\bstep 0\b/i);
      expect(text, label).not.toContain("—");
    }
  });

  it("numbers the failed step from 1 in Developer mode and hides it otherwise", () => {
    expect(fixErrorCopy("command_failed", 0, true, false).text).toBe("The fix did not finish (it stopped at step 1). Nothing else was run.");
    expect(fixErrorCopy("command_failed", 2, true, true).text).toBe(
      "The fix did not finish (it stopped at step 3). Nothing else was run. You can do this in System Settings instead.",
    );
    expect(fixErrorCopy("command_failed", 0, false, false).text).toBe("The fix did not finish. Nothing else was run.");
    expect(fixErrorCopy("command_failed", null, true, false).text).not.toMatch(/\bstep\b/);
  });

  it("keeps the actions of each branch", () => {
    expect(fixErrorCopy("command_failed", 0, true, true).actions).toEqual(["open_settings", "close"]);
    expect(fixErrorCopy("command_failed", 0, true, false).actions).toEqual(["close"]);
    expect(fixErrorCopy("precondition_changed", null, false, false).actions).toEqual(["rescan"]);
    expect(recheckCopy("still_failing", true).actions).toEqual(["check_again", "open_settings"]);
    expect(recheckCopy("still_failing", false).actions).toEqual(["check_again"]);
    expect(recheckCopy("unreadable", true).actions).toEqual(["check_again"]);
  });
});
