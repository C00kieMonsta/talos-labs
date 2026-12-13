//! Opt-in Downloads events, a one-slot queue and periodic reconciliation. Observation does not prevent execution.
use super::{ProtectionStore, Scope};
use notify::{RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError, mpsc};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

const MAX_UNRETAINED_NOTIFICATION_FINGERPRINTS: usize = super::MAX_FILES * 4;

fn remember_unretained_fingerprints(
    fingerprints: &[String],
    seen: &mut std::collections::HashSet<String>,
    order: &mut std::collections::VecDeque<String>,
) -> bool {
    let mut fresh = false;
    for fingerprint in fingerprints {
        if seen.remove(fingerprint) {
            if let Some(index) = order.iter().position(|item| item == fingerprint) {
                order.remove(index);
            }
        } else {
            fresh = true;
        }
        seen.insert(fingerprint.clone());
        order.push_back(fingerprint.clone());
        if order.len() > MAX_UNRETAINED_NOTIFICATION_FINGERPRINTS
            && let Some(expired) = order.pop_front()
        {
            seen.remove(&expired);
        }
    }
    fresh
}
#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorStatus {
    pub enabled: bool,
    pub running: bool,
    pub coverage_gap: bool,
    pub last_error: Option<String>,
    pub folder: Option<String>,
}
#[derive(Default)]
struct Inner {
    configuration: Mutex<()>,
    revision: AtomicU64,
    paths: Mutex<std::collections::VecDeque<std::path::PathBuf>>,
    enabled: AtomicBool,
    running: AtomicBool,
    gap: AtomicBool,
    error: Mutex<Option<String>>,
    active: Mutex<Option<Arc<AtomicBool>>>,
    wake: Mutex<Option<mpsc::SyncSender<()>>>,
    folder: Mutex<Option<std::path::PathBuf>>,
    action_until: Mutex<Option<Instant>>,
}
#[derive(Default)]
pub struct MonitorState {
    inner: Arc<Inner>,
    started: AtomicBool,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Policy {
    enabled: bool,
    #[serde(default)]
    folder: Option<std::path::PathBuf>,
}
impl MonitorState {
    pub fn snapshot(&self) -> MonitorStatus {
        MonitorStatus {
            enabled: self.inner.enabled.load(Ordering::SeqCst),
            running: self.inner.running.load(Ordering::SeqCst),
            coverage_gap: self.inner.gap.load(Ordering::SeqCst),
            last_error: self
                .inner
                .error
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .clone(),
            folder: self
                .inner
                .folder
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned()),
        }
    }
    fn wake(&self) {
        if let Some(tx) = self
            .inner
            .wake
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .as_ref()
        {
            let _ = tx.try_send(());
        }
    }
    fn cancel_owned(&self) {
        if let Some(flag) = self
            .inner
            .active
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .as_ref()
        {
            flag.store(true, Ordering::SeqCst);
        }
    }
    fn yield_for_action(&self) {
        *self
            .inner
            .action_until
            .lock()
            .unwrap_or_else(PoisonError::into_inner) =
            Some(Instant::now() + Duration::from_secs(10));
        self.cancel_owned();
        let started = Instant::now();
        while self
            .inner
            .active
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .is_some()
            && started.elapsed() < Duration::from_secs(2)
        {
            std::thread::sleep(Duration::from_millis(10));
        }
    }
}
pub fn yield_for_action(app: &AppHandle) {
    app.state::<MonitorState>().yield_for_action();
}
fn action_pending(inner: &Inner) -> bool {
    inner
        .action_until
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .is_some_and(|until| Instant::now() < until)
}
pub(super) fn validate_folder(
    home: &std::path::Path,
    folder: &std::path::Path,
) -> Result<(), String> {
    if !folder.starts_with(Scope::Downloads.under(home))
        || folder
            .components()
            .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return Err("invalid_monitor_folder".into());
    }
    super::files::directory(folder)
        .map_err(|_| "invalid_monitor_folder".into())
        .map(|_| ())
}
pub fn choose_folder(
    app: &AppHandle,
    folder: Option<std::path::PathBuf>,
) -> Result<MonitorStatus, String> {
    let state = app.state::<MonitorState>();
    let _configuration = state
        .inner
        .configuration
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    if state.inner.enabled.load(Ordering::SeqCst) {
        return Err("monitor_enabled".into());
    }
    let home = dirs::home_dir()
        .and_then(|p| p.canonicalize().ok())
        .ok_or("home_unavailable")?;
    if let Some(folder) = &folder {
        validate_folder(&home, folder)?;
    }
    let dir = super::root(&crate::commands::app_data_dir(app)?)?;
    crate::report_store::write_private(
        &dir.join("monitor.json"),
        &serde_json::to_vec(&Policy {
            enabled: false,
            folder: folder.clone(),
        })
        .map_err(|_| "storage_invalid")?,
    )
    .map_err(|_| "storage_unavailable")?;
    *state
        .inner
        .folder
        .lock()
        .unwrap_or_else(PoisonError::into_inner) = folder;
    state
        .inner
        .paths
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clear();
    state.wake();
    Ok(state.snapshot())
}
pub fn configure(app: &AppHandle, enabled: bool) -> Result<MonitorStatus, String> {
    let state = app.state::<MonitorState>();
    let _configuration = state
        .inner
        .configuration
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    if enabled && !crate::watch::is_active(app) {
        return Err("watch_off".into());
    }
    let data = crate::commands::app_data_dir(app)?;
    let dir = super::root(&data)?;
    if enabled {
        let engine = super::engine::status(&dir);
        if !engine.installed || !engine.database_present || engine.stale {
            return Err("signatures_stale".into());
        }
    }
    crate::report_store::write_private(
        &dir.join("monitor.json"),
        &serde_json::to_vec(&Policy {
            enabled,
            folder: state
                .inner
                .folder
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .clone(),
        })
        .map_err(|_| "storage_invalid")?,
    )
    .map_err(|_| "storage_unavailable")?;
    state.inner.enabled.store(enabled, Ordering::SeqCst);
    if !enabled {
        state.cancel_owned();
    }
    state.wake();
    Ok(state.snapshot())
}
pub fn synchronize(app: &AppHandle) {
    if let Some(state) = app.try_state::<MonitorState>() {
        if !crate::watch::is_active(app) {
            state.cancel_owned();
        }
        state.wake();
    }
}
pub fn stop(app: &AppHandle) {
    if let Some(state) = app.try_state::<MonitorState>() {
        state.inner.enabled.store(false, Ordering::SeqCst);
        state.cancel_owned();
        state.wake();
    }
}
pub fn initialize(app: &AppHandle) {
    let state = app.state::<MonitorState>();
    if state.started.swap(true, Ordering::SeqCst) {
        return;
    }
    let Ok(data) = crate::commands::app_data_dir(app) else {
        return;
    };
    let Ok(dir) = super::root(&data) else {
        return;
    };
    match super::files::open(&dir.join("monitor.json")) {
        Ok(file) => {
            use std::io::Read;
            let parsed = serde_json::from_reader::<_, Policy>(file.take(4096));
            match parsed {
                Ok(policy) => {
                    *state
                        .inner
                        .folder
                        .lock()
                        .unwrap_or_else(PoisonError::into_inner) = policy.folder;
                    state.inner.enabled.store(policy.enabled, Ordering::SeqCst);
                }
                Err(_) => {
                    *state
                        .inner
                        .error
                        .lock()
                        .unwrap_or_else(PoisonError::into_inner) = Some("storage_invalid".into())
                }
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => {
            *state
                .inner
                .error
                .lock()
                .unwrap_or_else(PoisonError::into_inner) = Some("storage_unavailable".into())
        }
    }
    let (tx, rx) = mpsc::sync_channel(1);
    *state
        .inner
        .wake
        .lock()
        .unwrap_or_else(PoisonError::into_inner) = Some(tx.clone());
    let inner = state.inner.clone();
    let app = app.clone();
    let _ = std::thread::Builder::new()
        .name("talos-file-monitor".into())
        .spawn(move || run(app, data, inner, tx, rx));
}
fn run(
    app: AppHandle,
    data: std::path::PathBuf,
    inner: Arc<Inner>,
    tx: mpsc::SyncSender<()>,
    rx: mpsc::Receiver<()>,
) {
    let Some(home) = dirs::home_dir().and_then(|path| path.canonicalize().ok()) else {
        return;
    };
    let mut notified = super::root(&data)
        .and_then(|dir| super::load(&dir))
        .map(|stored| {
            stored
                .incidents
                .into_iter()
                .map(|incident| incident.id)
                .collect::<std::collections::HashSet<_>>()
        })
        .unwrap_or_default();
    let mut seen_unretained_fingerprints = std::collections::HashSet::new();
    let mut unretained_fingerprint_order = std::collections::VecDeque::new();
    let mut watcher = None;
    let mut watched_folder = None;
    let mut pending = true;
    let mut next = Instant::now();
    let mut reconcile = Instant::now();
    loop {
        let received = rx.recv_timeout(Duration::from_secs(1)).is_ok();
        if received {
            pending = true;
        }
        let folder = inner
            .folder
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone();
        if watched_folder != folder {
            watcher = None;
            watched_folder = folder.clone();
            reconcile = Instant::now();
        }
        if !inner.enabled.load(Ordering::SeqCst) || !crate::watch::is_active(&app) {
            watcher = None;
            if inner.running.swap(false, Ordering::SeqCst) {
                let _ = app.emit("protection:changed", ());
            }
            pending = true;
            continue;
        }
        if action_pending(&inner) {
            continue;
        }
        if folder
            .as_ref()
            .is_some_and(|folder| validate_folder(&home, folder).is_err())
        {
            watcher = None;
            inner.running.store(false, Ordering::SeqCst);
            inner.gap.store(true, Ordering::SeqCst);
            *inner.error.lock().unwrap_or_else(PoisonError::into_inner) =
                Some("invalid_monitor_folder".into());
            continue;
        }
        if watcher.is_none() {
            let queue = tx.clone();
            let state = inner.clone();
            let created =
                notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
                    if event
                        .as_ref()
                        .is_ok_and(|e| matches!(e.kind, notify::EventKind::Access(_)))
                    {
                        return;
                    }
                    // Keep the generation, queued paths, and coverage gap in one critical
                    // section. A scanner must never capture a generation for paths it has
                    // not drained, or clear a gap after a callback has raised it.
                    let mut paths = state.paths.lock().unwrap_or_else(PoisonError::into_inner);
                    state.revision.fetch_add(1, Ordering::SeqCst);
                    if let Ok(event) = &event {
                        for path in event.paths.iter().take(64) {
                            if paths.contains(path) {
                                continue;
                            }
                            if paths.len() >= 32 {
                                paths.pop_front();
                                state.gap.store(true, Ordering::SeqCst);
                            }
                            paths.push_back(path.clone());
                        }
                    }
                    if event.as_ref().is_err()
                        || event.as_ref().is_ok_and(notify::Event::need_rescan)
                    {
                        state.gap.store(true, Ordering::SeqCst);
                    }
                    if queue.try_send(()).is_err() {
                        state.gap.store(true, Ordering::SeqCst);
                    }
                    drop(paths);
                });
            let result = created.and_then(|mut item| {
                item.watch(
                    folder.as_deref().unwrap_or(&Scope::Downloads.under(&home)),
                    RecursiveMode::Recursive,
                )?;
                Ok(item)
            });
            match result {
                Ok(item) => {
                    watcher = Some(item);
                    reconcile = Instant::now();
                    inner.running.store(true, Ordering::SeqCst);
                    let _ = app.emit("protection:changed", ());
                    pending = true;
                }
                Err(_) => {
                    *inner.error.lock().unwrap_or_else(PoisonError::into_inner) =
                        Some("monitor_unavailable".into());
                    inner.gap.store(true, Ordering::SeqCst);
                    continue;
                }
            }
        }
        if received {
            pending = true;
        }
        if Instant::now() >= reconcile {
            pending = true;
        }
        if !pending || Instant::now() < next {
            continue;
        }
        // Changed paths get a bounded batch. Initial and periodic passes reconcile the folder.
        let store = app.state::<ProtectionStore>();
        let Ok(cancel) = store.begin() else {
            next = Instant::now() + Duration::from_secs(1);
            continue;
        };
        *inner.active.lock().unwrap_or_else(PoisonError::into_inner) = Some(cancel.clone());
        if !inner.enabled.load(Ordering::SeqCst)
            || !crate::watch::is_active(&app)
            || action_pending(&inner)
        {
            cancel.store(true, Ordering::SeqCst);
        }
        if cancel.load(Ordering::SeqCst) {
            store.finish(&cancel);
            *inner.active.lock().unwrap_or_else(PoisonError::into_inner) = None;
            continue;
        }
        let (revision, paths) = {
            let mut queued = inner.paths.lock().unwrap_or_else(PoisonError::into_inner);
            let paths = queued.drain(..).collect::<Vec<_>>();
            let revision = inner.revision.load(Ordering::SeqCst);
            (revision, paths)
        };
        let full = needs_full_reconciliation(
            inner.gap.load(Ordering::SeqCst),
            Instant::now() >= reconcile,
            &paths,
        );
        let report = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            super::scan::run_focused(
                &data,
                &home,
                Scope::Downloads,
                &cancel,
                &paths,
                folder.as_deref(),
                super::scan::ScanSource::Monitor { full },
            )
        }))
        .unwrap_or_else(|_| Err("worker_failed".into()));
        store.finish(&cancel);
        *inner.active.lock().unwrap_or_else(PoisonError::into_inner) = None;
        match report {
            Ok(report) => {
                let queued = inner.paths.lock().unwrap_or_else(PoisonError::into_inner);
                let gap = scan_leaves_gap(
                    report.status == "completed",
                    revision != inner.revision.load(Ordering::SeqCst),
                    !queued.is_empty(),
                );
                inner.gap.store(gap, Ordering::SeqCst);
                drop(queued);
                *inner.error.lock().unwrap_or_else(PoisonError::into_inner) = None;
                let _ = app.emit("protection:changed", ());
                let fresh = super::root(&data)
                    .and_then(|dir| super::load(&dir))
                    .is_ok_and(|stored| {
                        let mut fresh = false;
                        for item in stored.incidents {
                            fresh = notified.insert(item.id) || fresh;
                        }
                        fresh
                    });
                let fresh_unretained = remember_unretained_fingerprints(
                    &report.unretained_fingerprints,
                    &mut seen_unretained_fingerprints,
                    &mut unretained_fingerprint_order,
                );
                if report.detections > 0
                    && (fresh || fresh_unretained)
                    && app
                        .state::<crate::watch::WatchStore>()
                        .settings(&app)
                        .notify
                {
                    let message = if report.unretained_detections > 0 {
                        "A file check found a match that could not be saved. Open Talos to review the scan warning."
                    } else {
                        "A file check found a match. Open Talos to review the detection."
                    };
                    let _ = crate::tray::send_notification(&app, message);
                }
            }
            Err(code) => {
                inner.gap.store(true, Ordering::SeqCst);
                *inner.error.lock().unwrap_or_else(PoisonError::into_inner) = Some(code);
            }
        }
        let _ = app.emit("protection:changed", ());
        pending =
            cancel.load(Ordering::SeqCst) || revision != inner.revision.load(Ordering::SeqCst);
        next = Instant::now() + Duration::from_secs(2);
        if full && !cancel.load(Ordering::SeqCst) {
            reconcile = Instant::now() + Duration::from_secs(600);
        }
    }
}

fn needs_full_reconciliation(gap: bool, reconcile_due: bool, paths: &[std::path::PathBuf]) -> bool {
    gap || reconcile_due
        || paths.is_empty()
        || paths
            .iter()
            .all(|path| !std::fs::symlink_metadata(path).is_ok_and(|meta| meta.is_file()))
}
fn scan_leaves_gap(completed: bool, generation_changed: bool, queued_paths: bool) -> bool {
    !completed || generation_changed || queued_paths
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unretained_match_notifications_deduplicate_new_fingerprints_with_a_bound() {
        let mut seen = std::collections::HashSet::new();
        let mut order = std::collections::VecDeque::new();
        let full_scan = (0..MAX_UNRETAINED_NOTIFICATION_FINGERPRINTS)
            .map(|index| format!("fingerprint-{index}"))
            .collect::<Vec<_>>();
        assert!(remember_unretained_fingerprints(
            &full_scan, &mut seen, &mut order,
        ));
        assert!(!remember_unretained_fingerprints(
            &full_scan, &mut seen, &mut order,
        ));

        let mut overlapping = full_scan[..super::super::MAX_FILES / 2].to_vec();
        overlapping.extend((0..super::super::MAX_FILES / 2).map(|index| format!("new-{index}")));
        assert!(remember_unretained_fingerprints(
            &overlapping,
            &mut seen,
            &mut order,
        ));
        assert!(!remember_unretained_fingerprints(
            &overlapping,
            &mut seen,
            &mut order,
        ));
        assert_eq!(order.len(), MAX_UNRETAINED_NOTIFICATION_FINGERPRINTS);

        let subset = overlapping[..super::super::MAX_FILES / 2].to_vec();
        assert!(!remember_unretained_fingerprints(
            &subset, &mut seen, &mut order,
        ));
        let other_subset = overlapping[super::super::MAX_FILES / 2..].to_vec();
        assert!(!remember_unretained_fingerprints(
            &other_subset,
            &mut seen,
            &mut order,
        ));
    }

    #[test]
    fn an_existing_coverage_gap_forces_full_reconciliation_with_queued_files() {
        let root =
            std::env::temp_dir().join(format!("talos-monitor-{}", super::super::files::id()));
        std::fs::create_dir(&root).unwrap();
        let file = root.join("changed.txt");
        std::fs::write(&file, b"inert fixture").unwrap();

        assert!(!needs_full_reconciliation(
            false,
            false,
            std::slice::from_ref(&file)
        ));
        assert!(needs_full_reconciliation(
            true,
            false,
            std::slice::from_ref(&file)
        ));

        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn scan_completion_clears_only_a_stable_complete_coverage_pass() {
        assert!(!scan_leaves_gap(true, false, false));
        assert!(scan_leaves_gap(false, false, false));
        assert!(scan_leaves_gap(true, true, false));
        assert!(scan_leaves_gap(true, false, true));
    }

    #[test]
    fn action_priority_cancels_only_the_monitor_and_holds_new_checks() {
        let state = MonitorState::default();
        let flag = Arc::new(AtomicBool::new(false));
        *state.inner.active.lock().unwrap() = Some(flag.clone());
        let inner = state.inner.clone();
        let worker = std::thread::spawn(move || {
            while !flag.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(1));
            }
            *inner.active.lock().unwrap() = None;
        });
        state.yield_for_action();
        worker.join().unwrap();
        assert!(action_pending(&state.inner));
        assert!(state.inner.active.lock().unwrap().is_none());
    }
    #[test]
    fn chosen_folders_stay_inside_downloads_and_refuse_links() {
        let home = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("talos-monitor-{}", super::super::files::id()));
        std::fs::create_dir_all(home.join("Downloads/selected")).unwrap();
        assert!(validate_folder(&home, &home.join("Downloads/selected")).is_ok());
        assert!(validate_folder(&home, &home).is_err());
        assert!(validate_folder(&home, &home.join("Downloads/../Downloads/selected")).is_err());
        std::os::unix::fs::symlink(
            home.join("Downloads/selected"),
            home.join("Downloads/linked"),
        )
        .unwrap();
        assert!(validate_folder(&home, &home.join("Downloads/linked")).is_err());
        std::fs::remove_dir_all(home).unwrap();
        let old: Policy = serde_json::from_str(r#"{"enabled":false}"#).unwrap();
        assert!(old.folder.is_none());
    }
    #[test]
    fn disabling_the_monitor_cancels_only_its_owned_job() {
        let state = MonitorState::default();
        let owned = Arc::new(AtomicBool::new(false));
        let other = AtomicBool::new(false);
        *state.inner.active.lock().unwrap() = Some(owned.clone());
        state.cancel_owned();
        assert!(owned.load(Ordering::SeqCst));
        assert!(!other.load(Ordering::SeqCst));
        assert!(!state.snapshot().enabled);
        assert!(!state.snapshot().running);
    }
    #[test]
    fn an_event_burst_uses_one_pending_slot() {
        let state = MonitorState::default();
        let (sender, receiver) = mpsc::sync_channel(1);
        *state.inner.wake.lock().unwrap() = Some(sender);
        for _ in 0..10000 {
            state.wake();
        }
        assert!(receiver.try_recv().is_ok());
        assert!(receiver.try_recv().is_err());
    }
}
