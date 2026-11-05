import type { GuidedPlan, RuleId } from "@talos/core";
import { guidedFor, ruleIdsOf } from "../guided/plan";

/** The accept grammar (docs/design/DESIGN-CHAT.md "Person turns", check 3). Core holds no copy of the synonyms. */

export const ACCEPT_PATTERNS: readonly RegExp[] = [
  /^(?:leave|skip|ignore|forget)\s+(.+?)(?:\s+alone)?[.!?]*$/i,
  /^i know\s+(?:about\s+)?(.+?)[.!?]*$/i,
  /^(?:don'?t|do not|stop)\s+(?:ask|bring|mention|remind)(?:ing)?\s+me\s+(?:about\s+)?(.+?)[.!?]*$/i,
];

/** A few words a person uses for a rule that its headline does not carry. Keyed by rule, lower-case. */
export const ACCEPT_SYNONYMS: Readonly<Partial<Record<RuleId, readonly string[]>>> = {
  "TL-MAC-001": ["disk", "filevault", "encrypt", "encryption", "encrypted"],
  "TL-MAC-002": ["firewall"],
  "TL-MAC-003": ["stealth", "firewall mode"],
  "TL-MAC-008": ["updates", "update", "macos updates"],
  "TL-MAC-011": ["app store", "app updates"],
  "TL-MAC-013": ["screen lock", "lock screen", "screensaver", "screen saver"],
  "TL-MAC-022": ["sharing", "shared folder", "share", "folder"],
  "TL-MAC-026": ["backup", "backups", "time machine"],
  "TL-MAC-029": ["login key", "ssh key", "key"],
};

/** Words that carry no item on their own; "now" and "later" so "leave it for now" falls through to the grammar's later forms. */
const STOP = new Set(["the", "a", "an", "my", "your", "it", "that", "this", "these", "those", "one", "thing", "is", "are", "not", "no", "on", "off", "do", "does", "has", "have", "mac", "me", "about", "alone", "its", "for", "of", "to", "from", "with", "and", "or", "in", "own", "their", "they", "them", "now", "later"]);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9']+/)
    .filter((w) => w.length > 0 && !STOP.has(w));
}

/** True for a phrase of stop words only ("it", "this one"): it names nothing on its own. */
export function namesNothing(phrase: string): boolean {
  return words(phrase).length === 0;
}

/** A reply to an explicit local choice. A question mentioning a finding is not a selection. */
export function acceptSelection(text: string, candidates: readonly RuleId[]): RuleId | null {
  const normalise = (value: string) => value.trim().toLowerCase().replace(/[\u2018\u2019]/g,"'").replace(/^["\u201c\u201d]+|["\u201c\u201d.!]+$/g,"").trim();
  const wanted = normalise(text);
  return candidates.find(id => normalise(guidedFor(id).headline) === wanted || (ACCEPT_SYNONYMS[id] ?? []).some(s => normalise(s) === wanted)) ?? null;
}

/** The captured phrase, or null when no pattern matches. */
export function acceptPhrase(text: string): string | null {
  const trimmed = text.trim();
  for (const pattern of ACCEPT_PATTERNS) {
    const match = pattern.exec(trimmed);
    if (match?.[1] !== undefined) return match[1].trim();
  }
  return null;
}

function ruleMatches(ruleId: RuleId, phrase: string, phraseWords: readonly string[]): boolean {
  const lower = phrase.toLowerCase();
  for (const synonym of ACCEPT_SYNONYMS[ruleId] ?? []) if (lower.includes(synonym)) return true;
  const headline = new Set(words(guidedFor(ruleId).headline));
  return phraseWords.some((w) => headline.has(w));
}

/** The candidates the phrase names, by synonym or headline word, in candidate order; empty for a phrase of stop words. */
export function matchRules(phrase: string, candidates: readonly RuleId[]): RuleId[] {
  const phraseWords = words(phrase);
  if (phraseWords.length === 0) return [];
  return candidates.filter((id) => ruleMatches(id, phrase, phraseWords));
}

/** The rules the phrase names among the plan's undone and later items, in plan order; empty when nothing matches. */
export function acceptMatches(text: string, plan: GuidedPlan, doneStepIds: readonly string[] = []): readonly RuleId[] {
  const phrase = acceptPhrase(text);
  if (phrase === null) return [];
  const candidates: RuleId[] = [];
  for (const step of plan.steps) {
    if (doneStepIds.includes(step.id)) continue;
    for (const id of ruleIdsOf(step)) if (!candidates.includes(id)) candidates.push(id);
  }
  for (const id of plan.later) if (!candidates.includes(id)) candidates.push(id);
  return matchRules(phrase, candidates.filter((id) => !plan.accepted.includes(id)));
}
