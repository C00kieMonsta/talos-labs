import type { RuleId, RuleStatus } from "../domain/finding";
import type { SectionKey, UnavailableReason } from "../domain/system-state";
import type { ExplainerFailure, ExplainerId } from "../ports/explainer-port";
import type { BatchItemStatus, FixError } from "../ports/fix-port";
import type {
  FishyKind,
  ProbeId,
  Rating,
  SignalId,
  WatchActionId,
  WatchInterval,
  WatchModelProvider,
  WatchOpenScreen,
  WatchProbeOutcome,
  WatchRoundReason,
  WatchUnavailableReason,
} from "../ports/watch-port";

/**
 * The journal (docs/design/DESIGN-JOURNAL.md sections 2 and 4). Rust owns the file and stamps `v` and
 * `at` on every line; these are the typed mirrors of its `JournalEvent` variants, the limits both
 * sides pin through `fixtures/journal-cases.json`, and the two derived documents. Every string on
 * a line is a closed word, an id from a closed list, a catalogue rule id, a round id, a day key or
 * a timestamp; no field can hold a path, a label, a question or a model sentence.
 */

/** The file caps are Rust's constants in `src-tauri/src/journal.rs`; the scope caps are core's. */
export const JOURNAL_LIMITS = {
  maxLines: 2000,
  maxBytes: 1_048_576,
  maxLineBytes: 4096,
  webviewMaxLineBytes: 2048,
  webviewLinesPerMinute: 60,
  webviewBytesPerMinute: 65_536,
  keepLines: 1500,
  keepBytes: 786_432,
  maxIdList: 64,
  recheckCoalesceSeconds: 60,
  scopeWireMaxBytes: 65_536,
  fixWindowDays: 30,
  watchWindowDays: 30,
  verifyWindowMinutes: 10,
  maxModelScopeChars: 3000,
  maxModelFixes: 20,
  maxModelCallRows: 12,
  maxModelListIds: 8,
} as const;

export const JOURNAL_KINDS = [
  "app_opened",
  "checkup_started",
  "checkup_finished",
  "section_rechecked",
  "fix_previewed",
  "batch_previewed",
  "fix_applied",
  "batch_applied",
  "watch_cycle",
  "watch_investigation",
  "probe_reread",
  "watch_signal",
  "watch_control",
  "watch_settings",
  "security_activity",
  "notification_shown",
  "permission_checked",
  "permission_asked",
  "model_call",
  "day_started",
  "export_made",
  "journal_cleared",
  "report_saved",
  "rule_action",
] as const;
export type JournalKind = (typeof JOURNAL_KINDS)[number];

/** The three kinds the webview may append through `journal_append`. */
export const WEBVIEW_JOURNAL_KINDS = ["report_saved", "rule_action", "model_call"] as const;
export type WebviewJournalKind = (typeof WEBVIEW_JOURNAL_KINDS)[number];

/* The closed words of section 2, one list per field. */

export const OPEN_HOWS = ["launch", "tray_menu", "notification", "watch_window", "reopen", "second_instance"] as const;
export type OpenHow = (typeof OPEN_HOWS)[number];

export const FIX_TABLES = ["fix", "watch"] as const;
export type FixTable = (typeof FIX_TABLES)[number];

export const FIX_BACKENDS = ["authorization", "osascript", "user"] as const;
export type FixBackend = (typeof FIX_BACKENDS)[number];

export const APPLY_OUTCOMES = ["ok", "failed"] as const;
export type ApplyOutcome = (typeof APPLY_OUTCOMES)[number];

/** The admin engine's exit, word for word; the osascript backend always writes `unknown`. */
export const EXIT_WORDS = ["zero", "nonzero", "signal", "pending", "unknown"] as const;
export type ExitWord = (typeof EXIT_WORDS)[number];

/** `exitCode` and `exitSignal` are a u8 in Rust; `waitpid` gives 0 to 255. */
export const EXIT_NUMBER_MAX = 255;

export const BATCH_ITEM_STATUSES: readonly BatchItemStatus[] = ["done", "failed", "not_run"];

export const CYCLE_TRIGGERS = ["timer", "manual", "full_check", "investigation"] as const;
export type CycleTrigger = (typeof CYCLE_TRIGGERS)[number];

export const JUDGE_WORDS = ["not_called", "answered", "rejected", "failed", "limit"] as const;
export type JudgeWord = (typeof JUDGE_WORDS)[number];

export const SIGNAL_ACTIONS = ["acknowledged", "that_was_me", "not_mine", "snoozed"] as const;
export type SignalAction = (typeof SIGNAL_ACTIONS)[number];

export const CONTROL_ACTIONS = ["paused", "check_now", "closer_hour", "closer_day", "full_check_requested"] as const;
export type ControlAction = (typeof CONTROL_ACTIONS)[number];

export const FULL_DISK_WORDS = ["granted", "denied", "unknown"] as const;
export type FullDiskWord = (typeof FULL_DISK_WORDS)[number];

export const AUTOMATION_WORDS = ["granted", "denied", "not_determined", "unknown"] as const;
export type AutomationWord = (typeof AUTOMATION_WORDS)[number];

export const PERMISSION_ASKS = ["notifications"] as const;
export type PermissionAsk = (typeof PERMISSION_ASKS)[number];

/** Which banner went out: act now, or the one quiet "something to look at" a day. Lines written before the word existed read as act. */
export const NOTIFICATION_GRADES = ["act", "look"] as const;
export type NotificationGrade = (typeof NOTIFICATION_GRADES)[number];

export const SECURITY_ACTIVITIES = ["scan_completed", "detection_recorded", "item_moved_aside", "item_restored", "process_response_recorded", "software_check_completed", "software_update_recorded", "software_research_completed"] as const;
export type SecurityActivityKind = (typeof SECURITY_ACTIVITIES)[number];
export const SECURITY_ACTIVITY_SOURCES = ["file_scan", "file_monitor", "software_inventory", "software_update", "advisory_research"] as const;
export type SecurityActivitySource = (typeof SECURITY_ACTIVITY_SOURCES)[number];
export const SECURITY_ACTIVITY_OUTCOMES = ["completed", "detected", "succeeded", "failed", "partial", "cancelled"] as const;
export type SecurityActivityOutcome = (typeof SECURITY_ACTIVITY_OUTCOMES)[number];
export const SECURITY_ACTIVITY_SCOPES = ["downloads", "applications", "startup", "system"] as const;
export type SecurityActivityScope = (typeof SECURITY_ACTIVITY_SCOPES)[number];

export const MODEL_TASKS = ["watch", "explain", "prioritise", "ask", "chat", "checkup", "email_review", "security_briefing"] as const;
export type ModelTask = (typeof MODEL_TASKS)[number];

/** Every task but `watch`, which only Rust's loop may write. */
export const WEBVIEW_MODEL_TASKS = ["explain", "prioritise", "ask", "chat", "checkup", "email_review", "security_briefing"] as const;
export type WebviewModelTask = (typeof WEBVIEW_MODEL_TASKS)[number];

export const CALL_MOMENTS = ["plan", "end", "daily"] as const;
export type CallMoment = (typeof CALL_MOMENTS)[number];

/** The providers the watch's loop can name on a cycle or a settings line. */
export const WATCH_MODEL_PROVIDERS: readonly WatchModelProvider[] = ["apple", "chatgpt", "claude_plan", "local", "local_admin", "local_server"];

/** `ExplainerId` minus `none`. */
export type ExplainerProvider = Exclude<ExplainerId, "none">;
export const EXPLAINER_PROVIDERS: readonly ExplainerProvider[] = ["apple", "chatgpt", "claude_plan", "claude", "ollama", "local", "local_admin", "local_server"];

export const STARTED_BY_WORDS = ["app", "person"] as const;
export type StartedBy = (typeof STARTED_BY_WORDS)[number];

/** `ok`, the watch's mapped words and every `ExplainerFailure` word. */
export type CallOutcome = "ok" | ExplainerFailure;
export const CALL_OUTCOMES: readonly CallOutcome[] = [
  "ok",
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

/** Which check a rejected watch answer failed; Rust `RejectReason`, never model text. */
export const REJECT_REASONS = [
  "shape",
  "rating",
  "over_cap",
  "based_on_unknown",
  "based_on_not_offered",
  "based_on_repeated",
  "probe_unknown",
  "probe_not_offered",
  "probe_repeated",
  "action_unknown",
  "action_not_offered",
  "action_repeated",
] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

export const EXPORT_WHATS = ["log", "writeup"] as const;
export type ExportWhat = (typeof EXPORT_WHATS)[number];

export const EXPORT_OUTCOMES = ["saved", "cancelled", "failed"] as const;
export type ExportOutcome = (typeof EXPORT_OUTCOMES)[number];

export const REPORT_WHYS = ["landing", "recheck", "fix", "batch"] as const;
export type ReportWhy = (typeof REPORT_WHYS)[number];

export const RULE_ACTION_WORDS = ["snoozed", "accepted", "unaccepted", "reminder"] as const;
export type RuleActionWord = (typeof RULE_ACTION_WORDS)[number];

export const JOURNAL_FIX_ERRORS: readonly FixError[] = [
  "cancelled",
  "wrong_password",
  "command_failed",
  "timeout",
  "plan_expired",
  "precondition_changed",
  "not_in_catalog",
  "invalid_choice",
  "invalid_input",
  "busy",
];

export const JOURNAL_RULE_STATUSES: readonly RuleStatus[] = ["pass", "fail", "review", "unknown", "not_applicable"];

/** A catalogue rule id or a watch action id; a watch action id is valid on fix lines only. */
export type FixId = RuleId | WatchActionId;

/* The event payloads, one per kind, field names as Rust serialises them. */

export interface AppOpenedEvent {
  readonly kind: "app_opened";
  readonly how: OpenHow;
  readonly screen?: WatchOpenScreen;
  readonly hidden: boolean;
}

export interface CheckupStartedEvent {
  readonly kind: "checkup_started";
  readonly full: boolean;
}

export interface JournalSectionRow {
  readonly key: SectionKey;
  readonly ok: boolean;
  readonly reason?: UnavailableReason;
}

export interface CheckupFinishedEvent {
  readonly kind: "checkup_finished";
  readonly durationMs: number;
  readonly cancelled: boolean;
  readonly sections: readonly JournalSectionRow[];
}

export interface SectionRecheckedEvent {
  readonly kind: "section_rechecked";
  readonly key: SectionKey;
  readonly ok: boolean;
  readonly reason?: UnavailableReason;
  readonly durationMs: number;
  /** Rechecks of this key within a minute that this one line stands for. */
  readonly polls: number;
  readonly carried: boolean;
}

export interface FixPreviewedEvent {
  readonly kind: "fix_previewed";
  readonly id: FixId;
  readonly table: FixTable;
  readonly result: "ok" | FixError;
  readonly admin: boolean;
  readonly steps: number;
}

export interface JournalExcluded {
  readonly id: FixId;
  readonly error: FixError;
}

export interface BatchPreviewedEvent {
  readonly kind: "batch_previewed";
  readonly ids: readonly FixId[];
  readonly excluded: readonly JournalExcluded[];
  readonly admin: number;
}

export interface FixAppliedEvent {
  readonly kind: "fix_applied";
  readonly id: FixId;
  readonly table: FixTable;
  readonly admin: boolean;
  readonly backend: FixBackend;
  readonly outcome: ApplyOutcome;
  readonly error?: FixError;
  readonly step?: number;
  readonly exit?: ExitWord;
  /** Beside exit zero or nonzero; lines written before it existed lack it. */
  readonly exitCode?: number;
  /** Beside exit signal; lines written before it existed lack it. */
  readonly exitSignal?: number;
  readonly durationMs: number;
}

export interface JournalBatchItem {
  readonly id: FixId;
  readonly status: BatchItemStatus;
  readonly error?: FixError;
  readonly step?: number;
  readonly exit?: ExitWord;
  readonly exitCode?: number;
  readonly exitSignal?: number;
}

export interface BatchAppliedEvent {
  readonly kind: "batch_applied";
  readonly items: readonly JournalBatchItem[];
  readonly error?: FixError;
  /** How many items needed the administrator dialog. */
  readonly admin: number;
  readonly backend: FixBackend;
  readonly durationMs: number;
}

export interface JournalUnavailableProbe {
  readonly id: ProbeId;
  readonly reason: WatchUnavailableReason;
}

export interface JournalDerivedProbe {
  readonly id: ProbeId;
  readonly outcome: WatchProbeOutcome;
}

/** Every probe of one sweep by what it saw; a line stands alone, so this is never a diff. */
export interface JournalCycleProbes {
  readonly same: readonly ProbeId[];
  readonly changed: readonly ProbeId[];
  readonly unavailable: readonly JournalUnavailableProbe[];
  readonly skipped: readonly ProbeId[];
  readonly derived: readonly JournalDerivedProbe[];
}

export interface WatchCycleEvent {
  readonly kind: "watch_cycle";
  readonly index: number;
  readonly trigger: CycleTrigger;
  readonly durationMs: number;
  readonly probes: JournalCycleProbes;
  readonly signalsChanged: number;
  readonly rating: Rating;
  readonly floor: Rating;
  readonly ceiling: Rating;
  readonly judge: JudgeWord;
  readonly provider?: WatchModelProvider;
  readonly notified: boolean;
}

export interface WatchInvestigationEvent {
  readonly kind: "watch_investigation";
  readonly roundId: string;
  readonly signalId: SignalId;
  readonly reason?: WatchRoundReason;
  readonly judge: JudgeWord;
  readonly modelChosen: readonly ProbeId[];
  readonly appChosen: readonly ProbeId[];
  readonly rating: Rating;
}

export interface ProbeRereadEvent {
  readonly kind: "probe_reread";
  readonly probeId: ProbeId;
  /** The index of the cycle that judged it. */
  readonly cycle: number;
  readonly outcome: WatchProbeOutcome;
}

export interface WatchSignalEvent {
  readonly kind: "watch_signal";
  readonly signalId: SignalId;
  readonly action: SignalAction;
}

export interface WatchControlEvent {
  readonly kind: "watch_control";
  readonly action: ControlAction;
  readonly minutes?: number;
}

export interface JournalWatchAi {
  readonly enabled: boolean;
  readonly provider?: WatchModelProvider;
}

export interface WatchSettingsEvent {
  readonly kind: "watch_settings";
  readonly enabled: boolean;
  readonly everyMinutes: WatchInterval;
  readonly notify: boolean;
  readonly licensed: boolean;
  readonly ai: JournalWatchAi;
}

/** Closed local security activity. Never contains a path, name, hash, or model text. */
export interface SecurityActivityEvent {
  readonly kind: "security_activity";
  readonly activity: SecurityActivityKind;
  readonly source: SecurityActivitySource;
  readonly outcome: SecurityActivityOutcome;
  readonly scope?: SecurityActivityScope;
  readonly itemsChecked?: number;
  readonly detections?: number;
  readonly skipped?: number;
  readonly subjectId?: string;
  readonly testFile?: boolean;
}

export interface NotificationShownEvent {
  readonly kind: "notification_shown";
  readonly signalId: SignalId;
  readonly fishyKind: FishyKind;
  readonly delivered: boolean;
  readonly grade: NotificationGrade;
}

export interface PermissionCheckedEvent {
  readonly kind: "permission_checked";
  readonly fullDiskAccess: FullDiskWord;
  readonly automation: AutomationWord;
  readonly bundled: boolean;
}

export interface PermissionAskedEvent {
  readonly kind: "permission_asked";
  readonly which: PermissionAsk;
}

export interface ModelCallEvent {
  readonly kind: "model_call";
  readonly task: ModelTask;
  /** The checkup task only. */
  readonly moment?: CallMoment;
  readonly provider: ExplainerProvider;
  readonly startedBy: StartedBy;
  readonly outcome: CallOutcome;
  /** Beside `rejected_output` on a watch call only. */
  readonly reason?: RejectReason;
  readonly durationMs: number;
}

/** The webview's model call: every task but `watch`. */
export interface WebviewModelCallEvent {
  readonly kind: "model_call";
  readonly task: WebviewModelTask;
  readonly moment?: CallMoment;
  readonly provider: ExplainerProvider;
  readonly startedBy: StartedBy;
  readonly outcome: CallOutcome;
  readonly durationMs: number;
}

export interface DayStartedEvent {
  readonly kind: "day_started";
  /** YYYY-MM-DD, local. */
  readonly date: string;
}

export interface ExportMadeEvent {
  readonly kind: "export_made";
  readonly what: ExportWhat;
  readonly outcome: ExportOutcome;
  readonly bytes: number;
}

export interface JournalClearedEvent {
  readonly kind: "journal_cleared";
}

export interface JournalRuleRow {
  readonly ruleId: RuleId;
  readonly status: RuleStatus;
}

export interface ReportSavedEvent {
  readonly kind: "report_saved";
  readonly why: ReportWhy;
  readonly score: number | null;
  readonly counts: Readonly<Record<RuleStatus, number>>;
  readonly rules: readonly JournalRuleRow[];
  readonly fixed: readonly RuleId[];
  readonly appeared: readonly RuleId[];
}

export interface RuleActionEvent {
  readonly kind: "rule_action";
  readonly ruleId: RuleId;
  readonly action: RuleActionWord;
  readonly days?: number;
}

/** Every kind of line, tagged by `kind`, before Rust's stamp. */
export type JournalEvent =
  | AppOpenedEvent
  | CheckupStartedEvent
  | CheckupFinishedEvent
  | SectionRecheckedEvent
  | FixPreviewedEvent
  | BatchPreviewedEvent
  | FixAppliedEvent
  | BatchAppliedEvent
  | WatchCycleEvent
  | WatchInvestigationEvent
  | ProbeRereadEvent
  | WatchSignalEvent
  | WatchControlEvent
  | WatchSettingsEvent
  | SecurityActivityEvent
  | NotificationShownEvent
  | PermissionCheckedEvent
  | PermissionAskedEvent
  | ModelCallEvent
  | DayStartedEvent
  | ExportMadeEvent
  | JournalClearedEvent
  | ReportSavedEvent
  | RuleActionEvent;

/** What `JournalPort.append` takes: the three webview kinds, never `v` or `at`. */
export type WebviewJournalEvent = ReportSavedEvent | RuleActionEvent | WebviewModelCallEvent;

/** Rust's stamp on every line. */
export interface JournalStamp {
  readonly v: 1;
  /** RFC 3339 UTC with milliseconds, fixed width, so string order is time order. */
  readonly at: string;
}

type Stamped<E> = E extends unknown ? E & JournalStamp : never;

/** One line as stored, a discriminated union by `kind`. */
export type JournalEntry = Stamped<JournalEvent>;

export type JournalEntryOf<K extends JournalKind> = Extract<JournalEntry, { readonly kind: K }>;

/** What `journal_read` returns: the typed entries plus the file's raw line and byte counts. */
export interface JournalPage {
  readonly entries: readonly JournalEntry[];
  readonly lines: number;
  readonly bytes: number;
}

/* The scope document (section 4), the one view every consumer reads; Rust's ScopeWire mirrors it field for field. */

export const SCOPE_FRESHNESS_WORDS = ["fresh", "stale", "unavailable", "never"] as const;
export type ScopeFreshness = (typeof SCOPE_FRESHNESS_WORDS)[number];

export const PROBE_SCOPE_OUTCOMES = ["same", "changed", "unavailable", "never"] as const;
export type ProbeScopeOutcome = (typeof PROBE_SCOPE_OUTCOMES)[number];

export const FIX_SCOPE_OUTCOMES = ["fixed", "did_not_change", "could_not_check", "unverified", "failed", "cancelled", "not_run"] as const;
export type FixScopeOutcome = (typeof FIX_SCOPE_OUTCOMES)[number];

/** The keys of `COVERAGE.gaps` (DESIGN-THREATS-V2 section 4a). */
export const SCOPE_GAPS = ["sockets", "browsers", "btm", "realtime", "privacy"] as const;
export type ScopeGap = (typeof SCOPE_GAPS)[number];

export interface ScopeWindow {
  /** The oldest line's `at`, null for an empty journal. */
  readonly from: string | null;
  readonly to: string;
  /** Whole days from `from` to `to`, 0 on the first day. */
  readonly days: number;
  readonly lines: number;
  readonly cleared: boolean;
}

export interface SectionScope {
  readonly lastRead: string | null;
  readonly freshness: ScopeFreshness;
  readonly reason: UnavailableReason | null;
  readonly reads: number;
}

export interface RuleScope {
  readonly lastEvaluated: string | null;
  readonly lastStatus: RuleStatus | null;
}

export interface ProbeScope {
  readonly lastRun: string | null;
  readonly lastOutcome: ProbeScopeOutcome;
  readonly reason: WatchUnavailableReason | null;
  /** Runs in the window over the window's days, one decimal. */
  readonly runsPerDay: number;
}

export interface FixScope {
  readonly ruleId: RuleId;
  readonly at: string;
  readonly admin: boolean;
  readonly outcome: FixScopeOutcome;
  readonly error: FixError | null;
}

export interface DayScope {
  readonly date: string;
  readonly cycles: number;
  readonly changes: number;
  readonly worst: Rating;
}

export interface WatchScope {
  readonly cyclesPerDay: readonly DayScope[];
  readonly cycles: number;
  readonly changes: number;
  readonly judgeCalls: number;
  readonly investigations: number;
  readonly notifications: number;
  readonly lastCycleAt: string | null;
  readonly everyMinutes: WatchInterval | null;
  readonly enabled: boolean | null;
}

export interface ModelCallScope {
  readonly task: ModelTask;
  readonly provider: ExplainerProvider;
  readonly ok: number;
  readonly failed: number;
  readonly lastAt: string;
}

export interface ActionsScope {
  readonly accepted: number;
  readonly snoozed: number;
  readonly reminders: number;
  readonly exports: number;
}

export interface PermissionsScope {
  readonly fullDiskAccess: FullDiskWord;
  readonly automation: AutomationWord;
  readonly bundled: boolean;
}

/** Derived at read time by buildScope and never stored. */
export interface ScopeDocument {
  readonly schemaVersion: 1;
  readonly window: ScopeWindow;
  readonly sections: Readonly<Record<SectionKey, SectionScope>>;
  /** One row per catalogue rule; an id outside the catalogue gets none. */
  readonly rules: Readonly<Record<RuleId, RuleScope>>;
  readonly probes: Readonly<Record<ProbeId, ProbeScope>>;
  /** The last 30 days, newest first, at most 64. */
  readonly fixes: readonly FixScope[];
  readonly watch: WatchScope | null;
  readonly modelCalls: readonly ModelCallScope[];
  readonly actions: ActionsScope;
  readonly permissions: PermissionsScope | null;
  readonly cannotSee: readonly ScopeGap[];
}

/* The model scope: counts, ids and day counts only; no timestamp, no signal id, no sentence. */

export interface ModelScopeSections {
  readonly okCount: number;
  readonly stale: readonly SectionKey[];
  readonly unavailable: readonly { readonly key: SectionKey; readonly reason: UnavailableReason }[];
  readonly never: readonly SectionKey[];
}

export interface ModelScopeProbes {
  readonly sameCount: number;
  readonly changed: readonly ProbeId[];
  readonly unavailable: readonly ProbeId[];
  readonly never: readonly ProbeId[];
}

export interface ModelScopeFix {
  readonly ruleId: RuleId;
  readonly outcome: FixScopeOutcome;
  readonly daysAgo: number;
}

export interface ModelScopeWatch {
  readonly cycles: number;
  readonly changes: number;
  readonly calmDays: number;
  readonly lookDays: number;
  readonly actDays: number;
  readonly judgeCalls: number;
  readonly investigations: number;
  readonly notifications: number;
  readonly lastCycleMinutesAgo: number | null;
}

export interface ModelScopeCall {
  readonly task: ModelTask;
  readonly provider: ExplainerProvider;
  readonly ok: number;
  readonly failed: number;
}

export interface ModelScopeActions {
  readonly accepted: number;
  readonly snoozed: number;
  readonly reminders: number;
}

/** What the chat task carries on a remote provider; every string matches SAFE_STRING_PATTERN. */
export interface ModelScope {
  /** The window in whole days, 0 on the first day. */
  readonly days: number;
  readonly checkups: number;
  readonly lastCheckupMinutesAgo: number | null;
  readonly sections: ModelScopeSections;
  readonly probes: ModelScopeProbes;
  /** Newest first, at most 20. */
  readonly fixes: readonly ModelScopeFix[];
  readonly watch: ModelScopeWatch | null;
  /** At most 12. */
  readonly modelCalls: readonly ModelScopeCall[];
  readonly actions: ModelScopeActions;
  readonly cannotSee: readonly ScopeGap[];
}
