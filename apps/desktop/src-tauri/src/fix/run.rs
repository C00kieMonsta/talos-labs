//! Preview builds and binds a plan; apply runs one by id. Pre-run errors are `Err`, run-time errors are `FixOutcome`.

use std::path::{Path, PathBuf};
use std::sync::Arc;
#[cfg(target_os = "macos")]
use std::sync::atomic::AtomicBool;

use serde::Serialize;
use zeroize::Zeroizing;

use super::catalog::{Arg, Choice, FixSpec, Secret, Stdin, spec_for, watch_spec_for};
use super::moved_aside::{self, MovedAside};
use super::plan::{Bound, Plan, Running, gui_domain};
use super::privileged::AUTOMATION_TIMEOUT;
use super::{FixChoice, FixError, FixOutcome, inputs, login_item, privileged, pty};
use crate::state::SshKey;

pub const STATUS_EVENT: &str = "fix:status";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FixPhase {
    Running,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FixStatus {
    pub plan_id: String,
    pub phase: FixPhase,
    /// 1-based.
    pub step: usize,
    pub of: usize,
    /// Batch only: 0-based item the user-level phase is on. Absent on a single fix.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item: Option<usize>,
}

fn ssh_dir() -> Result<PathBuf, FixError> {
    dirs::home_dir()
        .map(|h| h.join(".ssh"))
        .ok_or(FixError::InvalidChoice)
}

#[cfg(target_os = "macos")]
fn fresh_keys(dir: &std::path::Path) -> Result<Vec<SshKey>, FixError> {
    crate::collect::macos::ssh::scan_keys(dir).map_err(|_| FixError::InvalidChoice)
}

#[cfg(not(target_os = "macos"))]
fn fresh_keys(_dir: &std::path::Path) -> Result<Vec<SshKey>, FixError> {
    Err(FixError::InvalidChoice)
}

/// 025: the names of a fresh System Events listing, the same read the collector makes.
#[cfg(target_os = "macos")]
fn fresh_login_items() -> Result<Vec<String>, FixError> {
    crate::collect::macos::login_items::collect(&AtomicBool::new(false))
        .as_ok()
        .map(|items| items.names.clone())
        .ok_or(FixError::InvalidChoice)
}

#[cfg(not(target_os = "macos"))]
fn fresh_login_items() -> Result<Vec<String>, FixError> {
    Err(FixError::InvalidChoice)
}

/// The folders a watch row may unload from, with whether the plist must be owned by the user.
fn plist_dirs(spec: &FixSpec) -> Result<Vec<(PathBuf, bool)>, FixError> {
    match spec.rule {
        "watch.stop_user_agent" => {
            let home = dirs::home_dir().ok_or(FixError::InvalidChoice)?;
            Ok(vec![
                (home.join("Library/LaunchAgents"), true),
                (PathBuf::from("/Library/LaunchAgents"), false),
            ])
        }
        _ => Err(FixError::InvalidChoice),
    }
}

/// The plist against every folder the row allows; the first that passes the five checks binds.
pub(crate) fn bind_plist(
    spec: &FixSpec,
    chosen: &str,
    listing: &[String],
) -> Result<PathBuf, FixError> {
    for (dir, owner) in plist_dirs(spec)? {
        if let Ok(path) = inputs::check_plist_path(chosen, listing, &dir, owner) {
            if crate::watch::security_software::protects_plist(&path) {
                return Err(FixError::InvalidChoice);
            }
            return Ok(path);
        }
    }
    Err(FixError::InvalidChoice)
}

/// What the move aside and put back bind against, besides Rust's own fresh listings.
#[derive(Debug, Clone, Default)]
pub struct WatchInputs {
    /// The plist paths of the watch's current Details rows with scope user_agent.
    pub flagged: Vec<String>,
    /// The app data folder that holds the moved-aside folders; `None` once the removal ran.
    pub data: Option<PathBuf>,
}

/// The move aside: a plist the watch flagged, then the stop row's checks against `agents` alone,
/// with the owner check. `listing` runs only once the flag matched.
pub(crate) fn bind_move_aside(
    chosen: &str,
    flagged: &[String],
    listing: impl FnOnce() -> Vec<String>,
    agents: &Path,
    data: &Path,
    now: chrono::DateTime<chrono::Utc>,
) -> Result<Bound, FixError> {
    if !flagged.iter().any(|p| p == chosen) {
        return Err(FixError::InvalidChoice);
    }
    let path = inputs::check_plist_path(chosen, &listing(), agents, true)?;
    if crate::watch::security_software::protects_plist(&path) {
        return Err(FixError::InvalidChoice);
    }
    Ok(Bound {
        plist_path: Some(path),
        gui_domain: Some(gui_domain()),
        moved_aside_dir: Some(moved_aside::dir_for(data, now)?),
        ..Bound::default()
    })
}

/// Put back: the newest moved copy of the plist that sat at `chosen`, from the moved-aside listing only.
pub(crate) fn bind_put_back(
    chosen: &str,
    entries: &[MovedAside],
    agents: &Path,
) -> Result<Bound, FixError> {
    Ok(Bound {
        moved_plist: Some(moved_aside::bind_restore(chosen, entries, agents)?),
        user_agents: Some(agents.to_path_buf()),
        ..Bound::default()
    })
}

fn bind(spec: &FixSpec, choice: &FixChoice) -> Result<Bound, FixError> {
    let mut bound = Bound::default();
    match (spec.choice, choice) {
        (Choice::None, FixChoice::None) => {
            let needs_gui = spec
                .steps
                .iter()
                .any(|s| s.args.iter().any(|a| matches!(a, Arg::GuiService(_))));
            if needs_gui {
                bound.gui_domain = Some(gui_domain());
            }
        }
        (Choice::Plist, FixChoice::Plist { path }) => {
            bound.plist_path = Some(bind_plist(spec, path, &super::reveal::fresh_plists())?);
            bound.gui_domain = Some(gui_domain());
        }
        (Choice::LoginItem, FixChoice::LoginItem { name }) => {
            bound.login_item = Some(login_item::bind_name(name, &fresh_login_items()?)?);
        }
        (Choice::SshKey, FixChoice::SshKey { path }) => {
            let dir = ssh_dir()?;
            let (key, flags) = inputs::bind_unencrypted_key(path, &fresh_keys(&dir)?, &dir)?;
            bound.key_paths = vec![key];
            bound.key_format_flags = flags;
        }
        (Choice::AllSshKeys, FixChoice::None) => {
            let dir = ssh_dir()?;
            let keys = inputs::bind_all_keys(&fresh_keys(&dir)?, &dir);
            bound.key_paths = keys.iter().map(|(p, _)| p.clone()).collect();
            bound.previous_modes = keys
                .into_iter()
                .filter_map(|(p, mode)| mode.map(|m| (p, m)))
                .collect();
            bound.ssh_dir = Some(dir.canonicalize().map_err(|_| FixError::InvalidChoice)?);
        }
        _ => return Err(FixError::InvalidChoice),
    }
    Ok(bound)
}

fn read_previous(spec: &FixSpec) -> Option<String> {
    let read = spec.previous?;
    let tokens: Vec<String> = std::iter::once(read.bin.path().to_owned())
        .chain(read.args.iter().map(|a| a.placeholder()))
        .collect();
    let out = privileged::read_user(&tokens).ok()?;
    inputs::parse_previous(&out.stdout, out.status == Some(0))
}

/// Builds a plan: binds every slot from fresh listings.
pub fn preview(rule: &str, choice: &FixChoice) -> Result<Plan, FixError> {
    let spec = spec_for(rule).ok_or(FixError::NotInCatalog)?;
    preview_spec(spec, choice)
}

/// The watch twin: a WATCH_CATALOG row by its watch.* id. The move aside needs a flagged plist
/// and the app data folder; put back needs the app data folder and no licence.
pub fn preview_watch(
    action: &str,
    choice: &FixChoice,
    inputs: &WatchInputs,
) -> Result<Plan, FixError> {
    let spec = watch_spec_for(action).ok_or(FixError::NotInCatalog)?;
    let bound = match (spec.rule, choice) {
        ("watch.move_aside_user_agent", FixChoice::Plist { path }) => bind_move_aside(
            path,
            &inputs.flagged,
            super::reveal::fresh_plists,
            &moved_aside::user_agents().ok_or(FixError::InvalidChoice)?,
            inputs.data.as_deref().ok_or(FixError::InvalidChoice)?,
            chrono::Utc::now(),
        )?,
        ("watch.put_back_user_agent", FixChoice::Plist { path }) => {
            let data = inputs.data.as_deref().ok_or(FixError::InvalidChoice)?;
            let agents = moved_aside::user_agents().ok_or(FixError::InvalidChoice)?;
            bind_put_back(path, &moved_aside::list(data), &agents)?
        }
        ("watch.move_aside_user_agent" | "watch.put_back_user_agent", _) => {
            return Err(FixError::InvalidChoice);
        }
        _ => return preview_spec(spec, choice),
    };
    Ok(Plan::new(spec, bound, None))
}

fn preview_spec(spec: &'static FixSpec, choice: &FixChoice) -> Result<Plan, FixError> {
    let bound = bind(spec, choice)?;
    Ok(Plan::new(spec, bound, read_previous(spec)))
}

/// Runs a started plan at user level, one command at a time. `Err` means nothing ran.
pub fn apply(
    plan: &Plan,
    running: &Arc<Running>,
    passphrase: Option<Zeroizing<String>>,
    emit: &dyn Fn(FixStatus),
) -> Result<FixOutcome, FixError> {
    let spec = plan.spec;
    if matches!(
        spec.rule,
        "watch.stop_user_agent" | "watch.move_aside_user_agent"
    ) && plan
        .bound
        .plist_path
        .as_deref()
        .is_some_and(crate::watch::security_software::protects_plist)
    {
        return Err(FixError::PreconditionChanged);
    }
    if spec.steps.is_empty() {
        return Err(FixError::NotInCatalog);
    }
    let passphrase = match spec.secret {
        Secret::None => None,
        Secret::NewPassphrase => {
            let value = passphrase.ok_or(FixError::InvalidInput)?;
            inputs::check_passphrase(&value)?;
            Some(value)
        }
    };
    let mut steps: Vec<Invocation> = Vec::new();
    for (i, step) in spec.steps.iter().enumerate() {
        let stdin = match step.stdin {
            Some(Stdin::DeleteLoginItem) => {
                Some(plan.bound.stdin(step).ok_or(FixError::InvalidChoice)?)
            }
            None => None,
        };
        for tokens in plan.bound.commands(step) {
            steps.push(Invocation {
                step: i,
                tokens,
                tolerate: step.tolerate_exit,
                stdin: stdin.clone(),
            });
        }
    }
    let of = spec.steps.len();
    let aside = plan.bound.moved_aside_dir.as_deref();
    if let Some(dir) = aside
        && !running.cancelled()
    {
        moved_aside::create(dir)?;
    }
    // A move that failed leaves no empty folder behind.
    let discard = || {
        if let Some(dir) = aside {
            moved_aside::discard_if_empty(dir);
        }
    };
    for run in &steps {
        emit(FixStatus {
            plan_id: plan.id.clone(),
            phase: FixPhase::Running,
            step: run.step + 1,
            of,
            item: None,
        });
        let result = match (&passphrase, &run.stdin) {
            (Some(secret), _) => run_pty(plan, &run.tokens, secret, running),
            (None, Some(script)) => exit_ok(
                privileged::run_user_with_stdin(&run.tokens, script, AUTOMATION_TIMEOUT, running),
                run.tolerate,
            ),
            (None, None) => exit_ok(privileged::run_user(&run.tokens, running), run.tolerate),
        };
        if let Err(err) = result {
            discard();
            return Ok(FixOutcome::failed(err, Some(run.step)));
        }
    }
    // `mv -n` exits 0 when it leaves the file alone, so the outcome is read from disk.
    if let Some((from, to)) = plan.bound.move_ends() {
        if !moved_aside::moved(&from, &to) {
            discard();
            return Ok(FixOutcome::failed(
                FixError::CommandFailed,
                Some(of.saturating_sub(1)),
            ));
        }
        if let Some(leaf) = plan.bound.moved_plist.as_deref().and_then(Path::parent) {
            moved_aside::discard_if_empty(leaf);
        }
    }
    Ok(FixOutcome::ok())
}

/// One concrete user-level command of a plan: its step, argv, tolerated exit and stdin script.
struct Invocation {
    step: usize,
    tokens: Vec<String>,
    tolerate: Option<i32>,
    stdin: Option<String>,
}

/// A finished user-level run as a step result: exit 0, or the step's tolerated code.
pub(super) fn exit_ok(
    finished: Result<privileged::Finished, FixError>,
    tolerate: Option<i32>,
) -> Result<(), FixError> {
    let done = finished?;
    if done.status == Some(0) || (done.status.is_some() && done.status == tolerate) {
        Ok(())
    } else {
        Err(FixError::CommandFailed)
    }
}

fn run_pty(
    plan: &Plan,
    tokens: &[String],
    secret: &Zeroizing<String>,
    running: &Running,
) -> Result<(), FixError> {
    let key = plan
        .bound
        .key_paths
        .first()
        .ok_or(FixError::InvalidChoice)?;
    if !pty::still_unencrypted(key) {
        return Err(FixError::CommandFailed);
    }
    let (program, args) = tokens.split_first().ok_or(FixError::CommandFailed)?;
    pty::drive(
        &pty::Session {
            program,
            args,
            passphrase: secret,
            prompt_timeout: pty::PROMPT_TIMEOUT,
        },
        running,
    )
}

#[cfg(test)]
mod watch_tests {
    use super::*;
    use std::os::unix::fs::symlink;

    fn tmp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("talos-fix-run-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir.canonicalize().unwrap()
    }

    #[test]
    fn the_stop_row_refuses_paths_outside_its_folders_absent_from_the_listing_or_symlinked() {
        let agent = watch_spec_for("watch.stop_user_agent").unwrap();
        let elsewhere = tmp("elsewhere");
        let plist = elsewhere.join("com.example.plist");
        std::fs::write(&plist, b"<plist/>").unwrap();
        let text = plist.to_string_lossy().into_owned();
        assert_eq!(
            bind_plist(agent, &text, std::slice::from_ref(&text)),
            Err(FixError::InvalidChoice),
            "outside both LaunchAgents folders"
        );
        assert_eq!(
            bind_plist(agent, "/Library/LaunchDaemons/com.apple.nope.plist", &[]),
            Err(FixError::InvalidChoice),
            "a daemon is never a watch row's to stop"
        );
        let link = elsewhere.join("link.plist");
        symlink(&plist, &link).unwrap();
        let link_text = link.to_string_lossy().into_owned();
        assert_eq!(
            bind_plist(agent, &link_text, std::slice::from_ref(&link_text)),
            Err(FixError::InvalidChoice),
            "symlink"
        );
        assert!(
            matches!(
                bind(agent, &FixChoice::SshKey { path: text.clone() }),
                Err(FixError::InvalidChoice)
            ),
            "the wrong choice kind"
        );
        assert!(matches!(
            bind(agent, &FixChoice::None),
            Err(FixError::InvalidChoice)
        ));
        for gone in [
            "watch.nope",
            "watch.wifi_off",
            "watch.block_incoming",
            "watch.stop_daemon",
            "TL-MAC-013",
        ] {
            assert!(
                matches!(
                    preview_watch(gone, &FixChoice::None, &WatchInputs::default()),
                    Err(FixError::NotInCatalog)
                ),
                "{gone}"
            );
        }
        let _ = std::fs::remove_dir_all(&elsewhere);
    }

    #[test]
    fn a_removed_admin_rule_is_not_in_the_catalog() {
        for rule in ["TL-MAC-002", "TL-MAC-017", "TL-MAC-022", "TL-MAC-024"] {
            assert!(
                matches!(preview(rule, &FixChoice::None), Err(FixError::NotInCatalog)),
                "{rule}"
            );
        }
    }

    #[test]
    fn a_single_run_reports_one_running_status_per_command_and_stops_at_the_first_failure() {
        use crate::fix::catalog::{FixBin, Reversible, Step};
        use crate::state::SectionKey;
        static TWO: FixSpec = FixSpec {
            rule: "TL-TEST-TWO",
            steps: &[
                Step {
                    bin: FixBin::Chmod,
                    args: &[Arg::Lit("700"), Arg::SshDir],
                    tolerate_exit: None,
                    per_key: false,
                    stdin: None,
                },
                Step {
                    bin: FixBin::Chmod,
                    args: &[Arg::Lit("600"), Arg::KeyPath],
                    tolerate_exit: None,
                    per_key: true,
                    stdin: None,
                },
            ],
            choice: Choice::AllSshKeys,
            secret: Secret::None,
            reversible: Reversible::No,
            recheck: &[SectionKey::Ssh],
            previous: None,
            expect: "",
        };
        let dir = tmp("single");
        let key = dir.join("id_test");
        std::fs::write(&key, b"x").unwrap();
        let bound = Bound {
            ssh_dir: Some(dir.clone()),
            key_paths: vec![key.clone(), dir.join("missing")],
            ..Bound::default()
        };
        let plan = Plan::new(&TWO, bound, None);
        let seen = std::sync::Mutex::new(Vec::new());
        let outcome = apply(&plan, &Arc::new(Running::default()), None, &|s| {
            seen.lock().unwrap().push((s.phase, s.step, s.of, s.item))
        })
        .unwrap();
        assert_eq!(
            outcome,
            FixOutcome::failed(FixError::CommandFailed, Some(1))
        );
        assert_eq!(
            *seen.lock().unwrap(),
            [
                (FixPhase::Running, 1, 2, None),
                (FixPhase::Running, 2, 2, None),
                (FixPhase::Running, 2, 2, None),
            ]
        );
        let json = serde_json::to_value(&outcome).unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "ok": false, "error": "command_failed", "step": 1 })
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
