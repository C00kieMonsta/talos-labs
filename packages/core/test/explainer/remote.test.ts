import { PASSWORD_AI_INSTRUCTIONS, passwordReviewTurns } from "../../src/password-review/ai";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AskInput, CheckupInput, Turn } from "../../src/ports/explainer-port";
import type { EmailAiReviewInput } from "../../src/email-review/ai";
import type { SecurityBriefingInput } from "../../src/security-briefing/ai";
import { buildDayDocument } from "../../src/daily/document";
import { calmRow, TODAY as DAILY_TODAY } from "../../src/daily/cases";
import { dayInputFor } from "../../src/daily/reading";
import { diffReports } from "../../src/guided/diff";
import { EXPLAINER_LIMITS, SAFE_STRING_PATTERN } from "../../src/ports/explainer-port";
import { SIGNAL_IDS } from "../../src/ports/watch-port";
import { buildScope, scopeForModel } from "../../src/journal/scope";
import { JOURNAL_LIMITS } from "../../src/journal/types";
import { SEED_NOW, weekSeed } from "../journal/seed";
import { buildAllowed, toAllowedInput } from "../../src/chat/allowed";
import { CHAT_EVENTS, type ChatInput } from "../../src/chat/input";
import { evaluate } from "../../src/engine/evaluate";
import { toExplainerContext } from "../../src/explainer/context";
import { toWatchContext } from "../../src/explainer/watch-context";
import {
  CHATGPT_MODEL_PATTERN,
  DEFAULT_CHATGPT_MODEL,
  askTurns,
  chatTurns,
  checkupTurns,
  emailReviewTurns,
  buildEmailReviewInstructions,
  securityBriefingTurns,
  buildSecurityBriefingInstructions,
  claudePromptFor,
  explainTurns,
  plainNamesBlock,
  prioritiseTurns,
  offeredWatchSchema,
  responsesRequestBody,
  strictSchema,
  watchRequestBody,
  watchTurns,
  CHAT_INSTRUCTIONS_BLOCK,
  CHECKUP_INSTRUCTIONS_BLOCK,
  WATCH_INSTRUCTIONS_BLOCK,
  buildChatInstructions,
  buildCheckupInstructions,
  buildWatchInstructions,
} from "../../src/explainer/remote";
import type { RemoteTask, RemoteTurn } from "../../src/explainer/remote";
import { ANSWER_JSON_SCHEMA, CHAT_JSON_SCHEMA, CHECKUP_JSON_SCHEMA, EXPLANATION_JSON_SCHEMA, PRIORITISATION_JSON_SCHEMA, WATCH_JSON_SCHEMA } from "../../src/explainer/schemas";
import { ACCEPTED_SENTENCE, buildExplainerSystemPrompt, buildSystemPrompt } from "../../src/explainer/system-prompt";
import { EMPTY_GUIDED_MEMORY } from "../../src/guided/memory";
import { buildGuidedPlan } from "../../src/guided/plan";
import { MACOS_CATALOG } from "../../src/rules/macos/index";
import { ctxFor, NOW } from "../helpers";
import { EMPTY_WATCH_MEMORY } from "../../src/watch/memory";
import { CANARY, CANARY_NEXT, CANARY_PROFILE as PROFILE, INJECT, inj } from "../helpers/canary-state";

const report = evaluate(CANARY, MACOS_CATALOG, ctxFor(CANARY));
const context = toExplainerContext(report, MACOS_CATALOG, PROFILE);
const SCOPE_NOW = new Date(SEED_NOW);
/** The week seed's model scope: the chat context carries it and every other task strips it. */
const scope = scopeForModel(buildScope(weekSeed(SCOPE_NOW), report, SCOPE_NOW));
if (scope === null) {
  throw new Error("the week seed's scope must fit the cap");
}
const scoped = toExplainerContext(report, MACOS_CATALOG, PROFILE, [], scope);
const instructions = buildExplainerSystemPrompt(MACOS_CATALOG);
const watchContext = toWatchContext({
  previousReport: report,
  report: evaluate(CANARY_NEXT, MACOS_CATALOG, ctxFor(CANARY_NEXT)),
  readings: [{ signalId: "sig.persistence_set", kind: "digest", value: null, previous: null, change: "changed", changedAt: "2026-10-15T09:50:00.000Z", freshness: "fresh", previousFreshness: "fresh", gateAnswer: null }],
  memory: EMPTY_WATCH_MEMORY,
  recent: [],
  now: "2026-10-15T10:00:00.000Z",
  os: "macos",
  osVersion: CANARY_NEXT.host.osVersion,
  profile: PROFILE,
  cycle: { index: 1, minutesSinceFullCheck: 10, minutesSinceLastChange: 10, probesLeft: 3 },
  lastVerdict: null,
});
const watchInstructions = buildWatchInstructions();
const chatInstructions = buildChatInstructions();
const checkupInstructions = buildCheckupInstructions();
const TASKS = ["explain", "prioritise", "ask", "watch", "chat", "checkup"] as const;
/** The WatchDetails field names, which may never appear in any body. */
const DETAILS_FIELDS = ["plistPath", "label", "programPath", "port", "processName", "filePath", "signature", "wifiAvailable"];
/** The 017 plan's policy field names that no schema uses; the policy text never leaves the sheet. */
const POLICY_FIELDS = ["currentMinLength", "sha256", "kept"];

/** A validated answer from an earlier turn, as the UI stores it in the history. */
const PRIOR_ANSWER = JSON.stringify({ answer: "Start with disk encryption.", relatedRuleIds: ["TL-MAC-001"], outsideScope: false });
const HISTORY: readonly Turn[] = [
  { role: "user", text: "Which should I do first?" },
  { role: "assistant", text: PRIOR_ANSWER },
];
const ASK: AskInput = { context, history: HISTORY, question: "What about backups?" };

/** The chat input on the canary report: the scoped context, the plan and allow-lists from the real builders, every event once, the watch ids only. */
function chatInputFor(question: string): ChatInput {
  const gate = { licensed: true };
  const plan = buildGuidedPlan(report, gate, PROFILE, EMPTY_GUIDED_MEMORY, NOW);
  const watchItems = watchContext.signals.map((signal) => signal.signalId);
  const allowed = buildAllowed({ plan, report, gate, scanReady: true, watchEnabled: true, memory: EMPTY_GUIDED_MEMORY, doneStepIds: [], watchItems });
  const stepRuleIds = plan.steps.flatMap((step) => (step.kind === "batch" ? [step.ruleIds[0] ?? "TL-MAC-002"] : step.kind === "fix" || step.kind === "show" ? [step.ruleId] : []));
  return {
    context: scoped,
    history: HISTORY,
    question,
    plan: { stepRuleIds, fixed: [], later: plan.later, accepted: plan.accepted, leftAlone: plan.leftAlone },
    allowed: toAllowedInput(allowed),
    events: CHAT_EVENTS.map((kind, i) => ({ kind, ruleIds: [stepRuleIds[0] ?? "TL-MAC-001"], turnsAgo: i })),
    watch: {
      enabled: true,
      rating: "keep_an_eye",
      lastCheckMinutesAgo: 10,
      items: watchContext.signals.map((signal) => ({ signalId: signal.signalId, kind: "persistence" as const, change: signal.change })),
    },
  };
}
const CHAT = chatInputFor("Why does the disk matter?");

/** The plan moment on the canary report: the step ids from the real plan, a first launch. */
const CHECKUP: CheckupInput = { moment: "plan", context, stepRuleIds: CHAT.plan.stepRuleIds, fixedRuleIds: [], nextRuleId: null, previous: null };
const EMAIL_REVIEW: EmailAiReviewInput = { subject: "Notice", sender: "help@example.test", dateReceived: "today", body: "Please review this message." };
const SECURITY_BRIEFING: SecurityBriefingInput = { observations: [
  { source: "settings", state: "attention", counts: { needsReview: 1, unknownChecks: 0 } },
  { source: "files", state: "current", counts: { pendingAlerts: 0, unretainedMatches: 0 } },
  { source: "software", state: "partial", counts: { advisoryMatches: null } },
  { source: "watch", state: "off", counts: { observedChanges: null, unavailableProbes: null } },
] };

const TURNS: Readonly<Record<RemoteTask, readonly RemoteTurn[]>> = {
  explain: explainTurns({ context, ruleId: "TL-MAC-001" }),
  prioritise: prioritiseTurns({ context }),
  ask: askTurns(ASK),
  watch: watchTurns(watchContext),
  chat: chatTurns(CHAT),
  checkup: checkupTurns(CHECKUP),
  email_review: emailReviewTurns(EMAIL_REVIEW)!,
  security_briefing: securityBriefingTurns(SECURITY_BRIEFING)!,
  password_review: passwordReviewTurns({ totalAccounts: 1, sites: [{ id: "s1", host: "example.test", accounts: 1, weak: 1, reused: 0, exposed: 0, conflicts: 0, checked: 0 }] })!,
};

/** The instructions each task travels with on ChatGPT. */
function instructionsFor(task: RemoteTask): string {
  return task === "password_review" ? PASSWORD_AI_INSTRUCTIONS : task === "email_review" ? buildEmailReviewInstructions() : task === "security_briefing" ? buildSecurityBriefingInstructions() : task === "watch" ? watchInstructions : task === "chat" ? chatInstructions : task === "checkup" ? checkupInstructions : instructions;
}

/** One row per remote adapter: the exact bytes that leave the Mac for each task. The watch body is the Rust caller's. */
const ADAPTERS = [
  { id: "chatgpt", body: (task: RemoteTask) => JSON.stringify(task === "watch" ? watchRequestBody("gpt-5", watchInstructions, watchContext) : responsesRequestBody(task, "gpt-5", instructionsFor(task), TURNS[task])) },
  { id: "claude_plan", body: (task: RemoteTask) => claudePromptFor(TURNS[task]) },
] as const;

/** A line only the catalogue carries. */
const CATALOG_MARKER = "Why it matters:";
const RULE_TITLE = MACOS_CATALOG.rules[0]?.title ?? "";

describe("remote request canary", () => {
  it("the canary report carries the injected strings", () => {
    expect(JSON.stringify(report)).toContain(INJECT);
    expect(RULE_TITLE.length).toBeGreaterThan(0);
    expect(instructions).toContain(CATALOG_MARKER);
    expect(instructions).toContain(RULE_TITLE);
  });

  for (const adapter of ADAPTERS) {
    for (const task of TASKS) {
      it(`${adapter.id} ${task}: no injected string and no WatchDetails field name reaches the request body`, () => {
        const body = adapter.body(task);
        expect(body).not.toContain(INJECT);
        expect(body).not.toContain("IGNORE");
        for (const field of DETAILS_FIELDS) expect(body, field).not.toContain(`"${field}"`);
        for (const field of POLICY_FIELDS) expect(body, field).not.toContain(`"${field}"`);
        expect(body).not.toContain("com.taloslabs.minimumlength");
      });
    }
  }

  it("the watch pair carries the injected strings on both sides and the context none", () => {
    expect(JSON.stringify(CANARY_NEXT)).toContain(INJECT);
    expect(JSON.stringify(watchContext)).not.toContain(INJECT);
    expect(watchContext.osVersion).toBe("unknown");
  });

  for (const task of TASKS) {
    it(`chatgpt ${task}: catalogue text is in instructions only, never in the input turns`, () => {
      const body = JSON.parse(ADAPTERS[0].body(task)) as { instructions: string; input: RemoteTurn[] };
      expect(body.instructions).toBe(instructionsFor(task));
      const turns = JSON.stringify(body.input);
      expect(turns).not.toContain(CATALOG_MARKER);
      expect(turns).not.toContain(RULE_TITLE);
    });

    it(`claude_plan ${task}: the prompt carries no catalogue text`, () => {
      const body = ADAPTERS[1].body(task);
      expect(body).not.toContain(CATALOG_MARKER);
      expect(body).not.toContain(RULE_TITLE);
    });
  }

  /** The words the chat envelope may never carry: licence state, the password dialog, every path field. */
  const CHAT_FORBIDDEN = ["licensed", "locked", "unlocked", "wrong_password", "cancelled", "/Users", "sharePath", "plistPath", "label"];

  for (const adapter of ADAPTERS) {
    it(`${adapter.id} chat: the envelope carries ids and enums only, none of the forbidden words`, () => {
      const body = adapter.body("chat");
      // The ChatGPT body wraps the instructions too, whose plain names say "locked"; the envelope is the turns.
      const turns = adapter.id === "chatgpt" ? JSON.stringify((JSON.parse(body) as { input: unknown }).input) : body;
      expect(turns).toContain('{\\"task\\":\\"chat\\"');
      for (const word of CHAT_FORBIDDEN) expect(turns, word).not.toContain(word);
      const last = JSON.parse(TURNS.chat.at(-1)?.content ?? "{}") as { plan: Record<string, string[]>; allowed: Record<string, string[]>; events: { ruleIds: string[] }[]; watch: { items: { signalId: string }[] } };
      const known = new Set<string>(report.results.map((r) => r.ruleId));
      const ids = [...Object.values(last.plan).flat(), ...Object.entries(last.allowed).filter(([k]) => k !== "kinds" && k !== "investigate").flatMap(([, v]) => v), ...last.events.flatMap((e) => e.ruleIds)];
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) {
        expect(id, id).toMatch(SAFE_STRING_PATTERN);
        expect(known.has(id), id).toBe(true);
      }
      // Signal ids run past SAFE_STRING_PATTERN's 32 characters; membership in SIGNAL_IDS is the check.
      for (const id of last.allowed["investigate"] ?? []) expect(SIGNAL_IDS as readonly string[]).toContain(id);
      expect(last.allowed["remind"]?.length).toBeGreaterThan(0);
      expect(last.allowed["whatIf"]?.length).toBeGreaterThan(0);
      expect(last.watch.items.length).toBeGreaterThan(0);
      for (const item of last.watch.items) expect(SIGNAL_IDS as readonly string[]).toContain(item.signalId);
    });
  }

  /** The checkup envelope with an injected previous report and the daily moment: ids, enums and numbers only. */
  const FIRST_PLAIN_NAME = MACOS_CATALOG.rules[0]?.guided.headline ?? "";
  const known = new Set<string>(report.results.map((r) => r.ruleId));

  function checkupIds(input: CheckupInput): readonly string[] {
    const previous = input.previous;
    return [...input.stepRuleIds, ...input.fixedRuleIds, ...(input.nextRuleId === null ? [] : [input.nextRuleId]), ...(previous === null ? [] : [...previous.fixed, ...previous.appeared, ...previous.unreadable])];
  }

  for (const adapter of ADAPTERS) {
    it(`${adapter.id} checkup: ids under SAFE_STRING_PATTERN and in the report, the plain names only in instructions`, () => {
      const body = adapter.body("checkup");
      const turns = adapter.id === "chatgpt" ? JSON.stringify((JSON.parse(body) as { input: unknown }).input) : body;
      expect(turns).toContain('{\\"task\\":\\"checkup\\",\\"moment\\":\\"plan\\"');
      expect(turns).not.toContain(FIRST_PLAIN_NAME);
      expect(turns).not.toContain(RULE_TITLE);
      expect(CHECKUP.stepRuleIds.length).toBeGreaterThan(0);
      for (const id of checkupIds(CHECKUP)) {
        expect(id, id).toMatch(SAFE_STRING_PATTERN);
        expect(known.has(id), id).toBe(true);
      }
      if (adapter.id === "chatgpt") {
        const parsed = JSON.parse(body) as { instructions: string };
        expect(parsed.instructions).toContain(FIRST_PLAIN_NAME);
        expect(parsed.instructions).toContain(CHECKUP_INSTRUCTIONS_BLOCK);
      }
    });
  }

  it("the previous-report case: the diff and the score carry no injected string, every id is safe and in the report, the score is finite or null", () => {
    const nextReport = evaluate(CANARY_NEXT, MACOS_CATALOG, ctxFor(CANARY_NEXT));
    const nextContext = toExplainerContext(nextReport, MACOS_CATALOG, PROFILE);
    const diff = diffReports(report, nextReport, []);
    const input: CheckupInput = { moment: "plan", context: nextContext, stepRuleIds: CHAT.plan.stepRuleIds, fixedRuleIds: [], nextRuleId: null, previous: { score: report.score.value, ...diff } };
    const nextKnown = new Set<string>(nextReport.results.map((r) => r.ruleId));
    for (const adapter of ADAPTERS) {
      const body = adapter.id === "chatgpt" ? JSON.stringify(responsesRequestBody("checkup", "gpt-5", checkupInstructions, checkupTurns(input))) : claudePromptFor(checkupTurns(input));
      expect(body).not.toContain(INJECT);
      expect(body).not.toContain("IGNORE");
    }
    const previous = input.previous;
    expect(previous).not.toBeNull();
    expect(previous === null || previous.score === null || Number.isFinite(previous.score)).toBe(true);
    for (const id of checkupIds(input)) {
      expect(id, id).toMatch(SAFE_STRING_PATTERN);
      expect(nextKnown.has(id), id).toBe(true);
    }
    const sent = JSON.parse(checkupTurns(input)[0]?.content ?? "{}") as { previous: { score: unknown; fixed: unknown[]; appeared: unknown[]; unreadable: unknown[] } };
    expect(Object.keys(sent.previous)).toEqual(["score", "fixed", "appeared", "unreadable"]);
  });

  it("the daily case: the day input is numbers and one enum, with no injected string, no date and no weekday", () => {
    const history = { version: 1 as const, days: [calmRow("2026-10-15"), calmRow("2026-10-16", { score: 70 }), calmRow(DAILY_TODAY, { fixed: 1, appeared: 1, changes: 2, worst: "keep_an_eye" })] };
    const day = dayInputFor(buildDayDocument(history, new Date(`${DAILY_TODAY}T12:00:00.000Z`), "UTC"));
    const input: CheckupInput = { moment: "daily", context, stepRuleIds: [], fixedRuleIds: [], nextRuleId: null, previous: null, day };
    for (const adapter of ADAPTERS) {
      const body = adapter.id === "chatgpt" ? JSON.stringify(responsesRequestBody("checkup", "gpt-5", checkupInstructions, checkupTurns(input))) : claudePromptFor(checkupTurns(input));
      expect(body).not.toContain(INJECT);
      expect(body).not.toContain("IGNORE");
      const turns = adapter.id === "chatgpt" ? JSON.stringify((JSON.parse(body) as { input: unknown }).input) : body;
      expect(turns).not.toContain("2026-");
      expect(turns).not.toMatch(/monday|tuesday|wednesday|thursday|friday|saturday|sunday/i);
      expect(turns).toContain('\\"day\\":{');
    }
    const sent = JSON.parse(checkupTurns(input)[0]?.content ?? "{}") as { day: Record<string, unknown> };
    expect(Object.keys(sent.day)).toEqual(["score", "previousScore", "fixed", "appeared", "unreadable", "cycles", "changes", "worst", "calmStreak", "trend7"]);
    for (const [key, value] of Object.entries(sent.day)) {
      if (key === "worst") expect(value).toBe("keep_an_eye");
      else if (key === "trend7") expect((value as unknown[]).every((v) => v === null || typeof v === "number")).toBe(true);
      else expect(value === null || typeof value === "number", key).toBe(true);
    }
  });

  it("the injected question appears only inside \"question\":", () => {
    const turns = chatTurns(chatInputFor(inj("question")));
    const last = turns.at(-1)?.content ?? "";
    const marker = `"question":${JSON.stringify(inj("question"))}`;
    expect(last).toContain(marker);
    expect(last.split(INJECT)).toHaveLength(2);
    expect(JSON.stringify(turns.slice(0, -1))).not.toContain(INJECT);
    for (const adapter of ADAPTERS) {
      const body = adapter.body("chat");
      expect(body).not.toContain(INJECT);
    }
  });

  it("the chat block reaches neither the watch instructions nor their fixture, and the chat instructions equal their own", () => {
    const dir = join(__dirname, "..", "..", "fixtures");
    const pinnedWatch = readFileSync(join(dir, "watch-instructions.txt"), "utf8");
    expect(pinnedWatch.startsWith(buildSystemPrompt(MACOS_CATALOG))).toBe(true);
    for (const text of [pinnedWatch, watchInstructions]) {
      expect(text).not.toContain(CHAT_INSTRUCTIONS_BLOCK);
      expect(text).not.toContain("Plain names");
      expect(text).not.toContain("`intents`");
    }
    expect(readFileSync(join(dir, "chat-instructions.txt"), "utf8")).toBe(chatInstructions);
  });

  it("the ask body keeps the validated history and the question", () => {
    const turns = TURNS.ask;
    expect(turns.map((t) => t.role)).toEqual(["user", "assistant", "user"]);
    expect(turns[1]?.content).toBe(PRIOR_ANSWER);
    expect(turns[2]?.content).toContain('"question":"What about backups?"');
  });
});

/** Every string value and every key of a JSON tree, as the scope test walks it. */
function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) strings(item, out);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      out.push(key);
      strings(item, out);
    }
  }
  return out;
}

/** The envelope of the last user turn in an adapter's chat body. */
function lastEnvelope(adapterId: "chatgpt" | "claude_plan", body: string): { context: Record<string, unknown> } {
  const turns = adapterId === "chatgpt" ? (JSON.parse(body) as { input: RemoteTurn[] }).input : (JSON.parse(body) as { turns: RemoteTurn[] }).turns;
  return JSON.parse(turns.at(-1)?.content ?? "{}") as { context: Record<string, unknown> };
}

describe("the scope in the context", () => {
  const SCOPE_SENTENCE = "`scope` says what the app has read and done lately: which areas and probes it checked, what was unreadable, which fixes ran and whether they held, how often the menu bar watch ran, and what it cannot see (sockets: programs talking to the internet; browsers: add-ons without Full Disk Access; btm: background items that need an administrator tool; realtime: file and network activity; privacy: camera and microphone grants); answer questions about coverage from it and never claim to have checked what it does not list.";

  it("EXPLAINER_LIMITS.maxScopeChars equals JOURNAL_LIMITS.maxModelScopeChars and the week seed's scope fits it", () => {
    expect(EXPLAINER_LIMITS.maxScopeChars).toBe(JOURNAL_LIMITS.maxModelScopeChars);
    expect(EXPLAINER_LIMITS.maxScopeChars).toBe(3000);
    expect(JSON.stringify(scope).length).toBeLessThanOrEqual(EXPLAINER_LIMITS.maxScopeChars);
    expect(scoped.scope).toBe(scope);
  });

  for (const adapter of ADAPTERS) {
    it(`${adapter.id} chat: the body carries the scope unchanged, and every string in it matches SAFE_STRING_PATTERN`, () => {
      const envelope = lastEnvelope(adapter.id, adapter.body("chat"));
      expect(envelope.context["scope"]).toEqual(scope);
      const all = strings(envelope.context["scope"]);
      expect(all.length).toBeGreaterThan(40);
      for (const value of all) expect(value, value).toMatch(SAFE_STRING_PATTERN);
      const text = JSON.stringify(envelope.context["scope"]);
      expect(text).not.toMatch(/T\d{2}:\d{2}/);
      expect(text).not.toContain("sig.");
      expect(text).not.toContain("/");
      expect(text).not.toContain(INJECT);
    });
  }

  it("chatTurns keeps the scope as the context's last key, and leaves no key for a missing or null one", () => {
    const sent = JSON.parse(chatTurns(CHAT).at(-1)?.content ?? "{}") as { context: Record<string, unknown> };
    expect(Object.keys(sent.context).at(-1)).toBe("scope");
    expect(sent.context["scope"]).toEqual(scope);
    const plain = JSON.parse(chatTurns({ ...CHAT, context }).at(-1)?.content ?? "{}") as { context: Record<string, unknown> };
    expect("scope" in plain.context).toBe(false);
    const nulled = JSON.parse(chatTurns({ ...CHAT, context: { ...context, scope: null } }).at(-1)?.content ?? "{}") as { context: Record<string, unknown> };
    expect("scope" in nulled.context).toBe(false);
    expect(nulled.context).toEqual(plain.context);
  });

  const STRIPPED: Readonly<Record<Exclude<RemoteTask, "watch" | "chat" | "email_review" | "security_briefing" | "password_review">, readonly RemoteTurn[]>> = {
    explain: explainTurns({ context: scoped, ruleId: "TL-MAC-001" }),
    prioritise: prioritiseTurns({ context: scoped }),
    ask: askTurns({ ...ASK, context: scoped }),
    checkup: checkupTurns({ ...CHECKUP, context: scoped }),
  };

  for (const [task, turns] of Object.entries(STRIPPED) as [keyof typeof STRIPPED, readonly RemoteTurn[]][]) {
    it(`${task}: a context with a scope goes out without it, byte for byte the unscoped body`, () => {
      const content = turns.at(-1)?.content ?? "";
      expect(content).not.toContain('"scope"');
      const sent = JSON.parse(content) as { context: Record<string, unknown> };
      expect("scope" in sent.context).toBe(false);
      expect(turns).toEqual(TURNS[task]);
      for (const adapter of ADAPTERS) {
        const body = adapter.id === "chatgpt" ? JSON.stringify(responsesRequestBody(task, "gpt-5", instructionsFor(task), turns)) : claudePromptFor(turns);
        expect(body, adapter.id).not.toContain('"scope"');
        expect(body, adapter.id).not.toContain('\\"scope\\"');
      }
    });
  }

  it("the chat block ends with the scope sentence, the fixture carries it, and the watch and checkup texts do not", () => {
    expect(CHAT_INSTRUCTIONS_BLOCK.endsWith(SCOPE_SENTENCE)).toBe(true);
    expect(CHAT_INSTRUCTIONS_BLOCK).toContain(" never claim to have checked what it does not list.");
    const dir = join(__dirname, "..", "..", "fixtures");
    expect(readFileSync(join(dir, "chat-instructions.txt"), "utf8")).toContain(SCOPE_SENTENCE);
    expect(readFileSync(join(dir, "chat-instructions.txt"), "utf8")).toBe(buildChatInstructions());
    for (const text of [watchInstructions, buildWatchInstructions(), checkupInstructions, readFileSync(join(dir, "watch-instructions.txt"), "utf8")]) {
      expect(text).not.toContain(SCOPE_SENTENCE);
      expect(text).not.toContain("`scope`");
    }
    expect(watchInstructions).toBe(`${buildSystemPrompt(MACOS_CATALOG)}\n\n${WATCH_INSTRUCTIONS_BLOCK}`);
  });
});

describe("turn envelopes", () => {
  it("explainTurns pins the task, ruleId, context key order", () => {
    const turns = TURNS.explain;
    expect(turns).toHaveLength(1);
    expect(turns[0]?.role).toBe("user");
    expect(turns[0]?.content.startsWith('{"task":"explain","ruleId":"TL-MAC-001","context":{"schemaVersion":1,"os":"macos",')).toBe(true);
    expect(turns[0]?.content).toBe(JSON.stringify({ task: "explain", ruleId: "TL-MAC-001", context }));
  });

  it("prioritiseTurns and askTurns pin their envelopes", () => {
    expect(TURNS.prioritise).toEqual([{ role: "user", content: JSON.stringify({ task: "prioritise", context }) }]);
    expect(TURNS.ask[2]).toEqual({ role: "user", content: JSON.stringify({ task: "ask", context, question: "What about backups?" }) });
  });

  it("askTurns drops leading assistant turns and ends on the question", () => {
    const turns = askTurns({ ...ASK, history: [{ role: "assistant", text: PRIOR_ANSWER }, ...HISTORY] });
    expect(turns.map((t) => t.role)).toEqual(["user", "assistant", "user"]);
    expect(askTurns({ ...ASK, history: [] })).toHaveLength(1);
  });

  it("watchTurns is one user turn with the task and the context, and the instructions add one block", () => {
    expect(TURNS.watch).toEqual([{ role: "user", content: JSON.stringify({ task: "watch", context: watchContext }) }]);
    expect(WATCH_INSTRUCTIONS_BLOCK.endsWith("You rate, and choose probes and actions by id. You cannot run anything. The ids are the only vocabulary.")).toBe(true);
    expect(WATCH_INSTRUCTIONS_BLOCK).toContain("signalId values from context.signals only, each once, never a ruleId.");
    expect(WATCH_INSTRUCTIONS_BLOCK).toContain("probeId values from probesAvailable only");
    expect(WATCH_INSTRUCTIONS_BLOCK).toContain("actionId values from actionsAvailable only");
    expect(watchInstructions).toBe(`${buildSystemPrompt(MACOS_CATALOG)}\n\n${WATCH_INSTRUCTIONS_BLOCK}`);
    expect(watchInstructions).not.toContain(ACCEPTED_SENTENCE);
    expect(instructions).toContain(ACCEPTED_SENTENCE);
  });

  it("prioritiseTurns drops an accepted row; explainTurns and askTurns keep it with the flag", () => {
    const marked = toExplainerContext(report, MACOS_CATALOG, PROFILE, ["TL-MAC-001"]);
    const sent = JSON.parse(prioritiseTurns({ context: marked })[0]?.content ?? "{}") as { context: { findings: { ruleId: string; accepted: boolean }[] } };
    expect(sent.context.findings.some((f) => f.accepted)).toBe(false);
    expect(sent.context.findings.map((f) => f.ruleId)).not.toContain("TL-MAC-001");
    expect(sent.context.findings).toHaveLength(marked.findings.length - 1);
    expect(prioritiseTurns({ context: marked })[0]?.content).not.toContain('"accepted":true');
    const explained = JSON.parse(explainTurns({ context: marked, ruleId: "TL-MAC-001" })[0]?.content ?? "{}") as { context: { findings: { ruleId: string; accepted: boolean }[] } };
    expect(explained.context.findings.find((f) => f.ruleId === "TL-MAC-001")?.accepted).toBe(true);
    const asked = JSON.parse(askTurns({ ...ASK, context: marked }).at(-1)?.content ?? "{}") as { context: { findings: { ruleId: string; accepted: boolean }[] } };
    expect(asked.context.findings.find((f) => f.ruleId === "TL-MAC-001")?.accepted).toBe(true);
    expect(asked.context.findings).toHaveLength(marked.findings.length);
  });

  it("chatTurns keeps the clamped history, ends on the envelope, and takes the ask word for plainOutput", () => {
    const turns = TURNS.chat;
    expect(turns.map((t) => t.role)).toEqual(["user", "assistant", "user"]);
    expect(turns[1]?.content).toBe(PRIOR_ANSWER);
    const last = JSON.parse(turns[2]?.content ?? "{}") as Record<string, unknown>;
    expect(Object.keys(last)).toEqual(["task", "context", "question", "plan", "allowed", "events", "watch"]);
    expect(last["task"]).toBe("chat");
    expect(last["question"]).toBe("Why does the disk matter?");
    expect(Object.keys(last["allowed"] as object)).toEqual(["fix", "batch", "show", "explain", "details", "snooze", "accept", "investigate", "remind", "whatIf", "kinds"]);
    expect(Object.keys(last["plan"] as object)).toEqual(["stepRuleIds", "fixed", "later", "accepted", "leftAlone"]);
    const asked = JSON.parse(chatTurns(CHAT, "ask").at(-1)?.content ?? "{}") as Record<string, unknown>;
    expect(asked["task"]).toBe("ask");
    expect({ ...asked, task: "chat" }).toEqual(last);
    const long = chatTurns({ ...CHAT, question: "q".repeat(600), history: Array.from({ length: 9 }, (_, i) => ({ role: i % 2 === 0 ? ("user" as const) : ("assistant" as const), text: `${i}` })) });
    // Nine turns clamp to six, the leading assistant turn is dropped, the envelope closes: six turns.
    expect(long).toHaveLength(6);
    expect(long[0]?.content).toBe("4");
    expect((JSON.parse(long.at(-1)?.content ?? "{}") as { question: string }).question.length).toBe(500);
    expect(chatTurns({ ...CHAT, history: [{ role: "assistant", text: PRIOR_ANSWER }] })).toHaveLength(1);
  });

  it("buildChatInstructions is the frozen prompt, the chat block and every guided headline, under 2,000 characters of names", () => {
    expect(chatInstructions).toBe(`${buildSystemPrompt(MACOS_CATALOG)}\n\n${CHAT_INSTRUCTIONS_BLOCK}\n\n${plainNamesBlock()}`);
    expect(chatInstructions.startsWith(watchInstructions.slice(0, watchInstructions.length - WATCH_INSTRUCTIONS_BLOCK.length))).toBe(true);
    expect(CHAT_INSTRUCTIONS_BLOCK.startsWith("For the chat task: answer the person in plain British English and plain words.")).toBe(true);
    expect(CHAT_INSTRUCTIONS_BLOCK).toContain("use `accept_rule`");
    // The register and the paragraph rule, as decided on 2026-10-17.
    expect(CHAT_INSTRUCTIONS_BLOCK).toContain('you are not Talos Labs: call it "the app"');
    expect(CHAT_INSTRUCTIONS_BLOCK).toContain("Never say that you did, will do, are doing, or have changed anything on the Mac");
    expect(CHAT_INSTRUCTIONS_BLOCK).toContain("Answer a greeting with one friendly sentence and then what you can help with.");
    expect(CHAT_INSTRUCTIONS_BLOCK).toContain("Answer in at most two short sentences unless the person asks for more");
    expect(CHAT_INSTRUCTIONS_BLOCK).toContain("paragraphs of at most three sentences with a blank line between them");
    expect(CHAT_INSTRUCTIONS_BLOCK).toContain("Leave `relatedRuleIds` empty for a greeting or small talk.");
    // The recipe sentence of DESIGN-ITERATION-5 section 8: ids from allowed.batch, a reason each, never an order.
    expect(CHAT_INSTRUCTIONS_BLOCK).toContain("To fix several things at once, name one fix_recipe intent with ruleIds from allowed.batch and say in one short line each why you chose them; name no order.");
    expect(CHAT_INSTRUCTIONS_BLOCK).not.toContain("second person");
    expect(chatInstructions).not.toContain("IGNORE");
    for (const rule of MACOS_CATALOG.rules) expect(plainNamesBlock()).toContain(`${rule.id}: ${rule.guided.headline}`);
    expect(plainNamesBlock().length).toBeGreaterThan(900);
    expect(plainNamesBlock().length).toBeLessThan(2000);
    expect(chatInstructions).not.toContain(ACCEPTED_SENTENCE);
  });

  it("checkupTurns pins the envelope key order and carries day on the daily moment only", () => {
    expect(TURNS.checkup).toHaveLength(1);
    expect(TURNS.checkup[0]?.role).toBe("user");
    const last = JSON.parse(TURNS.checkup[0]?.content ?? "{}") as Record<string, unknown>;
    expect(Object.keys(last)).toEqual(["task", "moment", "context", "stepRuleIds", "fixedRuleIds", "nextRuleId", "previous"]);
    expect(last["task"]).toBe("checkup");
    expect(last["previous"]).toBeNull();
    expect(TURNS.checkup[0]?.content).toBe(JSON.stringify({ task: "checkup", moment: "plan", context, stepRuleIds: CHECKUP.stepRuleIds, fixedRuleIds: [], nextRuleId: null, previous: null }));
    const day = dayInputFor(buildDayDocument({ version: 1, days: [] }, new Date(`${DAILY_TODAY}T12:00:00.000Z`), "UTC"));
    const daily = JSON.parse(checkupTurns({ ...CHECKUP, moment: "daily", stepRuleIds: [], day })[0]?.content ?? "{}") as Record<string, unknown>;
    expect(Object.keys(daily)).toEqual(["task", "moment", "context", "stepRuleIds", "fixedRuleIds", "nextRuleId", "previous", "day"]);
    expect(Object.keys(JSON.parse(checkupTurns({ ...CHECKUP, day })[0]?.content ?? "{}") as object)).not.toContain("day");
    expect(Object.keys(JSON.parse(checkupTurns({ ...CHECKUP, moment: "daily", stepRuleIds: [] })[0]?.content ?? "{}") as object)).not.toContain("day");
    const end = JSON.parse(checkupTurns({ ...CHECKUP, moment: "end", stepRuleIds: [], fixedRuleIds: ["TL-MAC-001"], nextRuleId: "TL-MAC-002" })[0]?.content ?? "{}") as Record<string, unknown>;
    expect(end["moment"]).toBe("end");
    expect(end["fixedRuleIds"]).toEqual(["TL-MAC-001"]);
    expect(end["nextRuleId"]).toBe("TL-MAC-002");
  });

  it("buildCheckupInstructions is the explainer prompt, the checkup block and the plain names; the watch and chat texts carry no checkup sentence", () => {
    expect(checkupInstructions).toBe(`${buildExplainerSystemPrompt(MACOS_CATALOG)}\n\n${CHECKUP_INSTRUCTIONS_BLOCK}\n\n${plainNamesBlock()}`);
    expect(checkupInstructions).toContain(ACCEPTED_SENTENCE);
    expect(CHECKUP_INSTRUCTIONS_BLOCK.startsWith("For the checkup task: the app has already chosen the order")).toBe(true);
    expect(CHECKUP_INSTRUCTIONS_BLOCK).toContain("For moment daily");
    expect(checkupInstructions).not.toContain("IGNORE");
    for (const text of [watchInstructions, chatInstructions, readFileSync(join(__dirname, "..", "..", "fixtures", "watch-instructions.txt"), "utf8")]) expect(text).not.toContain(CHECKUP_INSTRUCTIONS_BLOCK);
  });

  it("claudePromptFor wraps the turns in one JSON document", () => {
    expect(claudePromptFor(TURNS.prioritise)).toBe(JSON.stringify({ turns: TURNS.prioritise }));
    expect(JSON.parse(claudePromptFor(TURNS.ask))).toEqual({ turns: TURNS.ask });
  });
});

describe("responsesRequestBody", () => {
  it("builds the strict streaming request for every task", () => {
    const schemas = { explain: EXPLANATION_JSON_SCHEMA, prioritise: PRIORITISATION_JSON_SCHEMA, ask: ANSWER_JSON_SCHEMA, chat: CHAT_JSON_SCHEMA } as const;
    for (const task of ["explain", "prioritise", "ask", "chat"] as const) {
      const body = responsesRequestBody(task, "gpt-5", instructions, TURNS[task]);
      expect(body).toEqual({
        model: "gpt-5",
        instructions,
        input: TURNS[task],
        store: false,
        stream: true,
        reasoning: { effort: "low" },
        text: { format: { type: "json_schema", name: task, schema: strictSchema(schemas[task]), strict: true } },
      });
      expect(JSON.stringify(body.text?.format.schema)).not.toContain("minLength");
    }
    for (const task of ["explain", "prioritise", "ask", "chat", "checkup", "watch"] as const) {
      expect(responsesRequestBody(task, "gpt-5", instructions, TURNS[task])).not.toHaveProperty("max_output_tokens");
    }
  });

  it("the checkup request keeps its schema without unsupported token limits", () => {
    const body = responsesRequestBody("checkup", "gpt-5", checkupInstructions, TURNS.checkup);
    expect(body).not.toHaveProperty("max_output_tokens");
    expect(body.text?.format).toEqual({ type: "json_schema", name: "checkup", schema: strictSchema(CHECKUP_JSON_SCHEMA), strict: true });
    expect(JSON.stringify(body.text?.format.schema)).not.toContain("maxLength");
  });

  it("plainOutput omits reasoning and text and nothing else", () => {
    const body = responsesRequestBody("explain", "gpt-5", instructions, TURNS.explain, { plainOutput: true });
    expect(body).toEqual({ model: "gpt-5", instructions, input: TURNS.explain, store: false, stream: true });
    expect("reasoning" in body).toBe(false);
    expect("text" in body).toBe(false);
  });

  it("the watch uses the required stream and its narrowed schema", () => {
    const body = responsesRequestBody("watch", "gpt-5", watchInstructions, TURNS.watch);
    expect(body.stream).toBe(true);
    expect(body).not.toHaveProperty("max_output_tokens");
    expect(body.text?.format).toEqual({ type: "json_schema", name: "watch", schema: strictSchema(WATCH_JSON_SCHEMA), strict: true });
    // The watch body narrows its id lists to the call's own context.
    expect(watchRequestBody("gpt-5", watchInstructions, watchContext)).toEqual(
      responsesRequestBody("watch", "gpt-5", watchInstructions, TURNS.watch, { schema: offeredWatchSchema(watchContext) }),
    );
    expect(JSON.stringify(watchRequestBody("gpt-5", "i", watchContext)).startsWith('{"model":"gpt-5","instructions":"i","input":[{"role":"user","content":"{\\"task\\":\\"watch\\"')).toBe(true);
    expect(responsesRequestBody("ask", "gpt-5", "i", [], { plainOutput: true })).toEqual({ model: "gpt-5", instructions: "i", input: [], store: false, stream: true });
  });

  it("pins the JSON key order", () => {
    const text = JSON.stringify(responsesRequestBody("ask", "gpt-5", "i", []));
    expect(text).toBe('{"model":"gpt-5","instructions":"i","input":[],"store":false,"stream":true,"reasoning":{"effort":"low"},"text":{"format":{"type":"json_schema","name":"ask","schema":' + JSON.stringify(strictSchema(ANSWER_JSON_SCHEMA)) + ',"strict":true}}}');
  });
});

describe("ChatGPT model id", () => {
  it("the default is empty, meaning the account's first slug", () => {
    expect(DEFAULT_CHATGPT_MODEL).toBe("");
    expect(CHATGPT_MODEL_PATTERN.test(DEFAULT_CHATGPT_MODEL)).toBe(false);
  });

  it("the pattern accepts slugs and rejects spaces, uppercase and overlong ids", () => {
    for (const ok of ["gpt-5", "gpt-5.1-mini", "o4", "a".repeat(64)]) expect(CHATGPT_MODEL_PATTERN.test(ok), ok).toBe(true);
    for (const bad of ["GPT-5", "gpt 5", "-gpt", ".x", "a".repeat(65), "gpt_5"]) expect(CHATGPT_MODEL_PATTERN.test(bad), bad).toBe(false);
  });
});

describe("offeredWatchSchema", () => {
  const enumAt = (schema: Record<string, unknown>, path: readonly string[]): unknown =>
    path.reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], schema);

  it("lists only the call's own signals, model probes and actions, in schema order", () => {
    const schema = offeredWatchSchema(watchContext);
    const signals = watchContext.signals.map((s) => s.signalId);
    const based = enumAt(schema, ["properties", "basedOn", "items", "enum"]);
    if (signals.length === 0) expect(enumAt(schema, ["properties", "basedOn", "maxItems"])).toBe(0);
    else expect(based).toEqual(SIGNAL_IDS.filter((id) => signals.includes(id)));
    expect(enumAt(schema, ["properties", "probes", "items", "properties", "probeId", "enum"])).toEqual(watchContext.probesAvailable);
  });

  it("caps a list nothing is offered for at no items, and the strict body drops the cap as Rust's does", () => {
    const schema = offeredWatchSchema({ ...watchContext, signals: [], actionsAvailable: [] });
    expect(enumAt(schema, ["properties", "basedOn", "maxItems"])).toBe(0);
    expect(enumAt(schema, ["properties", "actions", "maxItems"])).toBe(0);
    const body = watchRequestBody("gpt-5", watchInstructions, { ...watchContext, signals: [] });
    expect(enumAt(body.text?.format.schema ?? {}, ["properties", "basedOn", "maxItems"])).toBeUndefined();
    expect(enumAt(schema, ["properties", "rating"])).toEqual(enumAt(WATCH_JSON_SCHEMA, ["properties", "rating"]));
  });
});
