//! Authorization Services from the app itself: one `AuthorizationRef` per app session, created at
//! the first admin action and reused by every later plan, batch or single fix, and one
//! `AuthorizationExecuteWithPrivileges` per catalogue step with the absolute path and literal argv.
//! The reference lives on one session thread and never crosses it; it is freed with
//! `kAuthorizationFlagDestroyRights` when the exit path calls `end_session`, when its credential
//! clock runs out, or when a launch reports that macOS refuses it. It never reaches `Running` or
//! the `PlanStore`. The child each launch forks is named by a diff of this process's children and
//! reaped after EOF for its exit status. The pipe is a socket and is the tool's stdin as well as
//! its stdout: the 017 step writes its plan's document there and nothing else ever does.

use std::os::fd::{AsFd, AsRawFd, BorrowedFd, OwnedFd};
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use security_framework::authorization::{
    Authorization as AuthRef, AuthorizationItemSetBuilder, Flags,
};

use super::FixError;
use super::account_policy::MAX_DOCUMENT;
use super::admin::{
    AdminBackend, AdminItem, AdminItemResult, AdminJob, AdminReport, STATUS_CANCELLED,
    STATUS_DENIED, STATUS_INVALID_REF, STATUS_TOOL_EXECUTE_FAILURE, classify_status,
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
/// How long `end_session` waits for the session thread to free the reference.
const END_BUDGET: Duration = Duration::from_secs(2);
/// The right's 300 s credential, minus a margin, counted from the session's ask.
pub const CREDENTIAL_TTL: Duration = Duration::from_secs(290);
/// How long the 017 document may take to go into the launch's socket.
pub const FEED_BUDGET: Duration = Duration::from_secs(2);
/// The launch's send buffer, so the whole document is queued before the tool sizes its read.
const SEND_BUFFER: libc::c_int = 64 * 1024;

/// The dialog is still open, or the kept session is about to be reused.
const WAITING: u8 = 0;
/// The session thread holds a session and is launching steps.
const ANSWERED: u8 = 1;
/// The engine stopped waiting; the session thread launches nothing more for this job.
const ABANDONED: u8 = 2;

/// The read end of the pipe and, when the launch forked exactly one child, that child's pid.
#[derive(Debug)]
pub struct Launched {
    pub pipe: OwnedFd,
    pub pid: Option<libc::pid_t>,
    /// Every byte the step owed its stdin went in; true for a step that owes none.
    pub fed: bool,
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
    /// Created, kept between jobs and dropped on the session thread; never crosses it.
    type Session;
    /// Raises the dialog. `Err` carries the `OSStatus`.
    fn authorize(&self, prompt: &str) -> Result<Self::Session, i32>;
    /// Launches one program with its literal argv, writes `stdin` on its pipe, and returns the pipe.
    fn launch(
        &self,
        session: &Self::Session,
        program: &str,
        args: &[String],
        stdin: Option<&[u8]>,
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

/// The engine-side half of "only compiled-in catalogue rows run": a `FixBin` path the admin
/// engine may launch (never osascript) and NUL-free argv.
pub fn check_step(program: &str, args: &[String]) -> Result<(), i32> {
    let known = FixBin::ALL
        .iter()
        .any(|bin| bin.admin_allowed() && bin.path() == program);
    let clean = args.iter().all(|a| !a.contains('\0'));
    if known && clean {
        Ok(())
    } else {
        Err(STATUS_TOOL_EXECUTE_FAILURE)
    }
}

/// Only pwpolicy may receive bytes, and at most one 017 document's worth.
pub fn check_stdin(program: &str, stdin: Option<&[u8]>) -> Result<(), i32> {
    match stdin {
        None => Ok(()),
        Some(bytes) if program == FixBin::Pwpolicy.path() && bytes.len() <= MAX_DOCUMENT => Ok(()),
        Some(_) => Err(STATUS_TOOL_EXECUTE_FAILURE),
    }
}

/// Sets one int socket option; false when the descriptor refused it.
fn set_option(fd: BorrowedFd<'_>, name: libc::c_int, value: libc::c_int) -> bool {
    // SAFETY: setsockopt on an open descriptor with a pointer to an int and its size.
    unsafe {
        libc::setsockopt(
            fd.as_raw_fd(),
            libc::SOL_SOCKET,
            name,
            (&value as *const libc::c_int).cast(),
            size_of::<libc::c_int>() as libc::socklen_t,
        ) == 0
    }
}

/// Writes `bytes` into the launch's socket within `budget`; false when any byte is left.
/// A late write comes back as `EPIPE`, never as a signal.
pub fn feed(fd: BorrowedFd<'_>, bytes: &[u8], budget: Duration) -> bool {
    if !set_option(fd, libc::SO_SNDBUF, SEND_BUFFER) || !set_option(fd, libc::SO_NOSIGPIPE, 1) {
        return false;
    }
    let raw = fd.as_raw_fd();
    // SAFETY: fcntl F_GETFL and F_SETFL on an open descriptor.
    let blocking = unsafe {
        let flags = libc::fcntl(raw, libc::F_GETFL);
        flags < 0 || libc::fcntl(raw, libc::F_SETFL, flags | libc::O_NONBLOCK) < 0
    };
    if blocking {
        return false;
    }
    let deadline = Instant::now() + budget;
    let mut sent = 0;
    while let Some(rest) = bytes.get(sent..).filter(|r| !r.is_empty()) {
        // SAFETY: the slice is valid for its length and the descriptor is open.
        let n = unsafe { libc::write(raw, rest.as_ptr().cast(), rest.len()) };
        if n > 0 {
            sent += n as usize;
            continue;
        }
        let err = std::io::Error::last_os_error();
        match err.kind() {
            std::io::ErrorKind::Interrupted if n < 0 => continue,
            std::io::ErrorKind::WouldBlock if n < 0 => {
                let remaining = deadline.saturating_duration_since(Instant::now());
                if remaining.is_zero() {
                    return false;
                }
                let mut fds = libc::pollfd {
                    fd: raw,
                    events: libc::POLLOUT,
                    revents: 0,
                };
                // SAFETY: one valid pollfd for an open descriptor; the timeout is bounded.
                unsafe {
                    libc::poll(
                        &mut fds,
                        1,
                        remaining.min(POLL).as_millis().min(i32::MAX as u128) as i32,
                    );
                }
            }
            _ => return false,
        }
    }
    true
}

/// Closes the write side, so the tool reads EOF after the bytes it was fed.
pub fn close_write(fd: BorrowedFd<'_>) {
    // SAFETY: shutdown(2) on a descriptor this process owns; ENOTSOCK is harmless and ignored.
    unsafe {
        libc::shutdown(fd.as_raw_fd(), libc::SHUT_WR);
    }
}

/// How every admin step starts: the trampoline keeps the person's real uid, which socketfilterfw,
/// sharing and launchctl check, so chroot sets both uids to root and env clears the environment,
/// as sudo does. All three are SIP-protected system binaries; none runs a shell.
pub const AS_ROOT: [&str; 9] = [
    "/usr/sbin/chroot",
    "-u",
    "root",
    "-g",
    "wheel",
    "/",
    "/usr/bin/env",
    "-i",
    "PATH=/usr/bin:/bin:/usr/sbin:/sbin",
];

/// The program and argv the trampoline launches for one checked step: the AS_ROOT chain, then the step.
pub fn as_root(program: &str, args: &[String]) -> (&'static str, Vec<String>) {
    let mut argv: Vec<String> = AS_ROOT[1..].iter().map(|s| (*s).to_owned()).collect();
    argv.push(program.to_owned());
    argv.extend(args.iter().cloned());
    (AS_ROOT[0], argv)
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

    fn launch(
        &self,
        session: &Held,
        program: &str,
        args: &[String],
        stdin: Option<&[u8]>,
    ) -> Result<Launched, i32> {
        check_step(program, args)?;
        check_stdin(program, stdin)?;
        let auth = session.0.as_ref().ok_or(STATUS_TOOL_EXECUTE_FAILURE)?;
        let (root, argv) = as_root(program, args);
        let ((fd, fed), pid) = spawn_tracked(|| {
            let file = auth
                .execute_with_privileges_piped(root, &argv, Flags::DEFAULTS)
                .map_err(|e| e.code())?;
            let fd = OwnedFd::from(file);
            // The tool is already starting, so its bytes go before the second child listing.
            let fed = stdin.is_none_or(|bytes| feed(fd.as_fd(), bytes, FEED_BUDGET));
            Ok::<_, i32>((fd, fed))
        })?;
        close_write(fd.as_fd());
        Ok(Launched { pipe: fd, pid, fed })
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

/// The job as the session thread owns it, copied off the engine thread.
struct Work {
    items: Vec<AdminItem>,
    prompt: String,
    step_timeout: Duration,
}

/// One job for the session thread: the work plus the engine's cancel flag, phase word and channel.
struct Job {
    work: Work,
    running: Arc<Running>,
    phase: Arc<AtomicU8>,
    tx: Sender<Msg>,
}

/// What the engine sends the session thread.
enum Order {
    Run(Job),
    /// Free the reference now; the reply says it is gone.
    End(Sender<()>),
}

/// The session kept between jobs: the launcher's handle and when macOS asked.
struct Kept<S> {
    session: S,
    asked_at: Instant,
}

/// The reap budget per step and the slack past the step budgets; the tests shrink both.
#[derive(Clone, Copy)]
struct Budgets {
    reap: Duration,
    slack: Duration,
}

impl Budgets {
    /// The engine's wait for a job, and the clock a job needs left before it reuses a session.
    fn job(self, steps: usize, step_timeout: Duration) -> Duration {
        (step_timeout + self.reap) * steps as u32 + self.slack
    }
}

/// Launch statuses that say authd no longer honours the reference, so keeping it is pointless.
fn session_refused(status: i32) -> bool {
    matches!(status, STATUS_INVALID_REF | STATUS_DENIED)
}

/// Runs one job over the kept session, asking macOS only when there is none inside the clock.
/// Returns the session to keep for the next job and the error that stopped this one.
fn work<L: Launcher>(
    launcher: &L,
    job: &Job,
    kept: Option<Kept<L::Session>>,
    ttl: Duration,
    budgets: Budgets,
) -> (Option<Kept<L::Session>>, Option<FixError>) {
    let steps: usize = job.work.items.iter().map(|i| i.steps.len()).sum();
    let needed = budgets.job(steps, job.work.step_timeout);
    // A session with less clock left than this job needs is dropped first, so the ask below starts fresh.
    let kept = kept.filter(|k| ttl.saturating_sub(k.asked_at.elapsed()) >= needed);
    let session = match kept {
        Some(kept) => kept,
        None => match launcher.authorize(&job.work.prompt) {
            Ok(session) => Kept {
                session,
                asked_at: Instant::now(),
            },
            Err(status) => {
                let error = classify_status(status)
                    .err()
                    .unwrap_or(FixError::CommandFailed);
                return (None, Some(error));
            }
        },
    };
    if job
        .phase
        .compare_exchange(WAITING, ANSWERED, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        // The engine gave up on the dialog first; a late answer runs nothing and keeps nothing.
        return (None, None);
    }
    let _ = job.tx.send(Msg::DialogDone);
    let mut error = None;
    let mut keep = true;
    'items: for (index, item) in job.work.items.iter().enumerate() {
        let mut result = AdminItemResult::Done;
        for step in &item.steps {
            if job.phase.load(Ordering::SeqCst) == ABANDONED {
                break 'items;
            }
            if job.running.cancelled() {
                error = Some(FixError::Cancelled);
                break 'items;
            }
            // Past the credential a launch would raise a second dialog that nothing can stop.
            if session.asked_at.elapsed() >= ttl {
                error = Some(FixError::Timeout);
                keep = false;
                break 'items;
            }
            let Some((program, args)) = step.tokens.split_first() else {
                result = AdminItemResult::Failed(Some(step.step), Exit::Unknown);
                break;
            };
            match launcher.launch(&session.session, program, args, step.stdin.as_deref()) {
                Ok(launched) => {
                    let (passed, exit) = match read_to_eof(&launched.pipe, job.work.step_timeout) {
                        Read::Eof => match launched.pid {
                            // With no pid to reap, EOF alone passes the step, as before.
                            None => (true, Exit::Unknown),
                            Some(pid) => {
                                let exit = launcher.wait(pid, budgets.reap);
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
                    // A tool that got less than its whole document fails, whatever it exited with.
                    if !passed || !launched.fed {
                        result = AdminItemResult::Failed(Some(step.step), exit);
                        break;
                    }
                }
                Err(STATUS_CANCELLED) => {
                    // The person closed a dialog macOS raised on its own, so the session is stale.
                    error = Some(FixError::Cancelled);
                    keep = false;
                    break 'items;
                }
                Err(status) => {
                    result = AdminItemResult::Failed(Some(step.step), Exit::Unknown);
                    if !session_refused(status) {
                        break;
                    }
                    // macOS no longer honours the reference: the job stops and the next action asks again.
                    error = Some(FixError::CommandFailed);
                    keep = false;
                    let _ = job.tx.send(Msg::Item(index, result));
                    break 'items;
                }
            }
        }
        let _ = job.tx.send(Msg::Item(index, result));
    }
    (keep.then_some(session), error)
}

/// The session thread: one job at a time over one kept session, until the orders channel closes.
fn serve<L: Launcher>(
    launcher: &L,
    orders: &Receiver<Order>,
    idle: &AtomicBool,
    ttl: Duration,
    budgets: Budgets,
) {
    let mut kept = None;
    while let Ok(order) = orders.recv() {
        match order {
            Order::Run(job) => {
                let (next, error) = work(launcher, &job, kept.take(), ttl, budgets);
                kept = next;
                // Idle before the report, so the engine's next run is never refused as busy.
                idle.store(true, Ordering::SeqCst);
                let _ = job.tx.send(Msg::Finished(error));
            }
            Order::End(reply) => {
                kept = None;
                let _ = reply.send(());
            }
        }
    }
    // The backend is gone, so the session dies with this frame.
    drop(kept);
}

/// The session thread's handles, from the engine's side.
struct SessionThread {
    orders: Sender<Order>,
    /// True while the thread has no job in flight.
    idle: Arc<AtomicBool>,
    handle: JoinHandle<()>,
}

/// Joins a thread that dropped its channel without a report, so the next run spawns a new one.
fn join_dead(slot: &mut Option<SessionThread>) {
    if let Some(dead) = slot.take() {
        let _ = dead.handle.join();
    }
}

/// The sequencer over any `Launcher`: one session thread, one job at a time, and `busy` for a
/// second run while a dialog is open. Dropping the backend closes the orders channel, which ends
/// the thread and the session with it.
pub struct AuthorizationBackend<L: Launcher> {
    launcher: Arc<L>,
    thread: Mutex<Option<SessionThread>>,
    credential_ttl: Duration,
    budgets: Budgets,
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
            thread: Mutex::new(None),
            credential_ttl: CREDENTIAL_TTL,
            budgets: Budgets {
                reap: REAP_BUDGET,
                slack: WORKER_SLACK,
            },
        }
    }

    /// A shorter credential clock for the tests.
    #[cfg(test)]
    pub(super) fn with_credential_ttl(mut self, ttl: Duration) -> Self {
        self.credential_ttl = ttl;
        self
    }

    /// A shorter reap budget and slack for the tests, so a job's budget fits a short clock.
    #[cfg(test)]
    pub(super) fn with_budgets(mut self, reap: Duration, slack: Duration) -> Self {
        self.budgets = Budgets { reap, slack };
        self
    }

    /// Waits for the session thread to finish a job the engine stopped waiting for.
    #[cfg(test)]
    pub(super) fn wait_idle(&self) {
        let idle = self
            .thread
            .lock()
            .ok()
            .and_then(|t| t.as_ref().map(|t| Arc::clone(&t.idle)));
        let Some(idle) = idle else {
            return;
        };
        let deadline = Instant::now() + Duration::from_secs(30);
        while !idle.load(Ordering::SeqCst) && Instant::now() < deadline {
            std::thread::sleep(POLL);
        }
    }

    fn spawn(&self) -> std::io::Result<SessionThread> {
        let (orders, inbox) = mpsc::channel();
        let idle = Arc::new(AtomicBool::new(true));
        let launcher = Arc::clone(&self.launcher);
        let ttl = self.credential_ttl;
        let budgets = self.budgets;
        let handle = {
            let idle = Arc::clone(&idle);
            std::thread::Builder::new()
                .name("talos-admin".to_owned())
                .spawn(move || serve(&*launcher, &inbox, &idle, ttl, budgets))?
        };
        Ok(SessionThread {
            orders,
            idle,
            handle,
        })
    }
}

impl<L: Launcher> AdminBackend for AuthorizationBackend<L> {
    fn run(&self, job: &AdminJob<'_>, running: &Arc<Running>) -> AdminReport {
        let count = job.items.len();
        if running.cancelled() {
            return AdminReport::nothing_ran(count, FixError::Cancelled);
        }
        let Ok(mut slot) = self.thread.try_lock() else {
            return AdminReport::nothing_ran(count, FixError::Busy);
        };
        if slot.as_ref().is_some_and(|t| t.handle.is_finished()) {
            // The thread died with a job; its session died in the unwind.
            join_dead(&mut slot);
        } else if slot
            .as_ref()
            .is_some_and(|t| !t.idle.load(Ordering::SeqCst))
        {
            return AdminReport::nothing_ran(count, FixError::Busy);
        }
        if slot.is_none() {
            match self.spawn() {
                Ok(thread) => *slot = Some(thread),
                Err(_) => return AdminReport::nothing_ran(count, FixError::CommandFailed),
            }
        }
        let Some(thread) = slot.as_ref() else {
            return AdminReport::nothing_ran(count, FixError::CommandFailed);
        };
        let (tx, rx) = mpsc::channel();
        let phase = Arc::new(AtomicU8::new(WAITING));
        thread.idle.store(false, Ordering::SeqCst);
        let order = Order::Run(Job {
            work: Work {
                items: job.items.to_vec(),
                prompt: job.prompt.to_owned(),
                step_timeout: job.step_timeout,
            },
            running: Arc::clone(running),
            phase: Arc::clone(&phase),
            tx,
        });
        if thread.orders.send(order).is_err() {
            return AdminReport::nothing_ran(count, FixError::CommandFailed);
        }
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
                join_dead(&mut slot);
                return AdminReport::nothing_ran(count, FixError::CommandFailed);
            }
            Err(RecvTimeoutError::Timeout) => {
                if phase
                    .compare_exchange(WAITING, ABANDONED, Ordering::SeqCst, Ordering::SeqCst)
                    .is_ok()
                {
                    return AdminReport::nothing_ran(count, FixError::Timeout);
                }
                // The answer won the race, so the thread is launching; wait for its report.
            }
        }
        let steps: usize = job.items.iter().map(|i| i.steps.len()).sum();
        let deadline = Instant::now() + self.budgets.job(steps, job.step_timeout);
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            match rx.recv_timeout(remaining) {
                Ok(Msg::Item(index, result)) => {
                    if let Some(slot) = items.get_mut(index) {
                        *slot = result;
                    }
                }
                Ok(Msg::Finished(error)) => return AdminReport { items, error },
                Ok(Msg::DialogDone) => {}
                Err(RecvTimeoutError::Timeout) => {
                    phase.store(ABANDONED, Ordering::SeqCst);
                    return AdminReport {
                        items,
                        error: Some(FixError::Timeout),
                    };
                }
                Err(RecvTimeoutError::Disconnected) => {
                    join_dead(&mut slot);
                    return AdminReport {
                        items,
                        error: Some(FixError::CommandFailed),
                    };
                }
            }
        }
    }

    fn end_session(&self) {
        // A plan in flight holds the lock; the process exit reclaims the reference then.
        let Ok(slot) = self.thread.try_lock() else {
            return;
        };
        let Some(thread) = slot.as_ref() else {
            return;
        };
        let (reply, done) = mpsc::channel();
        if thread.orders.send(Order::End(reply)).is_ok() {
            // A thread still in a dialog answers late; the process exit reclaims the reference then too.
            let _ = done.recv_timeout(END_BUDGET);
        }
    }
}
