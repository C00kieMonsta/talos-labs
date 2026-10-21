import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CHECKUP_INSTRUCTIONS_BLOCK, buildCheckupInstructions, buildWatchInstructions, plainNamesBlock } from "../../src/explainer/remote";
import { ACCEPTED_SENTENCE, CHECKUP_SENTENCES, EXPLAIN_SENTENCE, HIDDEN_SENTENCE, buildExplainerSystemPrompt, buildSystemPrompt, withHiddenSentence } from "../../src/explainer/system-prompt";
import { MACOS_CATALOG } from "../../src/rules/macos/index";

describe("buildSystemPrompt", () => {
  const prompt = buildSystemPrompt(MACOS_CATALOG);

  it("is deterministic", () => {
    expect(buildSystemPrompt(MACOS_CATALOG)).toBe(prompt);
  });

  it("carries the five parts in order", () => {
    const parts = ["1. Role", "2. Data contract", "3. Catalog", "4. Audience", "5. Output"];
    let last = -1;
    for (const part of parts) {
      const at = prompt.indexOf(part);
      expect(at, part).toBeGreaterThan(last);
      last = at;
    }
  });

  it("lists id, title, explanation and fix summary for every rule", () => {
    for (const rule of MACOS_CATALOG.rules) {
      expect(prompt).toContain(rule.id);
      expect(prompt).toContain(rule.title);
      expect(prompt).toContain(rule.explanation);
      expect(prompt).toContain(rule.fix.summary);
    }
    expect(prompt).toContain(MACOS_CATALOG.cisEdition);
  });

  it("states the data contract and the no-commands rule", () => {
    expect(prompt).toContain("contains no text from the computer");
    expect(prompt).toContain("British English");
    expect(prompt).toContain("Never write fix steps");
    expect(prompt).toContain("laptopLeavesHome");
    expect(prompt).toContain("handlesClientData");
  });
});

describe("buildExplainerSystemPrompt", () => {
  it("is the frozen prompt plus one accepted block; the frozen prompt and the watch text stay without it", () => {
    expect(ACCEPTED_SENTENCE).toBe("A finding marked accepted is one the reader knows about and chose to leave. Never tell them to fix it; mention it only when asked.");
    const prompt = buildExplainerSystemPrompt(MACOS_CATALOG);
    expect(prompt).toBe(`${buildSystemPrompt(MACOS_CATALOG)}\n\n6. Accepted\n${ACCEPTED_SENTENCE}\n\n7. Length\n${EXPLAIN_SENTENCE}`);
    expect(EXPLAIN_SENTENCE).toBe("For the explain task: whyItMattersForYou and whatCouldHappen are each at most two short sentences, at most 240 characters.");
    expect(prompt).toContain(ACCEPTED_SENTENCE);
    expect(buildSystemPrompt(MACOS_CATALOG)).not.toContain(ACCEPTED_SENTENCE);
    expect(buildSystemPrompt(MACOS_CATALOG)).not.toContain("6. Accepted");
    expect(buildSystemPrompt(MACOS_CATALOG)).not.toContain("7. Length");
    expect(buildWatchInstructions()).not.toContain(EXPLAIN_SENTENCE);
    expect(buildWatchInstructions()).not.toContain(ACCEPTED_SENTENCE);
    expect(prompt).not.toContain("\u2014");
  });
});

describe("CHECKUP_SENTENCES", () => {
  it("leaves buildSystemPrompt byte-identical to the head of the watch fixture", () => {
    const pinned = readFileSync(join(__dirname, "..", "..", "fixtures", "watch-instructions.txt"), "utf8");
    expect(pinned.startsWith(buildSystemPrompt(MACOS_CATALOG))).toBe(true);
    for (const sentence of CHECKUP_SENTENCES) {
      expect(buildSystemPrompt(MACOS_CATALOG)).not.toContain(sentence);
      expect(pinned).not.toContain(sentence);
    }
  });

  it("carries the order, the second-person, the plain-names and the no-numbers sentences, and the block joins them", () => {
    expect(CHECKUP_SENTENCES).toHaveLength(5);
    expect(CHECKUP_SENTENCES[0]).toBe("For the checkup task: the app has already chosen the order; comment on it, never propose a different one, and never write what to click.");
    expect(CHECKUP_SENTENCES[1]).toContain("Write to the reader in the second person.");
    expect(CHECKUP_SENTENCES[1]).toContain("never say that you or the app changed anything");
    expect(CHECKUP_SENTENCES[2]).toContain("Use the plain names.");
    expect(CHECKUP_SENTENCES[3]).toContain("stepLines is one reason sentence per id in stepRuleIds");
    expect(CHECKUP_SENTENCES[4]).toContain("never repeat a number, a count or a day");
    expect(CHECKUP_SENTENCES[4]).toContain("Never say the Mac is safe, protected, secure, clean or fine.");
    expect(CHECKUP_INSTRUCTIONS_BLOCK).toBe(CHECKUP_SENTENCES.join(" "));
    for (const sentence of CHECKUP_SENTENCES) expect(sentence).not.toContain("\u2014");
  });

  it("buildCheckupInstructions is the explainer prompt, the checkup block and the plain names", () => {
    const text = buildCheckupInstructions(MACOS_CATALOG);
    expect(text).toBe(`${buildExplainerSystemPrompt(MACOS_CATALOG)}\n\n${CHECKUP_INSTRUCTIONS_BLOCK}\n\n${plainNamesBlock(MACOS_CATALOG)}`);
    expect(text).toContain(ACCEPTED_SENTENCE);
    expect(buildCheckupInstructions()).toBe(text);
    expect(buildWatchInstructions()).not.toContain(CHECKUP_INSTRUCTIONS_BLOCK);
  });
});

describe("withHiddenSentence (DESIGN-TIERS 2.5)", () => {
  const base = buildExplainerSystemPrompt(MACOS_CATALOG);

  it("leaves the instructions byte for byte without a hidden count", () => {
    expect(withHiddenSentence(base, {})).toBe(base);
    expect(withHiddenSentence(base, { hidden: 0 })).toBe(base);
  });

  it("adds one sentence with the count, singular for one", () => {
    expect(withHiddenSentence(base, { hidden: 7 })).toBe(`${base} ${HIDDEN_SENTENCE.many.replace("{n}", "7")}`);
    expect(withHiddenSentence(base, { hidden: 7 })).toContain("7 failing items are in the full version and not in this list.");
    expect(withHiddenSentence(base, { hidden: 1 })).toBe(`${base} ${HIDDEN_SENTENCE.one}`);
  });
});
