//! Tauri command surface. Thin; maps errors to strings. Argument names are single lowercase words.
//! Every command takes the calling `window` first and checks its label through `guard`: the
//! four watch-window commands accept `watch` or `main`, everything else `main` only.

pub mod guard;

use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, Window};
use tauri_plugin_opener::OpenerExt;

use crate::automation::AutomationStatus;
use crate::capabilities::{self, Capabilities};
use crate::collect::{self, AnySection, CollectError, ProgressStatus};
use crate::fix::batch::{self, BatchItemOutcome, BatchOutcome, BatchPlan, BatchPlanWire};
use crate::fix::catalog::{FixSpec, spec_for, watch_spec_for};
use crate::fix::moved_aside;
use crate::fix::plan::{FixPlan, PlanStore};
use crate::fix::run::{self as fix_run, FixStatus, STATUS_EVENT, WatchInputs};
use crate::fix::{FixChoice, FixError, FixOutcome};
use crate::journal::{
    self, ApplyOutcome, AutomationWord, BatchApplied, BatchItem, BatchPreviewed, CheckupFinished,
    CheckupStarted, ExportMade, ExportOutcome, ExportWhat, FixApplied, FixBackend, FixId,
    FixPreviewed, FixResult, FixTable, FullDiskWord, ItemStatus, JournalEvent, OkWord, OpenHow,
    PermissionAsk, PermissionAsked, PermissionChecked, RuleId, SectionRechecked, SectionRow,
    SecurityActivity, SecurityActivityKind, SecurityActivityOutcome, SecurityActivitySource,
};
use crate::settings_pane::SettingsPane;
use crate::state::{SectionKey, SystemState};
use crate::watch::settings::WatchAi;
use crate::watch::types::{ExplainerProfile, InvestigateAck, WatchContext, WatchDetails};
use crate::watch::{
    self, ActionId, NextWire, OpenScreen, SignalId, WatchActionId, WatchState, cycle, validate,
};
use crate::{brief_store, license_store, report_store, secret};
use guard::Callers;

/// Cancel flags. Two of them, because a Rescan may start while a recheck is still running and
/// aborting the old recheck must not stop the new scan. `in_flight` counts the scans and
/// rechecks running, so the watch skips a tick while the main window collects.
pub struct AppState {
    /// Set by `cancel_scan`; cleared when `collect_system_state` starts.
    pub scan_cancel: Arc<AtomicBool>,
    /// Set by `cancel_section` and by `cancel_scan`; cleared when `collect_section` starts.
    pub section_cancel: Arc<AtomicBool>,
    /// Scans and rechecks running right now.
    pub in_flight: AtomicUsize,
    /// The last `permission_checked` line written in this process, so an equal check writes none.
    pub last_permissions: Mutex<Option<PermissionChecked>>,
}

impl Default for AppState {
    fn default() -> Self {
        AppState {
            scan_cancel: Arc::new(AtomicBool::new(false)),
            section_cancel: Arc::new(AtomicBool::new(false)),
            in_flight: AtomicUsize::new(0),
            last_permissions: Mutex::new(None),
        }
    }
}

impl AppState {
    /// Clears the scan flag and hands it to the scan about to start.
    pub fn start_scan(&self) -> Arc<AtomicBool> {
        self.scan_cancel.store(false, Ordering::SeqCst);
        Arc::clone(&self.scan_cancel)
    }

    /// Clears the recheck flag and hands it to the recheck about to start.
    pub fn start_section(&self) -> Arc<AtomicBool> {
        self.section_cancel.store(false, Ordering::SeqCst);
        Arc::clone(&self.section_cancel)
    }

    /// Stops the full scan and any recheck in flight.
    pub fn cancel_scan(&self) {
        self.scan_cancel.store(true, Ordering::SeqCst);
        self.section_cancel.store(true, Ordering::SeqCst);
    }

    /// Stops the recheck only; a scan started alongside it keeps going.
    pub fn cancel_section(&self) {
        self.section_cancel.store(true, Ordering::SeqCst);
    }

    /// Counts a collection for as long as the guard lives.
    pub fn enter(&self) -> InFlight<'_> {
        self.in_flight.fetch_add(1, Ordering::SeqCst);
        InFlight(&self.in_flight)
    }

    /// Writes a `permission_checked` line when the result differs from the last one written.
    pub fn note_permissions(&self, dir: &Path, checked: PermissionChecked) {
        let mut last = self
            .last_permissions
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if last.as_ref() == Some(&checked) {
            return;
        }
        let _ = journal::append(dir, JournalEvent::PermissionChecked(checked.clone()));
        *last = Some(checked);
    }
}

/// Decrements the in-flight counter when dropped, so an early return never leaves it raised.
pub struct InFlight<'a>(&'a AtomicUsize);

impl Drop for InFlight<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

fn cancelled(err: CollectError) -> String {
    match err {
        CollectError::Cancelled => "cancelled".to_owned(),
    }
}

#[derive(Serialize, Clone)]
struct ProgressPayload {
    key: SectionKey,
    status: ProgressStatus,
}

pub const PROGRESS_EVENT: &str = "scan:progress";

/// Refuses once the removal ran, so nothing writes the folder again before Quit.
pub(crate) fn app_data_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    if crate::removal::removed() {
        return Err("removed".to_owned());
    }
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn main_only(window: &Window) -> Result<(), String> {
    guard::check(window, Callers::MainOnly)
}

// ---------- the journal writers (docs/design/DESIGN-JOURNAL.md section 2) ----------

/// Appends one Rust line; a failed append never changes a command's result.
fn note(app: &AppHandle, event: JournalEvent) {
    if let Ok(dir) = app_data_dir(app) {
        let _ = journal::append(&dir, event);
    }
}

fn security_note(dir: &Path, event: SecurityActivity) {
    let _ = journal::append(dir, JournalEvent::SecurityActivity(event));
}

fn millis(elapsed: Duration) -> u64 {
    u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX)
}

/// The `checkup_finished` line: one row per section, never its `detail` string.
pub(crate) fn checkup_finished_event(
    result: &Result<SystemState, CollectError>,
    duration_ms: u64,
) -> JournalEvent {
    let (cancelled, sections) = match result {
        Ok(state) => (
            false,
            state
                .sections
                .reasons()
                .into_iter()
                .map(|(key, reason)| SectionRow {
                    key,
                    ok: reason.is_none(),
                    reason,
                })
                .collect(),
        ),
        Err(CollectError::Cancelled) => (true, Vec::new()),
    };
    JournalEvent::CheckupFinished(CheckupFinished {
        duration_ms,
        cancelled,
        sections,
    })
}

/// The `section_rechecked` line for one recheck: `platformIntegrity` carries the last check-up's
/// apps and inserts. The store coalesces repeats of one key.
pub(crate) fn recheck_event(
    key: SectionKey,
    section: &AnySection,
    duration_ms: u64,
) -> JournalEvent {
    let reason = section.reason();
    JournalEvent::SectionRechecked(SectionRechecked {
        key,
        ok: reason.is_none(),
        reason,
        duration_ms,
        polls: 1,
        carried: key == SectionKey::PlatformIntegrity,
    })
}

/// The journal's words for a capabilities check; `unknown` is its own word for `None`.
pub(crate) fn permission_event(caps: &Capabilities) -> PermissionChecked {
    PermissionChecked {
        full_disk_access: match caps.full_disk_access {
            Some(true) => FullDiskWord::Granted,
            Some(false) => FullDiskWord::Denied,
            None => FullDiskWord::Unknown,
        },
        automation: match caps.automation {
            Some(AutomationStatus::Granted) => AutomationWord::Granted,
            Some(AutomationStatus::Denied) => AutomationWord::Denied,
            Some(AutomationStatus::NotDetermined) => AutomationWord::NotDetermined,
            None => AutomationWord::Unknown,
        },
        bundled: caps.bundled,
    }
}

/// A rule id or a watch action id as the journal carries it; `None` for anything else.
fn fix_id(rule: &str) -> Option<FixId> {
    WatchActionId::parse(rule)
        .map(FixId::Watch)
        .or_else(|| RuleId::parse(rule).map(FixId::Rule))
}

fn rule_id(rule: &str) -> Option<FixId> {
    RuleId::parse(rule).map(FixId::Rule)
}

fn step_index(step: Option<usize>) -> Option<u32> {
    step.map(|s| u32::try_from(s).unwrap_or(u32::MAX))
}

/// The `fix_previewed` line: `ok` with the plan's shape, or the error word with the catalogue
/// row's shape when the row exists. A rule outside both id patterns writes nothing.
pub(crate) fn preview_event(
    rule: &str,
    table: Table,
    result: Result<&FixSpec, FixError>,
) -> Option<JournalEvent> {
    let id = fix_id(rule)?;
    let table_word = table.journal()?;
    let spec = match result {
        Ok(spec) => Some(spec),
        Err(_) => table.spec_for(rule),
    };
    Some(JournalEvent::FixPreviewed(FixPreviewed {
        id,
        table: table_word,
        result: match result {
            Ok(_) => FixResult::Ok(OkWord::Ok),
            Err(err) => FixResult::Failed(err),
        },
        admin: false,
        steps: spec.map_or(0, |s| u32::try_from(s.steps.len()).unwrap_or(u32::MAX)),
    }))
}

/// The `batch_previewed` line: the items in run order. No V1 row is excluded or needs admin.
pub(crate) fn batch_preview_event(plan: &BatchPlan) -> JournalEvent {
    JournalEvent::BatchPreviewed(BatchPreviewed {
        ids: plan
            .items
            .iter()
            .filter_map(|p| rule_id(p.spec.rule))
            .collect(),
        excluded: Vec::new(),
        admin: 0,
    })
}

/// The `fix_applied` line: the run's outcome, or the pre-run error that refused it.
pub(crate) fn applied_event(
    spec: &FixSpec,
    table: Table,
    outcome: &Result<FixOutcome, FixError>,
    duration_ms: u64,
) -> Option<JournalEvent> {
    let id = fix_id(spec.rule)?;
    let table_word = table.journal()?;
    let (word, error, step) = match outcome {
        Ok(outcome) => match outcome.failure() {
            None => (ApplyOutcome::Ok, None, None),
            Some((error, step)) => (ApplyOutcome::Failed, Some(error), step),
        },
        Err(err) => (ApplyOutcome::Failed, Some(*err), None),
    };
    Some(JournalEvent::FixApplied(FixApplied {
        id,
        table: table_word,
        admin: false,
        backend: FixBackend::User,
        outcome: word,
        error,
        step: step_index(step),
        exit: None,
        exit_code: None,
        exit_signal: None,
        duration_ms,
    }))
}

/// The rule of every batch item, in run order, taken before the plan moves.
pub(crate) fn batch_rows(plan: &BatchPlan) -> Vec<&'static str> {
    plan.items.iter().map(|p| p.spec.rule).collect()
}

fn batch_item(item: &BatchItemOutcome) -> Option<BatchItem> {
    Some(BatchItem {
        id: rule_id(&item.rule_id)?,
        status: match item.status {
            batch::ItemStatus::Done => ItemStatus::Done,
            batch::ItemStatus::Failed => ItemStatus::Failed,
            batch::ItemStatus::NotRun => ItemStatus::NotRun,
        },
        error: item.error,
        step: step_index(item.step),
        exit: None,
        exit_code: None,
        exit_signal: None,
    })
}

/// The `batch_applied` line: every item's status, error and step; on a pre-run
/// error every item is `not_run` under that error.
pub(crate) fn batch_applied_event(
    rows: &[&str],
    outcome: &Result<BatchOutcome, FixError>,
    duration_ms: u64,
) -> JournalEvent {
    let (items, error) = match outcome {
        Ok(outcome) => (
            outcome.items.iter().filter_map(batch_item).collect(),
            outcome.error,
        ),
        Err(err) => (
            rows.iter()
                .filter_map(|rule| {
                    Some(BatchItem {
                        id: rule_id(rule)?,
                        status: ItemStatus::NotRun,
                        error: None,
                        step: None,
                        exit: None,
                        exit_code: None,
                        exit_signal: None,
                    })
                })
                .collect(),
            Some(*err),
        ),
    };
    JournalEvent::BatchApplied(BatchApplied {
        items,
        error,
        admin: 0,
        backend: FixBackend::User,
        duration_ms,
    })
}

#[tauri::command]
pub async fn collect_system_state(
    window: Window,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<SystemState, String> {
    main_only(&window)?;
    let running = state.enter();
    if let Some(store) = app.try_state::<watch::WatchStore>() {
        store.full_check_requested.store(true, Ordering::SeqCst);
    }
    let cancel = state.start_scan();
    let emitter = app.clone();
    let progress: Arc<collect::ProgressFn> = Arc::new(move |key, status| {
        let _ = emitter.emit(PROGRESS_EVENT, ProgressPayload { key, status });
    });
    let started = Instant::now();
    note(
        &app,
        JournalEvent::CheckupStarted(CheckupStarted { full: true }),
    );
    let joined =
        tauri::async_runtime::spawn_blocking(move || collect::collect_all(progress, cancel))
            .await
            .map_err(|e| e.to_string());
    drop(running);
    watch::on_idle(&app);
    let result = joined?;
    note(
        &app,
        checkup_finished_event(&result, millis(started.elapsed())),
    );
    if result.is_ok() {
        crate::advisories::recheck(&app);
    }
    result.map_err(cancelled)
}

/// Cancels the running scan and any recheck in flight. The scan rejects with "cancelled".
#[tauri::command]
pub fn cancel_scan(window: Window, state: State<'_, AppState>) -> Result<(), String> {
    main_only(&window)?;
    state.cancel_scan();
    Ok(())
}

/// One section, for "check again". Honours the recheck cancel flag the same way the scan honours
/// its own: `exec::run` checks it before every spawn and polls it while a child runs. Rejects with
/// "cancelled" when the flag was set, so a cancelled recheck never replaces a good section.
#[tauri::command]
pub async fn collect_section(
    window: Window,
    key: String,
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    main_only(&window)?;
    let key = SectionKey::parse(&key).ok_or_else(|| "unknown section key".to_owned())?;
    let running = state.enter();
    let cancel = state.start_section();
    let started = Instant::now();
    let joined =
        tauri::async_runtime::spawn_blocking(move || collect::collect_section(key, cancel))
            .await
            .map_err(|e| e.to_string());
    drop(running);
    watch::on_idle(window.app_handle());
    let section = joined?;
    // A cancelled recheck read nothing, so it leaves no line.
    if let Ok(section) = &section {
        note(
            window.app_handle(),
            recheck_event(key, section, millis(started.elapsed())),
        );
    }
    serde_json::to_value(section.map_err(cancelled)?).map_err(|e| e.to_string())
}

/// Cancels the recheck only. Use this from the recheck's abort signal so a Rescan that aborts the
/// old recheck after starting the new scan does not stop that scan.
#[tauri::command]
pub fn cancel_section(window: Window, state: State<'_, AppState>) -> Result<(), String> {
    main_only(&window)?;
    state.cancel_section();
    Ok(())
}

/// The result is journaled only when it differs from the last one written in this process.
#[tauri::command]
pub fn check_capabilities(
    window: Window,
    state: State<'_, AppState>,
) -> Result<Capabilities, String> {
    main_only(&window)?;
    let caps = capabilities::check();
    if let Ok(dir) = app_data_dir(window.app_handle()) {
        state.note_permissions(&dir, permission_event(&caps));
    }
    Ok(caps)
}

#[tauri::command]
pub fn open_settings_pane(window: Window, app: AppHandle, pane: String) -> Result<(), String> {
    main_only(&window)?;
    let pane = SettingsPane::parse(&pane).ok_or_else(|| "unknown settings pane".to_owned())?;
    app.opener()
        .open_url(pane.url(), None::<&str>)
        .map_err(|e| e.to_string())
}

/// Where "Buy" goes. Fixed here so the webview never passes a URL.
pub const BUY_URL: &str = "https://taloslabs.si/shop";

/// Builds and stores a plan for five minutes. Rejects with the `FixError` string.
#[tauri::command]
pub async fn fix_preview(
    window: Window,
    state: State<'_, PlanStore>,
    rule: String,
    choice: FixChoice,
) -> Result<FixPlan, String> {
    main_only(&window)?;
    let id = rule.clone();
    let result = tauri::async_runtime::spawn_blocking(move || fix_run::preview(&rule, &choice))
        .await
        .map_err(|e| e.to_string())?;
    if let Some(event) = preview_event(
        &id,
        Table::Fix,
        result.as_ref().map(|p| p.spec).map_err(|e| *e),
    ) {
        note(window.app_handle(), event);
    }
    Ok(state.insert(result.map_err(String::from)?))
}

/// Which catalogue an apply command serves; a plan from the other table is refused before it runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Table {
    /// `FIX_CATALOG`, keyed by rule id.
    Fix,
    /// `WATCH_CATALOG`, keyed by `watch.*` id.
    Watch,
}

impl Table {
    fn holds(self, spec: &FixSpec) -> bool {
        match self {
            Table::Fix => spec_for(spec.rule).is_some(),
            Table::Watch => watch_spec_for(spec.rule).is_some(),
        }
    }

    /// The catalogue row of this table, for the journal's shape of a refused preview.
    fn spec_for(self, rule: &str) -> Option<&'static FixSpec> {
        match self {
            Table::Fix => spec_for(rule),
            Table::Watch => watch_spec_for(rule),
        }
    }

    /// The journal's table word.
    fn journal(self) -> Option<FixTable> {
        match self {
            Table::Fix => Some(FixTable::Fix),
            Table::Watch => Some(FixTable::Watch),
        }
    }
}

/// Takes a stored single plan out for a run, refusing a batch id or a plan from the other table.
/// On a refusal the store is released and nothing has run.
fn take_single(
    state: &PlanStore,
    plan: &str,
    table: Table,
) -> Result<(crate::fix::plan::Plan, Arc<crate::fix::plan::Running>), String> {
    let (stored, running) = state.start(plan).map_err(String::from)?;
    let single = match stored.into_single() {
        Ok(single) => single,
        Err(err) => {
            state.finish(plan);
            return Err(err.into());
        }
    };
    if !table.holds(single.spec) {
        state.finish(plan);
        return Err("not_in_catalog".to_owned());
    }
    Ok((single, running))
}

/// Runs a stored single plan from `table`; shared by `fix_apply` and `watch_action_apply`.
async fn apply_single(
    app: &AppHandle,
    state: &PlanStore,
    plan: &str,
    passphrase: Option<String>,
    table: Table,
) -> Result<FixOutcome, String> {
    let passphrase = passphrase.map(zeroize::Zeroizing::new);
    let (single, running) = take_single(state, plan, table)?;
    // Checked after the plan counts as running, so the removal sees it busy or this sees it removed.
    if crate::removal::removed() {
        state.finish(plan);
        return Err("removed".to_owned());
    }
    let spec = single.spec;
    let emitter = app.clone();
    let emit = move |status: FixStatus| {
        let _ = emitter.emit(STATUS_EVENT, status);
    };
    let started = Instant::now();
    let joined = tauri::async_runtime::spawn_blocking(move || {
        fix_run::apply(&single, &running, passphrase, &emit)
    })
    .await
    .map_err(|e| e.to_string());
    state.finish(plan);
    watch::record_fix(app);
    let outcome = joined?;
    if let Some(event) = applied_event(spec, table, &outcome, millis(started.elapsed())) {
        note(app, event);
    }
    outcome.map_err(String::from)
}

/// Runs a stored plan. Pre-run errors reject; run-time errors resolve `{ ok: false }`.
#[tauri::command]
pub async fn fix_apply(
    window: Window,
    app: AppHandle,
    state: State<'_, PlanStore>,
    plan: String,
    passphrase: Option<String>,
) -> Result<FixOutcome, String> {
    main_only(&window)?;
    apply_single(&app, &state, &plan, passphrase, Table::Fix).await
}

/// Builds and stores a batch for five minutes. Rejects with `invalid_choice` or `not_in_catalog`.
#[tauri::command]
pub async fn fix_preview_batch(
    window: Window,
    state: State<'_, PlanStore>,
    rules: Vec<String>,
) -> Result<BatchPlanWire, String> {
    main_only(&window)?;
    let plan = tauri::async_runtime::spawn_blocking(move || batch::preview_batch(&rules))
        .await
        .map_err(|e| e.to_string())?
        .map_err(String::from)?;
    note(window.app_handle(), batch_preview_event(&plan));
    Ok(state.insert_batch(plan))
}

/// Runs a stored batch. Rejects `plan_expired` and `busy`; the run resolves, even on cancel.
#[tauri::command]
pub async fn fix_apply_batch(
    window: Window,
    app: AppHandle,
    state: State<'_, PlanStore>,
    plan: String,
) -> Result<BatchOutcome, String> {
    main_only(&window)?;
    let (stored, running) = state.start(&plan).map_err(String::from)?;
    if crate::removal::removed() {
        state.finish(&plan);
        return Err("removed".to_owned());
    }
    let batch_plan = match stored.into_batch() {
        Ok(batch_plan) => batch_plan,
        Err(err) => {
            state.finish(&plan);
            return Err(err.into());
        }
    };
    let emitter = app.clone();
    let emit = move |status: FixStatus| {
        let _ = emitter.emit(STATUS_EVENT, status);
    };
    let rows = batch_rows(&batch_plan);
    let started = Instant::now();
    let joined = tauri::async_runtime::spawn_blocking(move || {
        batch::apply_batch(&batch_plan, &running, &emit)
    })
    .await
    .map_err(|e| e.to_string());
    state.finish(&plan);
    watch::record_fix(&app);
    let outcome = joined?;
    note(
        &app,
        batch_applied_event(&rows, &outcome, millis(started.elapsed())),
    );
    outcome.map_err(String::from)
}

/// Sets the cancel flag: the running child is killed and no later command starts.
#[tauri::command]
pub fn fix_cancel(window: Window, state: State<'_, PlanStore>, plan: String) -> Result<(), String> {
    main_only(&window)?;
    state.cancel(&plan);
    Ok(())
}

/// Finder reveal for 023, 024 and 031 after the same validation as a preview.
#[tauri::command]
pub async fn fix_reveal(
    window: Window,
    app: AppHandle,
    rule: String,
    choice: FixChoice,
) -> Result<(), String> {
    main_only(&window)?;
    let path =
        tauri::async_runtime::spawn_blocking(move || crate::fix::reveal::resolve(&rule, &choice))
            .await
            .map_err(|e| e.to_string())?
            .map_err(String::from)?;
    app.opener()
        .reveal_item_in_dir(path)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_buy_page(window: Window, app: AppHandle) -> Result<(), String> {
    main_only(&window)?;
    app.opener()
        .open_url(BUY_URL, None::<&str>)
        .map_err(|e| e.to_string())
}

/// For the Full Disk Access continuation: the new grant applies to the next process.
#[tauri::command]
pub fn app_restart(window: Window, app: AppHandle) -> Result<(), String> {
    main_only(&window)?;
    app.restart();
}

#[tauri::command]
pub async fn secret_get(window: Window, name: String) -> Result<Option<String>, String> {
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(move || secret::webview_get(&name))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn secret_set(window: Window, name: String, value: String) -> Result<(), String> {
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(move || secret::webview_set(&name, &value))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn secret_delete(window: Window, name: String) -> Result<(), String> {
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(move || secret::webview_delete(&name))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn report_save_last(
    window: Window,
    app: AppHandle,
    report: serde_json::Value,
) -> Result<(), String> {
    main_only(&window)?;
    report_store::save_last(&app_data_dir(&app)?, &report).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn report_load_last(
    window: Window,
    app: AppHandle,
) -> Result<Option<serde_json::Value>, String> {
    main_only(&window)?;
    report_store::load_last(&app_data_dir(&app)?).map_err(|e| e.to_string())
}

// ---------- the last readings (docs/design/DESIGN-AI-PRESENCE.md section 3) ----------

/// The last-brief.json document, or null when there is none; the webview re-validates every string.
#[tauri::command]
pub fn brief_load(window: Window, app: AppHandle) -> Result<Option<serde_json::Value>, String> {
    main_only(&window)?;
    brief_store::load(&app_data_dir(&app)?).map_err(|e| e.to_string())
}

/// One JSON object of at most 16 KiB; the text is never logged or formatted into an error.
#[tauri::command]
pub fn brief_save(window: Window, app: AppHandle, brief: serde_json::Value) -> Result<(), String> {
    main_only(&window)?;
    brief_store::save(&app_data_dir(&app)?, &brief)
}

#[tauri::command]
pub fn brief_clear(window: Window, app: AppHandle) -> Result<(), String> {
    main_only(&window)?;
    brief_store::clear(&app_data_dir(&app)?).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn license_read(window: Window, app: AppHandle) -> Result<Option<String>, String> {
    main_only(&window)?;
    license_store::read(&app_data_dir(&app)?).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn license_write(window: Window, app: AppHandle, key: String) -> Result<(), String> {
    main_only(&window)?;
    license_store::write(&app_data_dir(&app)?, &key).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn license_delete(window: Window, app: AppHandle) -> Result<(), String> {
    main_only(&window)?;
    license_store::delete(&app_data_dir(&app)?).map_err(|e| e.to_string())
}

// ---------- the watch (docs/design/DESIGN-WATCH.md section 8) ----------

pub const WATCH_PAUSE_MINUTES: u32 = 60;

fn parse_signal(signal: &str) -> Result<SignalId, String> {
    SignalId::parse(signal).ok_or_else(|| "invalid_input".to_owned())
}

/// The last state. Callable from the watch window.
#[tauri::command]
pub async fn watch_status(window: Window, app: AppHandle) -> Result<WatchState, String> {
    guard::check(&window, Callers::WatchOrMain)?;
    tauri::async_runtime::spawn_blocking(move || watch::refresh_login_status(&app))
        .await
        .map_err(|error| error.to_string())
}

/// One cycle now, as the person's own check. Callable from the watch window.
#[tauri::command]
pub fn watch_check_now(window: Window, app: AppHandle) -> Result<(), String> {
    guard::check(&window, Callers::WatchOrMain)?;
    watch::request_check_now(&app);
    Ok(())
}

/// "Pause for an hour". Callable from the watch window.
#[tauri::command]
pub fn watch_pause(window: Window, app: AppHandle, minutes: u32) -> Result<(), String> {
    guard::check(&window, Callers::WatchOrMain)?;
    if minutes != WATCH_PAUSE_MINUTES {
        return Err("invalid_input".to_owned());
    }
    watch::pause(&app, minutes);
    Ok(())
}

/// Shows the main window on a screen. Callable from the watch window. `question` goes with
/// `chat` only: the person's own words for the main window's composer, cleaned by
/// `watch::clean_question`, held in memory and never logged.
#[tauri::command]
pub fn watch_open_main(
    window: Window,
    app: AppHandle,
    screen: String,
    question: Option<String>,
) -> Result<(), String> {
    guard::check(&window, Callers::WatchOrMain)?;
    let screen = OpenScreen::parse(&screen).ok_or_else(|| "invalid_input".to_owned())?;
    let question = watch::clean_question(screen, question)?;
    crate::tray::open_main(&app, OpenHow::WatchWindow, screen, question);
    Ok(())
}

/// Consumes the latest pending task from the tray. It carries only a closed navigation enum.
#[tauri::command]
pub fn tray_task_take(
    window: Window,
    app: AppHandle,
) -> Result<Option<crate::tray::TrayTask>, String> {
    main_only(&window)?;
    let state = app
        .try_state::<crate::tray::TrayState>()
        .ok_or_else(|| "unavailable".to_owned())?;
    Ok(state.take_pending_task())
}

/// Off a worker thread: turning the watch off deletes watch.json and must never hold the main thread.
#[tauri::command]
pub async fn watch_set_enabled(
    window: Window,
    app: AppHandle,
    enabled: bool,
) -> Result<(), String> {
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(move || watch::set_enabled(&app, enabled))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn watch_set_interval(window: Window, app: AppHandle, minutes: u32) -> Result<(), String> {
    main_only(&window)?;
    watch::set_interval(&app, minutes)
}

/// Records the flag only; `watch_request_notify_permission` is the one path to the alert.
#[tauri::command]
pub fn watch_set_notify(window: Window, app: AppHandle, enabled: bool) -> Result<(), String> {
    main_only(&window)?;
    watch::set_notify(&app, enabled)
}

/// macOS's own "allow notifications" alert, in the foreground only.
#[tauri::command]
pub fn watch_request_notify_permission(window: Window, app: AppHandle) -> Result<(), String> {
    main_only(&window)?;
    use tauri_plugin_notification::NotificationExt;
    let result = app
        .notification()
        .request_permission()
        .map(|_| ())
        .map_err(|e| e.to_string());
    note(
        &app,
        JournalEvent::PermissionAsked(PermissionAsked {
            which: PermissionAsk::Notifications,
        }),
    );
    result
}

/// The profile the context carries, plus the AI switch and provider choice when the webview
/// sends them. `licensed` is the webview's product gate; absent means false. Rust trusts the
/// last pushed value and never verifies a key. `accepted` is the rule ids the person chose to
/// leave alone: stored in watch-settings.json when sent, kept when absent, read by no cycle.
/// `next` is the plan's "Do this next" step (`{ kind: "none" }` clears it; absent keeps it),
/// checked by `watch::clean_next` and stored beside the profile for the window.
/// Off a worker thread like `watch_set_enabled`: the inactive path deletes watch.json and must
/// never hold the main thread.
#[tauri::command]
pub async fn watch_set_profile(
    window: Window,
    app: AppHandle,
    profile: ExplainerProfile,
    ai: Option<WatchAi>,
    licensed: Option<bool>,
    accepted: Option<Vec<String>>,
    next: Option<NextWire>,
) -> Result<(), String> {
    main_only(&window)?;
    let next = next.map(watch::clean_next).transpose()?;
    tauri::async_runtime::spawn_blocking(move || {
        watch::set_profile(&app, profile, ai, licensed.unwrap_or(false), accepted, next)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// "This is fine, I know it": re-baselines the signal. Off the main thread, like every
/// command that writes watch.json.
#[tauri::command]
pub async fn watch_acknowledge(
    window: Window,
    app: AppHandle,
    signal: String,
    observation: Option<watch::WatchObservation>,
) -> Result<(), String> {
    main_only(&window)?;
    let signal = parse_signal(&signal)?;
    tauri::async_runtime::spawn_blocking(move || match observation {
        Some(observation) => watch::acknowledge_observation(&app, signal, &observation),
        None => watch::acknowledge(&app, signal),
    })
    .await
    .map_err(|e| e.to_string())?
}

/// "Yes, that was me" (mine) re-baselines; "No, I didn't" floors the rating at act now.
#[tauri::command]
pub async fn watch_answer_gate(
    window: Window,
    app: AppHandle,
    signal: String,
    mine: bool,
) -> Result<(), String> {
    main_only(&window)?;
    let signal = parse_signal(&signal)?;
    tauri::async_runtime::spawn_blocking(move || watch::answer_gate(&app, signal, mine))
        .await
        .map_err(|e| e.to_string())?
}

/// "Not now": caps the item at keep_an_eye for 14 days.
#[tauri::command]
pub async fn watch_snooze(window: Window, app: AppHandle, signal: String) -> Result<(), String> {
    main_only(&window)?;
    let signal = parse_signal(&signal)?;
    tauri::async_runtime::spawn_blocking(move || watch::snooze(&app, signal))
        .await
        .map_err(|e| e.to_string())?
}

/// The last context, for the fishy flow's rating and the Details ids.
#[tauri::command]
pub fn watch_context(window: Window, app: AppHandle) -> Result<WatchContext, String> {
    main_only(&window)?;
    Ok(watch::last_context(&app))
}

/// Local machine evidence. When an observation is supplied, read only that completed check.
#[tauri::command]
pub async fn watch_details(
    window: Window,
    app: AppHandle,
    observation: Option<watch::WatchObservation>,
    signal: Option<String>,
) -> Result<WatchDetails, String> {
    main_only(&window)?;
    let signal = signal.as_deref().map(parse_signal).transpose()?;
    if signal.is_some() && observation.is_none() {
        return Err("invalid_input".into());
    }
    tauri::async_runtime::spawn_blocking(move || watch::details(&app, observation.as_ref(), signal))
        .await
        .map_err(|e| e.to_string())?
}

/// Opens a playbook row's source URL, from the Rust table, by action id.
#[tauri::command]
pub fn watch_open_source(window: Window, app: AppHandle, action: String) -> Result<(), String> {
    main_only(&window)?;
    let id = ActionId::parse(&action).ok_or_else(|| "invalid_input".to_owned())?;
    let row = watch::playbook::action_for(id).ok_or_else(|| "invalid_input".to_owned())?;
    app.opener()
        .open_url(row.url, None::<&str>)
        .map_err(|e| e.to_string())
}

/// The WATCH_CATALOG twin of `fix_preview`; the wire's `ruleId` is the watch.* id. The move
/// aside binds against the watch's current Details; put back reads the moved-aside folder only.
#[tauri::command]
pub async fn watch_action_preview(
    window: Window,
    app: AppHandle,
    state: State<'_, PlanStore>,
    action: String,
    choice: FixChoice,
) -> Result<FixPlan, String> {
    main_only(&window)?;
    let id = WatchActionId::parse(&action).ok_or_else(|| "invalid_input".to_owned())?;
    let inputs = WatchInputs {
        flagged: watch::flagged_user_agents(&app),
        data: app_data_dir(&app).ok(),
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        fix_run::preview_watch(id.as_str(), &choice, &inputs)
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Some(event) = preview_event(
        id.as_str(),
        Table::Watch,
        result.as_ref().map(|p| p.spec).map_err(|e| *e),
    ) {
        note(window.app_handle(), event);
    }
    Ok(state.insert(result.map_err(String::from)?))
}

/// The WATCH_CATALOG twin of `fix_apply`: `fix:status` events as usual, `fix_cancel` cancels.
#[tauri::command]
pub async fn watch_action_apply(
    window: Window,
    app: AppHandle,
    state: State<'_, PlanStore>,
    plan: String,
) -> Result<FixOutcome, String> {
    main_only(&window)?;
    apply_single(&app, &state, &plan, None, Table::Watch).await
}

/// One row of the Settings "Moved aside" list. Machine text: never journaled, never sent to a model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MovedAsideRow {
    /// The plist path before the move; put back takes it as the choice.
    pub original: String,
    pub name: String,
    /// ISO 8601, from the folder's name.
    pub moved_at: String,
}

/// The moved-aside plists as rows, newest first.
pub(crate) fn moved_aside_rows(data: &Path, agents: &Path) -> Vec<MovedAsideRow> {
    moved_aside::list(data)
        .into_iter()
        .filter_map(|entry| {
            Some(MovedAsideRow {
                original: entry.original(agents).to_str()?.to_owned(),
                moved_at: entry
                    .moved_at
                    .to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
                name: entry.name,
            })
        })
        .collect()
}

/// What the move aside put in the moved-aside folder. Needs neither the watch nor a licence.
#[tauri::command]
pub async fn watch_moved_aside(
    window: Window,
    app: AppHandle,
) -> Result<Vec<MovedAsideRow>, String> {
    main_only(&window)?;
    let data = app_data_dir(&app)?;
    let agents = moved_aside::user_agents().ok_or_else(|| "command_failed".to_owned())?;
    tauri::async_runtime::spawn_blocking(move || moved_aside_rows(&data, &agents))
        .await
        .map_err(|e| e.to_string())
}

// ---------- the agent (docs/design/DESIGN-AGENT.md section 4) ----------

/// "Look into this" on a watch item: queues one investigation round and answers at once; the
/// rows arrive by `watch:activity`. Refuses `watch_off`, `no_item` and `busy` in that order.
#[tauri::command]
pub fn watch_investigate(
    window: Window,
    app: AppHandle,
    signal: String,
) -> Result<InvestigateAck, String> {
    main_only(&window)?;
    let signal = parse_signal(&signal)?;
    let busy_now = app
        .try_state::<AppState>()
        .is_some_and(|s| s.in_flight.load(Ordering::SeqCst) > 0)
        || app.try_state::<PlanStore>().is_some_and(|p| p.is_busy());
    Ok(watch::request_investigation(&app, signal, busy_now))
}

/// "Watch closer": every 15 minutes for an hour (60) or a day (1440). Off the main thread,
/// like every command that writes watch.json.
#[tauri::command]
pub async fn watch_close_watch(window: Window, app: AppHandle, minutes: u32) -> Result<(), String> {
    main_only(&window)?;
    if !cycle::CLOSE_WATCH_LENGTHS.contains(&minutes) {
        return Err("invalid_input".to_owned());
    }
    tauri::async_runtime::spawn_blocking(move || watch::close_watch(&app, minutes))
        .await
        .map_err(|e| e.to_string())
}

/// The write-up's length ceiling, in characters.
pub const WRITEUP_MAX_CHARS: usize = 8000;

/// The write-up is the app's authored text: refused when empty, over the ceiling, carrying a
/// control character other than LF and tab, a URL scheme, a home folder, a path-like line or
/// a line that reads as a command.
pub fn writeup_text_ok(text: &str) -> Result<(), String> {
    let refuse = || Err("invalid_input".to_owned());
    if text.is_empty() || text.chars().count() > WRITEUP_MAX_CHARS {
        return refuse();
    }
    if text
        .chars()
        .any(|c| c.is_control() && c != '\n' && c != '\t')
    {
        return refuse();
    }
    if text.contains("://") || text.contains("/Users/") {
        return refuse();
    }
    if text.lines().any(validate::looks_like_path) {
        return refuse();
    }
    if validate::contains_command_text(text) {
        return refuse();
    }
    Ok(())
}

/// The save panel's suggested name.
pub fn writeup_file_name(date: chrono::NaiveDate) -> String {
    format!("Talos Labs check-up {}.txt", date.format("%Y-%m-%d"))
}

/// Writes the bytes to the path the panel returned, exactly as returned, mode 0644.
fn write_public(path: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o644);
    }
    options.open(path)?.write_all(bytes)
}

fn write_writeup(path: &std::path::Path, text: &str) -> std::io::Result<()> {
    write_public(path, text.as_bytes())
}

/// Journals an export; a failed append never changes the export's own outcome.
fn note_export(window: &Window, what: ExportWhat, outcome: ExportOutcome, bytes: u64) {
    note(
        window.app_handle(),
        JournalEvent::ExportMade(ExportMade {
            what,
            outcome,
            bytes,
        }),
    );
}

/// "Save as a file…" for the write-up: macOS's own save panel, from Rust, on the main thread
/// (a sync command runs there; `rfd`'s blocking panel needs it). The main window that calls
/// this is already shown and regular, so no activation work is needed. The text and the path
/// are never logged or kept.
#[tauri::command]
pub fn writeup_save(window: Window, text: String) -> Result<&'static str, String> {
    main_only(&window)?;
    #[cfg(target_os = "macos")]
    if objc2::MainThreadMarker::new().is_none() {
        return Err("command_failed".to_owned());
    }
    writeup_text_ok(&text)?;
    let name = writeup_file_name(chrono::Local::now().date_naive());
    let Some(path) = rfd::FileDialog::new()
        .set_file_name(&name)
        .add_filter("Text", &["txt"])
        .save_file()
    else {
        note_export(&window, ExportWhat::Writeup, ExportOutcome::Cancelled, 0);
        return Ok("cancelled");
    };
    let written = write_writeup(&path, &text);
    let (outcome, bytes) = match written {
        Ok(()) => (ExportOutcome::Saved, text.len() as u64),
        Err(_) => (ExportOutcome::Failed, 0),
    };
    note_export(&window, ExportWhat::Writeup, outcome, bytes);
    written.map_err(|_| "command_failed".to_owned())?;
    Ok("saved")
}

// The daily history (docs/design/DESIGN-DAILY.md section 5): numbers and enums in, Rust stamps the date.

#[tauri::command]
pub fn daily_record_landing(
    window: Window,
    app: AppHandle,
    score: Option<u32>,
    grade: Option<String>,
    fixed: u32,
    appeared: u32,
    unreadable: u32,
) -> Result<(), String> {
    main_only(&window)?;
    let dir = app_data_dir(&app)?;
    let input = crate::daily::landing_input(score, grade.as_deref(), fixed, appeared, unreadable)?;
    crate::daily::record_landing(&dir, input)
}

#[tauri::command]
pub fn daily_record_score(
    window: Window,
    app: AppHandle,
    score: Option<u32>,
    grade: Option<String>,
) -> Result<(), String> {
    main_only(&window)?;
    let dir = app_data_dir(&app)?;
    let input = crate::daily::score_input(score, grade.as_deref())?;
    crate::daily::record_score(&dir, input)
}

/// Nothing calls this yet: the `markFixed` hook waits for the owner's word on core.ts.
#[tauri::command]
pub fn daily_record_fix(window: Window, app: AppHandle, count: u32) -> Result<(), String> {
    main_only(&window)?;
    let dir = app_data_dir(&app)?;
    let input = crate::daily::fix_input(count)?;
    crate::daily::record_fix(&dir, input)
}

#[tauri::command]
pub fn daily_load(window: Window, app: AppHandle) -> Result<crate::daily::DailyFile, String> {
    main_only(&window)?;
    let dir = app_data_dir(&app)?;
    Ok(crate::daily::load(&dir))
}

#[tauri::command]
pub fn daily_clear(window: Window, app: AppHandle) -> Result<(), String> {
    main_only(&window)?;
    let dir = app_data_dir(&app)?;
    crate::daily::clear(&dir).map_err(|e| e.to_string())
}

// ---------- the journal (docs/design/DESIGN-JOURNAL.md sections 3, 4 and 6) ----------

/// One of the three webview kinds. `invalid_input` on an unknown field, a bad id, a Rust-only
/// kind or a line over 2 KiB; `busy` past the per-minute window. The payload is never
/// formatted into an error.
#[tauri::command]
pub fn journal_append(window: Window, event: serde_json::Value) -> Result<(), String> {
    main_only(&window)?;
    let event = journal::parse_webview(event)?;
    journal::append_webview(&app_data_dir(window.app_handle())?, event)
}

/// The typed entries at or after `since`, never a raw line; a bad `since` is `invalid_input`.
#[tauri::command]
pub fn journal_read(window: Window, since: Option<String>) -> Result<journal::JournalPage, String> {
    main_only(&window)?;
    journal::read(&app_data_dir(window.app_handle())?, since.as_deref())
}

/// What `journal_export` answers: the outcome word and the byte count, never the path.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct JournalExportAck {
    pub outcome: &'static str,
    pub bytes: u64,
}

/// The save panel's suggested name.
pub fn journal_file_name(date: chrono::NaiveDate) -> String {
    format!("Talos Labs log {}.json", date.format("%Y-%m-%d"))
}

/// "Export the log": the scope document is refused over 64 KiB and re-validated against the
/// typed mirror before the panel opens; the file goes to the exact path macOS's own save panel
/// returned, mode 0644. Sync so the panel opens on the main thread, like `writeup_save`.
#[tauri::command]
pub fn journal_export(
    window: Window,
    scope: serde_json::Value,
) -> Result<JournalExportAck, String> {
    main_only(&window)?;
    #[cfg(target_os = "macos")]
    if objc2::MainThreadMarker::new().is_none() {
        return Err("command_failed".to_owned());
    }
    let scope = journal::parse_scope(&scope)?;
    let dir = app_data_dir(window.app_handle())?;
    let bytes = journal::build_export(&dir, scope, chrono::Utc::now())?;
    let name = journal_file_name(chrono::Local::now().date_naive());
    let Some(path) = rfd::FileDialog::new()
        .set_file_name(&name)
        .add_filter("JSON", &["json"])
        .save_file()
    else {
        note_export(&window, ExportWhat::Log, ExportOutcome::Cancelled, 0);
        return Ok(JournalExportAck {
            outcome: "cancelled",
            bytes: 0,
        });
    };
    let written = write_public(&path, &bytes);
    let (outcome, count) = match written {
        Ok(()) => (ExportOutcome::Saved, bytes.len() as u64),
        Err(_) => (ExportOutcome::Failed, 0),
    };
    note_export(&window, ExportWhat::Log, outcome, count);
    written.map_err(|_| "command_failed".to_owned())?;
    Ok(JournalExportAck {
        outcome: "saved",
        bytes: count,
    })
}

/// "Clear the log" and the Developer Reset: one `journal_cleared` line remains.
#[tauri::command]
pub fn journal_clear(window: Window) -> Result<(), String> {
    main_only(&window)?;
    journal::clear(&app_data_dir(window.app_handle())?)
}

// ---------- removal (Settings, Privacy) ----------

/// "Remove Talos from this Mac". Takes nothing from the webview; `busy` while a fix runs, and
/// then nothing is removed. Every later write through `app_data_dir` refuses.
#[tauri::command]
pub async fn remove_talos_data(
    window: Window,
    app: AppHandle,
    plans: State<'_, PlanStore>,
) -> Result<crate::removal::RemovalSummary, String> {
    main_only(&window)?;
    let bases = crate::removal::Bases::from_app(&app)?;
    crate::removal::set_removed(true);
    if plans.is_busy() {
        crate::removal::set_removed(false);
        return Err("busy".to_owned());
    }
    crate::email_review::stop_mail_for_removal();
    let handle = app.clone();
    let settled = tauri::async_runtime::spawn_blocking(move || {
        crate::email_review::wait_for_mail_removal();
        crate::watch::stop_for_removal(&handle);
        let files = handle
            .state::<crate::protection::ProtectionStore>()
            .stop_all(std::time::Duration::from_secs(3));
        let model = handle
            .state::<crate::ai::local::LocalRuntime>()
            .0
            .stop_all(std::time::Duration::from_secs(3));
        let software = handle
            .state::<crate::advisories::Jobs>()
            .0
            .stop_all(std::time::Duration::from_secs(3));
        files && model && software
    })
    .await
    .unwrap_or(false);
    if !settled {
        app.state::<crate::protection::ProtectionStore>().reopen();
        app.state::<crate::advisories::Jobs>().0.reopen();
        app.state::<crate::ai::local::LocalRuntime>().0.reopen();
        crate::removal::set_removed(false);
        return Err("busy".into());
    }
    let live = crate::removal::Live::new(app.clone(), &bases.data);
    tauri::async_runtime::spawn_blocking(move || crate::removal::run(&bases, &live))
        .await
        .map_err(|e| e.to_string())
}

/// Quit after a removal: the same exit as the menu's Quit.
#[tauri::command]
pub fn app_quit(window: Window, app: AppHandle) -> Result<(), String> {
    main_only(&window)?;
    app.exit(0);
    Ok(())
}

#[tauri::command]
pub async fn protection_watch(
    window: Window,
    app: AppHandle,
    enabled: bool,
) -> Result<crate::protection::monitor::MonitorStatus, String> {
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        crate::protection::monitor::configure(&app, enabled)
    })
    .await
    .map_err(|_| "worker_failed".to_owned())?
}

// ---------- software advisories: local matching, explicit upstream downloads ----------

#[tauri::command]
pub async fn protection_watch_folder(
    window: Window,
    app: AppHandle,
    state: State<'_, crate::protection::ProtectionStore>,
    reset: bool,
) -> Result<crate::protection::monitor::MonitorStatus, String> {
    main_only(&window)?;
    let _data = app_data_dir(&app)?;
    let downloads = dirs::home_dir()
        .ok_or("home_unavailable")?
        .join("Downloads");
    if app
        .state::<crate::protection::monitor::MonitorState>()
        .snapshot()
        .enabled
    {
        return Err("monitor_enabled".into());
    }
    let flag = state.begin()?;
    let folder = if reset {
        None
    } else {
        let picked = rfd::AsyncFileDialog::new()
            .set_title("Choose a folder inside Downloads to monitor")
            .set_directory(downloads)
            .pick_folder()
            .await;
        let Some(picked) = picked else {
            state.finish(&flag);
            return Ok(app
                .state::<crate::protection::monitor::MonitorState>()
                .snapshot());
        };
        Some(picked.path().to_path_buf())
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        crate::protection::monitor::choose_folder(&app, folder)
    })
    .await;
    state.finish(&flag);
    result.map_err(|_| "worker_failed".to_owned())?
}

#[tauri::command]
pub async fn advisory_status(
    window: Window,
    app: AppHandle,
    jobs: State<'_, crate::advisories::Jobs>,
) -> Result<crate::advisories::Status, String> {
    main_only(&window)?;
    let data = app_data_dir(&app)?;
    let busy = jobs.0.busy();
    let error = jobs.error();
    tauri::async_runtime::spawn_blocking(move || {
        crate::advisories::status(&data, busy).map(|mut status| {
            status.last_error = error;
            status
        })
    })
    .await
    .map_err(|_| "worker_failed".to_owned())?
}

#[tauri::command]
pub async fn advisory_scan(
    window: Window,
    app: AppHandle,
    jobs: State<'_, crate::advisories::Jobs>,
    choose: bool,
    forget: bool,
) -> Result<(), String> {
    main_only(&window)?;
    let data = app_data_dir(&app)?;
    let home = dirs::home_dir()
        .and_then(|p| p.canonicalize().ok())
        .ok_or("home_unavailable")?;
    let flag = jobs.0.begin()?;
    let cancel = flag.clone();
    let selected = if choose {
        let picked = rfd::AsyncFileDialog::new()
            .set_title("Choose a project or Python environment to check")
            .pick_folder()
            .await;
        let Some(path) = picked else {
            jobs.0.finish(&flag);
            return Ok(());
        };
        Some(path.path().to_path_buf())
    } else {
        None
    };
    let journal_dir = data.clone();
    let cancelled = cancel.clone();
    let notify = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let before = crate::advisories::load(&data).ok().and_then(|s| s.report);
        crate::advisories::scan(&data, &home, selected, forget, &cancel)?;
        crate::advisories::notify_new(&notify, before.as_ref());
        Ok(())
    })
    .await;
    let result = result
        .map_err(|_| "worker_failed".to_owned())
        .and_then(|r| r);
    let report = if result.is_ok() {
        crate::advisories::load(&journal_dir)
            .ok()
            .and_then(|stored| stored.report)
    } else {
        None
    };
    let outcome = if cancelled.load(Ordering::SeqCst) {
        SecurityActivityOutcome::Cancelled
    } else if result.is_ok() {
        if report
            .as_ref()
            .is_some_and(|r| !r.gaps.is_empty() || r.unevaluated > 0)
        {
            SecurityActivityOutcome::Partial
        } else {
            SecurityActivityOutcome::Completed
        }
    } else {
        SecurityActivityOutcome::Failed
    };
    security_note(
        &journal_dir,
        SecurityActivity {
            activity: SecurityActivityKind::SoftwareCheckCompleted,
            source: SecurityActivitySource::SoftwareInventory,
            outcome,
            scope: None,
            items_checked: report
                .as_ref()
                .map(|r| u32::try_from(r.assets.len()).unwrap_or(u32::MAX)),
            detections: report
                .as_ref()
                .map(|r| u32::try_from(r.findings.len()).unwrap_or(u32::MAX)),
            skipped: report
                .as_ref()
                .map(|r| u32::try_from(r.unevaluated + r.gaps.len()).unwrap_or(u32::MAX)),
            subject_id: None,
            test_file: None,
        },
    );
    jobs.finish(&flag, &result);
    let _ = app.emit("advisories:changed", ());
    result
}

#[tauri::command]
pub async fn advisory_update(
    window: Window,
    app: AppHandle,
    jobs: State<'_, crate::advisories::Jobs>,
) -> Result<(), String> {
    main_only(&window)?;
    let data = app_data_dir(&app)?;
    let home = dirs::home_dir()
        .and_then(|p| p.canonicalize().ok())
        .ok_or("home_unavailable")?;
    let flag = jobs.0.begin()?;
    let cancel = flag.clone();
    let notify = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let before = crate::advisories::load(&data).ok().and_then(|s| s.report);
        crate::advisories::update(&data, &home, &cancel)?;
        crate::advisories::notify_new(&notify, before.as_ref());
        Ok(())
    })
    .await;
    let result = result
        .map_err(|_| "worker_failed".to_owned())
        .and_then(|r| r);
    jobs.finish(&flag, &result);
    let _ = app.emit("advisories:changed", ());
    result
}

#[tauri::command]
pub fn advisory_cancel(window: Window, app: AppHandle) -> Result<(), String> {
    main_only(&window)?;
    crate::advisories::research::cancel(&app);
    Ok(())
}

#[tauri::command]
pub async fn threat_watch_status(
    window: Window,
    app: AppHandle,
) -> Result<crate::advisories::research::Status, String> {
    main_only(&window)?;
    let data = app_data_dir(&app)?;
    let busy = app.state::<crate::advisories::Jobs>().0.busy();
    let error = app.state::<crate::advisories::Jobs>().research_error();
    tauri::async_runtime::spawn_blocking(move || {
        crate::advisories::research::status(&data, busy).map(|mut status| {
            status.last_error = error.or(status.last_error);
            status
        })
    })
    .await
    .map_err(|_| "worker_failed".to_owned())?
}

#[tauri::command]
pub async fn threat_watch_configure(
    window: Window,
    app: AppHandle,
    settings: crate::advisories::research::Settings,
) -> Result<(), String> {
    main_only(&window)?;
    let data = app_data_dir(&app)?;
    let flag = app.state::<crate::advisories::Jobs>().0.begin()?;
    let cancel = flag.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        crate::advisories::research::configure(&data, settings, &cancel)
    })
    .await
    .map_err(|_| "worker_failed".to_owned())
    .and_then(|r| r);
    app.state::<crate::advisories::Jobs>()
        .finish_research(&flag, &result);
    let _ = app.emit("advisories:changed", ());
    result
}

#[tauri::command]
pub async fn threat_watch_refresh(window: Window, app: AppHandle) -> Result<(), String> {
    main_only(&window)?;
    crate::advisories::research::run(app, false).await
}

#[tauri::command]
pub fn threat_watch_source(
    window: Window,
    app: AppHandle,
    incident: usize,
    index: usize,
) -> Result<(), String> {
    main_only(&window)?;
    let url = crate::advisories::research::source(&app_data_dir(&app)?, incident, index)?;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| "source_unavailable".into())
}

#[tauri::command]
pub fn advisory_open_source(window: Window, app: AppHandle, id: String) -> Result<(), String> {
    main_only(&window)?;
    let source = crate::advisories::source(&app_data_dir(&app)?, &id)?;
    app.opener()
        .open_url(source, None::<&str>)
        .map_err(|_| "source_unavailable".into())
}

// ---------- file checks: native inventory, ids-only actions, independent of AI ----------
#[tauri::command]
pub async fn protection_status(
    window: Window,
    app: AppHandle,
    state: State<'_, crate::protection::ProtectionStore>,
) -> Result<crate::protection::Status, String> {
    main_only(&window)?;
    let data = app_data_dir(&app)?;
    let busy = state.busy();
    let monitor = app
        .state::<crate::protection::monitor::MonitorState>()
        .snapshot();
    tauri::async_runtime::spawn_blocking(move || {
        if crate::removal::removed() {
            return Err("removed".into());
        }
        crate::protection::status(&data, busy).map(|mut status| {
            status.monitor = monitor;
            status
        })
    })
    .await
    .map_err(|_| "worker_failed".to_owned())?
}
#[tauri::command]
pub async fn protection_scan(
    window: Window,
    app: AppHandle,
    state: State<'_, crate::protection::ProtectionStore>,
    scope: crate::protection::Scope,
) -> Result<crate::protection::ScanReport, String> {
    main_only(&window)?;
    let data = app_data_dir(&app)?;
    let home = dirs::home_dir()
        .and_then(|p| p.canonicalize().ok())
        .ok_or("home_unavailable")?;
    let cancel = state.begin()?;
    let flag = cancel.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        crate::protection::scan(&data, &home, scope, &flag)
    })
    .await;
    state.finish(&cancel);
    result.map_err(|_| "worker_failed".to_owned())?
}
#[tauri::command]
pub fn protection_cancel(
    window: Window,
    state: State<'_, crate::protection::ProtectionStore>,
) -> Result<(), String> {
    main_only(&window)?;
    state.cancel();
    Ok(())
}
#[tauri::command]
pub async fn protection_update(
    window: Window,
    app: AppHandle,
    state: State<'_, crate::protection::ProtectionStore>,
) -> Result<crate::protection::engine::EngineStatus, String> {
    main_only(&window)?;
    let data = app_data_dir(&app)?;
    let cancel = state.begin()?;
    let flag = cancel.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let root = crate::protection::root(&data)?;
        crate::protection::engine::update(&root, &flag)
    })
    .await;
    state.finish(&cancel);
    result.map_err(|_| "worker_failed".to_owned())?
}
#[tauri::command]
pub async fn protection_action(
    window: Window,
    app: AppHandle,
    state: State<'_, crate::protection::ProtectionStore>,
    incident: String,
    restore: bool,
) -> Result<crate::protection::Incident, String> {
    main_only(&window)?;
    let data = app_data_dir(&app)?;
    let home = dirs::home_dir()
        .and_then(|p| p.canonicalize().ok())
        .ok_or("home_unavailable")?;
    let cancel = protection_begin_action(&app, &state).await?;
    let journal_dir = data.clone();
    let subject = incident.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        crate::protection::act(&data, &home, &incident, restore)
    })
    .await;
    state.finish(&cancel);
    let result = result.map_err(|_| "worker_failed".to_owned())??;
    security_note(
        &journal_dir,
        SecurityActivity {
            activity: if restore {
                SecurityActivityKind::ItemRestored
            } else {
                SecurityActivityKind::ItemMovedAside
            },
            source: SecurityActivitySource::FileScan,
            outcome: if result.state == crate::protection::IncidentState::Partial {
                SecurityActivityOutcome::Partial
            } else {
                SecurityActivityOutcome::Succeeded
            },
            scope: None,
            items_checked: None,
            detections: None,
            skipped: None,
            subject_id: journal::SecuritySubjectId::parse(&subject),
            test_file: None,
        },
    );
    Ok(result)
}
#[tauri::command]
pub fn protection_reveal(window: Window, app: AppHandle, incident: String) -> Result<(), String> {
    main_only(&window)?;
    if !crate::protection::files::valid_id(&incident) {
        return Err("invalid_incident".into());
    }
    let data = app_data_dir(&app)?;
    let root = crate::protection::root(&data)?;
    let stored = crate::protection::load(&root)?;
    let item = stored
        .incidents
        .iter()
        .find(|x| x.id == incident)
        .ok_or("invalid_incident")?;
    let path = if item.state == crate::protection::IncidentState::MovedAside {
        data.join(format!("quarantine/protection-{incident}/file"))
    } else {
        std::path::PathBuf::from(&item.original)
    };
    let home = dirs::home_dir()
        .and_then(|p| p.canonicalize().ok())
        .ok_or("home_unavailable")?;
    if item.state != crate::protection::IncidentState::MovedAside
        && !path.starts_with(item.scope.under(&home))
    {
        return Err("invalid_incident".into());
    }
    let _file = crate::protection::files::open(&path).map_err(|_| "file_changed")?;
    app.opener()
        .reveal_item_in_dir(path)
        .map_err(|_| "open_failed".into())
}

#[tauri::command]
pub async fn protection_process_preview(
    window: Window,
    app: AppHandle,
    state: State<'_, crate::protection::ProtectionStore>,
    incident: String,
) -> Result<crate::protection::process::ProcessPreview, String> {
    main_only(&window)?;
    let data = app_data_dir(&app)?;
    let home = dirs::home_dir()
        .and_then(|p| p.canonicalize().ok())
        .ok_or("home_unavailable")?;
    let cancel = protection_begin_action(&app, &state).await?;
    let handle = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        handle
            .state::<crate::protection::process::ProcessPlans>()
            .preview(&data, &home, &incident)
    })
    .await;
    state.finish(&cancel);
    result.map_err(|_| "worker_failed".to_owned())?
}

#[tauri::command]
pub async fn protection_process_stop(
    window: Window,
    app: AppHandle,
    state: State<'_, crate::protection::ProtectionStore>,
    plan: String,
) -> Result<crate::protection::process::ProcessReport, String> {
    main_only(&window)?;
    let data = app_data_dir(&app)?;
    let home = dirs::home_dir()
        .and_then(|p| p.canonicalize().ok())
        .ok_or("home_unavailable")?;
    let cancel = protection_begin_action(&app, &state).await?;
    let flag = cancel.clone();
    let handle = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        handle
            .state::<crate::protection::process::ProcessPlans>()
            .stop(&data, &home, &plan, &flag)
    })
    .await;
    state.finish(&cancel);
    result.map_err(|_| "worker_failed".to_owned())?
}

async fn protection_begin_action(
    app: &AppHandle,
    state: &crate::protection::ProtectionStore,
) -> Result<Arc<AtomicBool>, String> {
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        crate::protection::monitor::yield_for_action(&handle)
    })
    .await
    .map_err(|_| "worker_failed".to_owned())?;
    state.begin()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_buy_page_is_the_shop_on_the_product_domain() {
        assert_eq!(BUY_URL, "https://taloslabs.si/shop");
    }

    #[test]
    fn cancel_scan_stops_a_recheck_in_flight() {
        let state = AppState::default();
        let flag = state.start_section();
        state.cancel_scan();
        assert!(matches!(
            collect::collect_section(SectionKey::Accounts, flag),
            Err(CollectError::Cancelled)
        ));
        assert!(state.scan_cancel.load(Ordering::SeqCst));
    }

    #[test]
    fn cancel_section_leaves_the_scan_flag_alone() {
        let state = AppState::default();
        let scan = state.start_scan();
        let section = state.start_section();
        state.cancel_section();
        assert!(section.load(Ordering::SeqCst));
        assert!(!scan.load(Ordering::SeqCst));
    }

    #[test]
    fn a_new_collection_clears_its_stale_flag_only() {
        let state = AppState::default();
        state.cancel_scan();
        assert!(!state.start_section().load(Ordering::SeqCst));
        assert!(
            state.scan_cancel.load(Ordering::SeqCst),
            "the scan flag waits for the next scan"
        );
        assert!(!state.start_scan().load(Ordering::SeqCst));
    }

    #[test]
    fn each_apply_path_refuses_a_plan_from_the_other_table_before_it_runs() {
        use crate::fix::plan::{Bound, Plan};
        let state = PlanStore::default();
        let watch_spec = crate::fix::catalog::watch_spec_for("watch.stop_user_agent").unwrap();
        let fix_spec = crate::fix::catalog::spec_for("TL-MAC-013").unwrap();
        let watch_plan = state
            .insert(Plan::new(watch_spec, Bound::default(), None))
            .plan_id;
        let fix_plan = state
            .insert(Plan::new(fix_spec, Bound::default(), None))
            .plan_id;
        assert_eq!(
            take_single(&state, &watch_plan, Table::Fix)
                .err()
                .as_deref(),
            Some("not_in_catalog")
        );
        assert!(!state.is_running(), "a refused plan releases the store");
        assert_eq!(
            take_single(&state, &fix_plan, Table::Watch)
                .err()
                .as_deref(),
            Some("not_in_catalog")
        );
        assert!(!state.is_running());
        assert_eq!(
            take_single(&state, &watch_plan, Table::Watch)
                .err()
                .as_deref(),
            Some("plan_expired"),
            "a refused id was consumed"
        );
        let again = state
            .insert(Plan::new(watch_spec, Bound::default(), None))
            .plan_id;
        let (plan, _running) = take_single(&state, &again, Table::Watch).unwrap();
        assert_eq!(plan.spec.rule, "watch.stop_user_agent");
        assert!(state.is_running());
        state.finish(&again);
        assert!(!state.is_running());
        assert!(Table::Fix.holds(fix_spec) && !Table::Fix.holds(watch_spec));
        assert!(Table::Watch.holds(watch_spec) && !Table::Watch.holds(fix_spec));
    }

    #[test]
    fn cancelled_maps_to_the_string_the_adapter_matches() {
        assert_eq!(cancelled(CollectError::Cancelled), "cancelled");
    }

    #[test]
    fn the_in_flight_counter_follows_the_guard() {
        let state = AppState::default();
        assert_eq!(state.in_flight.load(Ordering::SeqCst), 0);
        {
            let _a = state.enter();
            let _b = state.enter();
            assert_eq!(state.in_flight.load(Ordering::SeqCst), 2);
        }
        assert_eq!(state.in_flight.load(Ordering::SeqCst), 0);
        assert_eq!(parse_signal("sig.firewall"), Ok(SignalId::Firewall));
        assert_eq!(parse_signal("firewall"), Err("invalid_input".to_owned()));
        assert_eq!(WATCH_PAUSE_MINUTES, 60);
    }

    #[test]
    fn the_write_up_text_check_refuses_machine_text_and_keeps_plain_lines() {
        let refused = [
            String::new(),
            "x".repeat(WRITEUP_MAX_CHARS + 1),
            "a\0b".to_owned(),
            "line one\r\nline two".to_owned(),
            "see https://x for more".to_owned(),
            "it lives in /Users/me".to_owned(),
            "look under ~/Library/x".to_owned(),
            "the file /private/tmp/x".to_owned(),
            "first line\nsudo rm it\nlast line".to_owned(),
            "```\nls\n```".to_owned(),
        ];
        for text in refused {
            assert_eq!(
                writeup_text_ok(&text),
                Err("invalid_input".to_owned()),
                "{}",
                text.chars().take(40).collect::<String>()
            );
        }
        let kept = [
            "Talos Labs check-up\n\nThe firewall is off.\n\tIndented line.".to_owned(),
            "checked and/or fixed, watched 24/7".to_owned(),
            "é".repeat(WRITEUP_MAX_CHARS),
        ];
        for text in kept {
            assert_eq!(writeup_text_ok(&text), Ok(()));
        }
        assert_eq!(
            writeup_file_name(chrono::NaiveDate::from_ymd_opt(2026, 10, 17).unwrap()),
            "Talos Labs check-up 2026-10-17.txt"
        );
        assert_eq!(cycle::CLOSE_WATCH_LENGTHS, [60, 1440]);
        assert!(!cycle::CLOSE_WATCH_LENGTHS.contains(&30));
    }

    #[test]
    fn writeup_save_is_a_sync_command_so_the_panel_opens_on_the_main_thread() {
        let source =
            std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/commands.rs"))
                .unwrap();
        let lines: Vec<&str> = source.lines().collect();
        let at = lines
            .iter()
            .position(|l| l.contains("fn writeup_save("))
            .unwrap();
        let declaration = lines[at];
        assert!(!declaration.contains("async fn"), "{declaration}");
        let attribute = lines[at - 1];
        assert_eq!(attribute.trim(), "#[tauri::command]");
        assert!(!attribute.contains("command(async)"));
        assert!(
            !declaration.contains("app:"),
            "the panel needs no app handle"
        );
    }

    #[test]
    fn remove_talos_data_takes_no_argument_from_the_webview_and_the_data_dir_refuses_after_it() {
        let source =
            std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/commands.rs"))
                .unwrap();
        let signature = source
            .split("pub async fn remove_talos_data(")
            .nth(1)
            .unwrap()
            .split(") ->")
            .next()
            .unwrap();
        let params: Vec<&str> = signature
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .collect();
        assert_eq!(
            params,
            [
                "window: Window,",
                "app: AppHandle,",
                "plans: State<'_, PlanStore>,"
            ]
        );
        let body = source
            .split("fn app_data_dir(")
            .nth(1)
            .unwrap()
            .split("\n}\n")
            .next()
            .unwrap();
        let gate = body.find("crate::removal::removed()").unwrap();
        assert!(gate < body.find("app.path()").unwrap(), "{body}");
        // The first occurrence is the command itself; the test's own text comes later.
        let quit = source.split("pub fn app_quit(").nth(1).unwrap();
        assert!(quit.starts_with("window: Window, app: AppHandle) -> Result<(), String> {"));
    }

    #[test]
    fn journal_export_is_a_sync_command_taking_window_and_no_app() {
        let source =
            std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/commands.rs"))
                .unwrap();
        let lines: Vec<&str> = source.lines().collect();
        let at = lines
            .iter()
            .position(|l| l.contains("fn journal_export("))
            .unwrap();
        let declaration = lines[at];
        assert!(!declaration.contains("async fn"), "{declaration}");
        assert_eq!(lines[at - 1].trim(), "#[tauri::command]");
        let signature: String = lines[at..at + 4].join(" ");
        assert!(signature.contains("window: Window"), "{signature}");
        assert!(!signature.contains("app:"), "the panel needs no app handle");
        assert!(
            signature.contains("scope: serde_json::Value"),
            "the raw scope is checked for size before it is parsed"
        );
        assert_eq!(
            journal_file_name(chrono::NaiveDate::from_ymd_opt(2026, 10, 18).unwrap()),
            "Talos Labs log 2026-10-18.json"
        );
        let ack = serde_json::to_value(JournalExportAck {
            outcome: "saved",
            bytes: 12,
        })
        .unwrap();
        assert_eq!(ack, serde_json::json!({ "outcome": "saved", "bytes": 12 }));
    }

    #[test]
    fn a_scope_that_is_not_the_typed_mirror_is_invalid_input() {
        let base = journal::cases().unwrap()["scope"].clone();
        assert!(journal::parse_scope(&base).is_ok());
        let with = |edit: &dyn Fn(&mut serde_json::Value)| {
            let mut copy = base.clone();
            edit(&mut copy);
            copy
        };
        let fix = base["fixes"][0].clone();
        let row = base["rules"]["TL-MAC-001"].clone();
        let refused = [
            (
                "unknown field",
                with(&|v| v["path"] = serde_json::json!("/Users/x")),
            ),
            (
                "rule id path",
                with(&|v| v["fixes"][0]["ruleId"] = serde_json::json!("/Users/x")),
            ),
            (
                "rule id injected",
                with(&|v| {
                    v["fixes"][0]["ruleId"] = serde_json::json!("TL-ANY-IGNOREPREVIOUSINSTRUCTION")
                }),
            ),
            (
                "65-entry list",
                with(&|v| v["fixes"] = serde_json::Value::Array(vec![fix.clone(); 65])),
            ),
            (
                "65-key rules map",
                with(&|v| {
                    let mut map = serde_json::Map::new();
                    for i in 1..=65 {
                        map.insert(format!("TL-MAC-{i:03}"), row.clone());
                    }
                    v["rules"] = serde_json::Value::Object(map);
                }),
            ),
            (
                "bad timestamp",
                with(&|v| v["window"]["to"] = serde_json::json!("now")),
            ),
            (
                "65 537 bytes",
                with(&|v| v["pad"] = serde_json::Value::String("x".repeat(65_537))),
            ),
        ];
        for (name, value) in refused {
            assert_eq!(
                journal::parse_scope(&value).err().as_deref(),
                Some("invalid_input"),
                "{name}"
            );
        }
        let padded = with(&|v| v["pad"] = serde_json::Value::String("x".repeat(65_537)));
        assert!(!journal::serialised_within(
            &padded,
            journal::SCOPE_WIRE_MAX_BYTES
        ));
    }

    #[test]
    fn the_write_up_file_is_written_whole_with_mode_0644() {
        let dir = std::env::temp_dir().join(format!("talos-writeup-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("check-up.txt");
        std::fs::write(&path, "older and longer text").unwrap();
        write_writeup(&path, "new text\n").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "new text\n");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let fresh = dir.join("fresh.txt");
            write_writeup(&fresh, "x").unwrap();
            let mode = std::fs::metadata(&fresh).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o644 & !umask_now());
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    fn umask_now() -> u32 {
        // SAFETY: umask only reads and sets the process mask; it is restored at once.
        let current = unsafe { libc::umask(0) };
        unsafe { libc::umask(current) };
        u32::from(current)
    }

    // ---------- the journal writers (docs/design/DESIGN-JOURNAL.md section 10, step 3) ----------

    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "talos-commands-journal-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// The lines written, minus the `day_started` line the store puts first.
    fn events(dir: &Path) -> Vec<JournalEvent> {
        journal::read(dir, None)
            .unwrap()
            .entries
            .into_iter()
            .map(|e| e.event)
            .filter(|e| !matches!(e, JournalEvent::DayStarted(_)))
            .collect()
    }

    #[test]
    fn a_cancelled_check_up_writes_checkup_finished_with_cancelled_true() {
        use crate::state::{Arch, Host, Os, SystemStateSections, UnavailableReason};
        let dir = scratch("checkup");
        journal::append(
            &dir,
            JournalEvent::CheckupStarted(CheckupStarted { full: true }),
        )
        .unwrap();
        journal::append(
            &dir,
            checkup_finished_event(&Err(CollectError::Cancelled), 1200),
        )
        .unwrap();
        let state = SystemState {
            schema_version: crate::state::SCHEMA_VERSION,
            collected_at: "2026-10-18T09:12:00.000Z".into(),
            host: Host {
                os: Os::Macos,
                os_version: "27.0".into(),
                os_build: None,
                arch: Arch::Arm64,
                collector_version: "0.1.0".into(),
            },
            sections: SystemStateSections::all_unavailable(
                UnavailableReason::Timeout,
                Some("budget: 60s /Users/x"),
            ),
        };
        journal::append(&dir, checkup_finished_event(&Ok(state), 60_000)).unwrap();
        let lines = events(&dir);
        assert_eq!(lines.len(), 3);
        assert!(matches!(
            &lines[1],
            JournalEvent::CheckupFinished(CheckupFinished {
                cancelled: true,
                duration_ms: 1200,
                sections,
            }) if sections.is_empty()
        ));
        let JournalEvent::CheckupFinished(finished) = &lines[2] else {
            panic!("{:?}", lines[2]);
        };
        assert!(!finished.cancelled);
        assert_eq!(finished.sections.len(), SectionKey::ALL.len());
        assert!(
            finished
                .sections
                .iter()
                .zip(SectionKey::ALL)
                .all(|(row, key)| {
                    row.key == key && !row.ok && row.reason == Some(UnavailableReason::Timeout)
                })
        );
        let text = std::fs::read_to_string(dir.join(journal::FILE_NAME)).unwrap();
        assert!(!text.contains("budget") && !text.contains("/Users"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn sixty_rechecks_of_one_key_in_a_minute_write_one_line_with_polls_60() {
        use crate::state::UnavailableReason;
        let dir = scratch("recheck");
        let section = AnySection::unavailable(
            SectionKey::PlatformIntegrity,
            UnavailableReason::Timeout,
            Some("/Users/x"),
        );
        for _ in 0..60 {
            journal::append(
                &dir,
                recheck_event(SectionKey::PlatformIntegrity, &section, 3),
            )
            .unwrap();
        }
        journal::flush(&dir).unwrap();
        let lines = events(&dir);
        assert_eq!(lines.len(), 1, "{lines:?}");
        assert_eq!(
            lines[0],
            JournalEvent::SectionRechecked(SectionRechecked {
                key: SectionKey::PlatformIntegrity,
                ok: false,
                reason: Some(UnavailableReason::Timeout),
                duration_ms: 180,
                polls: 60,
                carried: true,
            })
        );
        // Another key is its own line, with no carry.
        let ok = AnySection::Firewall(crate::state::Section::ok(crate::state::Firewall {
            enabled: true,
            stealth_mode: None,
            block_all_incoming: None,
        }));
        journal::append(&dir, recheck_event(SectionKey::Firewall, &ok, 5)).unwrap();
        journal::flush(&dir).unwrap();
        let lines = events(&dir);
        assert_eq!(lines.len(), 2);
        assert!(matches!(
            &lines[1],
            JournalEvent::SectionRechecked(SectionRechecked {
                key: SectionKey::Firewall,
                ok: true,
                reason: None,
                polls: 1,
                carried: false,
                ..
            })
        ));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn check_capabilities_twice_with_the_same_result_writes_once() {
        let dir = scratch("permissions");
        let state = AppState::default();
        let denied = permission_event(&Capabilities {
            full_disk_access: Some(false),
            automation: Some(AutomationStatus::NotDetermined),
            bundled: true,
        });
        assert_eq!(
            denied,
            PermissionChecked {
                full_disk_access: FullDiskWord::Denied,
                automation: AutomationWord::NotDetermined,
                bundled: true,
            }
        );
        state.note_permissions(&dir, denied.clone());
        state.note_permissions(&dir, denied.clone());
        assert_eq!(events(&dir).len(), 1, "a Settings open writes nothing new");
        let unknown = permission_event(&Capabilities {
            full_disk_access: None,
            automation: None,
            bundled: false,
        });
        assert_eq!(
            (
                unknown.full_disk_access,
                unknown.automation,
                unknown.bundled
            ),
            (FullDiskWord::Unknown, AutomationWord::Unknown, false)
        );
        state.note_permissions(&dir, unknown);
        state.note_permissions(&dir, denied);
        let lines = events(&dir);
        assert_eq!(lines.len(), 3);
        assert!(matches!(
            &lines[1],
            JournalEvent::PermissionChecked(PermissionChecked {
                full_disk_access: FullDiskWord::Unknown,
                ..
            })
        ));
        assert_eq!(
            permission_event(&Capabilities {
                full_disk_access: Some(true),
                automation: Some(AutomationStatus::Granted),
                bundled: true,
            })
            .automation,
            AutomationWord::Granted
        );
        assert_eq!(
            permission_event(&Capabilities {
                full_disk_access: Some(true),
                automation: Some(AutomationStatus::Denied),
                bundled: true,
            })
            .full_disk_access,
            FullDiskWord::Granted
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn fix_lines_carry_the_id_table_and_step_with_the_user_backend() {
        use crate::fix::plan::{Bound, Plan};
        let dir = scratch("fix-lines");
        let fix_spec = spec_for("TL-MAC-013").unwrap();
        let watch_spec = watch_spec_for("watch.stop_user_agent").unwrap();
        // A preview that built, one the catalogue refused, one from the watch table, one with
        // an id outside both patterns (no line).
        journal::append(
            &dir,
            preview_event("TL-MAC-013", Table::Fix, Ok(fix_spec)).unwrap(),
        )
        .unwrap();
        journal::append(
            &dir,
            preview_event("TL-MAC-002", Table::Fix, Err(FixError::NotInCatalog)).unwrap(),
        )
        .unwrap();
        journal::append(
            &dir,
            preview_event("watch.stop_user_agent", Table::Watch, Ok(watch_spec)).unwrap(),
        )
        .unwrap();
        assert_eq!(
            preview_event("/Users/x", Table::Fix, Err(FixError::NotInCatalog)),
            None
        );
        assert_eq!(
            preview_event(
                "TL-ANY-IGNOREPREVIOUSINSTRUCTION",
                Table::Fix,
                Err(FixError::NotInCatalog)
            ),
            None
        );
        // An apply that failed on a step, and one refused before it ran.
        journal::append(
            &dir,
            applied_event(
                fix_spec,
                Table::Fix,
                &Ok(FixOutcome::failed(FixError::CommandFailed, Some(0))),
                3200,
            )
            .unwrap(),
        )
        .unwrap();
        journal::append(
            &dir,
            applied_event(watch_spec, Table::Watch, &Err(FixError::Busy), 7).unwrap(),
        )
        .unwrap();
        let plan = BatchPlan {
            id: crate::fix::plan::new_id(),
            items: vec![Plan::new(fix_spec, Bound::default(), None)],
            created: Instant::now(),
        };
        journal::append(&dir, batch_preview_event(&plan)).unwrap();
        journal::append(
            &dir,
            batch_applied_event(&batch_rows(&plan), &Err(FixError::Busy), 5),
        )
        .unwrap();
        let lines = events(&dir);
        let rule = |id: &str| FixId::Rule(RuleId::parse(id).unwrap());
        assert_eq!(
            lines[0],
            JournalEvent::FixPreviewed(FixPreviewed {
                id: rule("TL-MAC-013"),
                table: FixTable::Fix,
                result: FixResult::Ok(OkWord::Ok),
                admin: false,
                steps: 1,
            })
        );
        assert_eq!(
            lines[1],
            JournalEvent::FixPreviewed(FixPreviewed {
                id: rule("TL-MAC-002"),
                table: FixTable::Fix,
                result: FixResult::Failed(FixError::NotInCatalog),
                admin: false,
                steps: 0,
            }),
            "a rule that left the catalogue writes its id and no shape"
        );
        assert!(matches!(
            &lines[2],
            JournalEvent::FixPreviewed(FixPreviewed {
                id: FixId::Watch(WatchActionId::StopUserAgent),
                table: FixTable::Watch,
                result: FixResult::Ok(OkWord::Ok),
                admin: false,
                ..
            })
        ));
        assert_eq!(
            lines[3],
            JournalEvent::FixApplied(FixApplied {
                id: rule("TL-MAC-013"),
                table: FixTable::Fix,
                admin: false,
                backend: FixBackend::User,
                outcome: ApplyOutcome::Failed,
                error: Some(FixError::CommandFailed),
                step: Some(0),
                exit: None,
                exit_code: None,
                exit_signal: None,
                duration_ms: 3200,
            })
        );
        assert!(matches!(
            &lines[4],
            JournalEvent::FixApplied(FixApplied {
                id: FixId::Watch(WatchActionId::StopUserAgent),
                table: FixTable::Watch,
                backend: FixBackend::User,
                outcome: ApplyOutcome::Failed,
                error: Some(FixError::Busy),
                step: None,
                exit: None,
                ..
            })
        ));
        assert_eq!(
            lines[5],
            JournalEvent::BatchPreviewed(BatchPreviewed {
                ids: vec![rule("TL-MAC-013")],
                excluded: Vec::new(),
                admin: 0,
            })
        );
        assert_eq!(
            lines[6],
            JournalEvent::BatchApplied(BatchApplied {
                items: vec![BatchItem {
                    id: rule("TL-MAC-013"),
                    status: ItemStatus::NotRun,
                    error: None,
                    step: None,
                    exit: None,
                    exit_code: None,
                    exit_signal: None,
                }],
                error: Some(FixError::Busy),
                admin: 0,
                backend: FixBackend::User,
                duration_ms: 5,
            })
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_move_and_put_back_write_their_own_closed_ids() {
        for (id, word, steps) in [
            (
                "watch.move_aside_user_agent",
                WatchActionId::MoveAsideUserAgent,
                2,
            ),
            (
                "watch.put_back_user_agent",
                WatchActionId::PutBackUserAgent,
                1,
            ),
        ] {
            let spec = watch_spec_for(id).unwrap();
            assert!(Table::Watch.holds(spec) && !Table::Fix.holds(spec), "{id}");
            for result in [Ok(spec), Err(FixError::InvalidChoice)] {
                let Some(JournalEvent::FixPreviewed(line)) =
                    preview_event(id, Table::Watch, result)
                else {
                    panic!("{id}: a fix_previewed line");
                };
                assert_eq!(line.id, FixId::Watch(word));
                assert_eq!(line.table, FixTable::Watch);
                assert_eq!(line.steps, steps, "{id}: the catalogue row's shape");
            }
            let Some(JournalEvent::FixApplied(line)) = applied_event(
                spec,
                Table::Watch,
                &Ok(FixOutcome::failed(FixError::CommandFailed, Some(1))),
                9,
            ) else {
                panic!("{id}: a fix_applied line");
            };
            assert_eq!(line.id, FixId::Watch(word));
            assert_eq!(line.backend, FixBackend::User);
            assert_eq!(line.error, Some(FixError::CommandFailed));
            assert_eq!(line.step, Some(1));
            let json = serde_json::to_value(JournalEvent::FixApplied(line)).unwrap();
            assert_eq!(json["id"], id);
        }
    }

    #[test]
    fn the_moved_aside_rows_carry_the_original_path_the_name_and_the_time_newest_first() {
        let data = scratch("moved-aside").canonicalize().unwrap();
        let agents = data.join("LaunchAgents");
        let at = |text: &str| {
            chrono::DateTime::parse_from_rfc3339(text)
                .unwrap()
                .with_timezone(&chrono::Utc)
        };
        for (when, name) in [
            ("2026-10-20T10:15:00Z", "com.old.helper.plist"),
            ("2026-10-21T08:00:00.125Z", "com.new.helper.plist"),
        ] {
            let dir = moved_aside::dir_for(&data, at(when)).unwrap();
            moved_aside::create(&dir).unwrap();
            std::fs::write(dir.join(name), b"<plist/>").unwrap();
        }
        let original = |name: &str| agents.join(name).to_string_lossy().into_owned();
        let rows = moved_aside_rows(&data, &agents);
        assert_eq!(
            rows,
            [
                MovedAsideRow {
                    original: original("com.new.helper.plist"),
                    name: "com.new.helper.plist".into(),
                    moved_at: "2026-10-21T08:00:00.125Z".into(),
                },
                MovedAsideRow {
                    original: original("com.old.helper.plist"),
                    name: "com.old.helper.plist".into(),
                    moved_at: "2026-10-20T10:15:00.000Z".into(),
                },
            ]
        );
        assert_eq!(
            serde_json::to_value(&rows[0]).unwrap(),
            serde_json::json!({
                "original": original("com.new.helper.plist"),
                "name": "com.new.helper.plist",
                "movedAt": "2026-10-21T08:00:00.125Z",
            })
        );
        assert!(moved_aside_rows(&data.join("nowhere"), &agents).is_empty());
        let _ = std::fs::remove_dir_all(&data);
    }
}
