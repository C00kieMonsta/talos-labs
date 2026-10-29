import { describe, expect, it } from "vitest";
import type { RuleId } from "@talos/core";
import { PLANLESS_KINDS, grammarMatch } from "./grammar";
import type { GrammarContext } from "./grammar";
import { machineText } from "./guard";

/** The dev machine's undone and failing ids: the firewall, the disk, the waiting update, plus App Store updates as a later id. */
// `snoozable` is allowed.snooze.
const CONTEXT: GrammarContext = { undone: ["TL-MAC-002", "TL-MAC-001", "TL-MAC-010", "TL-MAC-011"], failing: ["TL-MAC-001", "TL-MAC-002", "TL-MAC-010", "TL-MAC-011", "TL-MAC-026"], newestRuleId: "TL-MAC-002", snoozable: ["TL-MAC-002", "TL-MAC-001", "TL-MAC-010", "TL-MAC-011"] };

const ids = (ids: readonly string[]) => ids as readonly RuleId[];

describe("grammarMatch", () => {
  it("routes bounded local memory questions and email review without a check-up plan", () => {
    expect(grammarMatch("What changed today?", CONTEXT)).toEqual({ kind: "security_recall", query: { window: "today" } });
    expect(grammarMatch("what happened on my Mac yesterday", CONTEXT)).toEqual({ kind: "security_recall", query: { window: "yesterday" } });
    expect(grammarMatch("Show recent file activity", CONTEXT)).toEqual({ kind: "security_recall", query: { source: "files", window: "week" } });
    expect(grammarMatch("What changed this week?", CONTEXT)).toEqual({ kind: "security_recall", query: { window: "this_week" } });
    expect(grammarMatch("Show file activity this week", CONTEXT)).toEqual({ kind: "security_recall", query: { source: "files", window: "this_week" } });
    expect(grammarMatch("search security history for FileVault", CONTEXT)).toEqual({ kind: "security_recall", query: { text: "FileVault", window: "all" } });
    expect(grammarMatch("Check an email", CONTEXT)).toEqual({ kind: "email_review" });
    expect(PLANLESS_KINDS).toContain("security_recall");
    expect(PLANLESS_KINDS).toContain("email_review");
    expect(grammarMatch("what changed in my bank account today?", CONTEXT)).toBeNull();
    expect(grammarMatch("check an email and then delete it", CONTEXT)).toBeNull();
  });
  it("answers exact protection questions locally without a plan", () => {
    for (const text of ["Protection status", "am I protected?", "What is protecting my Mac?"]) {
      expect(grammarMatch(text, CONTEXT)).toEqual({ kind: "protection_status" });
    }
    expect(PLANLESS_KINDS).toContain("protection_status");
    expect(grammarMatch("am I protected from this specific exploit?", CONTEXT)).toBeNull();
  });
  it("routes guided review requests without requiring an idle result card", () => {
    for (const text of ["help me review all the things to fix", "Guide me", "review everything", "guide me through all fixes"]) {
      expect(grammarMatch(text, CONTEXT), text).toEqual({ kind: "review_all" });
    }
    expect(grammarMatch("review everything about my bank account", CONTEXT)).toBeNull();
  });

  it("the reminder's two forms resolve through the headline words and synonyms, or the newest card with no phrase", () => {
    expect(grammarMatch("ask me tomorrow", CONTEXT)).toEqual({ kind: "remind", ruleId: "TL-MAC-002", when: "tomorrow" });
    expect(grammarMatch("Remind me on Sunday about the firewall", CONTEXT)).toEqual({ kind: "remind", ruleId: "TL-MAC-002", when: "sunday" });
    expect(grammarMatch("tomorrow, ask me about the disk", CONTEXT)).toEqual({ kind: "remind", ruleId: "TL-MAC-001", when: "tomorrow" });
    expect(grammarMatch("bring this up on Sunday", CONTEXT)).toEqual({ kind: "remind", ruleId: "TL-MAC-002", when: "sunday" });
    expect(grammarMatch("ask me again tomorrow.", CONTEXT)).toEqual({ kind: "remind", ruleId: "TL-MAC-002", when: "tomorrow" });
    // A bare form with no card to stand for stays here with no rule: the controller asks which (C4).
    expect(grammarMatch("ask me tomorrow", { ...CONTEXT, newestRuleId: null })).toEqual({ kind: "remind", ruleId: null, when: "tomorrow" });
    expect(grammarMatch("remind me on Sunday", { ...CONTEXT, newestRuleId: null })).toEqual({ kind: "remind", ruleId: null, when: "sunday" });
    expect(grammarMatch("remind me about it on Sunday", { ...CONTEXT, newestRuleId: null })).toEqual({ kind: "remind", ruleId: null, when: "sunday" });
    // A phrase that names something no reminder can take still goes to the model.
    expect(grammarMatch("remind me about my cat on sunday", CONTEXT)).toBeNull();
    expect(grammarMatch("remind me about the firewall tomorrow", { ...CONTEXT, undone: ids(["TL-MAC-001"]) })).toBeNull();
    // The newest card's rule is only a target while a reminder may still name it.
    expect(grammarMatch("ask me tomorrow", { ...CONTEXT, newestRuleId: "TL-MAC-026" })).toEqual({ kind: "remind", ruleId: null, when: "tomorrow" });
    expect(grammarMatch("remind me tomorrow about it", CONTEXT)).toEqual({ kind: "remind", ruleId: "TL-MAC-002", when: "tomorrow" });
    expect(grammarMatch("ask me tomorrow about this", CONTEXT)).toEqual({ kind: "remind", ruleId: "TL-MAC-002", when: "tomorrow" });
  });

  it("the what-if question resolves against the failing rules; the write-up forms carry no id", () => {
    expect(grammarMatch("what if I leave the disk alone?", CONTEXT)).toEqual({ kind: "what_if", ruleId: "TL-MAC-001" });
    expect(grammarMatch("What happens if I skip the backup", CONTEXT)).toEqual({ kind: "what_if", ruleId: "TL-MAC-026" });
    expect(grammarMatch("what if I don't turn on the firewall?", CONTEXT)).toEqual({ kind: "what_if", ruleId: "TL-MAC-002" });
    expect(grammarMatch("what if I leave it", CONTEXT)).toEqual({ kind: "what_if", ruleId: "TL-MAC-002" });
    expect(grammarMatch("what if I leave it", { ...CONTEXT, newestRuleId: null })).toBeNull();
    expect(grammarMatch("what if I leave it", { ...CONTEXT, newestRuleId: "TL-MAC-008" })).toBeNull();
    expect(grammarMatch("write this up for my son", CONTEXT)).toEqual({ kind: "write_up" });
    expect(grammarMatch("Write it up", CONTEXT)).toEqual({ kind: "write_up" });
    expect(grammarMatch("give me a summary I can send", CONTEXT)).toEqual({ kind: "write_up" });
  });

  it("look into this and the closer watch route to the gated kinds; a phrase names a failing rule", () => {
    expect(grammarMatch("look into this", CONTEXT)).toEqual({ kind: "investigate", ruleId: "TL-MAC-002" });
    expect(grammarMatch("look closer", { ...CONTEXT, newestRuleId: null })).toEqual({ kind: "investigate", ruleId: null });
    expect(grammarMatch("dig into this", CONTEXT)).toEqual({ kind: "investigate", ruleId: "TL-MAC-002" });
    expect(grammarMatch("check that again", CONTEXT)).toEqual({ kind: "investigate", ruleId: "TL-MAC-002" });
    expect(grammarMatch("look into the disk", CONTEXT)).toEqual({ kind: "investigate", ruleId: "TL-MAC-001" });
    expect(grammarMatch("watch closer for an hour", CONTEXT)).toEqual({ kind: "close_watch" });
    expect(grammarMatch("Check more often", CONTEXT)).toEqual({ kind: "close_watch" });
  });

  it("near-misses fall through to the model, and a path is caught by the guard first", () => {
    expect(grammarMatch("remind me on Friday", CONTEXT)).toBeNull();
    expect(grammarMatch("what if it rains", CONTEXT)).toBeNull();
    expect(grammarMatch("what if I leave the kettle alone?", CONTEXT)).toBeNull();
    expect(grammarMatch("look into the kettle", CONTEXT)).toBeNull();
    expect(grammarMatch("look at the firewall", CONTEXT)).toBeNull();
    expect(grammarMatch("look at this", CONTEXT)).toBeNull();
    expect(grammarMatch("why does the disk matter?", CONTEXT)).toBeNull();
    expect(machineText("remind me about /Users/alice tomorrow")).toBe(true);
    expect(machineText("what if I leave ~/Public alone?")).toBe(true);
  });
});

/* Busy slots and "later" (2026-10-18): the later forms route to the snooze card at zero calls. */
describe("grammarMatch: the later forms", () => {
  const LATER = ["i will do this later", "i'll do it later", "later", "not now", "skip this", "skip it", "leave it for now", "remind me later"];

  it("every later form names the newest card's rule, whatever the case or trailing punctuation", () => {
    for (const text of LATER) {
      expect(grammarMatch(text, CONTEXT), text).toEqual({ kind: "snooze", ruleId: "TL-MAC-002" });
      expect(grammarMatch(text.toUpperCase(), CONTEXT), text).toEqual({ kind: "snooze", ruleId: "TL-MAC-002" });
      expect(grammarMatch(`${text}.`, CONTEXT), text).toEqual({ kind: "snooze", ruleId: "TL-MAC-002" });
      expect(grammarMatch(`  ${text}!  `, CONTEXT), text).toEqual({ kind: "snooze", ruleId: "TL-MAC-002" });
    }
    expect(grammarMatch("Later...", CONTEXT)).toEqual({ kind: "snooze", ruleId: "TL-MAC-002" });
  });

  it("with no card on screen, or a newest card outside allowed.snooze, the intent carries no rule", () => {
    expect(grammarMatch("i will do this later", { ...CONTEXT, newestRuleId: null })).toEqual({ kind: "snooze", ruleId: null });
    expect(grammarMatch("not now", { ...CONTEXT, newestRuleId: "TL-MAC-026" })).toEqual({ kind: "snooze", ruleId: null });
    expect(grammarMatch("later", { ...CONTEXT, snoozable: ids([]) })).toEqual({ kind: "snooze", ruleId: null });
  });

  it("near misses stay typed turns, and the reminder forms keep their own card", () => {
    expect(grammarMatch("later today?", CONTEXT)).toBeNull();
    expect(grammarMatch("not now but why", CONTEXT)).toBeNull();
    expect(grammarMatch("later on the firewall", CONTEXT)).toBeNull();
    expect(grammarMatch("i will do this later, but what does it cost?", CONTEXT)).toBeNull();
    expect(grammarMatch("remind me tomorrow", CONTEXT)).toEqual({ kind: "remind", ruleId: "TL-MAC-002", when: "tomorrow" });
    expect(grammarMatch("remind me on sunday", CONTEXT)).toEqual({ kind: "remind", ruleId: "TL-MAC-002", when: "sunday" });
  });
});

/* JOURNAL region (DESIGN-JOURNAL section 5): the four coverage forms resolve to the "What did you check?" chip at zero calls. */
describe("grammarMatch: the coverage forms", () => {
  const FORMS = [
    "what did you check",
    "what do you check",
    "what have you checked",
    "what did you look at",
    "what did you looked at",
    "what did you read today",
    "what have you read so far",
    "what do you watch this week",
    "what can't you see",
    "what can\u2019t you see",
    "what cant you see",
    "what cannot you see",
    "what don't you see",
    "how much do you see",
    "how far did you check",
    "how much can you look",
    "show me what you checked",
    "tell me everything you did",
    "show me what you looked at",
  ];

  it("every form matches in either case, with or without the question mark, and carries no rule", () => {
    for (const text of FORMS) {
      expect(grammarMatch(text, CONTEXT), text).toEqual({ kind: "what_checked" });
      expect(grammarMatch(`${text}?`, CONTEXT), text).toEqual({ kind: "what_checked" });
      expect(grammarMatch(text.toUpperCase(), CONTEXT), text).toEqual({ kind: "what_checked" });
      expect(grammarMatch(`  ${text}  `, { ...CONTEXT, newestRuleId: null }), text).toEqual({ kind: "what_checked" });
    }
  });

  it("near misses fall through, and the recheck and reminder forms keep their own intents", () => {
    expect(grammarMatch("what did you check on the disk", CONTEXT)).toBeNull();
    expect(grammarMatch("what did you check?!", CONTEXT)).toBeNull();
    expect(grammarMatch("what can you see", CONTEXT)).toBeNull();
    expect(grammarMatch("how often do you check", CONTEXT)).toBeNull();
    expect(grammarMatch("show me the list", CONTEXT)).toBeNull();
    expect(grammarMatch("tell me what you think", CONTEXT)).toBeNull();
    expect(grammarMatch("check it again", CONTEXT)).toEqual({ kind: "investigate", ruleId: "TL-MAC-002" });
    expect(grammarMatch("check that again", CONTEXT)).toEqual({ kind: "investigate", ruleId: "TL-MAC-002" });
    expect(grammarMatch("remind me tomorrow", CONTEXT)).toEqual({ kind: "remind", ruleId: "TL-MAC-002", when: "tomorrow" });
  });
});
