import { describe, expect, it } from "vitest";
import { GUIDED_BANNED_PATTERN, GUIDED_BANNED_WORDS, hasBannedGuidedWord } from "../../src/guided/words";

/** The list apps/desktop/src/guided/copy.test.ts walks the authored copy with; the two must stay equal. */
const COPY_TEST_LIST = ["finding", "findings", "severity", "CIS", "rule", "rules", "policy", "configuration", "SSH", "launchd", "plist", "daemon", "sudo", "Terminal", "TCC", "stealth", "sysadminctl", "command", "points"];

describe("GUIDED_BANNED_WORDS", () => {
  it("is the nineteen words of the copy test, in order", () => {
    expect(GUIDED_BANNED_WORDS).toEqual(COPY_TEST_LIST);
    expect(GUIDED_BANNED_WORDS).toHaveLength(19);
  });

  it("matches whole words, case-insensitively, and nothing inside a longer word", () => {
    expect(GUIDED_BANNED_PATTERN.flags).toContain("i");
    for (const word of GUIDED_BANNED_WORDS) expect(hasBannedGuidedWord(`About the ${word.toLowerCase()} here.`), word).toBe(true);
    expect(hasBannedGuidedWord("Your disk is not locked.")).toBe(false);
    expect(hasBannedGuidedWord("The ruler and the terminally ill pass.")).toBe(false);
    expect(hasBannedGuidedWord("Someone could reach it over ssh.")).toBe(true);
  });
});
