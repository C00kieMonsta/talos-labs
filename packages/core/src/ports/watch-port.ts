import type { RuleId, RuleStatus, Severity } from "../domain/finding";
import type { Grade } from "../domain/report";
import type { Os, SignatureWord, UnavailableReason } from "../domain/system-state";
import { SIGNATURE_WORDS, UNAVAILABLE_REASONS } from "../domain/system-state.guard";
import type { ExplainerProfile } from "./explainer-port";
import type { FixApplyOptions, FixChoice, FixOutcome, FixPlanLine } from "./fix-port";

/**
 * The menu bar watch (docs/design/DESIGN-WATCH.md). Rust owns the cycle; these are the mirrors the
 * webview, the demo adapter and the fixture parity tests share. No field outside a closed
 * union can hold machine text except the three capped sentences and the validated OS version.
 */

export type Rating = "calm" | "keep_an_eye" | "act_now";
export const RATING_ORDER: readonly Rating[] = ["calm", "keep_an_eye", "act_now"];

export type Change = "same" | "changed" | "first_seen" | "appeared" | "cleared";
export type Freshness = "fresh" | "stale" | "unavailable";

export const SIGNAL_IDS = [
  "sig.persistence_set",
  "sig.persistence_new",
  "sig.persistence_unsigned",
  "sig.persistence_in_temp_or_hidden",
  "sig.helper_tools_count",
  "sig.login_items_count",
  "sig.listener_set",
  "sig.listener_new_ports",
  "sig.established_count",
  "sig.remote_access_on",
  "sig.guest_share",
  "sig.share_count",
  "sig.firewall",
  "sig.gatekeeper",
  "sig.sip",
  "sig.boot_args_set",
  "sig.xprotect_present",
  "sig.xprotect_version",
  "sig.xprotect_remediator_version",
  "sig.xprotect_scans_enabled",
  "sig.admin_count",
  "sig.user_count",
  "sig.hidden_user_count",
  "sig.autologin",
  "sig.profiles_count",
  "sig.mdm_enrolled",
  "sig.managed_prefs_count",
  "sig.sysext_count",
  "sig.kext_count",
  "sig.dns_manual",
  "sig.proxy_on",
  "sig.pac_url_set",
  "sig.resolvers",
  "sig.hosts_changed",
  "sig.authorized_keys_changed",
  "sig.sshd_config_changed",
  "sig.backup_auto",
  "sig.backup_destinations",
  "sig.backup_age_days",
  "sig.cron_lines",
  "sig.at_jobs",
  "sig.legacy_startup_count",
  "sig.lockdown_mode",
  "sig.sudoers_d_count",
  "sig.pam_sudo_changed",
  "sig.remote_logins",
  "sig.load_avg",
  "sig.disk_free_pct",
  "sig.on_battery",
  "sig.pending_updates",
  "sig.broad_extension_count",
  "sig.shell_startup_changed",
  "sig.system_shell_files_count",
  "sig.paths_d_changed",
  "sig.path_dir_writable_count",
  "sig.app_set",
  "sig.app_new_unquarantined",
  "sig.app_new_unsigned",
  "sig.library_apps_count",
  "sig.airdrop_everyone",
  "sig.internet_sharing_on",
  "sig.launch_label_masquerade",
  "sig.launch_label_masquerade_unsigned",
  "sig.login_hook_set",
  "sig.dyld_insert_set",
  "sig.authenticated_root",
  "sig.pam_auth_changed",
] as const;
export type SignalId = (typeof SIGNAL_IDS)[number];

export const PROBE_IDS = [
  "probe.platform_integrity",
  "probe.firewall",
  "probe.malware_protection",
  "probe.remote_access",
  "probe.file_sharing",
  "probe.listeners",
  "probe.accounts",
  "probe.persistence",
  "probe.persistence_signatures",
  "probe.network_config",
  "probe.hosts",
  "probe.profiles",
  "probe.system_extensions",
  "probe.backup",
  "probe.lockdown_mode",
  "probe.sudo_config",
  "probe.ssh_keys",
  "probe.host_metrics",
  "probe.updates",
  "probe.scheduled_jobs",
  "probe.logins",
  "probe.shell_startup",
  "probe.apps",
  "probe.app_signatures",
  "probe.library_apps",
  "probe.exposure",
  "probe.hooks",
] as const;
export type ProbeId = (typeof PROBE_IDS)[number];

/** Chosen by the loop only: the three probes that run codesign or touch file bytes. */
export const RUST_PROBE_IDS: readonly ProbeId[] = ["probe.persistence_signatures", "probe.ssh_keys", "probe.app_signatures"];
export type ModelProbeId = Exclude<ProbeId, "probe.persistence_signatures" | "probe.ssh_keys" | "probe.app_signatures">;
/** PROBE_IDS minus the three Rust-only probes, in PROBE_IDS order. */
export const MODEL_PROBE_IDS: readonly ModelProbeId[] = PROBE_IDS.filter(
  (id): id is ModelProbeId => !RUST_PROBE_IDS.includes(id),
);

export const ACTION_IDS = [
  "act.disconnect_network",
  "act.block_incoming",
  "act.do_not_power_off",
  "act.note_what_you_saw",
  "act.do_not_wait",
  "act.stop_background_program",
  "act.review_background_programs",
  "act.turn_off_remote_access",
  "act.stop_guest_sharing",
  "act.turn_on_firewall",
  "act.turn_on_builtin_protection",
  "act.report",
  "act.change_passwords",
  "act.review_apple_account_devices",
  "act.turn_on_2fa",
  "act.scan_or_reinstall",
  "act.check_backup_before_restore",
  "act.update_now",
  "act.do_not_pay",
  "act.lockdown_mode",
  "act.reconnect_and_watch",
  "act.lessons_learned",
  "act.run_full_checkup",
  "act.get_help",
  "act.limit_airdrop",
  "act.stop_internet_sharing",
] as const;
export type ActionId = (typeof ACTION_IDS)[number];

/** WATCH_CATALOG's rows: the stop, the move aside and its put back (docs/design/DESIGN-MOVE-ASIDE.md). */
export const WATCH_ACTION_IDS = ["watch.stop_user_agent", "watch.move_aside_user_agent", "watch.put_back_user_agent"] as const;
export type WatchActionId = (typeof WATCH_ACTION_IDS)[number];

export type FishyKind = "persistence" | "listener" | "guard" | "remote" | "admin" | "dns" | "backup" | "app" | "shell" | "exposure";
export const FISHY_KINDS: readonly FishyKind[] = ["persistence", "listener", "guard", "remote", "admin", "dns", "backup", "app", "shell", "exposure"];

/** The kinds whose flips a person makes in System Settings, asked about before anything else. */
export type GatedKind = "guard" | "remote" | "admin" | "backup" | "exposure";

/** The closed words for an app bundle's signature; the fishy Details and rule 035 share them. */
export { SIGNATURE_WORDS };

/** Points for the top-item order; ties by SIGNAL_IDS order. */
export const SIGNAL_POINTS: Readonly<Record<Severity, number>> = { critical: 10, high: 6, medium: 3, low: 1, info: 0 };

/** The fishy kind each signal belongs to; null for the context-only signals that never make an item. */
export const SIGNAL_KIND: Readonly<Record<SignalId, FishyKind | null>> = {
  "sig.persistence_set": "persistence",
  "sig.persistence_new": "persistence",
  "sig.persistence_unsigned": "persistence",
  "sig.persistence_in_temp_or_hidden": "persistence",
  "sig.helper_tools_count": "persistence",
  "sig.login_items_count": "persistence",
  "sig.listener_set": "listener",
  "sig.listener_new_ports": "listener",
  "sig.established_count": null,
  "sig.remote_access_on": "remote",
  "sig.guest_share": "remote",
  "sig.share_count": "remote",
  "sig.firewall": "guard",
  "sig.gatekeeper": "guard",
  "sig.sip": "guard",
  "sig.boot_args_set": "guard",
  "sig.xprotect_present": "guard",
  "sig.xprotect_version": "guard",
  "sig.xprotect_remediator_version": "guard",
  "sig.xprotect_scans_enabled": "guard",
  "sig.admin_count": "admin",
  "sig.user_count": "admin",
  "sig.hidden_user_count": "admin",
  "sig.autologin": "admin",
  "sig.profiles_count": "persistence",
  "sig.mdm_enrolled": "persistence",
  "sig.managed_prefs_count": "persistence",
  "sig.sysext_count": "persistence",
  "sig.kext_count": "persistence",
  "sig.dns_manual": "dns",
  "sig.proxy_on": "dns",
  "sig.pac_url_set": "dns",
  "sig.resolvers": null,
  "sig.hosts_changed": "dns",
  "sig.authorized_keys_changed": "remote",
  "sig.sshd_config_changed": "remote",
  "sig.backup_auto": "backup",
  "sig.backup_destinations": "backup",
  "sig.backup_age_days": null,
  "sig.cron_lines": "persistence",
  "sig.at_jobs": "persistence",
  "sig.legacy_startup_count": "persistence",
  "sig.lockdown_mode": "guard",
  "sig.sudoers_d_count": "admin",
  "sig.pam_sudo_changed": "admin",
  "sig.remote_logins": "remote",
  "sig.load_avg": null,
  "sig.disk_free_pct": null,
  "sig.on_battery": null,
  "sig.pending_updates": null,
  "sig.broad_extension_count": null,
  "sig.shell_startup_changed": "shell",
  "sig.system_shell_files_count": "shell",
  "sig.paths_d_changed": "shell",
  "sig.path_dir_writable_count": "shell",
  "sig.app_set": "app",
  "sig.app_new_unquarantined": null,
  "sig.app_new_unsigned": "app",
  "sig.library_apps_count": null,
  "sig.airdrop_everyone": "exposure",
  "sig.internet_sharing_on": "exposure",
  "sig.launch_label_masquerade": "persistence",
  "sig.launch_label_masquerade_unsigned": "persistence",
  "sig.login_hook_set": "persistence",
  "sig.dyld_insert_set": "persistence",
  "sig.authenticated_root": "guard",
  "sig.pam_auth_changed": "admin",
};

export interface WatchSignal {
  readonly signalId: SignalId;
  /** Digest kinds carry only the Change; a reading without a value carries its Change too. */
  readonly value: boolean | number | Change;
  /** Never for digest kinds. */
  readonly previous: boolean | number | null;
  readonly severity: Severity;
  readonly change: Change;
  readonly minutesSinceChange: number | null;
  readonly freshness: Freshness;
  /** "This is fine, I know it" or "Yes, that was me" is set. */
  readonly acknowledged: boolean;
  /** A person-made flip awaiting "Did you just change this?". */
  readonly gated: boolean;
}

export type RuleChange = "none" | "appeared" | "fixed" | "unreadable";

export interface WatchRule {
  readonly ruleId: RuleId;
  readonly status: RuleStatus;
  readonly severity: Severity;
  readonly change: RuleChange;
  readonly minutesSinceChange: number | null;
}

export interface WatchCycle {
  readonly index: number;
  readonly minutesSinceFullCheck: number;
  readonly minutesSinceLastChange: number | null;
  readonly probesLeft: number;
}

export interface WatchRecent {
  readonly signalId: SignalId;
  readonly change: Change;
  readonly minutesAgo: number;
}

export interface WatchLastVerdict {
  readonly rating: Rating;
  readonly minutesAgo: number;
}

/** The only document the model receives for the watch task. */
export interface WatchContext {
  readonly schemaVersion: 1;
  readonly os: Os;
  /** Regex-validated. */
  readonly osVersion: string;
  readonly profile: ExplainerProfile;
  readonly cycle: WatchCycle;
  /** Code-computed; the model may not go below. */
  readonly floor: Rating;
  /** Code-computed; the model may not go above. */
  readonly ceiling: Rating;
  /** At most 64 rows, unique ruleId, no evidence. */
  readonly rules: readonly WatchRule[];
  readonly signals: readonly WatchSignal[];
  /** The last 20 changes. */
  readonly recent: readonly WatchRecent[];
  readonly probesAvailable: readonly ModelProbeId[];
  readonly actionsAvailable: readonly ActionId[];
  readonly lastVerdict: WatchLastVerdict | null;
}

export interface WatchVerdict {
  readonly rating: Rating;
  /** <= 120 chars; the window line. */
  readonly ratingReason: string;
  /** <= 6. */
  readonly basedOn: readonly SignalId[];
  /** <= 3. */
  readonly probes: readonly { readonly probeId: ModelProbeId; readonly reason: string }[];
  /** <= 3. */
  readonly actions: readonly { readonly actionId: ActionId; readonly sentence: string }[];
}

export const WATCH_LIMITS = {
  maxPromptChars: 12000,
  /** The serialised 67-signal context with 64 rules and 20 recent entries stays under this; a core test pins it. */
  maxContextChars: 22000,
  maxOutputTokens: 1200,
  /** ratingReason: the window line, never cut. */
  maxReasonChars: 120,
  /** probes[].reason and actions[].sentence. */
  maxSentenceChars: 300,
  /** A question typed in the watch window, after trimming. */
  maxQuestionChars: 500,
  maxBasedOn: 6,
  maxProbes: 3,
  maxActions: 3,
  maxRecent: 20,
  maxRules: 64,
} as const;

export type WatchInterval = 15 | 60 | 240;
export const WATCH_INTERVALS: readonly WatchInterval[] = [15, 60, 240];

/** `watch` is the chat with the watch card for the current rating: where both banners and the window's look and act primaries land. */
export type WatchOpenScreen = "home" | "noticed" | "settings_watch" | "chat" | "connect" | "coverage" | "week" | "watch" | "protection";
export const WATCH_OPEN_SCREENS: readonly WatchOpenScreen[] = ["home", "noticed", "settings_watch", "chat", "connect", "coverage", "week", "watch", "protection"];

/** Which banner Rust sent: act now as before, or the one quiet "something to look at" a day. */
export type WatchNotificationGrade = "act" | "look";
export const WATCH_NOTIFICATION_GRADES: readonly WatchNotificationGrade[] = ["act", "look"];

/** The `watch:notified` payload: the signal and the grade, never the body. */
export interface WatchNotifiedEvent {
  readonly signalId: SignalId;
  readonly grade: WatchNotificationGrade;
}

/** What the small window hands the main one: the screen, and with "chat" the person's own question as a draft. */
export interface WatchOpenEvent {
  readonly screen: WatchOpenScreen;
  readonly question?: string;
}

export type WatchModelProvider = "apple" | "chatgpt" | "claude_plan" | "local" | "local_admin" | "local_server";

/**
 * What the webview tells Rust about the AI layer. `enabled` means a consumer provider is chosen
 * and the switch is on, not that anything is connected; `provider` null lets Rust pick a connected one.
 */
export interface WatchAi {
  readonly enabled: boolean;
  readonly provider: WatchModelProvider | null;
}

/** The reasons a watch probe can report: the collector's nine, the socket table an unsigned build cannot read, and Spotlight indexing off. */
export type WatchUnavailableReason = UnavailableReason | "unsigned_build" | "spotlight_off";
export const WATCH_UNAVAILABLE_REASONS: readonly WatchUnavailableReason[] = [...UNAVAILABLE_REASONS, "unsigned_build", "spotlight_off"];

/** A report id as the window may carry it; a failing id drops the whole field. */
export const WATCH_REPORT_ID = /^[A-Za-z0-9._-]{1,64}$/;

export const NEXT_KINDS = ["fix", "show", "details"] as const;
export type WatchNextKind = (typeof NEXT_KINDS)[number];

export const WATCH_GRADES: readonly Grade[] = ["good", "fair", "poor", "at_risk"];

/** The judge's line the window may show; Rust owns its currency and never persists it. */
export interface WatchJudge {
  readonly provider: WatchModelProvider;
  readonly at: string;
  readonly rating: Rating;
  /** 1 to 120 characters; passed safeWindowSentence before publication. */
  readonly reason: string;
}

/** How many rules appeared in the last check-up; kept until report.reportId changes. */
export interface WatchRulesSince {
  readonly reportId: string;
  readonly appeared: number;
}

/** The last check-up as the window shows it: the score and the grade word, never the grade sentence. */
export interface WatchReport {
  readonly reportId: string;
  readonly scannedAt: string;
  readonly score: number | null;
  readonly grade: Grade | null;
}

/** The plan's "Do this next", pushed by the main webview. */
export interface WatchNext {
  readonly reportId: string;
  readonly ruleId: RuleId;
  readonly kind: WatchNextKind;
}

export interface WatchItem {
  readonly signalId: SignalId;
  readonly kind: FishyKind;
  readonly severity: Severity;
  readonly points: number;
  readonly change: Change;
  readonly changedAt: string | null;
  readonly gated: boolean;
  readonly snoozedUntil: string | null;
  readonly hasStartupEntry: boolean;
  readonly isListener: boolean;
  readonly actionIds: readonly ActionId[];
  readonly modelSentence: string | null;
  readonly modelProvider: WatchModelProvider | null;
}

export interface UnavailableProbe {
  readonly probeId: ProbeId;
  readonly reason: WatchUnavailableReason;
}

export interface WatchState {
  /** The person's switch. */
  readonly enabled: boolean;
  /** The product gate the webview last reported for optional model features. */
  readonly licensed: boolean;
  /** A matching LaunchAgent was found, independent of macOS login authorization. */
  readonly loginItemConfigured?: boolean | null;
  readonly loginAuthorization?: "allowed" | "requires_approval" | "unregistered" | null;
  readonly startupWatchRoots?: number;
  readonly firstRun: boolean;
  /** True from a `--watch` login launch until the main window is first shown; the launch check-up waits for it. */
  readonly hiddenLaunch: boolean;
  readonly rating: Rating;
  readonly since: string | null;
  readonly lastCheckAt: string | null;
  readonly checking: boolean;
  readonly cycleIndex: number;
  readonly everyMinutes: WatchInterval;
  readonly notify: boolean;
  readonly pausedUntil: string | null;
  readonly closeWatchUntil: string | null;
  readonly unavailable: readonly UnavailableProbe[];
  readonly gated: readonly SignalId[];
  /**
   * Sorted by points desc then SIGNAL_IDS order; the first is the top item. Only kinded signals
   * (SIGNAL_KIND != null) with change != same and not acknowledged appear.
   */
  readonly items: readonly WatchItem[];
  /** Written by the loop at the top of each wait; null before the first pass. */
  readonly nextCheckAt: string | null;
  /** baseline.last_change_at. */
  readonly lastChangeAt: string | null;
  /** watch-settings.json ai; provider null means auto-pick. */
  readonly ai: WatchAi;
  /** The judge's line for this rating, or null; drawn only when judge.rating equals rating. */
  readonly judge: WatchJudge | null;
  /** Today's real changes: the daily row's count, which the daily line reads too. Host conditions never count. */
  readonly recentCount: number;
  /** Kept until report.reportId changes. */
  readonly rulesSince: WatchRulesSince | null;
  /** From last-report.json, read each cycle. */
  readonly report: WatchReport | null;
  /** Pushed by the main webview. */
  readonly next: WatchNext | null;
}

export type WatchDetailsScope = "user_agent" | "system_agent" | "system_daemon";

export interface WatchDetailsItem {
  readonly signalId: SignalId;
  readonly plistPath?: string;
  readonly label?: string;
  readonly programPath?: string;
  readonly scope?: WatchDetailsScope;
  readonly port?: number;
  readonly processName?: string;
  /** shell kind: the stat'd file that changed. */
  readonly filePath?: string;
  /** app kind: what codesign said about the bundle. */
  readonly signature?: SignatureWord;
  /** Native signature verification identified an installed security component. Local details only. */
  readonly securityProduct?: string;
  /** Findings attributed to this exact native object, rather than another item in its listing. */
  readonly relatedSignalIds?: readonly SignalId[];
}

/** The one document that carries machine text. Never an adapter argument, never persisted. */
export interface WatchDetails {
  readonly items: readonly WatchDetailsItem[];
  readonly wifiAvailable: boolean;
}

export interface WatchPlan {
  readonly planId: string;
  readonly actionId: WatchActionId;
  readonly lines: readonly FixPlanLine[];
  readonly reversible: string | null;
  /** ISO 8601. Five minutes after preview. */
  readonly expiresAt: string;
}

/** One start-up file the move aside put in Talos's folder. Machine text, like Details: never persisted, never sent to a model. */
export interface MovedAsideItem {
  /** Where the file sat before the move; put back takes it as `{ kind: "plist", path: original }`. */
  readonly original: string;
  /** The file name. */
  readonly name: string;
  /** ISO 8601, when it was moved. */
  readonly movedAt: string;
}

/** localStorage["talos.watch"]. Keys validated against SIGNAL_IDS and ACTION_IDS; ids and dates only. */
export interface WatchMemory {
  readonly version: 1;
  readonly snoozedSignals: Readonly<Record<string, string>>;
  readonly normalForMe: Readonly<Record<string, string>>;
  readonly acknowledgeCount: Readonly<Record<string, number>>;
  readonly actionNotNow: Readonly<Record<string, string>>;
  readonly fishyRanAt: string | null;
  readonly notifiedItems: Readonly<Record<string, string>>;
  /** The one record that macOS's notification permission has been asked for; written by the controller's requestNotifyPermission on success. */
  readonly notifyAskedAt: string | null;
}

/* DESIGN-AGENT section 4, watch side: the investigation round, the closer watch and the activity event. */

export type WatchActivityStatus = "running" | "done" | "failed";
export const WATCH_ACTIVITY_STATUSES: readonly WatchActivityStatus[] = ["running", "done", "failed"];

/** Structurally the same as activity/types ProbeOutcomeWord; a second name so the two modules export without a clash. */
export type WatchProbeOutcome = "same" | "changed" | "unavailable";
export const WATCH_PROBE_OUTCOMES: readonly WatchProbeOutcome[] = ["same", "changed", "unavailable"];

/** Why a round ran the code's probe set instead of the judge's; on the last emit of a round only. */
export type WatchRoundReason = "cap_reached" | "ai_off" | "limit_reached" | "no_provider";
export const WATCH_ROUND_REASONS: readonly WatchRoundReason[] = ["cap_reached", "ai_off", "limit_reached", "no_provider"];

export type InvestigateRefusal = "watch_off" | "no_item" | "busy";
export const INVESTIGATE_REFUSALS: readonly InvestigateRefusal[] = ["watch_off", "no_item", "busy"];

export type CloseWatchMinutes = 60 | 1440;
export const CLOSE_WATCH_MINUTES: readonly [60, 1440] = [60, 1440];

/**
 * One `watch:activity` payload (Rust sends it to the main window only). One `running` and one
 * terminal emit per probe, rows sequential. Ids, enums and timestamps only, plus the judge's
 * validated `reason` on model-chosen rows.
 */
export interface WatchActivityEvent {
  /** /^[a-z0-9-]{1,64}$/; Rust: 12 lowercase hex, demo: "demo-round-N". */
  readonly roundId: string;
  readonly probeId: ProbeId;
  readonly status: WatchActivityStatus;
  /** ISO, the running emit's time, repeated on the terminal emit. */
  readonly startedAt: string;
  /** Terminal emits only. */
  readonly endedAt?: string;
  /** Terminal emits only: "unavailable" with "failed", "same" or "changed" with "done". */
  readonly outcome?: WatchProbeOutcome;
  /** The judge's probes[].reason after safe_sentence, model-chosen rows only, at most WATCH_LIMITS.maxSentenceChars. */
  readonly reason?: string;
  /** On the last emit of a round only; absent when the judge answered, was rejected or failed on transport. */
  readonly roundReason?: WatchRoundReason;
}

/** What `watch_investigate` answers at once; the rows follow by `watch:activity` when the loop reaches the round. */
export interface InvestigateAck {
  readonly roundId: string;
  readonly queued: boolean;
  readonly reason: InvestigateRefusal | null;
}

/**
 * Implemented by the desktop app over Tauri commands. The `limited` adapter used by the watch
 * window implements only status, checkNow, pause and openMain; every other method rejects
 * with "forbidden_window".
 */
/** Identifies the completed local check reviewed by the user. */
export interface WatchObservation {
  readonly cycleIndex: number;
  readonly checkedAt: string;
}

export interface WatchPort {
  status(): Promise<WatchState>;
  checkNow(): Promise<void>;
  pause(minutes: 60): Promise<void>;
  setEnabled(enabled: boolean): Promise<void>;
  setInterval(minutes: WatchInterval): Promise<void>;
  /** Records the flag only; never prompts. */
  setNotify(enabled: boolean): Promise<void>;
  /** The only path to macOS's permission alert. */
  requestNotifyPermission(): Promise<void>;
  /**
   * The Rust copy of the profile for WatchContext, plus the AI switch and provider choice when known;
   * Rust auto-picks a connected provider without `ai`. `licensed` is the product gate the webview
   * reports; Rust runs the watch only when enabled and licensed and never verifies a key.
   * `accepted`: the rule ids the person chose to leave alone; ids only; Rust stores them and does not read them.
   * `next`: the plan's "Do this next"; undefined leaves Rust's stored row alone, null clears it.
   */
  setProfile(profile: ExplainerProfile, ai: WatchAi | undefined, licensed: boolean, accepted?: readonly RuleId[], next?: WatchNext | null): Promise<void>;
  acknowledge(signalId: SignalId, observation?: WatchObservation): Promise<void>;
  answerGate(signalId: SignalId, mine: boolean): Promise<void>;
  snooze(signalId: SignalId): Promise<void>;
  context(): Promise<WatchContext>;
  details(observation?: WatchObservation, signalId?: SignalId): Promise<WatchDetails>;
  /**
   * Opens the main window on a screen. `question` is accepted with "chat" only: the person's own
   * words, trimmed, at most 500 characters, control characters refused; it lands as a composer draft.
   */
  openMain(screen: WatchOpenScreen, question?: string): Promise<void>;
  openSource(actionId: ActionId): Promise<void>;
  actionPreview(actionId: WatchActionId, choice: FixChoice): Promise<WatchPlan>;
  actionApply(planId: string, options?: FixApplyOptions): Promise<FixOutcome>;
  /** What the move aside put in Talos's folder, newest first. Needs neither the watch nor a licence. */
  movedAside(): Promise<readonly MovedAsideItem[]>;
  onState(listener: (state: WatchState) => void): () => void;
  onNotified(listener: (event: WatchNotifiedEvent) => void): () => void;
  onOpen(listener: (event: WatchOpenEvent) => void): () => void;
  /** A hidden main window was shown; `home` for a plain open (Dock, second launch). The launch check-up runs on it. */
  onShown(listener: (event: WatchOpenEvent) => void): () => void;
  /**
   * The `watch:activity` rows of an investigation round, main window only; a malformed payload is
   * dropped. The `running` emit marks the row opening, not a probe spawn: a probe the cycle's sweep
   * just read is not re-run, and its word is this cycle's compare over the merged observations.
   * No-op when limited.
   */
  onActivity(listener: (e: WatchActivityEvent) => void): () => void;
  /**
   * Queues one investigation round for a watch item. Rust refuses with `watch_off` (the watch is off
   * or unlicensed), `no_item` (no item carries the id, or its investigation set is empty: the item
   * is on screen but no model-choosable probe owns the signal, as for sig.login_items_count,
   * sig.authorized_keys_changed and sig.sshd_config_changed), or `busy` (a scan or fix in flight,
   * the watch paused, another signal's round pending, or the same signal investigated within 60 s).
   * A round already pending for the same signal answers its own id with `queued: true`. Refusals
   * carry a fresh id and `queued: false`.
   * The adapter refuses an id outside SIGNAL_IDS with "invalid_input" before invoking.
   */
  investigate(signalId: SignalId): Promise<InvestigateAck>;
  /** Checks every 15 minutes until max(existing, now + minutes); 60 or 1440 only, "invalid_input" otherwise. An inactive watch is a no-op. */
  closeWatch(minutes: CloseWatchMinutes): Promise<void>;
}
