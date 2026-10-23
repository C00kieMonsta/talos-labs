//! ClamAV is used as a separate process, with official databases and bounded archive expansion.
use super::{files, worker};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::Duration;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub installed: bool,
    pub version: Option<String>,
    pub database_present: bool,
    pub database_at: Option<String>,
    pub stale: bool,
}
pub fn binary(name: &str) -> Option<PathBuf> {
    // Fixed installations only. PATH and webview values cannot select an executable.
    [
        "/opt/homebrew/opt/clamav/bin",
        "/usr/local/opt/clamav/bin",
        "/usr/local/clamav/bin",
    ]
    .iter()
    .map(|dir| Path::new(dir).join(name))
    .find(|path| path.is_file())
}
pub fn database_at(db: &Path) -> Option<chrono::DateTime<chrono::Utc>> {
    use std::io::Read;
    ["daily.cvd", "daily.cld"]
        .iter()
        .filter_map(|name| {
            let mut file = files::open(&db.join(name)).ok()?;
            let mut bytes = [0u8; 512];
            let n = file.read(&mut bytes).ok()?;
            let text = std::str::from_utf8(bytes.get(..n)?).ok()?;
            if !text.starts_with("ClamAV-VDB:") {
                return None;
            }
            let timestamp = text.split(':').nth(8)?.trim().parse::<i64>().ok()?;
            chrono::DateTime::from_timestamp(timestamp, 0)
        })
        .max()
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Floor {
    at: i64,
}
fn floor(dir: &Path) -> Result<Option<Floor>, String> {
    use std::io::Read;
    match files::open(&dir.join("rules-floor.json")) {
        Ok(file) => serde_json::from_reader(file.take(4096))
            .map(Some)
            .map_err(|_| "storage_invalid".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err("storage_unavailable".into()),
    }
}
pub(super) fn remember(dir: &Path) -> Result<(), String> {
    let at = database_at(&dir.join("db"))
        .ok_or("signatures_missing")?
        .timestamp();
    if floor(dir)?.is_some_and(|old| at < old.at) {
        return Err("signatures_rollback".into());
    }
    crate::report_store::write_private(
        &dir.join("rules-floor.json"),
        &serde_json::to_vec(&Floor { at }).map_err(|_| "storage_invalid")?,
    )
    .map_err(|_| "storage_unavailable".into())
}
pub fn status(dir: &Path) -> EngineStatus {
    let version = binary("clamscan")
        .and_then(|bin| {
            worker::run(
                &bin,
                &["--version".into()],
                dir,
                Duration::from_secs(5),
                &AtomicBool::new(false),
            )
            .ok()
        })
        .filter(|r| r.code == Some(0) && !r.truncated)
        .and_then(|r| {
            r.stdout.lines().find_map(|line| {
                line.strip_prefix("ClamAV ")
                    .map(|s| s.split('/').next().unwrap_or("").to_owned())
            })
        });
    let at = database_at(&dir.join("db"));
    let rollback = match floor(dir) {
        Ok(Some(old)) => at.is_none_or(|time| time.timestamp() < old.at),
        Ok(None) => false,
        Err(_) => true,
    };
    let stale = rollback
        || at.is_none_or(|time| {
            let age = chrono::Utc::now().signed_duration_since(time).num_seconds();
            !(0..=7 * 86400).contains(&age)
        });
    EngineStatus {
        installed: version.is_some(),
        version,
        database_present: at.is_some(),
        database_at: at.map(|x| x.to_rfc3339()),
        stale,
    }
}
pub fn update(dir: &Path, cancel: &AtomicBool) -> Result<EngineStatus, String> {
    let binary = binary("freshclam").ok_or("engine_unavailable")?;
    let database = dir.join("db");
    files::private_dir(&database).map_err(|_| "storage_unavailable")?;
    let config = dir.join("freshclam.conf");
    if config.exists() {
        std::fs::remove_file(&config).map_err(|_| "storage_unavailable")?;
    }
    use std::io::Write;
    files::create(&config).and_then(|mut file|file.write_all(b"DatabaseMirror database.clamav.net\nConnectTimeout 10\nReceiveTimeout 30\nMaxAttempts 1\nScriptedUpdates yes\n")).map_err(|_|"storage_unavailable")?;
    let args = vec![
        "--stdout".into(),
        format!("--datadir={}", database.display()),
        format!("--config-file={}", config.display()),
    ];
    let reply = worker::run(&binary, &args, dir, Duration::from_secs(240), cancel)?;
    if let Some(reason) = reply.stopped {
        return Err(reason.into());
    }
    if reply.code != Some(0) || reply.truncated {
        return Err("signature_update_failed".into());
    }
    remember(dir)?;
    Ok(status(dir))
}
pub fn scan(dir: &Path, work: &Path, cancel: &AtomicBool) -> Result<worker::Reply, String> {
    let binary = binary("clamscan").ok_or("engine_unavailable")?;
    scan_with(&binary, &dir.join("db"), work, cancel, true)
}
pub(crate) fn scan_with(
    binary: &Path,
    database: &Path,
    work: &Path,
    cancel: &AtomicBool,
    official: bool,
) -> Result<worker::Reply, String> {
    let args = vec![
        format!("--database={}", database.display()),
        format!("--official-db-only={}", if official { "yes" } else { "no" }),
        "--bytecode-unsigned=no".into(),
        "--stdout".into(),
        "--no-summary".into(),
        "--follow-dir-symlinks=0".into(),
        "--follow-file-symlinks=0".into(),
        "--max-filesize=32M".into(),
        "--max-scansize=64M".into(),
        "--max-recursion=12".into(),
        "--max-files=1000".into(),
        "--max-scantime=5000".into(),
        "--alert-exceeds-max=yes".into(),
        "--alert-encrypted=yes".into(),
        "--fail-if-cvd-older-than=7".into(),
        format!("--tempdir={}", work.display()),
        work.join("files").to_string_lossy().into_owned(),
    ];
    worker::scan(binary, &args, work, Duration::from_secs(180), cancel)
}
