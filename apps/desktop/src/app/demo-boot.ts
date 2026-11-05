import type { AiAvailability, AutomationStatus, ExplainerFailure, ExplainerProfile, FishyKind, Rating, RuleId, ScanReport } from "@talos/core";
import { evaluate, FISHY_KINDS, isDayKey, MACOS_CATALOG, RATING_ORDER } from "@talos/core";
import type { Adapters } from "../adapters";
import { createDemoAdapters, DEMO_BATCH_OUTCOMES, DEMO_CONNECT_OUTCOMES, DEMO_FIX_OUTCOMES, DEMO_FIXTURE_NAMES, DEMO_FIXTURES, DEMO_LICENSE_KEY, DEMO_SCAN_ERRORS, withForcedFailures } from "../adapters/demo";
import type { DemoFixture, DemoOptions, ForcedFailure } from "../adapters/demo";
import { DAILY_DEMO_STATES } from "../adapters/demo-daily";
import type { DailyDemoFlags } from "../adapters/demo-daily";
import { DEMO_BRIEF_MODES, DEMO_CHAT_REPLIES } from "../adapters/demo-explainer";
import type { DemoBriefOptions, DemoChatOptions } from "../adapters/demo-explainer";
import { WRITEUP_SAVE_OUTCOMES } from "../adapters/writeup";
import { JOURNAL_DEMO_SEEDS, JOURNAL_EXPORT_OUTCOMES } from "../adapters/journal";
import { isDeveloperProvider, loadSettings, PROVIDERS, saveSettings } from "../settings";
import type { AppSettings, ExplainerProvider } from "../settings";

/** Mirrors guided/continue.ts and guided/memory.ts; the keys are fixed by DESIGN-V03.md section 7. */
export const DEMO_CONTINUE_KEY = "talos.continue";
export const DEMO_GUIDED_MEMORY_KEY = "talos.guided";
/** Mirrors watch/memory.ts; the key is fixed by DESIGN-WATCH.md section 7. */
export const DEMO_WATCH_MEMORY_KEY = "talos.watch";
const TECHNICAL: readonly ExplainerProfile["technical"][] = ["low", "medium", "high"];
const APP_CHECKS = ["partial", "unsigned", "unavailable", "listing-limited"] as const;

/** Demo mode reads its options from the page URL. See apps/desktop/qa/README.md. */

const EXPLAINER_FAILURES: readonly ExplainerFailure[] = [
  "not_configured",
  "no_api_key",
  "network",
  "auth",
  "timeout",
  "rejected_output",
  "refused",
  "unknown",
  "unavailable",
  "too_long",
  "cancelled",
  "busy",
  "needs_sign_in",
  "limit_reached",
  "provider_unavailable",
];

/** Every state but off, which the aiEnabled switch carries. */
const AI_STATES: readonly AiAvailability[] = [
  "available",
  "device_not_eligible",
  "apple_intelligence_not_enabled",
  "model_not_ready",
  "helper_unavailable",
  "not_connected",
  "connecting",
  "needs_sign_in",
  "limit_reached",
  "plan_not_eligible",
  "provider_unavailable",
  "not_offered",
];

function isoDate(value: string | null): string | null {
  return value !== null && value.length > 0 && !Number.isNaN(Date.parse(value)) ? value : null;
}

const AUTOMATION: readonly AutomationStatus[] = ["granted", "denied", "not_determined"];

/** `fail=` values and the rule each forces (`withForcedFailures`). */
const FORCED_FAILURES: ReadonlyMap<string, ForcedFailure> = new Map([
  ["013", "TL-MAC-013"],
  ["TL-MAC-013", "TL-MAC-013"],
  ["001", "TL-MAC-001"],
  ["TL-MAC-001", "TL-MAC-001"],
  ["005", "TL-MAC-005"],
  ["TL-MAC-005", "TL-MAC-005"],
  ["034", "TL-MAC-034"],
  ["TL-MAC-034", "TL-MAC-034"],
]);

export type WatchDemoState = "calm" | "look" | "act" | "unreadable" | "first-run" | "paused" | "not-connected" | "look-empty" | "no-report";
export type WatchDemoAi = "off" | "apple" | "chatgpt" | "claude" | "limit";
/** ?coverage= states of the "What I watch" screen (docs/design/DESIGN-THREATS-V2.md section 7). */
export type WatchDemoCoverage = "signed" | "unsigned" | "off" | "unlicensed";
/** The two screens ?watch_open= replays with no question. */
export type WatchDemoOpenScreen = "coverage" | "watch";
const WATCH_OPEN_SCREENS_REPLAYED: readonly WatchDemoOpenScreen[] = ["coverage", "watch"];
const WATCH_STATES: readonly WatchDemoState[] = ["calm", "look", "act", "unreadable", "first-run", "paused", "not-connected", "look-empty", "no-report"];
const WATCH_AI: readonly WatchDemoAi[] = ["off", "apple", "chatgpt", "claude", "limit"];
const WATCH_COVERAGE: readonly WatchDemoCoverage[] = ["signed", "unsigned", "off", "unlicensed"];

/* DESIGN-AGENT watch side: ?investigate= values; cap and limit carry a round reason with the rows, noprovider and off run the rows with no line and carry no_provider or ai_off. */
export type WatchDemoInvestigate = "same" | "changed" | "unavailable" | "cap" | "limit" | "noprovider" | "off";
export const WATCH_INVESTIGATE: readonly WatchDemoInvestigate[] = ["same", "changed", "unavailable", "cap", "limit", "noprovider", "off"];

/** The watch window and fishy flow states the demo serves (DESIGN-WATCH.md section 8, demo params). */
export interface WatchDemoFlags {
  /** ?watch= picks the window state; null leaves the calm, enabled, non-first-run default. */
  readonly watch: WatchDemoState | null;
  /** ?fishy= picks screen 1's headline and the signal set. */
  readonly fishy: FishyKind | null;
  /** ?fishyGate=1 starts on the gate screen. */
  readonly fishyGate: boolean;
  /** ?fishyWired=1 sets details.wifiAvailable false. */
  readonly fishyWired: boolean;
  /** ?watchAi= picks the judge's provider and whether a model sentence appears. */
  readonly watchAi: WatchDemoAi | null;
  /** ?ransomNote=1 shows the do-not-pay row. */
  readonly ransomNote: boolean;
  /** ?licensed=1 starts the watch in the licensed state; unlicensed, the demo records no watch:notified. The watch window forces true. */
  readonly licensed: boolean;
  /** ?watchReason=0 hides the judge's reason line (docs/design/DESIGN-WATCH-WINDOW.md section 11). */
  readonly watchReason: boolean;
  /** ?watchNext=0 hides the "Up next" link under the check-up score. */
  readonly watchNext: boolean;
  /** ?watch_flip= flips the rating after a delay and emits onState, so qa/motion.ts can measure the status crossfade. */
  readonly watchFlip: Rating | null;
  /** ?watch_flip_after= the delay in milliseconds before the flip; 1000 when absent with watch_flip. */
  readonly watchFlipAfter: number | null;
  /** ?check_delay= holds `checking: true` for this many milliseconds after "Check now"; null uses the demo's delay. */
  readonly watchCheckDelay: number | null;
  /** ?coverage= picks the "What I watch" state: `unsigned` lists probe.listeners under unsigned_build, `signed` nothing, `off` the watch off, `unlicensed` licensed false whatever `licensed=` says; null leaves the state alone. */
  readonly coverage: WatchDemoCoverage | null;
  /** ?watch_open=coverage or watch replays watch:open { screen } once after boot, with no question; `watch` is the banner tap's landing (DESIGN-SIMPLE section 6). */
  readonly watchOpenScreen: WatchDemoOpenScreen | null;
  /* DESIGN-AGENT watch side. */
  /** ?investigate= picks the words of an investigation round's rows and its refusal or round reason (DESIGN-AGENT section 4, Demo); absent or null reads as same. */
  readonly investigate?: WatchDemoInvestigate | null;
  /** ?closeWatch=60 seeds a closer watch for the hour, so the window's meta line reads the closer line; absent or null seeds none. */
  readonly closeWatch?: 60 | null;
  /** ?notify=look records the one quiet look banner for a watch=look state, as Rust sends it on a calm-to-look transition; absent or null records none. */
  readonly notify?: "look" | null;
  /** ?moved=1 seeds one moved-aside start-up file (docs/design/DESIGN-MOVE-ASIDE.md); absent seeds none. */
  readonly moved?: true;
}

export const DEFAULT_WATCH_DEMO: WatchDemoFlags = { watch: null, fishy: null, fishyGate: false, fishyWired: false, watchAi: null, ransomNote: false, licensed: false, watchReason: true, watchNext: true, watchFlip: null, watchFlipAfter: null, watchCheckDelay: null, coverage: null, watchOpenScreen: null };

export interface DemoFlags {
  readonly options: DemoOptions;
  /** Clear localStorage before boot. */
  readonly reset: boolean;
  /** Pre-install the demo licence. */
  readonly licensed: boolean;
  readonly provider: ExplainerProvider | null;
  readonly developerMode: boolean;
  readonly onboarded: boolean;
  /** Scale for the Scanning reveal schedule and the guided timers; 0 collapses them, null leaves them alone. */
  readonly pace: number | null;
  /** JSON for talos.guided, stored as given; the app parses it field by field. */
  readonly memory: string | null;
  /** since=1 seeds a previous report with two fixed and one new finding. */
  readonly since: boolean;
  /** continue=home seeds talos.continue; the old word guided is accepted for one version. */
  readonly continueHome: boolean;
  readonly technical: ExplainerProfile["technical"] | null;
  readonly watchDemo: WatchDemoFlags;
  /** JSON for talos.watch, stored as given; the app parses it field by field. */
  readonly watchMemory: string | null;
  /** The chat params (DESIGN-CHAT-UI section 5): the canned reply and failure go to the fakes through options.chat. */
  readonly chatDemo: ChatDemoFlags;
  /* DAILY region: ?daily= and ?today= (DESIGN-DAILY section 5, "Demo"). */
  readonly dailyDemo: DailyDemoFlags;
}

/* AI presence region: ?brief= scripts the checkup task (opt-in, default none, DESIGN-AI-PRESENCE "As built"); ?daily_reading=1 and ?daily_fail= are DESIGN-DAILY section 5's. */
export interface BriefDemoFlags {
  /** options.brief for the fakes; null when neither brief= nor daily_fail= was given. */
  readonly brief: DemoBriefOptions | null;
  /** ?daily_reading=1 seeds the daily slot with the canned paragraph keyed on today. */
  readonly dailyReading: boolean;
}

export function parseBriefDemoQuery(params: URLSearchParams): BriefDemoFlags {
  const mode = pickOne(params.get("brief"), DEMO_BRIEF_MODES);
  const dailyFail = pickOne(params.get("daily_fail"), EXPLAINER_FAILURES);
  const brief: DemoBriefOptions | null = mode === null && dailyFail === null ? null : { ...(mode === null ? {} : { mode }), ...(dailyFail === null ? {} : { dailyFail }) };
  return { brief, dailyReading: flag(params, "daily_reading") };
}

/** The daily seed and the pinned day; `daily_reading` and `daily_fail` are read by parseBriefDemoQuery. */
export function parseDailyDemoQuery(params: URLSearchParams): DailyDemoFlags {
  const today = params.get("today");
  return {
    daily: pickOne(params.get("daily"), DAILY_DEMO_STATES),
    today: isDayKey(today) ? today : null,
  };
}

/** How long before the opening `chat_divider=1` dates it: eleven minutes, past the ten minute divider. */
export const CHAT_DIVIDER_AGO_MS = 11 * 60_000;

export interface ChatDemoFlags {
  /** ?chat_divider=1 dates the opening eleven minutes back, so the next message draws the time divider. */
  readonly divider: boolean;
  /** ?watch_open=chat&question=<text> replays a watch:open draft after boot through the watch port's onOpen. */
  readonly watchOpenQuestion: string | null;
  /** ?remind=due seeds a reminder for TL-MAC-002 at yesterday 09:00 into talos.guided (DESIGN-AGENT 2f). */
  readonly remindDue: boolean;
  /** ?writeup=1 opens the write-up card on the opening (DESIGN-AGENT 2g). */
  readonly writeUp: boolean;
}

export const DEFAULT_CHAT_DEMO: ChatDemoFlags = { divider: false, watchOpenQuestion: null, remindDue: false, writeUp: false };

/** The rule the remind=due param seeds. */
export const DEMO_REMIND_RULE = "TL-MAC-002";

/** Yesterday at 09:00 local, ISO: a reminder that is due at the next opening. */
export function demoReminderDate(now: number = Date.now()): string {
  const date = new Date(now);
  date.setDate(date.getDate() - 1);
  date.setHours(9, 0, 0, 0);
  return date.toISOString();
}

/** The memory JSON with the reminder and its snooze patched in; a damaged value starts from the empty memory. */
export function withDemoReminder(memory: string | null, now: number = Date.now()): string {
  let parsed: Record<string, unknown> = { version: 1 };
  try {
    const raw: unknown = memory === null ? null : JSON.parse(memory);
    if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) parsed = raw as Record<string, unknown>;
  } catch {
    parsed = { version: 1 };
  }
  const until = demoReminderDate(now);
  const map = (key: string): Record<string, unknown> => (typeof parsed[key] === "object" && parsed[key] !== null ? (parsed[key] as Record<string, unknown>) : {});
  return JSON.stringify({ ...parsed, version: 1, reminders: { ...map("reminders"), [DEMO_REMIND_RULE]: until }, snoozed: { ...map("snoozed"), [DEMO_REMIND_RULE]: until } });
}

/** The chat_* params into the fakes' options; absent gives the "disk" reply and no failure. `chat_reply=recipe` is the fix_recipe reply (DESIGN-ITERATION-5 section 8): two of the four batch ids plus the shared folder. */
export function parseChatDemoQuery(params: URLSearchParams): { readonly options: DemoChatOptions | null; readonly flags: ChatDemoFlags } {
  const reply = pickOne(params.get("chat_reply"), DEMO_CHAT_REPLIES);
  const fail = pickOne(params.get("chat_fail"), EXPLAINER_FAILURES);
  const failAfter = count(params, "chat_fail_after");
  const firstPartial = count(params, "chat_first_partial");
  // Busy slots and "later" (2026-10-18): chat_fail_once=1 fails the first chat call only; explain_delay=<ms> holds every explain before it streams.
  const failOnce = flag(params, "chat_fail_once");
  const explainDelay = count(params, "explain_delay");
  const options: DemoChatOptions = {
    ...(reply !== null ? { reply } : {}),
    ...(fail !== null ? { fail } : {}),
    ...(failAfter !== null ? { failAfter } : {}),
    ...(firstPartial !== null ? { firstPartialMs: firstPartial } : {}),
    ...(failOnce ? { failOnce } : {}),
    ...(explainDelay !== null ? { explainDelayMs: explainDelay } : {}),
  };
  const question = params.get("question");
  return {
    options: Object.keys(options).length === 0 ? null : options,
    flags: {
      divider: flag(params, "chat_divider"),
      watchOpenQuestion: params.get("watch_open") === "chat" && question !== null && question.trim().length > 0 ? question.slice(0, 500) : null,
      remindDue: params.get("remind") === "due",
      writeUp: flag(params, "writeup"),
    },
  };
}

function pickOne<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

function flag(params: URLSearchParams, name: string): boolean {
  return params.get(name) === "1";
}

/** A non-negative integer, or null. */
function count(params: URLSearchParams, name: string): number | null {
  const raw = params.get(name);
  if (raw === null) return null;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : null;
}

/** The six watch parameters plus the licence flag; unknown values fall back to null or false. */
export function parseWatchDemoQuery(params: URLSearchParams): WatchDemoFlags {
  const investigate = pickOne(params.get("investigate"), WATCH_INVESTIGATE);
  return {
    watch: pickOne(params.get("watch"), WATCH_STATES),
    fishy: pickOne(params.get("fishy"), FISHY_KINDS),
    fishyGate: flag(params, "fishyGate"),
    fishyWired: flag(params, "fishyWired"),
    watchAi: pickOne(params.get("watchAi"), WATCH_AI),
    ransomNote: flag(params, "ransomNote"),
    licensed: flag(params, "licensed"),
    watchReason: params.get("watchReason") !== "0",
    watchNext: params.get("watchNext") !== "0",
    watchFlip: pickOne(params.get("watch_flip"), RATING_ORDER),
    watchFlipAfter: count(params, "watch_flip_after"),
    watchCheckDelay: count(params, "check_delay"),
    coverage: pickOne(params.get("coverage"), WATCH_COVERAGE),
    watchOpenScreen: pickOne(params.get("watch_open"), WATCH_OPEN_SCREENS_REPLAYED),
    // DESIGN-AGENT watch side: the keys below appear only when given, so the literals demo-boot.test.ts pins stay whole.
    ...(investigate !== null ? { investigate } : {}),
    ...(params.get("closeWatch") === "60" ? { closeWatch: 60 as const } : {}),
    ...(params.get("notify") === "look" ? { notify: "look" as const } : {}),
    ...(flag(params, "moved") ? { moved: true as const } : {}),
  };
}

export function parseDemoQuery(search: string): DemoFlags {
  const params = new URLSearchParams(search);
  const fixture: DemoFixture = pickOne(params.get("fixture"), DEMO_FIXTURE_NAMES) ?? "dev-machine";
  const appCheck = pickOne(params.get("app_check"), APP_CHECKS);
  const explainerFailure = pickOne(params.get("explainer"), EXPLAINER_FAILURES);
  const delay = count(params, "delay");
  const provider = pickOne(params.get("provider"), PROVIDERS);
  const fix = pickOne(params.get("fix"), DEMO_FIX_OUTCOMES);
  const fixDelay = count(params, "fix_delay");
  const ai = pickOne(params.get("ai"), AI_STATES);
  const aiUntil = isoDate(params.get("ai_until"));
  const connect = pickOne(params.get("connect"), DEMO_CONNECT_OUTCOMES);
  const connectDelay = count(params, "connect_delay");
  const claudeFetch = flag(params, "claude_fetch");
  const aiReady = count(params, "ai_ready");
  const fdaAfter = count(params, "fda_after");
  const automation = pickOne(params.get("automation"), AUTOMATION);
  const bundled = params.get("bundled") !== "0";
  const pollAfter = count(params, "poll_after") ?? count(params, "watch_after");
  const pollUnavailableAfter = count(params, "poll_unavailable_after");
  const pace = count(params, "pace");
  const batch = pickOne(params.get("batch"), DEMO_BATCH_OUTCOMES);
  const scanError = pickOne(params.get("scan_error"), DEMO_SCAN_ERRORS);
  const technical = pickOne(params.get("technical"), TECHNICAL);
  const fail = (params.get("fail") ?? "")
    .split(",")
    .map((id) => FORCED_FAILURES.get(id))
    .filter((id): id is ForcedFailure => id !== undefined);
  const chatDemo = parseChatDemoQuery(params);
  // AGENT part B, chat side: writeup_save scripts the save panel; the key appears only when given.
  const writeUpSave = pickOne(params.get("writeup_save"), WRITEUP_SAVE_OUTCOMES);
  const briefDemo = parseBriefDemoQuery(params);
  // JOURNAL region: journal= seeds DemoJournal and journal_export= scripts its panel; the keys appear only when given.
  const journal = pickOne(params.get("journal"), JOURNAL_DEMO_SEEDS);
  const journalExport = pickOne(params.get("journal_export"), JOURNAL_EXPORT_OUTCOMES);
  return {
    options: {
      fixture,
      explainerFailure,
      ...(appCheck !== null ? { appCheck } : {}),
      ...(delay !== null ? { collectDelayMs: delay } : {}),
      ...(fix !== null ? { fix } : {}),
      ...(batch !== null ? { batch } : {}),
      ...(scanError !== null ? { scanError } : {}),
      ...(fixDelay !== null ? { fixDelayMs: fixDelay } : {}),
      ...(provider !== null ? { provider } : {}),
      ...(ai !== null ? { ai } : {}),
      ...(aiUntil !== null ? { aiUntil } : {}),
      ...(connect !== null ? { connect } : {}),
      ...(connectDelay !== null ? { connectDelayMs: connectDelay } : {}),
      ...(claudeFetch ? { claudeFetch } : {}),
      ...(aiReady !== null ? { aiReadyMs: aiReady } : {}),
      ...(fdaAfter !== null ? { fdaAfter } : {}),
      ...(automation !== null ? { automation } : {}),
      ...(bundled ? {} : { bundled }),
      ...(pollAfter !== null ? { pollAfter } : {}),
      ...(pollUnavailableAfter !== null ? { pollUnavailableAfter } : {}),
      ...(fail.length > 0 ? { fail } : {}),
      ...(chatDemo.options !== null ? { chat: chatDemo.options } : {}),
      ...(writeUpSave !== null ? { writeUpSave } : {}),
      ...(briefDemo.brief !== null ? { brief: briefDemo.brief } : {}),
      ...(briefDemo.dailyReading ? { dailyReading: true } : {}),
      ...(journal !== null ? { journal } : {}),
      ...(journalExport !== null ? { journalExport } : {}),
    },
    reset: flag(params, "reset"),
    licensed: flag(params, "licensed"),
    provider,
    // Only the Developer providers force Developer mode; chatgpt and claude_plan are for everyone.
    developerMode: flag(params, "dev") || (provider !== null && isDeveloperProvider(provider)),
    onboarded: flag(params, "onboarded"),
    pace,
    memory: params.get("memory"),
    since: flag(params, "since"),
    continueHome: params.get("continue") === "home" || params.get("continue") === "guided",
    technical,
    watchDemo: parseWatchDemoQuery(params),
    watchMemory: params.get("watchMemory"),
    chatDemo: chatDemo.flags,
    dailyDemo: parseDailyDemoQuery(params),
  };
}

/**
 * The watch window's draft contract (DESIGN-WATCH-WINDOW "Commands"): watch:open { screen: "chat", question } replayed once,
 * a tick after the app subscribes, through a wrapper over the watch port, so demo-watch.ts is untouched until the real emit lands.
 */
export function withWatchOpenReplay(adapters: Adapters, question: string): Adapters {
  const watch = adapters.watch;
  const replayed: Adapters["watch"] = Object.assign(Object.create(Object.getPrototypeOf(watch) as object) as Adapters["watch"], watch, {
    onOpen(listener: Parameters<Adapters["watch"]["onOpen"]>[0]) {
      const off = watch.onOpen(listener);
      const timer = setTimeout(() => listener({ screen: "chat", question } as unknown as Parameters<typeof listener>[0]), 0);
      return () => {
        clearTimeout(timer);
        off();
      };
    },
  });
  return { ...adapters, watch: replayed };
}

/** The same replay for a screen with no question: watch:open { screen } once, a tick after the app subscribes (?watch_open=coverage or watch). */
export function withWatchOpenScreenReplay(adapters: Adapters, screen: WatchDemoOpenScreen): Adapters {
  const watch = adapters.watch;
  const replayed: Adapters["watch"] = Object.assign(Object.create(Object.getPrototypeOf(watch) as object) as Adapters["watch"], watch, {
    onOpen(listener: Parameters<Adapters["watch"]["onOpen"]>[0]) {
      const off = watch.onOpen(listener);
      const timer = setTimeout(() => listener({ screen }), 0);
      return () => {
        clearTimeout(timer);
        off();
      };
    },
  });
  return { ...adapters, watch: replayed };
}

/** The fixture's report with two passing rules failing and one failing rule passing, so the diff shows 2 fixed and 1 appeared. */
export function previousReportFor(fixture: DemoFixture, fail: readonly RuleId[] = []): ScanReport {
  const state = withForcedFailures(DEMO_FIXTURES[fixture], fail);
  const report = evaluate(state, MACOS_CATALOG, { now: new Date(Date.now() - 86_400_000).toISOString(), os: state.host.os });
  const fixed = report.results.filter((r) => r.status === "pass").slice(0, 2).map((r) => r.ruleId);
  const appeared = report.results.filter((r) => r.status === "fail").slice(0, 1).map((r) => r.ruleId);
  const results = report.results.map((r) => (fixed.includes(r.ruleId) ? { ...r, status: "fail" as const } : appeared.includes(r.ruleId) ? { ...r, status: "pass" as const } : r));
  return { ...report, reportId: "demo-previous", results };
}

/** The settings to store before boot, or null when the URL asks for no change. */
export function seedSettings(current: AppSettings, flags: DemoFlags): AppSettings | null {
  if (flags.provider === null && !flags.developerMode && !flags.onboarded && flags.technical === null) return null;
  return {
    ...current,
    explainer: flags.provider === null ? current.explainer : { ...current.explainer, provider: flags.provider },
    profile: flags.technical === null ? current.profile : { ...current.profile, technical: flags.technical },
    developer: { ...current.developer, enabled: current.developer.enabled || flags.developerMode },
    onboarded: current.onboarded || flags.onboarded,
  };
}

/** Applies the URL flags to storage and returns fixture-backed adapters. */
export function bootDemo(search: string, storage: Storage | null): Adapters {
  const flags = parseDemoQuery(search);
  if (flags.reset) storage?.clear();
  const seeded = seedSettings(loadSettings(), flags);
  if (seeded !== null) saveSettings(seeded);
  if (flags.pace !== null && typeof window !== "undefined") window.__talosDemoPace = flags.pace;
  // AGENT part B: remind=due patches the memory before it is stored.
  const memory = flags.chatDemo.remindDue ? withDemoReminder(flags.memory) : flags.memory;
  if (memory !== null) storage?.setItem(DEMO_GUIDED_MEMORY_KEY, memory);
  if (flags.watchMemory !== null) storage?.setItem(DEMO_WATCH_MEMORY_KEY, flags.watchMemory);
  if (flags.continueHome) storage?.setItem(DEMO_CONTINUE_KEY, JSON.stringify({ kind: "home" }));
  const previousReport = flags.since ? previousReportFor(flags.options.fixture, flags.options.fail ?? []) : null;
  if ((flags.chatDemo.divider || flags.chatDemo.writeUp) && typeof window !== "undefined") {
    window.__talosDemoChat = { ...(flags.chatDemo.divider ? { openingAgoMs: CHAT_DIVIDER_AGO_MS } : {}), ...(flags.chatDemo.writeUp ? { openWriteUp: true } : {}) };
  }
  // DAILY region: the pinned day must be set before the daily seed reads the clock.
  if (flags.dailyDemo.today !== null && typeof window !== "undefined") window.__talosDemoToday = flags.dailyDemo.today;
  const built = createDemoAdapters({ ...flags.options, previousReport, watchDemo: flags.watchDemo, dailyDemo: flags.dailyDemo });
  const adapters = flags.chatDemo.watchOpenQuestion === null ? built : withWatchOpenReplay(built, flags.chatDemo.watchOpenQuestion);
  const booted = flags.watchDemo.watchOpenScreen === null ? adapters : withWatchOpenScreenReplay(adapters, flags.watchDemo.watchOpenScreen);
  if (flags.licensed) void adapters.license.install(DEMO_LICENSE_KEY);
  return booted;
}
