import { PATH_LIKE, REASSURANCE } from "../watch/validate";
import { containsCommandText } from "./validate";

/** "I'm Talos", "I am Talos Labs", "as Talos", "I, Talos": the model naming itself as the product. */
const IDENTITY_TALOS = /\b(I['’]m|I am|this is|as|I,)\s+Talos( Labs)?\b/i;
/** "I'm the app", "I am the app": the model naming itself as the app. */
const IDENTITY_APP = /\b(I['’]m|I am)\s+the app\b/i;
const APP_AND_I = /\bthe app and I\b/i;
const OUR_APP = /\b(my|our) app\b/i;

/** True when the text claims to be Talos Labs or the app; a conversational "I" passes. */
export function claimsAppIdentity(text: string): boolean {
  return IDENTITY_TALOS.test(text) || IDENTITY_APP.test(text) || APP_AND_I.test(text) || OUR_APP.test(text);
}

/** One adverb may sit between the auxiliary and the verb: "I've already turned", "I just now fixed". */
const ADVERB = "(\\s+(already|now|also|then))?";
/** Past, present, future and progressive forms of the verbs the model may never claim for itself; watching is the app's job too. */
const ACTION_CLAIM = new RegExp(
  "\\b(I|we)(['’]ll| will|['’]ve| have| just|['’]m| am|['’]re| are| did)?" +
    ADVERB +
    "\\s?(fix(ed|ing)?|turn(ed|ing)?|switch(ed|ing)?|chang(ed|ing)|enabl(ed|ing)|disabl(ed|ing)|remov(ed|ing)|delet(ed|ing)|install(ed|ing)?|updat(ed|ing)|ran|run(ning)?|appl(ied|ying)|lock(ed|ing)?|encrypt(ed|ing)?|open(ed|ing)|start(ed|ing)?|stopp(ed|ing)|check(ed|ing)|handl(ed|ing)|sort(ed|ing)|activat(ed|ing)|secur(ed|ing)|tak(en|ing) care|took care|watch(ed|ing)?|keep(ing)?\\s+(watching|checking|looking|an eye))\\b",
  "i",
);
/** Bare stems only behind a future claim, so "I'm open to questions" and "I'm set on that" pass. */
const FUTURE_CLAIM = new RegExp("\\b(I|we)(['’]ll| will)" + ADVERB + "\\s+(open|check|handle|take care|sort|set|activate|secure)\\b", "i");
/** "I have set", "we just set": the irregular past of set behind a past auxiliary. */
const PAST_SET = new RegExp("\\b(I|we)(['’]ve| have| just| did)" + ADVERB + "\\s+set\\b", "i");
/** "Done" opening a line or a sentence. */
const DONE_CLAIM = /(^\s*|[.!?]\s+)Done\b/m;
/** The changes the app is never said to have made; "run" and "check" are what it does on a tap, so they stay out. */
const APP_PAST = "fixed|turned|switched|changed|enabled|disabled|removed|deleted|installed|updated|applied|locked|encrypted|secured|activated|sorted|handled|taken care";
const APP_STEM = "fix|turn|switch|change|enable|disable|remove|delete|install|update|apply|lock|encrypt|secure|activate|sort|handle|take care";
/** "The app has turned on", "Talos fixed", "Talos Labs will lock": the app named as the actor; "the App Store" is not the app. */
const APP_ACTION = new RegExp(`\\b(the app|Talos( Labs)?)\\b(?! store)\\s+(((has|have|had|is|are|was|were|just|already|now)\\s+)*(been\\s+)?(${APP_PAST})|(will|is going to)\\s+(${APP_STEM}))\\b`, "i");
/** "Your firewall has been turned on": a change claimed in the passive. */
const PASSIVE_ACTION = new RegExp(`\\b(has|have|had|was|were|is|are)\\s+been\\s+(${APP_PAST})\\b`, "i");
/** "That's taken care of", "it's sorted": a change claimed with no actor. */
const AGENTLESS_DONE = /\b(that[’']?s|it[’']?s|this is|all)\s+(taken care of|sorted|handled|done now)\b/i;

/** True when the text says the model, the app or nobody in particular did, is doing, will do or has changed something. */
export function claimsAction(text: string): boolean {
  return ACTION_CLAIM.test(text) || FUTURE_CLAIM.test(text) || PAST_SET.test(text) || DONE_CLAIM.test(text) || APP_ACTION.test(text) || PASSIVE_ACTION.test(text) || AGENTLESS_DONE.test(text);
}

/** The chat's prose rule, run on every partial and the final value: commands, identity claims and action claims. */
export function replyRejected(text: string): boolean {
  return containsCommandText(text) || claimsAppIdentity(text) || claimsAction(text);
}

/** DESIGN-AI-PRESENCE section 6's form; watch/validate's PORT_LIKE also catches a dotted host and is not reused here. */
const PORT_LIKE_PROSE = /(?<![0-9]):[0-9]{2,5}\b/;
const RULE_ID_LIKE = /\bTL-[A-Z]{3}-/;
const FAKE_CITATION = /\b(step|section)\s*[0-9]/i;
const AUTHORITY = /\b(NIST|CISA|SANS|NCSC)\b/;
const MACHINE_WORDS = /\b(pid|kill|rm|unload|launchctl|daemon)\b/i;

/** True when the text carries a command, a path, a port, a rule id, a fake citation or a machine word; DESIGN-AI-PRESENCE section 6. */
export function containsMachineText(text: string): boolean {
  return (
    containsCommandText(text) ||
    PATH_LIKE.test(text) ||
    PORT_LIKE_PROSE.test(text) ||
    RULE_ID_LIKE.test(text) ||
    FAKE_CITATION.test(text) ||
    AUTHORITY.test(text) ||
    MACHINE_WORDS.test(text)
  );
}

const DIGIT = /\d/;
const WEEKDAY = /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i;
const NUMBER_WORD_UNIT = /\b(one|two|three|four|five|six|seven|eight|nine|ten)\s+(minutes?|hours?|days?|weeks?|changes?)\b/i;

/** A digit, a weekday, or one to ten before minutes, hours, days, weeks or changes: the app owns the numbers. */
export function containsDayNumbers(text: string): boolean {
  return DIGIT.test(text) || WEEKDAY.test(text) || NUMBER_WORD_UNIT.test(text);
}

/** The window's reassurance words, reused from the watch validator. */
export function containsReassurance(text: string): boolean {
  return REASSURANCE.test(text);
}
