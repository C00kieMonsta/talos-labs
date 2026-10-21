use super::FixError;
use super::plan::Running;
use super::privileged::run_user;

const ADVERSARIAL: [&str; 9] = [
    "it's",
    "say \"hi\"",
    "back\\slash",
    "$(whoami)",
    "`id`",
    "two words",
    "a;b",
    "'\"\\$(`x`)' ;",
    "--flag=value",
];

#[test]
fn run_user_reports_exit_status_and_never_uses_a_shell() {
    let running = Running::default();
    let tokens: Vec<String> = ["/bin/echo", "$(whoami)", "a;b"]
        .iter()
        .map(|s| (*s).to_owned())
        .collect();
    let done = run_user(&tokens, &running).unwrap();
    assert_eq!(done.status, Some(0));
    assert_eq!(done.stdout, "$(whoami) a;b\n");
    let failed = run_user(&["/usr/bin/false".to_owned()], &running).unwrap();
    assert_eq!(failed.status, Some(1));
    assert_eq!(
        run_user(&["/nonexistent/talos".to_owned()], &running).err(),
        Some(FixError::CommandFailed)
    );
}

#[test]
fn every_adversarial_token_reaches_the_program_as_one_literal_argument() {
    let running = Running::default();
    for token in ADVERSARIAL {
        let done = run_user(
            &[
                "/usr/bin/printf".to_owned(),
                "%s".to_owned(),
                token.to_owned(),
            ],
            &running,
        )
        .unwrap();
        assert_eq!(done.status, Some(0), "{token}");
        assert_eq!(done.stdout, token, "{token}");
    }
}

#[test]
fn a_cancelled_run_spawns_nothing() {
    let running = Running::default();
    running.cancel();
    assert_eq!(
        run_user(&["/usr/bin/true".to_owned()], &running).err(),
        Some(FixError::Cancelled)
    );
    assert_eq!(
        run_user(&[], &Running::default()).err(),
        Some(FixError::CommandFailed)
    );
}
