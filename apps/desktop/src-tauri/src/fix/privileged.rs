//! User-level runner and the shared timeouts; the admin backends are `admin_*`.

use std::process::{Child, Command, ExitStatus, Stdio};
use std::time::{Duration, Instant};

use wait_timeout::ChildExt;

use super::FixError;
use super::plan::Running;

pub const PATH_ENV: &str = "/usr/bin:/bin:/usr/sbin:/sbin";
/// Long enough for the password dialog to sit open while the user types.
pub const ADMIN_TIMEOUT: Duration = Duration::from_secs(120);
pub const USER_TIMEOUT: Duration = Duration::from_secs(30);
/// How long one admin launch may hold its pipe open after the dialog.
pub const STEP_TIMEOUT: Duration = Duration::from_secs(15);
const POLL: Duration = Duration::from_millis(200);

/// `ADMIN_TIMEOUT` plus 15 s per admin item: 17 items give 375 s. The osascript fallback's child timeout.
pub fn batch_timeout(admin_items: usize) -> Duration {
    ADMIN_TIMEOUT + STEP_TIMEOUT * admin_items as u32
}

enum Stop {
    Timeout,
    Cancelled,
}

fn wait(
    child: &mut Child,
    timeout: Duration,
    running: &Running,
) -> std::io::Result<Result<ExitStatus, Stop>> {
    let deadline = Instant::now() + timeout;
    loop {
        if running.cancelled() {
            return Ok(Err(Stop::Cancelled));
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Ok(Err(Stop::Timeout));
        }
        if let Some(status) = child.wait_timeout(remaining.min(POLL))? {
            return Ok(Ok(status));
        }
    }
}

pub(super) fn clean_command(program: &str, args: &[String]) -> Command {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .env_clear()
        .env("PATH", PATH_ENV)
        .env("LANG", "C")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    cmd
}

pub struct Finished {
    pub status: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

pub(super) fn finish(
    mut child: Child,
    timeout: Duration,
    running: &Running,
) -> Result<Finished, FixError> {
    if let Ok(mut pid) = running.child_pid.lock() {
        *pid = Some(child.id());
    }
    let waited = wait(&mut child, timeout, running);
    if let Ok(mut pid) = running.child_pid.lock() {
        *pid = None;
    }
    match waited {
        Ok(Ok(_)) => {}
        Ok(Err(stop)) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(match stop {
                Stop::Timeout => FixError::Timeout,
                Stop::Cancelled => FixError::Cancelled,
            });
        }
        Err(_) => {
            let _ = child.kill();
            return Err(FixError::CommandFailed);
        }
    }
    let out = child
        .wait_with_output()
        .map_err(|_| FixError::CommandFailed)?;
    Ok(Finished {
        status: out.status.code(),
        stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
    })
}

/// Spawns an absolute program with explicit args and a clean environment. No shell.
pub fn run_user(tokens: &[String], running: &Running) -> Result<Finished, FixError> {
    let (program, args) = tokens.split_first().ok_or(FixError::CommandFailed)?;
    if running.cancelled() {
        return Err(FixError::Cancelled);
    }
    let child = clean_command(program, args)
        .stdin(Stdio::null())
        .spawn()
        .map_err(|_| FixError::CommandFailed)?;
    finish(child, USER_TIMEOUT, running)
}

/// A read-only user-level command at preview time, with a throwaway cancel handle.
pub fn read_user(tokens: &[String]) -> Result<Finished, FixError> {
    run_user(tokens, &Running::default())
}
