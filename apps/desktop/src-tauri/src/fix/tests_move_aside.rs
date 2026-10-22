//! The watch's move aside and put back without touching the Mac: temp folders stand in for
//! `~/Library/LaunchAgents` and app data. Nothing here runs launchctl; the runs below are
//! `/bin/mv -n` between temp folders only.

use std::cell::Cell;
use std::os::unix::fs::{MetadataExt, symlink};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use chrono::{DateTime, Utc};

use super::catalog::{Arg, Choice, FixBin, FixSpec, Reversible, Secret, Step, watch_spec_for};
use super::moved_aside;
use super::plan::{Bound, Plan, Running, gui_domain};
use super::run::{WatchInputs, apply, bind_move_aside, bind_put_back, preview_watch};
use super::{FixChoice, FixError, FixOutcome};
use crate::state::SectionKey;

fn scratch(name: &str) -> PathBuf {
    let dir =
        std::env::temp_dir().join(format!("talos-move-aside-{name}-{}", super::plan::new_id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir.canonicalize().unwrap()
}

fn now() -> DateTime<Utc> {
    DateTime::parse_from_rfc3339("2026-10-22T09:15:00.250Z")
        .unwrap()
        .with_timezone(&Utc)
}

fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// A temp LaunchAgents folder with one plist the person owns, and a data folder beside it.
struct Home {
    root: PathBuf,
    agents: PathBuf,
    plist: PathBuf,
    data: PathBuf,
}

impl Home {
    fn new(name: &str) -> Self {
        let root = scratch(name);
        let agents = root.join("LaunchAgents");
        std::fs::create_dir_all(&agents).unwrap();
        let plist = agents.join("com.example.helper.plist");
        std::fs::write(&plist, b"<plist/>").unwrap();
        Home {
            data: root.join("data"),
            agents,
            plist,
            root,
        }
    }

    fn bind(&self) -> Result<Bound, FixError> {
        let listed = text(&self.plist);
        bind_move_aside(
            &listed,
            std::slice::from_ref(&listed),
            || vec![listed.clone()],
            &self.agents,
            &self.data,
            now(),
        )
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

/// The move aside without its launchctl step, so a test can run the move itself.
static MOVE_ONLY: FixSpec = FixSpec {
    rule: "TL-TEST-MOVE",
    steps: &[Step {
        bin: FixBin::Mv,
        args: &[Arg::Lit("-n"), Arg::PlistPath, Arg::MovedAsideDir],
        tolerate_exit: None,
        per_key: false,
        stdin: None,
    }],
    choice: Choice::Plist,
    secret: Secret::None,
    reversible: Reversible::No,
    recheck: &[SectionKey::Persistence],
    previous: None,
    expect: "",
};

fn run(plan: &Plan) -> Result<FixOutcome, FixError> {
    apply(plan, &Arc::new(Running::default()), None, &|_| {})
}

#[test]
fn the_move_binds_a_flagged_plist_and_names_its_folder_without_making_it() {
    let home = Home::new("bind");
    let bound = home.bind().unwrap();
    assert_eq!(bound.plist_path.as_ref(), Some(&home.plist));
    assert_eq!(bound.gui_domain.as_deref(), Some(gui_domain().as_str()));
    let dir = bound.moved_aside_dir.clone().unwrap();
    assert_eq!(dir.parent(), Some(home.data.join("quarantine").as_path()));
    assert_eq!(
        dir.file_name().unwrap().to_string_lossy(),
        "20261022T091500250Z-user_agent"
    );
    assert!(!home.data.exists(), "preview makes nothing");
    let spec = watch_spec_for("watch.move_aside_user_agent").unwrap();
    let plan = Plan::new(spec, bound, None);
    let lines: Vec<String> = plan.lines().into_iter().map(|l| l.text).collect();
    assert_eq!(
        lines,
        [
            format!(
                "/bin/launchctl bootout {} {}",
                gui_domain(),
                text(&home.plist)
            ),
            format!("/bin/mv -n {} {}", text(&home.plist), text(&dir)),
        ]
    );
    let wire = plan.wire();
    assert_eq!(wire.rule_id, "watch.move_aside_user_agent");
    assert_eq!(wire.recheck, ["persistence"]);
    assert_eq!(wire.reversible, Some("Put it back in Settings"));
}

#[test]
fn the_move_refuses_what_the_watch_did_not_flag_or_another_folder_holds() {
    let home = Home::new("refuse");
    let listed = text(&home.plist);
    let scanned = Cell::new(false);
    assert_eq!(
        bind_move_aside(
            &listed,
            &[],
            || {
                scanned.set(true);
                vec![listed.clone()]
            },
            &home.agents,
            &home.data,
            now()
        )
        .err(),
        Some(FixError::InvalidChoice),
        "no Details row, as when the watch is off or unlicensed"
    );
    assert!(!scanned.get(), "an unflagged path never starts a scan");
    assert_eq!(
        bind_move_aside(
            &listed,
            std::slice::from_ref(&listed),
            Vec::new,
            &home.agents,
            &home.data,
            now()
        )
        .err(),
        Some(FixError::InvalidChoice),
        "flagged but gone from the fresh listing"
    );
    // A folder standing in for /Library/LaunchAgents: listed and flagged, but not the person's folder.
    let system = home.root.join("SystemLaunchAgents");
    std::fs::create_dir_all(&system).unwrap();
    let other = system.join("com.example.system.plist");
    std::fs::write(&other, b"<plist/>").unwrap();
    let other_text = text(&other);
    assert_eq!(
        bind_move_aside(
            &other_text,
            std::slice::from_ref(&other_text),
            || vec![other_text.clone()],
            &home.agents,
            &home.data,
            now()
        )
        .err(),
        Some(FixError::InvalidChoice),
        "only ~/Library/LaunchAgents"
    );
    let link = home.agents.join("link.plist");
    symlink(&home.plist, &link).unwrap();
    let link_text = text(&link);
    assert_eq!(
        bind_move_aside(
            &link_text,
            std::slice::from_ref(&link_text),
            || vec![link_text.clone()],
            &home.agents,
            &home.data,
            now()
        )
        .err(),
        Some(FixError::InvalidChoice),
        "a link"
    );
    // A root-owned file is the only one a test can rely on: /etc/hosts stands in for it.
    let hosts = "/private/etc/hosts";
    assert_eq!(std::fs::symlink_metadata(hosts).unwrap().uid(), 0);
    assert_eq!(
        bind_move_aside(
            hosts,
            &[hosts.to_owned()],
            || vec![hosts.to_owned()],
            Path::new("/private/etc"),
            &home.data,
            now()
        )
        .err(),
        Some(FixError::InvalidChoice),
        "a file the person does not own"
    );
    assert!(!home.data.exists());
}

#[test]
fn the_watch_preview_refuses_the_move_and_put_back_without_their_inputs() {
    let plist = FixChoice::Plist {
        path: "/Users/nobody/Library/LaunchAgents/com.example.helper.plist".into(),
    };
    for action in ["watch.move_aside_user_agent", "watch.put_back_user_agent"] {
        assert!(
            matches!(
                preview_watch(action, &plist, &WatchInputs::default()),
                Err(FixError::InvalidChoice)
            ),
            "{action}: no Details and no app data"
        );
        for choice in [
            FixChoice::None,
            FixChoice::File {
                path: "/tmp/x".into(),
            },
        ] {
            assert!(
                matches!(
                    preview_watch(action, &choice, &WatchInputs::default()),
                    Err(FixError::InvalidChoice)
                ),
                "{action}: {choice:?}"
            );
        }
    }
    let data = scratch("preview-data");
    let flagged = WatchInputs {
        flagged: Vec::new(),
        data: Some(data.clone()),
    };
    assert!(matches!(
        preview_watch("watch.move_aside_user_agent", &plist, &flagged),
        Err(FixError::InvalidChoice)
    ));
    assert!(
        matches!(
            preview_watch("watch.put_back_user_agent", &plist, &flagged),
            Err(FixError::InvalidChoice)
        ),
        "an empty moved-aside listing"
    );
    assert!(!data.join("quarantine").exists());
    let _ = std::fs::remove_dir_all(&data);
}

#[test]
fn a_move_makes_its_folder_moves_the_plist_and_checks_the_outcome() {
    let home = Home::new("move");
    let bound = home.bind().unwrap();
    let dir = bound.moved_aside_dir.clone().unwrap();
    let outcome = run(&Plan::new(&MOVE_ONLY, bound, None)).unwrap();
    assert_eq!(outcome, FixOutcome::ok());
    assert!(!home.plist.exists(), "gone from LaunchAgents");
    let moved = dir.join("com.example.helper.plist");
    assert_eq!(std::fs::read(&moved).unwrap(), b"<plist/>");
    assert_eq!(
        std::fs::symlink_metadata(&dir).unwrap().mode() & 0o777,
        0o700
    );
    let entries = moved_aside::list(&home.data);
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].file, moved);
    assert_eq!(entries[0].original(&home.agents), home.plist);
}

#[test]
fn a_folder_that_exists_already_stops_the_move_before_anything_runs() {
    let home = Home::new("exists");
    let bound = home.bind().unwrap();
    let dir = bound.moved_aside_dir.clone().unwrap();
    moved_aside::create(&dir).unwrap();
    assert_eq!(
        run(&Plan::new(&MOVE_ONLY, bound, None)).err(),
        Some(FixError::PreconditionChanged)
    );
    assert!(home.plist.exists(), "nothing moved");
}

#[test]
fn a_failed_or_cancelled_move_leaves_no_empty_folder() {
    let home = Home::new("fail");
    let bound = home.bind().unwrap();
    let dir = bound.moved_aside_dir.clone().unwrap();
    std::fs::remove_file(&home.plist).unwrap();
    assert_eq!(
        run(&Plan::new(&MOVE_ONLY, bound.clone(), None)).unwrap(),
        FixOutcome::failed(FixError::CommandFailed, Some(0)),
        "mv finds no source"
    );
    assert!(!dir.exists(), "the empty folder is dropped");
    std::fs::write(&home.plist, b"<plist/>").unwrap();
    let running = Arc::new(Running::default());
    running.cancel();
    assert_eq!(
        apply(&Plan::new(&MOVE_ONLY, bound, None), &running, None, &|_| {}).unwrap(),
        FixOutcome::failed(FixError::Cancelled, Some(0))
    );
    assert!(!dir.exists(), "a cancel makes no folder");
    assert!(home.plist.exists());
}

/// A moved copy in its own folder, as a move aside leaves it.
fn moved_copy(home: &Home) -> PathBuf {
    let dir = moved_aside::dir_for(&home.data, now()).unwrap();
    moved_aside::create(&dir).unwrap();
    let copy = dir.join("com.example.helper.plist");
    std::fs::rename(&home.plist, &copy).unwrap();
    copy
}

#[test]
fn put_back_moves_the_copy_home_and_drops_its_empty_folder() {
    let home = Home::new("back");
    let copy = moved_copy(&home);
    let bound = bind_put_back(
        &text(&home.plist),
        &moved_aside::list(&home.data),
        &home.agents,
    )
    .unwrap();
    assert_eq!(bound.moved_plist.as_ref(), Some(&copy));
    assert_eq!(bound.user_agents.as_ref(), Some(&home.agents));
    let spec = watch_spec_for("watch.put_back_user_agent").unwrap();
    let plan = Plan::new(spec, bound, None);
    assert_eq!(
        plan.lines().into_iter().map(|l| l.text).collect::<Vec<_>>(),
        [format!("/bin/mv -n {} {}", text(&copy), text(&home.agents))]
    );
    assert_eq!(plan.wire().reversible, None);
    assert_eq!(run(&plan).unwrap(), FixOutcome::ok());
    assert_eq!(std::fs::read(&home.plist).unwrap(), b"<plist/>");
    assert!(!copy.exists());
    assert!(!copy.parent().unwrap().exists(), "the empty folder goes");
    assert!(home.data.join("quarantine").exists(), "the root stays");
    assert!(moved_aside::list(&home.data).is_empty());
}

#[test]
fn put_back_onto_a_file_that_came_back_clobbers_nothing_and_fails() {
    let home = Home::new("clobber");
    let copy = moved_copy(&home);
    let bound = bind_put_back(
        &text(&home.plist),
        &moved_aside::list(&home.data),
        &home.agents,
    )
    .unwrap();
    // Something new sits at the original path between preview and apply.
    std::fs::write(&home.plist, b"new").unwrap();
    let spec = watch_spec_for("watch.put_back_user_agent").unwrap();
    assert_eq!(
        run(&Plan::new(spec, bound, None)).unwrap(),
        FixOutcome::failed(FixError::CommandFailed, Some(0))
    );
    assert_eq!(std::fs::read(&home.plist).unwrap(), b"new", "mv -n kept it");
    assert_eq!(std::fs::read(&copy).unwrap(), b"<plist/>", "the copy stays");
    assert_eq!(moved_aside::list(&home.data).len(), 1);
}
