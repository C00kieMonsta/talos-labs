//! The authorization backend's sequencing, cancel, timeout and classify, with a launcher that
//! spawns unprivileged. Only the two `#[ignore]` probes raise the real dialog.

use std::os::fd::OwnedFd;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use super::FixError;
use super::admin::{
    AdminBackend, AdminItem, AdminItemResult, AdminJob, AdminReport, AdminStep, STATUS_CANCELLED,
    STATUS_TOOL_EXECUTE_FAILURE, classify_status,
};
use super::admin_authorization::{AuthorizationBackend, Launcher, check_step};
use super::plan::Running;

#[derive(Default)]
struct Counts {
    authorizes: AtomicUsize,
    launches: AtomicUsize,
    destroys: AtomicUsize,
}

impl Counts {
    fn get(&self) -> (usize, usize, usize) {
        (
            self.authorizes.load(Ordering::SeqCst),
            self.launches.load(Ordering::SeqCst),
            self.destroys.load(Ordering::SeqCst),
        )
    }
}

/// Spawns the program unprivileged with stdout piped; counts every call and every session drop.
struct UnprivilegedLauncher {
    counts: Arc<Counts>,
    authorize_status: i32,
    authorize_delay: Duration,
    /// Panic on the launch with this 0-based count, to model a crashed worker.
    panic_on_launch: Option<usize>,
    /// Hand back a descriptor whose read fails, to model a broken pipe.
    broken_pipe: bool,
    children: Mutex<Vec<Child>>,
}

struct FakeSession {
    counts: Arc<Counts>,
}

impl Drop for FakeSession {
    fn drop(&mut self) {
        self.counts.destroys.fetch_add(1, Ordering::SeqCst);
    }
}

impl UnprivilegedLauncher {
    fn new(counts: &Arc<Counts>) -> Self {
        UnprivilegedLauncher {
            counts: Arc::clone(counts),
            authorize_status: 0,
            authorize_delay: Duration::ZERO,
            panic_on_launch: None,
            broken_pipe: false,
            children: Mutex::new(Vec::new()),
        }
    }
}

impl Drop for UnprivilegedLauncher {
    fn drop(&mut self) {
        for child in self.children.lock().unwrap().iter_mut() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

impl Launcher for UnprivilegedLauncher {
    type Session = FakeSession;

    fn authorize(&self, _prompt: &str) -> Result<FakeSession, i32> {
        self.counts.authorizes.fetch_add(1, Ordering::SeqCst);
        std::thread::sleep(self.authorize_delay);
        if self.authorize_status != 0 {
            return Err(self.authorize_status);
        }
        Ok(FakeSession {
            counts: Arc::clone(&self.counts),
        })
    }

    fn launch(&self, _s: &FakeSession, program: &str, args: &[String]) -> Result<OwnedFd, i32> {
        let n = self.counts.launches.fetch_add(1, Ordering::SeqCst);
        if self.panic_on_launch == Some(n) {
            panic!("scripted worker crash");
        }
        if self.broken_pipe {
            // The write end of a pipe whose read end is gone: poll says ready, read says EBADF.
            let (reader, writer) = std::io::pipe().map_err(|_| STATUS_TOOL_EXECUTE_FAILURE)?;
            drop(reader);
            return Ok(OwnedFd::from(writer));
        }
        let mut child = Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| STATUS_TOOL_EXECUTE_FAILURE)?;
        let out = child.stdout.take().ok_or(STATUS_TOOL_EXECUTE_FAILURE)?;
        self.children.lock().unwrap().push(child);
        Ok(OwnedFd::from(out))
    }
}

fn step(index: usize, parts: &[&str]) -> AdminStep {
    AdminStep {
        step: index,
        tokens: parts.iter().map(|s| (*s).to_owned()).collect(),
        tolerate_exit: None,
    }
}

fn item(steps: Vec<AdminStep>) -> AdminItem {
    AdminItem { steps }
}

fn run(
    backend: &dyn AdminBackend,
    items: &[AdminItem],
    running: &Arc<Running>,
    dialog: Duration,
    step: Duration,
) -> AdminReport {
    backend.run(
        &AdminJob {
            items,
            prompt: "Talos Labs wants to test.",
            dialog_timeout: dialog,
            step_timeout: step,
        },
        running,
    )
}

const DIALOG: Duration = Duration::from_secs(5);
const STEP: Duration = Duration::from_secs(5);

fn backend(counts: &Arc<Counts>) -> AuthorizationBackend<UnprivilegedLauncher> {
    AuthorizationBackend::with(UnprivilegedLauncher::new(counts))
}

#[test]
fn three_steps_run_in_order_and_two_plans_create_and_destroy_two_sessions() {
    let counts = Arc::new(Counts::default());
    let backend = backend(&counts);
    let running = Arc::new(Running::default());
    let items = [item(vec![
        step(0, &["/bin/echo", "a"]),
        step(1, &["/bin/echo", "b"]),
        step(2, &["/bin/echo", "c"]),
    ])];
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(report.items, [AdminItemResult::Done]);
    assert_eq!(report.error, None);
    assert_eq!(counts.get(), (1, 3, 1));
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(report.items, [AdminItemResult::Done]);
    assert_eq!(
        counts.get(),
        (2, 6, 2),
        "one ref per plan, destroyed each time"
    );
}

#[test]
fn a_failed_launch_names_its_step_and_the_next_item_still_runs() {
    let counts = Arc::new(Counts::default());
    let backend = backend(&counts);
    let running = Arc::new(Running::default());
    let items = [
        item(vec![step(0, &["/bin/echo", "a"])]),
        item(vec![
            step(0, &["/bin/echo", "b"]),
            step(1, &["/nonexistent/talos"]),
            step(2, &["/bin/echo", "never"]),
        ]),
        item(vec![step(0, &["/bin/echo", "c"])]),
    ];
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(
        report.items,
        [
            AdminItemResult::Done,
            AdminItemResult::Failed(Some(1)),
            AdminItemResult::Done
        ]
    );
    assert_eq!(report.error, None);
    assert_eq!(counts.get(), (1, 4, 1), "step 2 of item 1 never launched");
    let empty = [item(Vec::new())];
    let report = run(&backend, &empty, &running, DIALOG, STEP);
    assert_eq!(report.items, [AdminItemResult::Done], "no steps is done");
}

#[test]
fn a_cancel_during_a_step_stops_the_next_launch_and_destroys_the_session() {
    let counts = Arc::new(Counts::default());
    let backend = backend(&counts);
    let running = Arc::new(Running::default());
    let items = [
        item(vec![step(0, &["/bin/echo", "a"])]),
        item(vec![
            step(0, &["/bin/sleep", "1"]),
            step(1, &["/bin/echo", "never"]),
        ]),
        item(vec![step(0, &["/bin/echo", "never"])]),
    ];
    let canceller = {
        let running = Arc::clone(&running);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(300));
            running.cancel();
        })
    };
    let started = Instant::now();
    let report = run(&backend, &items, &running, DIALOG, STEP);
    canceller.join().unwrap();
    assert_eq!(
        report.items,
        [
            AdminItemResult::Done,
            AdminItemResult::NotRun,
            AdminItemResult::NotRun
        ]
    );
    assert_eq!(report.error, Some(FixError::Cancelled));
    assert_eq!(counts.get(), (1, 2, 1));
    assert!(
        started.elapsed() >= Duration::from_millis(900),
        "the running tool's pipe is read to EOF before the cancel takes effect"
    );
    assert!(running.child_pid.lock().unwrap().is_none());
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(report, AdminReport::nothing_ran(3, FixError::Cancelled));
    assert_eq!(counts.get(), (1, 2, 1), "a cancelled run never authorizes");
}

#[test]
fn a_tool_that_holds_its_pipe_fails_its_item_and_the_batch_goes_on() {
    let counts = Arc::new(Counts::default());
    let backend = backend(&counts);
    let running = Arc::new(Running::default());
    let items = [
        item(vec![
            step(0, &["/bin/sleep", "30"]),
            step(1, &["/bin/echo", "never"]),
        ]),
        item(vec![step(0, &["/bin/echo", "b"])]),
    ];
    let report = run(&backend, &items, &running, DIALOG, Duration::from_secs(1));
    assert_eq!(
        report.items,
        [AdminItemResult::Failed(Some(0)), AdminItemResult::Done]
    );
    assert_eq!(report.error, None);
    assert_eq!(counts.get(), (1, 2, 1));
}

#[test]
fn a_pipe_that_errors_fails_its_step_and_the_next_item_still_runs() {
    let counts = Arc::new(Counts::default());
    let mut launcher = UnprivilegedLauncher::new(&counts);
    launcher.broken_pipe = true;
    let backend = AuthorizationBackend::with(launcher);
    let running = Arc::new(Running::default());
    let items = [
        item(vec![
            step(0, &["/bin/echo", "a"]),
            step(1, &["/bin/echo", "never"]),
        ]),
        item(vec![step(0, &["/bin/echo", "b"])]),
    ];
    let started = Instant::now();
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(
        report.items,
        [
            AdminItemResult::Failed(Some(0)),
            AdminItemResult::Failed(Some(0))
        ]
    );
    assert_eq!(report.error, None);
    assert_eq!(counts.get(), (1, 2, 1));
    assert!(
        started.elapsed() < STEP,
        "a read error is not waited out like a held pipe"
    );
}

#[test]
fn no_launch_after_the_credential_clock_and_the_session_is_destroyed() {
    let counts = Arc::new(Counts::default());
    let backend = backend(&counts).with_credential_ttl(Duration::from_millis(500));
    let running = Arc::new(Running::default());
    let items = [
        item(vec![step(0, &["/bin/sleep", "1"])]),
        item(vec![step(0, &["/bin/echo", "never"])]),
        item(vec![step(0, &["/bin/echo", "never"])]),
    ];
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(
        report.items,
        [
            AdminItemResult::Done,
            AdminItemResult::NotRun,
            AdminItemResult::NotRun
        ]
    );
    assert_eq!(report.error, Some(FixError::Timeout));
    assert_eq!(
        counts.get(),
        (1, 1, 1),
        "one launch, then the clock refuses"
    );
    let quick = vec![item(vec![step(0, &["/bin/echo", "a"])]); 2];
    let report = run(&backend, &quick, &running, DIALOG, STEP);
    assert_eq!(report.items, [AdminItemResult::Done; 2], "inside the clock");
    assert_eq!(report.error, None);
}

#[test]
fn a_refused_or_failed_dialog_launches_nothing() {
    let counts = Arc::new(Counts::default());
    let mut launcher = UnprivilegedLauncher::new(&counts);
    launcher.authorize_status = STATUS_CANCELLED;
    let backend = AuthorizationBackend::with(launcher);
    let running = Arc::new(Running::default());
    let items = vec![item(vec![step(0, &["/bin/echo", "a"])]); 2];
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(report, AdminReport::nothing_ran(2, FixError::Cancelled));
    assert_eq!(counts.get(), (1, 0, 0));

    let counts = Arc::new(Counts::default());
    let mut launcher = UnprivilegedLauncher::new(&counts);
    launcher.authorize_status = -60005;
    let backend = AuthorizationBackend::with(launcher);
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(report, AdminReport::nothing_ran(2, FixError::CommandFailed));
    assert_eq!(counts.get(), (1, 0, 0));
}

#[test]
fn an_unanswered_dialog_is_a_timeout_and_a_late_answer_runs_nothing() {
    let counts = Arc::new(Counts::default());
    let mut launcher = UnprivilegedLauncher::new(&counts);
    launcher.authorize_delay = Duration::from_secs(5);
    let backend = AuthorizationBackend::with(launcher);
    let running = Arc::new(Running::default());
    let items = [item(vec![step(0, &["/bin/echo", "a"])])];
    let started = Instant::now();
    let report = run(&backend, &items, &running, Duration::from_secs(1), STEP);
    assert_eq!(report, AdminReport::nothing_ran(1, FixError::Timeout));
    // A second plan while the first dialog is still open is busy and raises no second dialog.
    let report = run(&backend, &items, &running, Duration::from_secs(1), STEP);
    assert_eq!(report, AdminReport::nothing_ran(1, FixError::Busy));
    assert!(
        started.elapsed() < Duration::from_secs(4),
        "both reports came back while the dialog was still open"
    );
    assert_eq!(counts.get(), (1, 0, 0), "the worker is still in authorize");
    backend.join_worker();
    assert_eq!(
        counts.get(),
        (1, 0, 1),
        "answered late: nothing launched, ref destroyed"
    );
    // The fake still takes 5 s to answer, so give this dialog a budget past it.
    let report = run(&backend, &items, &running, Duration::from_secs(20), STEP);
    assert_eq!(report.items, [AdminItemResult::Done], "free again");
}

#[test]
fn a_crashed_worker_is_command_failed_and_still_destroys_the_session() {
    let counts = Arc::new(Counts::default());
    let mut launcher = UnprivilegedLauncher::new(&counts);
    launcher.panic_on_launch = Some(1);
    let backend = AuthorizationBackend::with(launcher);
    let running = Arc::new(Running::default());
    let items = [
        item(vec![step(0, &["/bin/echo", "a"])]),
        item(vec![step(0, &["/bin/echo", "b"])]),
        item(vec![step(0, &["/bin/echo", "c"])]),
    ];
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(
        report.items,
        [
            AdminItemResult::Done,
            AdminItemResult::NotRun,
            AdminItemResult::NotRun
        ]
    );
    assert_eq!(report.error, Some(FixError::CommandFailed));
    assert_eq!(counts.get(), (1, 2, 1));
}

#[test]
fn classify_status_table() {
    assert_eq!(classify_status(0), Ok(()));
    assert_eq!(classify_status(-60006), Err(FixError::Cancelled));
    for other in [-60005, -60007, -60031, -60032, 1, -1] {
        assert_eq!(
            classify_status(other),
            Err(FixError::CommandFailed),
            "{other}"
        );
    }
}

#[test]
fn only_catalogue_programs_with_clean_argv_may_launch() {
    let ok =
        |p: &str, a: &[&str]| check_step(p, &a.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>());
    assert_eq!(ok("/bin/launchctl", &["bootout", "system/x"]), Ok(()));
    assert_eq!(
        ok("/usr/libexec/ApplicationFirewall/socketfilterfw", &[]),
        Ok(())
    );
    for bin in super::catalog::FixBin::ALL {
        assert_eq!(ok(bin.path(), &[]), Ok(()), "{}", bin.path());
    }
    assert_eq!(ok("/bin/sh", &["-c", "true"]), Err(-60031));
    assert_eq!(ok("/usr/bin/osascript", &[]), Err(-60031));
    assert_eq!(ok("/usr/bin/true", &[]), Err(-60031));
    assert_eq!(ok("", &[]), Err(-60031));
    assert_eq!(ok("/bin/launchctl", &["a\0b"]), Err(-60031));
}

/// The section 5 probe: raises the real dialog once and runs a read-only catalogue query as root.
/// `cargo test -p talos-desktop probe_real_dialog -- --ignored --nocapture`
#[test]
#[ignore]
fn probe_real_dialog() {
    let backend = super::admin_authorization::Authorization::new();
    let running = Arc::new(Running::default());
    let items = [item(vec![step(
        0,
        &[
            "/usr/libexec/ApplicationFirewall/socketfilterfw",
            "--getglobalstate",
        ],
    )])];
    let report = run(
        &backend,
        &items,
        &running,
        super::privileged::ADMIN_TIMEOUT,
        super::privileged::STEP_TIMEOUT,
    );
    println!("probe_real_dialog: {report:?}");
    assert_eq!(report.error, None);
    assert_eq!(report.items, [AdminItemResult::Done]);
}

/// Records which environment variable names the macOS 27 trampoline passes to the root tool.
/// Test-only: the product never launches `/usr/bin/env` and never reads a tool's pipe.
/// `cargo test -p talos-desktop probe_root_environment -- --ignored --nocapture`
#[test]
#[ignore]
fn probe_root_environment() {
    use security_framework::authorization::{Authorization, AuthorizationItemSetBuilder, Flags};
    use std::io::Read;
    let rights = AuthorizationItemSetBuilder::new()
        .add_right("system.privilege.admin")
        .unwrap()
        .build();
    let auth = Authorization::new(
        Some(rights),
        None,
        Flags::INTERACTION_ALLOWED | Flags::EXTEND_RIGHTS,
    )
    .unwrap();
    let mut pipe = auth
        .execute_with_privileges_piped("/usr/bin/env", Vec::<String>::new(), Flags::DEFAULTS)
        .unwrap();
    let mut text = String::new();
    let _ = pipe.read_to_string(&mut text);
    let names: Vec<&str> = text.lines().filter_map(|l| l.split('=').next()).collect();
    println!(
        "probe_root_environment: {} variables: {names:?}",
        names.len()
    );
    auth.destroy_rights();
}
