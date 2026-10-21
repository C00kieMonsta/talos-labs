//! 025 without touching the Mac: the login-item plan and the stdin runner. Nothing here talks to System Events.

use std::sync::Arc;
use std::time::Duration;

use super::catalog::spec_for;
use super::plan::{Bound, Plan, Running};
use super::run::apply;
use super::{FixChoice, FixError, privileged};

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
    let seen = std::sync::Mutex::new(0);
    let result = apply(&unbound, &Arc::new(Running::default()), None, &|_| {
        *seen.lock().unwrap() += 1
    });
    assert_eq!(result.err(), Some(FixError::InvalidChoice));
    assert_eq!(*seen.lock().unwrap(), 0, "nothing ran");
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
}
