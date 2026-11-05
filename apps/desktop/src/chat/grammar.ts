import type { RemindWhen, RuleId, SecurityMemoryQuery } from "@talos/core";
import { matchRules, namesNothing } from "./accept-grammar";

/**
 * The agent grammars (docs/design/DESIGN-AGENT.md section 4 "Grammars"): the typed forms of the five intents, routed after the
 * composer's machine-text guard and the accept grammar, before any call. A phrase that names nothing falls through (null).
 */

export type GrammarMatch =
  | { readonly kind: "review_all" }
  /** A null rule: the form named nothing and no card stands for one; the controller asks which, or takes the one open card. */
  | { readonly kind: "remind"; readonly ruleId: RuleId | null; readonly when: RemindWhen }
  | { readonly kind: "what_if"; readonly ruleId: RuleId }
  | { readonly kind: "write_up" }
  | { readonly kind: "investigate"; readonly ruleId: RuleId | null }
  | { readonly kind: "close_watch" }
  /** The later forms: the newest card's rule when allowed.snooze lists it, else null (the app's own line). */
  | { readonly kind: "snooze"; readonly ruleId: RuleId | null }
  /** The journal's coverage question (DESIGN-JOURNAL section 5): the "What did you check?" chip at zero calls. */
  | { readonly kind: "what_checked" }
  | { readonly kind: "protection_status" }
  | { readonly kind: "security_recall"; readonly query: SecurityMemoryQuery }
  | { readonly kind: "email_review" }
  /** CHECKUP region (DESIGN-SIMPLE section 3): "do it for me" and "fix everything" tick every row of the idle result card; never a run. */
  | { readonly kind: "do_it_for_me" }
  /* CHAT LINES region (DESIGN-HOME-V2 section 3): the three fixed-answer chips' typed forms, zero calls, no plan needed. */
  | { readonly kind: "what_read" }
  | { readonly kind: "leaves_mac" }
  | { readonly kind: "what_reading" };

/** Fixed local answers work before a check-up plan exists. */
export const PLANLESS_KINDS: readonly GrammarMatch["kind"][] = ["what_read", "leaves_mac", "what_reading", "protection_status", "security_recall", "email_review"];

export interface GrammarContext {
  /** The plan's undone and later ids: what a reminder may name. */
  readonly undone: readonly RuleId[];
  /** Every failing rule (allowed.whatIf): what a what-if or a look-into may name. */
  readonly failing: readonly RuleId[];
  /** The newest card's rule, for a form with no phrase. */
  readonly newestRuleId: RuleId | null;
  /** allowed.snooze: what a typed "later" may put off. */
  readonly snoozable: readonly RuleId[];
  /** An idle result card is on the panel, so the typed "do it for me" has rows to tick; absent, the sentence goes to the model. */
  readonly resultOpen?: boolean;
}

const END = "[.!?]*$";

/** The later forms (busy slots and "later", 2026-10-18); a question mark keeps the text a typed turn. */
const LATER = new RegExp(`^(?:i(?:'ll| will) do (?:this|it|that) later|(?:maybe )?later|not now|skip (?:this|it|that)|leave (?:this|it|that) for now|remind me later)[.!]*$`, "i");

const REMIND_A = new RegExp(`^(?:(?:ask|remind|tell) me|bring (?:this|it) up)(?: again)?(?: about (.+?))? (tomorrow|on sunday|sunday)(?: about (.+?))?${END}`, "i");
const REMIND_B = new RegExp(`^(tomorrow|on sunday)[,.]? (?:ask|remind) me(?: again)?(?: about (.+?))?${END}`, "i");
const WHAT_IF = new RegExp(`^what (?:if|happens if|would happen if) i (?:leave|skip|ignore|don'?t (?:do|fix|lock|turn on)) (.+?)(?: alone)?\\??${END}`, "i");
const WRITE_UP = [new RegExp(`^(?:write|type|put) (?:this|it) up(?: for .+)?${END}`, "i"), new RegExp(`^(?:give|make|send) me a summary.*$`, "i")];
const LOOK_BARE = new RegExp(`^(?:look into (?:this|it|that)|look closer(?: at (?:this|it|that))?|check (?:this|that|it) again|dig into (?:this|it|that))${END}`, "i");
const LOOK_PHRASE = new RegExp(`^(?:look into|look closer at|dig into) (.+?)(?: again)?${END}`, "i");
/** CHECKUP region: the typed forms that tick every row of the result card (DESIGN-SIMPLE section 3). */
const DO_IT_FOR_ME = /^(?:do it for me|fix everything|fix it all|do them all)[.!]*$/i;
/** CHAT LINES region: the fixed-answer forms. "What do you read?" is the journal's coverage question above, not this one. */
const WHAT_READ = /^what (?:will|are you going to) you (?:read|look at|check|see)(?: on my mac)?\??$/i;
const LEAVES_MAC = /^(?:does (?:this|it|that|anything) (?:leave|go off|get sent off) (?:my|the) mac|does (?:this|it|that|anything) (?:go|get sent) (?:anywhere|out|online)|is (?:this|it|anything) (?:sent|uploaded) (?:anywhere|online|off my mac)|do you (?:send|upload) (?:anything|my data|my files)(?: anywhere| online)?)\??$/i;
const WHAT_READING = /^(?:what are you (?:reading|checking|looking at|doing)(?: now| right now)?|where are you(?: now| up to| at)?|how far (?:are you|along are you))\??$/i;
const CLOSER = new RegExp(`^(?:watch|check) (?:this |it )?(?:closer|more often)(?: for an hour)?${END}`, "i");
/** The four coverage forms of DESIGN-JOURNAL section 5, checked first since "check it again" is the recheck's. */
const WHAT_CHECKED = [
  /^what (did|do|have) you (check|checked|look(ed)? at|read|see|watch)( today| so far| this week)?\??$/i,
  /^what (can'?t|cannot|don'?t) you see\??$/i,
  /^how (much|far) (do|did|can) you (see|check|look)\??$/i,
  /^(show|tell) me (what|everything) you (checked|did|looked at)\??$/i,
];

function whenOf(word: string): RemindWhen {
  return word.toLowerCase() === "tomorrow" ? "tomorrow" : "sunday";
}

function recallWindow(phrase: string | undefined): NonNullable<SecurityMemoryQuery["window"]> {
  switch (phrase?.toLowerCase()) {
    case "today": return "today";
    case "yesterday": return "yesterday";
    case "this week": return "this_week";
    default: return "week";
  }
}

/** The candidate the phrase names; with no phrase, or one of stop words, the newest card's rule when it is a candidate. */
function resolve(phrase: string | undefined, candidates: readonly RuleId[], fallback: RuleId | null): RuleId | null {
  if (phrase === undefined || namesNothing(phrase)) return fallback !== null && candidates.includes(fallback) ? fallback : null;
  return matchRules(phrase, candidates)[0] ?? null;
}

/** The intent the typed text stands for, or null when no grammar matches or the phrase names nothing. */
export function grammarMatch(text: string, context: GrammarContext): GrammarMatch | null {
  // A curly apostrophe from the Mac's smart quotes reads as the plain one.
  const trimmed = text.trim().replace(/[\u2018\u2019]/g, "'");
  if (/^(?:(?:check|review|assess)(?: an?| this| my)? (?:email|message)|is this (?:email )?phishing)[.!?]*$/i.test(trimmed)) return { kind: "email_review" };
  const recall = /^(?:what (?:changed|happened)(?: on my mac)?|show (?:my )?(?:recent )?(?:security )?(?:history|activity|changes))(?: (today|yesterday|this week|recently))?[.!?]*$/i.exec(trimmed);
  if (recall !== null) return { kind: "security_recall", query: { window: recallWindow(recall[1]) } };
  const sourceRecall = /^show (?:my )?(?:recent )?(file|software|watch|settings|research) (?:activity|history|changes)(?: (today|yesterday|this week))?[.!?]*$/i.exec(trimmed);
  if (sourceRecall !== null) return { kind: "security_recall", query: { source: sourceRecall[1]!.toLowerCase() === "file" ? "files" : sourceRecall[1]!.toLowerCase() as "software" | "watch" | "settings" | "research", window: recallWindow(sourceRecall[2]) } };
  const search = /^(?:search|find)(?: my)? (?:security )?(?:history|activity) (?:for|about) (.+?)[.!?]*$/i.exec(trimmed);
  if (search !== null) return { kind: "security_recall", query: { text: search[1]!, window: "all" } };
  if (/^(?:protection status|am i protected|what is protecting my mac)[.!?]*$/i.test(trimmed)) return { kind: "protection_status" };
  if (/^(?:(?:help me |please )?(?:review|check)(?: all)? (?:the )?(?:things|issues|everything)(?: to fix)?|guide me(?: through (?:all |the )?(?:fixes|issues|everything))?)[.!?]*$/i.test(trimmed)) return { kind: "review_all" };
  if (WHAT_CHECKED.some((p) => p.test(trimmed))) return { kind: "what_checked" };
  if (WHAT_READ.test(trimmed)) return { kind: "what_read" };
  if (LEAVES_MAC.test(trimmed)) return { kind: "leaves_mac" };
  if (WHAT_READING.test(trimmed)) return { kind: "what_reading" };
  if (context.resultOpen === true && DO_IT_FOR_ME.test(trimmed)) return { kind: "do_it_for_me" };
  if (LATER.test(trimmed)) {
    const newest = context.newestRuleId;
    return { kind: "snooze", ruleId: newest !== null && context.snoozable.includes(newest) ? newest : null };
  }
  const a = REMIND_A.exec(trimmed);
  const b = a === null ? REMIND_B.exec(trimmed) : null;
  if (a !== null || b !== null) {
    const phrase = a !== null ? (a[1] ?? a[3]) : b?.[2];
    const when = whenOf((a !== null ? a[2] : b?.[1]) ?? "");
    const ruleId = resolve(phrase, context.undone, context.newestRuleId);
    // A phrase that names something no reminder can take goes to the model; a bare form stays here.
    if (ruleId === null && phrase !== undefined && !namesNothing(phrase)) return null;
    return { kind: "remind", ruleId, when };
  }
  const whatIf = WHAT_IF.exec(trimmed);
  if (whatIf !== null) {
    const ruleId = resolve(whatIf[1], context.failing, context.newestRuleId);
    return ruleId === null ? null : { kind: "what_if", ruleId };
  }
  if (WRITE_UP.some((p) => p.test(trimmed))) return { kind: "write_up" };
  if (CLOSER.test(trimmed)) return { kind: "close_watch" };
  if (LOOK_BARE.test(trimmed)) return { kind: "investigate", ruleId: context.newestRuleId };
  const look = LOOK_PHRASE.exec(trimmed);
  if (look !== null) {
    const ruleId = resolve(look[1], context.failing, context.newestRuleId);
    return ruleId === null ? null : { kind: "investigate", ruleId };
  }
  return null;
}
