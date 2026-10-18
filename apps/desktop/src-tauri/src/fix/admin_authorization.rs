//! Authorization Services from the app itself: one `AuthorizationRef` per plan or batch, one
//! `AuthorizationExecuteWithPrivileges` per catalogue step with the absolute path and literal argv.
//! The reference lives on a worker thread and is freed with `kAuthorizationFlagDestroyRights`
//! on every exit path; it never reaches `Running` or the `PlanStore`.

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
    ) -> Result<OwnedFd, i32>;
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

    fn launch(&self, session: &Held, program: &str, args: &[String]) -> Result<OwnedFd, i32> {
        check_step(program, args)?;
        let auth = session.0.as_ref().ok_or(STATUS_TOOL_EXECUTE_FAILURE)?;
        let file = auth
            .execute_with_privileges_piped(program, args, Flags::DEFAULTS)
            .map_err(|e| e.code())?;
        let fd = OwnedFd::from(file);
        // SAFETY: shutdown(2) on a descriptor this process owns; ENOTSOCK is harmless and ignored.
        unsafe {
            libc::shutdown(fd.as_raw_fd(), libc::SHUT_WR);
        }
        Ok(fd)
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
                result = AdminItemResult::Failed(Some(step.step));
                break;
            };
            match launcher.launch(&session, program, args) {
                Ok(fd) => match read_to_eof(&fd, job.step_timeout) {
                    Read::Eof => {}
                    Read::Timeout | Read::Error => {
                        result = AdminItemResult::Failed(Some(step.step));
                        break;
                    }
                },
                Err(STATUS_CANCELLED) => {
                    error = Some(FixError::Cancelled);
                    break 'items;
                }
                Err(_) => {
                    result = AdminItemResult::Failed(Some(step.step));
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
        let deadline = Instant::now() + job.step_timeout * steps as u32 + WORKER_SLACK;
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
