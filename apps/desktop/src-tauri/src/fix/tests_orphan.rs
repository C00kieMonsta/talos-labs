//! 024 and 025 without touching the Mac: the listing-bound plist, the quarantine folder, the two
//! admin variants through a fake backend and through the session sequencer with a launcher that
//! records and runs `/usr/bin/true`, the way back, and the login-item plan. Nothing here boots a
//! service out, moves a real plist or talks to System Events.

use std::os::fd::OwnedFd;
use std::os::unix::fs::{MetadataExt, symlink};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{DateTime, Utc};

use super::FixError;
use super::admin::{AdminBackend, AdminItem, AdminItemResult, AdminJob, AdminReport};
use super::admin_authorization::{AuthorizationBackend, Exit, Launched, Launcher, check_step};
use super::catalog::{LaunchFolder, ORPHAN_VARIANTS, spec_for};
use super::plan::{Bound, Plan, Running, gui_domain};
use super::run::{apply_with, bind_orphan, preview_restore, prompt_for};
use super::{FixChoice, FixOutcome, privileged, quarantine};

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("talos-orphan-{name}-{}", super::plan::new_id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir.canonicalize().unwrap()
}

fn now() -> DateTime<Utc> {
    DateTime::parse_from_rfc3339("2026-10-19T14:30:12.026Z")
        .unwrap()
        .with_timezone(&Utc)
}

fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// Three temp folders standing in for the three launch folders, each with one orphan plist.
struct Folders {
    root: PathBuf,
    list: Vec<(LaunchFolder, PathBuf)>,
}

impl Folders {
    fn new(name: &str) -> Self {
        let root = scratch(name);
        let list = LaunchFolder::ALL
            .into_iter()
            .map(|f| {
                let dir = root.join(f.word());
                std::fs::create_dir_all(&dir).unwrap();
                std::fs::write(dir.join("com.old.helper.plist"), b"<plist/>").unwrap();
                (f, dir)
            })
            .collect();
        Folders { root, list }
    }

    fn plist(&self, folder: LaunchFolder) -> PathBuf {
        self.list
            .iter()
            .find(|(f, _)| *f == folder)
            .map(|(_, dir)| dir.join("com.old.helper.plist"))
            .unwrap()
    }

    fn listing(&self) -> Vec<String> {
        LaunchFolder::ALL
            .iter()
            .map(|f| text(&self.plist(*f)))
            .collect()
    }
}

impl Drop for Folders {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

#[test]
fn a_plist_the_fresh_orphan_listing_did_not_give_is_invalid_choice() {
    let folders = Folders::new("listing");
    let data = folders.root.join("data");
    let daemon = folders.plist(LaunchFolder::SystemDaemon);
    let others: Vec<String> = folders
        .listing()
        .into_iter()
        .filter(|p| *p != text(&daemon))
        .collect();
    assert_eq!(
        bind_orphan(&text(&daemon), &others, &folders.list, &data, now()).err(),
        Some(FixError::InvalidChoice),
        "on disk and in the folder, but not in the listing"
    );
    assert_eq!(
        bind_orphan(&text(&daemon), &[], &folders.list, &data, now()).err(),
        Some(FixError::InvalidChoice)
    );
    let elsewhere = folders.root.join("com.elsewhere.plist");
    std::fs::write(&elsewhere, b"<plist/>").unwrap();
    assert_eq!(
        bind_orphan(
            &text(&elsewhere),
            &[text(&elsewhere)],
            &folders.list,
            &data,
            now()
        )
        .err(),
        Some(FixError::InvalidChoice),
        "listed, but in none of the three folders"
    );
    let link = folders.list[1].1.join("link.plist");
    symlink(&daemon, &link).unwrap();
    assert_eq!(
        bind_orphan(&text(&link), &[text(&link)], &folders.list, &data, now()).err(),
        Some(FixError::InvalidChoice),
        "a link"
    );
    assert_eq!(
        bind_orphan(
            "relative.plist",
            &["relative.plist".into()],
            &folders.list,
            &data,
            now()
        )
        .err(),
        Some(FixError::InvalidChoice)
    );
    assert!(!data.exists(), "a refused bind makes nothing");
    assert!(matches!(
        super::run::preview_in(
            "TL-MAC-024",
            &FixChoice::Plist {
                path: text(&daemon)
            },
            None
        ),
        Err(FixError::InvalidChoice)
    ));
    assert!(matches!(
        super::run::preview_in("TL-MAC-024", &FixChoice::None, Some(&data)),
        Err(FixError::InvalidChoice)
    ));
    assert!(matches!(
        super::run::preview_in(
            "TL-MAC-024",
            &FixChoice::Share {
                path: text(&daemon)
            },
            Some(&data)
        ),
        Err(FixError::InvalidChoice)
    ));
}

#[test]
fn the_folder_picks_the_variant_and_names_the_quarantine_folder_without_making_it() {
    let folders = Folders::new("variant");
    let data = folders.root.join("data");
    for folder in LaunchFolder::ALL {
        let plist = folders.plist(folder);
        let (spec, bound) = bind_orphan(
            &text(&plist),
            &folders.listing(),
            &folders.list,
            &data,
            now(),
        )
        .unwrap();
        assert!(std::ptr::eq(spec, folder.orphan_spec()), "{folder:?}");
        assert_eq!(bound.plist_path.as_ref(), Some(&plist));
        assert_eq!(bound.gui_domain.as_deref(), Some(gui_domain().as_str()));
        let dir = bound.quarantine_dir.clone().unwrap();
        assert_eq!(dir.parent(), Some(data.join("quarantine").as_path()));
        assert_eq!(
            dir.file_name().unwrap().to_string_lossy(),
            format!("20261019T143012026Z-{}", folder.word())
        );
        assert!(!dir.exists());
        let plan = Plan::new(spec, bound, None);
        let lines: Vec<String> = plan.lines().into_iter().map(|l| l.text).collect();
        let domain = if folder == LaunchFolder::SystemDaemon {
            "system".to_owned()
        } else {
            gui_domain()
        };
        assert_eq!(
            lines,
            [
                format!("/bin/launchctl bootout {domain} {}", text(&plist)),
                format!("/bin/mv -n {} {}", text(&plist), text(&dir)),
            ]
        );
        assert_eq!(plan.wire().needs_password, !folder.is_user());
        assert_eq!(plan.wire().rule_id, "TL-MAC-024");
        assert_eq!(plan.wire().recheck, ["persistence"]);
    }
}

#[test]
fn the_user_folder_takes_only_the_persons_own_plist() {
    // A root-owned file is the only one a test can rely on: /etc/hosts stands in for it.
    let hosts = Path::new("/private/etc/hosts");
    let meta = std::fs::symlink_metadata(hosts).unwrap();
    assert_eq!(meta.uid(), 0);
    let folders = vec![(LaunchFolder::UserAgent, PathBuf::from("/private/etc"))];
    let data = scratch("owner");
    assert_eq!(
        bind_orphan(
            "/private/etc/hosts",
            &["/private/etc/hosts".into()],
            &folders,
            &data,
            now()
        )
        .err(),
        Some(FixError::InvalidChoice)
    );
    let as_system = vec![(LaunchFolder::SystemAgent, PathBuf::from("/private/etc"))];
    assert!(
        bind_orphan(
            "/private/etc/hosts",
            &["/private/etc/hosts".into()],
            &as_system,
            &data,
            now()
        )
        .is_ok(),
        "a system folder takes root's files"
    );
    let _ = std::fs::remove_dir_all(&data);
}

type SeenJob = (Vec<AdminItem>, String, bool);

/// Records each job and whether the plan's quarantine folder existed, 0700, when the dialog would rise.
struct FakeAdmin {
    report: AdminReport,
    folder: Option<PathBuf>,
    seen: Mutex<Vec<SeenJob>>,
}

impl FakeAdmin {
    fn new(report: AdminReport, folder: Option<PathBuf>) -> Self {
        FakeAdmin {
            report,
            folder,
            seen: Mutex::new(Vec::new()),
        }
    }
}

impl AdminBackend for FakeAdmin {
    fn run(&self, job: &AdminJob<'_>, _running: &Arc<Running>) -> AdminReport {
        let made = self.folder.as_ref().is_some_and(|dir| {
            std::fs::symlink_metadata(dir).is_ok_and(|m| m.is_dir() && m.mode() & 0o777 == 0o700)
        });
        self.seen
            .lock()
            .unwrap()
            .push((job.items.to_vec(), job.prompt.to_owned(), made));
        self.report.clone()
    }
}

fn admin_plan(folder: LaunchFolder, folders: &Folders, data: &Path) -> Plan {
    let plist = folders.plist(folder);
    let (spec, bound) = bind_orphan(
        &text(&plist),
        &folders.listing(),
        &folders.list,
        data,
        now(),
    )
    .unwrap();
    Plan::new(spec, bound, None)
}

#[test]
fn the_two_admin_variants_hand_the_backend_bootout_then_mv_after_making_the_folder() {
    let folders = Folders::new("fake");
    for (folder, domain) in [
        (LaunchFolder::SystemAgent, gui_domain()),
        (LaunchFolder::SystemDaemon, "system".to_owned()),
    ] {
        let data = folders.root.join(format!("data-{}", folder.word()));
        let plan = admin_plan(folder, &folders, &data);
        let dir = plan.bound.quarantine_dir.clone().unwrap();
        let plist = text(&folders.plist(folder));
        let fake = FakeAdmin::new(
            AdminReport {
                items: vec![AdminItemResult::Done],
                error: None,
            },
            Some(dir.clone()),
        );
        let running = Arc::new(Running::default());
        let outcome = apply_with(&plan, &running, None, &|_| {}, &fake).unwrap();
        assert_eq!(outcome, FixOutcome::ok());
        let jobs = fake.seen.lock().unwrap();
        assert_eq!(jobs.len(), 1, "one dialog");
        let (items, prompt, made) = &jobs[0];
        assert!(
            made,
            "{folder:?}: the folder exists, 0700, before the dialog"
        );
        assert_eq!(prompt, "Talos Labs wants to move a start-up item aside.");
        assert_eq!(*prompt, prompt_for(plan.spec));
        assert_eq!(items.len(), 1);
        let steps: Vec<(usize, Vec<String>, Option<i32>)> = items[0]
            .steps
            .iter()
            .map(|s| (s.step, s.tokens.clone(), s.tolerate_exit))
            .collect();
        let tokens = |parts: &[&str]| parts.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        assert_eq!(
            steps,
            [
                (
                    0,
                    tokens(&["/bin/launchctl", "bootout", &domain, &plist]),
                    Some(3)
                ),
                (1, tokens(&["/bin/mv", "-n", &plist, &text(&dir)]), None),
            ]
        );
        for step in &items[0].steps {
            let (program, args) = step.tokens.split_first().unwrap();
            assert_eq!(check_step(program, args), Ok(()), "{program}");
        }
        assert!(
            std::path::Path::new(&plist).exists(),
            "the fake moved nothing"
        );
    }
}

#[test]
fn a_failed_move_keeps_its_step_and_a_cancel_before_the_dialog_makes_no_folder() {
    let folders = Folders::new("fail");
    let data = folders.root.join("data");
    let plan = admin_plan(LaunchFolder::SystemDaemon, &folders, &data);
    let fake = FakeAdmin::new(
        AdminReport {
            items: vec![AdminItemResult::Failed(Some(1), Exit::Code(1))],
            error: None,
        },
        None,
    );
    let failed_dir = plan.bound.quarantine_dir.clone().unwrap();
    let outcome = apply_with(&plan, &Arc::new(Running::default()), None, &|_| {}, &fake).unwrap();
    assert_eq!(
        outcome.failure().map(|(e, s, _)| (e, s)),
        Some((FixError::CommandFailed, Some(1)))
    );
    assert!(
        !failed_dir.exists(),
        "a plan that moved nothing leaves no empty folder"
    );
    quarantine::create(&failed_dir).unwrap();
    std::fs::write(failed_dir.join("com.gone.plist"), b"<plist/>").unwrap();
    quarantine::discard_if_empty(&failed_dir);
    assert!(
        failed_dir.join("com.gone.plist").exists(),
        "a folder that holds a plist stays"
    );

    let plan = admin_plan(
        LaunchFolder::SystemAgent,
        &folders,
        &folders.root.join("data-2"),
    );
    let dir = plan.bound.quarantine_dir.clone().unwrap();
    let running = Arc::new(Running::default());
    running.cancel();
    let fake = FakeAdmin::new(AdminReport::nothing_ran(1, FixError::Cancelled), None);
    let outcome = apply_with(&plan, &running, None, &|_| {}, &fake).unwrap();
    assert_eq!(outcome, FixOutcome::failed(FixError::Cancelled, None));
    assert!(fake.seen.lock().unwrap().is_empty(), "no dialog");
    assert!(!dir.exists(), "no folder");
}

#[test]
fn a_quarantine_folder_that_exists_already_stops_the_plan_before_the_dialog() {
    let folders = Folders::new("exists");
    let data = folders.root.join("data");
    let plan = admin_plan(LaunchFolder::SystemDaemon, &folders, &data);
    let dir = plan.bound.quarantine_dir.clone().unwrap();
    quarantine::create(&dir).unwrap();
    let fake = FakeAdmin::new(AdminReport::nothing_ran(1, FixError::Cancelled), None);
    let result = apply_with(&plan, &Arc::new(Running::default()), None, &|_| {}, &fake);
    assert_eq!(result.err(), Some(FixError::PreconditionChanged));
    assert!(fake.seen.lock().unwrap().is_empty());
}

#[test]
fn a_plan_that_holds_the_dispatcher_row_runs_nothing() {
    let row = spec_for("TL-MAC-024").unwrap();
    let plan = Plan::new(row, Bound::default(), None);
    let fake = FakeAdmin::new(AdminReport::nothing_ran(1, FixError::Cancelled), None);
    let result = apply_with(&plan, &Arc::new(Running::default()), None, &|_| {}, &fake);
    assert_eq!(result.err(), Some(FixError::NotInCatalog));
    assert!(fake.seen.lock().unwrap().is_empty());
    assert!(plan.lines().is_empty());
}

/// The session sequencer's launcher, recording each launch and running `/usr/bin/true` in its place.
struct Recording {
    launched: Arc<Mutex<Vec<Vec<String>>>>,
    children: Mutex<Vec<Child>>,
}

impl Drop for Recording {
    fn drop(&mut self) {
        for child in self.children.lock().unwrap().iter_mut() {
            let _ = child.wait();
        }
    }
}

impl Launcher for Recording {
    type Session = ();

    fn authorize(&self, _prompt: &str) -> Result<(), i32> {
        Ok(())
    }

    fn launch(
        &self,
        _session: &(),
        program: &str,
        args: &[String],
        _stdin: Option<&[u8]>,
    ) -> Result<Launched, i32> {
        check_step(program, args)?;
        let mut line = vec![program.to_owned()];
        line.extend(args.iter().cloned());
        self.launched.lock().unwrap().push(line);
        let mut child = Command::new("/usr/bin/true")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| -60031)?;
        let pipe = child.stdout.take().ok_or(-60031)?;
        self.children.lock().unwrap().push(child);
        Ok(Launched {
            pipe: OwnedFd::from(pipe),
            pid: None,
            fed: true,
        })
    }
}

#[test]
fn the_admin_variants_go_through_the_session_sequencer_in_step_order() {
    let folders = Folders::new("sequencer");
    let launched = Arc::new(Mutex::new(Vec::new()));
    let backend = AuthorizationBackend::with(Recording {
        launched: Arc::clone(&launched),
        children: Mutex::new(Vec::new()),
    });
    let mut expected = Vec::new();
    for folder in [LaunchFolder::SystemAgent, LaunchFolder::SystemDaemon] {
        let data = folders.root.join(format!("data-{}", folder.word()));
        let plan = admin_plan(folder, &folders, &data);
        expected.extend(
            AdminItem::from_plan(&plan)
                .steps
                .into_iter()
                .map(|s| s.tokens),
        );
        let outcome = apply_with(
            &plan,
            &Arc::new(Running::default()),
            None,
            &|_| {},
            &backend,
        )
        .unwrap();
        assert_eq!(outcome, FixOutcome::ok(), "{folder:?}");
    }
    backend.end_session();
    let launched = launched.lock().unwrap();
    assert_eq!(*launched, expected);
    assert_eq!(launched.len(), 4);
    assert_eq!(launched[1][0], "/bin/mv");
    assert_eq!(launched[3][0], "/bin/mv");
    for (folder, _) in &folders.list {
        assert!(folders.plist(*folder).exists(), "nothing moved");
    }
}

#[test]
fn put_back_binds_from_the_quarantine_listing_and_the_system_ones_ask_for_the_dialog() {
    let data = scratch("putback");
    let dir = quarantine::dir_for(&data, LaunchFolder::UserAgent, now()).unwrap();
    quarantine::create(&dir).unwrap();
    std::fs::write(dir.join("com.old.helper.plist"), b"<plist/>").unwrap();
    let home = LaunchFolder::UserAgent.path().unwrap();
    let original = text(&home.join("com.old.helper.plist"));
    let plan = preview_restore(
        &FixChoice::Plist {
            path: original.clone(),
        },
        &data,
    )
    .unwrap();
    assert!(std::ptr::eq(
        plan.spec,
        LaunchFolder::UserAgent.restore_spec()
    ));
    assert_eq!(
        plan.lines().into_iter().map(|l| l.text).collect::<Vec<_>>(),
        [format!(
            "/bin/mv -n {} {}",
            text(&dir.join("com.old.helper.plist")),
            text(&home)
        )]
    );
    assert!(!plan.wire().needs_password);
    assert!(matches!(
        preview_restore(&FixChoice::None, &data),
        Err(FixError::InvalidChoice)
    ));
    assert!(matches!(
        preview_restore(
            &FixChoice::Plist {
                path: text(&dir.join("com.old.helper.plist"))
            },
            &data
        ),
        Err(FixError::InvalidChoice)
    ));
    assert!(matches!(
        preview_restore(&FixChoice::File { path: original }, &data),
        Err(FixError::InvalidChoice)
    ));
    // A system copy runs through the dialog with its own sentence; the fake moves nothing back.
    let back = LaunchFolder::SystemDaemon.restore_spec();
    let quarantined = dir.join("com.old.helper.plist");
    let plan = Plan::new(
        back,
        Bound {
            quarantined_plist: Some(quarantined.clone()),
            launch_folder: LaunchFolder::SystemDaemon.path(),
            ..Bound::default()
        },
        None,
    );
    let fake = FakeAdmin::new(
        AdminReport {
            items: vec![AdminItemResult::Done],
            error: None,
        },
        None,
    );
    apply_with(&plan, &Arc::new(Running::default()), None, &|_| {}, &fake).unwrap();
    let jobs = fake.seen.lock().unwrap();
    assert_eq!(jobs[0].1, "Talos Labs wants to put a start-up item back.");
    assert_eq!(
        jobs[0].0[0].steps[0].tokens,
        [
            "/bin/mv",
            "-n",
            &text(&quarantined),
            "/Library/LaunchDaemons"
        ]
    );
    assert!(quarantined.exists());
    let _ = std::fs::remove_dir_all(&data);
}

#[test]
fn the_login_item_plan_shows_the_statement_and_an_unbound_name_runs_nothing() {
    let spec = spec_for("TL-MAC-025").unwrap();
    let plan = Plan::new(
        spec,
        Bound {
            login_item: Some("Slack".into()),
            ..Bound::default()
        },
        None,
    );
    let wire = plan.wire();
    assert_eq!(
        wire.lines
            .iter()
            .map(|l| l.text.as_str())
            .collect::<Vec<_>>(),
        [
            "/usr/bin/osascript, stdin: tell application \"System Events\" to delete login item \"Slack\""
        ]
    );
    assert!(!wire.needs_password);
    assert_eq!(wire.recheck, ["loginItems"]);
    assert_eq!(
        plan.bound.commands(&spec.steps[0]),
        [vec!["/usr/bin/osascript".to_owned()]],
        "argv is the program alone: never -e"
    );
    let unbound = Plan::new(spec, Bound::default(), None);
    let fake = FakeAdmin::new(AdminReport::nothing_ran(1, FixError::Cancelled), None);
    let result = apply_with(
        &unbound,
        &Arc::new(Running::default()),
        None,
        &|_| {},
        &fake,
    );
    assert_eq!(result.err(), Some(FixError::InvalidChoice));
    assert!(fake.seen.lock().unwrap().is_empty());
    assert!(matches!(
        super::run::preview("TL-MAC-025", &FixChoice::None),
        Err(FixError::InvalidChoice)
    ));
    assert!(matches!(
        super::run::preview(
            "TL-MAC-025",
            &FixChoice::Plist {
                path: "Slack".into()
            }
        ),
        Err(FixError::InvalidChoice)
    ));
}

#[test]
fn the_stdin_runner_writes_the_script_to_stdin_and_keeps_argv_clean() {
    let running = Running::default();
    let done = privileged::run_user_with_stdin(
        &["/bin/cat".to_owned()],
        "tell me \"x\"",
        Duration::from_secs(5),
        &running,
    )
    .unwrap();
    assert_eq!(done.status, Some(0));
    assert_eq!(done.stdout, "tell me \"x\"");
    let cancelled = Running::default();
    cancelled.cancel();
    assert_eq!(
        privileged::run_user_with_stdin(
            &["/bin/cat".to_owned()],
            "x",
            Duration::from_secs(5),
            &cancelled
        )
        .err(),
        Some(FixError::Cancelled)
    );
    assert!(
        ORPHAN_VARIANTS
            .iter()
            .all(|s| s.steps.iter().all(|step| step.stdin.is_none()))
    );
}
