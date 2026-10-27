//! Reviewed Homebrew updates. No shell, administrator password or project scripts.
//! Automatic approval lasts 30 days and cannot cross the approved major version.
use super::{Asset, Kind, Product};
use crate::protection::files;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::io::Read;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State, Window};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Formula {
    prefix: PathBuf,
    name: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateItem {
    pub version: String,
    pub path: String,
    pub manager: String,
    pub target: Option<String>,
    pub reason: Option<String>,
    #[serde(skip)]
    formula: Option<Formula>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub id: String,
    pub product: Product,
    pub items: Vec<UpdateItem>,
}
struct Plan {
    at: Instant,
    preview: Preview,
}
#[derive(Default)]
pub struct Plans(Mutex<HashMap<String, Plan>>);

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Grant {
    formula: Formula,
    major: u64,
    expires_at: String,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    #[serde(default)]
    revision: u64,
    pub grants: Vec<Grant>,
    pub last_attempt: Option<String>,
    pub last_finished: Option<String>,
    pub last_error: Option<String>,
}
static SETTINGS_IO: Mutex<()> = Mutex::new(());

fn parse_formula(asset: &Asset) -> Option<Formula> {
    for prefix in ["/opt/homebrew", "/usr/local"] {
        let rest = Path::new(&asset.path)
            .strip_prefix(Path::new(prefix).join("Cellar"))
            .ok();
        let Some(rest) = rest else { continue };
        let name = rest.components().next()?.as_os_str().to_str()?;
        let valid = match asset.product {
            Product::Node => {
                name == "node"
                    || name
                        .strip_prefix("node@")
                        .is_some_and(|v| !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit()))
            }
            Product::Php => {
                name == "php"
                    || name.strip_prefix("php@").is_some_and(|v| {
                        !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit() || b == b'.')
                    })
            }
            Product::Litellm => false,
        };
        if valid
            && name.len() <= 24
            && !rest
                .components()
                .any(|c| !matches!(c, std::path::Component::Normal(_)))
        {
            return Some(Formula {
                prefix: prefix.into(),
                name: name.into(),
            });
        }
    }
    None
}

fn major(version: &str) -> Option<u64> {
    version.split('.').next()?.parse().ok()
}
fn settings_path(data: &Path) -> PathBuf {
    data.join("software-updates.json")
}
pub fn settings(data: &Path) -> Result<Settings, String> {
    let file = match files::open(&settings_path(data)) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Settings::default()),
        Err(_) => return Err("storage_unavailable".into()),
    };
    let value: Settings =
        serde_json::from_reader(file.take(64 * 1024)).map_err(|_| "storage_invalid")?;
    if value.grants.len() > 16
        || value.grants.iter().any(|g| {
            !valid_formula(&g.formula) || DateTime::parse_from_rfc3339(&g.expires_at).is_err()
        })
    {
        return Err("storage_invalid".into());
    }
    Ok(value)
}
fn save(data: &Path, value: &Settings) -> Result<(), String> {
    if crate::removal::removed() {
        return Err("removed".into());
    }
    crate::report_store::write_private(
        &settings_path(data),
        &serde_json::to_vec(value).map_err(|_| "storage_invalid")?,
    )
    .map_err(|_| "storage_unavailable".into())
}
fn revoke_automatic(config: &mut Settings) {
    config.grants.clear();
    config.revision = config.revision.wrapping_add(1);
}
fn edit_settings(data: &Path, edit: impl FnOnce(&mut Settings)) -> Result<Settings, String> {
    let _guard = SETTINGS_IO.lock().map_err(|_| "storage_unavailable")?;
    let mut value = settings(data)?;
    edit(&mut value);
    save(data, &value)?;
    Ok(value)
}
fn valid_formula(formula: &Formula) -> bool {
    [Product::Node, Product::Php].into_iter().any(|product| {
        parse_formula(&Asset {
            product,
            version: "1.0.0".into(),
            path: formula
                .prefix
                .join("Cellar")
                .join(&formula.name)
                .join("1.0.0/include/version.h")
                .to_string_lossy()
                .into(),
            evidence: String::new(),
        })
        .as_ref()
            == Some(formula)
    })
}

fn drain(mut pipe: impl Read) -> Vec<u8> {
    let mut result = Vec::new();
    let mut buffer = [0u8; 8192];
    while let Ok(n) = pipe.read(&mut buffer) {
        if n == 0 {
            break;
        }
        if result.len() < 1024 * 1024 {
            result.extend_from_slice(buffer.get(..n).unwrap_or_default());
        }
    }
    result
}

fn brew(formula: &Formula, upgrade: bool, cancel: &AtomicBool) -> Result<Vec<u8>, String> {
    if !valid_formula(formula) || cancel.load(Ordering::SeqCst) {
        return Err("invalid_input".into());
    }
    let executable = formula.prefix.join("bin/brew");
    let resolved = executable
        .canonicalize()
        .map_err(|_| "update_manager_missing")?;
    if !resolved.starts_with(&formula.prefix) {
        return Err("update_manager_missing".into());
    }
    let mut command = Command::new(executable);
    if upgrade {
        command.args(["upgrade", "--formula", "--force-bottle", &formula.name]);
    } else {
        command.args(["info", "--json=v2", &formula.name]);
    }
    let mut child = command
        .env_clear()
        .env("HOME", dirs::home_dir().ok_or("home_unavailable")?)
        .env(
            "PATH",
            format!(
                "{}/bin:/usr/bin:/bin:/usr/sbin:/sbin",
                formula.prefix.display()
            ),
        )
        .env("LANG", "en_US.UTF-8")
        .env("HOMEBREW_NO_AUTO_UPDATE", "1")
        .env("HOMEBREW_NO_ANALYTICS", "1")
        .env("HOMEBREW_NO_ENV_HINTS", "1")
        .env("HOMEBREW_NO_ASK", "1")
        .env("SUDO_ASKPASS", "/usr/bin/false")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0)
        .spawn()
        .map_err(|_| "update_manager_missing")?;
    let stdout = child
        .stdout
        .take()
        .map(|p| std::thread::spawn(move || drain(p)));
    let stderr = child
        .stderr
        .take()
        .map(|p| std::thread::spawn(move || drain(p)));
    let at = Instant::now();
    let result = loop {
        if cancel.load(Ordering::SeqCst)
            || at.elapsed() > Duration::from_secs(if upgrade { 900 } else { 30 })
        {
            if let Ok(pid) = i32::try_from(child.id()) {
                unsafe {
                    libc::kill(-pid, libc::SIGKILL);
                }
            }
            let _ = child.wait();
            break Err(if cancel.load(Ordering::SeqCst) {
                "cancelled"
            } else {
                "update_timeout"
            }
            .to_owned());
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                break if status.success() {
                    Ok(())
                } else {
                    Err("software_update_failed".into())
                };
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(100)),
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                break Err("software_update_failed".into());
            }
        }
    };
    let bytes = stdout
        .and_then(|thread| thread.join().ok())
        .unwrap_or_default();
    let _ = stderr.map(|thread| thread.join());
    result.map(|()| bytes)
}

fn latest(formula: &Formula, cancel: &AtomicBool) -> Result<String, String> {
    let bytes = brew(formula, false, cancel)?;
    let value: serde_json::Value =
        serde_json::from_slice(&bytes).map_err(|_| "update_metadata_invalid")?;
    let row = value
        .get("formulae")
        .and_then(serde_json::Value::as_array)
        .and_then(|a| a.first())
        .ok_or("update_metadata_invalid")?;
    if row.get("pinned").and_then(serde_json::Value::as_bool) == Some(true) {
        return Err("update_pinned".into());
    }
    if row.pointer("/tap").and_then(serde_json::Value::as_str) != Some("homebrew/core") {
        return Err("update_not_supported".into());
    }
    row.pointer("/versions/stable")
        .and_then(serde_json::Value::as_str)
        .filter(|v| major(v).is_some() && v.len() <= 40)
        .map(str::to_owned)
        .ok_or_else(|| "update_metadata_invalid".into())
}

pub fn preview(data: &Path, product: Product, cancel: &AtomicBool) -> Result<Preview, String> {
    let stored = super::load(data)?;
    let findings = stored
        .report
        .as_ref()
        .map(|r| r.findings.as_slice())
        .unwrap_or_default();
    let mut seen = BTreeSet::new();
    let mut items = Vec::new();
    let mut versions: HashMap<String, Result<String, String>> = HashMap::new();
    for finding in findings
        .iter()
        .filter(|f| f.asset.product == product && f.current)
    {
        if !seen.insert(finding.asset.path.clone()) {
            continue;
        }
        let asset = &finding.asset;
        let formula = parse_formula(asset);
        let malicious = findings
            .iter()
            .any(|f| f.asset.path == asset.path && f.advisory.kind != Kind::VulnerableVersion);
        let target = if malicious {
            Err("update_incident_review".to_owned())
        } else if let Some(f) = &formula {
            versions
                .entry(format!("{}:{}", f.prefix.display(), f.name))
                .or_insert_with(|| latest(f, cancel))
                .clone()
        } else {
            Err("update_not_supported".into())
        };
        let manager = if formula.is_some() {
            "Homebrew"
        } else if asset.path.contains("/.nvm/") {
            "nvm"
        } else if asset.path.contains("/fnm/") {
            "fnm"
        } else if asset.path.contains("/.volta/") {
            "Volta"
        } else {
            "App or project"
        };
        let (target, reason) = match target {
            Ok(v) if v == asset.version => (None, Some("update_current".into())),
            Ok(v) => (Some(v), None),
            Err(e) => (None, Some(e)),
        };
        items.push(UpdateItem {
            version: asset.version.clone(),
            path: asset.path.clone(),
            manager: manager.into(),
            target,
            reason,
            formula,
        });
    }
    Ok(Preview {
        id: files::id(),
        product,
        items,
    })
}

trait Installer {
    fn inventory(&self, cancel: &AtomicBool) -> Vec<Asset>;
    fn latest(&self, formula: &Formula, cancel: &AtomicBool) -> Result<String, String>;
    fn upgrade(&self, formula: &Formula, cancel: &AtomicBool) -> Result<(), String>;
    fn recheck(&self, cancel: &AtomicBool) -> Result<(), String>;
}
#[derive(Clone, Copy)]
enum UpdateMode {
    Reviewed { approve_automatic: bool },
    Scheduled,
}
fn approved(config: &Settings, formula: &Formula, target: &str, now: DateTime<Utc>) -> bool {
    config.grants.iter().any(|g| {
        g.formula == *formula
            && major(target) == Some(g.major)
            && DateTime::parse_from_rfc3339(&g.expires_at).is_ok_and(|t| t > now)
    })
}
struct NativeInstaller<'a> {
    data: &'a Path,
    home: &'a Path,
    roots: Vec<PathBuf>,
}
impl Installer for NativeInstaller<'_> {
    fn inventory(&self, cancel: &AtomicBool) -> Vec<Asset> {
        super::inventory::collect(self.home, &self.roots, cancel).assets
    }
    fn latest(&self, formula: &Formula, cancel: &AtomicBool) -> Result<String, String> {
        latest(formula, cancel)
    }
    fn upgrade(&self, formula: &Formula, cancel: &AtomicBool) -> Result<(), String> {
        brew(formula, true, cancel).map(|_| ())
    }
    fn recheck(&self, cancel: &AtomicBool) -> Result<(), String> {
        super::scan(self.data, self.home, None, false, cancel)
    }
}
fn apply(
    data: &Path,
    home: &Path,
    plan: &Preview,
    mode: UpdateMode,
    cancel: &AtomicBool,
) -> Result<(), String> {
    let backend = NativeInstaller {
        data,
        home,
        roots: super::load(data)?.roots,
    };
    let result = apply_with(data, plan, mode, cancel, &backend);
    let _ = crate::journal::append(
        data,
        crate::journal::JournalEvent::SecurityActivity(crate::journal::SecurityActivity {
            activity: crate::journal::SecurityActivityKind::SoftwareUpdateRecorded,
            source: crate::journal::SecurityActivitySource::SoftwareUpdate,
            outcome: if cancel.load(Ordering::SeqCst) {
                crate::journal::SecurityActivityOutcome::Cancelled
            } else if result.is_ok() {
                crate::journal::SecurityActivityOutcome::Succeeded
            } else {
                crate::journal::SecurityActivityOutcome::Partial
            },
            scope: Some(crate::journal::SecurityActivityScope::System),
            items_checked: result
                .as_ref()
                .ok()
                .map(|_| u32::try_from(plan.items.len()).unwrap_or(u32::MAX)),
            detections: None,
            skipped: None,
            subject_id: None,
            test_file: None,
        }),
    );
    result
}

fn apply_with(
    data: &Path,
    plan: &Preview,
    mode: UpdateMode,
    cancel: &AtomicBool,
    backend: &impl Installer,
) -> Result<(), String> {
    if cancel.load(Ordering::SeqCst) {
        return Err("cancelled".into());
    }
    let mut done = BTreeSet::new();
    let revision = settings(data)?.revision;
    let assets = backend.inventory(cancel);
    let mut grants = Vec::new();
    let mut attempted = false;
    for item in &plan.items {
        if cancel.load(Ordering::SeqCst) {
            return Err("cancelled".into());
        }
        let (Some(formula), Some(target)) = (&item.formula, &item.target) else {
            continue;
        };
        if !done.insert(format!("{}:{}", formula.prefix.display(), formula.name)) {
            continue;
        }
        if !assets.iter().any(|a| {
            a.path == item.path
                && a.version == item.version
                && a.product == plan.product
                && parse_formula(a).as_ref() == Some(formula)
        }) {
            return Err("update_plan_changed".into());
        }
        if backend.latest(formula, cancel)? != *target {
            return Err("update_plan_changed".into());
        }
        // Check the current consent after metadata work, immediately before launch.
        if matches!(mode, UpdateMode::Scheduled)
            && !approved(&settings(data)?, formula, target, Utc::now())
        {
            return Err("update_approval_expired".into());
        }
        attempted = true;
        backend.upgrade(formula, cancel)?;
        let verified = backend
            .inventory(cancel)
            .into_iter()
            .any(|a| parse_formula(&a).as_ref() == Some(formula) && a.version == *target);
        if !verified {
            return Err("update_verify_failed".into());
        }
        if matches!(
            mode,
            UpdateMode::Reviewed {
                approve_automatic: true
            }
        ) {
            grants.push(Grant {
                formula: formula.clone(),
                major: major(target).ok_or("update_metadata_invalid")?,
                expires_at: (Utc::now() + chrono::Duration::days(30)).to_rfc3339(),
            });
        }
    }
    if !attempted {
        return Err("update_not_supported".into());
    }
    edit_settings(data, |config| {
        // Turning automatic updates off during a running update takes precedence.
        if config.revision == revision {
            for grant in grants {
                config.grants.retain(|g| {
                    g.formula != grant.formula
                        && DateTime::parse_from_rfc3339(&g.expires_at).is_ok_and(|t| t > Utc::now())
                });
                if config.grants.len() < 16 {
                    config.grants.push(grant);
                }
            }
        }
        config.last_finished = Some(Utc::now().to_rfc3339());
        config.last_error = None;
    })?;
    backend.recheck(cancel)
}

#[tauri::command]
pub async fn software_update_preview(
    window: Window,
    app: AppHandle,
    state: State<'_, Plans>,
    product: Product,
) -> Result<Preview, String> {
    crate::commands::guard::check(&window, crate::commands::guard::Callers::MainOnly)?;
    let data = crate::commands::app_data_dir(&app)?;
    let value = tauri::async_runtime::spawn_blocking(move || {
        preview(&data, product, &AtomicBool::new(false))
    })
    .await
    .map_err(|_| "worker_failed")??;
    let mut plans = state.0.lock().map_err(|_| "busy")?;
    plans.retain(|_, p| p.at.elapsed() < Duration::from_secs(300));
    if plans.len() >= 8 {
        plans.clear();
    }
    plans.insert(
        value.id.clone(),
        Plan {
            at: Instant::now(),
            preview: value.clone(),
        },
    );
    Ok(value)
}

#[tauri::command]
pub async fn software_update_apply(
    window: Window,
    app: AppHandle,
    state: State<'_, Plans>,
    plan: String,
    automatic: bool,
) -> Result<(), String> {
    crate::commands::guard::check(&window, crate::commands::guard::Callers::MainOnly)?;
    let plan = state
        .0
        .lock()
        .map_err(|_| "busy")?
        .remove(&plan)
        .filter(|p| p.at.elapsed() < Duration::from_secs(300))
        .ok_or("update_plan_expired")?;
    let data = crate::commands::app_data_dir(&app)?;
    let home = dirs::home_dir()
        .and_then(|p| p.canonicalize().ok())
        .ok_or("home_unavailable")?;
    let jobs = app.state::<super::Jobs>();
    let flag = jobs.0.begin()?;
    let cancel = flag.clone();
    let _ = app.emit("advisories:changed", ());
    let result = tauri::async_runtime::spawn_blocking(move || {
        apply(
            &data,
            &home,
            &plan.preview,
            UpdateMode::Reviewed {
                approve_automatic: automatic,
            },
            &cancel,
        )
    })
    .await
    .map_err(|_| "worker_failed".to_owned())
    .and_then(|v| v);
    jobs.finish(&flag, &result);
    let _ = app.emit("advisories:changed", ());
    result
}

#[tauri::command]
pub async fn software_updates_settings(
    window: Window,
    app: AppHandle,
    disable: bool,
) -> Result<Settings, String> {
    crate::commands::guard::check(&window, crate::commands::guard::Callers::MainOnly)?;
    let data = crate::commands::app_data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        if disable {
            edit_settings(&data, revoke_automatic)
        } else {
            settings(&data)
        }
    })
    .await
    .map_err(|_| "worker_failed")?
}

fn due(settings: &Settings, now: DateTime<Utc>) -> bool {
    settings
        .grants
        .iter()
        .any(|g| DateTime::parse_from_rfc3339(&g.expires_at).is_ok_and(|t| t > now))
        && !settings
            .last_attempt
            .as_ref()
            .and_then(|v| DateTime::parse_from_rfc3339(v).ok())
            .is_some_and(|t| now.signed_duration_since(t).num_hours() < 24)
}

pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            if crate::removal::removed() {
                break;
            }
            let app = app.clone();
            let _ = tauri::async_runtime::spawn_blocking(move || {
                let Ok(data) = crate::commands::app_data_dir(&app) else {
                    return;
                };
                let Ok(config) = settings(&data) else { return };
                if !due(&config, Utc::now()) {
                    return;
                }
                let Some(home) = dirs::home_dir().and_then(|p| p.canonicalize().ok()) else {
                    return;
                };
                let jobs = app.state::<super::Jobs>();
                let Ok(cancel) = jobs.0.begin() else { return };
                let _ = app.emit("advisories:changed", ());
                let result: Result<(), String> = (|| {
                    edit_settings(&data, |value| {
                        value.last_attempt = Some(Utc::now().to_rfc3339())
                    })?;
                    super::update(&data, &home, &cancel)?;
                    for product in [Product::Node, Product::Php] {
                        let mut plan = preview(&data, product, &cancel)?;
                        let current = settings(&data)?;
                        plan.items.retain(|i| {
                            i.formula
                                .as_ref()
                                .zip(i.target.as_ref())
                                .is_some_and(|(f, v)| approved(&current, f, v, Utc::now()))
                        });
                        if !plan.items.is_empty() {
                            apply(&data, &home, &plan, UpdateMode::Scheduled, &cancel)?;
                        }
                    }
                    Ok(())
                })();
                if let Err(error) = &result {
                    let _ = edit_settings(&data, |value| value.last_error = Some(error.clone()));
                }
                jobs.finish(&cancel, &result);
                let _ = app.emit("advisories:changed", ());
            })
            .await;
            tokio::time::sleep(Duration::from_secs(60)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    struct FakeInstaller {
        assets: RefCell<Vec<Asset>>,
        installs: Cell<usize>,
        verify: bool,
        revoke: Option<PathBuf>,
    }
    impl Installer for FakeInstaller {
        fn inventory(&self, _: &AtomicBool) -> Vec<Asset> {
            self.assets.borrow().clone()
        }
        fn latest(&self, _: &Formula, _: &AtomicBool) -> Result<String, String> {
            Ok("22.99.0".into())
        }
        fn upgrade(&self, _: &Formula, _: &AtomicBool) -> Result<(), String> {
            self.installs.set(self.installs.get() + 1);
            if self.verify {
                for asset in self.assets.borrow_mut().iter_mut() {
                    asset.version = "22.99.0".into();
                }
            }
            if let Some(data) = &self.revoke {
                edit_settings(data, revoke_automatic)?;
            }
            Ok(())
        }
        fn recheck(&self, _: &AtomicBool) -> Result<(), String> {
            Ok(())
        }
    }
    fn fixture() -> (PathBuf, Preview, FakeInstaller) {
        let data = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("talos-update-test-{}", files::id()));
        std::fs::create_dir(&data).unwrap();
        let asset = Asset {
            product: Product::Node,
            version: "22.1.0".into(),
            path: "/opt/homebrew/Cellar/node@22/22.1.0/include/node/node_version.h".into(),
            evidence: String::new(),
        };
        let plan = Preview {
            id: files::id(),
            product: Product::Node,
            items: vec![UpdateItem {
                version: asset.version.clone(),
                path: asset.path.clone(),
                manager: "Homebrew".into(),
                target: Some("22.99.0".into()),
                reason: None,
                formula: parse_formula(&asset),
            }],
        };
        (
            data,
            plan,
            FakeInstaller {
                assets: RefCell::new(vec![asset]),
                installs: Cell::new(0),
                verify: true,
                revoke: None,
            },
        )
    }
    #[test]
    fn changed_and_cancelled_plans_install_nothing() {
        let (data, plan, backend) = fixture();
        backend.assets.borrow_mut().clear();
        assert_eq!(
            apply_with(
                &data,
                &plan,
                UpdateMode::Reviewed {
                    approve_automatic: true
                },
                &AtomicBool::new(false),
                &backend
            )
            .unwrap_err(),
            "update_plan_changed"
        );
        assert_eq!(backend.installs.get(), 0);
        assert_eq!(
            apply_with(
                &data,
                &plan,
                UpdateMode::Reviewed {
                    approve_automatic: true
                },
                &AtomicBool::new(true),
                &backend
            )
            .unwrap_err(),
            "cancelled"
        );
        assert!(settings(&data).unwrap().grants.is_empty());
        std::fs::remove_dir_all(data).unwrap();
    }
    #[test]
    fn automatic_approval_requires_a_verified_install_and_revocation_wins() {
        let (data, plan, mut backend) = fixture();
        backend.verify = false;
        assert_eq!(
            apply_with(
                &data,
                &plan,
                UpdateMode::Reviewed {
                    approve_automatic: true
                },
                &AtomicBool::new(false),
                &backend
            )
            .unwrap_err(),
            "update_verify_failed"
        );
        assert!(settings(&data).unwrap().grants.is_empty());
        backend.verify = true;
        backend.revoke = Some(data.clone());
        apply_with(
            &data,
            &plan,
            UpdateMode::Reviewed {
                approve_automatic: true,
            },
            &AtomicBool::new(false),
            &backend,
        )
        .unwrap();
        assert!(
            settings(&data).unwrap().grants.is_empty(),
            "revoked approval must never return"
        );
        std::fs::remove_dir_all(data).unwrap();
    }
    #[test]
    fn revocation_at_max_revision_does_not_restore_a_reviewed_grant() {
        let (data, plan, mut backend) = fixture();
        edit_settings(&data, |config| config.revision = u64::MAX).unwrap();
        backend.revoke = Some(data.clone());
        apply_with(
            &data,
            &plan,
            UpdateMode::Reviewed {
                approve_automatic: true,
            },
            &AtomicBool::new(false),
            &backend,
        )
        .unwrap();
        let revoked = settings(&data).unwrap();
        assert!(revoked.grants.is_empty());
        assert_eq!(revoked.revision, 0);
        backend.assets.borrow_mut()[0].version = "22.1.0".into();
        assert_eq!(
            apply_with(
                &data,
                &plan,
                UpdateMode::Scheduled,
                &AtomicBool::new(false),
                &backend,
            )
            .unwrap_err(),
            "update_approval_expired"
        );
        assert_eq!(backend.installs.get(), 1);
        std::fs::remove_dir_all(data).unwrap();
    }
    #[test]
    fn a_reviewed_verified_update_is_approved_for_30_days_only() {
        let (data, plan, backend) = fixture();
        apply_with(
            &data,
            &plan,
            UpdateMode::Reviewed {
                approve_automatic: true,
            },
            &AtomicBool::new(false),
            &backend,
        )
        .unwrap();
        let config = settings(&data).unwrap();
        assert_eq!(config.grants.len(), 1);
        assert_eq!(config.grants[0].major, 22);
        let expires = DateTime::parse_from_rfc3339(&config.grants[0].expires_at).unwrap();
        assert!(expires > Utc::now() + chrono::Duration::days(29));
        assert!(expires <= Utc::now() + chrono::Duration::days(30));
        let formula = plan.items[0].formula.as_ref().unwrap();
        assert!(approved(&config, formula, "22.99.1", Utc::now()));
        assert!(!approved(&config, formula, "24.0.0", Utc::now()));
        assert!(!approved(
            &config,
            formula,
            "22.99.1",
            Utc::now() + chrono::Duration::days(31)
        ));
        // A queued schedule must recheck consent before executing an installer.
        backend.assets.borrow_mut()[0].version = "22.1.0".into();
        edit_settings(&data, |v| {
            v.grants.clear();
            v.revision += 1;
        })
        .unwrap();
        assert_eq!(
            apply_with(
                &data,
                &plan,
                UpdateMode::Scheduled,
                &AtomicBool::new(false),
                &backend
            )
            .unwrap_err(),
            "update_approval_expired"
        );
        assert_eq!(backend.installs.get(), 1);
        std::fs::remove_dir_all(data).unwrap();
    }
    #[test]
    fn only_fixed_homebrew_prefixes_and_product_formulae_are_executable() {
        let asset = |path: &str| Asset {
            product: Product::Node,
            version: "22.1.0".into(),
            path: path.into(),
            evidence: String::new(),
        };
        assert!(
            parse_formula(&asset(
                "/opt/homebrew/Cellar/node@22/22.1.0/include/node/node_version.h"
            ))
            .is_some()
        );
        for path in [
            "/tmp/Cellar/node/22/include/node.h",
            "/opt/homebrew/Cellar/node;evil/22/include/node.h",
            "/opt/homebrew/Cellar/node/../../other",
        ] {
            assert!(parse_formula(&asset(path)).is_none(), "{path}");
        }
    }
    #[test]
    fn automatic_updates_expire_and_failures_are_throttled() {
        let now = Utc::now();
        let mut config = Settings::default();
        assert!(!due(&config, now));
        config.grants.push(Grant {
            formula: Formula {
                prefix: "/opt/homebrew".into(),
                name: "node".into(),
            },
            major: 24,
            expires_at: (now + chrono::Duration::days(30)).to_rfc3339(),
        });
        assert!(due(&config, now));
        config.last_attempt = Some(now.to_rfc3339());
        assert!(!due(&config, now));
        assert!(due(&config, now + chrono::Duration::days(1)));
        assert!(!due(&config, now + chrono::Duration::days(31)));
    }
}
