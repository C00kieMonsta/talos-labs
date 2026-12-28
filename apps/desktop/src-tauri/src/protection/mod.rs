//! File checks and durable detections. Independent of the model and the posture grade.
mod actions;
pub mod engine;
pub mod files;
pub mod monitor;
pub mod process;
mod scan;
#[cfg(test)]
mod tests;
pub mod worker;

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

pub const MAX_FILE: u64 = 32 * 1024 * 1024;
pub const MAX_TOTAL: u64 = 256 * 1024 * 1024;
pub const MAX_FILES: usize = 500;
pub const MAX_INCIDENTS: usize = 1000;
const MAX_RECOVERY_ENTRIES: usize = MAX_INCIDENTS * 2;
// One bounded byte budget shared by reads and writes, including JSON escaping.
const MAX_STORED_BYTES: usize = 64 * 1024 * 1024;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Scope {
    Downloads,
    Applications,
    Startup,
}
impl Scope {
    pub fn under(self, home: &Path) -> PathBuf {
        home.join(match self {
            Self::Downloads => "Downloads",
            Self::Applications => "Applications",
            Self::Startup => "Library/LaunchAgents",
        })
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Incident {
    pub id: String,
    pub original: String,
    pub name: String,
    pub sha256: String,
    pub identity: files::Identity,
    pub signature: String,
    pub detected_at: String,
    pub engine_version: String,
    pub database_at: String,
    pub scope: Scope,
    pub state: IncidentState,
    pub action_error: Option<String>,
    pub test_file: bool,
    #[serde(default)]
    pub process_check: Option<process::ProcessReport>,
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum IncidentState {
    Detected,
    MovePending,
    MovedAside,
    RestorePending,
    Restored,
    Partial,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    pub id: String,
    pub scope: Scope,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<ScanTarget>,
    pub started_at: String,
    pub finished_at: String,
    pub status: String,
    pub files_seen: usize,
    pub files_scanned: usize,
    pub skipped: usize,
    pub detections: usize,
    #[serde(default)]
    pub unretained_detections: usize,
    pub limited: bool,
    pub engine_version: String,
    pub database_at: String,
    #[serde(skip)]
    pub(crate) unretained_fingerprints: Vec<String>,
    /// Notification targets from the same committed scan. Never serialized.
    #[serde(skip)]
    pub(crate) new_detections: Vec<(String, bool)>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum ScanTarget {
    Scope,
    MonitoredFolder { relative_folder: Option<String> },
    ChangedFiles { relative_folder: Option<String> },
}

fn valid_relative_folder(value: &str) -> bool {
    value.len() <= 4096
        && !value.is_empty()
        && !value.contains('\0')
        && value
            .split('/')
            .all(|part| !part.is_empty() && part != "." && part != "..")
        && Path::new(value)
            .components()
            .all(|part| matches!(part, std::path::Component::Normal(_)))
}

fn valid_scan_target(report: &ScanReport) -> bool {
    match &report.target {
        None | Some(ScanTarget::Scope) => true,
        Some(ScanTarget::MonitoredFolder { relative_folder })
        | Some(ScanTarget::ChangedFiles { relative_folder }) => {
            report.scope == Scope::Downloads
                && relative_folder.as_deref().is_none_or(valid_relative_folder)
        }
    }
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Stored {
    pub incidents: Vec<Incident>,
    pub last_scan: Option<ScanReport>,
    #[serde(default)]
    pub last_unretained_scan: Option<ScanReport>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub monitor: monitor::MonitorStatus,
    pub engine: engine::EngineStatus,
    pub busy: bool,
    pub incidents: Vec<Incident>,
    pub last_scan: Option<ScanReport>,
    pub last_unretained_scan: Option<ScanReport>,
}
#[derive(Default)]
pub struct ProtectionStore {
    closed: AtomicBool,
    job: Mutex<Option<Arc<AtomicBool>>>,
}
impl ProtectionStore {
    pub fn begin(&self) -> Result<Arc<AtomicBool>, String> {
        let mut job = self.job.lock().unwrap_or_else(PoisonError::into_inner);
        if self.closed.load(Ordering::SeqCst) {
            return Err("removed".into());
        }
        if job.is_some() {
            return Err("busy".into());
        }
        let cancel = Arc::new(AtomicBool::new(false));
        *job = Some(cancel.clone());
        Ok(cancel)
    }
    pub fn finish(&self, cancel: &Arc<AtomicBool>) {
        let mut job = self.job.lock().unwrap_or_else(PoisonError::into_inner);
        if job
            .as_ref()
            .is_some_and(|current| Arc::ptr_eq(current, cancel))
        {
            *job = None;
        }
    }
    pub fn cancel(&self) {
        if let Some(cancel) = self
            .job
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .as_ref()
        {
            cancel.store(true, Ordering::SeqCst);
        }
    }
    pub fn stop_all(&self, timeout: std::time::Duration) -> bool {
        self.closed.store(true, Ordering::SeqCst);
        self.cancel();
        let start = std::time::Instant::now();
        while self.busy() && start.elapsed() < timeout {
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        !self.busy()
    }
    pub fn reopen(&self) {
        self.closed.store(false, Ordering::SeqCst);
    }
    pub fn busy(&self) -> bool {
        self.job
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .is_some()
    }
}
pub fn root(data: &Path) -> Result<PathBuf, String> {
    if !data.exists() {
        files::private_dir(data).map_err(|_| "storage_unavailable")?;
    }
    let dir = data.join("protection");
    files::private_dir(&dir).map_err(|_| "storage_unavailable")?;
    Ok(dir)
}
pub fn load(dir: &Path) -> Result<Stored, String> {
    use std::io::Read;
    let file = match files::open(&dir.join("incidents.json")) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return recover(dir),
        Err(_) => return Err("storage_unavailable".into()),
    };
    if file.metadata().map_err(|_| "storage_unavailable")?.len() > MAX_STORED_BYTES as u64 {
        return Err("storage_invalid".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_STORED_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "storage_unavailable")?;
    if bytes.len() > MAX_STORED_BYTES {
        return Err("storage_invalid".into());
    }
    let mut stored: Stored = serde_json::from_slice(&bytes).map_err(|_| "storage_invalid")?;
    if stored.incidents.len() > MAX_INCIDENTS
        || stored
            .last_scan
            .as_ref()
            .is_some_and(|report| !valid_scan_target(report))
        || stored
            .last_unretained_scan
            .as_ref()
            .is_some_and(|report| !valid_scan_target(report))
        || stored.incidents.iter().any(|x| {
            !files::valid_id(&x.id)
                || x.sha256.len() != 64
                || !x.sha256.bytes().all(|b| b.is_ascii_hexdigit())
                || x.original.len() > 4096
                || x.name.len() > 1024
                || x.signature.len() > 160
        })
    {
        return Err("storage_invalid".into());
    }
    migrate_unretained_scan(&mut stored);
    // A process exit during a file action cannot leave a verified outcome in the UI.
    for incident in &mut stored.incidents {
        let restore_pending = incident.state == IncidentState::RestorePending;
        if matches!(
            incident.state,
            IncidentState::MovePending | IncidentState::RestorePending
        ) {
            incident.state = IncidentState::Partial;
            incident.action_error = Some("interrupted".into());
        }
        if incident.state == IncidentState::Partial {
            reconcile(dir, incident, restore_pending);
        }
    }
    Ok(stored)
}

fn migrate_unretained_scan(stored: &mut Stored) {
    if stored.last_unretained_scan.is_none()
        && stored
            .last_scan
            .as_ref()
            .is_some_and(|report| report.unretained_detections > 0)
    {
        stored.last_unretained_scan = stored.last_scan.clone();
    }
}
fn reconcile(dir: &Path, incident: &mut Incident, restore_pending: bool) {
    let Some(data) = dir.parent() else {
        return;
    };
    let held = data.join(format!("quarantine/protection-{}/file", incident.id));
    let original = Path::new(&incident.original);
    let absent = |path: &Path| matches!(std::fs::symlink_metadata(path),Err(error) if error.kind()==std::io::ErrorKind::NotFound);
    if absent(original) && actions::checked(&held, incident, true).is_ok() {
        incident.state = IncidentState::MovedAside;
        incident.action_error = None;
    } else if absent(&held) && actions::checked(original, incident, true).is_ok() {
        incident.state = if restore_pending {
            IncidentState::Restored
        } else {
            IncidentState::Detected
        };
        incident.action_error = None;
    }
}
// Removal preserves bytes and this metadata. Reinstallation must keep Put it back available.
fn recover(dir: &Path) -> Result<Stored, String> {
    let quarantine = dir
        .parent()
        .ok_or("storage_unavailable")?
        .join("quarantine");
    match std::fs::symlink_metadata(&quarantine) {
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(Stored::default());
        }
        Err(_) => return Err("storage_unavailable".into()),
    }
    let directory = files::directory(&quarantine).map_err(|_| "storage_unavailable")?;
    recover_from_directory(dir, &quarantine, &directory)
}

fn recover_from_directory(
    dir: &Path,
    quarantine: &Path,
    directory: &std::fs::File,
) -> Result<Stored, String> {
    use std::io::Read;
    let mut stored = Stored::default();
    let mut entries = files::entries(directory).map_err(|_| "storage_unavailable")?;
    let mut visited = 0;
    loop {
        let name = entries.next_name().map_err(|_| "storage_unavailable")?;
        let Some(name) = name else { break };
        visited += 1;
        if visited > MAX_RECOVERY_ENTRIES {
            return Err("incident_limit".into());
        }
        let Some(id) = name
            .to_str()
            .and_then(|name| name.strip_prefix("protection-"))
        else {
            continue;
        };
        if !files::valid_id(id) {
            continue;
        }
        if stored.incidents.len() >= MAX_INCIDENTS {
            return Err("incident_limit".into());
        }
        let entry_path = quarantine.join(&name);
        files::directory(&entry_path).map_err(|_| "storage_invalid")?;
        let mut bytes = Vec::new();
        files::open(&entry_path.join("incident.json"))
            .map_err(|_| "storage_invalid")?
            .take(32769)
            .read_to_end(&mut bytes)
            .map_err(|_| "storage_invalid")?;
        if bytes.len() > 32768 {
            return Err("storage_invalid".into());
        }
        let mut incident: Incident =
            serde_json::from_slice(&bytes).map_err(|_| "storage_invalid")?;
        if incident.id != id
            || incident.sha256.len() != 64
            || !incident.sha256.bytes().all(|byte| byte.is_ascii_hexdigit())
            || incident.original.len() > 4096
        {
            return Err("storage_invalid".into());
        }
        if matches!(std::fs::symlink_metadata(entry_path.join("file")),Err(error) if error.kind()==std::io::ErrorKind::NotFound)
        {
            continue;
        }
        let restore_pending = incident.state == IncidentState::RestorePending;
        incident.state = IncidentState::Partial;
        incident.action_error = Some("recovered".into());
        reconcile(dir, &mut incident, restore_pending);
        stored.incidents.push(incident);
    }
    Ok(stored)
}
pub fn save(dir: &Path, stored: &Stored) -> Result<(), String> {
    use std::io::Write;
    struct Limited(Vec<u8>);
    impl Write for Limited {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            let remaining = MAX_STORED_BYTES.saturating_sub(self.0.len());
            if remaining == 0 {
                return Err(std::io::Error::other("store size limit"));
            }
            let count = bytes.len().min(remaining);
            self.0.extend_from_slice(
                bytes
                    .get(..count)
                    .ok_or_else(|| std::io::Error::other("invalid store chunk"))?,
            );
            Ok(count)
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    let mut bytes = Limited(Vec::new());
    if serde_json::to_writer(&mut bytes, stored).is_err() {
        return Err(if bytes.0.len() == MAX_STORED_BYTES {
            "storage_limit"
        } else {
            "storage_invalid"
        }
        .into());
    }
    crate::report_store::write_private(&dir.join("incidents.json"), &bytes.0)
        .map_err(|_| "storage_unavailable".into())
}
pub fn status(data: &Path, busy: bool) -> Result<Status, String> {
    let dir = root(data)?;
    let stored = load(&dir)?;
    Ok(Status {
        monitor: monitor::MonitorStatus::default(),
        engine: engine::status(&dir),
        busy,
        incidents: stored.incidents,
        last_scan: stored.last_scan,
        last_unretained_scan: stored.last_unretained_scan,
    })
}
pub fn scan(
    data: &Path,
    home: &Path,
    scope: Scope,
    cancel: &AtomicBool,
) -> Result<ScanReport, String> {
    scan::run(data, home, scope, cancel)
}
pub fn act(data: &Path, home: &Path, id: &str, restore: bool) -> Result<Incident, String> {
    actions::run(data, home, id, restore)
}
