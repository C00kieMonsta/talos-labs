import type {
  ActionId,
  Change,
  CloseWatchMinutes,
  ExplainerProfile,
  FishyKind,
  FixApplyOptions,
  FixChoice,
  FixOutcome,
  FixPlanLine,
  InvestigateAck,
  MovedAsideItem,
  Rating,
  RuleId,
  SignalId,
  WatchActionId,
  WatchActivityEvent,
  WatchAi,
  WatchContext,
  WatchDetails,
  WatchDetailsItem,
  WatchInterval,
  WatchItem,
  WatchJudge,
  WatchModelProvider,
  WatchNext,
  WatchObservation,
  WatchNotifiedEvent,
  WatchOpenEvent,
  WatchOpenScreen,
  WatchPlan,
  WatchPort,
  WatchProbeOutcome,
  WatchRoundReason,
  WatchSignal,
  WatchState,
} from "@talos/core";
import { ACTION_IDS, boundsFor, CLOSE_WATCH_MINUTES, investigationSet, MODEL_PROBE_IDS, PLAYBOOK, RATING_ORDER, rateWatch, siblings, SIGNAL_POINTS, SIGNAL_SEVERITY, topItems, WATCH_ACTION_IDS, WATCH_INTERVALS } from "@talos/core";
import type { WatchDemoFlags, WatchDemoInvestigate } from "../app/demo-boot";
import { recordDemoCall, wait } from "./demo-shared";

/**
 * The browser-only watch (docs/design/DESIGN-WATCH.md section 8, demo params). Serves one state built
 * from the URL flags, mutates it the way Rust would on each call, and records every call kind.
 * Nothing here reads the Mac; the "paths" below are fixture text for the Details disclosure.
 */

export const DEMO_WATCH_PLAN_TTL_MS = 5 * 60_000;
export const DEFAULT_WATCH_DELAY_MS = 400;
const DAY_MS = 86_400_000;
const SNOOZE_DAYS = 14;

const NEUTRAL_PROFILE: ExplainerProfile = { role: "individual", technical: "low", handlesClientData: false, laptopLeavesHome: true };

/** Why the three socket-table probes read unavailable on an ad-hoc build. */
const UNREADABLE_PROBES: WatchState["unavailable"] = [
  { probeId: "probe.listeners", reason: "unsigned_build" },
  { probeId: "probe.remote_access", reason: "unsigned_build" },
  { probeId: "probe.file_sharing", reason: "unsigned_build" },
];

/** The judge's line per rating (docs/design/DESIGN-WATCH-WINDOW.md contract J); each passes safeWindowSentence, pinned in demo-watch.test.ts. */
export const DEMO_REASONS: Readonly<Record<Rating, string>> = {
  calm: "The one thing still open is your unlocked disk, and it matters most on a laptop that leaves the house.",
  keep_an_eye: "Two start-up changes in a day is more than this Mac usually sees.",
  act_now: "A new start-up program and a new open port appeared within the same hour.",
};

const DEMO_REPORT_ID = "demo-report";
/** The delay before a watch_flip when watch_flip_after is absent. */
export const DEFAULT_FLIP_AFTER_MS = 1000;

interface DemoSignal {
  readonly signalId: SignalId;
  /** A Change value is a digest reading: it carries no previous and its change word is the value. */
  readonly value: boolean | number | Change;
  readonly previous: boolean | number | null;
}

/**
 * Per kind: the top signal first, then the one that corroborates it from another listing (the
 * three persistence counters count once). look keeps only the first. The witness is a later,
 * lower-or-equal-points pair signal from another pair group, so the kind's own signal stays on top.
 */
export const SIGNAL_SETS: Readonly<Record<FishyKind, readonly DemoSignal[]>> = {
  persistence: [
    { signalId: "sig.persistence_new", value: 1, previous: 0 },
    { signalId: "sig.listener_new_ports", value: 1, previous: 0 },
  ],
  listener: [
    { signalId: "sig.listener_new_ports", value: 1, previous: 0 },
    { signalId: "sig.cron_lines", value: 1, previous: 0 },
  ],
  guard: [
    { signalId: "sig.firewall", value: false, previous: true },
    { signalId: "sig.gatekeeper", value: false, previous: true },
  ],
  remote: [
    { signalId: "sig.remote_access_on", value: true, previous: false },
    { signalId: "sig.share_count", value: 2, previous: 1 },
  ],
  admin: [
    { signalId: "sig.admin_count", value: 2, previous: 1 },
    { signalId: "sig.user_count", value: 3, previous: 2 },
  ],
  dns: [
    { signalId: "sig.dns_manual", value: true, previous: false },
    { signalId: "sig.pac_url_set", value: true, previous: false },
  ],
  backup: [
    { signalId: "sig.backup_auto", value: false, previous: true },
    { signalId: "sig.backup_destinations", value: 0, previous: 1 },
  ],
  app: [
    { signalId: "sig.app_new_unsigned", value: 1, previous: 0 },
    { signalId: "sig.dyld_insert_set", value: true, previous: false },
  ],
  shell: [
    { signalId: "sig.shell_startup_changed", value: "changed", previous: null },
    { signalId: "sig.dyld_insert_set", value: true, previous: false },
  ],
  exposure: [
    { signalId: "sig.internet_sharing_on", value: true, previous: false },
    { signalId: "sig.airdrop_everyone", value: true, previous: false },
  ],
};

/** Fixture text for Details; never sent anywhere, never an adapter argument. */
export const DETAIL_ITEMS: Readonly<Record<FishyKind, WatchDetailsItem>> = {
  persistence: {
    signalId: "sig.persistence_new",
    plistPath: "/Users/demo/Library/LaunchAgents/com.example.helper.plist",
    label: "com.example.helper",
    programPath: "/Users/demo/Library/Application Support/.helper/helper",
    scope: "user_agent",
  },
  listener: { signalId: "sig.listener_new_ports", port: 4444, processName: "helper" },
  guard: { signalId: "sig.firewall" },
  remote: { signalId: "sig.remote_access_on" },
  admin: { signalId: "sig.admin_count" },
  dns: { signalId: "sig.dns_manual" },
  backup: { signalId: "sig.backup_auto" },
  app: { signalId: "sig.app_new_unsigned", label: "Helper.app", programPath: "/Applications/Helper.app", signature: "unsigned" },
  shell: { signalId: "sig.shell_startup_changed", filePath: "/Users/demo/.zshrc" },
  exposure: { signalId: "sig.internet_sharing_on" },
};

/** What ?coverage= does to the state the "What I watch" screen reads (docs/design/DESIGN-THREATS-V2.md section 7). */
function coverageFor(flags: WatchDemoFlags): { readonly unavailable: WatchState["unavailable"] | null; readonly enabled: boolean; readonly licensed: boolean | null } {
  switch (flags.coverage) {
    case "unsigned":
      return { unavailable: [{ probeId: "probe.listeners", reason: "unsigned_build" }], enabled: true, licensed: null };
    case "signed":
      return { unavailable: [], enabled: true, licensed: null };
    case "off":
      return { unavailable: null, enabled: false, licensed: null };
    case "unlicensed":
      return { unavailable: null, enabled: true, licensed: false };
    default:
      return { unavailable: null, enabled: true, licensed: null };
  }
}

const MODEL_SENTENCE = "It appeared on its own, and nothing you installed today explains it.";

/* DESIGN-AGENT watch side: the investigation round and the closer watch. */

/** The judge's reason on the first row of a demo round; passes safeSentence, pinned in demo-watch.test.ts. */
export const DEMO_INVESTIGATE_REASON = "This listing is where the new entry sits, so it is the first place to read again.";
/** Minutes between checks while a closer watch runs, as Rust's CLOSE_WATCH_MINUTES. */
export const CLOSE_WATCH_EVERY_MINUTES = 15;
const HOUR_MS = 60 * 60_000;

/** The round reason the param carries on the last emit; the three word values and absent carry none. */
const ROUND_REASONS: Readonly<Partial<Record<WatchDemoInvestigate, WatchRoundReason>>> = { cap: "cap_reached", limit: "limit_reached", noprovider: "no_provider", off: "ai_off" };

/** The row word the param picks; everything but changed and unavailable reads same. */
function outcomeFor(param: WatchDemoInvestigate | null): WatchProbeOutcome {
  return param === "changed" || param === "unavailable" ? param : "same";
}

/** The demo's LaunchAgents and moved-aside folders, fixture text for the plan lines only. */
const DEMO_AGENTS = "/Users/demo/Library/LaunchAgents";
const DEMO_MOVED_ASIDE = "/Users/demo/Library/Application Support/si.taloslabs.desktop/quarantine";

/** `{path}` is the bound plist, `{folder}` the moved-aside folder or LaunchAgents. */
const PREVIEW_LINES: Readonly<Record<WatchActionId, { readonly lines: readonly FixPlanLine[]; readonly reversible: string | null }>> = {
  "watch.stop_user_agent": { lines: [{ text: "/bin/launchctl bootout gui/501 {path}", privilege: "user" }], reversible: "The file is still there; it starts again at the next login unless you switch it off." },
  "watch.move_aside_user_agent": {
    lines: [
      { text: "/bin/launchctl bootout gui/501 {path}", privilege: "user" },
      { text: "/bin/mv -n {path} {folder}", privilege: "user" },
    ],
    reversible: "Put it back in Settings",
  },
  "watch.put_back_user_agent": { lines: [{ text: "/bin/mv -n {path} {folder}", privilege: "user" }], reversible: null },
};

/** The one row ?moved=1 seeds, moved a day before the demo's clock; not the fixture's flagged plist, so a move still binds. */
export function seededMovedAside(now: string): MovedAsideItem {
  const name = "com.example.updater.plist";
  return { original: `${DEMO_AGENTS}/${name}`, name, movedAt: new Date(Date.parse(now) - DAY_MS).toISOString() };
}

/** The moved-aside folder name Rust would give a move at `at`: the UTC stamp, then the folder word. */
function movedAsideFolder(at: string): string {
  const stamp = new Date(at).toISOString().replace(/[-:]/g, "").replace(".", "");
  return `${DEMO_MOVED_ASIDE}/${stamp}-user_agent`;
}

function isWatchActionId(value: string): value is WatchActionId {
  return (WATCH_ACTION_IDS as readonly string[]).includes(value);
}

function rank(rating: Rating): number {
  return RATING_ORDER.indexOf(rating);
}

function providerFor(ai: WatchDemoFlags["watchAi"]): WatchModelProvider | null {
  switch (ai) {
    case "apple":
      return "apple";
    case "chatgpt":
      return "chatgpt";
    case "claude":
      return "claude_plan";
    default:
      return null;
  }
}

/** watch-settings.json ai as the flags describe it: off and absent keep a provider chosen with the switch off; limit is ChatGPT at its cap. */
function aiFor(flags: WatchDemoFlags): WatchAi {
  if (flags.watch === "not-connected") return { enabled: false, provider: null };
  const ai = flags.watchAi;
  if (ai === "off" || ai === null) return { enabled: false, provider: "chatgpt" };
  return { enabled: true, provider: ai === "limit" ? "chatgpt" : providerFor(ai) };
}

/** A judge line for the rating when the flags allow one: ChatGPT and Claude in every rating, Apple Intelligence never on calm. */
function judgeFor(flags: WatchDemoFlags, rating: Rating, at: string): WatchJudge | null {
  if (!flags.watchReason || flags.watch === "not-connected") return null;
  const provider = providerFor(flags.watchAi);
  if (provider === null) return null;
  if (provider === "apple" && rating === "calm") return null;
  return { provider, at: new Date(Date.parse(at) - 12 * 60_000).toISOString(), rating, reason: DEMO_REASONS[rating] };
}

function ratingFor(watch: WatchDemoFlags["watch"]): Rating {
  if (watch === "act") return "act_now";
  if (watch === "look" || watch === "look-empty") return "keep_an_eye";
  return "calm";
}

/** The playbook rows the signal triggers, in catalogue order, at or under the rating. */
function actionIdsFor(signalId: SignalId, rating: Rating): ActionId[] {
  return PLAYBOOK.filter((row) => row.triggers.includes(signalId) && rank(row.floor) <= rank(rating)).map((row) => row.id);
}

function isChange(value: DemoSignal["value"]): value is Change {
  return typeof value === "string";
}

function toSignals(set: readonly DemoSignal[], gatedId: SignalId | null): WatchSignal[] {
  return set.map((s) => ({
    signalId: s.signalId,
    value: s.value,
    previous: s.previous,
    severity: SIGNAL_SEVERITY[s.signalId],
    change: isChange(s.value) ? s.value : "changed",
    minutesSinceChange: 30,
    freshness: "fresh",
    acknowledged: false,
    gated: s.signalId === gatedId,
  }));
}

export class DemoWatch implements WatchPort {
  private state: WatchState;
  private signals: WatchSignal[];
  private profile: ExplainerProfile = NEUTRAL_PROFILE;
  private readonly provider: WatchModelProvider | null;
  private readonly withSentence: boolean;
  private readonly withVerdict: boolean;
  private readonly wifiAvailable: boolean;
  private readonly kind: FishyKind;
  private loginItem = false;
  private readonly snoozed = new Map<SignalId, string>();
  private readonly plans = new Map<string, WatchPlan>();
  /** The plist each move or put back plan bound, by plan id; never recorded. */
  private readonly planPaths = new Map<string, string>();
  /** What the demo's moves put aside, newest first. */
  private moved: MovedAsideItem[] = [];
  private counter = 0;
  private readonly stateListeners = new Set<(state: WatchState) => void>();
  private readonly notifiedListeners = new Set<(event: WatchNotifiedEvent) => void>();
  private readonly openListeners = new Set<(event: WatchOpenEvent) => void>();
  private readonly activityListeners = new Set<(event: WatchActivityEvent) => void>();
  private rounds = 0;
  /** The banner the construction "sent", replayed to every onNotified listener once; null when none went. */
  private notified: WatchNotifiedEvent | null = null;

  constructor(
    readonly flags: WatchDemoFlags,
    private readonly delayMs = DEFAULT_WATCH_DELAY_MS,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {
    const watch = flags.watch;
    const withItems = watch === "act" || watch === "look";
    this.kind = flags.fishy ?? "persistence";
    this.provider = providerFor(flags.watchAi);
    this.withSentence = this.provider !== null;
    this.withVerdict = flags.watchAi !== "limit" && flags.watchAi !== "off" && flags.watchAi !== null;
    this.wifiAvailable = !flags.fishyWired;
    // A gated flip waits alone for its answer; act carries the corroborating signal too.
    const set = withItems ? (watch === "act" && !flags.fishyGate ? SIGNAL_SETS[this.kind] : SIGNAL_SETS[this.kind].slice(0, 1)) : [];
    const gatedId = flags.fishyGate && set.length > 0 ? (set[0] as DemoSignal).signalId : null;
    this.signals = toSignals(set, gatedId);
    const at = this.now();
    const rating = ratingFor(watch);
    const firstRun = watch === "first-run";
    const items = this.itemsFor(rating, at);
    const report = firstRun || watch === "no-report" ? null : { reportId: DEMO_REPORT_ID, scannedAt: new Date(Date.parse(at) - 2 * 60 * 60_000).toISOString(), score: 72, grade: "fair" as const };
    const next: WatchNext | null = flags.watchNext && report !== null ? { reportId: DEMO_REPORT_ID, ruleId: "TL-MAC-001", kind: "fix" } : null;
    const coverage = coverageFor(flags);
    // closeWatch=60 seeds the hour as watch_close_watch(60) would have, so the window's meta line reads the closer line.
    const closer = flags.closeWatch === 60;
    this.state = {
      enabled: coverage.enabled,
      licensed: coverage.licensed ?? flags.licensed,
      firstRun,
      hiddenLaunch: false,
      rating,
      since: firstRun ? null : new Date(Date.parse(at) - 30 * 60_000).toISOString(),
      lastCheckAt: firstRun ? null : new Date(Date.parse(at) - 12 * 60_000).toISOString(),
      checking: false,
      cycleIndex: firstRun ? 0 : 4,
      everyMinutes: closer ? CLOSE_WATCH_EVERY_MINUTES : 60,
      notify: true,
      pausedUntil: watch === "paused" ? new Date(Date.parse(at) + 60 * 60_000).toISOString() : null,
      closeWatchUntil: closer ? new Date(Date.parse(at) + HOUR_MS).toISOString() : null,
      unavailable: coverage.unavailable ?? (watch === "unreadable" ? UNREADABLE_PROBES : []),
      gated: gatedId === null ? [] : [gatedId],
      items,
      nextCheckAt: firstRun ? null : new Date(Date.parse(at) + 48 * 60_000).toISOString(),
      lastChangeAt: firstRun ? null : new Date(Date.parse(at) - 3 * DAY_MS).toISOString(),
      ai: aiFor(flags),
      judge: firstRun ? null : judgeFor(flags, rating, at),
      recentCount: watch === "look-empty" ? 1 : items.length,
      rulesSince: watch === "look-empty" ? { reportId: DEMO_REPORT_ID, appeared: 1 } : null,
      report,
      next,
    };
    // Rust emits watch:notified on the transition into act now, and only while the watch is active; the harness asserts the record.
    // notify=look records the one quiet look banner the same way, for the look states (DESIGN-SIMPLE section 6).
    const top = this.state.items[0];
    if (gatedId === null && this.state.licensed && top !== undefined) {
      if (watch === "act") this.notified = { signalId: top.signalId, grade: "act" };
      else if (watch === "look" && flags.notify === "look") this.notified = { signalId: top.signalId, grade: "look" };
    }
    if (this.notified !== null) recordDemoCall({ kind: "watch:notified", arg: this.notified.signalId });
    // The flip for qa/motion.ts: the rating and the items change after the delay, so the status crossfade can be measured.
    if (flags.watchFlip !== null) {
      const target = flags.watchFlip;
      setTimeout(() => this.flipTo(target), flags.watchFlipAfter ?? DEFAULT_FLIP_AFTER_MS);
    }
    if (flags.moved === true) this.moved = [seededMovedAside(at)];
    // A QA script reaches investigate and onActivity through this handle; the minified build exposes nothing else.
    if (typeof window !== "undefined") window.__talosDemoWatch = this;
  }

  /** Re-rates to `rating` with the signal set that justifies it; the judge follows the rating when one was drawn. */
  private flipTo(rating: Rating): void {
    const set = rating === "act_now" ? SIGNAL_SETS[this.kind] : rating === "keep_an_eye" ? SIGNAL_SETS[this.kind].slice(0, 1) : [];
    this.signals = toSignals(set, null);
    const at = this.now();
    const items = this.itemsFor(rating, at);
    const judge = this.state.judge === null ? null : { ...this.state.judge, rating, reason: DEMO_REASONS[rating] };
    this.set({ rating, items, gated: [], judge, recentCount: items.length });
  }

  private itemsFor(rating: Rating, at: string): WatchItem[] {
    const changedAt = new Date(Date.parse(at) - 30 * 60_000).toISOString();
    const items = topItems(this.signals).map((top, index): WatchItem => {
      const signal = this.signals.find((s) => s.signalId === top.signalId);
      return {
        signalId: top.signalId,
        kind: top.kind,
        severity: SIGNAL_SEVERITY[top.signalId],
        points: SIGNAL_POINTS[SIGNAL_SEVERITY[top.signalId]],
        change: "changed",
        changedAt,
        gated: signal?.gated === true,
        snoozedUntil: this.snoozed.get(top.signalId) ?? null,
        hasStartupEntry: top.kind === "persistence",
        isListener: top.kind === "listener",
        actionIds: actionIdsFor(top.signalId, rating),
        modelSentence: this.withSentence && index === 0 ? MODEL_SENTENCE : null,
        modelProvider: this.withSentence && index === 0 ? this.provider : null,
      };
    });
    // Gated and snoozed items sit after the others, as Rust orders them.
    return items.sort((a, b) => Number(a.gated || a.snoozedUntil !== null) - Number(b.gated || b.snoozedUntil !== null));
  }

  /** Act now only while the unsnoozed signals justify it by the rules; "Not now" and a drop cap the rest. */
  private ratingWithoutSnoozed(): Rating {
    if (this.state.rating !== "act_now") return this.state.rating;
    const remaining = this.signals.filter((s) => !this.snoozed.has(s.signalId));
    return rateWatch(this.contextFor(remaining), null) === "act_now" ? "act_now" : "keep_an_eye";
  }

  private set(patch: Partial<WatchState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.stateListeners) listener(this.state);
  }

  /** Drops the signal, like a Rust re-baseline, and re-rates from what is left. */
  private dropSignal(signalId: SignalId): void {
    this.signals = this.signals.filter((s) => s.signalId !== signalId);
    this.snoozed.delete(signalId);
    const items = this.itemsFor(this.state.rating, this.now());
    const rating: Rating = items.length === 0 ? "calm" : this.ratingWithoutSnoozed();
    this.set({ items: items.map((item) => ({ ...item, actionIds: actionIdsFor(item.signalId, rating) })), rating, gated: this.state.gated.filter((id) => id !== signalId) });
  }

  async status(): Promise<WatchState> {
    return this.state;
  }

  /** Lifts a pause as Rust's request_check_now does: the press is the person's later word. A press while a check runs starts nothing new. */
  async checkNow(): Promise<void> {
    recordDemoCall({ kind: "watch_check_now" });
    if (this.state.checking) {
      if (this.state.pausedUntil !== null) this.set({ pausedUntil: null });
      return;
    }
    this.set({ checking: true, pausedUntil: null });
    await wait(this.flags.watchCheckDelay ?? this.delayMs);
    this.set({ checking: false, lastCheckAt: this.now(), cycleIndex: this.state.cycleIndex + 1, firstRun: false });
  }

  async pause(minutes: 60): Promise<void> {
    recordDemoCall({ kind: "watch_pause", arg: minutes });
    this.set({ pausedUntil: new Date(Date.parse(this.now()) + minutes * 60_000).toISOString() });
  }

  async setEnabled(enabled: boolean): Promise<void> {
    recordDemoCall({ kind: "watch_set_enabled", arg: enabled });
    this.set({ enabled });
    this.syncLoginItem();
  }

  /** Rust's watch::sync_login_item: the login item follows switched on and licensed, with nothing recorded. */
  private syncLoginItem(): void {
    this.loginItem = this.state.enabled && this.state.licensed;
  }

  async setInterval(minutes: WatchInterval): Promise<void> {
    if (!(WATCH_INTERVALS as readonly number[]).includes(minutes)) throw "invalid_input";
    recordDemoCall({ kind: "watch_set_interval", arg: minutes });
    this.set({ everyMinutes: minutes });
  }

  async setNotify(enabled: boolean): Promise<void> {
    recordDemoCall({ kind: "watch_set_notify", arg: enabled });
    this.set({ notify: enabled });
  }

  async requestNotifyPermission(): Promise<void> {
    recordDemoCall({ kind: "watch_request_notify_permission" });
  }

  /** The product gate controls model output. Locally detected changes remain available. */
  async setProfile(profile: ExplainerProfile, _ai: WatchAi | undefined, licensed: boolean, _accepted?: readonly RuleId[], _next?: WatchNext | null): Promise<void> {
    recordDemoCall({ kind: "watch_set_profile", arg: licensed });
    this.profile = { role: profile.role, technical: profile.technical, handlesClientData: profile.handlesClientData, laptopLeavesHome: profile.laptopLeavesHome };
    if (licensed) {
      this.state = { ...this.state, licensed: true };
      this.syncLoginItem();
      return;
    }
    this.set({ licensed: false, items: this.state.items.map(item => ({ ...item, modelSentence: null, modelProvider: null })), judge: null });
    this.syncLoginItem();
  }

  private requireObservation(observation: WatchObservation) {
    if (!this.state.enabled) throw "watch_off";
    if (this.state.checking) throw "watch_busy";
    if (this.state.cycleIndex !== observation.cycleIndex || this.state.lastCheckAt !== observation.checkedAt) throw "observation_changed";
  }

  async acknowledge(signalId: SignalId, observation?: WatchObservation): Promise<void> {
    if (observation !== undefined) {
      this.requireObservation(observation);
      if (!this.state.items.some(item => item.signalId === signalId)) throw "observation_changed";
    }
    recordDemoCall({ kind: "watch_acknowledge", arg: signalId });
    this.dropSignal(signalId);
  }

  async answerGate(signalId: SignalId, mine: boolean): Promise<void> {
    recordDemoCall({ kind: "watch_answer_gate", arg: signalId, prompt: mine ? "mine" : "not_mine" });
    if (mine) {
      this.dropSignal(signalId);
      return;
    }
    this.signals = this.signals.map((s) => (s.signalId === signalId ? { ...s, gated: false } : s));
    this.set({ gated: this.state.gated.filter((id) => id !== signalId), rating: "act_now", items: this.itemsFor("act_now", this.now()) });
  }

  /** "Not now": the item is capped at keep_an_eye for 14 days and no act-now state survives it. */
  async snooze(signalId: SignalId): Promise<void> {
    recordDemoCall({ kind: "watch_snooze", arg: signalId });
    const until = new Date(Date.parse(this.now()) + SNOOZE_DAYS * DAY_MS).toISOString();
    this.snoozed.set(signalId, until);
    const rating = this.ratingWithoutSnoozed();
    this.set({ items: this.itemsFor(rating, this.now()), rating });
  }

  private contextFor(signals: readonly WatchSignal[]): WatchContext {
    const bounds = boundsFor(signals);
    return {
      schemaVersion: 1,
      os: "macos",
      osVersion: "27.0.1",
      profile: this.profile,
      cycle: { index: this.state.cycleIndex, minutesSinceFullCheck: 90, minutesSinceLastChange: signals.length > 0 ? 30 : null, probesLeft: 3 },
      floor: bounds.floor,
      ceiling: bounds.ceiling,
      rules: [],
      signals,
      recent: signals.map((s) => ({ signalId: s.signalId, change: s.change, minutesAgo: 30 })),
      probesAvailable: MODEL_PROBE_IDS,
      actionsAvailable: ACTION_IDS,
      lastVerdict: this.withVerdict && signals.length > 0 ? { rating: this.state.rating, minutesAgo: 12 } : null,
    };
  }

  async context(): Promise<WatchContext> {
    return this.contextFor(this.signals);
  }

  /** The kind's fixture row binds to an item from the same listing (the signal or a sibling), as detailsItemFor reads it. */
  async details(observation?: WatchObservation, signalId?: SignalId): Promise<WatchDetails> {
    if (observation !== undefined) this.requireObservation(observation);
    const items = this.state.items.map((item): WatchDetailsItem => (siblings(item.signalId).includes(DETAIL_ITEMS[item.kind].signalId) ? DETAIL_ITEMS[item.kind] : { signalId: item.signalId }));
    return { items: signalId === undefined ? items : items.filter(row => row.signalId === signalId || row.relatedSignalIds?.includes(signalId)), wifiAvailable: this.wifiAvailable };
  }

  /** The screen is recorded; the question reaches the listeners only and is never recorded. */
  async openMain(screen: WatchOpenScreen, question?: string): Promise<void> {
    recordDemoCall({ kind: "watch_open_main", arg: screen });
    const event: WatchOpenEvent = question === undefined ? { screen } : { screen, question };
    for (const listener of this.openListeners) listener(event);
  }

  async openSource(actionId: ActionId): Promise<void> {
    if (!(ACTION_IDS as readonly string[]).includes(actionId)) throw "invalid_input";
    // The id only: the URL stays in the PLAYBOOK table and is never recorded.
    recordDemoCall({ kind: "watch_open_source", arg: actionId });
  }

  /**
   * Binds as Rust does: the stop takes any entry's path, the move aside only a user agent the
   * current Details name, put back only an original the moved-aside list holds.
   */
  private async bindFor(actionId: WatchActionId, path: string): Promise<{ readonly path: string; readonly folder: string }> {
    if (actionId === "watch.stop_user_agent") return { path, folder: "" };
    if (actionId === "watch.move_aside_user_agent") {
      const flagged = (await this.details()).items.some((row) => row.scope === "user_agent" && row.plistPath === path);
      // A file already moved is gone from LaunchAgents, so Rust's fresh listing no longer holds it.
      if (!flagged || this.moved.some((item) => item.original === path)) throw "invalid_choice";
      return { path, folder: movedAsideFolder(this.now()) };
    }
    const row = this.moved.find((item) => item.original === path);
    if (row === undefined) throw "invalid_choice";
    return { path: `${movedAsideFolder(row.movedAt)}/${row.name}`, folder: DEMO_AGENTS };
  }

  async actionPreview(actionId: WatchActionId, choice: FixChoice): Promise<WatchPlan> {
    recordDemoCall({ kind: "watch_action_preview", arg: actionId });
    if (!isWatchActionId(actionId)) throw "not_in_catalog";
    // Every row acts on a start-up entry, so it always takes the entry's path.
    if (choice.kind !== "plist") throw "invalid_choice";
    const bound = await this.bindFor(actionId, choice.path);
    const spec = PREVIEW_LINES[actionId];
    this.counter += 1;
    const plan: WatchPlan = {
      planId: `demo-watch-${this.counter}`,
      actionId,
      lines: spec.lines.map((line) => ({ text: line.text.split("{path}").join(bound.path).split("{folder}").join(bound.folder), privilege: line.privilege })),
      reversible: spec.reversible,
      expiresAt: new Date(Date.parse(this.now()) + DEMO_WATCH_PLAN_TTL_MS).toISOString(),
    };
    this.plans.set(plan.planId, plan);
    this.planPaths.set(plan.planId, choice.path);
    return plan;
  }

  /** A move adds its row at the top; a put back takes the row out. The stop leaves the list alone. */
  private afterApply(actionId: WatchActionId, path: string): void {
    if (actionId === "watch.move_aside_user_agent") {
      const name = path.slice(path.lastIndexOf("/") + 1);
      this.moved = [{ original: path, name, movedAt: this.now() }, ...this.moved];
    } else if (actionId === "watch.put_back_user_agent") {
      const index = this.moved.findIndex((item) => item.original === path);
      if (index >= 0) this.moved = [...this.moved.slice(0, index), ...this.moved.slice(index + 1)];
    }
  }

  async actionApply(planId: string, options?: FixApplyOptions): Promise<FixOutcome> {
    const plan = this.plans.get(planId);
    recordDemoCall({ kind: "watch_action_apply", arg: plan?.actionId ?? planId });
    if (plan === undefined || Date.parse(plan.expiresAt) <= Date.parse(this.now())) return { ok: false, error: "plan_expired", step: null };
    this.plans.delete(planId);
    const path = this.planPaths.get(planId) ?? "";
    this.planPaths.delete(planId);
    const of = plan.lines.length;
    try {
      for (let step = 1; step <= of; step += 1) {
        options?.onProgress?.({ planId, phase: "running", step, of });
        await wait(this.delayMs, options?.signal);
      }
    } catch {
      return { ok: false, error: "cancelled", step: 1 };
    }
    this.afterApply(plan.actionId, path);
    return { ok: true };
  }

  /** Like Rust's folder read: whatever the licence or the switch. A read, so nothing is recorded. */
  async movedAside(): Promise<readonly MovedAsideItem[]> {
    return this.moved;
  }

  /** max(existing, now + minutes), so an hour never shortens a day already running; an unreadable existing counts as none. */
  private closeWatchFrom(minutes: number): string {
    const fresh = Date.parse(this.now()) + minutes * 60_000;
    const existing = this.state.closeWatchUntil === null ? Number.NaN : Date.parse(this.state.closeWatchUntil);
    return new Date(Number.isNaN(existing) ? fresh : Math.max(existing, fresh)).toISOString();
  }

  async closeWatch(minutes: CloseWatchMinutes): Promise<void> {
    if (!(CLOSE_WATCH_MINUTES as readonly number[]).includes(minutes)) throw "invalid_input";
    recordDemoCall({ kind: "watch_close_watch", arg: minutes });
    this.set({ closeWatchUntil: this.closeWatchFrom(minutes), everyMinutes: CLOSE_WATCH_EVERY_MINUTES });
  }

  private emitActivity(event: WatchActivityEvent): void {
    for (const listener of this.activityListeners) listener(event);
  }

  /**
   * One round as Rust would run it: the ack at once, then per row a running emit at (2k) * delay and a
   * terminal one at (2k + 1) * delay, then a re-rate through rateWatch so onState fires. The param picks
   * the words and the round reason; an inactive state answers watch_off, a missing item or an empty set no_item.
   */
  async investigate(signalId: SignalId): Promise<InvestigateAck> {
    recordDemoCall({ kind: "watch_investigate", arg: signalId });
    this.rounds += 1;
    const roundId = `demo-round-${this.rounds}`;
    const param = this.flags.investigate ?? null;
    if (!(this.state.enabled && this.state.licensed)) return { roundId, queued: false, reason: "watch_off" };
    const rows = investigationSet(signalId);
    if (rows.length === 0 || !this.state.items.some((item) => item.signalId === signalId)) return { roundId, queued: false, reason: "no_item" };
    const outcome = outcomeFor(param);
    const status = outcome === "unavailable" ? "failed" : "done";
    const roundReason = param === null ? undefined : ROUND_REASONS[param];
    const withReason = this.provider !== null && (param === null || param === "same" || param === "changed" || param === "unavailable");
    rows.forEach((probeId, k) => {
      let startedAt = this.now();
      setTimeout(() => {
        startedAt = this.now();
        this.emitActivity({ roundId, probeId, status: "running", startedAt });
      }, 2 * k * this.delayMs);
      setTimeout(() => {
        const last = k === rows.length - 1;
        this.emitActivity({
          roundId,
          probeId,
          status,
          startedAt,
          endedAt: this.now(),
          outcome,
          ...(k === 0 && withReason ? { reason: DEMO_INVESTIGATE_REASON } : {}),
          ...(last && roundReason !== undefined ? { roundReason } : {}),
        });
        if (last) this.reRate();
      }, (2 * k + 1) * this.delayMs);
    });
    return { roundId, queued: true, reason: null };
  }

  /** The conclusion of a round: the rules over the signals as they stand, published as a fresh check. */
  private reRate(): void {
    const at = this.now();
    const rating = rateWatch(this.contextFor(this.signals), null);
    this.set({ rating, items: this.itemsFor(rating, at), lastCheckAt: at, cycleIndex: this.state.cycleIndex + 1 });
  }

  onActivity(listener: (event: WatchActivityEvent) => void): () => void {
    this.activityListeners.add(listener);
    return () => this.activityListeners.delete(listener);
  }

  /** Not on the port: the QA harness reads the demo's login item through window.__talosDemoWatch. */
  async autostartIsEnabled(): Promise<boolean> {
    return this.loginItem;
  }

  onState(listener: (state: WatchState) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  /** The banner the flags sent at construction reaches a new listener once, a tick later, the way Rust's emit lands after the subscribe. */
  onNotified(listener: (event: WatchNotifiedEvent) => void): () => void {
    this.notifiedListeners.add(listener);
    const sent = this.notified;
    const timer = sent === null ? null : setTimeout(() => (this.notifiedListeners.has(listener) ? listener(sent) : undefined), 0);
    return () => {
      if (timer !== null) clearTimeout(timer);
      return this.notifiedListeners.delete(listener);
    };
  }

  onOpen(listener: (event: WatchOpenEvent) => void): () => void {
    this.openListeners.add(listener);
    return () => this.openListeners.delete(listener);
  }

  /** The demo window is never hidden, so nothing is ever shown again. */
  onShown(): () => void {
    return () => undefined;
  }

  /** The kind the flags picked, for tests. */
  get fishyKind(): FishyKind {
    return this.kind;
  }
}
