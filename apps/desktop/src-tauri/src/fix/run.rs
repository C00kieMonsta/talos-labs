//! Preview builds and binds a plan; apply runs one by id. Pre-run errors are `Err`, run-time errors are `FixOutcome`.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use serde::Serialize;
use zeroize::Zeroizing;

use super::account_policy::{self, Direction};
use super::admin::{AdminBackend, AdminItem, AdminItemResult, AdminJob};
use super::catalog::{
    Arg, Choice, FixSpec, LaunchFolder, Precondition, Privilege, Secret, Stdin, revert_spec_for,
    spec_for, watch_spec_for,
};
use super::plan::{Bound, Plan, Running, gui_domain};
use super::privileged::{ADMIN_TIMEOUT, AUTOMATION_TIMEOUT, STEP_TIMEOUT};
use super::{
    FixChoice, FixError, FixOutcome, admin, inputs, login_item, privileged, pty, quarantine,
};
use crate::state::SshKey;

pub const STATUS_EVENT: &str = "fix:status";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FixPhase {
    WaitingForPassword,
    Running,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FixStatus {
    pub plan_id: String,
    pub phase: FixPhase,
    /// 1-based. The password dialog counts as step 1.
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

fn fresh_shares() -> Result<String, FixError> {
    let tokens: Vec<String> = ["/usr/sbin/sharing", "-l", "-f", "json"]
        .iter()
        .map(|s| (*s).to_owned())
        .collect();
    let out = privileged::read_user(&tokens).map_err(|_| FixError::InvalidChoice)?;
    if out.status != Some(0) {
        return Err(FixError::InvalidChoice);
    }
    Ok(out.stdout)
}

#[cfg(test)]
thread_local! {
    /// Tests set this so a precondition check never runs a collector.
    pub(super) static PRECONDITION_STUB: std::cell::Cell<Option<bool>> =
        const { std::cell::Cell::new(None) };
}

/// True when the precondition still holds. A section that cannot be read counts as changed.
pub(super) fn precondition_holds(pre: Precondition, bound: &Bound) -> bool {
    // 017 compares Rust's own reads, which the tests stub in `account_policy`.
    if pre == Precondition::PolicyUnchanged {
        return bound
            .account_policy
            .as_ref()
            .is_some_and(account_policy::unchanged);
    }
    #[cfg(test)]
    if let Some(stubbed) = PRECONDITION_STUB.with(|s| s.get()) {
        return stubbed;
    }
    precondition_holds_real(pre)
}

#[cfg(target_os = "macos")]
fn precondition_holds_real(pre: Precondition) -> bool {
    use crate::collect::{AnySection, collect_section};
    use crate::state::SectionKey;
    match pre {
        Precondition::RemoteManagementOff => matches!(
            collect_section(SectionKey::RemoteAccess, Arc::new(AtomicBool::new(false))),
            Ok(AnySection::RemoteAccess(section))
                if section.as_ok().is_some_and(|r| {
                    r.remote_management.as_ref().and_then(|m| m.service_loaded) != Some(true)
                })
        ),
        Precondition::PolicyUnchanged => false,
    }
}

#[cfg(not(target_os = "macos"))]
fn precondition_holds_real(_pre: Precondition) -> bool {
    let _ = Arc::new(AtomicBool::new(false));
    false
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

fn fresh_hardware_ports() -> Result<String, FixError> {
    let tokens: Vec<String> = ["/usr/sbin/networksetup", "-listallhardwareports"]
        .iter()
        .map(|s| (*s).to_owned())
        .collect();
    let out = privileged::read_user(&tokens).map_err(|_| FixError::InvalidChoice)?;
    if out.status != Some(0) {
        return Err(FixError::InvalidChoice);
    }
    Ok(out.stdout)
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
        "watch.stop_daemon" => Ok(vec![(PathBuf::from("/Library/LaunchDaemons"), false)]),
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
            return Ok(path);
        }
    }
    Err(FixError::InvalidChoice)
}

/// 024: the plist against each folder in turn; its folder picks the row and names the quarantine folder.
pub(crate) fn bind_orphan(
    chosen: &str,
    listing: &[String],
    folders: &[(LaunchFolder, PathBuf)],
    data: &Path,
    now: chrono::DateTime<chrono::Utc>,
) -> Result<(&'static FixSpec, Bound), FixError> {
    for (folder, dir) in folders {
        if let Ok(path) = inputs::check_plist_path(chosen, listing, dir, folder.is_user()) {
            let spec = folder.orphan_spec();
            let bound = Bound {
                plist_path: Some(path),
                gui_domain: Some(gui_domain()),
                quarantine_dir: Some(quarantine::dir_for(data, *folder, now)?),
                ..Bound::default()
            };
            return Ok((spec, bound));
        }
    }
    Err(FixError::InvalidChoice)
}

/// The three folders on this Mac, in `LaunchFolder::ALL` order.
fn launch_folders() -> Result<Vec<(LaunchFolder, PathBuf)>, FixError> {
    LaunchFolder::ALL
        .into_iter()
        .map(|f| f.path().map(|p| (f, p)).ok_or(FixError::InvalidChoice))
        .collect()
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
        (Choice::WifiDevice, FixChoice::None) => {
            bound.wifi_device = Some(inputs::bind_wifi_device(&fresh_hardware_ports()?)?);
        }
        (Choice::Share, FixChoice::Share { path }) => {
            bound.share_name = Some(inputs::bind_share(path, &fresh_shares()?)?);
        }
        (Choice::LoginItem, FixChoice::LoginItem { name }) => {
            bound.login_item = Some(login_item::bind_name(name, &fresh_login_items()?)?);
        }
        (Choice::AccountPolicy, FixChoice::None) => {
            bound.account_policy = Some(account_policy::bind(Direction::Add)?);
        }
        (Choice::AccountPolicyRevert, FixChoice::Revert) => {
            bound.account_policy = Some(account_policy::bind(Direction::Remove)?);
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

/// Builds a plan: binds every slot from fresh listings and checks the precondition.
pub fn preview(rule: &str, choice: &FixChoice) -> Result<Plan, FixError> {
    preview_in(rule, choice, None)
}

/// `preview` with the app data folder, which 024's quarantine needs; without it 024 is `invalid_choice`.
pub fn preview_in(rule: &str, choice: &FixChoice, data: Option<&Path>) -> Result<Plan, FixError> {
    let spec = spec_for(rule).ok_or(FixError::NotInCatalog)?;
    if *choice == FixChoice::Revert {
        return preview_spec(
            revert_spec_for(rule).ok_or(FixError::InvalidChoice)?,
            choice,
        );
    }
    if let (Choice::OrphanPlist, FixChoice::Plist { path }) = (spec.choice, choice) {
        let data = data.ok_or(FixError::InvalidChoice)?;
        let (variant, bound) = bind_orphan(
            path,
            &super::reveal::fresh_orphan_plists(),
            &launch_folders()?,
            data,
            chrono::Utc::now(),
        )?;
        return Ok(Plan::new(variant, bound, None));
    }
    preview_spec(spec, choice)
}

/// The watch twin: a WATCH_CATALOG row by its watch.* id.
pub fn preview_watch(action: &str, choice: &FixChoice) -> Result<Plan, FixError> {
    let spec = watch_spec_for(action).ok_or(FixError::NotInCatalog)?;
    preview_spec(spec, choice)
}

/// 024 put back: the newest quarantined copy of a plist, by the path it had before the move.
pub fn preview_restore(choice: &FixChoice, data: &Path) -> Result<Plan, FixError> {
    let FixChoice::Plist { path } = choice else {
        return Err(FixError::InvalidChoice);
    };
    let (folder, file) = quarantine::bind_restore(path, &quarantine::list(data))?;
    let bound = Bound {
        quarantined_plist: Some(file),
        launch_folder: Some(folder.path().ok_or(FixError::InvalidChoice)?),
        ..Bound::default()
    };
    Ok(Plan::new(folder.restore_spec(), bound, None))
}

fn preview_spec(spec: &'static FixSpec, choice: &FixChoice) -> Result<Plan, FixError> {
    let bound = bind(spec, choice)?;
    // The bind just read the 017 rules; the comparison waits for apply.
    if let Some(pre) = spec.precondition
        && pre != Precondition::PolicyUnchanged
        && !precondition_holds(pre, &bound)
    {
        return Err(FixError::PreconditionChanged);
    }
    Ok(Plan::new(spec, bound, read_previous(spec)))
}

/// Runs a started plan. `Err` means nothing ran.
pub fn apply(
    plan: &Plan,
    running: &Arc<Running>,
    passphrase: Option<Zeroizing<String>>,
    emit: &dyn Fn(FixStatus),
) -> Result<FixOutcome, FixError> {
    apply_with(plan, running, passphrase, emit, admin::default_backend())
}

/// `apply` over a chosen admin backend; the tests pass a fake.
pub fn apply_with(
    plan: &Plan,
    running: &Arc<Running>,
    passphrase: Option<Zeroizing<String>>,
    emit: &dyn Fn(FixStatus),
    backend: &dyn AdminBackend,
) -> Result<FixOutcome, FixError> {
    let spec = plan.spec;
    // A plan always holds a row with steps; the 024 dispatcher row is never one.
    if spec.steps.is_empty() || !spec.variants.is_empty() {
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
    // An admin step that owes the 017 document needs it bound; nothing else may owe one.
    for step in spec.steps {
        if step.stdin == Some(Stdin::AccountPolicy)
            && (step.privilege != Privilege::Admin || plan.bound.account_policy.is_none())
        {
            return Err(FixError::InvalidChoice);
        }
    }
    if let Some(pre) = spec.precondition
        && !precondition_holds(pre, &plan.bound)
    {
        return Err(FixError::PreconditionChanged);
    }
    let status = |phase: FixPhase, step: usize, of: usize| {
        emit(FixStatus {
            plan_id: plan.id.clone(),
            phase,
            step,
            of,
            item: None,
        })
    };
    let mut steps: Vec<Invocation> = Vec::new();
    for (i, step) in spec.steps.iter().enumerate() {
        let stdin = match step.stdin {
            Some(Stdin::DeleteLoginItem) => {
                Some(plan.bound.stdin(step).ok_or(FixError::InvalidChoice)?)
            }
            Some(Stdin::AccountPolicy) | None => None,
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
    if spec.needs_password() {
        if running.cancelled() {
            return Ok(FixOutcome::failed(FixError::Cancelled, None));
        }
        // A script step is user level by the catalogue's own test; the admin path never carries one.
        if spec
            .steps
            .iter()
            .any(|s| s.stdin == Some(Stdin::DeleteLoginItem))
        {
            return Err(FixError::NotInCatalog);
        }
        if let Some(dir) = &plan.bound.quarantine_dir {
            quarantine::create(dir)?;
        }
        let item = AdminItem::from_plan(plan);
        let prompt = prompt_for(spec);
        status(FixPhase::WaitingForPassword, 1, of);
        let report = backend.run(
            &AdminJob {
                items: std::slice::from_ref(&item),
                prompt: &prompt,
                dialog_timeout: ADMIN_TIMEOUT,
                step_timeout: STEP_TIMEOUT,
            },
            running,
        );
        let outcome = match report.items.first() {
            // 017: Rust reads the rules back; anything but the document it sent fails the step.
            Some(AdminItemResult::Done)
                if plan
                    .bound
                    .account_policy
                    .as_ref()
                    .is_some_and(|p| !account_policy::read_back_matches(p)) =>
            {
                FixOutcome::failed(FixError::CommandFailed, Some(0))
            }
            Some(AdminItemResult::Done) => FixOutcome::ok(),
            Some(AdminItemResult::Failed(step, exit)) => {
                FixOutcome::failed_with_exit(FixError::CommandFailed, *step, (*exit).into())
            }
            Some(AdminItemResult::NotRun) | None => {
                FixOutcome::failed(report.error.unwrap_or(FixError::CommandFailed), None)
            }
        };
        if outcome.failure().is_some()
            && let Some(dir) = &plan.bound.quarantine_dir
        {
            quarantine::discard_if_empty(dir);
        }
        return Ok(outcome);
    }
    if let Some(dir) = &plan.bound.quarantine_dir
        && !running.cancelled()
    {
        quarantine::create(dir)?;
    }
    for run in &steps {
        status(FixPhase::Running, run.step + 1, of);
        let result = match (&passphrase, &run.stdin) {
            (Some(secret), _) => run_pty(plan, &run.tokens, secret, running),
            (None, Some(script)) => exit_ok(
                privileged::run_user_with_stdin(&run.tokens, script, AUTOMATION_TIMEOUT, running),
                run.tolerate,
            ),
            (None, None) => exit_ok(privileged::run_user(&run.tokens, running), run.tolerate),
        };
        if let Err(err) = result {
            if let Some(dir) = &plan.bound.quarantine_dir {
                quarantine::discard_if_empty(dir);
            }
            return Ok(FixOutcome::failed(err, Some(run.step)));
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
fn exit_ok(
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

/// The sentence in macOS's password dialog.
pub fn prompt_for(spec: &FixSpec) -> String {
    if spec.choice == Choice::Quarantined {
        return "Talos Labs wants to put a start-up item back.".to_owned();
    }
    if spec.choice == Choice::AccountPolicyRevert {
        return "Talos Labs wants to remove the password minimum it set.".to_owned();
    }
    let what = match spec.rule {
        "TL-MAC-002" => "turn the firewall on",
        "TL-MAC-003" => "turn stealth mode on",
        "TL-MAC-007" | "TL-MAC-008" | "TL-MAC-009" => "turn automatic updates on",
        "TL-MAC-011" => "turn App Store updates on",
        "TL-MAC-015" => "turn the Guest account off",
        "TL-MAC-016" => "turn automatic login off",
        "TL-MAC-017" => "require long passwords on this Mac",
        "TL-MAC-019" => "turn Remote Login off",
        "TL-MAC-020" => "turn Screen Sharing off",
        "TL-MAC-021" => "turn Remote Management off",
        "TL-MAC-022" => "make a shared folder ask for a password",
        "TL-MAC-024" => "move a start-up item aside",
        "TL-MAC-034" => "turn Internet Sharing off",
        "watch.wifi_off" => "turn Wi-Fi off",
        "watch.wifi_on" => "turn Wi-Fi on",
        "watch.block_incoming" => "block all incoming connections",
        "watch.allow_incoming" => "allow incoming connections again",
        "watch.stop_user_agent" | "watch.stop_daemon" => "stop a background program",
        _ => "change a setting",
    };
    format!("Talos Labs wants to {what}.")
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
    fn stop_rows_refuse_paths_outside_their_folders_absent_from_the_listing_or_symlinked() {
        let daemon = watch_spec_for("watch.stop_daemon").unwrap();
        let agent = watch_spec_for("watch.stop_user_agent").unwrap();
        let elsewhere = tmp("elsewhere");
        let plist = elsewhere.join("com.example.plist");
        std::fs::write(&plist, b"<plist/>").unwrap();
        let text = plist.to_string_lossy().into_owned();
        assert_eq!(
            bind_plist(daemon, &text, std::slice::from_ref(&text)),
            Err(FixError::InvalidChoice),
            "outside /Library/LaunchDaemons"
        );
        assert_eq!(
            bind_plist(agent, &text, std::slice::from_ref(&text)),
            Err(FixError::InvalidChoice),
            "outside both LaunchAgents folders"
        );
        assert_eq!(
            bind_plist(daemon, "/Library/LaunchDaemons/com.apple.nope.plist", &[]),
            Err(FixError::InvalidChoice),
            "not in the listing"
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
                bind(daemon, &FixChoice::Share { path: text.clone() }),
                Err(FixError::InvalidChoice)
            ),
            "the wrong choice kind"
        );
        assert!(matches!(
            bind(
                watch_spec_for("watch.wifi_off").unwrap(),
                &FixChoice::Plist { path: text }
            ),
            Err(FixError::InvalidChoice)
        ));
        assert!(matches!(
            preview_watch("watch.nope", &FixChoice::None),
            Err(FixError::NotInCatalog)
        ));
        assert!(matches!(
            preview_watch("TL-MAC-002", &FixChoice::None),
            Err(FixError::NotInCatalog)
        ));
        let _ = std::fs::remove_dir_all(&elsewhere);
    }

    #[test]
    fn the_six_prompts_name_the_change() {
        for id in [
            "watch.wifi_off",
            "watch.wifi_on",
            "watch.block_incoming",
            "watch.allow_incoming",
            "watch.stop_user_agent",
            "watch.stop_daemon",
        ] {
            let prompt = prompt_for(watch_spec_for(id).unwrap());
            assert!(
                prompt.starts_with("Talos Labs wants to ")
                    && !prompt.ends_with("change a setting."),
                "{id}: {prompt}"
            );
        }
    }
}
