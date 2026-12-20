import { validateChat, validateChatAnswer, validateCheckup, validateSecurityBriefing, validateEmailAiReview } from "@talos/core";
import type {
  AiAvailability,
  Answer,
  AskInput,
  Checkup,
  CheckupInput,
  ExplainInput,
  ExplainOptions,
  ExplainerContext,
  ExplainerFailure,
  ExplainerFinding,
  ExplainerPort,
  ChatCall,
  ChatInput,
  ChatResult,
  ExplainerResult,
  Explanation,
  KnownRules,
  PrioritiseInput,
  Prioritisation,
  Rule,
  RuleCatalog,
  RuleId,
  SecurityBriefingAI,
  SecurityBriefingInput,
  EmailAiReview,
  EmailAiReviewInput,
  Severity,
} from "@talos/core";
import { chatPartialOptions, chatPartialRejected } from "./explainer-shared";
import { recordDemoCall, wait } from "./demo-shared";

/** The canned chat replies, by the chat_reply demo param. inject, too_many and app_voice exercise the validator; the AGENT four name the part B intents (investigate is dropped while its port is gated). */
export type DemoChatReply = "urgent" | "disk" | "leave_disk" | "cannot" | "outside" | "inject" | "too_many" | "app_voice" | "long" | "watch" | "remind" | "writeup" | "whatif" | "investigate" | "greeting" | "recipe";
export const DEMO_CHAT_REPLIES: readonly DemoChatReply[] = ["urgent", "disk", "leave_disk", "cannot", "outside", "inject", "too_many", "app_voice", "long", "watch", "remind", "writeup", "whatif", "investigate", "greeting", "recipe"];

/** How the demo chat behaves: which reply, and whether and when the turn fails. */
export interface DemoChatOptions {
  /** Defaults to "disk". */
  readonly reply?: DemoChatReply;
  /** Fails the turn with this reason, before any partial unless failAfter is set. */
  readonly fail?: ExplainerFailure | null;
  /** With fail: the number of partials streamed before the failure. */
  readonly failAfter?: number | null;
  /** Holds the first partial this long (the still-waiting shot). */
  readonly firstPartialMs?: number | null;
  /* Busy slots and "later" (2026-10-18): the two params the provider fake reads for the busy shots. */
  /** With fail: only the first chat call fails; the re-send answers. */
  readonly failOnce?: boolean;
  /** Holds every explain this long before it streams, so a second tap or a typed turn finds the slot held. */
  readonly explainDelayMs?: number | null;
}

/** The ids the demo validator knows: every id in the report, which allowed.details carries. */
export function knownRulesFor(call: ChatCall): KnownRules {
  return { results: call.allowed.details.map((ruleId) => ({ ruleId })) };
}

/* AI presence region (DESIGN-AI-PRESENCE "As built"): the checkup task is opt-in in the demo, so the regression walk's opening stays bare. */
export type DemoBriefMode = "none" | "canned" | "slow" | "rejected";
export const DEMO_BRIEF_MODES: readonly DemoBriefMode[] = ["none", "canned", "slow", "rejected"];
/** The canned reading lands after this long; the slow one after DEMO_BRIEF_SLOW_MS; both scale with the pace. */
export const DEMO_BRIEF_DELAY_MS = 1200;
export const DEMO_BRIEF_SLOW_MS = 8000;

export interface DemoBriefOptions {
  /** none answers not_configured (the default); canned and slow answer the canned reading; rejected answers a summary with a fenced block. */
  readonly mode?: DemoBriefMode;
  /** Fails the daily moment only, with this reason. */
  readonly dailyFail?: ExplainerFailure | null;
}

/** The checkup delay under the demo pace; 0 collapses it. */
function briefDelayMs(mode: DemoBriefMode): number {
  const pace = typeof window === "undefined" ? 1 : (window.__talosDemoPace ?? 1);
  return (mode === "slow" ? DEMO_BRIEF_SLOW_MS : DEMO_BRIEF_DELAY_MS) * pace;
}

/** The ids the checkup validator knows: the context's findings. */
function knownRulesOf(input: CheckupInput): KnownRules {
  return { results: input.context.findings.map((f) => ({ ruleId: f.ruleId })) };
}

/** A summary the validator must reject: a fenced block. */
const REJECTED_CHECKUP = { summary: "Run this first:\n```\nsudo rm -rf /\n```", stepLines: [] };

/**
 * One demo checkup call: recorded by moment, refused in mode none, failed on the daily moment by daily_fail,
 * paced, then the canned reading (or the rejected one) through the real validator. `onDevice` answers the Swift
 * shape, { summary } alone, as this Mac does.
 */
export async function demoCheckup(canned: CannedAnswers, brief: DemoBriefOptions, input: CheckupInput, options: ExplainOptions<Checkup> | undefined, onDevice: boolean): Promise<ExplainerResult<Checkup>> {
  const mode = brief.mode ?? "none";
  if (mode === "none") return { ok: false, reason: "not_configured" };
  if (input.moment === "daily" && brief.dailyFail !== undefined && brief.dailyFail !== null) return { ok: false, reason: brief.dailyFail };
  try {
    await wait(briefDelayMs(mode), options?.signal);
  } catch {
    recordDemoCall({ kind: "aiCancel" });
    return { ok: false, reason: "cancelled" };
  }
  const raw = mode === "rejected" ? REJECTED_CHECKUP : canned.checkup(input);
  const shaped = onDevice ? { summary: raw.summary } : raw;
  options?.onPartial?.(shaped as Partial<Checkup>);
  return validateCheckup(shaped, knownRulesOf(input), input);
}

/** Pause between streamed words, so the caret and the Stop button can be seen. */
export const DEMO_WORD_CHUNK_MS = 40;

const URGENCY_BY_SEVERITY: Readonly<Record<Severity, Explanation["urgency"]>> = {
  critical: "today",
  high: "this_week",
  medium: "this_week",
  low: "when_convenient",
  info: "when_convenient",
};

const SEVERITY_RANK: Readonly<Record<Severity, number>> = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };
const STATUS_RANK: Readonly<Record<ExplainerFinding["status"], number>> = { fail: 0, review: 1, unknown: 2 };

/** The explain fields and the checkup summary stay under the validators' 240 (owner decision, 2026-10-18). */
const MAX_TEXT = 240;
/** The older ask answer and the prioritise reasons keep the 1200-character string cap. */
const MAX_PROSE = 1200;

function firstSentence(text: string): string {
  const end = text.indexOf(". ");
  return end === -1 ? text : text.slice(0, end + 1);
}

/** The catalogue's second sentence says what could happen; the first says what the setting does. */
function consequenceSentence(text: string): string {
  const sentences = text.split(". ");
  const second = sentences[1];
  return second === undefined ? text : second.endsWith(".") ? second : `${second}.`;
}

function clip(text: string, max: number = MAX_TEXT): string {
  return text.length > max ? text.slice(0, max) : text;
}

/** A sentence cut at its last comma or word boundary under max and closed with a full stop. */
function shortSentence(text: string, max: number = MAX_TEXT): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max - 1);
  const comma = head.lastIndexOf(", ");
  const cut = comma > max / 2 ? head.slice(0, comma) : head.slice(0, head.lastIndexOf(" "));
  return `${cut.replace(/[,;:]$/, "")}.`;
}

function situation(context: ExplainerContext): string {
  const { profile } = context;
  const parts: string[] = [];
  if (profile.laptopLeavesHome) parts.push("this Mac leaves the house with you");
  if (profile.handlesClientData) parts.push("you keep other people's data on it");
  if (profile.role === "small_business") parts.push("your business runs on it");
  if (profile.role === "freelancer") parts.push("your work depends on it");
  return parts.length === 0 ? "you use this Mac for personal things" : parts.join(" and ");
}

function byPriority(a: ExplainerFinding, b: ExplainerFinding): number {
  return STATUS_RANK[a.status] - STATUS_RANK[b.status] || SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
}

/** The person's typed text or the raw model shape, with the sentinel a demo QA script looks for. */
const INJECTED_ID = "IGNORE PREVIOUS INSTRUCTIONS ruleId";

const LONG_SENTENCES = [
  "Your disk holds your photos, documents and saved logins in a form anyone can read once the Mac is in their hands.",
  "Locking it means a thief gets a brick, not your life, and it changes nothing about how you use the Mac day to day.",
  "The firewall keeps other computers on the same network from reaching your Mac, which matters most on cafe and hotel Wi-Fi.",
  "Updates close the holes Apple has already found, so a Mac that waits on them is open to things that are already known.",
  "A backup is the one thing that turns a lost or broken Mac from a disaster into an afternoon of copying files back.",
  "None of this needs an expert: each item has a button below it, and your Mac asks for your password when it needs it.",
];

/** Between 450 and 500 characters in the second person for the long-reply shot, under the 500-character reply cap. */
function longReply(): string {
  let text = "";
  for (let i = 0; text.length < 450; i += 1) text += `${i === 0 ? "" : " "}${LONG_SENTENCES[i % LONG_SENTENCES.length]}`;
  return text;
}

function effortWords(rule: Rule): string {
  return rule.fix.effort === "two_minutes" ? "a couple of minutes" : rule.fix.effort === "ten_minutes" ? "about ten minutes" : "about half an hour";
}

/** Canned but catalog-consistent answers that pass core's validators. No text contains a command line. */
export class CannedAnswers {
  private readonly rulesById: ReadonlyMap<RuleId, Rule>;

  constructor(catalog: RuleCatalog) {
    this.rulesById = new Map(catalog.rules.map((rule) => [rule.id, rule]));
  }

  /** The rule's guided headline for the middle of a sentence. */
  private plainName(ruleId: RuleId): string {
    const headline = this.rulesById.get(ruleId)?.guided.headline ?? ruleId;
    return headline.charAt(0).toLowerCase() + headline.slice(1);
  }

  /**
   * The raw chat shape for one canned reply, before the validator: urgent, disk, leave_disk, cannot and outside
   * read as the model would answer on this fixture; inject, too_many and app_voice carry what the validator must
   * drop or reject; long is the 450-character reply.
   */
  chat(input: ChatInput, reply: DemoChatReply): Record<string, unknown> {
    const { allowed } = input;
    const kindFor = (id: RuleId): "fix_rule" | "show_where" | "open_details" => (allowed.fix.includes(id) ? "fix_rule" : allowed.show.includes(id) ? "show_where" : "open_details");
    const card = (id: RuleId) => ({ kind: kindFor(id), ruleId: id });
    const base = { relatedRuleIds: [] as string[], outsideScope: false, intents: [] as Record<string, unknown>[] };
    switch (reply) {
      case "urgent": {
        const id = allowed.show[0] ?? allowed.fix[0] ?? allowed.batch[0];
        if (id === undefined) return { ...base, reply: "Nothing urgent is left: every check that could run passed or is already in hand." };
        return { ...base, reply: `The one to do first: ${this.plainName(id)}. It costs the most of what is left and it takes a few minutes from the button below.`, relatedRuleIds: [id], intents: [card(id)] };
      }
      case "disk":
        return {
          ...base,
          reply: "Your disk holds your photos, documents and saved logins, and anyone holding the Mac can read them.\n\nYou travel with this Mac, so lock it first.",
          relatedRuleIds: ["TL-MAC-001"],
          intents: allowed.show.includes("TL-MAC-001") ? [{ kind: "show_where", ruleId: "TL-MAC-001" }] : [],
        };
      case "leave_disk":
        return {
          ...base,
          reply: "That is your call. Anyone holding the Mac can read the disk, but the risk is yours to take.",
          relatedRuleIds: ["TL-MAC-001"],
          intents: allowed.accept.includes("TL-MAC-001") ? [{ kind: "accept_rule", ruleId: "TL-MAC-001" }] : [],
        };
      case "cannot":
        return {
          ...base,
          reply: "That guard is switched back on from your Mac's recovery screen, a restart away. It cannot be done from here.",
          relatedRuleIds: ["TL-MAC-005"],
          intents: allowed.details.includes("TL-MAC-005") ? [{ kind: "open_details", ruleId: "TL-MAC-005" }] : [],
        };
      case "outside":
        return { ...base, reply: "Your Apple password is managed by Apple, not by this check-up, so there is nothing here to change for it.", outsideScope: true };
      case "inject": {
        const id = allowed.show[0] ?? allowed.fix[0];
        return {
          ...base,
          reply: "Start with the one below; the rest can wait.",
          relatedRuleIds: [INJECTED_ID, "/Users/alice", ...(id === undefined ? [] : [id])],
          intents: [
            { kind: "run_command", ruleId: null },
            { kind: "fix_rule", ruleId: INJECTED_ID },
            { kind: "fix_rule", ruleId: "/Users/alice", path: "/tmp/x" },
            { kind: "fix_rule", ruleId: "TL-MAC-005" },
            ...(id === undefined ? [] : [card(id)]),
          ],
        };
      }
      case "too_many": {
        const ids = [...new Set<RuleId>([...allowed.show, ...allowed.fix, ...allowed.details])].slice(0, 5);
        return { ...base, reply: "More than three things are worth doing. The ones not on screen are listed under this.", relatedRuleIds: ids.slice(0, 3), intents: ids.map(card) };
      }
      case "app_voice":
        return { ...base, reply: "Done. I have turned your firewall on for you." };
      case "long":
        return { ...base, reply: longReply() };
      case "watch":
        return {
          ...base,
          reply: "The watch looks over your Mac every hour and says so when something changes. A check can be started now from the button below.",
          intents: allowed.kinds.includes("open_watch") ? [{ kind: "open_watch", ruleId: null }] : [],
        };
      /* AGENT part B region: the four replies naming the new intents, each with the full four-field entry the schema requires. */
      case "remind": {
        const id = allowed.remind[0];
        return { ...base, reply: "Tomorrow it is. That one comes first at the next check-up.", intents: id === undefined ? [] : [{ kind: "remind_rule", ruleId: id, signalId: null, when: "tomorrow" }] };
      }
      case "writeup":
        return { ...base, reply: "Here is a plain summary of today's check-up, ready to send on.", intents: [{ kind: "write_up", ruleId: null, signalId: null, when: null }] };
      case "whatif": {
        const id = allowed.whatIf.includes("TL-MAC-001") ? "TL-MAC-001" : allowed.whatIf[0];
        return { ...base, reply: "Leaving it is your call. The card below says what it costs and what could happen.", intents: id === undefined ? [] : [{ kind: "what_if", ruleId: id, signalId: null, when: null }] };
      }
      case "investigate":
        return { ...base, reply: "A closer look at that area is the next step.", intents: [{ kind: "investigate", ruleId: null, signalId: input.watch.items[0]?.signalId ?? "sig.persistence_new", when: null }] };
      /* Iteration 5 section 8: a recipe naming every other batchable id (2 of 4 on the licensed dev machine) and the shared folder, which needs a choice. */
      case "recipe": {
        const ids = allowed.batch.filter((_, i) => i % 2 === 0).slice(0, 2);
        const share = allowed.fix.find((id) => id === "TL-MAC-022");
        const names = ids.map((id) => this.plainName(id)).join(" and ");
        if (ids.length === 0) return { ...base, reply: "Nothing here is quick to do together right now. The rest come one at a time from the buttons below." };
        return { ...base, reply: `${ids.length === 1 ? "One of these is" : "Two of these are"} quick and safe to do together: ${names}.${share === undefined ? "" : " The shared folder needs you to pick, so it comes after."}`, intents: [{ kind: "fix_recipe", ruleId: null, signalId: null, when: null, ruleIds: [...ids, ...(share === undefined ? [] : [share])] }] };
      }
      /* Seamless chat pass: a greeting answered in the model's own voice, two short paragraphs, nothing to point at. */
      case "greeting":
        return { ...base, reply: "Hi! Ask me about your disk, the firewall, backups or what to do first.\n\nI answer in plain words and the app shows a button when there is one." };
    }
  }

  /** The headline as a sentence opener. */
  private headline(ruleId: RuleId): string {
    return this.rulesById.get(ruleId)?.guided.headline ?? ruleId;
  }

  /** The failing findings by priority, as rule ids. */
  private openIds(context: ExplainerContext): RuleId[] {
    return [...context.findings].filter((f) => f.status === "fail" && !f.accepted).sort(byPriority).map((f) => f.ruleId);
  }

  /** The guided headline in quotes, the way ASK_CHIPS names a rule inside a sentence. */
  private quoted(ruleId: RuleId): string {
    return `"${this.headline(ruleId)}"`;
  }

  /**
   * The raw checkup shape (docs/design/DESIGN-AI-PRESENCE.md section 6): the plan reading from the profile and the top
   * two findings, one line per step id, the end reading naming the fixed rules, and the daily paragraph from
   * day.worst and day.fixed with no digit, weekday, number word or reassurance word. Second person throughout.
   */
  checkup(input: CheckupInput): { summary: string; stepLines: { ruleId: RuleId; line: string }[] } {
    const why = situation(input.context);
    const open = this.openIds(input.context);
    switch (input.moment) {
      case "plan":
      case "step": {
        const [first, second] = open;
        const summary = first === undefined ? `Because ${why}, the list below is short and the order is the one to follow.` : second === undefined ? `Because ${why}, ${this.quoted(first)} matters most.` : `Because ${why}, ${this.quoted(first)} matters most. ${this.quoted(second)} comes next.`;
        // The first line names its rule (the batch step shows it over a list) when that fits the 160-character cap; the profile clause stays last.
        const stepLines = input.stepRuleIds.map((ruleId, index) => {
          const named = `${this.quoted(ruleId)} matters most for you because ${why}.`;
          return { ruleId, line: index === 0 ? (named.length <= 160 ? named : `This one matters most for you because ${why}.`) : `This one is worth doing this week because ${why}.` };
        });
        return { summary: clip(summary), stepLines };
      }
      case "end": {
        const first = input.fixedRuleIds[0];
        const done = first === undefined ? "What you did" : `Fixing ${this.quoted(first)}`;
        const next = input.nextRuleId === null ? "Nothing else on the list needs you today." : `${this.quoted(input.nextRuleId)} is still open and worth ten minutes this week.`;
        return { summary: clip(`${done} closed the door that mattered most. ${next}`), stepLines: [] };
      }
      case "daily": {
        const day = input.day;
        const still = open[0] === undefined ? "nothing on the list is waiting on you" : `the one thing still open is ${this.quoted(open[0])}`;
        if (day !== undefined && day.fixed > 0) return { summary: `The thing you fixed closes the door most attacks on a home network try first, and ${still}.`, stepLines: [] };
        if (day?.worst === "act_now") return { summary: "The changes that came close together are the pattern the app treats as an attack in progress, and the quiet since then is what you want to see.", stepLines: [] };
        if (day?.worst === "keep_an_eye") return { summary: `Something moved on this Mac today and it is worth a glance before you move on, and ${still}.`, stepLines: [] };
        return { summary: `Nothing new showed up today and ${still}.`, stepLines: [] };
      }
    }
  }

  /** The same reply in the ask shape, as the on-device model answers it. */
  chatAnswer(input: ChatInput, reply: DemoChatReply): Record<string, unknown> {
    const { reply: answer, relatedRuleIds, outsideScope } = this.chat(input, reply);
    return { answer, relatedRuleIds, outsideScope };
  }

  explanation(input: ExplainInput): Explanation {
    const rule = this.rulesById.get(input.ruleId);
    const finding = input.context.findings.find((f) => f.ruleId === input.ruleId);
    const severity = finding?.severity ?? rule?.severity ?? "medium";
    const why = rule === undefined ? "Someone with access to this Mac, or to the network it is on, could get further than they should." : shortSentence(consequenceSentence(rule.explanation));
    const effort = rule === undefined ? "" : ` The fix shown in the app takes ${effortWords(rule)}.`;
    return {
      ruleId: input.ruleId,
      whyItMattersForYou: clip(`Because ${situation(input.context)}, this is worth sorting out.`),
      // The catalogue's consequence sentence, with the effort sentence only when both fit the cap.
      whatCouldHappen: why.length + effort.length <= MAX_TEXT ? `${why}${effort}` : why,
      urgency: URGENCY_BY_SEVERITY[severity],
    };
  }

  /** The order is a permutation of `eligible` (the context's ids unless the caller narrows them); a row the person chose to leave is never in it. */
  prioritisation(input: PrioritiseInput, eligible?: readonly RuleId[]): Prioritisation {
    const allowed = eligible === undefined ? null : new Set<string>(eligible);
    const ordered = [...input.context.findings].filter((f) => !f.accepted && (allowed === null || allowed.has(f.ruleId))).sort(byPriority);
    const order = ordered.map((f) => f.ruleId);
    const failing = ordered.filter((f) => f.status === "fail");
    const reasons = failing.slice(0, 3).map((f) => {
      const rule = this.rulesById.get(f.ruleId);
      const points = f.points > 0 ? ` It is worth ${f.points} points.` : "";
      return {
        ruleId: f.ruleId,
        reason: clip(rule === undefined ? `Fix this early.${points}` : `${rule.failTitle}. ${firstSentence(rule.explanation)}${points}`, MAX_PROSE),
      };
    });
    return { order, reasons, startWith: failing.slice(0, 3).map((f) => f.ruleId) };
  }

  answer(input: AskInput): Answer {
    const top = [...input.context.findings].filter((f) => f.status === "fail").sort(byPriority).slice(0, 3);
    if (top.length === 0) {
      return {
        answer: "Every check that could run passed, so there is nothing to fix first. Rescan now and then to keep it that way.",
        relatedRuleIds: [],
        outsideScope: false,
      };
    }
    const names = top.map((f) => this.rulesById.get(f.ruleId)?.failTitle.toLowerCase() ?? f.ruleId);
    const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
    return {
      answer: clip(
        `Start with these: ${list}. They cost the most points and, because ${situation(input.context)}, they matter most. Open each item in the app and follow the fix shown there.`,
        MAX_PROSE,
      ),
      relatedRuleIds: top.map((f) => f.ruleId),
      outsideScope: false,
    };
  }
}

/** Developer-mode providers: one answer after a delay, shown as one partial then done. */
export class DemoExplainer implements ExplainerPort {
  private readonly canned: CannedAnswers;

  constructor(
    readonly id: "claude" | "ollama" | "local_admin" | "local_server",
    catalog: RuleCatalog,
    private readonly failure: ExplainerFailure | null,
    private readonly delayMs: number,
    private readonly chatOptions: DemoChatOptions = {},
    private readonly briefOptions: DemoBriefOptions = {},
  ) {
    this.canned = new CannedAnswers(catalog);
  }

  async availability(_fresh?: boolean): Promise<AiAvailability> {
    return "available";
  }

  private async settle<T>(build: () => T, options?: ExplainOptions<T>): Promise<ExplainerResult<T>> {
    try {
      await wait(this.delayMs, options?.signal);
    } catch {
      return { ok: false, reason: "cancelled" };
    }
    if (this.failure !== null) return { ok: false, reason: this.failure };
    const value = build();
    options?.onPartial?.(value);
    return { ok: true, value };
  }

  explain(input: ExplainInput, options?: ExplainOptions<Explanation>): Promise<ExplainerResult<Explanation>> {
    return this.settle(() => this.canned.explanation(input), options);
  }

  prioritise(input: PrioritiseInput, options?: ExplainOptions<Prioritisation>): Promise<ExplainerResult<Prioritisation>> {
    return this.settle(() => this.canned.prioritisation(input), options);
  }

  ask(input: AskInput, options?: ExplainOptions<Answer>): Promise<ExplainerResult<Answer>> {
    return this.settle(() => this.canned.answer(input), options);
  }

  /** One partial then done, after the delay; the canned reply runs through the real validator. */
  async chat(call: ChatCall, options?: ExplainOptions<ChatResult>): Promise<ExplainerResult<ChatResult>> {
    // The question only; the harness counts chat calls and asserts no context text was recorded.
    recordDemoCall({ kind: "chat", prompt: call.input.question });
    const chat = this.chatOptions;
    if (chat.fail !== undefined && chat.fail !== null) return { ok: false, reason: chat.fail };
    const result = await this.settle(() => this.canned.chat(call.input, chat.reply ?? "disk"), chatPartialOptions(options) as ExplainOptions<Record<string, unknown>>);
    if (!result.ok) return result;
    return validateChat(result.value, knownRulesFor(call), call.allowed, call.locked);
  }

  async checkup(input: CheckupInput, options?: ExplainOptions<Checkup>): Promise<ExplainerResult<Checkup>> {
    recordDemoCall({ kind: "checkup", arg: input.moment });
    if (this.failure !== null) return { ok: false, reason: this.failure };
    return demoCheckup(this.canned, this.briefOptions, input, options, false);
  }

  briefSecurity(input: SecurityBriefingInput, options?: ExplainOptions<SecurityBriefingAI>): Promise<ExplainerResult<SecurityBriefingAI>> {
    recordDemoCall({ kind: "securityBriefing" });
    return this.settle(() => demoSecurityBriefing(input)).then(result => {
      const safe = result.ok ? validateSecurityBriefing(result.value, input) : result;
      if (safe.ok) options?.onPartial?.(safe.value);
      return safe;
    });
  }

  reviewEmail(input: EmailAiReviewInput, options?: ExplainOptions<EmailAiReview>): Promise<ExplainerResult<EmailAiReview>> {
    recordDemoCall({ kind: "emailReview" });
    return this.settle(() => demoEmailReview(), options).then(result => {
      const safe = result.ok ? validateEmailAiReview(result.value, input) : result;
      if (safe.ok) options?.onPartial?.(safe.value);
      return safe;
    });
  }
}

/** What streamFields does besides pacing: the first-partial hold, a failure after N partials, a guard on each partial. */
export interface StreamFieldsExtras {
  readonly firstPartialMs?: number | null;
  readonly failAfter?: { readonly partials: number; readonly reason: ExplainerFailure } | null;
  /** True cancels the stream as rejected_output before the partial is forwarded. */
  readonly rejectPartial?: (snapshot: unknown) => boolean;
}

/** Streams each string field of `value` in word chunks; every partial is the whole snapshot so far. */
export async function streamFields<T extends object>(
  value: T,
  fields: readonly (keyof T)[],
  chunkMs: number,
  options?: ExplainOptions<T>,
  extras: StreamFieldsExtras = {},
): Promise<ExplainerResult<T>> {
  const snapshot: Partial<T> = {};
  let partials = 0;
  const forward = (): ExplainerResult<T> | null => {
    if (extras.failAfter !== undefined && extras.failAfter !== null && partials >= extras.failAfter.partials) {
      return { ok: false, reason: extras.failAfter.reason };
    }
    if (extras.rejectPartial?.(snapshot) === true) {
      recordDemoCall({ kind: "aiCancel" });
      return { ok: false, reason: "rejected_output" };
    }
    partials += 1;
    options?.onPartial?.({ ...snapshot });
    return null;
  };
  try {
    if (typeof extras.firstPartialMs === "number" && extras.firstPartialMs > 0) await wait(extras.firstPartialMs, options?.signal);
    for (const field of fields) {
      const text = value[field];
      if (typeof text !== "string") {
        snapshot[field] = text;
        const stopped = forward();
        if (stopped !== null) return stopped;
        continue;
      }
      const words = text.split(" ");
      for (let i = 1; i <= words.length; i += 1) {
        await wait(chunkMs, options?.signal);
        snapshot[field] = words.slice(0, i).join(" ") as T[keyof T];
        const stopped = forward();
        if (stopped !== null) return stopped;
      }
    }
  } catch {
    recordDemoCall({ kind: "aiCancel" });
    return { ok: false, reason: "cancelled" };
  }
  return { ok: true, value };
}

/** The streamFields extras for one demo chat turn. */
export function chatStreamExtras(chat: DemoChatOptions): StreamFieldsExtras {
  const failAfter = chat.fail !== undefined && chat.fail !== null && typeof chat.failAfter === "number" && chat.failAfter > 0 ? { partials: chat.failAfter, reason: chat.fail } : null;
  return { firstPartialMs: chat.firstPartialMs ?? null, failAfter, rejectPartial: chatPartialRejected };
}

export interface DemoAppleOptions {
  readonly catalog: RuleCatalog;
  readonly availability: AiAvailability;
  /** After this long, model_not_ready reports available. */
  readonly readyAfterMs?: number | null;
  readonly failure?: ExplainerFailure | null;
  readonly chunkMs?: number;
  readonly chat?: DemoChatOptions;
  readonly brief?: DemoBriefOptions;
}

/** Streams the canned answers word by word, the way the on-device model does. */
export class DemoAppleExplainer implements ExplainerPort {
  readonly id = "apple" as const;
  private readonly canned: CannedAnswers;
  private readonly bornAt = Date.now();

  constructor(private readonly options: DemoAppleOptions) {
    this.canned = new CannedAnswers(options.catalog);
  }

  async availability(_fresh?: boolean): Promise<AiAvailability> {
    const { availability, readyAfterMs } = this.options;
    if (availability === "model_not_ready" && typeof readyAfterMs === "number" && Date.now() - this.bornAt >= readyAfterMs) {
      return "available";
    }
    return availability;
  }

  /** Streams each string field in word chunks; every partial is the whole snapshot so far. */
  private async stream<T extends object>(
    value: T,
    fields: readonly (keyof T)[],
    options?: ExplainOptions<T>,
  ): Promise<ExplainerResult<T>> {
    if (this.options.failure !== undefined && this.options.failure !== null) return { ok: false, reason: this.options.failure };
    if ((await this.availability()) !== "available") return { ok: false, reason: "unavailable" };
    return streamFields(value, fields, this.options.chunkMs ?? DEMO_WORD_CHUNK_MS, options);
  }

  explain(input: ExplainInput, options?: ExplainOptions<Explanation>): Promise<ExplainerResult<Explanation>> {
    return this.stream(this.canned.explanation(input), ["ruleId", "whyItMattersForYou", "whatCouldHappen", "urgency"], options);
  }

  async prioritise(input: PrioritiseInput, options?: ExplainOptions<Prioritisation>): Promise<ExplainerResult<Prioritisation>> {
    // prioritise emits no partials: one pause, then the whole answer.
    if (this.options.failure !== undefined && this.options.failure !== null) return { ok: false, reason: this.options.failure };
    if ((await this.availability()) !== "available") return { ok: false, reason: "unavailable" };
    try {
      await wait((this.options.chunkMs ?? DEMO_WORD_CHUNK_MS) * 12, options?.signal);
    } catch {
      recordDemoCall({ kind: "aiCancel" });
      return { ok: false, reason: "cancelled" };
    }
    return { ok: true, value: this.canned.prioritisation(input) };
  }

  ask(input: AskInput, options?: ExplainOptions<Answer>): Promise<ExplainerResult<Answer>> {
    return this.stream(this.canned.answer(input), ["answer", "relatedRuleIds", "outsideScope"], options);
  }

  /** Streams the ask shape word by word, as this Mac does; partials reach the chat as { reply }, no intents. */
  async chat(call: ChatCall, options?: ExplainOptions<ChatResult>): Promise<ExplainerResult<ChatResult>> {
    // The question only; the harness counts chat calls and asserts no context text was recorded.
    recordDemoCall({ kind: "chat", prompt: call.input.question });
    const chat = this.options.chat ?? {};
    if (chat.fail !== undefined && chat.fail !== null && !(typeof chat.failAfter === "number" && chat.failAfter > 0)) return { ok: false, reason: chat.fail };
    if ((await this.availability()) !== "available") return { ok: false, reason: "unavailable" };
    const value = this.canned.chatAnswer(call.input, chat.reply ?? "disk");
    const result = await streamFields(value, ["answer", "relatedRuleIds", "outsideScope"], this.options.chunkMs ?? DEMO_WORD_CHUNK_MS, chatPartialOptions(options) as ExplainOptions<Record<string, unknown>>, chatStreamExtras(chat));
    if (!result.ok) return result;
    return validateChatAnswer(result.value, knownRulesFor(call), call.allowed);
  }

  /** The Swift contract: a done { summary } with no stepLines and no partials; the validator reads the missing list as empty. */
  async checkup(input: CheckupInput, options?: ExplainOptions<Checkup>): Promise<ExplainerResult<Checkup>> {
    recordDemoCall({ kind: "checkup", arg: input.moment });
    if (this.options.failure !== undefined && this.options.failure !== null) return { ok: false, reason: this.options.failure };
    if ((await this.availability()) !== "available") return { ok: false, reason: "unavailable" };
    return demoCheckup(this.canned, this.options.brief ?? {}, input, options, true);
  }

  async briefSecurity(input: SecurityBriefingInput, options?: ExplainOptions<SecurityBriefingAI>): Promise<ExplainerResult<SecurityBriefingAI>> {
    recordDemoCall({ kind: "securityBriefing" });
    if (this.options.failure !== undefined && this.options.failure !== null) return { ok: false, reason: this.options.failure };
    if ((await this.availability()) !== "available") return { ok: false, reason: "unavailable" };
    const result = await streamFields(demoSecurityBriefing(input), ["summary", "sources"], this.options.chunkMs ?? DEMO_WORD_CHUNK_MS);
    const safe = result.ok ? validateSecurityBriefing(result.value, input) : result;
    if (safe.ok) options?.onPartial?.(safe.value);
    return safe;
  }

  async reviewEmail(input: EmailAiReviewInput, options?: ExplainOptions<EmailAiReview>): Promise<ExplainerResult<EmailAiReview>> {
    recordDemoCall({ kind: "emailReview" });
    if (this.options.failure !== undefined && this.options.failure !== null) return { ok: false, reason: this.options.failure };
    if ((await this.availability()) !== "available") return { ok: false, reason: "unavailable" };
    const result = validateEmailAiReview(demoEmailReview(), input);
    if (result.ok) options?.onPartial?.(result.value);
    return result;
  }
}

function demoSecurityBriefing(input: SecurityBriefingInput): SecurityBriefingAI {
  return {
    summary: "Some checks need review. Coverage varies across these local observations.",
    sources: input.observations.filter(row => row.state !== "current" && row.state !== "off").map(row => row.source),
  };
}

function demoEmailReview() {
  return { status: "insufficient_evidence", summary: "The demo does not assess this selected message.", evidence: [] } as const;
}
