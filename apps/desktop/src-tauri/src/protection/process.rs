//! Explicit, same-account native executable actions. No model-supplied paths or PIDs.
use super::{Incident, IncidentState, actions, files, load, root, save};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

const PLAN_LIFETIME: Duration = Duration::from_secs(60);
const MAX_MATCHES: usize = 64;
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessReport {
    pub checked_at: String,
    pub matched: usize,
    pub no_longer_running: usize,
    pub forced: usize,
    pub unverified: usize,
    pub remaining_matches: usize,
    pub unreadable: usize,
    pub limited: bool,
    pub complete: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessPreview {
    pub plan_id: String,
    pub matched: usize,
    pub unreadable: usize,
    pub limited: bool,
}
#[derive(Clone, PartialEq, Eq)]
struct Token([u32; 8]);
struct Plan {
    created: Instant,
    incident: String,
    identity: files::Identity,
    sha256: String,
    tokens: Vec<Token>,
    unreadable: usize,
    limited: bool,
}
#[derive(Default)]
pub struct ProcessPlans(Mutex<HashMap<String, Plan>>);

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn talos_process_list(pids: *mut i32, capacity: u32) -> i32;
    fn talos_process_match(pid: i32, device: u64, inode: u64, words: *mut u32) -> i32;
    fn talos_process_signal(words: *const u32, force: i32, device: u64, inode: u64) -> i32;
    fn talos_process_running(words: *const u32) -> i32;
}
struct Matches {
    tokens: Vec<Token>,
    unreadable: usize,
    limited: bool,
}
#[cfg(target_os = "macos")]
fn matching(identity: &files::Identity) -> Result<Matches, String> {
    let mut pids = vec![0i32; 8192];
    // SAFETY: writable array of exactly the declared capacity. C bounds all writes.
    let count = unsafe { talos_process_list(pids.as_mut_ptr(), pids.len() as u32) };
    if count < 0 {
        return Err("process_unavailable".into());
    }
    let mut matches = Matches {
        tokens: Vec::new(),
        unreadable: 0,
        limited: count as usize >= pids.len(),
    };
    for pid in pids.iter().take(count as usize).copied().filter(|p| *p > 1) {
        let mut words = [0u32; 8];
        // SAFETY: C writes one audit_token_t into eight u32 values.
        match unsafe {
            talos_process_match(pid, identity.device, identity.inode, words.as_mut_ptr())
        } {
            1 => {
                let token = Token(words);
                if !matches.tokens.contains(&token) {
                    if matches.tokens.len() == MAX_MATCHES {
                        matches.limited = true;
                    } else {
                        matches.tokens.push(token);
                    }
                }
            }
            n if n < 0 && n != -libc::ESRCH => matches.unreadable += 1,
            _ => {}
        }
    }
    Ok(matches)
}
#[cfg(not(target_os = "macos"))]
fn matching(_: &files::Identity) -> Result<Matches, String> {
    Err("process_unavailable".into())
}
fn target(data: &Path, home: &Path, id: &str) -> Result<(Incident, PathBuf), String> {
    if !files::valid_id(id) {
        return Err("invalid_incident".into());
    }
    let incident = load(&root(data)?)?
        .incidents
        .into_iter()
        .find(|i| i.id == id)
        .ok_or("invalid_incident")?;
    let original = PathBuf::from(&incident.original);
    if !original.starts_with(incident.scope.under(home))
        || original
            .components()
            .any(|c| matches!(c, Component::ParentDir))
        || !matches!(
            incident.state,
            IncidentState::Detected | IncidentState::Restored | IncidentState::MovedAside
        )
    {
        return Err("invalid_incident".into());
    }
    let path = if incident.state == IncidentState::MovedAside {
        data.join(format!("quarantine/protection-{id}/file"))
    } else {
        original
    };
    actions::checked(&path, &incident, true)?;
    Ok((incident, path))
}
impl ProcessPlans {
    pub fn preview(&self, data: &Path, home: &Path, id: &str) -> Result<ProcessPreview, String> {
        let (incident, path) = target(data, home, id)?;
        let found = matching(&incident.identity)?;
        actions::checked(&path, &incident, true)?;
        let mut plans = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        plans.retain(|_, p| p.created.elapsed() < PLAN_LIFETIME);
        if plans.len() >= 32 {
            return Err("busy".into());
        }
        let plan_id = files::id();
        let preview = ProcessPreview {
            plan_id: plan_id.clone(),
            matched: found.tokens.len(),
            unreadable: found.unreadable,
            limited: found.limited,
        };
        plans.insert(
            plan_id,
            Plan {
                created: Instant::now(),
                incident: id.into(),
                identity: incident.identity,
                sha256: incident.sha256,
                tokens: found.tokens,
                unreadable: found.unreadable,
                limited: found.limited,
            },
        );
        Ok(preview)
    }
    pub fn stop(
        &self,
        data: &Path,
        home: &Path,
        plan_id: &str,
        cancel: &AtomicBool,
    ) -> Result<ProcessReport, String> {
        let plan = self
            .0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(plan_id)
            .ok_or("process_plan_expired")?;
        if plan.created.elapsed() >= PLAN_LIFETIME {
            return Err("process_plan_expired".into());
        }
        let (incident, path) = target(data, home, &plan.incident)?;
        if incident.identity != plan.identity || incident.sha256 != plan.sha256 {
            return Err("file_changed".into());
        }
        let mut report = ProcessReport {
            checked_at: chrono::Utc::now().to_rfc3339(),
            matched: plan.tokens.len(),
            unreadable: plan.unreadable,
            limited: plan.limited,
            ..Default::default()
        };
        // A crash or cancellation keeps an incomplete record. Saving precedes signals.
        persist(data, &plan.incident, &report)?;
        let execution = execute_and_persist(
            &mut report,
            |report| {
                #[cfg(target_os = "macos")]
                {
                    for token in &plan.tokens {
                        if cancel.load(Ordering::SeqCst) {
                            break;
                        }
                        actions::checked(&path, &incident, true)?;
                        // SAFETY: fixed-size native token. C rechecks identity and incarnation.
                        unsafe {
                            talos_process_signal(
                                token.0.as_ptr(),
                                0,
                                plan.identity.device,
                                plan.identity.inode,
                            );
                        }
                    }
                    let start = Instant::now();
                    while start.elapsed() < Duration::from_millis(1500)
                        && !cancel.load(Ordering::SeqCst)
                    {
                        if plan
                            .tokens
                            .iter()
                            .all(|t| unsafe { talos_process_running(t.0.as_ptr()) } != 1)
                        {
                            break;
                        }
                        std::thread::sleep(Duration::from_millis(25));
                    }
                    for token in &plan.tokens {
                        if cancel.load(Ordering::SeqCst) {
                            break;
                        }
                        if unsafe { talos_process_running(token.0.as_ptr()) } == 1 {
                            actions::checked(&path, &incident, true)?;
                            if unsafe {
                                talos_process_signal(
                                    token.0.as_ptr(),
                                    1,
                                    plan.identity.device,
                                    plan.identity.inode,
                                )
                            } == 0
                            {
                                report.forced += 1;
                            }
                        }
                    }
                    // Observe the confirmed set and new matches for a bounded period. New
                    // programs are reported for another review, never silently added to a plan.
                    let start = Instant::now();
                    while start.elapsed() < Duration::from_millis(1500)
                        && !cancel.load(Ordering::SeqCst)
                    {
                        std::thread::sleep(Duration::from_millis(25));
                    }
                    for token in &plan.tokens {
                        match unsafe { talos_process_running(token.0.as_ptr()) } {
                            0 => report.no_longer_running += 1,
                            _ => report.unverified += 1,
                        }
                    }
                }
                let after = matching(&plan.identity)?;
                report.remaining_matches = after.tokens.len();
                report.unreadable = report.unreadable.max(after.unreadable);
                report.limited |= after.limited;
                report.complete = !cancel.load(Ordering::SeqCst)
                    && report.unverified == 0
                    && report.remaining_matches == 0
                    && report.unreadable == 0
                    && !report.limited;
                Ok(())
            },
            |report| persist(data, &plan.incident, report),
        );
        let subject_id = crate::journal::SecuritySubjectId::parse(&plan.incident);
        let outcome = journal_outcome(
            cancel.load(Ordering::SeqCst),
            execution.is_ok(),
            report.complete,
        );
        let _ = crate::journal::append(
            data,
            crate::journal::JournalEvent::SecurityActivity(crate::journal::SecurityActivity {
                activity: crate::journal::SecurityActivityKind::ProcessResponseRecorded,
                source: crate::journal::SecurityActivitySource::FileMonitor,
                outcome,
                scope: None,
                items_checked: Some(u32::try_from(report.matched).unwrap_or(u32::MAX)),
                detections: None,
                skipped: Some(u32::try_from(report.unreadable).unwrap_or(u32::MAX)),
                subject_id,
                test_file: None,
            }),
        );
        execution?;
        Ok(report)
    }
}

fn execute_and_persist<T>(
    report: &mut ProcessReport,
    execute: impl FnOnce(&mut ProcessReport) -> Result<T, String>,
    save: impl FnOnce(&ProcessReport) -> Result<(), String>,
) -> Result<T, String> {
    let outcome = execute(report);
    let saved = save(report);
    match (outcome, saved) {
        (Ok(value), Ok(())) => Ok(value),
        (Err(error), Ok(())) => Err(error),
        (_, Err(error)) => Err(error),
    }
}

fn journal_outcome(
    cancelled: bool,
    persisted: bool,
    complete: bool,
) -> crate::journal::SecurityActivityOutcome {
    if persisted && complete {
        crate::journal::SecurityActivityOutcome::Succeeded
    } else if cancelled {
        crate::journal::SecurityActivityOutcome::Cancelled
    } else {
        crate::journal::SecurityActivityOutcome::Partial
    }
}

#[cfg(test)]
mod reporting_tests {
    use super::*;

    #[test]
    fn persists_observed_partial_outcome_when_a_later_identity_check_fails() {
        let mut report = ProcessReport {
            matched: 2,
            ..Default::default()
        };
        let mut saved = None;
        let result: Result<(), String> = execute_and_persist(
            &mut report,
            |report| {
                report.forced = 1;
                Err("file_changed".into())
            },
            |report| {
                saved = Some(report.clone());
                Ok(())
            },
        );
        assert_eq!(result.unwrap_err(), "file_changed");
        let saved = saved.unwrap();
        assert_eq!(saved.matched, 2);
        assert_eq!(saved.forced, 1);
        assert!(!saved.complete);
    }

    #[test]
    fn a_persist_failure_cannot_be_journaled_as_success() {
        assert_eq!(
            journal_outcome(false, false, true),
            crate::journal::SecurityActivityOutcome::Partial
        );
        assert_eq!(
            journal_outcome(false, true, true),
            crate::journal::SecurityActivityOutcome::Succeeded
        );
        assert_eq!(
            journal_outcome(true, false, true),
            crate::journal::SecurityActivityOutcome::Cancelled
        );
    }

    #[test]
    fn cancellation_after_a_complete_persisted_response_does_not_relabel_history() {
        assert_eq!(
            journal_outcome(true, true, true),
            crate::journal::SecurityActivityOutcome::Succeeded
        );
        assert_eq!(
            journal_outcome(true, true, false),
            crate::journal::SecurityActivityOutcome::Cancelled
        );
    }
}

fn persist(data: &Path, id: &str, report: &ProcessReport) -> Result<(), String> {
    let dir = root(data)?;
    let mut stored = load(&dir)?;
    let incident = stored
        .incidents
        .iter_mut()
        .find(|i| i.id == id)
        .ok_or("invalid_incident")?;
    incident.process_check = Some(report.clone());
    let held = data.join(format!("quarantine/protection-{id}"));
    if incident.state == IncidentState::MovedAside {
        files::private_dir(&held).map_err(|_| "storage_unavailable")?;
        crate::report_store::write_private(
            &held.join("incident.json"),
            &serde_json::to_vec(incident).map_err(|_| "storage_invalid")?,
        )
        .map_err(|_| "storage_unavailable")?;
    }
    save(&dir, &stored)
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use crate::protection::{MAX_FILE, Scope, Stored};
    struct Fixture {
        root: PathBuf,
        data: PathBuf,
        home: PathBuf,
        incident: Incident,
    }
    struct Child(std::process::Child);
    impl Drop for Child {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    impl Fixture {
        fn new() -> Self {
            let root = std::env::temp_dir()
                .canonicalize()
                .unwrap()
                .join(format!("talos-process-{}", files::id()));
            files::private_dir(&root).unwrap();
            let home = root.join("home");
            files::private_dir(&home).unwrap();
            files::private_dir(&home.join("Downloads")).unwrap();
            let data = root.join("data");
            files::private_dir(&data).unwrap();
            let path = home.join("Downloads/fixture-program");
            // Exclude platform signature/cache attributes from copied system tools.
            // Sign the disposable bytes before recording their identity and digest.
            let mut output = files::create(&path).unwrap();
            std::io::copy(&mut std::fs::File::open("/bin/sleep").unwrap(), &mut output).unwrap();
            use std::os::unix::fs::PermissionsExt;
            output
                .set_permissions(std::fs::Permissions::from_mode(0o700))
                .unwrap();
            let signed = std::process::Command::new("/usr/bin/codesign")
                .args(["--force", "--sign", "-"])
                .arg(&path)
                .output()
                .unwrap();
            assert!(
                signed.status.success(),
                "{}",
                String::from_utf8_lossy(&signed.stderr)
            );
            let mut file = files::open(&path).unwrap();
            let incident = Incident {
                id: files::id(),
                original: path.to_str().unwrap().into(),
                name: "fixture-program".into(),
                sha256: files::digest(&mut file, MAX_FILE).unwrap().0,
                identity: files::Identity::of(&file.metadata().unwrap()),
                signature: "Test.Inert".into(),
                detected_at: "2026-10-23T00:00:00Z".into(),
                engine_version: "test".into(),
                database_at: "2026-10-23T00:00:00Z".into(),
                scope: Scope::Downloads,
                state: IncidentState::Detected,
                action_error: None,
                test_file: true,
                process_check: None,
            };
            save(
                &crate::protection::root(&data).unwrap(),
                &Stored {
                    incidents: vec![incident.clone()],
                    last_scan: None,
                    last_unretained_scan: None,
                },
            )
            .unwrap();
            Self {
                root,
                data,
                home,
                incident,
            }
        }
        fn launch(&self) -> Child {
            let child = Child(
                std::process::Command::new(&self.incident.original)
                    .arg("30")
                    .spawn()
                    .unwrap(),
            );
            let start = Instant::now();
            while !matching(&self.incident.identity)
                .unwrap()
                .tokens
                .iter()
                .any(|t| t.0.get(5) == Some(&child.0.id()))
            {
                assert!(
                    start.elapsed() < Duration::from_secs(3),
                    "test child was not identified"
                );
                std::thread::sleep(Duration::from_millis(10));
            }
            child
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn confirmed_stop_matches_two_copied_executables_and_leaves_an_unrelated_child_running() {
        let f = Fixture::new();
        let mut first = f.launch();
        let mut second = f.launch();
        let mut unrelated = Child(
            std::process::Command::new("/bin/sleep")
                .arg("30")
                .spawn()
                .unwrap(),
        );
        let plans = ProcessPlans::default();
        let preview = plans.preview(&f.data, &f.home, &f.incident.id).unwrap();
        assert_eq!(preview.matched, 2);
        let report = plans
            .stop(&f.data, &f.home, &preview.plan_id, &AtomicBool::new(false))
            .unwrap();
        assert_eq!(report.no_longer_running, 2);
        assert_eq!(report.remaining_matches, 0);
        assert!(first.0.try_wait().unwrap().is_some());
        assert!(second.0.try_wait().unwrap().is_some());
        assert!(unrelated.0.try_wait().unwrap().is_none());
        assert!(
            plans
                .stop(&f.data, &f.home, &preview.plan_id, &AtomicBool::new(false))
                .is_err()
        );
        assert_eq!(
            load(&root(&f.data).unwrap())
                .unwrap()
                .incidents
                .first()
                .unwrap()
                .process_check
                .as_ref()
                .unwrap()
                .matched,
            2
        );
    }
    #[test]
    fn stale_audit_tokens_cannot_signal_the_live_child() {
        let f = Fixture::new();
        let mut child = f.launch();
        let mut token = matching(&f.incident.identity).unwrap().tokens.remove(0);
        *token.0.get_mut(7).unwrap() = token.0.get(7).unwrap().wrapping_add(1);
        assert_eq!(
            unsafe {
                talos_process_signal(
                    token.0.as_ptr(),
                    1,
                    f.incident.identity.device,
                    f.incident.identity.inode,
                )
            },
            libc::ESRCH
        );
        assert!(child.0.try_wait().unwrap().is_none());
    }
    #[test]
    fn a_replacement_at_the_same_path_never_matches_the_old_mapping_or_uses_an_old_plan() {
        let f = Fixture::new();
        let mut child = f.launch();
        let plans = ProcessPlans::default();
        let preview = plans.preview(&f.data, &f.home, &f.incident.id).unwrap();
        std::fs::rename(&f.incident.original, f.home.join("Downloads/previous")).unwrap();
        std::fs::copy("/bin/sleep", &f.incident.original).unwrap();
        let identity = files::Identity::of(&std::fs::metadata(&f.incident.original).unwrap());
        assert!(matching(&identity).unwrap().tokens.is_empty());
        assert_eq!(
            plans
                .stop(&f.data, &f.home, &preview.plan_id, &AtomicBool::new(false))
                .unwrap_err(),
            "file_changed"
        );
        assert!(child.0.try_wait().unwrap().is_none());
    }
    #[test]
    fn cancellation_and_expiry_leave_the_confirmed_child_running() {
        let f = Fixture::new();
        let mut child = f.launch();
        let plans = ProcessPlans::default();
        let preview = plans.preview(&f.data, &f.home, &f.incident.id).unwrap();
        let report = plans
            .stop(&f.data, &f.home, &preview.plan_id, &AtomicBool::new(true))
            .unwrap();
        assert!(!report.complete);
        assert_eq!(report.unverified, 1);
        assert!(child.0.try_wait().unwrap().is_none());
        let preview = plans.preview(&f.data, &f.home, &f.incident.id).unwrap();
        plans
            .0
            .lock()
            .unwrap()
            .get_mut(&preview.plan_id)
            .unwrap()
            .created = Instant::now() - PLAN_LIFETIME;
        assert_eq!(
            plans
                .stop(&f.data, &f.home, &preview.plan_id, &AtomicBool::new(false))
                .unwrap_err(),
            "process_plan_expired"
        );
        assert!(child.0.try_wait().unwrap().is_none());
    }
    #[test]
    fn a_moved_aside_executable_can_still_be_matched_by_its_vnode() {
        let f = Fixture::new();
        let _child = f.launch();
        super::super::act(&f.data, &f.home, &f.incident.id, false).unwrap();
        let plans = ProcessPlans::default();
        let preview = plans.preview(&f.data, &f.home, &f.incident.id).unwrap();
        assert_eq!(preview.matched, 1);
        let report = plans
            .stop(&f.data, &f.home, &preview.plan_id, &AtomicBool::new(false))
            .unwrap();
        assert_eq!(report.no_longer_running, 1);
    }
}
