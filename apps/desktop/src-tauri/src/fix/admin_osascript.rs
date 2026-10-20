//! The osascript fallback: one `do shell script ... with administrator privileges` per plan or batch.
//! Compiled under the `admin-osascript` feature and for the tests; the default build has no shell text.

use std::io::Write;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use super::FixError;
use super::admin::{AdminBackend, AdminItem, AdminItemResult, AdminJob, AdminReport};
use super::admin_authorization::Exit;
use super::plan::Running;
use super::privileged::{ADMIN_TIMEOUT, Finished, batch_timeout, clean_command, finish};

pub const OSASCRIPT: &str = "/usr/bin/osascript";
/// Step markers: step N exits with 10 + N.
pub const MARKER_BASE: i32 = 10;

pub fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

pub fn as_quote(s: &str) -> String {
    s.replace('\\', r"\\").replace('"', r#"\""#)
}

/// One shell line per step: quoted program and args, then the exit marker so Rust learns which step failed.
pub fn shell_line(index: usize, tokens: &[String], tolerate_exit: Option<i32>) -> String {
    let cmd = tokens
        .iter()
        .map(|t| sh_quote(t))
        .collect::<Vec<_>>()
        .join(" ");
    let marker = MARKER_BASE as usize + index;
    match tolerate_exit {
        Some(code) => format!("{cmd} || test $? -eq {code} || exit {marker}"),
        None => format!("{cmd} || exit {marker}"),
    }
}

pub fn admin_source(lines: &[String], prompt: &str) -> String {
    format!(
        "do shell script \"{}\" with prompt \"{}\" with administrator privileges",
        as_quote(&lines.join("; ")),
        as_quote(prompt)
    )
}

/// The batch variant: stdout comes back with its LF intact instead of CR.
pub fn admin_source_batch(lines: &[String], prompt: &str) -> String {
    format!(
        "{} without altering line endings",
        admin_source(lines, prompt)
    )
}

/// What a finished admin run means, from osascript's stderr and exit status.
pub fn classify(stderr: &str, status: Option<i32>) -> Result<(), (FixError, Option<usize>)> {
    if status == Some(0) {
        return Ok(());
    }
    if stderr.contains("(-128)") || stderr.contains("(-60006)") || stderr.contains("User canceled")
    {
        return Err((FixError::Cancelled, None));
    }
    let wrong = regex::Regex::new(r"(?i)administrator user ?name or password was incorrect")
        .ok()
        .is_some_and(|re| re.is_match(stderr));
    if stderr.contains("(-60005)") || wrong {
        return Err((FixError::WrongPassword, None));
    }
    let step = regex::Regex::new(r"\((\d+)\)\s*$")
        .ok()
        .and_then(|re| re.captures(stderr.trim_end()))
        .and_then(|c| c.get(1))
        .and_then(|m| m.as_str().parse::<i32>().ok())
        .filter(|code| (MARKER_BASE..MARKER_BASE + 10).contains(code))
        .map(|code| (code - MARKER_BASE) as usize);
    Err((FixError::CommandFailed, step))
}

/// One subshell per item; every command silenced; one report line per item.
pub fn item_block(index: usize, lines: &[String]) -> String {
    let silenced = lines
        .iter()
        .map(|l| format!("{{ {l}; }} >/dev/null 2>&1"))
        .collect::<Vec<_>>()
        .join("; ");
    format!("( {silenced} ); echo R {index} $?")
}

/// Ordered item blocks, then `exit 0` so the script's own status is always success and stdout comes back.
pub fn batch_script(blocks: &[String]) -> Vec<String> {
    blocks
        .iter()
        .cloned()
        .chain(std::iter::once("exit 0".to_owned()))
        .collect()
}

/// "R <item> <code>" lines, split on CR, LF or CRLF; anything else is ignored. None when an item has no line.
pub fn parse_markers(stdout: &str, items: usize) -> Vec<Option<i32>> {
    let mut codes = vec![None; items];
    for line in stdout.split(['\r', '\n']) {
        let mut parts = line.trim().split(' ');
        let (Some("R"), Some(index), Some(code), None) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            continue;
        };
        let (Ok(index), Ok(code)) = (index.parse::<usize>(), code.parse::<i32>()) else {
            continue;
        };
        if let Some(slot) = codes.get_mut(index) {
            *slot = Some(code);
        }
    }
    codes
}

/// The shell lines of one item, in step order.
pub fn item_lines(item: &AdminItem) -> Vec<String> {
    item.steps
        .iter()
        .map(|s| shell_line(s.step, &s.tokens, s.tolerate_exit))
        .collect()
}

/// The shell lines of a plan, in step order.
pub fn plan_lines(plan: &super::plan::Plan) -> Vec<String> {
    item_lines(&AdminItem::from_plan(plan))
}

/// An item's `R` code: 0 is done, a marker names the step, anything else failed without one.
/// The shell line hides the tool's own status, so the exit word is always `Unknown`.
pub fn outcome_for_code(code: Option<i32>) -> AdminItemResult {
    match code {
        Some(0) => AdminItemResult::Done,
        Some(c) if (MARKER_BASE..MARKER_BASE + 10).contains(&c) => {
            AdminItemResult::Failed(Some((c - MARKER_BASE) as usize), Exit::Unknown)
        }
        _ => AdminItemResult::Failed(None, Exit::Unknown),
    }
}

fn run_osascript(
    source: &str,
    timeout: Duration,
    running: &Arc<Running>,
) -> Result<Finished, (FixError, Option<usize>)> {
    if running.cancelled() {
        return Err((FixError::Cancelled, None));
    }
    let mut child = clean_command(OSASCRIPT, &[])
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|_| (FixError::CommandFailed, None))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(source.as_bytes());
    }
    let done = finish(child, timeout, running).map_err(|e| (e, None))?;
    classify(&done.stderr, done.status)?;
    Ok(done)
}

/// The source `run` hands to osascript: one item takes the plain script, more take the marker script.
pub fn job_source(items: &[AdminItem], prompt: &str) -> String {
    match items {
        [item] => admin_source(&item_lines(item), prompt),
        items => {
            let blocks: Vec<String> = items
                .iter()
                .enumerate()
                .map(|(i, item)| item_block(i, &item_lines(item)))
                .collect();
            admin_source_batch(&batch_script(&blocks), prompt)
        }
    }
}

/// One osascript for a whole plan or batch; the shell markers name the failing step.
pub struct OsascriptBackend;

impl OsascriptBackend {
    fn run_single(&self, item: &AdminItem, prompt: &str, running: &Arc<Running>) -> AdminReport {
        let source = job_source(std::slice::from_ref(item), prompt);
        match run_osascript(&source, ADMIN_TIMEOUT, running) {
            Ok(_) => AdminReport {
                items: vec![AdminItemResult::Done],
                error: None,
            },
            Err((FixError::CommandFailed, step)) => AdminReport {
                items: vec![AdminItemResult::Failed(step, Exit::Unknown)],
                error: None,
            },
            Err((err, _)) => AdminReport::nothing_ran(1, err),
        }
    }

    fn run_batch(&self, items: &[AdminItem], prompt: &str, running: &Arc<Running>) -> AdminReport {
        let source = job_source(items, prompt);
        match run_osascript(&source, batch_timeout(items.len()), running) {
            Ok(done) => AdminReport {
                items: parse_markers(&done.stdout, items.len())
                    .into_iter()
                    .map(outcome_for_code)
                    .collect(),
                error: None,
            },
            Err((err, _)) => AdminReport::nothing_ran(items.len(), err),
        }
    }
}

impl AdminBackend for OsascriptBackend {
    fn run(&self, job: &AdminJob<'_>, running: &Arc<Running>) -> AdminReport {
        // `do shell script` gives the tool no stdin the app can feed, so 017 never runs here.
        if job
            .items
            .iter()
            .any(|item| item.steps.iter().any(|s| s.stdin.is_some()))
        {
            return AdminReport::nothing_ran(job.items.len(), FixError::CommandFailed);
        }
        match job.items {
            [] => AdminReport {
                items: Vec::new(),
                error: None,
            },
            // A batch of one item needs no markers, so it takes the single-plan script on purpose.
            [item] => self.run_single(item, job.prompt, running),
            items => self.run_batch(items, job.prompt, running),
        }
    }
}
