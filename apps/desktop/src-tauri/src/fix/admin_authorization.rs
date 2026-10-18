//! Authorization Services from the app itself: one `AuthorizationRef` per plan or batch, one
//! `AuthorizationExecuteWithPrivileges` per catalogue step with the absolute path and literal argv.
//! The reference lives on a worker thread and is freed with `kAuthorizationFlagDestroyRights`
//! on every exit path; it never reaches `Running` or the `PlanStore`. The child each launch
//! forks is named by a diff of this process's children and reaped after EOF for its exit status.

use std::os::fd::{AsRawFd, OwnedFd};
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use security_framework::authorization::{
    Authorization as AuthRef, AuthorizationItemSetBuilder, Flags,
};

use super::FixError;
use super::admin::{
    AdminBackend, AdminItem, AdminItemResult, AdminJob, AdminReport, STATUS_CANCELLED,
    STATUS_TOOL_EXECUTE_FAILURE, classify_status,
};
use super::catalog::FixBin;
use super::plan::Running;

const RIGHT: &str = "system.privilege.admin";
/// `kAuthorizationEnvironmentPrompt`; shown only when macOS trusts the client's signature.
const PROMPT_KEY: &str = "prompt";
const POLL: Duration = Duration::from_millis(200);
/// How long the worker waits for a launched child to exit once its pipe closed.
const REAP_BUDGET: Duration = Duration::from_secs(2);
/// The `waitpid` polling slice.
const REAP_POLL: Duration = Duration::from_millis(50);
/// Slack past the per-step budgets before the engine stops waiting for the worker.
const WORKER_SLACK: Duration = Duration::from_secs(5);
/// The right's 300 s credential, minus a margin, after which no launch is attempted.
pub const CREDENTIAL_TTL: Duration = Duration::from_secs(290);

/// The dialog is still open.
const WAITING: u8 = 0;
/// The worker holds a session and is launching steps.
const ANSWERED: u8 = 1;
/// The engine stopped waiting; the worker launches nothing more.
const ABANDONED: u8 = 2;

/// The read end of the pipe and, when the launch forked exactly one child, that child's pid.
#[derive(Debug)]
pub struct Launched {
    pub pipe: OwnedFd,
    pub pid: Option<libc::pid_t>,
}

/// What `waitpid` said about a launched child.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Exit {
    Code(i32),
    Signal(i32),
    /// Still running when the budget ran out.
    Pending,
    /// Not a child of this process any more, so no status.
    Unknown,
}

/// What the sequencer needs from macOS. The real one wraps security-framework; tests spawn unprivileged.
pub trait Launcher: Send + Sync + 'static {
    /// Created and dropped on the worker thread; never crosses it.
    type Session;
    /// Raises the dialog. `Err` carries the `OSStatus`.
    fn authorize(&self, prompt: &str) -> Result<Self::Session, i32>;
    /// Launches one program with its literal argv and returns the read end of its pipe.
    fn launch(
        &self,
        session: &Self::Session,
        program: &str,
        args: &[String],
    ) -> Result<Launched, i32>;
    /// Reaps the child `launch` named, waiting up to `budget` for it to exit.
    fn wait(&self, pid: libc::pid_t, budget: Duration) -> Exit {
        reap(pid, budget)
    }
}

/// Frees the reference with `kAuthorizationFlagDestroyRights` when dropped, unwinding included.
pub struct Held(Option<AuthRef>);

impl Drop for Held {
    fn drop(&mut self) {
        if let Some(auth) = self.0.take() {
            auth.destroy_rights();
        }
    }
}

/// The engine-side half of "only compiled-in catalogue rows run": a `FixBin` path and NUL-free argv.
pub fn check_step(program: &str, args: &[String]) -> Result<(), i32> {
    let known = FixBin::ALL.iter().any(|bin| bin.path() == program);
    let clean = args.iter().all(|a| !a.contains('\0'));
    if known && clean {
        Ok(())
    } else {
        Err(STATUS_TOOL_EXECUTE_FAILURE)
    }
}

/// The real thing: `AuthorizationCreate` with the right and both flags, then one launch per step.
pub struct SecurityLauncher;

impl Launcher for SecurityLauncher {
    type Session = Held;

    fn authorize(&self, prompt: &str) -> Result<Held, i32> {
        let rights = AuthorizationItemSetBuilder::new()
            .add_right(RIGHT)
            .map_err(|e| e.code())?
            .build();
        let environment = AuthorizationItemSetBuilder::new()
            .add_string(PROMPT_KEY, prompt)
            .map_err(|e| e.code())?
            .build();
        let auth = AuthRef::new(
            Some(rights),
            Some(environment),
            Flags::INTERACTION_ALLOWED | Flags::EXTEND_RIGHTS,
        )
        .map_err(|e| e.code())?;
        Ok(Held(Some(auth)))
    }

    fn launch(&self, session: &Held, program: &str, args: &[String]) -> Result<Launched, i32> {
        check_step(program, args)?;
        let auth = session.0.as_ref().ok_or(STATUS_TOOL_EXECUTE_FAILURE)?;
        let (file, pid) = spawn_tracked(|| {
            auth.execute_with_privileges_piped(program, args, Flags::DEFAULTS)
                .map_err(|e| e.code())
        })?;
        let fd = OwnedFd::from(file);
        // SAFETY: shutdown(2) on a descriptor this process owns; ENOTSOCK is harmless and ignored.
        unsafe {
            libc::shutdown(fd.as_raw_fd(), libc::SHUT_WR);
        }
        Ok(Launched { pipe: fd, pid })
    }
}

/// The pids of this process's children, zombies included; `None` when the listing failed or overflowed.
fn children() -> Option<Vec<libc::pid_t>> {
    let me = std::process::id() as libc::pid_t;
    // Unlike `proc_listpids`, this one returns a pid count, and a null buffer asks for an upper bound.
    // SAFETY: a null buffer with size zero is the documented size query.
    let bound = unsafe { libc::proc_listchildpids(me, std::ptr::null_mut(), 0) };
    if bound < 0 {
        return None;
    }
    let mut pids: Vec<libc::pid_t> = vec![0; bound as usize + 16];
    let bytes = (pids.len() * size_of::<libc::pid_t>()).min(i32::MAX as usize) as libc::c_int;
    // SAFETY: the buffer holds `bytes` bytes and libproc writes at most that many.
    let count = unsafe { libc::proc_listchildpids(me, pids.as_mut_ptr().cast(), bytes) };
    if count < 0 || count as usize >= pids.len() {
        return None;
    }
    pids.truncate(count as usize);
    Some(pids)
}

/// The one pid in `after` that `before` lacks; `None` for none or several.
fn only_new(before: &[libc::pid_t], after: &[libc::pid_t]) -> Option<libc::pid_t> {
    let mut fresh = after.iter().filter(|pid| !before.contains(pid));
    match (fresh.next(), fresh.next()) {
        (Some(pid), None) => Some(*pid),
        _ => None,
    }
}

/// Runs `spawn` between two listings of this process's children and names the one child it added.
pub(super) fn spawn_tracked<T, E>(
    spawn: impl FnOnce() -> Result<T, E>,
) -> Result<(T, Option<libc::pid_t>), E> {
    let before = children();
    let spawned = spawn()?;
    let after = children();
    let pid = match (before, after) {
        (Some(before), Some(after)) => only_new(&before, &after),
        _ => None,
    };
    Ok((spawned, pid))
}

/// Reaps this one `pid` with `waitpid(WNOHANG)`, polled until `budget` runs out.
pub(super) fn reap(pid: libc::pid_t, budget: Duration) -> Exit {
    if pid <= 0 {
        return Exit::Unknown;
    }
    let deadline = Instant::now() + budget;
    loop {
        let mut status: libc::c_int = 0;
        // SAFETY: one positive pid, a valid status word, and WNOHANG never blocks.
        let waited = unsafe { libc::waitpid(pid, &mut status, libc::WNOHANG) };
        if waited == pid {
            return if libc::WIFEXITED(status) {
                Exit::Code(libc::WEXITSTATUS(status))
            } else if libc::WIFSIGNALED(status) {
                Exit::Signal(libc::WTERMSIG(status))
            } else {
                Exit::Unknown
            };
        }
        if waited < 0 {
            if std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted {
                continue;
            }
            return Exit::Unknown;
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Exit::Pending;
        }
        std::thread::sleep(remaining.min(REAP_POLL));
    }
}

enum Msg {
    DialogDone,
    Item(usize, AdminItemResult),
    Finished(Option<FixError>),
}

enum Read {
    Eof,
    /// The tool still held the pipe open at the deadline.
    Timeout,
    /// `poll` or `read` failed on the descriptor.
    Error,
}

/// Reads the pipe to EOF within `budget`.
fn read_to_eof(fd: &OwnedFd, budget: Duration) -> Read {
    let deadline = Instant::now() + budget;
    let mut chunk = [0u8; 1024];
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Read::Timeout;
        }
        let mut fds = libc::pollfd {
            fd: fd.as_raw_fd(),
            events: libc::POLLIN,
            revents: 0,
        };
        // SAFETY: one valid pollfd for an open descriptor; the timeout is bounded.
        let ready = unsafe {
            libc::poll(
                &mut fds,
                1,
                remaining.min(POLL).as_millis().min(i32::MAX as u128) as i32,
            )
        };
        if ready < 0 {
            if std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted {
                continue;
            }
            return Read::Error;
        }
        if ready == 0 {
            continue;
        }
        // SAFETY: the buffer is valid for its length and the descriptor is open.
        let n = unsafe { libc::read(fd.as_raw_fd(), chunk.as_mut_ptr().cast(), chunk.len()) };
        if n == 0 {
            return Read::Eof;
        }
        if n < 0 {
            let err = std::io::Error::last_os_error();
            if matches!(
                err.kind(),
                std::io::ErrorKind::Interrupted | std::io::ErrorKind::WouldBlock
            ) {
                continue;
            }
            return Read::Error;
        }
    }
}

/// The job as the worker owns it, copied off the engine thread.
struct Work {
    items: Vec<AdminItem>,
    prompt: String,
    step_timeout: Duration,
    credential_ttl: Duration,
}

/// The worker: authorize once, then launch every step in order. The session dies with this frame.
fn work<L: Launcher>(
    launcher: &L,
    job: &Work,
    running: &Running,
    phase: &AtomicU8,
    tx: &Sender<Msg>,
) {
    let session = match launcher.authorize(&job.prompt) {
        Ok(session) => session,
        Err(status) => {
            let error = classify_status(status)
                .err()
                .unwrap_or(FixError::CommandFailed);
            let _ = tx.send(Msg::Finished(Some(error)));
            return;
        }
    };
    let authorized_at = Instant::now();
    if phase
        .compare_exchange(WAITING, ANSWERED, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        // The engine gave up on the dialog first; a late answer runs nothing.
        drop(session);
        return;
    }
    let _ = tx.send(Msg::DialogDone);
    let mut error = None;
    'items: for (index, item) in job.items.iter().enumerate() {
        let mut result = AdminItemResult::Done;
        for step in &item.steps {
            if phase.load(Ordering::SeqCst) == ABANDONED {
                break 'items;
            }
            if running.cancelled() {
                error = Some(FixError::Cancelled);
                break 'items;
            }
            // Past the credential a launch would raise a second dialog that nothing can stop.
            if authorized_at.elapsed() >= job.credential_ttl {
                error = Some(FixError::Timeout);
                break 'items;
            }
            let Some((program, args)) = step.tokens.split_first() else {
                result = AdminItemResult::Failed(Some(step.step), Exit::Unknown);
                break;
            };
            match launcher.launch(&session, program, args) {
                Ok(launched) => {
                    let (passed, exit) = match read_to_eof(&launched.pipe, job.step_timeout) {
                        Read::Eof => match launched.pid {
                            // With no pid to reap, EOF alone passes the step, as before.
                            None => (true, Exit::Unknown),
                            Some(pid) => {
                                let exit = launcher.wait(pid, REAP_BUDGET);
                                let passed = match exit {
                                    Exit::Code(code) => {
                                        code == 0 || step.tolerate_exit == Some(code)
                                    }
                                    Exit::Signal(_) | Exit::Pending => false,
                                    // Reaped elsewhere, so no status; EOF alone passes, as before.
                                    Exit::Unknown => true,
                                };
                                (passed, exit)
                            }
                        },
                        // The tool still held its pipe at the deadline, so it is still running.
                        Read::Timeout => (false, Exit::Pending),
                        Read::Error => (false, Exit::Unknown),
                    };
                    if !passed {
                        result = AdminItemResult::Failed(Some(step.step), exit);
                        break;
                    }
                }
                Err(STATUS_CANCELLED) => {
                    error = Some(FixError::Cancelled);
                    break 'items;
                }
                Err(_) => {
                    result = AdminItemResult::Failed(Some(step.step), Exit::Unknown);
                    break;
                }
            }
        }
        let _ = tx.send(Msg::Item(index, result));
    }
    let _ = tx.send(Msg::Finished(error));
    drop(session);
}

/// The sequencer over any `Launcher`. One live worker at a time; a second run while a dialog is open is `busy`.
pub struct AuthorizationBackend<L: Launcher> {
    launcher: Arc<L>,
    worker: Mutex<Option<JoinHandle<()>>>,
    credential_ttl: Duration,
}

pub type Authorization = AuthorizationBackend<SecurityLauncher>;

impl Authorization {
    pub fn new() -> Self {
        AuthorizationBackend::with(SecurityLauncher)
    }
}

impl Default for Authorization {
    fn default() -> Self {
        Self::new()
    }
}

impl<L: Launcher> AuthorizationBackend<L> {
    pub fn with(launcher: L) -> Self {
        AuthorizationBackend {
            launcher: Arc::new(launcher),
            worker: Mutex::new(None),
            credential_ttl: CREDENTIAL_TTL,
        }
    }

    /// A shorter credential clock for the tests.
    #[cfg(test)]
    pub(super) fn with_credential_ttl(mut self, ttl: Duration) -> Self {
        self.credential_ttl = ttl;
        self
    }

    /// Waits for a worker left behind by a dialog-phase timeout.
    #[cfg(test)]
    pub(super) fn join_worker(&self) {
        if let Some(handle) = self.worker.lock().ok().and_then(|mut w| w.take()) {
            let _ = handle.join();
        }
    }
}

impl<L: Launcher> AdminBackend for AuthorizationBackend<L> {
    fn run(&self, job: &AdminJob<'_>, running: &Arc<Running>) -> AdminReport {
        let count = job.items.len();
        if running.cancelled() {
            return AdminReport::nothing_ran(count, FixError::Cancelled);
        }
        let Ok(mut worker) = self.worker.try_lock() else {
            return AdminReport::nothing_ran(count, FixError::Busy);
        };
        if worker.as_ref().is_some_and(|h| !h.is_finished()) {
            return AdminReport::nothing_ran(count, FixError::Busy);
        }
        if let Some(handle) = worker.take() {
            let _ = handle.join();
        }
        let (tx, rx) = mpsc::channel();
        let phase = Arc::new(AtomicU8::new(WAITING));
        let spawned = {
            let launcher = Arc::clone(&self.launcher);
            let job = Work {
                items: job.items.to_vec(),
                prompt: job.prompt.to_owned(),
                step_timeout: job.step_timeout,
                credential_ttl: self.credential_ttl,
            };
            let running = Arc::clone(running);
            let phase = Arc::clone(&phase);
            std::thread::Builder::new()
                .name("talos-admin".to_owned())
                .spawn(move || work(&*launcher, &job, &running, &phase, &tx))
        };
        let Ok(handle) = spawned else {
            return AdminReport::nothing_ran(count, FixError::CommandFailed);
        };
        *worker = Some(handle);
        let mut items = vec![AdminItemResult::NotRun; count];
        match rx.recv_timeout(job.dialog_timeout) {
            Ok(Msg::DialogDone) => {}
            Ok(Msg::Finished(error)) => {
                return AdminReport {
                    items,
                    error: error.or(Some(FixError::CommandFailed)),
                };
            }
            Ok(Msg::Item(..)) => {
                phase.store(ABANDONED, Ordering::SeqCst);
                return AdminReport::nothing_ran(count, FixError::CommandFailed);
            }
            Err(RecvTimeoutError::Disconnected) => {
                return AdminReport::nothing_ran(count, FixError::CommandFailed);
            }
            Err(RecvTimeoutError::Timeout) => {
                if phase
                    .compare_exchange(WAITING, ABANDONED, Ordering::SeqCst, Ordering::SeqCst)
                    .is_ok()
                {
                    return AdminReport::nothing_ran(count, FixError::Timeout);
                }
                // The answer won the race, so the worker is launching; wait for its report.
            }
        }
        let steps: usize = job.items.iter().map(|i| i.steps.len()).sum();
        let deadline =
            Instant::now() + (job.step_timeout + REAP_BUDGET) * steps as u32 + WORKER_SLACK;
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            match rx.recv_timeout(remaining) {
                Ok(Msg::Item(index, result)) => {
                    if let Some(slot) = items.get_mut(index) {
                        *slot = result;
                    }
                }
                Ok(Msg::Finished(error)) => {
                    if let Some(handle) = worker.take() {
                        let _ = handle.join();
                    }
                    return AdminReport { items, error };
                }
                Ok(Msg::DialogDone) => {}
                Err(RecvTimeoutError::Timeout) => {
                    phase.store(ABANDONED, Ordering::SeqCst);
                    return AdminReport {
                        items,
                        error: Some(FixError::Timeout),
                    };
                }
                Err(RecvTimeoutError::Disconnected) => {
                    if let Some(handle) = worker.take() {
                        let _ = handle.join();
                    }
                    return AdminReport {
                        items,
                        error: Some(FixError::CommandFailed),
                    };
                }
            }
        }
    }
}
