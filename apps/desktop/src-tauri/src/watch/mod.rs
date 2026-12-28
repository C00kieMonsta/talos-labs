//! The menu bar watch (docs/design/DESIGN-WATCH.md). The wire types mirror
//! `packages/core/src/ports/watch-port.ts`; the closed enums are the only strings that cross.
//! `WatchStore` is the managed state; `start` runs the timer; `cycle` runs one tick; the
//! commands in `commands.rs` call the functions at the bottom of this file.

pub mod baseline;
pub mod context;
pub mod cycle;
pub mod notify;
pub mod playbook;
pub mod probes;
pub mod rate;
pub mod security_software;
pub mod settings;
pub mod signals;
mod startup_changes;
pub mod types;
pub mod validate;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::journal::{
    self, ControlAction, JournalEvent, SignalAction, WatchAiSetting, WatchControl, WatchSettings,
    WatchSignal,
};
use crate::state::UnavailableReason;

use baseline::Baseline;
use probes::ProbeOutcome;
use settings::{WatchAi, WatchSettingsFile};
use types::{
    DetailsScope, ExplainerProfile, InvestigateAck, WatchContext, WatchDetails, WatchDetailsItem,
    WatchLastVerdict, WatchVerdict,
};

/// A closed enum with an explicit wire name per variant, `as_str`, `parse` and `ALL`.
macro_rules! closed_enum {
    ($(#[$meta:meta])* $name:ident { $($variant:ident = $text:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
        pub enum $name {
            $( #[serde(rename = $text)] $variant, )+
        }

        impl $name {
            pub const ALL: &'static [$name] = &[$( $name::$variant, )+];

            pub fn as_str(self) -> &'static str {
                match self { $( $name::$variant => $text, )+ }
            }

            pub fn parse(text: &str) -> Option<Self> {
                match text { $( $text => Some($name::$variant), )+ _ => None }
            }
        }
    };
}

closed_enum! {
    /// calm < keep_an_eye < act_now.
    Rating { Calm = "calm", KeepAnEye = "keep_an_eye", ActNow = "act_now" }
}

closed_enum! {
    Change { Same = "same", Changed = "changed", FirstSeen = "first_seen", Appeared = "appeared", Cleared = "cleared" }
}

closed_enum! {
    Freshness { Fresh = "fresh", Stale = "stale", Unavailable = "unavailable" }
}

closed_enum! {
    Severity { Critical = "critical", High = "high", Medium = "medium", Low = "low", Info = "info" }
}

closed_enum! {
    FishyKind {
        Persistence = "persistence",
        Listener = "listener",
        Guard = "guard",
        Remote = "remote",
        Admin = "admin",
        Dns = "dns",
        Backup = "backup",
        App = "app",
        Shell = "shell",
        Exposure = "exposure",
    }
}

closed_enum! {
    /// The provider a model sentence came from.
    ModelProvider { Apple = "apple", Chatgpt = "chatgpt", ClaudePlan = "claude_plan", Local = "local", LocalAdmin = "local_admin", LocalServer = "local_server" }
}

closed_enum! {
    /// A `watch:activity` row's state (docs/design/DESIGN-AGENT.md section 4).
    ActivityStatus { Running = "running", Done = "done", Failed = "failed" }
}

closed_enum! {
    /// What a probe's re-read showed, as the activity row says it.
    ProbeOutcomeWord { Same = "same", Changed = "changed", Unavailable = "unavailable" }
}

closed_enum! {
    /// Why an investigation round ran on the rules alone; on the round's last emit only.
    RoundReason {
        CapReached = "cap_reached",
        AiOff = "ai_off",
        LimitReached = "limit_reached",
        NoProvider = "no_provider",
    }
}

closed_enum! {
    /// Why `watch_investigate` queued nothing.
    InvestigateRefusal { WatchOff = "watch_off", NoItem = "no_item", Busy = "busy" }
}

closed_enum! {
    /// Authorization returned by macOS for the matching legacy LaunchAgent.
    LoginAuthorization { Allowed = "allowed", RequiresApproval = "requires_approval", Unregistered = "unregistered" }
}

closed_enum! {
    /// What `tray::open_main` asks the main window to show; `watch` is the chat with the watch
    /// card for the current rating, where both banners and both window primaries land.
    OpenScreen {
        Home = "home",
        Noticed = "noticed",
        SettingsWatch = "settings_watch",
        Chat = "chat",
        Connect = "connect",
        Coverage = "coverage",
        Week = "week",
        Watch = "watch",
        Protection = "protection",
    }
}

closed_enum! {
    /// The check-up grade words of `packages/core/src/domain/report.ts`.
    Grade { Good = "good", Fair = "fair", Poor = "poor", AtRisk = "at_risk" }
}

closed_enum! {
    /// What the main webview's "Do this next" step does.
    NextKind { Fix = "fix", Show = "show", Details = "details" }
}

closed_enum! {
    /// Why a probe could not read: the nine `UnavailableReason` words plus the socket table an
    /// unsigned build cannot read and Spotlight indexing being off (`mdfind` exits non-zero),
    /// neither of which the main window's reason set has a word for.
    ProbeReason {
        NeedsFullDiskAccess = "needs_full_disk_access",
        NeedsAutomationPermission = "needs_automation_permission",
        NeedsAdmin = "needs_admin",
        PermissionDenied = "permission_denied",
        ToolMissing = "tool_missing",
        Timeout = "timeout",
        ParseError = "parse_error",
        NotSupportedOnOs = "not_supported_on_os",
        CollectorError = "collector_error",
        UnsignedBuild = "unsigned_build",
        SpotlightOff = "spotlight_off",
    }
}

impl From<UnavailableReason> for ProbeReason {
    fn from(reason: UnavailableReason) -> Self {
        match reason {
            UnavailableReason::NeedsFullDiskAccess => ProbeReason::NeedsFullDiskAccess,
            UnavailableReason::NeedsAutomationPermission => ProbeReason::NeedsAutomationPermission,
            UnavailableReason::NeedsAdmin => ProbeReason::NeedsAdmin,
            UnavailableReason::PermissionDenied => ProbeReason::PermissionDenied,
            UnavailableReason::ToolMissing => ProbeReason::ToolMissing,
            UnavailableReason::Timeout => ProbeReason::Timeout,
            UnavailableReason::ParseError => ProbeReason::ParseError,
            UnavailableReason::NotSupportedOnOs => ProbeReason::NotSupportedOnOs,
            UnavailableReason::CollectorError => ProbeReason::CollectorError,
        }
    }
}

closed_enum! {
    /// SIGNAL_IDS in packages/core/src/ports/watch-port.ts, in the same order.
    SignalId {
        PersistenceSet = "sig.persistence_set",
        PersistenceNew = "sig.persistence_new",
        PersistenceUnsigned = "sig.persistence_unsigned",
        PersistenceInTempOrHidden = "sig.persistence_in_temp_or_hidden",
        HelperToolsCount = "sig.helper_tools_count",
        LoginItemsCount = "sig.login_items_count",
        ListenerSet = "sig.listener_set",
        ListenerNewPorts = "sig.listener_new_ports",
        EstablishedCount = "sig.established_count",
        RemoteAccessOn = "sig.remote_access_on",
        GuestShare = "sig.guest_share",
        ShareCount = "sig.share_count",
        Firewall = "sig.firewall",
        Gatekeeper = "sig.gatekeeper",
        Sip = "sig.sip",
        BootArgsSet = "sig.boot_args_set",
        XprotectPresent = "sig.xprotect_present",
        XprotectVersion = "sig.xprotect_version",
        XprotectRemediatorVersion = "sig.xprotect_remediator_version",
        XprotectScansEnabled = "sig.xprotect_scans_enabled",
        AdminCount = "sig.admin_count",
        UserCount = "sig.user_count",
        HiddenUserCount = "sig.hidden_user_count",
        Autologin = "sig.autologin",
        ProfilesCount = "sig.profiles_count",
        MdmEnrolled = "sig.mdm_enrolled",
        ManagedPrefsCount = "sig.managed_prefs_count",
        SysextCount = "sig.sysext_count",
        KextCount = "sig.kext_count",
        DnsManual = "sig.dns_manual",
        ProxyOn = "sig.proxy_on",
        PacUrlSet = "sig.pac_url_set",
        Resolvers = "sig.resolvers",
        HostsChanged = "sig.hosts_changed",
        AuthorizedKeysChanged = "sig.authorized_keys_changed",
        SshdConfigChanged = "sig.sshd_config_changed",
        BackupAuto = "sig.backup_auto",
        BackupDestinations = "sig.backup_destinations",
        BackupAgeDays = "sig.backup_age_days",
        CronLines = "sig.cron_lines",
        AtJobs = "sig.at_jobs",
        LegacyStartupCount = "sig.legacy_startup_count",
        LockdownMode = "sig.lockdown_mode",
        SudoersDCount = "sig.sudoers_d_count",
        PamSudoChanged = "sig.pam_sudo_changed",
        RemoteLogins = "sig.remote_logins",
        LoadAvg = "sig.load_avg",
        DiskFreePct = "sig.disk_free_pct",
        OnBattery = "sig.on_battery",
        PendingUpdates = "sig.pending_updates",
        BroadExtensionCount = "sig.broad_extension_count",
        ShellStartupChanged = "sig.shell_startup_changed",
        SystemShellFilesCount = "sig.system_shell_files_count",
        PathsDChanged = "sig.paths_d_changed",
        PathDirWritableCount = "sig.path_dir_writable_count",
        AppSet = "sig.app_set",
        AppNewUnquarantined = "sig.app_new_unquarantined",
        AppNewUnsigned = "sig.app_new_unsigned",
        LibraryAppsCount = "sig.library_apps_count",
        AirdropEveryone = "sig.airdrop_everyone",
        InternetSharingOn = "sig.internet_sharing_on",
        LaunchLabelMasquerade = "sig.launch_label_masquerade",
        LaunchLabelMasqueradeUnsigned = "sig.launch_label_masquerade_unsigned",
        LoginHookSet = "sig.login_hook_set",
        DyldInsertSet = "sig.dyld_insert_set",
        AuthenticatedRoot = "sig.authenticated_root",
        PamAuthChanged = "sig.pam_auth_changed",
    }
}

closed_enum! {
    /// PROBE_IDS, in the same order. `PersistenceSignatures`, `SshKeys` and `AppSignatures` are
    /// never model-chosen.
    ProbeId {
        PlatformIntegrity = "probe.platform_integrity",
        Firewall = "probe.firewall",
        MalwareProtection = "probe.malware_protection",
        RemoteAccess = "probe.remote_access",
        FileSharing = "probe.file_sharing",
        Listeners = "probe.listeners",
        Accounts = "probe.accounts",
        Persistence = "probe.persistence",
        PersistenceSignatures = "probe.persistence_signatures",
        NetworkConfig = "probe.network_config",
        Hosts = "probe.hosts",
        Profiles = "probe.profiles",
        SystemExtensions = "probe.system_extensions",
        Backup = "probe.backup",
        LockdownMode = "probe.lockdown_mode",
        SudoConfig = "probe.sudo_config",
        SshKeys = "probe.ssh_keys",
        HostMetrics = "probe.host_metrics",
        Updates = "probe.updates",
        ScheduledJobs = "probe.scheduled_jobs",
        Logins = "probe.logins",
        ShellStartup = "probe.shell_startup",
        Apps = "probe.apps",
        AppSignatures = "probe.app_signatures",
        LibraryApps = "probe.library_apps",
        Exposure = "probe.exposure",
        Hooks = "probe.hooks",
    }
}

closed_enum! {
    /// ACTION_IDS, the playbook rows, in the same order.
    ActionId {
        DisconnectNetwork = "act.disconnect_network",
        BlockIncoming = "act.block_incoming",
        DoNotPowerOff = "act.do_not_power_off",
        NoteWhatYouSaw = "act.note_what_you_saw",
        DoNotWait = "act.do_not_wait",
        StopBackgroundProgram = "act.stop_background_program",
        ReviewBackgroundPrograms = "act.review_background_programs",
        TurnOffRemoteAccess = "act.turn_off_remote_access",
        StopGuestSharing = "act.stop_guest_sharing",
        TurnOnFirewall = "act.turn_on_firewall",
        TurnOnBuiltinProtection = "act.turn_on_builtin_protection",
        Report = "act.report",
        ChangePasswords = "act.change_passwords",
        ReviewAppleAccountDevices = "act.review_apple_account_devices",
        TurnOn2fa = "act.turn_on_2fa",
        ScanOrReinstall = "act.scan_or_reinstall",
        CheckBackupBeforeRestore = "act.check_backup_before_restore",
        UpdateNow = "act.update_now",
        DoNotPay = "act.do_not_pay",
        LockdownMode = "act.lockdown_mode",
        ReconnectAndWatch = "act.reconnect_and_watch",
        LessonsLearned = "act.lessons_learned",
        RunFullCheckup = "act.run_full_checkup",
        GetHelp = "act.get_help",
        LimitAirdrop = "act.limit_airdrop",
        StopInternetSharing = "act.stop_internet_sharing",
    }
}

closed_enum! {
    /// The watch.* ids a journal line may carry: WATCH_CATALOG's three rows and five ids earlier builds ran.
    WatchActionId {
        WifiOff = "watch.wifi_off",
        WifiOn = "watch.wifi_on",
        BlockIncoming = "watch.block_incoming",
        AllowIncoming = "watch.allow_incoming",
        StopUserAgent = "watch.stop_user_agent",
        StopDaemon = "watch.stop_daemon",
        MoveAsideUserAgent = "watch.move_aside_user_agent",
        PutBackUserAgent = "watch.put_back_user_agent",
    }
}

impl ProbeId {
    /// True for the three probes that touch file bytes; the model may never name them.
    pub fn rust_only(self) -> bool {
        matches!(
            self,
            ProbeId::PersistenceSignatures | ProbeId::SshKeys | ProbeId::AppSignatures
        )
    }
}

/// One item the window and the fishy flow show. Mirrors `WatchItem`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchItem {
    pub signal_id: SignalId,
    pub kind: FishyKind,
    pub severity: Severity,
    pub points: u32,
    pub change: Change,
    pub changed_at: Option<String>,
    pub gated: bool,
    pub snoozed_until: Option<String>,
    pub has_startup_entry: bool,
    pub is_listener: bool,
    pub action_ids: Vec<ActionId>,
    /// In memory only; never persisted.
    pub model_sentence: Option<String>,
    pub model_provider: Option<ModelProvider>,
}

/// A probe the last cycle could not read, with the reason word.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnavailableProbe {
    pub probe_id: ProbeId,
    pub reason: ProbeReason,
}

/// The judge's sentence the window may show. In memory only; never persisted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JudgeLine {
    pub provider: ModelProvider,
    pub at: String,
    pub rating: Rating,
    pub reason: String,
}

/// How many rules appeared in the last check-up, kept until the report id changes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RulesSince {
    pub report_id: String,
    pub appeared: u32,
}

/// The last check-up as the window shows it: an id, a date, a score and a grade.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportRow {
    pub report_id: String,
    pub scanned_at: String,
    pub score: Option<u32>,
    pub grade: Option<Grade>,
}

/// The main webview's "Do this next" step, pushed with the profile and stored in
/// watch-settings.json.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NextRow {
    pub report_id: String,
    pub rule_id: String,
    pub kind: NextKind,
}

/// `next` as `watch_set_profile` receives it; `clean_next` turns it into a row or nothing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NextWire {
    pub kind: String,
    #[serde(default)]
    pub report_id: Option<String>,
    #[serde(default)]
    pub rule_id: Option<String>,
}

/// The completed check the user was shown before reading details or approving a baseline edit.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchObservation {
    pub cycle_index: u64,
    pub checked_at: String,
}

fn require_observation(state: &WatchState, expected: &WatchObservation) -> Result<(), String> {
    if !state.enabled {
        return Err("watch_off".into());
    }
    if state.checking {
        return Err("watch_busy".into());
    }
    if state.cycle_index != expected.cycle_index
        || state.last_check_at.as_deref() != Some(&expected.checked_at)
    {
        return Err("observation_changed".into());
    }
    Ok(())
}

/// What `watch_status` returns and `watch:state` carries. Mirrors `WatchState`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchState {
    /// The person's switch.
    pub enabled: bool,
    /// The webview's product gate for optional model features.
    #[serde(default)]
    pub licensed: bool,
    /// Whether this build has a matching LaunchAgent file. macOS controls login authorization.
    #[serde(default)]
    pub login_item_configured: Option<bool>,
    #[serde(default)]
    pub login_authorization: Option<LoginAuthorization>,
    #[serde(default)]
    pub startup_watch_roots: usize,
    pub first_run: bool,
    /// True from a `--watch` launch until the main window is first shown.
    pub hidden_launch: bool,
    pub rating: Rating,
    pub since: Option<String>,
    pub last_check_at: Option<String>,
    pub checking: bool,
    pub cycle_index: u64,
    /// 15, 60 or 240.
    pub every_minutes: u32,
    pub notify: bool,
    pub paused_until: Option<String>,
    pub close_watch_until: Option<String>,
    pub unavailable: Vec<UnavailableProbe>,
    pub gated: Vec<SignalId>,
    /// Sorted by points desc then SignalId order; the first is the top item.
    pub items: Vec<WatchItem>,
    /// Written by the loop before each wait; None before the first pass.
    #[serde(default)]
    pub next_check_at: Option<String>,
    /// `baseline.last_change_at`.
    #[serde(default)]
    pub last_change_at: Option<String>,
    /// watch-settings.json's `ai`: enabled means a consumer provider is chosen and the switch
    /// is on, not that one is connected.
    #[serde(default)]
    pub ai: WatchAi,
    /// The judge's current sentence, or None (section 3 of DESIGN-WATCH-WINDOW).
    #[serde(default)]
    pub judge: Option<JudgeLine>,
    /// Today's real changes: the daily row's count (`daily::changes_on`).
    #[serde(default)]
    pub recent_count: u32,
    #[serde(default)]
    pub rules_since: Option<RulesSince>,
    /// From last-report.json, read each cycle.
    #[serde(default)]
    pub report: Option<ReportRow>,
    /// From watch-settings.json's `next`.
    #[serde(default)]
    pub next: Option<NextRow>,
}

impl Default for WatchState {
    fn default() -> Self {
        WatchState {
            enabled: false,
            licensed: false,
            login_item_configured: None,
            login_authorization: None,
            startup_watch_roots: 0,
            first_run: true,
            hidden_launch: false,
            rating: Rating::Calm,
            since: None,
            last_check_at: None,
            checking: false,
            cycle_index: 0,
            every_minutes: 60,
            notify: true,
            paused_until: None,
            close_watch_until: None,
            unavailable: Vec::new(),
            gated: Vec::new(),
            items: Vec::new(),
            next_check_at: None,
            last_change_at: None,
            ai: WatchAi::default(),
            judge: None,
            recent_count: 0,
            rules_since: None,
            report: None,
            next: None,
        }
    }
}

/// A baseline edit a command makes. It lands on the live baseline at once, under the short
/// lock, and is replayed onto a running cycle's copy before that copy is saved, so neither the
/// command nor the cycle waits for the other.
#[derive(Debug, Clone, PartialEq)]
pub enum Edit {
    /// "This is fine, I know it": re-baseline the signal and count the acknowledgement.
    Acknowledge { signal: SignalId, at: String },
    /// "Yes, that was me" re-baselines; "No, I didn't" floors the rating at act now.
    AnswerGate {
        signal: SignalId,
        mine: bool,
        at: String,
    },
    /// "Not now": the item is capped at keep_an_eye for 14 days.
    Snooze { signal: SignalId, at: DateTime<Utc> },
    /// A Talos fix just ran: changes near it are held for a cycle.
    RecordFix { at: String },
    /// A closer watch: every 15 minutes for `minutes` (an hour from the chat, a day after
    /// "turn Wi-Fi back on"); never shortens one already running.
    CloseWatch { at: DateTime<Utc>, minutes: u32 },
}

impl Edit {
    pub fn apply(&self, baseline: &mut Baseline) {
        match self {
            Edit::Acknowledge { signal, at } => {
                cycle::rebaseline(baseline, *signal, at);
                for id in signals::siblings(*signal) {
                    let count = baseline.acknowledge_count.entry(id).or_insert(0);
                    *count = count.saturating_add(1);
                }
            }
            Edit::AnswerGate {
                signal,
                mine: true,
                at,
            } => cycle::rebaseline(baseline, *signal, at),
            Edit::AnswerGate {
                signal,
                mine: false,
                ..
            } => cycle::answer_not_mine(baseline, *signal),
            Edit::Snooze { signal, at } => cycle::snooze(baseline, *signal, *at),
            Edit::RecordFix { at } => baseline.last_fix_at = Some(at.clone()),
            Edit::CloseWatch { at, minutes } => cycle::close_watch(baseline, *at, *minutes),
        }
    }
}

/// The managed state the cycle writes and the commands read. Sentences live only in memory.
#[derive(Default)]
pub struct WatchStore {
    pub state: Mutex<WatchState>,
    /// The live baseline, under a short lock no cycle holds for long.
    baseline: Mutex<Option<Baseline>>,
    /// True from `begin_cycle` to `finish_cycle`; set and cleared under the baseline lock.
    cycle_running: AtomicBool,
    loop_started: AtomicBool,
    switch_change: Mutex<()>,
    /// Set by the webview's first `watch_set_profile` of this process; until then no cycle calls a model.
    gate_pushed: AtomicBool,
    /// Edits made while a cycle ran, replayed onto its copy by `finish_cycle`.
    edits: Mutex<Vec<Edit>>,
    settings: Mutex<Option<WatchSettingsFile>>,
    settings_write: Mutex<()>,
    /// Wakes the loop for a check-now, a wake or a reconfigure.
    pub notify: tokio::sync::Notify,
    pub last_manual_check: Mutex<Option<Instant>>,
    pub full_check_requested: AtomicBool,
    pub manual_requested: AtomicBool,
    /// A re-run after an acknowledgement; skips the manual guard, is not a full check.
    pub refresh_requested: AtomicBool,
    startup_check_requested: AtomicBool,
    pub reconfigure: AtomicBool,
    /// One cycle at a time. Commands never take it: they edit the baseline under its own lock.
    pub cycle_lock: Mutex<()>,
    pub pending: Mutex<Vec<ProbeOutcome>>,
    /// The index of the cycle whose judge chose `pending`, for their `probe_reread` lines.
    pub pending_cycle: Mutex<u64>,
    pub probe_last_run: Mutex<BTreeMap<ProbeId, Instant>>,
    pub limit_until: Mutex<Option<DateTime<Utc>>>,
    pub details: Mutex<Vec<WatchDetailsItem>>,
    pub last_context: Mutex<Option<WatchContext>>,
    last_verdict: Mutex<Option<LastVerdict>>,
    /// The queued "Look into this" round: its id and the item's signal, taken by the next cycle.
    pub investigate: Mutex<Option<(String, SignalId)>>,
    /// When each signal was last investigated; one round per `MANUAL_GUARD` window per signal.
    pub last_investigation: Mutex<BTreeMap<SignalId, Instant>>,
    /// Each probe's word after the last cycle's final compare, for a row the round does not re-run.
    pub probe_last_outcome: Mutex<BTreeMap<ProbeId, ProbeOutcomeWord>>,
}

/// The last validated answer, in memory only.
struct LastVerdict {
    verdict: WatchVerdict,
    at: DateTime<Utc>,
    provider: ModelProvider,
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn data_dir(app: &AppHandle) -> Option<std::path::PathBuf> {
    crate::commands::app_data_dir(app).ok()
}

/// Appends one Rust line; a failed append never changes a command's result.
fn note(app: &AppHandle, event: JournalEvent) {
    if let Some(dir) = data_dir(app) {
        let _ = journal::append(&dir, event);
    }
}

fn note_signal(app: &AppHandle, signal_id: SignalId, action: SignalAction) {
    note(
        app,
        JournalEvent::WatchSignal(WatchSignal { signal_id, action }),
    );
}

fn note_control(app: &AppHandle, action: ControlAction, minutes: Option<u32>) {
    note(
        app,
        JournalEvent::WatchControl(WatchControl { action, minutes }),
    );
}

/// The journaled fields of the settings file: the switches, the interval, the licence flag
/// and the AI pair; never the profile, the accepted ids or the next step.
pub fn settings_line(file: &WatchSettingsFile) -> WatchSettings {
    WatchSettings {
        enabled: file.enabled,
        every_minutes: file.every_minutes,
        notify: file.notify,
        licensed: file.licensed,
        ai: WatchAiSetting {
            enabled: file.ai.enabled,
            provider: file.ai.provider,
        },
    }
}

impl WatchStore {
    /// The licence the webview read has reached Rust at least once in this process.
    pub fn mark_gate_pushed(&self) {
        self.gate_pushed.store(true, Ordering::SeqCst);
    }

    /// No model call before the webview pushed the licence it read; the stored flag may be stale.
    pub fn judge_held(&self) -> bool {
        !self.gate_pushed.load(Ordering::SeqCst)
    }

    pub fn snapshot(&self) -> WatchState {
        lock(&self.state).clone()
    }

    pub fn update(&self, f: impl FnOnce(&mut WatchState)) {
        f(&mut lock(&self.state));
    }

    /// The settings file, loaded once and cached; the state mirrors its three switches.
    pub fn settings(&self, app: &AppHandle) -> WatchSettingsFile {
        let mut cache = lock(&self.settings);
        if let Some(settings) = cache.as_ref() {
            return settings.clone();
        }
        let loaded = data_dir(app)
            .map(|d| settings::load(&d))
            .unwrap_or_default();
        self.update(|s| {
            s.enabled = loaded.enabled;
            s.licensed = loaded.licensed;
            s.every_minutes = loaded.every_minutes;
            s.notify = loaded.notify;
            s.ai = loaded.ai;
            s.next = loaded.next.clone();
        });
        *cache = Some(loaded.clone());
        loaded
    }

    /// Edits and saves the settings file; the state follows.
    pub fn set_settings(
        &self,
        app: &AppHandle,
        f: impl FnOnce(&mut WatchSettingsFile),
    ) -> Result<(), String> {
        let _write = lock(&self.settings_write);
        let before = self.settings(app);
        let dir = data_dir(app).ok_or_else(|| "no_app_data_dir".to_owned())?;
        self.apply_settings(&dir, before, f)
    }

    /// `set_settings` with the folder and the file it replaces given. A `watch_settings` line
    /// is written only when one of its fields differs from that file.
    pub fn apply_settings(
        &self,
        dir: &Path,
        before: WatchSettingsFile,
        f: impl FnOnce(&mut WatchSettingsFile),
    ) -> Result<(), String> {
        let mut settings = before.clone();
        f(&mut settings);
        settings::save(dir, &settings).map_err(|e| e.to_string())?;
        self.update(|s| {
            s.enabled = settings.enabled;
            s.licensed = settings.licensed;
            s.every_minutes = settings.every_minutes;
            s.notify = settings.notify;
            s.ai = settings.ai;
            s.next = settings.next.clone();
        });
        let line = settings_line(&settings);
        *lock(&self.settings) = Some(settings);
        if line != settings_line(&before) {
            let _ = journal::append(dir, JournalEvent::WatchSettings(line));
        }
        Ok(())
    }

    /// A copy of the baseline, loaded from disk on first use.
    pub fn baseline(&self, app: &AppHandle) -> Baseline {
        self.baseline_in(data_dir(app).as_deref())
    }

    /// The same with the data folder given, or none in tests.
    pub fn baseline_in(&self, dir: Option<&Path>) -> Baseline {
        let mut cache = lock(&self.baseline);
        cache
            .get_or_insert_with(|| dir.map(baseline::load).unwrap_or_default())
            .clone()
    }

    pub fn put_baseline(&self, baseline: Baseline) {
        *lock(&self.baseline) = Some(baseline);
    }

    /// A command's edit. Skipped while the watch is inactive, so nothing recreates watch.json
    /// after a disable.
    pub fn edit(&self, app: &AppHandle, edit: Edit) -> Result<(), String> {
        if !active(&self.settings(app)) {
            return Ok(());
        }
        self.apply_edit(data_dir(app).as_deref(), edit)
    }

    /// Applies an edit to the live baseline under the short lock and saves it. While a cycle
    /// runs the edit is queued as well, so the cycle's copy picks it up before it is saved.
    /// Never waits on a running cycle.
    pub fn apply_edit(&self, dir: Option<&Path>, edit: Edit) -> Result<(), String> {
        let mut cache = lock(&self.baseline);
        let baseline = cache.get_or_insert_with(|| dir.map(baseline::load).unwrap_or_default());
        let mut next = baseline.clone();
        edit.apply(&mut next);
        if let Some(dir) = dir {
            baseline::save(dir, &next).map_err(|e| e.to_string())?;
        }
        *baseline = next;
        if self.cycle_running.load(Ordering::SeqCst) {
            lock(&self.edits).push(edit);
        }
        Ok(())
    }

    /// The cycle's copy of the baseline. From here until `finish_cycle` the commands' edits
    /// are queued for replay.
    pub fn begin_cycle(&self, dir: Option<&Path>) -> Baseline {
        let mut cache = lock(&self.baseline);
        let copy = cache
            .get_or_insert_with(|| dir.map(baseline::load).unwrap_or_default())
            .clone();
        lock(&self.edits).clear();
        self.cycle_running.store(true, Ordering::SeqCst);
        copy
    }

    /// Replays the queued edits onto the cycle's copy, stores it as the live baseline and
    /// saves it. `active` is read under the lock: with the watch turned off or the licence
    /// gone meanwhile nothing is written and None comes back.
    pub fn finish_cycle(
        &self,
        dir: Option<&Path>,
        active: impl FnOnce() -> bool,
        mut baseline: Baseline,
    ) -> Option<Baseline> {
        let mut cache = lock(&self.baseline);
        let edits = std::mem::take(&mut *lock(&self.edits));
        self.cycle_running.store(false, Ordering::SeqCst);
        if !active() {
            return None;
        }
        for edit in edits {
            edit.apply(&mut baseline);
        }
        if let Some(dir) = dir {
            let _ = baseline::save(dir, &baseline);
        }
        *cache = Some(baseline.clone());
        Some(baseline)
    }

    /// Deletes the file and forgets the baseline, under the short lock.
    fn clear_baseline(&self, dir: Option<&Path>) -> Result<(), String> {
        let mut cache = lock(&self.baseline);
        if let Some(dir) = dir {
            baseline::delete(dir).map_err(|e| e.to_string())?;
        }
        *cache = None;
        lock(&self.edits).clear();
        Ok(())
    }

    /// The store's half of an inactive settle: watch.json and the baseline go, the requests,
    /// details, context and verdict are cleared, and the state is reset keeping the switch,
    /// the interval, the notify flag, the licence flag, the AI pair and the next step (all
    /// settings-file fields). The judge line goes with the reset. Idempotent; a missing
    /// watch.json is fine.
    fn settle(&self, dir: Option<&Path>) -> Result<(), String> {
        // A running cycle sees the watch inactive in `finish_cycle` and writes nothing.
        self.clear_baseline(dir)?;
        self.manual_requested.store(false, Ordering::SeqCst);
        self.refresh_requested.store(false, Ordering::SeqCst);
        self.startup_check_requested.store(false, Ordering::SeqCst);
        *lock(&self.details) = Vec::new();
        *lock(&self.last_context) = None;
        *lock(&self.last_verdict) = None;
        *lock(&self.investigate) = None;
        lock(&self.last_investigation).clear();
        lock(&self.probe_last_outcome).clear();
        self.update(|s| {
            *s = WatchState {
                enabled: s.enabled,
                licensed: s.licensed,
                startup_watch_roots: s.startup_watch_roots,
                every_minutes: s.every_minutes,
                notify: s.notify,
                ai: s.ai,
                next: s.next.take(),
                ..WatchState::default()
            };
        });
        Ok(())
    }

    pub fn remember_verdict(
        &self,
        verdict: WatchVerdict,
        at: DateTime<Utc>,
        provider: ModelProvider,
    ) {
        *lock(&self.last_verdict) = Some(LastVerdict {
            verdict,
            at,
            provider,
        });
    }

    /// The provider that gave the last validated answer, for the window's badge tests.
    pub fn last_verdict_provider(&self) -> Option<ModelProvider> {
        lock(&self.last_verdict).as_ref().map(|last| last.provider)
    }

    pub fn last_verdict_for(&self, now: DateTime<Utc>) -> Option<WatchLastVerdict> {
        lock(&self.last_verdict)
            .as_ref()
            .map(|last| WatchLastVerdict {
                rating: last.verdict.rating,
                minutes_ago: (now - last.at).num_minutes().max(0),
            })
    }

    pub fn last_context(&self) -> Option<WatchContext> {
        lock(&self.last_context).clone()
    }

    pub fn details(&self) -> Vec<WatchDetailsItem> {
        lock(&self.details).clone()
    }
}

fn publish(app: &AppHandle) {
    let state = current_state(app);
    crate::tray::set_state(app, &state);
    let _ = app.emit(cycle::STATE_EVENT, &state);
}

/// Local monitoring is controlled by the person's saved switch.
pub fn active(settings: &WatchSettingsFile) -> bool {
    settings.enabled
}

/// What a settings write did to the active flag.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Transition {
    Start,
    Stop,
    Keep,
}

pub fn transition(before: bool, after: bool) -> Transition {
    match (before, after) {
        (false, true) => Transition::Start,
        (true, false) => Transition::Stop,
        _ => Transition::Keep,
    }
}

/// The interval in force: the setting, or 15 minutes while the close watch runs.
fn period(app: &AppHandle) -> Duration {
    let store = app.state::<WatchStore>();
    let settings = store.settings(app);
    let close = store
        .snapshot()
        .close_watch_until
        .as_deref()
        .and_then(signals::parse_ms)
        .is_some_and(|until| until > Utc::now().timestamp_millis());
    let minutes = if close {
        cycle::CLOSE_WATCH_MINUTES
    } else {
        settings.every_minutes
    };
    Duration::from_secs(u64::from(minutes) * 60)
}

async fn run(app: AppHandle) {
    if is_active(&app)
        && !app
            .state::<WatchStore>()
            .startup_check_requested
            .load(Ordering::SeqCst)
    {
        crate::advisories::recheck(&app);
    }
    let handle = app.clone();
    let _ =
        tauri::async_runtime::spawn_blocking(move || cycle::run_once(&handle, Utc::now())).await;
}

/// Starts the timer task: one cycle per interval, plus one on every wake of the notify. A
/// missed interval during sleep yields one cycle, not a burst. The first cycle runs at once
/// when the watch is active. The native worker owns its schedule without a window.
pub fn start(app: AppHandle) {
    {
        let store = app.state::<WatchStore>();
        if store.loop_started.swap(true, Ordering::SeqCst) {
            return;
        }
        let settings = store.settings(&app);
        let active = active(&settings);
        store.update(|s| {
            s.enabled = settings.enabled;
            s.licensed = settings.licensed;
            s.first_run = first_run(active, false);
        });
        if active {
            store.queue_startup_check();
        }
        if let Some(dir) = data_dir(&app) {
            let baseline = baseline::load(&dir);
            store.update(|s| launch_state(s, active, &baseline, Utc::now()));
            // The day's change count is the daily row's, as after every cycle.
            store.update(|s| s.recent_count = crate::daily::changes_today(&dir));
            store.put_baseline(baseline);
        }
    }
    publish(&app);
    startup_changes::start(app.clone());
    let login_app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        refresh_login_status(&login_app);
        publish(&login_app);
    });
    tauri::async_runtime::spawn(async move {
        loop {
            let every = period(&app);
            let woken = {
                let store = app.state::<WatchStore>();
                let now = Utc::now();
                let paused_until = store.snapshot().paused_until;
                if is_active(&app) {
                    let wait = wait_for(every, paused_until.as_deref(), now);
                    store.update(|s| s.next_check_at = s.enabled.then(|| next_check_at(now, wait)));
                    publish(&app);
                    tokio::time::timeout(wait, store.notify.notified())
                        .await
                        .is_ok()
                } else {
                    store.notify.notified().await;
                    true
                }
            };
            let skip = {
                let store = app.state::<WatchStore>();
                let paused_until = store.snapshot().paused_until;
                if ends_pause(woken, pause_over(paused_until.as_deref(), Utc::now())) {
                    // The pause ran out: clear it and run the check the pause held back.
                    store.update(|s| s.paused_until = None);
                    publish(&app);
                    false
                } else {
                    let reconfigure = woken && store.reconfigure.swap(false, Ordering::SeqCst);
                    skip_wake(reconfigure, pending_request(&store))
                }
            };
            if !skip && is_active(&app) {
                run(app.clone()).await;
            }
        }
    });
}

/// The first-run sentence is for an active watch that never saved a cycle.
pub fn first_run(active: bool, saved: bool) -> bool {
    active && !saved
}

/// True when the baseline holds at least one finished cycle; a missing or unreadable file loads
/// as a fresh one at zero.
pub fn has_saved_cycle(baseline: &Baseline) -> bool {
    baseline.cycle_index > 0
}

/// What a launch shows until its first cycle lands: the saved rating and bookkeeping, and the
/// first-run sentence only when no cycle was ever saved.
pub fn launch_state(s: &mut WatchState, active: bool, baseline: &Baseline, _now: DateTime<Utc>) {
    let saved = has_saved_cycle(baseline);
    s.first_run = first_run(active, saved);
    if saved {
        s.rating = baseline.last_rating;
        s.since = baseline.rating_since.clone();
        s.cycle_index = baseline.cycle_index;
    }
    s.close_watch_until = baseline.close_watch_until.clone();
    s.last_change_at = baseline.last_change_at.clone();
    s.rules_since = baseline.rules_since.clone();
}

/// A wake that only reconfigured the interval is skipped, unless a request shares its permit:
/// `Notify` stores one permit, so a check-now, a refresh or a window open that landed while a
/// cycle ran would otherwise wait a whole interval.
pub fn skip_wake(reconfigure: bool, pending: bool) -> bool {
    reconfigure && !pending
}

/// What the loop treats as pending on a wake: `wants_wake` plus a full check, so a queued
/// investigation that shares a permit with a reconfigure is not dropped until the next tick.
pub fn pending_request(store: &WatchStore) -> bool {
    wants_wake(store) || store.full_check_requested.load(Ordering::SeqCst)
}

/// When the next timer tick lands: `now + every`, as the window's "Next check in" line reads it.
pub fn next_check_at(now: DateTime<Utc>, every: Duration) -> String {
    let millis = i64::try_from(every.as_millis()).unwrap_or(i64::MAX);
    cycle::iso(now + chrono::Duration::milliseconds(millis))
}

/// How long the loop sleeps: the interval, shortened to the end of a pause so the window stops
/// reading "paused" the moment the hour is up.
pub fn wait_for(every: Duration, paused_until: Option<&str>, now: DateTime<Utc>) -> Duration {
    let Some(until) = paused_until.and_then(signals::parse_ms) else {
        return every;
    };
    let left = until - now.timestamp_millis();
    if left <= 0 {
        return every;
    }
    every.min(Duration::from_millis(left.unsigned_abs()))
}

/// True when a pause is recorded and has ended. An unparsable value counts as over, so a
/// corrupt string never pins the window on "paused".
pub fn pause_over(paused_until: Option<&str>, now: DateTime<Utc>) -> bool {
    match paused_until {
        None => false,
        Some(text) => signals::parse_ms(text).is_none_or(|until| until <= now.timestamp_millis()),
    }
}

/// A timeout (not a wake) that lands after the pause ended clears it; the cycle then runs at
/// once, as the next tick after the pause did before the loop was pause-aware.
pub fn ends_pause(woken: bool, pause_over: bool) -> bool {
    !woken && pause_over
}

/// Asks the loop for one cycle now, as the person's own check. It lifts "Pause for an hour":
/// the press is the person's later word. A press while a check runs or waits starts nothing new.
pub fn request_check_now(app: &AppHandle) {
    let store = app.state::<WatchStore>();
    if store.snapshot().paused_until.is_some() {
        store.update(|s| s.paused_until = None);
        publish(app);
    }
    if store.queue_check_now() {
        note_control(app, ControlAction::CheckNow, None);
    }
}

impl WatchStore {
    /// Queues one manual full check and wakes the loop; false, and nothing queued, while a check
    /// runs (`checking`) or one already waits (`manual_requested`).
    pub fn queue_check_now(&self) -> bool {
        // The swap is the waiting test, so two presses at the same instant queue one check.
        if self.snapshot().checking || self.manual_requested.swap(true, Ordering::SeqCst) {
            return false;
        }
        self.full_check_requested.store(true, Ordering::SeqCst);
        self.notify.notify_one();
        true
    }
}

/// A scan or fix just ended: a check or an investigation the person asked for while it ran goes now.
pub fn on_idle(app: &AppHandle) {
    if let Some(store) = app.try_state::<WatchStore>()
        && wants_wake(&store)
    {
        store.notify.notify_one();
    }
}

/// Whether a request is waiting on the loop: a manual check, a refresh or a queued investigation.
pub fn wants_wake(store: &WatchStore) -> bool {
    store.manual_requested.load(Ordering::SeqCst)
        || store.refresh_requested.load(Ordering::SeqCst)
        || store.startup_check_requested.load(Ordering::SeqCst)
        || lock(&store.investigate).is_some()
}

/// Why `watch_investigate` refuses, in the pinned order: the switch, then the item, then busy.
pub fn investigate_refusal(active: bool, has_rows: bool, busy: bool) -> Option<InvestigateRefusal> {
    if !active {
        Some(InvestigateRefusal::WatchOff)
    } else if !has_rows {
        Some(InvestigateRefusal::NoItem)
    } else if busy {
        Some(InvestigateRefusal::Busy)
    } else {
        None
    }
}

/// A second tap against the queued round: the same signal gets that round's id, another
/// signal is busy, no round pending proceeds.
pub fn pending_answer(
    pending: Option<&(String, SignalId)>,
    signal: SignalId,
) -> Option<Result<String, InvestigateRefusal>> {
    let (id, queued) = pending?;
    Some(if *queued == signal {
        Ok(id.clone())
    } else {
        Err(InvestigateRefusal::Busy)
    })
}

fn refused(reason: InvestigateRefusal) -> InvestigateAck {
    InvestigateAck {
        round_id: cycle::round_id(),
        queued: false,
        reason: Some(reason),
    }
}

/// "Look into this" on a watch item (docs/design/DESIGN-AGENT.md section 4): queues one investigation
/// round for the loop and answers at once. Never touches `cycle_lock`; the rows arrive by
/// `watch:activity` when the loop reaches the round.
pub fn request_investigation(app: &AppHandle, signal: SignalId, busy_now: bool) -> InvestigateAck {
    let store = app.state::<WatchStore>();
    let state = store.snapshot();
    let active = is_active(app);
    let has_item = state.items.iter().any(|item| item.signal_id == signal);
    let has_rows = has_item && !probes::investigation_set(signal).is_empty();
    if let Some(reason) = investigate_refusal(active, has_rows, false) {
        return refused(reason);
    }
    let mut pending = lock(&store.investigate);
    match pending_answer(pending.as_ref(), signal) {
        Some(Ok(round_id)) => {
            return InvestigateAck {
                round_id,
                queued: true,
                reason: None,
            };
        }
        Some(Err(reason)) => return refused(reason),
        None => {}
    }
    let paused = state
        .paused_until
        .as_deref()
        .and_then(signals::parse_ms)
        .is_some_and(|until| until > Utc::now().timestamp_millis());
    let mut last = lock(&store.last_investigation);
    let guarded = last
        .get(&signal)
        .is_some_and(|at| at.elapsed() < cycle::MANUAL_GUARD);
    if let Some(reason) = investigate_refusal(active, has_rows, busy_now || paused || guarded) {
        return refused(reason);
    }
    let round_id = cycle::round_id();
    *pending = Some((round_id.clone(), signal));
    last.insert(signal, Instant::now());
    store.notify.notify_one();
    InvestigateAck {
        round_id,
        queued: true,
        reason: None,
    }
}

/// The main window opened: the next cycle re-reads the full-check sections (spec section 2).
/// Not a manual check, so the 60 s guard, a pause and the mains-only rule all still apply.
pub fn request_full_check(app: &AppHandle) {
    app.state::<WatchStore>().request_full_check();
    note_control(app, ControlAction::FullCheckRequested, None);
}

/// A `--watch` login launch keeps the main window hidden: the webview reads this and holds its
/// launch check-up until the window is shown.
pub fn mark_hidden_launch(app: &AppHandle) {
    let store = app.state::<WatchStore>();
    store.update(|s| s.hidden_launch = true);
    publish(app);
}

/// The main window is on screen: the hidden launch is over, and the loop gets its full check.
pub fn on_main_open(app: &AppHandle) {
    let store = app.state::<WatchStore>();
    if store.snapshot().hidden_launch {
        store.update(|s| s.hidden_launch = false);
        publish(app);
    }
    store.request_full_check();
}

impl WatchStore {
    fn queue_startup_check(&self) {
        self.startup_check_requested.store(true, Ordering::SeqCst);
        self.notify.notify_one();
    }

    /// Marks the next cycle a full check and wakes the loop.
    pub fn request_full_check(&self) {
        self.full_check_requested.store(true, Ordering::SeqCst);
        self.notify.notify_one();
    }
}

/// A re-run after an acknowledgement: not a manual check, not a full check.
fn request_refresh(app: &AppHandle) {
    let store = app.state::<WatchStore>();
    store.refresh_requested.store(true, Ordering::SeqCst);
    store.notify.notify_one();
}

/// Pauses the loop for `minutes`.
pub fn pause(app: &AppHandle, minutes: u32) {
    let until = Utc::now() + chrono::Duration::minutes(i64::from(minutes));
    apply_pause(&app.state::<WatchStore>(), cycle::iso(until));
    publish(app);
    note_control(app, ControlAction::Paused, Some(minutes));
}

/// Records the pause and wakes the loop as a reconfigure, so the wait is re-read against the
/// pause end instead of running out a whole interval and reading "Paused until" past its time.
pub fn apply_pause(store: &WatchStore, until: String) {
    store.update(|s| s.paused_until = Some(until));
    store.reconfigure.store(true, Ordering::SeqCst);
    store.notify.notify_one();
}

/// The watch just became active: a first run unless a cycle was saved, the pause lifted and one
/// cycle at once.
fn activate(store: &WatchStore) {
    let saved = lock(&store.baseline).as_ref().is_some_and(has_saved_cycle);
    store.update(|s| {
        s.first_run = first_run(true, saved);
        s.paused_until = None;
    });
    store.queue_startup_check();
}

/// The LaunchAgent that starts the app with `--watch` at login: the plugin's in the app, a fake
/// in tests.
pub trait LoginItem {
    /// The program the agent starts, or None with no agent.
    fn registered(&self) -> Result<Option<PathBuf>, String>;
    fn enable(&self) -> Result<(), String>;
    fn disable(&self) -> Result<(), String>;
}

/// What a settings write does to the login item.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoginItemChange {
    Write,
    Remove,
    Keep,
}

/// A program inside an app bundle, as an installed Talos runs; a dev build runs from target/.
fn bundled(program: &Path) -> bool {
    program.to_string_lossy().contains(".app/Contents/MacOS/")
}

/// A path that outlives this launch: not a mounted disk image and not a translocated download.
fn lasting(program: &Path) -> bool {
    let text = program.to_string_lossy();
    !text.starts_with("/Volumes/") && !text.contains("/AppTranslocation/")
}

/// The login item follows the watch switch: written when the watch is
/// active and the agent is missing or starts another program, removed when the watch is
/// inactive with one, left alone otherwise. A run from a disk image or a translocated download
/// never touches it, and a dev build never repoints or removes an installed app's agent.
pub fn login_item_change(
    current: &Path,
    registered: Option<&Path>,
    enabled: bool,
) -> LoginItemChange {
    if !lasting(current) || (!bundled(current) && registered.is_some_and(bundled)) {
        return LoginItemChange::Keep;
    }
    match (enabled, registered) {
        (true, None) => LoginItemChange::Write,
        (true, Some(program)) if program != current => LoginItemChange::Write,
        (false, Some(_)) => LoginItemChange::Remove,
        _ => LoginItemChange::Keep,
    }
}

/// Writes or removes the login item only when it differs from what the watch wants; an
/// unreadable one counts as different.
pub fn sync_login_item(item: &impl LoginItem, current: &Path, enabled: bool) -> LoginItemChange {
    // The empty path matches no program, so an unreadable agent is rewritten or removed.
    let registered = item.registered().unwrap_or_else(|_| Some(PathBuf::new()));
    let change = login_item_change(current, registered.as_deref(), enabled);
    let _ = match change {
        LoginItemChange::Write => item.enable(),
        LoginItemChange::Remove => item.disable(),
        LoginItemChange::Keep => Ok(()),
    };
    change
}

/// This process's executable, canonicalised as the plugin writes it; empty when unknown.
fn current_program() -> PathBuf {
    std::env::current_exe()
        .and_then(std::fs::canonicalize)
        .unwrap_or_default()
}

/// The first `ProgramArguments` entry of a LaunchAgent plist, as the plugin writes it; the empty
/// path when the plist names none.
pub fn plist_program(bytes: &[u8]) -> PathBuf {
    plist::Value::from_reader(std::io::Cursor::new(bytes))
        .ok()
        .and_then(plist::Value::into_dictionary)
        .and_then(|dict| {
            dict.get("ProgramArguments")
                .and_then(plist::Value::as_array)
                .and_then(|args| args.first())
                .and_then(plist::Value::as_string)
                .map(PathBuf::from)
        })
        .unwrap_or_default()
}

/// tauri-plugin-autostart's LaunchAgent, written at the canonical `current_exe()` the plugin
/// read at setup.
struct Autostart<'a>(&'a AppHandle);

impl Autostart<'_> {
    fn manager(
        &self,
    ) -> Result<tauri::State<'_, tauri_plugin_autostart::AutoLaunchManager>, String> {
        self.0
            .try_state::<tauri_plugin_autostart::AutoLaunchManager>()
            .ok_or_else(|| "no_autostart".to_owned())
    }

    /// Where the plugin keeps its agent: `~/Library/LaunchAgents/<product name>.plist`.
    fn plist_path(&self) -> Option<PathBuf> {
        let name = format!("{}.plist", self.0.package_info().name);
        dirs::home_dir().map(|home| home.join("Library/LaunchAgents").join(name))
    }
}

impl LoginItem for Autostart<'_> {
    fn registered(&self) -> Result<Option<PathBuf>, String> {
        let path = self.plist_path().ok_or_else(|| "no_home".to_owned())?;
        let bytes = match std::fs::read(&path) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e.to_string()),
        };
        let program = plist_program(&bytes);
        Ok(Some(std::fs::canonicalize(&program).unwrap_or(program)))
    }

    fn enable(&self) -> Result<(), String> {
        self.manager()?.enable().map_err(|e| e.to_string())
    }

    fn disable(&self) -> Result<(), String> {
        self.manager()?.disable().map_err(|e| e.to_string())
    }
}

fn observe_login_item(app: &AppHandle, store: &WatchStore) {
    let program = current_program();
    let item = Autostart(app);
    let configured = (!program.as_os_str().is_empty())
        .then(|| {
            item.registered()
                .ok()
                .map(|registered| registered.as_deref() == Some(program.as_path()))
        })
        .flatten();
    let authorization = if configured == Some(true) {
        item.plist_path()
            .and_then(|path| login_authorization(&path))
    } else {
        None
    };
    store.update(|state| {
        state.login_item_configured = configured;
        state.login_authorization = authorization;
    });
}

#[cfg(target_os = "macos")]
fn login_authorization(path: &Path) -> Option<LoginAuthorization> {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};

    unsafe extern "C" {
        fn talos_legacy_login_permission(path: *const std::ffi::c_char) -> std::ffi::c_int;
    }

    let path = CString::new(path.as_os_str().as_bytes()).ok()?;
    // The bridge reads this NUL-terminated path synchronously and retains no pointer.
    match unsafe { talos_legacy_login_permission(path.as_ptr()) } {
        1 => Some(LoginAuthorization::Allowed),
        2 => Some(LoginAuthorization::RequiresApproval),
        3 => Some(LoginAuthorization::Unregistered),
        _ => None,
    }
}

#[cfg(not(target_os = "macos"))]
fn login_authorization(_: &Path) -> Option<LoginAuthorization> {
    None
}

pub fn refresh_login_status(app: &AppHandle) -> WatchState {
    let store = app.state::<WatchStore>();
    let _change = lock(&store.switch_change);
    observe_login_item(app, &store);
    store.snapshot()
}

/// Clears the previous baseline when local monitoring is switched off.
fn settle_inactive(app: &AppHandle, store: &WatchStore) -> Result<(), String> {
    store.settle(data_dir(app).as_deref())
}

/// After a settings write: the login item follows the active flag, inactive settings settle, a
/// start activates, the state is published, and a stop lets the tray hand the window back or end
/// the process. Callers run it on a worker thread.
fn apply_transition(
    app: &AppHandle,
    store: &WatchStore,
    before: bool,
    after: bool,
) -> Result<(), String> {
    // An explicit switch-on also retries a missing or outdated login item.
    sync_login_item(&Autostart(app), &current_program(), after);
    let settled = if !after {
        settle_inactive(app, store)
    } else {
        Ok(())
    };
    observe_login_item(app, store);
    crate::protection::monitor::synchronize(app);
    let change = transition(before, after);
    if change == Transition::Start {
        activate(store);
    }
    publish(app);
    if change == Transition::Stop {
        // The tray item is gone: a main window hidden behind it comes back, else the process ends.
        crate::tray::after_watch_off(app);
    }
    settled
}

/// Turns the person's switch on or off. Inactive settings delete watch.json (and its key) and
/// remove the tray item and the login item; the settings file survives. Active settings write
/// the login item and run a cycle at once.
pub fn set_enabled(app: &AppHandle, enabled: bool) -> Result<(), String> {
    let store = app.state::<WatchStore>();
    let _change = lock(&store.switch_change);
    let before = active(&store.settings(app));
    store.set_settings(app, |s| s.enabled = enabled)?;
    let after = active(&store.settings(app));
    apply_transition(app, &store, before, after)
}

/// "Remove Talos": the switch goes off in memory only, a running cycle is waited for (it then
/// writes nothing), the baseline is forgotten and the tray item goes. No file is written.
pub fn stop_for_removal(app: &AppHandle) {
    crate::protection::monitor::stop(app);
    app.state::<WatchStore>().stop_in_memory();
    publish(app);
}

impl WatchStore {
    /// The store's half of `stop_for_removal`; touches no file.
    pub fn stop_in_memory(&self) {
        {
            let mut cache = lock(&self.settings);
            let mut settings = cache.clone().unwrap_or_default();
            settings.enabled = false;
            *cache = Some(settings);
        }
        self.update(|s| s.enabled = false);
        drop(lock(&self.cycle_lock));
        let _ = self.settle(None);
    }
}

/// Removes the login item through the plugin, which owns its path.
pub fn remove_login_item(app: &AppHandle) -> Result<(), String> {
    Autostart(app).disable()
}

/// One cycle after sleep when more than an interval has passed since the last check.
pub fn on_wake(app: &AppHandle) {
    let store = app.state::<WatchStore>();
    let every = period(app);
    let stale = store
        .snapshot()
        .last_check_at
        .as_deref()
        .and_then(signals::parse_ms)
        .is_none_or(|at| Utc::now().timestamp_millis() - at >= every.as_millis() as i64);
    if stale {
        store.notify.notify_one();
    }
}

/// The last state, or the default when nothing is managed yet.
pub fn current_state(app: &AppHandle) -> WatchState {
    app.try_state::<WatchStore>()
        .map(|store| store.snapshot())
        .unwrap_or_default()
}

/// True while local monitoring is enabled.
pub fn is_active(app: &AppHandle) -> bool {
    app.try_state::<WatchStore>()
        .is_some_and(|store| lock(&store.state).enabled)
}

pub fn set_interval(app: &AppHandle, minutes: u32) -> Result<(), String> {
    if !settings::valid_interval(minutes) {
        return Err("invalid_input".to_owned());
    }
    let store = app.state::<WatchStore>();
    store.set_settings(app, |s| s.every_minutes = minutes)?;
    store.reconfigure.store(true, Ordering::SeqCst);
    store.notify.notify_one();
    publish(app);
    Ok(())
}

/// Records the notify flag only; the macOS permission is asked for by its own command.
pub fn set_notify(app: &AppHandle, enabled: bool) -> Result<(), String> {
    app.state::<WatchStore>()
        .set_settings(app, |s| s.notify = enabled)?;
    publish(app);
    Ok(())
}

/// The most accepted rule ids a push may store.
pub const MAX_ACCEPTED: usize = 64;

/// The accepted ids as stored: well-formed rule ids only, first occurrence kept, at most
/// `MAX_ACCEPTED`.
pub fn clean_accepted(ids: Vec<String>) -> Vec<String> {
    let mut clean: Vec<String> = Vec::new();
    for id in ids {
        if context::rule_id_ok(&id) && !clean.contains(&id) {
            clean.push(id);
        }
    }
    clean.truncate(MAX_ACCEPTED);
    clean
}

/// The most UTF-16 units a typed question may carry: the input's `maxLength` and the TS
/// `.length` count the same units.
pub const MAX_QUESTION_UNITS: usize = 500;

/// The person's own question, as `watch_open_main` may carry it to the main window's composer.
/// Only the `chat` screen takes one. CR and LF fold to spaces, any other control character
/// refuses, the text is trimmed, an empty draft is nothing, and over 500 UTF-16 units refuses.
/// Held in memory only; never logged, never written.
pub fn clean_question(
    screen: OpenScreen,
    question: Option<String>,
) -> Result<Option<String>, String> {
    let Some(raw) = question else {
        return Ok(None);
    };
    if screen != OpenScreen::Chat {
        return Err("invalid_input".to_owned());
    }
    let folded: String = raw
        .chars()
        .map(|c| if c == '\r' || c == '\n' { ' ' } else { c })
        .collect();
    if folded.chars().any(char::is_control) {
        return Err("invalid_input".to_owned());
    }
    let trimmed = folded.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.encode_utf16().count() > MAX_QUESTION_UNITS {
        return Err("invalid_input".to_owned());
    }
    Ok(Some(trimmed.to_owned()))
}

/// The pushed "Do this next" step: `none` clears it; a kind with two well-formed ids stores it;
/// anything else is `invalid_input`.
pub fn clean_next(wire: NextWire) -> Result<Option<NextRow>, String> {
    if wire.kind == "none" {
        return Ok(None);
    }
    let kind = NextKind::parse(&wire.kind).ok_or_else(|| "invalid_input".to_owned())?;
    let report_id = wire
        .report_id
        .filter(|id| context::report_id_ok(id))
        .ok_or_else(|| "invalid_input".to_owned())?;
    let rule_id = wire
        .rule_id
        .filter(|id| context::rule_id_ok(id))
        .ok_or_else(|| "invalid_input".to_owned())?;
    Ok(Some(NextRow {
        report_id,
        rule_id,
        kind,
    }))
}

/// One profile push onto the settings file. `ai`, `accepted` and `next` keep the stored value
/// when absent; `accepted` is persisted only, no cycle reads it. Returns whether the judge line
/// must go: the AI switched off never leaves a model sentence behind.
pub fn apply_profile(
    settings: &mut WatchSettingsFile,
    profile: ExplainerProfile,
    ai: Option<WatchAi>,
    licensed: bool,
    accepted: Option<Vec<String>>,
    next: Option<Option<NextRow>>,
) -> bool {
    settings.profile = profile;
    let clears = !licensed || clears_judge(ai.as_ref());
    if let Some(ai) = ai {
        settings.ai = ai;
    }
    settings.licensed = licensed;
    if let Some(ids) = accepted {
        settings.accepted = clean_accepted(ids);
    }
    if let Some(next) = next {
        settings.next = next;
    }
    clears
}

/// True when a pushed AI pair has the switch off.
pub fn clears_judge(ai: Option<&WatchAi>) -> bool {
    ai.is_some_and(|a| !a.enabled)
}

/// The profile, the AI choice when sent, the webview's product gate, the accepted ids when
/// sent and the next step when sent. The product gate does not change local monitoring.
pub fn set_profile(
    app: &AppHandle,
    profile: ExplainerProfile,
    ai: Option<WatchAi>,
    licensed: bool,
    accepted: Option<Vec<String>>,
    next: Option<Option<NextRow>>,
) -> Result<(), String> {
    let store = app.state::<WatchStore>();
    let mut clears = false;
    store.set_settings(app, |s| {
        clears = apply_profile(s, profile, ai, licensed, accepted, next);
    })?;
    store.mark_gate_pushed();
    if clears {
        store.update(|s| s.judge = None);
    }
    publish(app);
    Ok(())
}

/// A baseline edit makes the judge's sentence stale: it goes before the refresh re-rates.
fn forget_judge(store: &WatchStore) {
    store.update(|s| s.judge = None);
}

/// "This is fine, I know it": re-baseline the signal and its siblings and count the answer;
/// three answers on one signal mute it until a full check sees a new change.
pub fn acknowledge(app: &AppHandle, signal: SignalId) -> Result<(), String> {
    let store = app.state::<WatchStore>();
    store.edit(
        app,
        Edit::Acknowledge {
            signal,
            at: cycle::iso(Utc::now()),
        },
    )?;
    note_signal(app, signal, SignalAction::Acknowledged);
    forget_judge(&store);
    request_refresh(app);
    Ok(())
}

/// Records the reviewed change against the displayed check and keeps future checks enabled.
pub fn acknowledge_observation(
    app: &AppHandle,
    signal: SignalId,
    expected: &WatchObservation,
) -> Result<(), String> {
    let store = app.state::<WatchStore>();
    let _switch = lock(&store.switch_change);
    let _cycle = store
        .cycle_lock
        .try_lock()
        .map_err(|_| "watch_busy".to_owned())?;
    let state = store.snapshot();
    require_observation(&state, expected)?;
    let reviewed = state
        .items
        .iter()
        .find(|item| item.signal_id == signal)
        .ok_or_else(|| "observation_changed".to_owned())?;
    let dir = data_dir(app).ok_or_else(|| "storage_unavailable".to_owned())?;
    // Accept the current observations without adding to the legacy acknowledgement mute count.
    store.apply_edit(
        Some(&dir),
        Edit::AnswerGate {
            signal,
            mine: true,
            at: cycle::iso(Utc::now()),
        },
    )?;
    note_signal(
        app,
        signal,
        if reviewed.gated {
            SignalAction::ThatWasMe
        } else {
            SignalAction::Acknowledged
        },
    );
    let group = signals::siblings(signal);
    store.update(|snapshot| {
        snapshot
            .items
            .retain(|item| !group.contains(&item.signal_id));
        snapshot.gated.retain(|id| !group.contains(id));
        snapshot.judge = None;
    });
    publish(app);
    // Release the cycle lock before issuing a wake. The next cycle takes it without waiting.
    drop(_cycle);
    request_refresh(app);
    Ok(())
}

pub fn answer_gate(app: &AppHandle, signal: SignalId, mine: bool) -> Result<(), String> {
    let store = app.state::<WatchStore>();
    store.edit(
        app,
        Edit::AnswerGate {
            signal,
            mine,
            at: cycle::iso(Utc::now()),
        },
    )?;
    note_signal(
        app,
        signal,
        if mine {
            SignalAction::ThatWasMe
        } else {
            SignalAction::NotMine
        },
    );
    forget_judge(&store);
    request_refresh(app);
    Ok(())
}

/// The signals a "Not now" snoozes: the one it was pressed on, plus every other item that
/// justifies act now (neither gated nor snoozed), so no act-now state survives it (section 5).
pub fn snooze_targets(state: &WatchState, signal: SignalId) -> Vec<SignalId> {
    let mut targets = vec![signal];
    if state.rating != Rating::ActNow {
        return targets;
    }
    for item in &state.items {
        if !item.gated && item.snoozed_until.is_none() && !targets.contains(&item.signal_id) {
            targets.push(item.signal_id);
        }
    }
    targets
}

/// "Not now": caps the item, and every other act-now item, at keep_an_eye for 14 days.
pub fn snooze(app: &AppHandle, signal: SignalId) -> Result<(), String> {
    let store = app.state::<WatchStore>();
    let at = Utc::now();
    for target in snooze_targets(&store.snapshot(), signal) {
        store.edit(app, Edit::Snooze { signal: target, at })?;
        note_signal(app, target, SignalAction::Snoozed);
    }
    forget_judge(&store);
    request_refresh(app);
    Ok(())
}

/// A Talos fix just ran: changes within ten minutes of it are held for a cycle. Never waits on
/// a running cycle, so the fix sheet resolves at once. The cleared judge line is published at
/// once: no refresh cycle follows, so the window would otherwise keep the pre-fix sentence.
pub fn record_fix(app: &AppHandle) {
    if let Some(store) = app.try_state::<WatchStore>() {
        let _ = store.edit(
            app,
            Edit::RecordFix {
                at: cycle::iso(Utc::now()),
            },
        );
        forget_judge(&store);
        publish(app);
    }
    on_idle(app);
}

/// A closer watch: every 15 minutes for `minutes` (60 from the chat, 1440 after "turn Wi-Fi
/// back on"). A no-op while the watch is inactive.
pub fn close_watch(app: &AppHandle, minutes: u32) {
    if !is_active(app) {
        return;
    }
    let store = app.state::<WatchStore>();
    let _ = store.edit(
        app,
        Edit::CloseWatch {
            at: Utc::now(),
            minutes,
        },
    );
    let until = store.baseline(app).close_watch_until;
    store.update(|s| s.close_watch_until = until);
    store.reconfigure.store(true, Ordering::SeqCst);
    store.notify.notify_one();
    publish(app);
    let action = if minutes == cycle::CLOSE_WATCH_HOUR_MINUTES {
        ControlAction::CloserHour
    } else {
        ControlAction::CloserDay
    };
    note_control(app, action, Some(minutes));
}

/// The last context, or an empty one before the first cycle.
pub fn last_context(app: &AppHandle) -> WatchContext {
    let store = app.state::<WatchStore>();
    store.last_context().unwrap_or_else(|| {
        let settings = store.settings(app);
        context::to_watch_context(&context::ContextInput {
            previous_report: None,
            report: None,
            readings: &[],
            memory: &context::ContextMemory::default(),
            recent: &[],
            now: &cycle::iso(Utc::now()),
            os: crate::state::Os::Macos,
            os_version: "unknown",
            profile: settings.profile,
            cycle: types::WatchCycle {
                index: 0,
                minutes_since_full_check: 0,
                minutes_since_last_change: None,
                probes_left: cycle::MAX_MODEL_PROBES as u32,
            },
            last_verdict: None,
        })
    })
}

/// The plist paths of the Details rows with scope user_agent: what the move aside may bind.
pub fn user_agent_plists(items: &[WatchDetailsItem]) -> Vec<String> {
    items
        .iter()
        .filter(|row| row.scope == Some(DetailsScope::UserAgent))
        .filter_map(|row| row.plist_path.clone())
        .collect()
}

/// The user agents the watch flagged in its last cycle; none while the watch is inactive.
pub fn flagged_user_agents(app: &AppHandle) -> Vec<String> {
    if !is_active(app) {
        return Vec::new();
    }
    app.try_state::<WatchStore>()
        .map(|store| user_agent_plists(&store.details()))
        .unwrap_or_default()
}

/// The Details document: the new launch items and listeners from the last cycle plus whether
/// a Wi-Fi port exists, read from Rust's own hardware-ports listing.
pub fn details(
    app: &AppHandle,
    expected: Option<&WatchObservation>,
    signal: Option<SignalId>,
) -> Result<WatchDetails, String> {
    let store = app.state::<WatchStore>();
    let mut items = if let Some(expected) = expected {
        let _cycle = store
            .cycle_lock
            .try_lock()
            .map_err(|_| "watch_busy".to_owned())?;
        let state = store.snapshot();
        require_observation(&state, expected)?;
        if let Some(signal) = signal {
            if !state.items.iter().any(|item| item.signal_id == signal) {
                return Err("observation_changed".into());
            }
            store
                .details()
                .into_iter()
                .filter(|row| row.signal_id == signal || row.related_signal_ids.contains(&signal))
                .collect()
        } else {
            store.details()
        }
    } else {
        store.details()
    };
    for row in &mut items {
        row.security_product = row
            .program_path
            .as_deref()
            .and_then(security_software::product)
            .map(str::to_owned);
    }
    let listing = crate::exec::run(
        crate::exec::Bin::Networksetup,
        &["-listallhardwareports"],
        crate::exec::DEFAULT_TIMEOUT,
        &AtomicBool::new(false),
    )
    .map(|out| out.stdout)
    .unwrap_or_default();
    Ok(WatchDetails {
        items,
        wifi_available: crate::fix::inputs::wifi_available(&listing),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn review_requires_the_timestamp_and_index_of_the_current_completed_check() {
        let expected = WatchObservation {
            cycle_index: 4,
            checked_at: "2026-10-17T10:00:00Z".into(),
        };
        let mut state = WatchState {
            enabled: true,
            cycle_index: expected.cycle_index,
            last_check_at: Some(expected.checked_at.clone()),
            ..WatchState::default()
        };
        assert_eq!(require_observation(&state, &expected), Ok(()));
        state.checking = true;
        assert_eq!(
            require_observation(&state, &expected),
            Err("watch_busy".into())
        );
        state.checking = false;
        state.last_check_at = Some("2026-10-17T10:01:00Z".into());
        assert_eq!(
            require_observation(&state, &expected),
            Err("observation_changed".into())
        );
        state.last_check_at = Some(expected.checked_at.clone());
        state.cycle_index += 1;
        assert_eq!(
            require_observation(&state, &expected),
            Err("observation_changed".into())
        );
        state.enabled = false;
        assert_eq!(
            require_observation(&state, &expected),
            Err("watch_off".into())
        );
    }

    #[test]
    fn failed_baseline_write_leaves_the_live_baseline_and_cycle_edits_unchanged() {
        let store = WatchStore::default();
        let data = tempfile::tempdir().unwrap();
        let not_a_directory = data.path().join("regular-file");
        std::fs::write(&not_a_directory, b"file").unwrap();
        store.begin_cycle(None);
        assert!(
            store
                .apply_edit(
                    Some(&not_a_directory),
                    Edit::RecordFix {
                        at: "2026-10-17T10:00:00Z".into(),
                    }
                )
                .is_err()
        );
        assert_eq!(store.baseline_in(None).last_fix_at, None);
        assert!(lock(&store.edits).is_empty());
    }

    #[test]
    fn the_move_aside_binds_only_user_agent_rows_with_a_plist() {
        let row = |scope: Option<DetailsScope>, path: Option<&str>| WatchDetailsItem {
            scope,
            plist_path: path.map(str::to_owned),
            ..WatchDetailsItem::blank(SignalId::PersistenceNew)
        };
        let items = [
            row(
                Some(DetailsScope::UserAgent),
                Some("/Users/x/Library/LaunchAgents/a.plist"),
            ),
            row(
                Some(DetailsScope::SystemAgent),
                Some("/Library/LaunchAgents/b.plist"),
            ),
            row(
                Some(DetailsScope::SystemDaemon),
                Some("/Library/LaunchDaemons/c.plist"),
            ),
            row(Some(DetailsScope::UserAgent), None),
            row(None, Some("/Users/x/Library/LaunchAgents/d.plist")),
        ];
        assert_eq!(
            user_agent_plists(&items),
            ["/Users/x/Library/LaunchAgents/a.plist"]
        );
        assert!(user_agent_plists(&[]).is_empty());
        let fresh = WatchStore::default();
        assert!(
            user_agent_plists(&fresh.details()).is_empty(),
            "a store with no cycle has no Details"
        );
    }

    #[test]
    fn no_model_call_before_the_webview_pushes_the_licence_it_read() {
        let store = WatchStore::default();
        assert!(store.judge_held(), "a fresh process holds every model call");
        store.mark_gate_pushed();
        assert!(
            !store.judge_held(),
            "the first push lifts the hold for the process"
        );
    }

    #[test]
    fn a_main_window_open_asks_for_a_full_check_and_wakes_the_loop_without_a_manual_flag() {
        let store = WatchStore::default();
        store.request_full_check();
        assert!(store.full_check_requested.load(Ordering::SeqCst));
        assert!(
            !store.manual_requested.load(Ordering::SeqCst),
            "not the person's own check: the 60 s guard holds"
        );
        assert!(!store.refresh_requested.load(Ordering::SeqCst));
        let woken = tauri::async_runtime::block_on(async {
            tokio::time::timeout(Duration::from_millis(200), store.notify.notified())
                .await
                .is_ok()
        });
        assert!(woken, "the loop is woken");
    }

    /// Whether the loop's notify holds a permit, taken within a short wait.
    fn woken(store: &WatchStore) -> bool {
        tauri::async_runtime::block_on(async {
            tokio::time::timeout(Duration::from_millis(50), store.notify.notified())
                .await
                .is_ok()
        })
    }

    #[test]
    fn a_check_now_queues_one_check_and_a_press_while_one_runs_or_waits_queues_nothing() {
        let store = WatchStore::default();
        assert!(store.queue_check_now(), "the first press queues a check");
        assert!(store.manual_requested.load(Ordering::SeqCst));
        assert!(store.full_check_requested.load(Ordering::SeqCst));
        assert!(woken(&store));
        for _ in 0..3 {
            assert!(!store.queue_check_now(), "a press while one waits");
        }
        assert!(!woken(&store), "no permit for a second cycle");
        // The loop takes the request and the cycle runs.
        store.manual_requested.store(false, Ordering::SeqCst);
        store.full_check_requested.store(false, Ordering::SeqCst);
        store.update(|s| s.checking = true);
        for _ in 0..4 {
            assert!(!store.queue_check_now(), "a press while one runs");
        }
        assert!(!store.manual_requested.load(Ordering::SeqCst));
        assert!(!store.full_check_requested.load(Ordering::SeqCst));
        assert!(!woken(&store));
        // The cycle lands: the next press queues one again.
        store.update(|s| s.checking = false);
        assert!(store.queue_check_now());
        assert!(woken(&store));
    }

    #[test]
    fn a_launch_shows_the_first_run_sentence_only_with_no_saved_cycle() {
        assert!(first_run(true, false));
        assert!(!first_run(true, true));
        assert!(!first_run(false, false));
        assert!(!first_run(false, true));
        let now = Utc::now();
        let mut fresh = WatchState::default();
        launch_state(&mut fresh, true, &Baseline::new(), now);
        assert!(fresh.first_run, "a fresh baseline is a first run");
        assert_eq!(fresh.rating, Rating::Calm);
        let mut saved = Baseline::new();
        saved.cycle_index = 42;
        saved.last_rating = Rating::KeepAnEye;
        saved.rating_since = Some("2026-10-19T08:00:00.000Z".to_owned());
        saved.last_change_at = Some("2026-10-19T07:59:00.000Z".to_owned());
        let mut state = WatchState::default();
        launch_state(&mut state, true, &saved, now);
        assert!(!state.first_run, "a saved cycle is never a first run");
        assert_eq!((state.rating, state.cycle_index), (Rating::KeepAnEye, 42));
        assert_eq!(state.since, saved.rating_since);
        assert_eq!(state.last_change_at, saved.last_change_at);
        let mut off = WatchState::default();
        launch_state(&mut off, false, &Baseline::new(), now);
        assert!(!off.first_run, "an inactive watch has no first run");
    }

    #[test]
    fn a_saved_watch_file_reads_back_as_a_saved_cycle_and_a_missing_or_broken_one_does_not() {
        let dir =
            std::env::temp_dir().join(format!("talos-watch-mod-launch-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!has_saved_cycle(&baseline::load(&dir)), "no file");
        let mut saved = Baseline::new();
        saved.cycle_index = 1;
        baseline::save(&dir, &saved).unwrap();
        assert!(has_saved_cycle(&baseline::load(&dir)));
        std::fs::write(baseline::path(&dir), b"{").unwrap();
        assert!(!has_saved_cycle(&baseline::load(&dir)), "a broken file");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn turning_the_watch_on_shows_the_first_run_sentence_only_with_no_saved_cycle() {
        let store = WatchStore::default();
        activate(&store);
        assert!(store.snapshot().first_run, "no baseline in memory");
        let mut saved = Baseline::new();
        saved.cycle_index = 3;
        store.put_baseline(saved);
        activate(&store);
        assert!(!store.snapshot().first_run);
    }

    #[test]
    fn the_closed_enums_round_trip_their_wire_names() {
        for id in SignalId::ALL {
            assert_eq!(SignalId::parse(id.as_str()), Some(*id));
            assert_eq!(
                serde_json::to_string(id).unwrap(),
                format!("\"{}\"", id.as_str())
            );
        }
        assert_eq!(SignalId::ALL.len(), 67);
        assert_eq!(ProbeId::ALL.len(), 27);
        assert_eq!(ActionId::ALL.len(), 26);
        assert_eq!(WatchActionId::ALL.len(), 8);
        assert_eq!(
            WatchActionId::ALL.get(6..),
            Some(
                [
                    WatchActionId::MoveAsideUserAgent,
                    WatchActionId::PutBackUserAgent
                ]
                .as_slice()
            ),
            "the move aside and put back follow the six"
        );
        assert_eq!(FishyKind::ALL.len(), 10);
        assert_eq!(ProbeId::ALL.iter().filter(|p| p.rust_only()).count(), 3);
        assert!(ProbeId::AppSignatures.rust_only());
        assert_eq!(
            SignalId::ALL.get(51),
            Some(&SignalId::ShellStartupChanged),
            "the 16 new ids follow the 51"
        );
        assert_eq!(SignalId::ALL.last(), Some(&SignalId::PamAuthChanged));
        assert_eq!(ProbeId::ALL.get(21), Some(&ProbeId::ShellStartup));
        assert_eq!(ActionId::ALL.get(24), Some(&ActionId::LimitAirdrop));
        assert_eq!(FishyKind::parse("exposure"), Some(FishyKind::Exposure));
        assert_eq!(
            OpenScreen::parse("settings_watch"),
            Some(OpenScreen::SettingsWatch)
        );
        assert_eq!(OpenScreen::parse("chat"), Some(OpenScreen::Chat));
        assert_eq!(OpenScreen::parse("connect"), Some(OpenScreen::Connect));
        assert_eq!(OpenScreen::parse("coverage"), Some(OpenScreen::Coverage));
        assert_eq!(OpenScreen::parse("week"), Some(OpenScreen::Week));
        assert_eq!(OpenScreen::parse("watch"), Some(OpenScreen::Watch));
        assert_eq!(
            OpenScreen::parse("protection"),
            Some(OpenScreen::Protection)
        );
        assert_eq!(OpenScreen::ALL.len(), 9);
        assert_eq!(Grade::parse("at_risk"), Some(Grade::AtRisk));
        assert_eq!(NextKind::parse("details"), Some(NextKind::Details));
        assert_eq!(ProbeReason::ALL.len(), 11);
        assert_eq!(ProbeReason::SpotlightOff.as_str(), "spotlight_off");
        // DESIGN-AGENT section 4: the four activity enums.
        assert_eq!(ActivityStatus::ALL.len(), 3);
        assert_eq!(
            ActivityStatus::parse("failed"),
            Some(ActivityStatus::Failed)
        );
        assert_eq!(ProbeOutcomeWord::ALL.len(), 3);
        assert_eq!(
            ProbeOutcomeWord::parse("unavailable"),
            Some(ProbeOutcomeWord::Unavailable)
        );
        assert_eq!(RoundReason::ALL.len(), 4);
        assert_eq!(
            RoundReason::parse("cap_reached"),
            Some(RoundReason::CapReached)
        );
        assert_eq!(
            RoundReason::parse("no_provider"),
            Some(RoundReason::NoProvider)
        );
        assert_eq!(InvestigateRefusal::ALL.len(), 3);
        assert_eq!(
            InvestigateRefusal::parse("watch_off"),
            Some(InvestigateRefusal::WatchOff)
        );
        for reason in RoundReason::ALL {
            assert_eq!(
                serde_json::to_string(reason).unwrap(),
                format!("\"{}\"", reason.as_str())
            );
        }
        assert_eq!(RoundReason::parse("ai_on"), None);
        for reason in [
            UnavailableReason::NeedsFullDiskAccess,
            UnavailableReason::NeedsAutomationPermission,
            UnavailableReason::NeedsAdmin,
            UnavailableReason::PermissionDenied,
            UnavailableReason::ToolMissing,
            UnavailableReason::Timeout,
            UnavailableReason::ParseError,
            UnavailableReason::NotSupportedOnOs,
            UnavailableReason::CollectorError,
        ] {
            let word = serde_json::to_value(reason).unwrap();
            assert_eq!(
                serde_json::to_value(ProbeReason::from(reason)).unwrap(),
                word,
                "the nine wire words are shared"
            );
        }
        assert_eq!(ProbeReason::UnsignedBuild.as_str(), "unsigned_build");
        assert!(Rating::ActNow > Rating::Calm);
    }

    fn item(signal_id: SignalId, kind: FishyKind, gated: bool, snoozed: bool) -> WatchItem {
        WatchItem {
            signal_id,
            kind,
            severity: Severity::High,
            points: 6,
            change: Change::Appeared,
            changed_at: Some("2026-10-17T12:00:00.000Z".into()),
            gated,
            snoozed_until: snoozed.then(|| "2026-10-31T12:00:00.000Z".to_owned()),
            has_startup_entry: false,
            is_listener: false,
            action_ids: Vec::new(),
            model_sentence: None,
            model_provider: None,
        }
    }

    #[test]
    fn a_not_now_snoozes_every_act_now_item_and_only_the_pressed_one_otherwise() {
        let items = vec![
            item(
                SignalId::PersistenceNew,
                FishyKind::Persistence,
                false,
                false,
            ),
            item(
                SignalId::ListenerNewPorts,
                FishyKind::Listener,
                false,
                false,
            ),
            item(SignalId::RemoteAccessOn, FishyKind::Remote, true, false),
            item(SignalId::Firewall, FishyKind::Guard, false, true),
        ];
        let act = WatchState {
            rating: Rating::ActNow,
            items: items.clone(),
            ..WatchState::default()
        };
        assert_eq!(
            snooze_targets(&act, SignalId::PersistenceNew),
            vec![SignalId::PersistenceNew, SignalId::ListenerNewPorts],
            "the gated and the already snoozed items are left alone"
        );
        assert_eq!(
            snooze_targets(&act, SignalId::ListenerNewPorts),
            vec![SignalId::ListenerNewPorts, SignalId::PersistenceNew],
            "the pressed item comes first and is never repeated"
        );
        let look = WatchState {
            rating: Rating::KeepAnEye,
            items,
            ..WatchState::default()
        };
        assert_eq!(
            snooze_targets(&look, SignalId::PersistenceNew),
            vec![SignalId::PersistenceNew]
        );
        // Through the baseline: both listings end up snoozed with their siblings.
        let store = WatchStore::default();
        let at = Utc::now();
        for target in snooze_targets(&act, SignalId::PersistenceNew) {
            store
                .apply_edit(None, Edit::Snooze { signal: target, at })
                .unwrap();
        }
        let live = store.baseline_in(None);
        assert!(live.snoozed.contains_key(&SignalId::PersistenceNew));
        assert!(live.snoozed.contains_key(&SignalId::ListenerNewPorts));
        assert!(!live.snoozed.contains_key(&SignalId::RemoteAccessOn));
    }

    #[test]
    fn an_edit_never_waits_on_a_running_cycle_and_is_replayed_before_the_cycle_saves() {
        let store = WatchStore::default();
        let _cycle = store.cycle_lock.lock().unwrap();
        let copy = store.begin_cycle(None);
        assert!(store.cycle_running.load(Ordering::SeqCst));
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::scope(|scope| {
            scope.spawn(|| {
                store
                    .apply_edit(
                        None,
                        Edit::RecordFix {
                            at: "2026-10-17T12:00:00.000Z".into(),
                        },
                    )
                    .unwrap();
                store
                    .apply_edit(
                        None,
                        Edit::Snooze {
                            signal: SignalId::Sip,
                            at: Utc::now(),
                        },
                    )
                    .unwrap();
                tx.send(()).unwrap();
            });
            assert!(
                rx.recv_timeout(Duration::from_secs(2)).is_ok(),
                "the edits returned while the cycle held its lock"
            );
        });
        let live = store.baseline_in(None);
        assert_eq!(
            live.last_fix_at.as_deref(),
            Some("2026-10-17T12:00:00.000Z"),
            "the live baseline took the edit"
        );
        assert!(live.snoozed.contains_key(&SignalId::Sip));
        assert_eq!(copy.last_fix_at, None, "the cycle's copy predates it");
        assert_eq!(lock(&store.edits).len(), 2);

        let saved = store.finish_cycle(None, || true, copy).unwrap();
        assert_eq!(
            saved.last_fix_at.as_deref(),
            Some("2026-10-17T12:00:00.000Z"),
            "replayed before the save"
        );
        assert!(saved.snoozed.contains_key(&SignalId::Sip));
        assert!(!store.cycle_running.load(Ordering::SeqCst));
        assert!(lock(&store.edits).is_empty());
        store
            .apply_edit(
                None,
                Edit::RecordFix {
                    at: "2026-10-17T13:00:00.000Z".into(),
                },
            )
            .unwrap();
        assert!(
            lock(&store.edits).is_empty(),
            "outside a cycle nothing is queued"
        );
        assert_eq!(
            store.baseline_in(None).last_fix_at.as_deref(),
            Some("2026-10-17T13:00:00.000Z")
        );
    }

    #[test]
    fn a_recorded_fix_leaves_no_judge_line_in_the_snapshot_the_publish_sends() {
        let store = WatchStore::default();
        store.update(|s| {
            s.ai.enabled = true;
            s.judge = Some(JudgeLine {
                provider: ModelProvider::Chatgpt,
                at: "2026-10-17T11:48:00.000Z".into(),
                rating: Rating::Calm,
                reason: "The one thing still open is your unlocked disk.".into(),
            });
        });
        store
            .apply_edit(
                None,
                Edit::RecordFix {
                    at: "2026-10-17T12:00:00.000Z".into(),
                },
            )
            .unwrap();
        forget_judge(&store);
        let published = store.snapshot();
        assert_eq!(published.judge, None, "the window gets the cleared slot");
        assert_eq!(
            store.baseline_in(None).last_fix_at.as_deref(),
            Some("2026-10-17T12:00:00.000Z")
        );
    }

    #[test]
    fn a_cycle_finishing_after_the_watch_was_turned_off_writes_nothing() {
        let store = WatchStore::default();
        let copy = store.begin_cycle(None);
        store.clear_baseline(None).unwrap();
        assert!(store.finish_cycle(None, || false, copy).is_none());
        assert!(!store.cycle_running.load(Ordering::SeqCst));
    }

    #[test]
    fn the_removal_stop_turns_the_watch_off_in_memory_and_writes_nothing() {
        let dir =
            std::env::temp_dir().join(format!("talos-watch-mod-removal-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let store = WatchStore::default();
        let on = WatchSettingsFile {
            enabled: true,
            licensed: true,
            ..WatchSettingsFile::default()
        };
        store
            .apply_settings(&dir, on.clone(), |s| *s = on.clone())
            .unwrap();
        let mut baseline = Baseline::new();
        baseline.last_fix_at = Some("2026-10-20T10:00:00.000Z".into());
        baseline::save(&dir, &baseline).unwrap();
        store.put_baseline(baseline);
        store.manual_requested.store(true, Ordering::SeqCst);
        let before: Vec<(std::path::PathBuf, Vec<u8>)> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| {
                let path = e.unwrap().path();
                let bytes = std::fs::read(&path).unwrap();
                (path, bytes)
            })
            .collect();
        store.stop_in_memory();
        let cached = lock(&store.settings).clone().unwrap();
        assert!(!active(&cached));
        assert!(!store.snapshot().enabled);
        assert!(!store.manual_requested.load(Ordering::SeqCst));
        assert_eq!(
            store.baseline_in(None).last_fix_at,
            None,
            "the baseline is forgotten"
        );
        for (path, bytes) in before {
            assert_eq!(std::fs::read(&path).unwrap(), bytes, "{}", path.display());
        }
        // A cycle that finishes now reads the watch inactive and saves nothing.
        let copy = store.begin_cycle(None);
        assert!(
            store
                .finish_cycle(Some(&dir), || active(&cached), copy)
                .is_none()
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_cycle_finishing_after_the_watch_is_turned_off_writes_nothing() {
        let dir =
            std::env::temp_dir().join(format!("talos-watch-mod-licence-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let store = WatchStore::default();
        let mut copy = store.begin_cycle(Some(&dir));
        let at = DateTime::parse_from_rfc3339("2026-10-17T10:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        copy.last_fix_at = Some(cycle::iso(at));
        // The watch was turned off while the cycle ran.
        store.settle(Some(&dir)).unwrap();
        let settings = WatchSettingsFile::default();
        assert!(
            store
                .finish_cycle(Some(&dir), || active(&settings), copy)
                .is_none()
        );
        assert!(!store.cycle_running.load(Ordering::SeqCst));
        assert!(
            !baseline::path(&dir).exists(),
            "nothing recreated watch.json"
        );
        assert_eq!(store.baseline_in(Some(&dir)).last_fix_at, None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_settle_on_an_inactive_store_deletes_the_baseline_and_a_second_one_is_fine() {
        let dir =
            std::env::temp_dir().join(format!("talos-watch-mod-settle-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let mut baseline = Baseline::new();
        baseline.last_fix_at = Some("2026-10-17T10:00:00.000Z".into());
        baseline::save(&dir, &baseline).unwrap();
        assert!(baseline::path(&dir).exists());
        let store = WatchStore::default();
        store.put_baseline(baseline);
        store.manual_requested.store(true, Ordering::SeqCst);
        store.refresh_requested.store(true, Ordering::SeqCst);
        *lock(&store.investigate) = Some(("0123456789ab".into(), SignalId::PersistenceNew));
        lock(&store.last_investigation).insert(SignalId::PersistenceNew, Instant::now());
        lock(&store.probe_last_outcome).insert(ProbeId::Persistence, ProbeOutcomeWord::Changed);
        assert!(wants_wake(&store));
        store.remember_verdict(
            WatchVerdict {
                rating: Rating::ActNow,
                rating_reason: String::new(),
                based_on: Vec::new(),
                probes: Vec::new(),
                actions: Vec::new(),
            },
            Utc::now(),
            ModelProvider::Chatgpt,
        );
        assert_eq!(
            store.last_verdict_provider(),
            Some(ModelProvider::Chatgpt),
            "the provider is kept beside the verdict"
        );
        let ai = WatchAi {
            enabled: false,
            provider: Some(ModelProvider::Apple),
        };
        let next = NextRow {
            report_id: "r-1".into(),
            rule_id: "TL-MAC-001".into(),
            kind: NextKind::Fix,
        };
        store.update(|s| {
            s.enabled = true;
            s.licensed = false;
            s.every_minutes = 15;
            s.notify = false;
            s.rating = Rating::ActNow;
            s.cycle_index = 4;
            s.first_run = false;
            s.ai = ai;
            s.next = Some(next.clone());
            s.judge = Some(JudgeLine {
                provider: ModelProvider::Chatgpt,
                at: "2026-10-17T12:00:00.000Z".into(),
                rating: Rating::ActNow,
                reason: "A guard went off.".into(),
            });
            s.report = Some(ReportRow {
                report_id: "r-1".into(),
                scanned_at: "2026-10-17T10:00:00.000Z".into(),
                score: Some(72),
                grade: Some(Grade::Fair),
            });
        });
        store.settle(Some(&dir)).unwrap();
        assert!(!baseline::path(&dir).exists(), "watch.json is deleted");
        assert!(!store.manual_requested.load(Ordering::SeqCst));
        assert!(!store.refresh_requested.load(Ordering::SeqCst));
        assert!(lock(&store.investigate).is_none(), "the queued round goes");
        assert!(lock(&store.last_investigation).is_empty());
        assert!(lock(&store.probe_last_outcome).is_empty());
        assert!(!wants_wake(&store));
        assert!(store.last_verdict_for(Utc::now()).is_none());
        assert!(store.last_verdict_provider().is_none());
        let state = store.snapshot();
        assert_eq!(
            state,
            WatchState {
                enabled: true,
                licensed: false,
                every_minutes: 15,
                notify: false,
                ai,
                next: Some(next),
                ..WatchState::default()
            },
            "the switch, the interval, the notify flag, the licence flag, the AI pair and the \
             next step survive; the judge line and the report go"
        );
        assert!(lock(&store.baseline).is_none(), "the baseline is forgotten");
        assert!(store.settle(Some(&dir)).is_ok(), "a second settle is fine");
        assert!(store.settle(None).is_ok(), "no data folder is fine as well");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn local_watch_follows_the_switch_without_a_licence() {
        let case = |enabled: bool, licensed: bool| {
            active(&WatchSettingsFile {
                enabled,
                licensed,
                ..WatchSettingsFile::default()
            })
        };
        assert!(!case(false, false));
        assert!(!case(false, true), "a licence alone does not turn it on");
        assert!(case(true, false));
        assert!(case(true, true));
    }

    /// The signed install's executable, as the login-item tests compare it.
    const APP_EXE: &str = "/Applications/Talos Labs.app/Contents/MacOS/talos-desktop";
    /// A dev build's executable, which a stale agent may still start.
    const DEV_EXE: &str = "/Users/me/talos-labs/apps/desktop/src-tauri/target/debug/talos-desktop";

    /// A login item in memory: writes `program` as the plugin would, counts its writes and
    /// removals, and can refuse its read.
    struct FakeLoginItem {
        program: PathBuf,
        registered: std::cell::RefCell<Option<PathBuf>>,
        unreadable: bool,
        writes: std::cell::Cell<u32>,
        removals: std::cell::Cell<u32>,
    }

    impl Default for FakeLoginItem {
        fn default() -> Self {
            FakeLoginItem {
                program: PathBuf::from(APP_EXE),
                registered: std::cell::RefCell::new(None),
                unreadable: false,
                writes: std::cell::Cell::new(0),
                removals: std::cell::Cell::new(0),
            }
        }
    }

    impl LoginItem for FakeLoginItem {
        fn registered(&self) -> Result<Option<PathBuf>, String> {
            if self.unreadable {
                return Err("io".to_owned());
            }
            Ok(self.registered.borrow().clone())
        }

        fn enable(&self) -> Result<(), String> {
            self.writes.set(self.writes.get() + 1);
            *self.registered.borrow_mut() = Some(self.program.clone());
            Ok(())
        }

        fn disable(&self) -> Result<(), String> {
            self.removals.set(self.removals.get() + 1);
            *self.registered.borrow_mut() = None;
            Ok(())
        }
    }

    #[test]
    fn the_login_item_decision_reads_the_path_and_the_switch() {
        let app = Path::new(APP_EXE);
        let dev = Path::new(DEV_EXE);
        let cases = [
            (None, true, LoginItemChange::Write),
            (Some(app), true, LoginItemChange::Keep),
            (Some(dev), true, LoginItemChange::Write),
            (Some(Path::new("")), true, LoginItemChange::Write),
            (Some(app), false, LoginItemChange::Remove),
            (Some(dev), false, LoginItemChange::Remove),
            (None, false, LoginItemChange::Keep),
        ];
        for (registered, enabled, want) in cases {
            assert_eq!(login_item_change(app, registered, enabled), want);
        }
    }

    #[test]
    fn a_dev_build_leaves_an_installed_apps_agent_and_a_disk_image_run_touches_nothing() {
        let app = Path::new(APP_EXE);
        let dev = Path::new(DEV_EXE);
        let old_dev = Path::new("/Users/me/old/target/debug/talos-desktop");
        // (current, registered, enabled) -> change.
        let cases = [
            (dev, Some(app), true, LoginItemChange::Keep),
            (dev, Some(app), false, LoginItemChange::Keep),
            (dev, Some(old_dev), true, LoginItemChange::Write),
            (dev, None, true, LoginItemChange::Write),
            (dev, Some(dev), false, LoginItemChange::Remove),
            (app, Some(dev), true, LoginItemChange::Write),
        ];
        for (current, registered, enabled, want) in cases {
            assert_eq!(
                login_item_change(current, registered, enabled),
                want,
                "{current:?} over {registered:?} enabled {enabled}"
            );
        }
        let image = Path::new("/Volumes/Talos Labs/Talos Labs.app/Contents/MacOS/talos-desktop");
        let moved = Path::new(
            "/private/var/folders/xy/T/AppTranslocation/0A1B/d/Talos Labs.app/Contents/MacOS/talos-desktop",
        );
        for current in [image, moved] {
            for registered in [None, Some(app), Some(dev)] {
                for enabled in [true, false] {
                    assert_eq!(
                        login_item_change(current, registered, enabled),
                        LoginItemChange::Keep,
                        "{current:?} over {registered:?}"
                    );
                }
            }
        }
    }

    #[test]
    fn the_login_item_is_written_into_active_removed_out_of_it_and_left_alone_otherwise() {
        let app = Path::new(APP_EXE);
        let item = FakeLoginItem::default();
        assert_eq!(
            sync_login_item(&item, app, true),
            LoginItemChange::Write,
            "inactive to active writes"
        );
        assert_eq!(item.registered.borrow().as_deref(), Some(app));
        assert_eq!(
            sync_login_item(&item, app, true),
            LoginItemChange::Keep,
            "active again writes nothing"
        );
        assert_eq!(item.writes.get(), 1);
        assert_eq!(
            sync_login_item(&item, app, false),
            LoginItemChange::Remove,
            "active to inactive removes"
        );
        assert!(item.registered.borrow().is_none());
        assert_eq!(
            sync_login_item(&item, app, false),
            LoginItemChange::Keep,
            "inactive again removes nothing"
        );
        assert_eq!((item.writes.get(), item.removals.get()), (1, 1));
        let unreadable = FakeLoginItem {
            unreadable: true,
            ..FakeLoginItem::default()
        };
        assert_eq!(
            sync_login_item(&unreadable, app, true),
            LoginItemChange::Write,
            "an unreadable item is still written"
        );
        assert_eq!(
            sync_login_item(&unreadable, app, false),
            LoginItemChange::Remove,
            "and still removed"
        );
    }

    #[test]
    fn an_agent_left_by_a_dev_build_is_rewritten_to_this_executable_once() {
        let app = Path::new(APP_EXE);
        let item = FakeLoginItem::default();
        *item.registered.borrow_mut() = Some(PathBuf::from(DEV_EXE));
        assert_eq!(sync_login_item(&item, app, true), LoginItemChange::Write);
        assert_eq!(item.registered.borrow().as_deref(), Some(app));
        assert_eq!(
            sync_login_item(&item, app, true),
            LoginItemChange::Keep,
            "the rewritten agent matches and is left alone"
        );
        assert_eq!((item.writes.get(), item.removals.get()), (1, 0));
    }

    #[test]
    fn plist_program_reads_the_first_program_argument_the_plugin_writes() {
        let agent = format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
             <!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
             <plist version=\"1.0\"><dict>\
             <key>Label</key><string>Talos Labs</string>\
             <key>ProgramArguments</key><array><string>{DEV_EXE}</string><string>--watch</string></array>\
             <key>RunAtLoad</key><true/>\
             </dict></plist>"
        );
        assert_eq!(plist_program(agent.as_bytes()), PathBuf::from(DEV_EXE));
        let no_args = "<?xml version=\"1.0\"?><plist version=\"1.0\"><dict><key>Label</key><string>x</string></dict></plist>";
        assert_eq!(plist_program(no_args.as_bytes()), PathBuf::new());
        assert_eq!(plist_program(b"not a plist"), PathBuf::new());
    }

    #[test]
    fn a_profile_push_keeps_the_accepted_ids_without_the_field_and_replaces_them_with_it() {
        let stored = vec!["TL-MAC-001".to_owned()];
        let mut settings = WatchSettingsFile {
            accepted: stored.clone(),
            ..WatchSettingsFile::default()
        };
        let profile = ExplainerProfile::default();
        assert!(!apply_profile(
            &mut settings,
            profile,
            None,
            true,
            None,
            None
        ));
        assert_eq!(settings.accepted, stored, "None keeps the stored list");
        assert!(settings.licensed, "the gate still follows the push");
        apply_profile(&mut settings, profile, None, true, Some(Vec::new()), None);
        assert!(settings.accepted.is_empty(), "an empty list clears it");
        apply_profile(
            &mut settings,
            profile,
            None,
            false,
            Some(vec![
                "TL-MAC-010".to_owned(),
                "/Users/x".to_owned(),
                "TL-MAC-010".to_owned(),
                "TL-IOS-001".to_owned(),
                "TL-ANY-2b".to_owned(),
            ]),
            None,
        );
        assert_eq!(
            settings.accepted,
            vec!["TL-MAC-010".to_owned(), "TL-ANY-2b".to_owned()],
            "a bad id is dropped and a duplicate collapses, order kept"
        );
        assert!(!settings.licensed);
        let ai = WatchAi {
            enabled: false,
            provider: None,
        };
        assert!(
            apply_profile(&mut settings, profile, Some(ai), false, None, None),
            "the AI switched off clears the judge line"
        );
        assert_eq!(settings.ai, ai, "the AI choice still lands beside it");
        assert_eq!(settings.accepted.len(), 2);
        let on = WatchAi {
            enabled: true,
            provider: Some(ModelProvider::Chatgpt),
        };
        assert!(
            !apply_profile(&mut settings, profile, Some(on), true, None, None),
            "an available model with the switch on keeps it"
        );
        assert!(!clears_judge(None) && clears_judge(Some(&ai)) && !clears_judge(Some(&on)));
    }

    #[test]
    fn a_profile_push_keeps_the_next_step_without_the_field_and_clears_it_with_none() {
        let row = NextRow {
            report_id: "r-1".into(),
            rule_id: "TL-MAC-001".into(),
            kind: NextKind::Fix,
        };
        let mut settings = WatchSettingsFile {
            next: Some(row.clone()),
            ..WatchSettingsFile::default()
        };
        let profile = ExplainerProfile::default();
        apply_profile(&mut settings, profile, None, true, None, None);
        assert_eq!(
            settings.next,
            Some(row.clone()),
            "absent keeps the stored row"
        );
        apply_profile(&mut settings, profile, None, true, None, Some(None));
        assert_eq!(settings.next, None, "`none` clears it");
        let other = NextRow {
            rule_id: "TL-MAC-002".into(),
            ..row
        };
        apply_profile(
            &mut settings,
            profile,
            None,
            true,
            None,
            Some(Some(other.clone())),
        );
        assert_eq!(settings.next, Some(other));
    }

    fn wire(kind: &str, report_id: Option<&str>, rule_id: Option<&str>) -> NextWire {
        NextWire {
            kind: kind.to_owned(),
            report_id: report_id.map(str::to_owned),
            rule_id: rule_id.map(str::to_owned),
        }
    }

    #[test]
    fn clean_next_takes_none_and_a_well_formed_row_and_refuses_the_rest() {
        assert_eq!(clean_next(wire("none", None, None)), Ok(None));
        assert_eq!(
            clean_next(wire("fix", Some("r-1"), Some("TL-MAC-001"))),
            Ok(Some(NextRow {
                report_id: "r-1".into(),
                rule_id: "TL-MAC-001".into(),
                kind: NextKind::Fix,
            }))
        );
        for kind in ["show", "details"] {
            assert!(clean_next(wire(kind, Some("r-1"), Some("TL-ANY-2b"))).is_ok());
        }
        let bad = Err("invalid_input".to_owned());
        assert_eq!(
            clean_next(wire("fix", Some("r-1"), Some("/Users/x"))),
            bad,
            "a bad rule id"
        );
        assert_eq!(
            clean_next(wire("fix", Some("bad id!"), Some("TL-MAC-001"))),
            bad,
            "a bad report id"
        );
        assert_eq!(
            clean_next(wire("open", Some("r-1"), Some("TL-MAC-001"))),
            bad,
            "an unknown kind"
        );
        assert_eq!(clean_next(wire("fix", None, Some("TL-MAC-001"))), bad);
        assert_eq!(clean_next(wire("fix", Some("r-1"), None)), bad);
        let json: NextWire = serde_json::from_value(serde_json::json!({ "kind": "none" })).unwrap();
        assert_eq!(
            json,
            wire("none", None, None),
            "the ids are optional on the wire"
        );
        let json: NextWire = serde_json::from_value(
            serde_json::json!({ "kind": "fix", "reportId": "r-1", "ruleId": "TL-MAC-001" }),
        )
        .unwrap();
        assert_eq!(json.report_id.as_deref(), Some("r-1"));
    }

    #[test]
    fn clean_question_takes_a_chat_draft_only_and_counts_utf16_units() {
        let ok = |text: &str| clean_question(OpenScreen::Chat, Some(text.to_owned()));
        let bad = Err("invalid_input".to_owned());
        assert_eq!(clean_question(OpenScreen::Chat, None), Ok(None));
        assert_eq!(clean_question(OpenScreen::Home, None), Ok(None));
        assert_eq!(
            clean_question(OpenScreen::Home, Some("hi".into())),
            bad,
            "a question goes with chat only"
        );
        assert_eq!(clean_question(OpenScreen::Connect, Some("hi".into())), bad);
        assert_eq!(clean_question(OpenScreen::Watch, Some("hi".into())), bad);
        assert_eq!(ok("  What changed?  "), Ok(Some("What changed?".into())));
        assert_eq!(
            ok(" hi\r\nthere\n"),
            Ok(Some("hi  there".into())),
            "CR and LF fold to spaces before the trim"
        );
        assert_eq!(ok("   "), Ok(None), "an empty draft is nothing");
        assert_eq!(ok(""), Ok(None));
        assert_eq!(ok("a\u{0007}b"), bad, "a control character refuses");
        assert_eq!(ok("a\tb"), bad);
        assert_eq!(ok("a\u{007f}b"), bad);
        assert_eq!(
            ok("a\u{0085}b"),
            bad,
            "a C1 control (NEL) refuses too; the adapter strips the same Cc set before it sends"
        );
        assert_eq!(ok(&"a".repeat(500)), Ok(Some("a".repeat(500))));
        assert_eq!(ok(&"a".repeat(501)), bad);
        let smile = "\u{1F600}".repeat(250);
        assert_eq!(
            ok(&smile),
            Ok(Some(smile.clone())),
            "250 non-BMP: 500 units"
        );
        assert_eq!(ok(&"\u{1F600}".repeat(251)), bad, "251 non-BMP: 502 units");
        assert_eq!(MAX_QUESTION_UNITS, 500);
    }

    #[test]
    fn the_four_baseline_edits_forget_the_judge_line() {
        let judge = JudgeLine {
            provider: ModelProvider::Chatgpt,
            at: "2026-10-17T12:00:00.000Z".into(),
            rating: Rating::KeepAnEye,
            reason: "Two start-up changes in a day is unusual here.".into(),
        };
        for _ in 0..4 {
            let store = WatchStore::default();
            store.update(|s| s.judge = Some(judge.clone()));
            assert!(store.snapshot().judge.is_some());
            forget_judge(&store);
            assert_eq!(store.snapshot().judge, None);
        }
    }

    #[test]
    fn the_next_check_is_now_plus_the_interval() {
        let now = DateTime::parse_from_rfc3339("2026-10-17T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        assert_eq!(
            next_check_at(now, Duration::from_secs(60 * 60)),
            "2026-10-17T13:00:00.000Z"
        );
        assert_eq!(
            next_check_at(now, Duration::from_secs(15 * 60)),
            "2026-10-17T12:15:00.000Z"
        );
    }

    #[test]
    fn the_wait_is_the_interval_or_the_rest_of_the_pause() {
        let now = DateTime::parse_from_rfc3339("2026-10-17T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let hour = Duration::from_secs(60 * 60);
        assert_eq!(wait_for(hour, None, now), hour);
        assert_eq!(
            wait_for(hour, Some("2026-10-17T11:00:00.000Z"), now),
            hour,
            "a past pause changes nothing"
        );
        assert_eq!(
            wait_for(hour, Some("2026-10-17T14:00:00.000Z"), now),
            hour,
            "a pause further than the interval changes nothing"
        );
        assert_eq!(
            wait_for(hour, Some("2026-10-17T12:20:00.000Z"), now),
            Duration::from_secs(20 * 60),
            "the pause ends first"
        );
        assert_eq!(wait_for(hour, Some("nope"), now), hour);
    }

    #[test]
    fn a_pause_is_over_when_past_or_unreadable_and_a_timeout_ends_it() {
        let now = DateTime::parse_from_rfc3339("2026-10-17T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        assert!(pause_over(Some("2026-10-17T11:59:59.000Z"), now));
        assert!(pause_over(Some("2026-10-17T12:00:00.000Z"), now));
        assert!(!pause_over(Some("2026-10-17T12:00:01.000Z"), now));
        assert!(!pause_over(None, now));
        assert!(
            pause_over(Some("yesterday"), now),
            "a corrupt string never pins the window"
        );
        assert!(ends_pause(false, true));
        assert!(
            !ends_pause(true, true),
            "a wake runs the skip and cycle logic"
        );
        assert!(!ends_pause(false, false));
        assert!(!ends_pause(true, false));
    }

    #[test]
    fn a_pause_set_while_waiting_wakes_the_loop_and_shortens_the_next_wait() {
        let now = DateTime::parse_from_rfc3339("2026-10-17T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let every = Duration::from_secs(240 * 60);
        let store = WatchStore::default();
        assert_eq!(
            wait_for(every, store.snapshot().paused_until.as_deref(), now),
            every
        );
        apply_pause(&store, "2026-10-17T13:00:00.000Z".into());
        assert!(
            store.reconfigure.load(Ordering::SeqCst),
            "the wake is a reconfigure, so the loop re-reads the wait and runs no cycle"
        );
        let woken = tauri::async_runtime::block_on(async {
            tokio::time::timeout(Duration::from_millis(200), store.notify.notified())
                .await
                .is_ok()
        });
        assert!(woken, "the loop is woken at once");
        assert_eq!(
            wait_for(every, store.snapshot().paused_until.as_deref(), now),
            Duration::from_secs(60 * 60),
            "the re-read wait lands at the pause end, not 230 minutes later"
        );
        assert!(
            skip_wake(store.reconfigure.swap(false, Ordering::SeqCst), false),
            "nothing pending: the woken loop goes back to waiting"
        );
    }

    #[test]
    fn the_command_that_receives_the_raw_question_never_prints_it() {
        // tests/ai_no_logging.rs does not list commands.rs; this mirrors the TS grep in
        // tauri-watch.test.ts for the one Rust function that takes the question before clean_question.
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/src/commands.rs");
        let text = std::fs::read_to_string(path).unwrap_or_default();
        assert!(
            text.contains("fn watch_open_main"),
            "commands.rs holds watch_open_main"
        );
        for (number, line) in text.lines().enumerate() {
            if !line.to_lowercase().contains("question") {
                continue;
            }
            for needle in ["println!", "eprintln!", "dbg!"] {
                assert!(
                    !line.contains(needle),
                    "commands.rs:{}: {needle} on a line that mentions the question",
                    number + 1
                );
            }
        }
    }

    #[test]
    fn the_accepted_ids_are_capped_at_the_limit() {
        let many: Vec<String> = (0..MAX_ACCEPTED + 5)
            .map(|n| format!("TL-MAC-{n:03}"))
            .collect();
        let clean = clean_accepted(many.clone());
        assert_eq!(clean.len(), MAX_ACCEPTED);
        assert_eq!(clean.first(), many.first());
        assert_eq!(clean.get(MAX_ACCEPTED - 1), many.get(MAX_ACCEPTED - 1));
        assert_eq!(MAX_ACCEPTED, 64);
    }

    #[test]
    fn a_transition_is_a_start_a_stop_or_a_keep() {
        assert_eq!(transition(false, false), Transition::Keep);
        assert_eq!(transition(true, true), Transition::Keep);
        assert_eq!(transition(false, true), Transition::Start);
        assert_eq!(transition(true, false), Transition::Stop);
    }

    #[test]
    fn acknowledging_counts_the_listing_siblings_and_saturates() {
        let mut baseline = Baseline::new();
        Edit::Acknowledge {
            signal: SignalId::PersistenceNew,
            at: "2026-10-17T12:00:00.000Z".into(),
        }
        .apply(&mut baseline);
        assert_eq!(
            baseline.acknowledge_count.get(&SignalId::PersistenceSet),
            Some(&1)
        );
        assert_eq!(
            baseline.acknowledge_count.get(&SignalId::PersistenceNew),
            Some(&1)
        );
        baseline.acknowledge_count.insert(SignalId::Sip, u32::MAX);
        Edit::Acknowledge {
            signal: SignalId::Sip,
            at: "2026-10-17T12:00:00.000Z".into(),
        }
        .apply(&mut baseline);
        assert_eq!(
            baseline.acknowledge_count.get(&SignalId::Sip),
            Some(&u32::MAX)
        );
        Edit::AnswerGate {
            signal: SignalId::Firewall,
            mine: true,
            at: "2026-10-17T12:00:00.000Z".into(),
        }
        .apply(&mut baseline);
        assert_eq!(
            baseline.acknowledge_count.get(&SignalId::Firewall),
            None,
            "Yes, that was me is not a strike"
        );
        Edit::AnswerGate {
            signal: SignalId::Firewall,
            mine: false,
            at: "2026-10-17T12:00:00.000Z".into(),
        }
        .apply(&mut baseline);
        assert_eq!(
            baseline.gate_answers.get(&SignalId::Firewall),
            Some(&types::GateAnswer::NotMine)
        );
    }

    #[test]
    fn a_reconfigure_wake_runs_when_a_request_shares_its_permit() {
        assert!(
            skip_wake(true, false),
            "an interval change alone restarts the wait"
        );
        assert!(
            !skip_wake(true, true),
            "a coalesced check-now, refresh or window open still runs"
        );
        assert!(!skip_wake(false, false));
        assert!(!skip_wake(false, true));
    }

    #[test]
    fn the_default_state_is_off_and_first_run() {
        let state = WatchState::default();
        assert!(!state.enabled && state.first_run && !state.hidden_launch);
        assert!(!state.licensed);
        let json = serde_json::to_value(&state).unwrap();
        assert_eq!(json["everyMinutes"], 60);
        assert_eq!(json["hiddenLaunch"], false);
        assert_eq!(json["licensed"], false);
        let licensed = WatchState {
            licensed: true,
            ..WatchState::default()
        };
        assert_eq!(
            serde_json::to_value(&licensed).unwrap()["licensed"],
            true,
            "the state carries the licence flag to the webview"
        );
        assert_eq!(json["items"], serde_json::json!([]));
        assert_eq!(json["nextCheckAt"], serde_json::Value::Null);
        assert_eq!(json["lastChangeAt"], serde_json::Value::Null);
        assert_eq!(
            json["ai"],
            serde_json::json!({ "enabled": true, "provider": null })
        );
        assert_eq!(json["judge"], serde_json::Value::Null);
        assert_eq!(json["recentCount"], 0);
        assert_eq!(json["rulesSince"], serde_json::Value::Null);
        assert_eq!(json["report"], serde_json::Value::Null);
        assert_eq!(json["next"], serde_json::Value::Null);
        let text = serde_json::to_string(&state).unwrap();
        assert!(
            text.ends_with(
                "\"items\":[],\"nextCheckAt\":null,\"lastChangeAt\":null,\"ai\":{\"enabled\":true,\"provider\":null},\"judge\":null,\"recentCount\":0,\"rulesSince\":null,\"report\":null,\"next\":null}"
            ),
            "the new fields follow items in the contract's order: {text}"
        );
        let old: WatchState = serde_json::from_value(serde_json::json!({
            "enabled": true, "firstRun": false, "hiddenLaunch": false, "rating": "calm",
            "since": null, "lastCheckAt": null, "checking": false, "cycleIndex": 3,
            "everyMinutes": 60, "notify": true, "pausedUntil": null, "closeWatchUntil": null,
            "unavailable": [], "gated": [], "items": []
        }))
        .unwrap();
        assert_eq!(old.judge, None, "a pre-change document still parses");
        assert_eq!(old.recent_count, 0);
        let store = WatchStore::default();
        assert_eq!(store.snapshot(), state);
        store.update(|s| s.checking = true);
        assert!(store.snapshot().checking);
        assert!(store.last_verdict_for(Utc::now()).is_none());
    }

    // ---------- DESIGN-AGENT: the investigation request and the closer watch ----------

    #[test]
    fn the_refusal_order_is_watch_off_then_no_item_then_busy() {
        assert_eq!(
            investigate_refusal(false, false, true),
            Some(InvestigateRefusal::WatchOff)
        );
        assert_eq!(
            investigate_refusal(false, true, false),
            Some(InvestigateRefusal::WatchOff)
        );
        assert_eq!(
            investigate_refusal(true, false, true),
            Some(InvestigateRefusal::NoItem)
        );
        assert_eq!(
            investigate_refusal(true, true, true),
            Some(InvestigateRefusal::Busy)
        );
        assert_eq!(investigate_refusal(true, true, false), None);
        assert!(
            probes::investigation_set(SignalId::LoginItemsCount).is_empty(),
            "a login-items item has no rows, so the request answers no_item"
        );
    }

    #[test]
    fn a_pending_round_answers_its_id_to_the_same_signal_and_busy_to_another() {
        let pending = ("0123456789ab".to_owned(), SignalId::PersistenceNew);
        assert_eq!(
            pending_answer(Some(&pending), SignalId::PersistenceNew),
            Some(Ok("0123456789ab".to_owned()))
        );
        assert_eq!(
            pending_answer(Some(&pending), SignalId::Firewall),
            Some(Err(InvestigateRefusal::Busy))
        );
        assert_eq!(pending_answer(None, SignalId::Firewall), None);
        let refused = refused(InvestigateRefusal::Busy);
        assert!(!refused.queued);
        assert_eq!(refused.reason, Some(InvestigateRefusal::Busy));
        assert_eq!(
            refused.round_id.len(),
            12,
            "a refusal still carries a fresh id"
        );
    }

    #[test]
    fn a_queued_investigation_wakes_the_loop_like_a_manual_check() {
        let store = WatchStore::default();
        assert!(!wants_wake(&store));
        *lock(&store.investigate) = Some(("0123456789ab".into(), SignalId::Firewall));
        assert!(wants_wake(&store));
        lock(&store.investigate).take();
        assert!(!wants_wake(&store));
        store.refresh_requested.store(true, Ordering::SeqCst);
        assert!(wants_wake(&store));
        store.refresh_requested.store(false, Ordering::SeqCst);
        store.manual_requested.store(true, Ordering::SeqCst);
        assert!(wants_wake(&store));
    }

    #[test]
    fn a_reconfigure_wake_that_shares_its_permit_with_a_queued_investigation_still_runs() {
        // close_watch sets reconfigure and notifies; watch_investigate lands before the loop
        // wakes. Notify holds one permit, so the loop sees one wake and must not skip it.
        let store = WatchStore::default();
        assert!(!pending_request(&store));
        assert!(skip_wake(true, pending_request(&store)));
        *lock(&store.investigate) = Some(("0123456789ab".into(), SignalId::Firewall));
        assert!(pending_request(&store));
        assert!(
            !skip_wake(true, pending_request(&store)),
            "a queued round counts as pending on a reconfigure wake"
        );
        lock(&store.investigate).take();
        store.full_check_requested.store(true, Ordering::SeqCst);
        assert!(pending_request(&store), "a full check still counts");
        store.full_check_requested.store(false, Ordering::SeqCst);
        store.manual_requested.store(true, Ordering::SeqCst);
        assert!(pending_request(&store));
        store.manual_requested.store(false, Ordering::SeqCst);
        store.refresh_requested.store(true, Ordering::SeqCst);
        assert!(pending_request(&store));
    }

    #[test]
    fn a_close_watch_edit_for_an_hour_lands_an_hour_out_and_is_replayed_onto_a_running_cycle() {
        let at = DateTime::parse_from_rfc3339("2026-10-17T12:00:00.000Z")
            .unwrap()
            .with_timezone(&Utc);
        let store = WatchStore::default();
        store
            .apply_edit(
                None,
                Edit::CloseWatch {
                    at,
                    minutes: cycle::CLOSE_WATCH_HOUR_MINUTES,
                },
            )
            .unwrap();
        assert_eq!(
            store.baseline_in(None).close_watch_until.as_deref(),
            Some("2026-10-17T13:00:00.000Z")
        );
        let copy = store.begin_cycle(None);
        assert_eq!(
            copy.close_watch_until.as_deref(),
            Some("2026-10-17T13:00:00.000Z")
        );
        store
            .apply_edit(
                None,
                Edit::CloseWatch {
                    at,
                    minutes: cycle::CLOSE_WATCH_DAY_MINUTES,
                },
            )
            .unwrap();
        let saved = store.finish_cycle(None, || true, copy).unwrap();
        assert_eq!(
            saved.close_watch_until.as_deref(),
            Some("2026-10-18T12:00:00.000Z"),
            "the day replayed onto the cycle's copy"
        );
        let hour_again = Edit::CloseWatch {
            at: at + chrono::Duration::hours(1),
            minutes: cycle::CLOSE_WATCH_HOUR_MINUTES,
        };
        store.apply_edit(None, hour_again).unwrap();
        assert_eq!(
            store.baseline_in(None).close_watch_until.as_deref(),
            Some("2026-10-18T12:00:00.000Z"),
            "an hour never shortens the day"
        );
    }

    #[test]
    fn set_settings_with_an_equal_file_writes_nothing_and_a_changed_field_one_line() {
        let dir = std::env::temp_dir().join(format!(
            "talos-watch-mod-settings-journal-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let store = WatchStore::default();
        // The lines written, minus the `day_started` line the store puts first.
        let lines = |dir: &Path| -> Vec<JournalEvent> {
            crate::journal::read(dir, None)
                .unwrap()
                .entries
                .into_iter()
                .map(|e| e.event)
                .filter(|e| !matches!(e, JournalEvent::DayStarted(_)))
                .collect()
        };
        let before = WatchSettingsFile::default();
        store.apply_settings(&dir, before.clone(), |_| {}).unwrap();
        assert!(lines(&dir).is_empty(), "an equal file writes nothing");
        store
            .apply_settings(&dir, before.clone(), |s| {
                s.accepted = vec!["TL-MAC-001".into()];
            })
            .unwrap();
        assert!(
            lines(&dir).is_empty(),
            "the accepted ids are not a journaled field"
        );
        store
            .apply_settings(&dir, before.clone(), |s| {
                s.notify = false;
                s.licensed = true;
                s.ai.provider = Some(ModelProvider::Chatgpt);
            })
            .unwrap();
        let written = lines(&dir);
        assert_eq!(written.len(), 1);
        assert_eq!(
            written[0],
            JournalEvent::WatchSettings(WatchSettings {
                enabled: false,
                every_minutes: 60,
                notify: false,
                licensed: true,
                ai: WatchAiSetting {
                    enabled: true,
                    provider: Some(ModelProvider::Chatgpt),
                },
            })
        );
        let now = settings::load(&dir);
        assert!(!now.notify && now.licensed);
        store
            .apply_settings(&dir, now, |s| s.notify = false)
            .unwrap();
        assert_eq!(lines(&dir).len(), 1, "the same value again writes nothing");
        assert!(!store.snapshot().notify);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
