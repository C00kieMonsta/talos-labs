//! The authorization backend's sequencing, session reuse, cancel, timeout and classify, with a
//! launcher that spawns unprivileged. Only the two `#[ignore]` probes raise the real dialog.

use std::collections::HashMap;
use std::os::fd::{AsFd, OwnedFd};
use std::os::unix::net::UnixStream;
use std::os::unix::process::ExitStatusExt;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use super::FixError;
use super::admin::{
    AdminBackend, AdminItem, AdminItemResult, AdminJob, AdminReport, AdminStep, STATUS_CANCELLED,
    STATUS_DENIED, STATUS_INVALID_REF, STATUS_TOOL_EXECUTE_FAILURE, classify_status,
};
use super::admin_authorization::{
    AuthorizationBackend, Exit, FEED_BUDGET, Held, Launched, Launcher, SecurityLauncher,
    check_stdin, check_step, close_write, feed, reap, spawn_tracked,
};
use super::plan::Running;

#[derive(Default)]
struct Counts {
    authorizes: AtomicUsize,
    launches: AtomicUsize,
    destroys: AtomicUsize,
    waits: AtomicUsize,
}

impl Counts {
    fn get(&self) -> (usize, usize, usize) {
        (
            self.authorizes.load(Ordering::SeqCst),
            self.launches.load(Ordering::SeqCst),
            self.destroys.load(Ordering::SeqCst),
        )
    }

    fn waits(&self) -> usize {
        self.waits.load(Ordering::SeqCst)
    }
}

/// What the fake reports for one launch; an unscripted launch waits on its real child.
#[derive(Clone, Copy)]
enum Script {
    /// `launch` names no pid, so the worker has nothing to wait on.
    UnknownPid,
    /// `wait` answers this instead of asking the child.
    Status(Exit),
    /// `launch` returns this status instead of spawning.
    Refused(i32),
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
    /// A step with stdin gets a socket whose peer is already gone, to model a tool that left early.
    closed_peer: bool,
    /// Scripts by 0-based launch count.
    scripts: Mutex<HashMap<usize, Script>>,
    /// Scripted statuses by the pid `launch` handed out.
    statuses: Mutex<HashMap<libc::pid_t, Exit>>,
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
            closed_peer: false,
            scripts: Mutex::new(HashMap::new()),
            statuses: Mutex::new(HashMap::new()),
            children: Mutex::new(Vec::new()),
        }
    }
}

impl UnprivilegedLauncher {
    /// Apple's layout: one end of a socketpair is the tool's fd 0 and fd 1; the bytes go through `feed`.
    fn launch_on_socket(
        &self,
        program: &str,
        args: &[String],
        bytes: &[u8],
    ) -> Result<Launched, i32> {
        let (ours, theirs) = UnixStream::pair().map_err(|_| STATUS_TOOL_EXECUTE_FAILURE)?;
        if self.closed_peer {
            drop(theirs);
            let fed = feed(ours.as_fd(), bytes, FEED_BUDGET);
            close_write(ours.as_fd());
            return Ok(Launched {
                pipe: OwnedFd::from(ours),
                pid: None,
                fed,
            });
        }
        let out = theirs
            .try_clone()
            .map_err(|_| STATUS_TOOL_EXECUTE_FAILURE)?;
        let child = Command::new(program)
            .args(args)
            .stdin(Stdio::from(OwnedFd::from(theirs)))
            .stdout(Stdio::from(OwnedFd::from(out)))
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| STATUS_TOOL_EXECUTE_FAILURE)?;
        let pid = child.id() as libc::pid_t;
        self.children.lock().unwrap().push(child);
        let fed = feed(ours.as_fd(), bytes, FEED_BUDGET);
        close_write(ours.as_fd());
        Ok(Launched {
            pipe: OwnedFd::from(ours),
            pid: Some(pid),
            fed,
        })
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

    fn launch(
        &self,
        _s: &FakeSession,
        program: &str,
        args: &[String],
        stdin: Option<&[u8]>,
    ) -> Result<Launched, i32> {
        let n = self.counts.launches.fetch_add(1, Ordering::SeqCst);
        if self.panic_on_launch == Some(n) {
            panic!("scripted worker crash");
        }
        let script = self.scripts.lock().unwrap().remove(&n);
        if let Some(Script::Refused(status)) = script {
            return Err(status);
        }
        if self.broken_pipe {
            // The write end of a pipe whose read end is gone: poll says ready, read says EBADF.
            let (reader, writer) = std::io::pipe().map_err(|_| STATUS_TOOL_EXECUTE_FAILURE)?;
            drop(reader);
            return Ok(Launched {
                pipe: OwnedFd::from(writer),
                pid: None,
                fed: true,
            });
        }
        if let Some(bytes) = stdin {
            return self.launch_on_socket(program, args, bytes);
        }
        let mut child = Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| STATUS_TOOL_EXECUTE_FAILURE)?;
        let out = child.stdout.take().ok_or(STATUS_TOOL_EXECUTE_FAILURE)?;
        let pid = child.id() as libc::pid_t;
        self.children.lock().unwrap().push(child);
        let pid = match script {
            Some(Script::UnknownPid) => None,
            Some(Script::Status(exit)) => {
                self.statuses.lock().unwrap().insert(pid, exit);
                Some(pid)
            }
            Some(Script::Refused(_)) | None => Some(pid),
        };
        Ok(Launched {
            pipe: OwnedFd::from(out),
            pid,
            fed: true,
        })
    }

    fn wait(&self, pid: libc::pid_t, budget: Duration) -> Exit {
        self.counts.waits.fetch_add(1, Ordering::SeqCst);
        if let Some(exit) = self.statuses.lock().unwrap().remove(&pid) {
            return exit;
        }
        // The real child, through std's own bookkeeping so the drop above stays safe.
        let deadline = Instant::now() + budget;
        loop {
            let mut children = self.children.lock().unwrap();
            let Some(child) = children.iter_mut().find(|c| c.id() as libc::pid_t == pid) else {
                return Exit::Unknown;
            };
            match child.try_wait() {
                Ok(Some(status)) => {
                    return match (status.code(), status.signal()) {
                        (Some(code), _) => Exit::Code(code),
                        (None, Some(signal)) => Exit::Signal(signal),
                        (None, None) => Exit::Unknown,
                    };
                }
                Ok(None) if Instant::now() < deadline => {}
                Ok(None) => return Exit::Pending,
                Err(_) => return Exit::Unknown,
            }
            drop(children);
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

fn step(index: usize, parts: &[&str]) -> AdminStep {
    AdminStep {
        step: index,
        tokens: parts.iter().map(|s| (*s).to_owned()).collect(),
        tolerate_exit: None,
        stdin: None,
    }
}

fn tolerant(index: usize, parts: &[&str], code: i32) -> AdminStep {
    AdminStep {
        tolerate_exit: Some(code),
        ..step(index, parts)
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

/// A backend whose launches with these 0-based counts follow the script.
fn scripted(
    counts: &Arc<Counts>,
    scripts: &[(usize, Script)],
) -> AuthorizationBackend<UnprivilegedLauncher> {
    let launcher = UnprivilegedLauncher::new(counts);
    launcher
        .scripts
        .lock()
        .unwrap()
        .extend(scripts.iter().copied());
    AuthorizationBackend::with(launcher)
}

#[test]
fn three_steps_run_in_order_and_two_plans_and_a_single_fix_share_one_session() {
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
    assert_eq!(counts.get(), (1, 3, 0), "one ask, the session kept");
    let batch = [
        item(vec![step(0, &["/bin/echo", "d"])]),
        item(vec![step(0, &["/bin/echo", "e"])]),
    ];
    let report = run(&backend, &batch, &running, DIALOG, STEP);
    assert_eq!(report.items, [AdminItemResult::Done; 2]);
    assert_eq!(report.error, None);
    let single = [item(vec![step(0, &["/bin/echo", "f"])])];
    let report = run(&backend, &single, &running, DIALOG, STEP);
    assert_eq!(report.items, [AdminItemResult::Done]);
    assert_eq!(
        counts.get(),
        (1, 6, 0),
        "two plans and a single fix on one ask"
    );
    backend.end_session();
    assert_eq!(
        counts.get(),
        (1, 6, 1),
        "the exit path destroys the session"
    );
    let report = run(&backend, &single, &running, DIALOG, STEP);
    assert_eq!(report.items, [AdminItemResult::Done]);
    assert_eq!(counts.get(), (2, 7, 1), "the next action asks again");
    backend.end_session();
    backend.end_session();
    assert_eq!(counts.get(), (2, 7, 2), "ending twice destroys once");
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
            AdminItemResult::Failed(Some(1), Exit::Unknown),
            AdminItemResult::Done
        ]
    );
    assert_eq!(report.error, None);
    assert_eq!(counts.get(), (1, 4, 0), "step 2 of item 1 never launched");
    let empty = [item(Vec::new())];
    let report = run(&backend, &empty, &running, DIALOG, STEP);
    assert_eq!(report.items, [AdminItemResult::Done], "no steps is done");
}

#[test]
fn a_cancel_during_a_step_stops_the_next_launch_and_keeps_the_session() {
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
    assert_eq!(counts.get(), (1, 2, 0), "a cancel is not a destroy point");
    assert!(
        started.elapsed() >= Duration::from_millis(900),
        "the running tool's pipe is read to EOF before the cancel takes effect"
    );
    assert!(running.child_pid.lock().unwrap().is_none());
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(report, AdminReport::nothing_ran(3, FixError::Cancelled));
    assert_eq!(counts.get(), (1, 2, 0), "a cancelled run never authorizes");
}

#[test]
fn a_cancel_during_the_second_plans_step_wait_keeps_the_session_for_the_third() {
    let counts = Arc::new(Counts::default());
    let backend = backend(&counts);
    let first = [item(vec![step(0, &["/bin/echo", "a"])])];
    let report = run(
        &backend,
        &first,
        &Arc::new(Running::default()),
        DIALOG,
        STEP,
    );
    assert_eq!(report.items, [AdminItemResult::Done]);
    assert_eq!(counts.get(), (1, 1, 0));
    let running = Arc::new(Running::default());
    let items = [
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
    assert_eq!(report.items, [AdminItemResult::NotRun; 2]);
    assert_eq!(report.error, Some(FixError::Cancelled));
    assert_eq!(
        counts.get(),
        (1, 2, 0),
        "no dialog for the second plan, and its cancel keeps the session"
    );
    assert!(
        started.elapsed() >= Duration::from_millis(900),
        "the running tool's pipe is read to EOF before the cancel takes effect"
    );
    let report = run(
        &backend,
        &first,
        &Arc::new(Running::default()),
        DIALOG,
        STEP,
    );
    assert_eq!(report.items, [AdminItemResult::Done]);
    assert_eq!(counts.get(), (1, 3, 0), "the third plan reuses it too");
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
        [
            AdminItemResult::Failed(Some(0), Exit::Pending),
            AdminItemResult::Done
        ],
        "a held pipe leaves the child running"
    );
    assert_eq!(report.error, None);
    assert_eq!(counts.get(), (1, 2, 0));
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
            AdminItemResult::Failed(Some(0), Exit::Unknown),
            AdminItemResult::Failed(Some(0), Exit::Unknown)
        ]
    );
    assert_eq!(report.error, None);
    assert_eq!(counts.get(), (1, 2, 0));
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
        "one launch, then the clock refuses and drops the session"
    );
    let quick = vec![item(vec![step(0, &["/bin/echo", "a"])]); 2];
    let report = run(&backend, &quick, &running, DIALOG, STEP);
    assert_eq!(report.items, [AdminItemResult::Done; 2], "inside the clock");
    assert_eq!(report.error, None);
    assert_eq!(
        counts.get(),
        (2, 3, 1),
        "a fresh ask after the dropped session"
    );
}

#[test]
fn a_plan_past_the_credential_clock_asks_again() {
    let counts = Arc::new(Counts::default());
    let backend = backend(&counts)
        .with_credential_ttl(Duration::from_secs(1))
        .with_budgets(Duration::from_millis(100), Duration::from_millis(20));
    let running = Arc::new(Running::default());
    let items = [item(vec![step(0, &["/bin/echo", "a"])])];
    // One step at 200 ms needs 320 ms of clock.
    let step_timeout = Duration::from_millis(200);
    let report = run(&backend, &items, &running, DIALOG, step_timeout);
    assert_eq!(report.items, [AdminItemResult::Done]);
    assert_eq!(counts.get(), (1, 1, 0));
    let report = run(&backend, &items, &running, DIALOG, step_timeout);
    assert_eq!(report.items, [AdminItemResult::Done]);
    assert_eq!(counts.get(), (1, 2, 0), "inside the clock, no ask");
    std::thread::sleep(Duration::from_millis(1100));
    let report = run(&backend, &items, &running, DIALOG, step_timeout);
    assert_eq!(report.items, [AdminItemResult::Done]);
    assert_eq!(report.error, None);
    assert_eq!(
        counts.get(),
        (2, 3, 1),
        "past the clock: the stale session is destroyed, then macOS is asked again"
    );
}

#[test]
fn a_job_with_less_clock_left_than_its_budget_asks_again_before_launching() {
    let counts = Arc::new(Counts::default());
    let backend = backend(&counts)
        .with_credential_ttl(Duration::from_secs(1))
        .with_budgets(Duration::from_millis(100), Duration::from_millis(20));
    let running = Arc::new(Running::default());
    // One step at 200 ms needs 320 ms of clock; three need 980 ms.
    let step_timeout = Duration::from_millis(200);
    let short = [item(vec![step(0, &["/bin/echo", "a"])])];
    let long = [item(vec![
        step(0, &["/bin/echo", "b"]),
        step(1, &["/bin/echo", "c"]),
        step(2, &["/bin/echo", "d"]),
    ])];
    let report = run(&backend, &short, &running, DIALOG, step_timeout);
    assert_eq!(report.items, [AdminItemResult::Done]);
    assert_eq!(counts.get(), (1, 1, 0));
    std::thread::sleep(Duration::from_millis(300));
    let report = run(&backend, &short, &running, DIALOG, step_timeout);
    assert_eq!(report.items, [AdminItemResult::Done]);
    assert_eq!(counts.get(), (1, 2, 0), "about 680 ms left covers one step");
    let report = run(&backend, &long, &running, DIALOG, step_timeout);
    assert_eq!(report.items, [AdminItemResult::Done]);
    assert_eq!(report.error, None);
    assert_eq!(
        counts.get(),
        (2, 5, 1),
        "not enough for three: the session is dropped and macOS asked before the first launch"
    );
    let report = run(&backend, &short, &running, DIALOG, step_timeout);
    assert_eq!(report.items, [AdminItemResult::Done]);
    assert_eq!(counts.get(), (2, 6, 1), "the fresh session is reused");
    std::thread::sleep(Duration::from_millis(750));
    let report = run(&backend, &short, &running, DIALOG, step_timeout);
    assert_eq!(report.items, [AdminItemResult::Done]);
    assert_eq!(
        counts.get(),
        (3, 7, 2),
        "near the end of the clock even one step asks again"
    );
}

#[test]
fn a_launch_macos_refuses_drops_the_session_and_the_next_plan_asks_again() {
    let counts = Arc::new(Counts::default());
    let backend = scripted(
        &counts,
        &[
            (1, Script::Refused(STATUS_DENIED)),
            (4, Script::Refused(STATUS_CANCELLED)),
            (7, Script::Refused(STATUS_INVALID_REF)),
            (9, Script::Refused(STATUS_TOOL_EXECUTE_FAILURE)),
        ],
    );
    let running = Arc::new(Running::default());
    let one = [item(vec![step(0, &["/bin/echo", "a"])])];
    let two = [
        item(vec![step(0, &["/bin/echo", "b"])]),
        item(vec![step(0, &["/bin/echo", "c"])]),
    ];
    let report = run(&backend, &one, &running, DIALOG, STEP);
    assert_eq!(report.items, [AdminItemResult::Done]);
    assert_eq!(counts.get(), (1, 1, 0));
    // Launch 1 is denied: the item fails with its step, the job stops, the session is gone.
    let report = run(&backend, &two, &running, DIALOG, STEP);
    assert_eq!(
        report.items,
        [
            AdminItemResult::Failed(Some(0), Exit::Unknown),
            AdminItemResult::NotRun
        ]
    );
    assert_eq!(report.error, Some(FixError::CommandFailed));
    assert_eq!(counts.get(), (1, 2, 1));
    // Launches 2 and 3 run on a fresh ask.
    let report = run(&backend, &two, &running, DIALOG, STEP);
    assert_eq!(report.items, [AdminItemResult::Done; 2]);
    assert_eq!(report.error, None);
    assert_eq!(counts.get(), (2, 4, 1));
    // Launch 4: the person closed a dialog macOS raised on its own.
    let report = run(&backend, &two, &running, DIALOG, STEP);
    assert_eq!(report, AdminReport::nothing_ran(2, FixError::Cancelled));
    assert_eq!(counts.get(), (2, 5, 2));
    // Launches 5 and 6 run on a fresh ask.
    let report = run(&backend, &two, &running, DIALOG, STEP);
    assert_eq!(report.items, [AdminItemResult::Done; 2]);
    assert_eq!(counts.get(), (3, 7, 2));
    // Launch 7: authd no longer knows the reference.
    let report = run(&backend, &two, &running, DIALOG, STEP);
    assert_eq!(
        report.items,
        [
            AdminItemResult::Failed(Some(0), Exit::Unknown),
            AdminItemResult::NotRun
        ]
    );
    assert_eq!(report.error, Some(FixError::CommandFailed));
    assert_eq!(counts.get(), (3, 8, 3));
    // Launches 8 and 9 run on a fresh ask; 9 fails as a tool launch, which keeps the session.
    let report = run(&backend, &two, &running, DIALOG, STEP);
    assert_eq!(
        report.items,
        [
            AdminItemResult::Done,
            AdminItemResult::Failed(Some(0), Exit::Unknown)
        ]
    );
    assert_eq!(report.error, None);
    assert_eq!(counts.get(), (4, 10, 3));
    let report = run(&backend, &one, &running, DIALOG, STEP);
    assert_eq!(report.items, [AdminItemResult::Done]);
    assert_eq!(counts.get(), (4, 11, 3), "still the same session");
}

#[test]
fn a_non_zero_status_fails_the_step_and_the_next_item_still_runs() {
    let counts = Arc::new(Counts::default());
    let backend = scripted(&counts, &[(3, Script::Status(Exit::Code(2)))]);
    let running = Arc::new(Running::default());
    let items = [
        item(vec![step(0, &["/bin/echo", "a"])]),
        // A real exit 1, read back from the child.
        item(vec![
            step(0, &["/usr/bin/false"]),
            step(1, &["/bin/echo", "never"]),
        ]),
        item(vec![step(0, &["/bin/echo", "b"])]),
        // A scripted exit 2.
        item(vec![
            step(0, &["/bin/echo", "c"]),
            step(1, &["/bin/echo", "never"]),
        ]),
        item(vec![step(0, &["/bin/echo", "d"])]),
    ];
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(
        report.items,
        [
            AdminItemResult::Done,
            AdminItemResult::Failed(Some(0), Exit::Code(1)),
            AdminItemResult::Done,
            AdminItemResult::Failed(Some(0), Exit::Code(2)),
            AdminItemResult::Done
        ]
    );
    assert_eq!(report.error, None);
    assert_eq!(
        counts.get(),
        (1, 5, 0),
        "the step after a failed one never launched"
    );
    assert_eq!(counts.waits(), 5, "every launch with a pid was waited for");
}

#[test]
fn status_zero_is_done() {
    let counts = Arc::new(Counts::default());
    let backend = scripted(
        &counts,
        &[
            (0, Script::Status(Exit::Code(0))),
            (1, Script::Status(Exit::Code(0))),
        ],
    );
    let running = Arc::new(Running::default());
    let items = [
        item(vec![
            step(0, &["/bin/echo", "a"]),
            step(1, &["/usr/bin/false"]),
        ]),
        item(vec![step(0, &["/bin/echo", "b"])]),
    ];
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(report.items, [AdminItemResult::Done, AdminItemResult::Done]);
    assert_eq!(report.error, None);
    assert_eq!(counts.get(), (1, 3, 0));
    assert_eq!(counts.waits(), 3);
}

#[test]
fn an_unknown_pid_keeps_eof_as_done() {
    let counts = Arc::new(Counts::default());
    let backend = scripted(
        &counts,
        &[(1, Script::UnknownPid), (2, Script::Status(Exit::Unknown))],
    );
    let running = Arc::new(Running::default());
    let items = [
        item(vec![step(0, &["/bin/echo", "a"])]),
        // Exit 1, but no pid to reap: EOF alone passes, as before the diff.
        item(vec![step(0, &["/usr/bin/false"])]),
        // Exit 1, but the child was reaped elsewhere: the same.
        item(vec![step(0, &["/usr/bin/false"])]),
    ];
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(report.items, [AdminItemResult::Done; 3]);
    assert_eq!(report.error, None);
    assert_eq!(counts.get(), (1, 3, 0));
    assert_eq!(counts.waits(), 2, "no wait without a pid");
}

#[test]
fn a_signal_fails_the_step_and_the_next_item_still_runs() {
    let counts = Arc::new(Counts::default());
    let backend = scripted(&counts, &[(0, Script::Status(Exit::Signal(libc::SIGTERM)))]);
    let running = Arc::new(Running::default());
    let items = [
        item(vec![
            step(0, &["/bin/echo", "a"]),
            step(1, &["/bin/echo", "never"]),
        ]),
        item(vec![step(0, &["/bin/echo", "b"])]),
    ];
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(
        report.items,
        [
            AdminItemResult::Failed(Some(0), Exit::Signal(libc::SIGTERM)),
            AdminItemResult::Done
        ]
    );
    assert_eq!(report.error, None);
    assert_eq!(counts.get(), (1, 2, 0));
}

#[test]
fn a_child_still_running_after_eof_fails_its_step() {
    let counts = Arc::new(Counts::default());
    let backend = scripted(&counts, &[(0, Script::Status(Exit::Pending))]);
    let running = Arc::new(Running::default());
    let items = [
        item(vec![
            step(0, &["/bin/echo", "a"]),
            step(1, &["/bin/echo", "never"]),
        ]),
        item(vec![step(0, &["/bin/echo", "b"])]),
    ];
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(
        report.items,
        [
            AdminItemResult::Failed(Some(0), Exit::Pending),
            AdminItemResult::Done
        ]
    );
    assert_eq!(report.error, None);
}

#[test]
fn a_tolerated_exit_is_done_and_the_same_code_elsewhere_is_not() {
    let counts = Arc::new(Counts::default());
    let backend = scripted(
        &counts,
        &[
            (0, Script::Status(Exit::Code(3))),
            (1, Script::Status(Exit::Code(3))),
        ],
    );
    let running = Arc::new(Running::default());
    let items = [
        item(vec![tolerant(0, &["/bin/echo", "a"], 3)]),
        item(vec![step(0, &["/bin/echo", "b"])]),
    ];
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(
        report.items,
        [
            AdminItemResult::Done,
            AdminItemResult::Failed(Some(0), Exit::Code(3))
        ]
    );
    assert_eq!(report.error, None);
}

/// Spawns `program` until the diff names its pid; another test's child in the same window is retried.
fn spawn_named(program: &str, args: &[&str]) -> (Child, libc::pid_t) {
    for _ in 0..5 {
        let (mut child, pid) = spawn_tracked(|| {
            Command::new(program)
                .args(args)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
        })
        .unwrap();
        if let Some(pid) = pid {
            assert_eq!(pid, child.id() as libc::pid_t, "the diff named our child");
            return (child, pid);
        }
        let _ = child.kill();
        let _ = child.wait();
    }
    panic!("five spawns in a row shared their window with another new child");
}

/// The pid diff and the reap on real unprivileged children. No shell, no dialog.
#[test]
fn the_pid_diff_names_the_child_and_the_reap_recovers_its_status() {
    let (_child, pid) = spawn_named("/usr/bin/true", &[]);
    assert_eq!(reap(pid, Duration::from_secs(5)), Exit::Code(0));
    let (_child, pid) = spawn_named("/usr/bin/false", &[]);
    assert_eq!(reap(pid, Duration::from_secs(5)), Exit::Code(1));
    let (mut sleeper, pid) = spawn_named("/bin/sleep", &["30"]);
    let started = Instant::now();
    assert_eq!(reap(pid, Duration::from_millis(100)), Exit::Pending);
    assert!(started.elapsed() >= Duration::from_millis(100));
    sleeper.kill().unwrap();
    assert_eq!(
        reap(pid, Duration::from_secs(5)),
        Exit::Signal(libc::SIGKILL)
    );
    // Never a pid that could mean "any child", and never a process that is not ours.
    assert_eq!(reap(0, Duration::ZERO), Exit::Unknown);
    assert_eq!(reap(-1, Duration::ZERO), Exit::Unknown);
    assert_eq!(reap(1, Duration::ZERO), Exit::Unknown);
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
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(report, AdminReport::nothing_ran(2, FixError::Cancelled));
    assert_eq!(
        counts.get(),
        (2, 0, 0),
        "nothing was kept, so the next plan asks again"
    );

    let counts = Arc::new(Counts::default());
    let mut launcher = UnprivilegedLauncher::new(&counts);
    launcher.authorize_status = STATUS_DENIED;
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
    backend.wait_idle();
    assert_eq!(
        counts.get(),
        (1, 0, 1),
        "answered late: nothing launched, ref destroyed"
    );
    // The fake still takes 5 s to answer, so give this dialog a budget past it.
    let report = run(&backend, &items, &running, Duration::from_secs(20), STEP);
    assert_eq!(report.items, [AdminItemResult::Done], "free again");
    assert_eq!(
        counts.get(),
        (2, 1, 1),
        "a late answer is not kept, so this plan asked again"
    );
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
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(
        report.items,
        [AdminItemResult::Done; 3],
        "a new session thread after the crash"
    );
    assert_eq!(report.error, None);
    assert_eq!(counts.get(), (2, 5, 1), "and a fresh ask on it");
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
        let expected = if bin.admin_allowed() {
            Ok(())
        } else {
            Err(-60031)
        };
        assert_eq!(ok(bin.path(), &[]), expected, "{}", bin.path());
    }
    assert_eq!(ok("/bin/mv", &["-n", "/a.plist", "/q"]), Ok(()));
    assert_eq!(ok("/bin/sh", &["-c", "true"]), Err(-60031));
    assert_eq!(ok("/usr/bin/osascript", &[]), Err(-60031));
    assert_eq!(ok("/usr/bin/true", &[]), Err(-60031));
    assert_eq!(ok("", &[]), Err(-60031));
    assert_eq!(ok("/bin/launchctl", &["a\0b"]), Err(-60031));
}

/// One step that writes these bytes on its launch's socket.
fn fed_step(index: usize, parts: &[&str], bytes: &Arc<[u8]>) -> AdminStep {
    AdminStep {
        stdin: Some(Arc::clone(bytes)),
        ..step(index, parts)
    }
}

/// Everything the tool wrote back, waiting out the non-blocking socket for up to 10 s.
fn read_all(pipe: OwnedFd) -> String {
    use std::io::Read;
    let mut file = std::fs::File::from(pipe);
    let mut out = Vec::new();
    let mut chunk = [0u8; 1024];
    let deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < deadline {
        match file.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => out.extend_from_slice(&chunk[..n]),
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(10));
            }
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
            Err(_) => break,
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[test]
fn stdin_bytes_reach_the_tool() {
    let input = super::tests_account_policy::stock_input(super::account_policy::Direction::Add);
    let counts = Arc::new(Counts::default());
    let launcher = UnprivilegedLauncher::new(&counts);
    let session = launcher.authorize("p").unwrap();
    let args: Vec<String> = ["-a", "256", "/dev/stdin"]
        .iter()
        .map(|s| (*s).to_owned())
        .collect();
    let launched = launcher
        .launch(&session, "/usr/bin/shasum", &args, Some(&input.payload))
        .unwrap();
    assert!(launched.fed);
    let text = read_all(launched.pipe);
    assert_eq!(
        text.split_whitespace().next(),
        Some(input.payload_sha256.as_str()),
        "the tool read exactly the plan's bytes on its stdin: {text:?}"
    );
    let backend = backend(&counts);
    let running = Arc::new(Running::default());
    let items = [item(vec![fed_step(
        0,
        &["/usr/bin/shasum", "-a", "256", "/dev/stdin"],
        &input.payload,
    )])];
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(report.items, [AdminItemResult::Done]);
    assert_eq!(report.error, None);
}

#[test]
fn a_late_or_short_feed_fails_the_step() {
    let bytes: Arc<[u8]> = Arc::from(&b"<?xml version=\"1.0\"?>"[..]);
    let counts = Arc::new(Counts::default());
    let mut launcher = UnprivilegedLauncher::new(&counts);
    launcher.closed_peer = true;
    let backend = AuthorizationBackend::with(launcher);
    let running = Arc::new(Running::default());
    let items = [
        item(vec![fed_step(
            0,
            &["/usr/bin/pwpolicy", "-n", "/Local/Default"],
            &bytes,
        )]),
        item(vec![step(0, &["/bin/echo", "b"])]),
    ];
    let report = run(&backend, &items, &running, DIALOG, STEP);
    assert_eq!(
        report.items,
        [
            AdminItemResult::Failed(Some(0), Exit::Unknown),
            AdminItemResult::Done
        ],
        "EPIPE on the feed fails the step, and the job goes on"
    );
    assert_eq!(report.error, None);
    // A peer that never reads: more bytes than the buffer holds, and the budget runs out.
    let (ours, _theirs) = UnixStream::pair().unwrap();
    let started = Instant::now();
    assert!(!feed(
        ours.as_fd(),
        &vec![b'x'; 1024 * 1024],
        Duration::from_millis(200)
    ));
    assert!(started.elapsed() < Duration::from_secs(2));
}

#[test]
fn only_pwpolicy_takes_pipe_bytes_and_only_one_document() {
    let max = super::account_policy::MAX_DOCUMENT;
    assert_eq!(check_stdin("/bin/launchctl", None), Ok(()));
    assert_eq!(check_stdin("/usr/bin/pwpolicy", None), Ok(()));
    assert_eq!(check_stdin("/usr/bin/pwpolicy", Some(b"x")), Ok(()));
    assert_eq!(
        check_stdin("/usr/bin/pwpolicy", Some(&vec![b'x'; max])),
        Ok(())
    );
    assert_eq!(
        check_stdin("/usr/bin/pwpolicy", Some(&vec![b'x'; max + 1])),
        Err(STATUS_TOOL_EXECUTE_FAILURE)
    );
    assert_eq!(
        check_stdin("/bin/launchctl", Some(b"x")),
        Err(STATUS_TOOL_EXECUTE_FAILURE)
    );
    assert_eq!(
        check_stdin("/usr/bin/osascript", Some(b"x")),
        Err(STATUS_TOOL_EXECUTE_FAILURE)
    );
}

/// The macOS behaviour the 017 route rests on: a socket's size is the bytes queued on it.
#[test]
fn a_socket_stdin_reports_the_buffered_size() {
    use std::io::Write;
    use std::os::fd::AsRawFd;
    let (mut ours, theirs) = UnixStream::pair().unwrap();
    let size: libc::c_int = 64 * 1024;
    // SAFETY: setsockopt on an open socket with a pointer to an int and its size.
    let set = unsafe {
        libc::setsockopt(
            ours.as_raw_fd(),
            libc::SOL_SOCKET,
            libc::SO_SNDBUF,
            (&size as *const libc::c_int).cast(),
            size_of::<libc::c_int>() as libc::socklen_t,
        )
    };
    assert_eq!(set, 0);
    ours.write_all(&vec![b'x'; 32 * 1024]).unwrap();
    ours.shutdown(std::net::Shutdown::Write).unwrap();
    let meta = std::fs::metadata(format!("/dev/fd/{}", theirs.as_raw_fd())).unwrap();
    assert_eq!(meta.len(), 32 * 1024);
}

/// Per launch: the pid the diff named, and what its wait returned.
type Seen = Arc<Mutex<Vec<(Option<libc::pid_t>, Option<Exit>)>>>;

/// The real launcher, recording the pid each launch named and what its wait returned.
struct Recording {
    inner: SecurityLauncher,
    seen: Seen,
}

impl Launcher for Recording {
    type Session = Held;

    fn authorize(&self, prompt: &str) -> Result<Held, i32> {
        self.inner.authorize(prompt)
    }

    fn launch(
        &self,
        session: &Held,
        program: &str,
        args: &[String],
        stdin: Option<&[u8]>,
    ) -> Result<Launched, i32> {
        let launched = self.inner.launch(session, program, args, stdin)?;
        self.seen.lock().unwrap().push((launched.pid, None));
        Ok(launched)
    }

    fn wait(&self, pid: libc::pid_t, budget: Duration) -> Exit {
        let exit = self.inner.wait(pid, budget);
        if let Some(last) = self.seen.lock().unwrap().last_mut() {
            last.1 = Some(exit);
        }
        exit
    }
}

/// The section 5 probe: raises the real dialog once and runs a read-only catalogue query as root.
/// `cargo test -p talos-desktop probe_real_dialog -- --ignored --nocapture`
#[test]
#[ignore]
fn probe_real_dialog() {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let backend = AuthorizationBackend::with(Recording {
        inner: SecurityLauncher,
        seen: Arc::clone(&seen),
    });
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
    let seen = seen.lock().unwrap().clone();
    println!("probe_real_dialog: {report:?}; (pid, status) per launch: {seen:?}");
    assert_eq!(report.error, None);
    assert_eq!(report.items, [AdminItemResult::Done]);
    let (pid, status) = seen.first().copied().expect("one launch");
    assert!(pid.is_some(), "the trampoline was found among the children");
    assert_eq!(
        status,
        Some(Exit::Code(0)),
        "the tool's status was recovered"
    );
    backend.end_session();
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

/// Section 9 step 3 of docs/DESIGN-FIX-017.md: writes the current rules back unchanged as root,
/// through the launch socket and `feed`, then reads them back. Raises the real dialog. Never run in CI.
/// `TALOS_PROBE_RUNS=20 cargo test -p talos-desktop probe_policy_identity -- --ignored --nocapture`
#[test]
#[ignore]
fn probe_policy_identity() {
    use super::account_policy::{CAPTURE, Capture, parse, same_rules, to_xml, unmanaged};
    use security_framework::authorization::{Authorization, AuthorizationItemSetBuilder, Flags};
    let read = || {
        let tokens: Vec<String> = CAPTURE.iter().map(|t| (*t).to_owned()).collect();
        let out = super::privileged::read_user(&tokens).unwrap();
        parse(&Capture {
            status: out.status,
            stdout: out.stdout,
        })
        .expect("a capture in the known shape")
    };
    let enrollment = Command::new("/usr/bin/profiles")
        .args(["status", "-type", "enrollment"])
        .output()
        .unwrap();
    assert!(
        unmanaged(Some(&String::from_utf8_lossy(&enrollment.stdout))),
        "an enrolled Mac is refused"
    );
    let runs: usize = std::env::var("TALOS_PROBE_RUNS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(1);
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
    let program = "/usr/bin/pwpolicy";
    let args: Vec<String> = ["-n", "/Local/Default", "-setaccountpolicies", "/dev/stdin"]
        .iter()
        .map(|s| (*s).to_owned())
        .collect();
    for run in 0..runs {
        let before = read();
        let bytes = to_xml(&before).unwrap();
        check_step(program, &args).unwrap();
        check_stdin(program, Some(&bytes)).unwrap();
        let ((fd, fed, gap), pid) = spawn_tracked(|| {
            let file = auth
                .execute_with_privileges_piped(program, &args, Flags::DEFAULTS)
                .map_err(|e| e.code())?;
            let returned = Instant::now();
            let fd = OwnedFd::from(file);
            let fed = feed(fd.as_fd(), &bytes, FEED_BUDGET);
            Ok::<_, i32>((fd, fed, returned.elapsed()))
        })
        .unwrap();
        close_write(fd.as_fd());
        let said = read_all(fd);
        let exit = pid.map(|p| reap(p, Duration::from_secs(2)));
        let after = read();
        let same = same_rules(&before, &after);
        println!(
            "probe_policy_identity run {run}: fed {fed}, {} us from return to written, exit {exit:?}, said {said:?}, {}",
            gap.as_micros(),
            if same { "identity ok" } else { "CHANGED" }
        );
        assert!(fed && same, "run {run}");
        assert!(!said.contains("Failed to read policies"), "run {run}");
        assert!(!said.contains("no controlling tty"), "run {run}");
    }
    auth.destroy_rights();
}
