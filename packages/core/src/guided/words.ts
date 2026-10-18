/** The words a guided screen never shows; apps/desktop/src/guided/copy.test.ts walks the authored copy with the same list. */
export const GUIDED_BANNED_WORDS: readonly string[] = ["finding", "findings", "severity", "CIS", "rule", "rules", "policy", "configuration", "SSH", "launchd", "plist", "daemon", "sudo", "Terminal", "TCC", "stealth", "sysadminctl", "command", "points"];

/** Whole word, case-insensitive. */
export const GUIDED_BANNED_PATTERN: RegExp = new RegExp(`\\b(${GUIDED_BANNED_WORDS.join("|")})\\b`, "i");

/** True when the text carries a banned guided word; the checkup validator drops such a step line. */
export function hasBannedGuidedWord(text: string): boolean {
  return GUIDED_BANNED_PATTERN.test(text);
}
