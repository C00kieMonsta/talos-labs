//! Local software checks and separate opt-in internet research, outside the posture score.
//! Runtime evidence stays local. Research may share public product names.
pub mod inventory;
pub mod research;
mod research_inventory;
mod sources;
pub mod updates;
mod version;

use crate::protection::files;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

const MAX_STORE: u64 = 8 * 1024 * 1024;
pub const REVIEWED_AT: &str = "2026-10-23T00:00:00Z";

#[derive(Default)]
pub struct Jobs(
    pub crate::protection::ProtectionStore,
    std::sync::Mutex<Option<String>>,
    std::sync::Mutex<Option<String>>,
);
impl Jobs {
    pub fn research_error(&self) -> Option<String> {
        self.2
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }
    pub fn finish_research(&self, flag: &std::sync::Arc<AtomicBool>, result: &Result<(), String>) {
        *self
            .2
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = result.as_ref().err().cloned();
        self.0.finish(flag);
    }
    pub fn error(&self) -> Option<String> {
        self.1
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }
    pub fn finish(&self, flag: &std::sync::Arc<AtomicBool>, result: &Result<(), String>) {
        *self
            .1
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = result.as_ref().err().cloned();
        self.0.finish(flag);
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Product {
    Node,
    Php,
    Litellm,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Asset {
    pub product: Product,
    pub version: String,
    pub path: String,
    pub evidence: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    VulnerableVersion,
    MaliciousRelease,
    MaliciousArtifact,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Advisory {
    pub id: String,
    pub product: Product,
    pub title: String,
    pub severity: String,
    pub affected: String,
    pub patched: String,
    pub fixed: String,
    pub source: String,
    pub kind: Kind,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Finding {
    pub advisory: Advisory,
    pub asset: Asset,
    pub observed_at: String,
    /// Retained evidence from an incomplete recheck, not a current observation.
    pub current: bool,
    pub sha256: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Report {
    pub checked_at: String,
    pub assets: Vec<Asset>,
    pub findings: Vec<Finding>,
    pub gaps: Vec<String>,
    pub unevaluated: usize,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Stored {
    pub schema_version: u8,
    pub roots: Vec<PathBuf>,
    pub downloaded_at: Option<String>,
    pub advisories: Vec<Advisory>,
    pub report: Option<Report>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub busy: bool,
    pub last_error: Option<String>,
    pub reviewed_at: &'static str,
    pub downloaded_at: Option<String>,
    pub stale: bool,
    pub roots: Vec<PathBuf>,
    pub report: Option<Report>,
}

fn storage(data: &Path) -> Result<PathBuf, String> {
    let root = data.join("advisories");
    if !data.exists() {
        files::private_dir(data).map_err(|_| "storage_unavailable")?;
    }
    files::private_dir(&root).map_err(|_| "storage_unavailable")?;
    Ok(root.join("software.json"))
}

pub fn load(data: &Path) -> Result<Stored, String> {
    // Status reads never create directories, including during app removal.
    let path = data.join("advisories/software.json");
    let file = match files::open(&path) {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(Stored {
                schema_version: 1,
                ..Stored::default()
            });
        }
        Err(_) => return Err("storage_unavailable".into()),
    };
    if file.metadata().map_err(|_| "storage_invalid")?.len() > MAX_STORE {
        return Err("storage_invalid".into());
    }
    let stored: Stored =
        serde_json::from_reader(file.take(MAX_STORE + 1)).map_err(|_| "storage_invalid")?;
    if stored.schema_version != 1
        || stored.roots.len() > 8
        || stored.advisories.len() > 2000
        || stored
            .report
            .as_ref()
            .is_some_and(|r| r.assets.len() > 512 || r.findings.len() > 4096)
        || stored.roots.iter().any(|r| !r.is_absolute())
        || stored.advisories.iter().any(|a| !sources::valid(a))
        || stored
            .report
            .as_ref()
            .is_some_and(|r| r.findings.iter().any(|f| !sources::valid(&f.advisory)))
    {
        return Err("storage_invalid".into());
    }
    Ok(stored)
}

fn save(data: &Path, stored: &Stored, cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::SeqCst) || crate::removal::removed() {
        return Err("cancelled".into());
    }
    let bytes = serde_json::to_vec(stored).map_err(|_| "storage_invalid")?;
    if bytes.len() as u64 > MAX_STORE {
        return Err("storage_limit".into());
    }
    crate::report_store::write_private(&storage(data)?, &bytes)
        .map_err(|_| "storage_unavailable".into())
}

pub fn stale(at: Option<&str>, now: chrono::DateTime<chrono::Utc>) -> bool {
    let Some(at) = at.and_then(|v| chrono::DateTime::parse_from_rfc3339(v).ok()) else {
        return true;
    };
    let age = now.signed_duration_since(at);
    age < chrono::Duration::zero() || age > chrono::Duration::seconds(7 * 86400)
}

pub fn status(data: &Path, busy: bool) -> Result<Status, String> {
    let value = load(data)?;
    Ok(Status {
        busy,
        last_error: None,
        reviewed_at: REVIEWED_AT,
        stale: stale(value.downloaded_at.as_deref(), chrono::Utc::now()),
        downloaded_at: value.downloaded_at,
        roots: value.roots,
        report: value.report,
    })
}

pub fn bundled() -> Result<Vec<Advisory>, String> {
    serde_json::from_str(include_str!("catalog.json")).map_err(|_| "catalog_invalid".into())
}

pub fn matches(assets: &[Asset], advisories: &[Advisory], at: &str) -> (Vec<Finding>, usize, bool) {
    let mut findings = Vec::new();
    let mut unevaluated = 0;
    let mut limited = false;
    let mut seen = BTreeSet::new();
    for asset in assets {
        for advisory in advisories.iter().filter(|a| a.product == asset.product) {
            match version::affected(&asset.version, &advisory.affected, &advisory.patched) {
                Some(true) if !seen.contains(&(asset.path.clone(), advisory.id.clone())) => {
                    if findings.len() >= 4096 {
                        limited = true;
                        continue;
                    }
                    seen.insert((asset.path.clone(), advisory.id.clone()));
                    findings.push(Finding {
                        advisory: advisory.clone(),
                        asset: asset.clone(),
                        observed_at: at.to_owned(),
                        current: true,
                        sha256: None,
                    });
                }
                None => unevaluated += 1,
                _ => {}
            }
        }
    }
    (findings, unevaluated, limited)
}

fn retain_unresolved(findings: &mut Vec<Finding>, previous: Option<&Report>, incomplete: bool) {
    if incomplete && let Some(old) = previous {
        for finding in &old.findings {
            if !findings
                .iter()
                .any(|f| f.asset.path == finding.asset.path && f.advisory.id == finding.advisory.id)
            {
                let mut retained = finding.clone();
                retained.current = false;
                findings.push(retained);
            }
        }
    }
}

fn evaluate(stored: &mut Stored, home: &Path, cancel: &AtomicBool) -> Result<(), String> {
    let mut collected = inventory::collect(home, &stored.roots, cancel);
    if cancel.load(Ordering::SeqCst) {
        return Err("cancelled".into());
    }
    let now = chrono::Utc::now().to_rfc3339();
    let mut catalog = bundled()?;
    // The bundled emergency records remain available even before upstream indexing.
    catalog.extend(stored.advisories.clone());
    let (mut findings, unevaluated, limited) = matches(&collected.assets, &catalog, &now);
    if limited {
        collected.gaps.push(
            "The software result limit was reached. Some matches could not be recorded.".into(),
        );
    }
    findings.extend(
        collected
            .artifacts
            .into_iter()
            .map(|(asset, hash)| Finding {
                advisory: Advisory {
                    id: "TALOS-LITELLM-2026-10-21-ARTIFACT".into(),
                    product: Product::Litellm,
                    title: "Known LiteLLM malicious payload matched".into(),
                    severity: "critical".into(),
                    affected: "=1.107.0".into(),
                    patched: String::new(),
                    fixed: String::new(),
                    source: "https://github.com/BerriAI/litellm/issues/47826".into(),
                    kind: Kind::MaliciousArtifact,
                },
                asset,
                observed_at: now.clone(),
                current: true,
                sha256: Some(hash),
            }),
    );
    // Unknown comparisons and unreadable scopes cannot resolve earlier evidence.
    retain_unresolved(
        &mut findings,
        stored.report.as_ref(),
        !collected.gaps.is_empty() || unevaluated > 0,
    );
    if findings.len() > 4096 {
        return Err("storage_limit".into());
    }
    findings.sort_by_key(|f| {
        (
            match f.advisory.kind {
                Kind::MaliciousArtifact => 0,
                Kind::MaliciousRelease => 1,
                Kind::VulnerableVersion => 2,
            },
            match f.advisory.severity.as_str() {
                "critical" => 0,
                "high" => 1,
                "medium" => 2,
                "low" => 3,
                _ => 4,
            },
            f.asset.path.clone(),
            f.advisory.id.clone(),
        )
    });
    stored.report = Some(Report {
        checked_at: now,
        assets: collected.assets,
        findings,
        gaps: collected.gaps,
        unevaluated,
    });
    Ok(())
}

pub fn scan(
    data: &Path,
    home: &Path,
    selected: Option<PathBuf>,
    forget: bool,
    cancel: &AtomicBool,
) -> Result<(), String> {
    let mut stored = load(data)?;
    if forget {
        stored.roots.clear();
        stored.report = None;
    }
    if let Some(path) = selected {
        let path = path.canonicalize().map_err(|_| "scope_unavailable")?;
        if path == Path::new("/") || !path.is_dir() {
            return Err("scope_unavailable".into());
        }
        if !stored.roots.contains(&path) {
            if stored.roots.len() >= 8 {
                return Err("scope_limit".into());
            }
            stored.roots.push(path);
        }
    }
    evaluate(&mut stored, home, cancel)?;
    save(data, &stored, cancel)
}

pub fn update(data: &Path, home: &Path, cancel: &AtomicBool) -> Result<(), String> {
    let mut stored = load(data)?;
    // Transactional: a failed source leaves the prior download and report intact.
    stored.advisories = sources::download(cancel)?;
    stored.downloaded_at = Some(chrono::Utc::now().to_rfc3339());
    evaluate(&mut stored, home, cancel)?;
    save(data, &stored, cancel)
}

pub fn source(data: &Path, id: &str) -> Result<String, String> {
    let stored = load(data)?;
    let mut catalog = bundled()?;
    catalog.extend(stored.advisories);
    if let Some(report) = stored.report {
        catalog.extend(report.findings.into_iter().map(|f| f.advisory));
    }
    catalog
        .into_iter()
        .find(|a| a.id == id && sources::valid(a))
        .map(|a| a.source)
        .ok_or("source_unavailable".into())
}

/// Called by the check-up and the opted-in menu bar watch. No network request.
pub fn recheck(app: &tauri::AppHandle) {
    use tauri::{Emitter, Manager};
    if crate::removal::removed() {
        return;
    }
    let Some(jobs) = app.try_state::<Jobs>() else {
        return;
    };
    let Ok(flag) = jobs.0.begin() else {
        return;
    };
    let app = app.clone();
    let _ = app.emit("advisories:changed", ());
    tauri::async_runtime::spawn_blocking(move || {
        let result = if let (Ok(data), Some(home)) = (
            app.path().app_data_dir(),
            dirs::home_dir().and_then(|p| p.canonicalize().ok()),
        ) {
            let before = load(&data).ok().and_then(|s| s.report);
            let result = scan(&data, &home, None, false, &flag);
            if result.is_ok() {
                notify_new(&app, before.as_ref());
            }
            result
        } else {
            Err("scope_unavailable".into())
        };
        app.state::<Jobs>().finish(&flag, &result);
        let _ = app.emit("advisories:changed", ());
    });
}

fn new_urgent(before: Option<&Report>, after: &Report) -> bool {
    after.findings.iter().any(|finding| {
        finding.current
            && ["critical", "high"].contains(&finding.advisory.severity.as_str())
            && !before.is_some_and(|old| {
                old.findings.iter().any(|f| {
                    f.advisory.id == finding.advisory.id && f.asset.path == finding.asset.path
                })
            })
    })
}

pub fn notify_new(app: &tauri::AppHandle, before: Option<&Report>) {
    use tauri::Manager;
    if crate::removal::removed() {
        return;
    }
    let Some(watch) = app.try_state::<crate::watch::WatchStore>() else {
        return;
    };
    let settings = watch.settings(app);
    if !settings.enabled || !settings.licensed || !settings.notify {
        return;
    }
    if let Ok(data) = app.path().app_data_dir()
        && let Ok(stored) = load(&data)
        && let Some(after) = stored.report
        && new_urgent(before, &after)
    {
        let _ = crate::tray::send_notification(
            app,
            "A software security check found an urgent match. Open Talos to review software security.",
        );
    }
}

#[cfg(test)]
mod tests;
