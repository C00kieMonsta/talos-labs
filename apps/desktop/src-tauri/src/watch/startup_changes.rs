//! Coalesce changes in launchd directories into an extra local watch cycle.

use std::{collections::BTreeMap, path::PathBuf, time::Duration};

use notify::{Event, EventKind, RecursiveMode, Watcher};
use tauri::{AppHandle, Manager};
use tokio::{
    sync::mpsc,
    time::{Instant, sleep_until, timeout_at},
};

const MIN_SPACING: Duration = Duration::from_secs(60);
const SETTLE: Duration = Duration::from_secs(5);
const RECONCILE: Duration = Duration::from_secs(30);

fn roots(home: Option<PathBuf>) -> Vec<PathBuf> {
    let mut roots = vec![
        PathBuf::from("/Library/LaunchAgents"),
        PathBuf::from("/Library/LaunchDaemons"),
    ];
    roots.extend(home.map(|home| home.join("Library/LaunchAgents")));
    roots
}

fn identity(path: &std::path::Path) -> Option<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    let metadata = std::fs::symlink_metadata(path).ok()?;
    metadata
        .is_dir()
        .then_some((metadata.dev(), metadata.ino()))
}

fn reconnect(
    watcher: &mut impl Watcher,
    roots: &[PathBuf],
    connected: &mut BTreeMap<PathBuf, (u64, u64)>,
) -> bool {
    let mut changed = false;
    for root in roots {
        let current = identity(root);
        if connected.get(root).copied() == current {
            continue;
        }
        if connected.remove(root).is_some() {
            let _ = watcher.unwatch(root);
            changed = true;
        }
        if let Some(id) = current
            && watcher.watch(root, RecursiveMode::NonRecursive).is_ok()
        {
            connected.insert(root.clone(), id);
            changed = true;
        }
    }
    changed
}

pub(super) fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let (send, mut receive) = mpsc::channel(1);
        let Ok(mut watcher) = notify::recommended_watcher(move |event: notify::Result<Event>| {
            if event.is_ok_and(|event| {
                matches!(
                    event.kind,
                    EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)
                ) || event.need_rescan()
            }) {
                let _ = send.try_send(());
            }
        }) else {
            return;
        };
        let roots = roots(dirs::home_dir());
        let mut connected = BTreeMap::new();
        let store = app.state::<super::WatchStore>();
        reconnect(&mut watcher, &roots, &mut connected);
        store.update(|state| state.startup_watch_roots = connected.len());
        super::publish(&app);
        let mut reconcile_at = Instant::now() + RECONCILE;
        let mut last_request = None::<Instant>;
        loop {
            let changed = if Instant::now() >= reconcile_at {
                reconcile_at = Instant::now() + RECONCILE;
                let count = connected.len();
                let changed = reconnect(&mut watcher, &roots, &mut connected);
                if connected.len() != count {
                    store.update(|state| state.startup_watch_roots = connected.len());
                    super::publish(&app);
                }
                changed
            } else {
                match timeout_at(reconcile_at, receive.recv()).await {
                    Ok(Some(())) => true,
                    Ok(None) => break,
                    Err(_) => continue,
                }
            };
            if !changed {
                continue;
            }
            if !super::is_active(&app) {
                continue;
            }
            let now = Instant::now();
            let deadline =
                last_request.map_or(now + SETTLE, |last| (last + MIN_SPACING).max(now + SETTLE));
            sleep_until(deadline).await;
            let _ = receive.try_recv();
            if super::is_active(&app) {
                store.queue_startup_check();
                last_request = Some(Instant::now());
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reconnects_a_startup_directory_created_later_or_replaced() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("LaunchAgents");
        let roots = [dir.clone()];
        let mut watcher = notify::recommended_watcher(|_: notify::Result<Event>| {}).unwrap();
        let mut connected = BTreeMap::new();

        assert!(!reconnect(&mut watcher, &roots, &mut connected));
        std::fs::create_dir(&dir).unwrap();
        assert!(reconnect(&mut watcher, &roots, &mut connected));
        let original = connected[&dir];
        assert!(!reconnect(&mut watcher, &roots, &mut connected));

        std::fs::rename(&dir, temp.path().join("Previous")).unwrap();
        std::fs::create_dir(&dir).unwrap();
        assert!(reconnect(&mut watcher, &roots, &mut connected));
        assert_ne!(connected[&dir], original);

        std::fs::remove_dir(&dir).unwrap();
        assert!(reconnect(&mut watcher, &roots, &mut connected));
        assert!(connected.is_empty());
    }
}
