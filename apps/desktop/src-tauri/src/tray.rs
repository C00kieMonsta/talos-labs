//! The menu bar item, the watch window placement and the main-window activation
//! (docs/design/DESIGN-WATCH.md section 5). The item is built and changed from Rust only; no webview
//! can reach it. Nothing here may print: tests/ai_no_logging.rs covers this file.

use std::path::Path;
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use block2::RcBlock;
use chrono::{DateTime, Local, Utc};
use objc2_app_kit::{
    NSColor, NSWindow, NSWindowAnimationBehavior, NSWorkspace, NSWorkspaceDidWakeNotification,
};
use objc2_foundation::NSNotification;
use objc2_quartz_core::kCACornerCurveContinuous;
use serde::Serialize;
use tauri::image::Image;
use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    ActivationPolicy, AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, PhysicalPosition,
    Rect, Window, WindowEvent, include_image,
};
use tauri_plugin_notification::NotificationExt;

use crate::journal::{self, AppOpened, JournalEvent, OpenHow};
use crate::watch::{ModelProvider, OpenScreen, Rating, SignalId, WatchState};

/// The custom Quit item, shared by the app menu and the tray menu; `menu::on_event` exits for both.
pub const QUIT_ID: &str = "talos-quit";
/// The tray item's id, for `tray_by_id` and `remove_tray_by_id`.
pub const TRAY_ID: &str = "watch";
/// Emitted by `open_main` only, with `OpenPayload`.
pub const OPEN_EVENT: &str = "watch:open";
/// Emitted when a hidden main window is shown, with `OpenPayload` (`home` for a plain open).
pub const SHOWN_EVENT: &str = "main:shown";
/// Wake signal for the main window to consume the pending tray task.
pub const TASK_EVENT: &str = "tray:task";
const OPEN_ID: &str = "talos-tray-open";
const HISTORY_ID: &str = "talos-tray-history";
const EMAIL_ID: &str = "talos-tray-email";
const CHECK_ID: &str = "talos-tray-check";
const PAUSE_ID: &str = "talos-tray-pause";
const OFF_ID: &str = "talos-tray-off";
const MAIN_LABEL: &str = "main";
const WATCH_LABEL: &str = "watch";
const NOTIFICATION_TITLE: &str = "Talos Labs";
/// The plugin reports a click on the banner itself under this action id.
const TAP_ACTION: &str = "tap";
const FILE_REVIEW_EXTRA: &str = "talosFileReview";
const SIGNAL_REVIEW_EXTRA: &str = "talosSignalReview";

/// A blur this soon after a tray click is the click itself, not the person leaving.
const BLUR_IGNORE: Duration = Duration::from_millis(150);

/// The configured size of the watch window (tauri.conf.json), used only when the runtime
/// cannot report the outer size; the state's own height is `window_height`.
const WINDOW_SIZE: LogicalSize<f64> = LogicalSize {
    width: 320.0,
    height: 360.0,
};

/// The watch window's corner, the kit's `--radius-lg`; watch.css rounds the page to match.
const WINDOW_RADIUS: f64 = 16.0;

/// The space between the menu bar and the watch window, as macOS leaves under its own panels.
const MENU_BAR_GAP: f64 = 6.0;

/// The most a state may ask for (DESIGN-SIMPLE section 6): the tallest four-row state, the
/// judge's line over the button, is 228.
pub const MAX_WINDOW_HEIGHT: f64 = 240.0;

const PADDING: f64 = 32.0;
const GAP: f64 = 8.0;

/// Whether the window's one line is the judge's sentence: about the shown rating, and never
/// On this Mac on calm. Paused and checking windows draw their own line instead.
fn judge_shown(state: &WatchState) -> bool {
    state.judge.as_ref().is_some_and(|judge| {
        judge.rating == state.rating
            && !(state.rating == Rating::Calm && judge.provider == ModelProvider::Apple)
    })
}

/// The four row budgets of the window, in px, in draw order: the state word, the one line, the
/// button and the footer. Mirrored by `apps/desktop/src/watch/height.ts` and pinned by
/// `watch-cases.json`'s `heights`.
pub fn rows_for(state: &WatchState) -> Vec<f64> {
    const STATUS: f64 = 24.0;
    const LINE: f64 = 20.0;
    const HEADLINE: f64 = 40.0;
    const JUDGE: f64 = 72.0;
    const BUTTON: f64 = 44.0;
    const FOOTER: f64 = 32.0;
    if state.first_run {
        return vec![58.0, BUTTON, FOOTER];
    }
    let line = if state.paused_until.is_some() || state.checking {
        LINE
    } else if judge_shown(state) {
        JUDGE
    } else if state.rating != Rating::Calm && !state.items.is_empty() {
        HEADLINE
    } else {
        LINE
    };
    vec![STATUS, line, BUTTON, FOOTER]
}

/// Height to content: 16 px above and below, the rows present and 8 px between every two,
/// capped at `MAX_WINDOW_HEIGHT`. The window is sized from Rust before it is shown, so a calm
/// window is not a 360 px box with an empty middle; the QA harness checks each state's content
/// against the same sum in TypeScript.
pub fn window_height(state: &WatchState) -> f64 {
    let rows = rows_for(state);
    let gaps = rows.len().saturating_sub(1) as f64;
    let sum: f64 = rows.iter().sum();
    f64::min(MAX_WINDOW_HEIGHT, PADDING + sum + GAP * gaps)
}

/// Managed by lib.rs: when the icon was last clicked, whether the window is shown, which raster
/// the item carries, and whether the notification tap handler is hooked (once per process).
#[derive(Default)]
pub struct TrayState {
    pub last_click: Mutex<Option<Instant>>,
    pub window_open: AtomicBool,
    pub shown_rating: Mutex<Option<Rating>>,
    /// The tooltip last applied successfully. Identical publishes must not touch AppKit.
    shown_tooltip: Mutex<Option<String>>,
    /// The height last applied to the watch window, so `set_size` runs only on a change.
    pub shown_height: Mutex<Option<f64>>,
    /// Coalesced until `MainEventsCleared`, outside launch and native scene callbacks.
    pending_state: Mutex<Option<WatchState>>,
    pub tap_hooked: AtomicBool,
    /// Set by `hide_main` (a close with the watch on, a `--watch` launch), cleared by `show_main`.
    /// Kept here rather than read from `is_visible()`, which also says no for a minimised window.
    pub main_hidden: AtomicBool,
    /// Latest one-shot request from the tray. The main window pulls and clears it when ready.
    pending_task: Mutex<Option<TrayTask>>,
}

/// Closed set of workspace destinations that can be requested from the tray.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TrayTask {
    SearchSecurityHistory,
    CheckEmail,
    #[serde(untagged)]
    ReviewFiles(FileReviewTask),
    #[serde(untagged)]
    ReviewSignal(SignalReviewTask),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileReviewTask {
    kind: &'static str,
    incident_id: Option<String>,
}

fn file_review_task(extra: &serde_json::Value) -> TrayTask {
    TrayTask::ReviewFiles(FileReviewTask {
        kind: "review_files",
        incident_id: extra
            .as_str()
            .filter(|id| crate::protection::files::valid_id(id))
            .map(str::to_owned),
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SignalReviewTask {
    kind: &'static str,
    signal_id: SignalId,
}

fn signal_review_task(extra: &serde_json::Value) -> Option<TrayTask> {
    Some(TrayTask::ReviewSignal(SignalReviewTask {
        kind: "review_signal",
        signal_id: SignalId::parse(extra.as_str()?)?,
    }))
}

impl TrayState {
    /// Returns true only when the event loop needs waking for a new pending update.
    fn queue_state(&self, state: WatchState) -> bool {
        self.pending_state
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .replace(state)
            .is_none()
    }

    fn take_pending_state(&self) -> Option<WatchState> {
        self.pending_state
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take()
    }

    fn queue_task(&self, task: TrayTask) {
        *self
            .pending_task
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = Some(task);
    }

    pub fn take_pending_task(&self) -> Option<TrayTask> {
        self.pending_task
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take()
    }
}

/// What a watch-off must do about the main window so no invisible process is left behind.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TurnOffFollowUp {
    /// The window was hidden behind the tray: show it and bring the Dock icon back.
    Show,
    /// There is no main window to show: end the process, as closing it with the watch off would.
    Exit,
    /// The window is on screen (or minimised, so still in the Dock): nothing to do.
    Nothing,
}

pub fn turn_off_follow_up(has_main: bool, main_hidden: bool) -> TurnOffFollowUp {
    match (has_main, main_hidden) {
        (false, _) => TurnOffFollowUp::Exit,
        (true, true) => TurnOffFollowUp::Show,
        (true, false) => TurnOffFollowUp::Nothing,
    }
}

/// A rectangle in logical points with a top-left origin.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LogicalRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// The right-click menu's entries, by id.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayAction {
    Open,
    SearchHistory,
    CheckEmail,
    CheckNow,
    Pause,
    TurnOff,
}

/// The payload of `watch:open` and `main:shown`. The question travels with `chat` opens only,
/// as the composer's draft; it is never logged and `main:shown` never carries it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OpenPayload {
    pub screen: OpenScreen,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub question: Option<String>,
}

/// The tray entry a menu id maps to; Quit is left to `menu::on_event`, OS items to the OS.
pub fn menu_action(id: &str) -> Option<TrayAction> {
    match id {
        OPEN_ID => Some(TrayAction::Open),
        HISTORY_ID => Some(TrayAction::SearchHistory),
        EMAIL_ID => Some(TrayAction::CheckEmail),
        CHECK_ID => Some(TrayAction::CheckNow),
        PAUSE_ID => Some(TrayAction::Pause),
        OFF_ID => Some(TrayAction::TurnOff),
        _ => None,
    }
}

/// The raster for a rating; all three are 36 x 36 template images.
pub fn icon_for(rating: Rating) -> Image<'static> {
    match rating {
        Rating::Calm => include_image!("./icons/tray-calm.png"),
        Rating::KeepAnEye => include_image!("./icons/tray-look.png"),
        Rating::ActNow => include_image!("./icons/tray-act.png"),
    }
}

/// Minutes round to five; the line stays in minutes under this, so hours is never one.
const HOURS_FROM_MINUTES: i64 = 90;

/// "Checked just now", "Checked 10 minutes ago" or "Checked 3 hours ago"; None without a check.
/// The same rounding as `apps/desktop/src/watch/relative-time.ts`, so the tooltip and the
/// window agree: minutes to the nearest five, hours from 90 minutes.
pub fn checked_ago(last_check_at: Option<&str>, now: DateTime<Utc>) -> Option<String> {
    let at = DateTime::parse_from_rfc3339(last_check_at?)
        .ok()?
        .with_timezone(&Utc);
    let minutes = (now - at).num_minutes().max(0);
    let rounded = (minutes + 2) / 5 * 5;
    Some(if rounded == 0 {
        "Checked just now".to_string()
    } else if rounded < HOURS_FROM_MINUTES {
        format!("Checked {rounded} minutes ago")
    } else {
        format!("Checked {} hours ago", (rounded + 30) / 60)
    })
}

/// What closing the main window does: hide behind the tray while the watch is active (switched
/// on and licensed), else quit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseAction {
    Hide,
    Exit,
}

pub fn close_action(watch_active: bool) -> CloseAction {
    if watch_active {
        CloseAction::Hide
    } else {
        CloseAction::Exit
    }
}

/// "15:30" in local time for an RFC 3339 instant; None when it does not parse.
fn local_clock(text: &str) -> Option<String> {
    let at = DateTime::parse_from_rfc3339(text).ok()?;
    Some(at.with_timezone(&Local).format("%H:%M").to_string())
}

/// The tooltip for a state: the paused form first, then the spec's rating sentences.
pub fn tooltip(state: &WatchState, now: DateTime<Utc>) -> String {
    if let Some(until) = state.paused_until.as_deref().and_then(local_clock) {
        return format!("Talos Labs: paused until {until}.");
    }
    match state.rating {
        Rating::Calm => match checked_ago(state.last_check_at.as_deref(), now) {
            Some(ago) => format!("Talos Labs: nothing changed since the last check. {ago}."),
            None => "Talos Labs: nothing changed since the last check.".to_string(),
        },
        // The count is of what the window shows: with no item the word carries no number.
        Rating::KeepAnEye => match state.items.len() {
            0 => "Talos Labs: something to look at.".to_string(),
            1 => "Talos Labs: one thing to look at.".to_string(),
            n => format!("Talos Labs: {n} things to look at."),
        },
        Rating::ActNow => "Talos Labs: act now.".to_string(),
    }
}

/// The window's top-left: centred under the icon, a gap below the menu bar, clamped into the work area.
pub fn place(
    icon: LogicalRect,
    work_area: LogicalRect,
    window: LogicalSize<f64>,
) -> LogicalPosition<f64> {
    let x = icon.x + icon.width / 2.0 - window.width / 2.0;
    let y = icon.y + icon.height + MENU_BAR_GAP;
    let max_x = (work_area.x + work_area.width - window.width).max(work_area.x);
    let max_y = (work_area.y + work_area.height - window.height).max(work_area.y);
    LogicalPosition::new(x.clamp(work_area.x, max_x), y.clamp(work_area.y, max_y))
}

/// True when a blur lands within 150 ms of the tray click that opened the window.
pub fn ignore_blur(clicked_at: Option<Instant>, now: Instant) -> bool {
    clicked_at.is_some_and(|at| now.saturating_duration_since(at) < BLUR_IGNORE)
}

fn tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let open = MenuItem::with_id(app, OPEN_ID, "Open Talos Labs", true, None::<&str>)?;
    let history = MenuItem::with_id(
        app,
        HISTORY_ID,
        "Search security history",
        true,
        None::<&str>,
    )?;
    let email = MenuItem::with_id(app, EMAIL_ID, "Check an email", true, None::<&str>)?;
    let check = MenuItem::with_id(app, CHECK_ID, "Check now", true, None::<&str>)?;
    let pause = MenuItem::with_id(app, PAUSE_ID, "Pause for an hour", true, None::<&str>)?;
    let off = MenuItem::with_id(app, OFF_ID, "Turn the watch off", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, QUIT_ID, "Quit Talos Labs", true, None::<&str>)?;
    Menu::with_items(
        app,
        &[
            &open,
            &history,
            &email,
            &PredefinedMenuItem::separator(app)?,
            &check,
            &pause,
            &off,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )
}

/// Creates the tray item with its icon and menu; a second call while it exists does nothing,
/// and an inactive watch (switched off or unlicensed) gets no item.
fn build(app: &AppHandle, state: &WatchState) -> tauri::Result<()> {
    if !state.enabled || app.tray_by_id(TRAY_ID).is_some() {
        return Ok(());
    }
    let menu = tray_menu(app)?;
    let tooltip = tooltip(state, Utc::now());
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon_for(state.rating))
        .icon_as_template(true)
        .tooltip(&tooltip)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event: MenuEvent| run_action(app, event.id().as_ref()))
        .on_tray_icon_event(|tray, event| on_tray_event(tray.app_handle(), event))
        .build(app)?;
    if let Some(tray_state) = app.try_state::<TrayState>() {
        *tray_state
            .shown_rating
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = Some(state.rating);
        *tray_state
            .shown_tooltip
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = Some(tooltip);
    }
    hook_notification_tap(app);
    Ok(())
}

fn run_action(app: &AppHandle, id: &str) {
    match menu_action(id) {
        Some(TrayAction::Open) => open_main(app, OpenHow::TrayMenu, OpenScreen::Protection, None),
        Some(TrayAction::SearchHistory) => {
            open_task(app, OpenHow::TrayMenu, TrayTask::SearchSecurityHistory)
        }
        Some(TrayAction::CheckEmail) => open_task(app, OpenHow::TrayMenu, TrayTask::CheckEmail),
        Some(TrayAction::CheckNow) => crate::watch::request_check_now(app),
        Some(TrayAction::Pause) => crate::watch::pause(app, 60),
        Some(TrayAction::TurnOff) => {
            // Off the main thread like the command: it deletes watch.json and the login item.
            let handle = app.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let _ = crate::watch::set_enabled(&handle, false);
            });
        }
        None => {}
    }
}

/// A tap on a security banner opens Protection. Hooked once per process.
fn hook_notification_tap(app: &AppHandle) {
    let Some(state) = app.try_state::<TrayState>() else {
        return;
    };
    if state.tap_hooked.swap(true, Ordering::SeqCst) {
        return;
    }
    let handle = app.clone();
    let _ = app.notification().on_action(move |action| {
        if action.action_id() != TAP_ACTION {
            return;
        }
        let task = action.notification().and_then(|notice| {
            let extra = notice.extra();
            if let Some(file_review) = extra.get(FILE_REVIEW_EXTRA) {
                Some(file_review_task(file_review))
            } else {
                extra.get(SIGNAL_REVIEW_EXTRA).and_then(signal_review_task)
            }
        });
        if let Some(task) = task {
            open_task(&handle, OpenHow::Notification, task);
        } else {
            open_main(&handle, OpenHow::Notification, OpenScreen::Protection, None);
        }
    });
}

/// Queue the latest state without waiting for AppKit. The main loop applies it once per turn.
/// `run_on_main_thread` runs inline on the main thread, so use it only to wake the loop here.
pub fn set_state(app: &AppHandle, state: &WatchState) {
    if let Some(tray_state) = app.try_state::<TrayState>()
        && tray_state.queue_state(state.clone())
    {
        let _ = app.run_on_main_thread(|| {});
    }
}

/// Apply outside launch and native scene callbacks. macOS can deadlock in a status-item scene
/// commit; coalescing avoids redundant commits and keeps workers from waiting on that thread.
pub fn flush_state(app: &AppHandle) {
    let Some(tray_state) = app.try_state::<TrayState>() else {
        return;
    };
    let Some(state) = tray_state.take_pending_state() else {
        return;
    };
    if !state.enabled {
        drop(app.remove_tray_by_id(TRAY_ID));
        *tray_state
            .shown_rating
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = None;
        *tray_state
            .shown_tooltip
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = None;
        return;
    }
    if build(app, &state).is_ok() {
        apply_state(app, &state);
    }
}

/// The icon, tooltip and window height for a state, on an item that exists.
fn apply_state(app: &AppHandle, state: &WatchState) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    let Some(tray_state) = app.try_state::<TrayState>() else {
        return;
    };
    let shown_rating = *tray_state
        .shown_rating
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    if shown_rating != Some(state.rating)
        && tray
            .set_icon_with_as_template(Some(icon_for(state.rating)), true)
            .is_ok()
    {
        *tray_state
            .shown_rating
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = Some(state.rating);
    }
    let tooltip = tooltip(state, Utc::now());
    let unchanged = tray_state
        .shown_tooltip
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .as_ref()
        == Some(&tooltip);
    if !unchanged && tray.set_tooltip(Some(&tooltip)).is_ok() {
        *tray_state
            .shown_tooltip
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = Some(tooltip);
    }
    size_watch_window(app, state);
}

/// Applies the state's height to the watch window when it differs from the last one applied.
fn size_watch_window(app: &AppHandle, state: &WatchState) {
    let height = window_height(state);
    let changed = app.try_state::<TrayState>().is_none_or(|tray_state| {
        let mut shown = tray_state
            .shown_height
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let same = *shown == Some(height);
        *shown = Some(height);
        !same
    });
    if !changed {
        return;
    }
    if let Some(window) = app.get_webview_window(WATCH_LABEL) {
        let _ = window.set_size(LogicalSize::new(WINDOW_SIZE.width, height));
        refresh_shadow(app);
    }
}

/// One banner titled "Talos Labs", without sound.
pub fn send_notification(app: &AppHandle, body: &str) -> Result<(), String> {
    send_banner(app, body, None)
}

/// The callback carries the opaque file record id only.
pub fn send_file_notification(
    app: &AppHandle,
    body: &str,
    incident_id: Option<&str>,
) -> Result<(), String> {
    send_banner(
        app,
        body,
        Some((FILE_REVIEW_EXTRA, serde_json::json!(incident_id))),
    )
}

pub fn send_signal_notification(
    app: &AppHandle,
    body: &str,
    signal: SignalId,
) -> Result<(), String> {
    send_banner(
        app,
        body,
        Some((SIGNAL_REVIEW_EXTRA, serde_json::json!(signal.as_str()))),
    )
}

fn send_banner(
    app: &AppHandle,
    body: &str,
    target: Option<(&str, serde_json::Value)>,
) -> Result<(), String> {
    hook_notification_tap(app);
    let mut banner = app
        .notification()
        .builder()
        .title(NOTIFICATION_TITLE)
        .body(body);
    if let Some((key, value)) = target {
        banner = banner.extra(key, value);
    }
    banner.show().map_err(|error| error.to_string())
}

/// Regular activation, show and focus main, then emit `watch:open { screen, question? }`.
/// `how` names the caller for the journal: the tray menu, the notification or the watch window.
pub fn open_main(app: &AppHandle, how: OpenHow, screen: OpenScreen, question: Option<String>) {
    show_main(app, how, Some(screen), question, true);
}

/// The same with no `watch:open`: the Dock reopen and the second-instance callback, which say
/// which through `how` since the window cannot tell them apart.
pub fn open_main_plain(app: &AppHandle, how: OpenHow) {
    show_main(app, how, None, None, true);
}

fn open_task(app: &AppHandle, how: OpenHow, task: TrayTask) {
    let Some(state) = app.try_state::<TrayState>() else {
        return;
    };
    state.queue_task(task);
    // These are navigation-only tasks. Do not request the normal-open check-up.
    show_main(app, how, None, None, false);
    let _ = app.emit(TASK_EVENT, ());
}

/// The `app_opened` line: what opened the window, the screen asked for, and whether the launch
/// kept it hidden. The question never travels. A failed append is dropped.
pub fn note_opened(dir: Option<&Path>, how: OpenHow, screen: Option<OpenScreen>, hidden: bool) {
    if let Some(dir) = dir {
        let _ = journal::append(
            dir,
            JournalEvent::AppOpened(AppOpened {
                how,
                screen,
                hidden,
            }),
        );
    }
}

/// Every open asks the watch for a full check (spec section 2); the loop's own guards decide
/// when it runs. A window that was hidden also gets `main:shown { screen }`, which is what
/// runs the launch check-up: with the watch on, closing the window hides it, so the webview
/// never remounts and "Check my Mac when I open Talos Labs" would otherwise never fire again.
fn show_main(
    app: &AppHandle,
    how: OpenHow,
    screen: Option<OpenScreen>,
    question: Option<String>,
    check_on_open: bool,
) {
    note_opened(
        crate::commands::app_data_dir(app).ok().as_deref(),
        how,
        screen,
        false,
    );
    let _ = app.set_activation_policy(ActivationPolicy::Regular);
    let was_hidden = app
        .try_state::<TrayState>()
        .is_some_and(|state| state.main_hidden.swap(false, Ordering::SeqCst));
    if let Some(main) = app.get_webview_window(MAIN_LABEL) {
        if main.is_minimized().unwrap_or(false) {
            let _ = main.unminimize();
        }
        let _ = main.show();
        let _ = main.set_focus();
    }
    if check_on_open && app.try_state::<crate::watch::WatchStore>().is_some() {
        crate::watch::on_main_open(app);
    }
    if let Some(screen) = screen {
        let _ = app.emit(OPEN_EVENT, OpenPayload { screen, question });
    }
    if was_hidden && check_on_open {
        let _ = app.emit(
            SHOWN_EVENT,
            OpenPayload {
                screen: screen.unwrap_or(OpenScreen::Home),
                question: None,
            },
        );
    }
}

/// Hides the main window and drops the Dock icon; the process stays for the tray.
pub fn hide_main(app: &AppHandle) {
    if let Some(main) = app.get_webview_window(MAIN_LABEL) {
        let _ = main.hide();
    }
    let _ = app.set_activation_policy(ActivationPolicy::Accessory);
    if let Some(state) = app.try_state::<TrayState>() {
        state.main_hidden.store(true, Ordering::SeqCst);
    }
}

/// The watch just went off and the tray item with it: a main window hidden behind the tray is
/// shown again (Dock icon back), and with no main window at all the process ends. Without this
/// "Turn the watch off" from the tray with the window closed would leave a process with no
/// window, no Dock icon, no tray item and no way to quit.
pub fn after_watch_off(app: &AppHandle) {
    let has_main = app.get_webview_window(MAIN_LABEL).is_some();
    let hidden = app
        .try_state::<TrayState>()
        .is_some_and(|state| state.main_hidden.load(Ordering::SeqCst));
    match turn_off_follow_up(has_main, hidden) {
        // Only the tray's "Turn the watch off" can reach this with the window hidden.
        TurnOffFollowUp::Show => open_main_plain(app, OpenHow::TrayMenu),
        TurnOffFollowUp::Exit => app.exit(0),
        TurnOffFollowUp::Nothing => {}
    }
}

/// The second launch's argv and cwd are machine text and are dropped unread.
pub fn on_second_instance(app: &AppHandle, _argv: Vec<String>, _cwd: String) {
    open_main_plain(app, OpenHow::SecondInstance);
}

/// The window events lib.rs forwards: main's close with the watch active hides instead; with the
/// watch inactive it ends the process, since the hidden watch window would otherwise keep it alive;
/// the watch window hides on blur unless the blur is the tray click itself.
pub fn on_window_event(window: &Window, event: &WindowEvent) {
    match (window.label(), event) {
        (MAIN_LABEL, WindowEvent::CloseRequested { api, .. }) => {
            match close_action(crate::watch::is_active(window.app_handle())) {
                CloseAction::Hide => {
                    api.prevent_close();
                    hide_main(window.app_handle());
                }
                CloseAction::Exit => window.app_handle().exit(0),
            }
        }
        (WATCH_LABEL, WindowEvent::Focused(false)) => on_watch_blur(window.app_handle()),
        _ => {}
    }
}

fn last_click(app: &AppHandle) -> Option<Instant> {
    app.try_state::<TrayState>().and_then(|state| {
        *state
            .last_click
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    })
}

fn on_watch_blur(app: &AppHandle) {
    if ignore_blur(last_click(app), Instant::now()) {
        return;
    }
    hide_watch_window(app);
}

fn hide_watch_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(WATCH_LABEL) {
        let _ = window.hide();
    }
    if let Some(state) = app.try_state::<TrayState>() {
        state.window_open.store(false, Ordering::SeqCst);
    }
}

fn on_tray_event(app: &AppHandle, event: TrayIconEvent) {
    let TrayIconEvent::Click {
        button: MouseButton::Left,
        button_state,
        rect,
        position,
        ..
    } = event
    else {
        return;
    };
    if let Some(state) = app.try_state::<TrayState>() {
        *state
            .last_click
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = Some(Instant::now());
    }
    if button_state == MouseButtonState::Up {
        toggle_watch_window(app, rect, position);
    }
}

fn logical_rect(rect: Rect, scale: f64) -> LogicalRect {
    let position = rect.position.to_logical::<f64>(scale);
    let size = rect.size.to_logical::<f64>(scale);
    LogicalRect {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
    }
}

/// Shows the window under the icon or hides it when it is already up.
fn toggle_watch_window(app: &AppHandle, rect: Rect, position: PhysicalPosition<f64>) {
    let Some(window) = app.get_webview_window(WATCH_LABEL) else {
        return;
    };
    if window.is_visible().unwrap_or(false) {
        hide_watch_window(app);
        return;
    }
    // The click position is physical, and monitor_from_point compares in points, so match the
    // monitor by its physical rect. A miss falls back to the primary display, never to scale 1.
    let monitor = app
        .available_monitors()
        .ok()
        .and_then(|monitors| {
            monitors.into_iter().find(|monitor| {
                let origin = monitor.position();
                let size = monitor.size();
                position.x >= f64::from(origin.x)
                    && position.x < f64::from(origin.x) + f64::from(size.width)
                    && position.y >= f64::from(origin.y)
                    && position.y < f64::from(origin.y) + f64::from(size.height)
            })
        })
        .or_else(|| app.primary_monitor().ok().flatten());
    let scale = monitor.as_ref().map_or(2.0, tauri::Monitor::scale_factor);
    let work_area = monitor.as_ref().map_or(
        LogicalRect {
            x: f64::MIN / 2.0,
            y: f64::MIN / 2.0,
            width: f64::MAX,
            height: f64::MAX,
        },
        |monitor| {
            let area = monitor.work_area();
            let origin = area.position.to_logical::<f64>(scale);
            let size = area.size.to_logical::<f64>(scale);
            LogicalRect {
                x: origin.x,
                y: origin.y,
                width: size.width,
                height: size.height,
            }
        },
    );
    let size = window
        .outer_size()
        .map(|size| size.to_logical::<f64>(scale))
        .unwrap_or(WINDOW_SIZE);
    let _ = window.set_position(place(logical_rect(rect, scale), work_area, size));
    let _ = window.show();
    let _ = window.set_focus();
    refresh_shadow(app);
    if let Some(state) = app.try_state::<TrayState>() {
        state.window_open.store(true, Ordering::SeqCst);
    }
}

/// Runs `apply` on the watch window's NSWindow, on the main thread.
fn with_watch_ns_window(app: &AppHandle, apply: impl FnOnce(&NSWindow) + Send + 'static) {
    let Some(window) = app.get_webview_window(WATCH_LABEL) else {
        return;
    };
    let _ = app.run_on_main_thread(move || {
        let Ok(ptr) = window.ns_window() else {
            return;
        };
        // SAFETY: Tauri returns this window's live NSWindow, and the closure runs on the main thread.
        let ns_window = unsafe { &*ptr.cast::<NSWindow>() };
        apply(ns_window);
    });
}

/// Rounds the watch window with public AppKit calls, since `transparent: true` needs WebKit's
/// private `drawsBackground` (DESIGN-WATCH section 10): a clear window whose content layer clips
/// to a continuous corner, and the utility-window fade on show and hide.
pub fn round_watch_window(app: &AppHandle) {
    with_watch_ns_window(app, |ns_window| {
        ns_window.setOpaque(false);
        ns_window.setBackgroundColor(Some(&NSColor::clearColor()));
        ns_window.setAnimationBehavior(NSWindowAnimationBehavior::UtilityWindow);
        let Some(view) = ns_window.contentView() else {
            return;
        };
        view.setWantsLayer(true);
        if let Some(layer) = view.layer() {
            layer.setCornerRadius(WINDOW_RADIUS);
            // SAFETY: a constant AppKit exports for the life of the process.
            layer.setCornerCurve(unsafe { kCACornerCurveContinuous });
            layer.setMasksToBounds(true);
        }
        ns_window.invalidateShadow();
    });
}

/// AppKit draws a clear window's shadow from its pixels, so it is redrawn after each show and resize.
fn refresh_shadow(app: &AppHandle) {
    with_watch_ns_window(app, NSWindow::invalidateShadow);
}

/// Registers NSWorkspaceDidWakeNotification on the main thread and calls `watch::on_wake`.
/// The observer lives for the process, so its token is kept.
pub fn observe_wake(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let center = NSWorkspace::sharedWorkspace().notificationCenter();
        let block = RcBlock::new(move |_: NonNull<NSNotification>| crate::watch::on_wake(&handle));
        // SAFETY: the name is AppKit's own static, the block outlives the call through the
        // retained token, and the call runs on the main thread.
        let token = unsafe {
            center.addObserverForName_object_queue_usingBlock(
                Some(NSWorkspaceDidWakeNotification),
                None,
                None,
                &block,
            )
        };
        std::mem::forget(token);
        std::mem::forget(block);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: f64, y: f64, width: f64, height: f64) -> LogicalRect {
        LogicalRect {
            x,
            y,
            width,
            height,
        }
    }

    fn state(rating: Rating, items: usize, last_check_at: Option<&str>) -> WatchState {
        let mut state = WatchState {
            enabled: true,
            first_run: false,
            rating,
            last_check_at: last_check_at.map(str::to_string),
            ..WatchState::default()
        };
        for _ in 0..items {
            state.items.push(crate::watch::WatchItem {
                signal_id: crate::watch::SignalId::PersistenceNew,
                kind: crate::watch::FishyKind::Persistence,
                severity: crate::watch::Severity::High,
                points: 6,
                change: crate::watch::Change::Appeared,
                changed_at: None,
                gated: false,
                snoozed_until: None,
                has_startup_entry: true,
                is_listener: false,
                action_ids: Vec::new(),
                model_sentence: None,
                model_provider: None,
            });
        }
        state
    }

    fn at(text: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(text)
            .unwrap()
            .with_timezone(&Utc)
    }

    #[test]
    fn the_three_rasters_are_36_by_36() {
        for rating in Rating::ALL {
            let image = icon_for(*rating);
            assert_eq!(
                (image.width(), image.height()),
                (36, 36),
                "{}",
                rating.as_str()
            );
            assert_eq!(image.rgba().len(), 36 * 36 * 4, "{}", rating.as_str());
        }
    }

    #[test]
    fn the_rasters_carry_ink_and_transparency() {
        for rating in Rating::ALL {
            let image = icon_for(*rating);
            let rgba = image.rgba();
            let alphas: Vec<u8> = rgba.chunks(4).map(|px| px[3]).collect();
            assert!(
                alphas.contains(&0),
                "{} has no transparent pixel",
                rating.as_str()
            );
            assert!(
                alphas.contains(&255),
                "{} has no opaque pixel",
                rating.as_str()
            );
            let coloured = rgba
                .chunks(4)
                .any(|px| px[3] > 0 && (px[0] > 8 || px[1] > 8 || px[2] > 8));
            assert!(!coloured, "{} has ink that is not black", rating.as_str());
        }
    }

    #[test]
    fn place_centres_under_the_icon() {
        let pos = place(
            rect(1000.0, 0.0, 22.0, 24.0),
            rect(0.0, 0.0, 1512.0, 982.0),
            WINDOW_SIZE,
        );
        assert_eq!(
            pos,
            LogicalPosition::new(1011.0 - 160.0, 24.0 + MENU_BAR_GAP)
        );
    }

    #[test]
    fn place_clamps_to_the_right_edge() {
        let pos = place(
            rect(1500.0, 0.0, 22.0, 24.0),
            rect(0.0, 0.0, 1512.0, 982.0),
            WINDOW_SIZE,
        );
        assert_eq!(
            pos,
            LogicalPosition::new(1512.0 - 320.0, 24.0 + MENU_BAR_GAP)
        );
    }

    #[test]
    fn place_clamps_to_the_left_edge_of_a_second_display() {
        let pos = place(
            rect(-1900.0, 0.0, 22.0, 24.0),
            rect(-1920.0, -100.0, 1920.0, 1080.0),
            WINDOW_SIZE,
        );
        assert_eq!(pos, LogicalPosition::new(-1920.0, 24.0 + MENU_BAR_GAP));
    }

    #[test]
    fn place_clamps_to_the_bottom_when_the_work_area_is_short() {
        let pos = place(
            rect(100.0, 0.0, 22.0, 24.0),
            rect(0.0, 0.0, 800.0, 300.0),
            WINDOW_SIZE,
        );
        assert_eq!(pos.y, 0.0);
        let pos = place(
            rect(100.0, 0.0, 22.0, 24.0),
            rect(0.0, 0.0, 800.0, 400.0),
            WINDOW_SIZE,
        );
        assert_eq!(pos.y, 24.0 + MENU_BAR_GAP);
    }

    #[test]
    fn place_never_leaves_a_work_area_narrower_than_the_window() {
        let pos = place(
            rect(100.0, 0.0, 22.0, 24.0),
            rect(50.0, 0.0, 200.0, 900.0),
            WINDOW_SIZE,
        );
        assert_eq!(pos.x, 50.0);
    }

    #[test]
    fn a_blur_inside_150ms_of_the_click_is_ignored() {
        let now = Instant::now();
        assert!(ignore_blur(Some(now), now));
        assert!(ignore_blur(Some(now), now + Duration::from_millis(149)));
        assert!(!ignore_blur(Some(now), now + Duration::from_millis(150)));
        assert!(!ignore_blur(Some(now), now + Duration::from_secs(2)));
        assert!(!ignore_blur(None, now));
    }

    #[test]
    fn a_blur_before_the_click_counts_as_the_click() {
        let now = Instant::now();
        assert!(ignore_blur(Some(now + Duration::from_millis(10)), now));
    }

    #[test]
    fn checked_ago_rounds_to_five_minutes_then_hours_like_the_window() {
        let now = at("2026-10-17T12:00:00Z");
        assert_eq!(checked_ago(None, now), None);
        assert_eq!(checked_ago(Some("not a time"), now), None);
        assert_eq!(
            checked_ago(Some("2026-10-17T11:59:40Z"), now).as_deref(),
            Some("Checked just now")
        );
        assert_eq!(
            checked_ago(Some("2026-10-17T11:58:00Z"), now).as_deref(),
            Some("Checked just now"),
            "two minutes rounds down"
        );
        assert_eq!(
            checked_ago(Some("2026-10-17T11:57:00Z"), now).as_deref(),
            Some("Checked 5 minutes ago")
        );
        assert_eq!(
            checked_ago(Some("2026-10-17T11:48:00Z"), now).as_deref(),
            Some("Checked 10 minutes ago")
        );
        assert_eq!(
            checked_ago(Some("2026-10-17T11:47:00Z"), now).as_deref(),
            Some("Checked 15 minutes ago")
        );
        assert_eq!(
            checked_ago(Some("2026-10-17T11:00:00Z"), now).as_deref(),
            Some("Checked 60 minutes ago")
        );
        assert_eq!(
            checked_ago(Some("2026-10-17T10:35:00Z"), now).as_deref(),
            Some("Checked 85 minutes ago")
        );
        assert_eq!(
            checked_ago(Some("2026-10-17T10:30:00Z"), now).as_deref(),
            Some("Checked 2 hours ago"),
            "never one hour"
        );
        assert_eq!(
            checked_ago(Some("2026-10-17T09:32:00Z"), now).as_deref(),
            Some("Checked 3 hours ago")
        );
        assert_eq!(
            checked_ago(Some("2026-10-17T08:00:00Z"), now).as_deref(),
            Some("Checked 4 hours ago")
        );
        assert_eq!(
            checked_ago(Some("2026-10-17T13:00:00Z"), now).as_deref(),
            Some("Checked just now")
        );
    }

    use crate::watch::settings::WatchAi;
    use crate::watch::{
        Grade, JudgeLine, ModelProvider, NextKind, NextRow, ProbeId, ProbeReason, ReportRow,
        RulesSince, UnavailableProbe,
    };

    fn judge(rating: Rating) -> JudgeLine {
        JudgeLine {
            provider: ModelProvider::Chatgpt,
            at: "2026-10-17T11:48:00.000Z".into(),
            rating,
            reason: "The one thing still open is your unlocked disk.".into(),
        }
    }

    fn report() -> ReportRow {
        ReportRow {
            report_id: "demo-report".into(),
            scanned_at: "2026-10-17T10:00:00.000Z".into(),
            score: Some(72),
            grade: Some(Grade::Fair),
        }
    }

    fn next() -> NextRow {
        NextRow {
            report_id: "demo-report".into(),
            rule_id: "TL-MAC-001".into(),
            kind: NextKind::Fix,
        }
    }

    fn unavailable(n: usize) -> Vec<UnavailableProbe> {
        [
            ProbeId::Listeners,
            ProbeId::RemoteAccess,
            ProbeId::FileSharing,
        ]
        .into_iter()
        .take(n)
        .map(|probe_id| UnavailableProbe {
            probe_id,
            reason: ProbeReason::UnsignedBuild,
        })
        .collect()
    }

    const CHECKED: Option<&str> = Some("2026-10-17T11:48:00Z");

    fn ai(enabled: bool, provider: Option<ModelProvider>) -> WatchAi {
        WatchAi { enabled, provider }
    }

    /// A calm window as the demo draws it: checked, the judge line, the report, the next step
    /// and the field.
    fn calm_full() -> WatchState {
        let mut s = state(Rating::Calm, 0, CHECKED);
        s.ai = ai(true, Some(ModelProvider::Chatgpt));
        s.judge = Some(judge(Rating::Calm));
        s.report = Some(report());
        s.next = Some(next());
        s
    }

    fn look_full(items: usize) -> WatchState {
        let mut s = state(Rating::KeepAnEye, items, CHECKED);
        s.ai = ai(true, Some(ModelProvider::Chatgpt));
        s.judge = Some(judge(Rating::KeepAnEye));
        s
    }

    fn act_full(reason: bool) -> WatchState {
        let mut s = state(Rating::ActNow, 3, CHECKED);
        s.ai = ai(true, Some(ModelProvider::Chatgpt));
        s.judge = reason.then(|| judge(Rating::ActNow));
        s
    }

    #[test]
    fn the_window_height_is_the_row_sum_of_the_named_cases() {
        let mut first = state(Rating::Calm, 0, None);
        first.first_run = true;
        assert_eq!(window_height(&first), 182.0, "first run");
        assert_eq!(rows_for(&first), vec![58.0, 44.0, 32.0]);

        let mut paused = state(Rating::Calm, 0, CHECKED);
        paused.paused_until = Some("2026-10-17T13:00:00.000Z".into());
        assert_eq!(window_height(&paused), 176.0, "paused");
        assert_eq!(rows_for(&paused), vec![24.0, 20.0, 44.0, 32.0]);
        let mut paused_act = act_full(true);
        paused_act.paused_until = Some("2026-10-17T13:00:00.000Z".into());
        assert_eq!(
            window_height(&paused_act),
            176.0,
            "a paused window is about the pause, whatever the rating and the judge"
        );
        let mut paused_unreadable = paused.clone();
        paused_unreadable.unavailable = unavailable(1);
        assert_eq!(
            window_height(&paused_unreadable),
            176.0,
            "an unreadable area sizes nothing"
        );

        assert_eq!(window_height(&calm_full()), 228.0, "calm: the judge's line");
        assert_eq!(rows_for(&calm_full()), vec![24.0, 72.0, 44.0, 32.0]);
        let mut authored = calm_full();
        authored.judge = None;
        assert_eq!(window_height(&authored), 176.0, "calm: checked ago");
        assert_eq!(rows_for(&authored), vec![24.0, 20.0, 44.0, 32.0]);
        let mut unreadable = calm_full();
        unreadable.unavailable = unavailable(3);
        assert_eq!(window_height(&unreadable), 228.0, "calm: no unreadable row");
        let mut no_provider = authored.clone();
        no_provider.ai = ai(false, None);
        assert_eq!(
            window_height(&no_provider),
            176.0,
            "calm: no field, no connect line"
        );
        let mut apple_calm = calm_full();
        apple_calm.ai = ai(true, Some(ModelProvider::Apple));
        apple_calm.judge = Some(JudgeLine {
            provider: ModelProvider::Apple,
            ..judge(Rating::Calm)
        });
        assert_eq!(
            window_height(&apple_calm),
            176.0,
            "calm: an On this Mac line is hidden, checked ago stands"
        );
        let mut no_report = authored.clone();
        no_report.report = None;
        no_report.next = None;
        assert_eq!(window_height(&no_report), 176.0, "calm: no check-up row");
        let mut checking = calm_full();
        checking.checking = true;
        assert_eq!(
            window_height(&checking),
            176.0,
            "while checking the line is Checking now, judge or not"
        );
        let mut unchecked = authored.clone();
        unchecked.last_check_at = None;
        assert_eq!(window_height(&unchecked), 176.0, "never checked: one line");
        let mut mismatched = calm_full();
        mismatched.judge = Some(judge(Rating::KeepAnEye));
        assert_eq!(
            window_height(&mismatched),
            176.0,
            "a judge line for another rating is not drawn"
        );

        assert_eq!(
            window_height(&look_full(1)),
            228.0,
            "look: the judge's line"
        );
        assert_eq!(rows_for(&look_full(1)), vec![24.0, 72.0, 44.0, 32.0]);
        let mut no_reason = look_full(1);
        no_reason.judge = None;
        assert_eq!(window_height(&no_reason), 196.0, "look: the headline");
        assert_eq!(rows_for(&no_reason), vec![24.0, 40.0, 44.0, 32.0]);
        let mut no_link = look_full(1);
        no_link.ai = ai(false, Some(ModelProvider::Chatgpt));
        assert_eq!(
            window_height(&no_link),
            228.0,
            "look: the AI switch sizes no link"
        );
        let mut look_apple = look_full(1);
        look_apple.ai = ai(true, Some(ModelProvider::Apple));
        look_apple.judge = Some(JudgeLine {
            provider: ModelProvider::Apple,
            ..judge(Rating::KeepAnEye)
        });
        assert_eq!(
            window_height(&look_apple),
            228.0,
            "look: the judge row is 72 flat, no badge"
        );
        let mut look_unreadable = no_reason.clone();
        look_unreadable.unavailable = unavailable(1);
        assert_eq!(
            window_height(&look_unreadable),
            196.0,
            "look: no unreadable count"
        );
        let mut empty = look_full(0);
        empty.rules_since = Some(RulesSince {
            report_id: "demo-report".into(),
            appeared: 1,
        });
        assert_eq!(window_height(&empty), 228.0, "look-empty: the judge's line");
        empty.judge = None;
        assert_eq!(window_height(&empty), 176.0, "look-empty: the count line");
        assert_eq!(rows_for(&empty), vec![24.0, 20.0, 44.0, 32.0]);
        let mut look_checking = look_full(1);
        look_checking.checking = true;
        assert_eq!(window_height(&look_checking), 176.0, "look while checking");

        assert_eq!(
            window_height(&act_full(true)),
            228.0,
            "act: the judge's line"
        );
        assert_eq!(window_height(&act_full(false)), 196.0, "act: the headline");
        assert_eq!(rows_for(&act_full(false)), vec![24.0, 40.0, 44.0, 32.0]);
        let mut act_apple = act_full(true);
        act_apple.ai = ai(true, Some(ModelProvider::Apple));
        act_apple.judge = Some(JudgeLine {
            provider: ModelProvider::Apple,
            ..judge(Rating::ActNow)
        });
        assert_eq!(
            window_height(&act_apple),
            228.0,
            "act: the Apple line is 72 too"
        );
        let mut act_unreadable = act_full(true);
        act_unreadable.unavailable = unavailable(1);
        assert_eq!(window_height(&act_unreadable), 228.0, "act: nothing to cap");
        let mut act_empty = act_full(true);
        act_empty.items.clear();
        assert_eq!(
            window_height(&act_empty),
            228.0,
            "act with no item: the judge's line"
        );
        act_empty.judge = None;
        assert_eq!(
            window_height(&act_empty),
            176.0,
            "act with no item: the count line"
        );
    }

    #[test]
    fn the_window_height_never_passes_240() {
        for rating in Rating::ALL {
            for items in [0, 3] {
                for checking in [false, true] {
                    let mut s = state(*rating, items, CHECKED);
                    s.checking = checking;
                    s.ai = ai(true, Some(ModelProvider::Chatgpt));
                    s.judge = Some(judge(*rating));
                    s.unavailable = unavailable(3);
                    s.report = Some(report());
                    s.next = Some(next());
                    assert!(
                        window_height(&s) <= MAX_WINDOW_HEIGHT,
                        "{}",
                        rating.as_str()
                    );
                    assert_eq!(rows_for(&s).len(), 4, "four rows after the first run");
                }
            }
        }
        assert_eq!(MAX_WINDOW_HEIGHT, 240.0);
        assert_eq!(
            WINDOW_SIZE.height, 360.0,
            "the config's pre-show size is unchanged"
        );
    }

    #[test]
    fn closing_main_hides_with_the_watch_active_and_exits_with_it_inactive() {
        assert_eq!(close_action(true), CloseAction::Hide);
        assert_eq!(
            close_action(false),
            CloseAction::Exit,
            "switched off or unlicensed: no tray item, so the process ends"
        );
    }

    #[test]
    fn tooltips_follow_the_three_sentences() {
        let now = at("2026-10-17T12:00:00Z");
        assert_eq!(
            tooltip(&state(Rating::Calm, 0, Some("2026-10-17T11:48:00Z")), now),
            "Talos Labs: nothing changed since the last check. Checked 10 minutes ago."
        );
        assert_eq!(
            tooltip(&state(Rating::Calm, 0, None), now),
            "Talos Labs: nothing changed since the last check."
        );
        assert_eq!(
            tooltip(&state(Rating::KeepAnEye, 0, None), now),
            "Talos Labs: something to look at.",
            "no item, no count"
        );
        assert_eq!(
            tooltip(&state(Rating::KeepAnEye, 1, None), now),
            "Talos Labs: one thing to look at."
        );
        assert_eq!(
            tooltip(&state(Rating::KeepAnEye, 3, None), now),
            "Talos Labs: 3 things to look at."
        );
        assert_eq!(
            tooltip(&state(Rating::ActNow, 2, None), now),
            "Talos Labs: act now."
        );
    }

    #[test]
    fn tooltips_carry_no_machine_text() {
        let now = at("2026-10-17T12:00:00Z");
        for rating in Rating::ALL {
            let text = tooltip(&state(*rating, 2, Some("2026-10-17T11:00:00Z")), now);
            assert!(text.starts_with("Talos Labs: "), "{text}");
            assert!(!text.contains('/'), "{text}");
            assert_eq!(text.matches(':').count(), 1, "{text}");
        }
    }

    #[test]
    fn menu_ids_map_to_the_tray_actions_and_quit_is_left_to_the_app_menu() {
        assert_eq!(menu_action(OPEN_ID), Some(TrayAction::Open));
        assert_eq!(menu_action(HISTORY_ID), Some(TrayAction::SearchHistory));
        assert_eq!(menu_action(EMAIL_ID), Some(TrayAction::CheckEmail));
        assert_eq!(menu_action(CHECK_ID), Some(TrayAction::CheckNow));
        assert_eq!(menu_action(PAUSE_ID), Some(TrayAction::Pause));
        assert_eq!(menu_action(OFF_ID), Some(TrayAction::TurnOff));
        assert_eq!(menu_action(QUIT_ID), None);
        assert_eq!(menu_action("quit"), None);
        assert_eq!(menu_action(crate::menu::SETTINGS_ID), None);
    }

    #[test]
    fn pending_tray_tasks_are_closed_latest_wins_and_consumed_once() {
        let state = TrayState::default();
        assert_eq!(state.take_pending_task(), None);
        state.queue_task(TrayTask::SearchSecurityHistory);
        assert_eq!(
            state.take_pending_task(),
            Some(TrayTask::SearchSecurityHistory)
        );
        assert_eq!(state.take_pending_task(), None);
        state.queue_task(TrayTask::SearchSecurityHistory);
        state.queue_task(TrayTask::CheckEmail);
        assert_eq!(state.take_pending_task(), Some(TrayTask::CheckEmail));
        assert_eq!(state.take_pending_task(), None);
        assert_eq!(
            serde_json::to_value(TrayTask::CheckEmail).unwrap(),
            serde_json::json!("check_email")
        );
    }

    #[test]
    fn the_file_notification_binds_only_an_opaque_record_id() {
        let id = "a".repeat(32);
        let task = file_review_task(&serde_json::json!(id));
        assert_eq!(
            serde_json::to_value(task).unwrap(),
            serde_json::json!({ "kind": "review_files", "incidentId": id })
        );
        let task = file_review_task(&serde_json::json!("/Users/local/Downloads/file"));
        assert_eq!(
            serde_json::to_value(task).unwrap(),
            serde_json::json!({ "kind": "review_files", "incidentId": null })
        );
    }

    #[test]
    fn a_system_banner_routes_only_a_known_signal() {
        let signal = serde_json::json!("sig.persistence_new");
        assert_eq!(
            serde_json::to_value(signal_review_task(&signal).unwrap()).unwrap(),
            serde_json::json!({ "kind": "review_signal", "signalId": signal })
        );
        assert_eq!(
            signal_review_task(&serde_json::json!("sig.unrecognized")),
            None
        );
    }

    #[test]
    fn the_open_payload_is_the_screen_word() {
        let value = serde_json::to_value(OpenPayload {
            screen: OpenScreen::SettingsWatch,
            question: None,
        })
        .unwrap();
        assert_eq!(
            value,
            serde_json::json!({ "screen": "settings_watch" }),
            "no question key when there is none"
        );
        let value = serde_json::to_value(OpenPayload {
            screen: OpenScreen::Chat,
            question: Some("What changed?".into()),
        })
        .unwrap();
        assert_eq!(
            value,
            serde_json::json!({ "screen": "chat", "question": "What changed?" })
        );
    }

    #[test]
    fn the_paused_tooltip_names_the_local_time_and_falls_back_on_a_bad_one() {
        let now = at("2026-10-17T12:00:00Z");
        let mut paused = state(Rating::ActNow, 2, CHECKED);
        paused.paused_until = Some("2026-10-17T13:30:00.000Z".into());
        let text = tooltip(&paused, now);
        assert!(text.starts_with("Talos Labs: paused until "), "{text}");
        let tail = text.trim_start_matches("Talos Labs: paused until ");
        let bytes = tail.as_bytes();
        assert_eq!(bytes.len(), 6, "{text}");
        assert!(
            bytes[0].is_ascii_digit()
                && bytes[1].is_ascii_digit()
                && bytes[2] == b':'
                && bytes[3].is_ascii_digit()
                && bytes[4].is_ascii_digit()
                && bytes[5] == b'.',
            "{text}"
        );
        let expected = DateTime::parse_from_rfc3339("2026-10-17T13:30:00.000Z")
            .unwrap()
            .with_timezone(&Local)
            .format("%H:%M")
            .to_string();
        assert_eq!(text, format!("Talos Labs: paused until {expected}."));
        paused.paused_until = Some("soon".into());
        assert_eq!(
            tooltip(&paused, now),
            "Talos Labs: act now.",
            "an unreadable time falls back to the rating form"
        );
    }

    #[test]
    fn the_blur_window_is_150ms() {
        assert_eq!(BLUR_IGNORE, Duration::from_millis(150));
    }

    #[test]
    fn turning_the_watch_off_with_main_hidden_shows_it_and_with_no_main_exits() {
        assert_eq!(turn_off_follow_up(true, true), TurnOffFollowUp::Show);
        assert_eq!(turn_off_follow_up(true, false), TurnOffFollowUp::Nothing);
        assert_eq!(turn_off_follow_up(false, true), TurnOffFollowUp::Exit);
        assert_eq!(turn_off_follow_up(false, false), TurnOffFollowUp::Exit);
        for hidden in [true, false] {
            assert_ne!(
                turn_off_follow_up(false, hidden),
                TurnOffFollowUp::Nothing,
                "no window, no Dock icon and no tray item would be an invisible process"
            );
        }
    }

    #[test]
    fn tray_state_starts_closed_and_unhooked() {
        let state = TrayState::default();
        assert!(!state.window_open.load(Ordering::SeqCst));
        assert!(!state.tap_hooked.load(Ordering::SeqCst));
        assert!(!state.main_hidden.load(Ordering::SeqCst));
        assert_eq!(*state.last_click.lock().unwrap(), None);
        assert_eq!(*state.shown_rating.lock().unwrap(), None);
        assert_eq!(*state.shown_tooltip.lock().unwrap(), None);
        assert_eq!(*state.shown_height.lock().unwrap(), None);
        assert_eq!(state.take_pending_state(), None);
    }

    #[test]
    fn tray_updates_coalesce_and_wake_again_after_the_main_loop_drains_them() {
        let tray = TrayState::default();
        assert!(tray.queue_state(state(Rating::Calm, 0, None)));
        assert!(!tray.queue_state(state(Rating::KeepAnEye, 1, CHECKED)));
        let latest = state(Rating::ActNow, 3, CHECKED);
        assert!(!tray.queue_state(latest.clone()));
        assert_eq!(tray.take_pending_state(), Some(latest));
        assert_eq!(tray.take_pending_state(), None);
        assert!(tray.queue_state(state(Rating::Calm, 0, CHECKED)));
    }

    #[test]
    fn turning_the_watch_off_replaces_a_pending_create_and_can_be_reenabled() {
        let tray = TrayState::default();
        let on = WatchState {
            enabled: true,
            licensed: true,
            ..WatchState::default()
        };
        for off in [
            WatchState {
                enabled: false,
                ..on.clone()
            },
            WatchState {
                licensed: false,
                ..on.clone()
            },
        ] {
            assert!(tray.queue_state(on.clone()));
            assert!(!tray.queue_state(off.clone()));
            assert_eq!(tray.take_pending_state(), Some(off));
            assert!(tray.queue_state(on.clone()));
            assert_eq!(tray.take_pending_state(), Some(on.clone()));
        }
    }

    #[test]
    fn app_opened_is_written_with_each_how_and_the_launch_says_hidden() {
        let dir = std::env::temp_dir().join(format!("talos-tray-journal-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        note_opened(Some(&dir), OpenHow::Launch, None, true);
        for how in OpenHow::ALL
            .iter()
            .copied()
            .filter(|h| *h != OpenHow::Launch)
        {
            note_opened(Some(&dir), how, Some(OpenScreen::Noticed), false);
        }
        note_opened(None, OpenHow::Reopen, None, false);
        // The lines written, minus the `day_started` line the store puts first.
        let written: Vec<JournalEvent> = crate::journal::read(&dir, None)
            .unwrap()
            .entries
            .into_iter()
            .map(|e| e.event)
            .filter(|e| !matches!(e, JournalEvent::DayStarted(_)))
            .collect();
        let hows: Vec<OpenHow> = written
            .iter()
            .map(|e| match e {
                JournalEvent::AppOpened(opened) => opened.how,
                other => panic!("{other:?}"),
            })
            .collect();
        assert_eq!(hows, OpenHow::ALL);
        assert_eq!(
            written[0],
            JournalEvent::AppOpened(AppOpened {
                how: OpenHow::Launch,
                screen: None,
                hidden: true,
            })
        );
        assert!(written[1..].iter().all(|e| matches!(
            e,
            JournalEvent::AppOpened(AppOpened {
                screen: Some(OpenScreen::Noticed),
                hidden: false,
                ..
            })
        )));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_dock_reopen_and_the_second_instance_name_themselves() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let lib = std::fs::read_to_string(root.join("src/lib.rs")).unwrap();
        assert!(
            lib.contains("RunEvent::Reopen { .. } => tray::open_main_plain(app, OpenHow::Reopen)"),
            "the Dock reopen writes how: reopen"
        );
        assert!(
            lib.contains("OpenHow::Launch,"),
            "the launch writes how: launch"
        );
        let tray = std::fs::read_to_string(root.join("src/tray.rs")).unwrap();
        let body: String = tray
            .split("pub fn on_second_instance(")
            .nth(1)
            .unwrap()
            .chars()
            .take(200)
            .collect();
        assert!(
            body.contains("open_main_plain(app, OpenHow::SecondInstance)"),
            "{body}"
        );
        let commands = std::fs::read_to_string(root.join("src/commands.rs")).unwrap();
        assert!(commands.contains("open_main(&app, OpenHow::WatchWindow, screen, question)"));
    }
}
