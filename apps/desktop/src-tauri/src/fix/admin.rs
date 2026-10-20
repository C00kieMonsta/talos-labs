//! The admin backend: what the engine hands to macOS for a plan's admin steps, and what comes back.

use std::sync::Arc;
use std::time::Duration;

use super::FixError;
use super::admin_authorization::Exit;
use super::plan::Running;
use crate::journal::FixBackend;

/// `errAuthorizationInvalidRef`: the reference is no longer one authd knows.
pub const STATUS_INVALID_REF: i32 = -60002;
/// `errAuthorizationDenied`: authd refused the right.
pub const STATUS_DENIED: i32 = -60005;
/// `errAuthorizationCanceled`: the person closed the dialog.
pub const STATUS_CANCELLED: i32 = -60006;
/// `errAuthorizationToolExecuteFailure`: the launch itself failed.
pub const STATUS_TOOL_EXECUTE_FAILURE: i32 = -60031;

/// One concrete command: the catalogue step it came from, the absolute program and its literal argv.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AdminStep {
    pub step: usize,
    pub tokens: Vec<String>,
    /// Honoured by the osascript shell line and by the reaped status of a launch.
    pub tolerate_exit: Option<i32>,
    /// 017 only: the plan's document, written on the launch's socket and nowhere else.
    pub stdin: Option<Arc<[u8]>>,
}

/// One plan in a batch, or the whole plan on the single path.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AdminItem {
    pub steps: Vec<AdminStep>,
}

impl AdminItem {
    /// Steps in order, with the step index they belong to, as `run::apply` builds them.
    pub fn from_plan(plan: &super::plan::Plan) -> Self {
        let steps = plan
            .spec
            .steps
            .iter()
            .enumerate()
            .flat_map(|(i, step)| {
                plan.bound
                    .commands(step)
                    .into_iter()
                    .map(move |tokens| AdminStep {
                        step: i,
                        tokens,
                        tolerate_exit: step.tolerate_exit,
                        stdin: plan.bound.stdin_bytes(step),
                    })
            })
            .collect();
        AdminItem { steps }
    }
}

pub struct AdminJob<'a> {
    pub items: &'a [AdminItem],
    pub prompt: &'a str,
    /// How long the dialog may stay unanswered.
    pub dialog_timeout: Duration,
    /// How long one launched tool may hold its pipe open.
    pub step_timeout: Duration,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AdminItemResult {
    Done,
    /// The step index when the launch itself failed (`None` when only the osascript marker said
    /// so) and the reaped exit; the osascript backend has none, so it says `Unknown`.
    Failed(Option<usize>, Exit),
    NotRun,
}

/// Per-item results in job order, plus the error that stopped the job early, if any.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AdminReport {
    pub items: Vec<AdminItemResult>,
    pub error: Option<FixError>,
}

impl AdminReport {
    /// Nothing ran: every item `NotRun` and the error that stopped the job.
    pub fn nothing_ran(items: usize, error: FixError) -> Self {
        AdminReport {
            items: vec![AdminItemResult::NotRun; items],
            error: Some(error),
        }
    }
}

pub trait AdminBackend: Send + Sync {
    fn run(&self, job: &AdminJob<'_>, running: &Arc<Running>) -> AdminReport;
    /// Frees any authorization kept between plans; the next admin action asks macOS again.
    fn end_session(&self) {}
}

/// For the app's exit path: frees the compiled-in backend's session, if it keeps one.
pub fn end_session() {
    default_backend().end_session();
}

/// -60006 is the person closing the dialog; every other non-zero status is `command_failed`.
pub fn classify_status(status: i32) -> Result<(), FixError> {
    match status {
        0 => Ok(()),
        STATUS_CANCELLED => Err(FixError::Cancelled),
        _ => Err(FixError::CommandFailed),
    }
}

/// The compiled-in backend. One line to switch.
#[cfg(feature = "admin-osascript")]
pub fn default_backend() -> &'static dyn AdminBackend {
    static BACKEND: super::admin_osascript::OsascriptBackend =
        super::admin_osascript::OsascriptBackend;
    &BACKEND
}

/// The compiled-in backend. One line to switch.
#[cfg(not(feature = "admin-osascript"))]
pub fn default_backend() -> &'static dyn AdminBackend {
    static BACKEND: std::sync::LazyLock<super::admin_authorization::Authorization> =
        std::sync::LazyLock::new(super::admin_authorization::Authorization::new);
    &*BACKEND
}

/// The journal's word for the compiled-in admin backend.
#[cfg(feature = "admin-osascript")]
pub fn default_backend_word() -> FixBackend {
    FixBackend::Osascript
}

/// The journal's word for the compiled-in admin backend.
#[cfg(not(feature = "admin-osascript"))]
pub fn default_backend_word() -> FixBackend {
    FixBackend::Authorization
}

/// The journal's backend word for a run: the admin backend when the plan needed the dialog, else `user`.
pub fn backend_word(admin: bool) -> FixBackend {
    if admin {
        default_backend_word()
    } else {
        FixBackend::User
    }
}
