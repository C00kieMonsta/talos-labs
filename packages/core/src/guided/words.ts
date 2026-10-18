/** The words a guided screen never shows; apps/desktop/src/guided/copy.test.ts walks the authored copy with the same list. */
export const GUIDED_BANNED_WORDS: readonly string[] = ["finding", "findings", "severity", "CIS", "rule", "rules", "policy", "configuration", "SSH", "launchd", "plist", "daemon", "sudo", "Terminal", "TCC", "stealth", "sysadminctl", "command", "points"];

/** macOS's own names; the syllable counters strip these before counting because the person sees them on the opened page. */
export const PRODUCT_LABELS: readonly string[] = ["System Integrity Protection", "Apple Intelligence", "FileVault", "Gatekeeper", "Remote Management", "Remote Login", "Screen Sharing", "Internet Sharing", "AirDrop", "Time Machine"];

/** Whole word, case-insensitive. */
export const GUIDED_BANNED_PATTERN: RegExp = new RegExp(`\\b(${GUIDED_BANNED_WORDS.join("|")})\\b`, "i");

/** True when the text carries a banned guided word; the checkup validator drops such a step line. */
export function hasBannedGuidedWord(text: string): boolean {
  return GUIDED_BANNED_PATTERN.test(text);
}
