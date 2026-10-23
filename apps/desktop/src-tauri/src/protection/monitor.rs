//! Opt-in Downloads events, a one-slot queue and periodic reconciliation. Observation does not prevent execution.
use super::{ProtectionStore, Scope};
use notify::{RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError, mpsc};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorStatus {
    pub enabled: bool,
    pub running: bool,
    pub coverage_gap: bool,
    pub last_error: Option<String>,
}
#[derive(Default)]
struct Inner {
    revision: AtomicU64,
    paths: Mutex<std::collections::VecDeque<std::path::PathBuf>>,
    enabled: AtomicBool,
    running: AtomicBool,
    gap: AtomicBool,
    error: Mutex<Option<String>>,
    active: Mutex<Option<Arc<AtomicBool>>>,
    wake: Mutex<Option<mpsc::SyncSender<()>>>,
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
}
pub fn configure(app: &AppHandle, enabled: bool) -> Result<MonitorStatus, String> {
    let state = app.state::<MonitorState>();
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
        &serde_json::to_vec(&Policy { enabled }).map_err(|_| "storage_invalid")?,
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
                Ok(policy) => state.inner.enabled.store(policy.enabled, Ordering::SeqCst),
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
    let mut watcher = None;
    let mut pending = true;
    let mut next = Instant::now();
    let mut reconcile = Instant::now();
    loop {
        let received = rx.recv_timeout(Duration::from_secs(1)).is_ok();
        if !inner.enabled.load(Ordering::SeqCst) || !crate::watch::is_active(&app) {
            watcher = None;
            if inner.running.swap(false, Ordering::SeqCst) {
                let _ = app.emit("protection:changed", ());
            }
            pending = true;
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
                    state.revision.fetch_add(1, Ordering::SeqCst);
                    if let Ok(event) = &event {
                        let mut paths = state.paths.lock().unwrap_or_else(PoisonError::into_inner);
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
                });
            let result = created.and_then(|mut item| {
                item.watch(&Scope::Downloads.under(&home), RecursiveMode::Recursive)?;
                Ok(item)
            });
            match result {
                Ok(item) => {
                    watcher = Some(item);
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
        if !inner.enabled.load(Ordering::SeqCst) || !crate::watch::is_active(&app) {
            cancel.store(true, Ordering::SeqCst);
        }
        if cancel.load(Ordering::SeqCst) {
            store.finish(&cancel);
            *inner.active.lock().unwrap_or_else(PoisonError::into_inner) = None;
            continue;
        }
        let revision = inner.revision.load(Ordering::SeqCst);
        let paths = inner
            .paths
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .drain(..)
            .collect::<Vec<_>>();
        let full = Instant::now() >= reconcile
            || paths.is_empty()
            || paths
                .iter()
                .all(|path| !std::fs::symlink_metadata(path).is_ok_and(|meta| meta.is_file()));
        let report = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            super::scan::run_focused(&data, &home, Scope::Downloads, &cancel, &paths, full)
        }))
        .unwrap_or_else(|_| Err("worker_failed".into()));
        store.finish(&cancel);
        *inner.active.lock().unwrap_or_else(PoisonError::into_inner) = None;
        match report {
            Ok(report) => {
                inner.gap.store(
                    report.status != "completed"
                        || revision != inner.revision.load(Ordering::SeqCst),
                    Ordering::SeqCst,
                );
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
                if report.detections > 0
                    && fresh
                    && app
                        .state::<crate::watch::WatchStore>()
                        .settings(&app)
                        .notify
                {
                    let _ = crate::tray::send_notification(
                        &app,
                        "A file check found a match. Open Talos to review the detection.",
                    );
                }
            }
            Err(code) => {
                inner.gap.store(true, Ordering::SeqCst);
                *inner.error.lock().unwrap_or_else(PoisonError::into_inner) = Some(code);
            }
        }
        let _ = app.emit("protection:changed", ());
        pending = revision != inner.revision.load(Ordering::SeqCst);
        next = Instant::now() + Duration::from_secs(2);
        if full {
            reconcile = Instant::now() + Duration::from_secs(600);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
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
