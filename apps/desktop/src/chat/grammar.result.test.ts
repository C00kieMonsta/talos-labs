import { describe, expect, it } from "vitest";
import { grammarMatch } from "./grammar";
import type { GrammarContext } from "./grammar";

/* CHECKUP region (DESIGN-SIMPLE section 3): the typed forms that tick every row of the result card. */
const CONTEXT: GrammarContext = { undone: ["TL-MAC-002"], failing: ["TL-MAC-002"], newestRuleId: null, snoozable: [], resultOpen: true };

describe("the typed do-it-for-me forms", () => {
  it("do it for me and fix everything match while the result card is idle, with a full stop or not", () => {
    for (const text of ["do it for me", "Fix everything", "fix it all.", "Do them all!", "  do it for me  "]) expect(grammarMatch(text, CONTEXT), text).toEqual({ kind: "do_it_for_me" });
  });

  it("fall through to the model with no idle result card, and never match a question", () => {
    expect(grammarMatch("fix everything", { ...CONTEXT, resultOpen: false })).toBeNull();
    expect(grammarMatch("fix everything", { ...CONTEXT, resultOpen: undefined })).toBeNull();
    expect(grammarMatch("fix everything?", CONTEXT)).toBeNull();
    expect(grammarMatch("fix everything now", CONTEXT)).toBeNull();
  });
});
