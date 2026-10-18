//! Authorization Services from the app itself: one `AuthorizationRef` per plan or batch, one
//! `AuthorizationExecuteWithPrivileges` per catalogue step with the absolute path and literal argv.
//! The reference lives on a worker thread and is freed with `kAuthorizationFlagDestroyRights`
//! on every exit path; it never reaches `Running` or the `PlanStore`.

use std::os::fd::{AsRawFd, OwnedFd};
use std::sync::atomic::{AtomicBool, Ordering};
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

/// Reads the pipe to EOF within `budget`. False when the tool still held it open at the deadline.
fn read_to_eof(fd: &OwnedFd, budget: Duration) -> bool {
    let deadline = Instant::now() + budget;
    let mut chunk = [0u8; 1024];
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return false;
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
            return true;
        }
        if ready == 0 {
            continue;
        }
        // SAFETY: the buffer is valid for its length and the descriptor is open.
        let n = unsafe { libc::read(fd.as_raw_fd(), chunk.as_mut_ptr().cast(), chunk.len()) };
        if n == 0 {
            return true;
        }
        if n < 0 {
            let err = std::io::Error::last_os_error();
            if matches!(
                err.kind(),
                std::io::ErrorKind::Interrupted | std::io::ErrorKind::WouldBlock
            ) {
                continue;
            }
            return true;
        }
    }
}

/// The worker: authorize once, then launch every step in order. The session dies with this frame.
fn work<L: Launcher>(
    launcher: &L,
    items: &[AdminItem],
    prompt: &str,
    step_timeout: Duration,
    running: &Running,
    abandoned: &AtomicBool,
    tx: &Sender<Msg>,
) {
    let session = match launcher.authorize(prompt) {
        Ok(session) => session,
        Err(status) => {
            let error = classify_status(status)
                .err()
                .unwrap_or(FixError::CommandFailed);
            let _ = tx.send(Msg::Finished(Some(error)));
            return;
        }
    };
    let _ = tx.send(Msg::DialogDone);
    let mut error = None;
    'items: for (index, item) in items.iter().enumerate() {
        let mut result = AdminItemResult::Done;
        for step in &item.steps {
            if abandoned.load(Ordering::SeqCst) {
                break 'items;
            }
            if running.cancelled() {
                error = Some(FixError::Cancelled);
                break 'items;
            }
            let Some((program, args)) = step.tokens.split_first() else {
                result = AdminItemResult::Failed(Some(step.step));
                break;
            };
            match launcher.launch(&session, program, args) {
                Ok(fd) => {
                    if !read_to_eof(&fd, step_timeout) {
                        result = AdminItemResult::Failed(Some(step.step));
                        break;
                    }
                }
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
        }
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
        let abandoned = Arc::new(AtomicBool::new(false));
        let spawned = {
            let launcher = Arc::clone(&self.launcher);
            let items = job.items.to_vec();
            let prompt = job.prompt.to_owned();
            let step_timeout = job.step_timeout;
            let running = Arc::clone(running);
            let abandoned = Arc::clone(&abandoned);
            std::thread::Builder::new()
                .name("talos-admin".to_owned())
                .spawn(move || {
                    work(
                        &*launcher,
                        &items,
                        &prompt,
                        step_timeout,
                        &running,
                        &abandoned,
                        &tx,
                    )
                })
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
            Ok(Msg::Item(..)) | Err(RecvTimeoutError::Disconnected) => {
                return AdminReport::nothing_ran(count, FixError::CommandFailed);
            }
            Err(RecvTimeoutError::Timeout) => {
                abandoned.store(true, Ordering::SeqCst);
                return AdminReport::nothing_ran(count, FixError::Timeout);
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
                    abandoned.store(true, Ordering::SeqCst);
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
