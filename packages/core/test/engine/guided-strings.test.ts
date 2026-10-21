import { describe, expect, it } from "vitest";
import { PRODUCT_LABELS } from "../../src/guided/words";
import { MACOS_CATALOG } from "../../src/rules/macos/index";
import { sentencesOf, stripProductLabels, syllablesPerWord } from "../helpers";

export { syllablesPerWord };

export const BANNED_WORDS: readonly string[] = [
  "finding",
  "findings",
  "severity",
  "CIS",
  "rule",
  "rules",
  "policy",
  "configuration",
  "SSH",
  "launchd",
  "plist",
  "daemon",
  "sudo",
  "Terminal",
  "TCC",
  "stealth",
  "sysadminctl",
  "command",
  "points",
];

export const BANNED_PATTERN = new RegExp(`\\b(${BANNED_WORDS.join("|")})\\b`, "i");

const DEEP_LINK = [
  "TL-MAC-001",
  "TL-MAC-002",
  "TL-MAC-003",
  "TL-MAC-004",
  "TL-MAC-006",
  "TL-MAC-007",
  "TL-MAC-008",
  "TL-MAC-009",
  "TL-MAC-010",
  "TL-MAC-012",
  "TL-MAC-014",
  "TL-MAC-015",
  "TL-MAC-016",
  "TL-MAC-018",
  "TL-MAC-019",
  "TL-MAC-020",
  "TL-MAC-021",
  "TL-MAC-022",
  "TL-MAC-023",
  "TL-MAC-026",
  "TL-MAC-027",
  "TL-MAC-033",
  "TL-MAC-034",
];
const MANUAL = ["TL-MAC-005", "TL-MAC-011", "TL-MAC-017", "TL-MAC-024", "TL-MAC-028", "TL-MAC-031", "TL-MAC-035", "TL-MAC-036"];

describe("guided strings", () => {
  it("every rule has all five strings within the caps (DESIGN-ITERATION-5 section 4)", () => {
    for (const rule of MACOS_CATALOG.rules) {
      const g = rule.guided;
      expect(g.headline.trim().length, rule.id).toBeGreaterThan(0);
      expect(g.headline.length, rule.id).toBeLessThanOrEqual(60);
      expect(g.why.length, rule.id).toBeLessThanOrEqual(90);
      expect(sentencesOf(g.why), `${rule.id} why`).toHaveLength(1);
      expect(g.verb.trim().length, rule.id).toBeGreaterThan(0);
      expect(g.verb.length, rule.id).toBeLessThanOrEqual(22);
      expect(g.done.trim().length, rule.id).toBeGreaterThan(0);
      expect(g.done.length, rule.id).toBeLessThanOrEqual(50);
      expect(sentencesOf(g.done.replace(/^Done\.\s*/, "")), `${rule.id} done`).toHaveLength(1);
      if (g.where !== null) {
        expect(g.where.length, rule.id).toBeLessThanOrEqual(90);
        expect(sentencesOf(g.where).length, `${rule.id} where`).toBeLessThanOrEqual(2);
      }
    }
  });

  it("no string says safe, protected, secure, clean or fine, and none carries an em-dash", () => {
    const NEVER_WORDS = /\b(safe|protected|secure|clean|fine)\b/i;
    for (const rule of MACOS_CATALOG.rules) {
      for (const text of [rule.guided.headline, rule.guided.why, rule.guided.verb, rule.guided.done, rule.guided.where ?? ""]) {
        expect(text, `${rule.id}: ${text}`).not.toMatch(NEVER_WORDS);
        expect(text, `${rule.id}: ${text}`).not.toContain("\u2014");
      }
    }
  });

  it("headline has no trailing stop; why and done end with one; done starts with Done.", () => {
    for (const rule of MACOS_CATALOG.rules) {
      const g = rule.guided;
      expect(g.headline.endsWith("."), rule.id).toBe(false);
      expect(g.why.endsWith("."), rule.id).toBe(true);
      expect(g.done.endsWith("."), rule.id).toBe(true);
      expect(g.done.startsWith("Done."), rule.id).toBe(true);
    }
  });

  it("where is present exactly for deep_link rules", () => {
    for (const rule of MACOS_CATALOG.rules) {
      const isDeepLink = rule.fix.apply.kind === "deep_link";
      expect(rule.guided.where !== null, rule.id).toBe(isDeepLink);
      expect(DEEP_LINK.includes(rule.id), rule.id).toBe(isDeepLink);
    }
  });

  it("verb is Show me where exactly for deep_link and Details exactly for manual", () => {
    for (const rule of MACOS_CATALOG.rules) {
      const kind = rule.fix.apply.kind;
      expect(rule.guided.verb === "Show me where", rule.id).toBe(kind === "deep_link");
      expect(rule.guided.verb === "Details", rule.id).toBe(kind === "manual");
      expect(MANUAL.includes(rule.id), rule.id).toBe(kind === "manual");
    }
  });

  it("no string contains a banned word", () => {
    for (const rule of MACOS_CATALOG.rules) {
      for (const text of [rule.guided.headline, rule.guided.why, rule.guided.verb, rule.guided.done, rule.guided.where ?? ""]) {
        expect(text, `${rule.id}: ${text}`).not.toMatch(BANNED_PATTERN);
      }
    }
  });

  it("headline and why stay at or under 1.6 syllables per word once the product labels are stripped; where is exempt", () => {
    for (const rule of MACOS_CATALOG.rules) {
      expect(syllablesPerWord(stripProductLabels(rule.guided.headline, PRODUCT_LABELS)), `${rule.id} headline`).toBeLessThanOrEqual(1.6);
      expect(syllablesPerWord(stripProductLabels(rule.guided.why, PRODUCT_LABELS)), `${rule.id} why`).toBeLessThanOrEqual(1.6);
    }
  });

  it("the label strip changes the count only where a label appears", () => {
    expect(stripProductLabels("System Integrity Protection is off", PRODUCT_LABELS).trim()).toBe("is off");
    expect(stripProductLabels("Your disk is not locked", PRODUCT_LABELS)).toBe("Your disk is not locked");
    expect(syllablesPerWord(stripProductLabels("Remote Management is off", PRODUCT_LABELS))).toBe(1);
  });

  it("the counter matches the documented examples", () => {
    expect(syllablesPerWord("every")).toBe(3);
    expect(syllablesPerWord("Apple")).toBe(2);
    expect(syllablesPerWord("Built-in virus protection is missing")).toBe(2);
    expect(syllablesPerWord("add-on")).toBe(2);
    expect(syllablesPerWord("2 of 7")).toBe(1);
  });
});
