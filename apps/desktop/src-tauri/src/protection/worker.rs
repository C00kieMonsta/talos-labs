//! Resource-bounded child processes. No shell and no inherited provider or proxy credentials.
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use wait_timeout::ChildExt;

pub struct Reply {
    pub code: Option<i32>,
    pub stdout: String,
    pub stopped: Option<&'static str>,
    pub truncated: bool,
}

pub fn run(
    binary: &Path,
    args: &[String],
    cwd: &Path,
    timeout: Duration,
    cancel: &AtomicBool,
) -> Result<Reply, String> {
    run_output(binary, args, cwd, timeout, cancel, None, false)
}

pub fn download(
    binary: &Path,
    args: &[String],
    cwd: &Path,
    timeout: Duration,
    cancel: &AtomicBool,
    output: std::fs::File,
    max_bytes: u64,
) -> Result<Reply, String> {
    if max_bytes == 0 || max_bytes > 3_000_000_000 {
        return Err("invalid_input".into());
    }
    run_output(
        binary,
        args,
        cwd,
        timeout,
        cancel,
        Some((output, max_bytes)),
        false,
    )
}

pub fn scan(
    binary: &Path,
    args: &[String],
    cwd: &Path,
    timeout: Duration,
    cancel: &AtomicBool,
) -> Result<Reply, String> {
    run_output(binary, args, cwd, timeout, cancel, None, true)
}
fn scan_reader(mut reader: impl std::io::Read, matched: &AtomicBool) -> crate::exec::Captured {
    use std::io::{BufRead, Read};
    let mut reader = std::io::BufReader::new(&mut reader);
    let mut kept = Vec::new();
    let mut truncated = false;
    loop {
        let mut line = Vec::new();
        let n = reader
            .by_ref()
            .take((crate::exec::OUTPUT_CAP + 1) as u64)
            .read_until(b'\n', &mut line)
            .unwrap_or(0);
        if n == 0 {
            break;
        }
        if line.ends_with(b" FOUND\n")
            && !line
                .windows(b"Heuristics.Limits.".len())
                .any(|x| x == b"Heuristics.Limits.")
            && !line
                .windows(b"Heuristics.Encrypted.".len())
                .any(|x| x == b"Heuristics.Encrypted.")
        {
            matched.store(true, Ordering::SeqCst);
        }
        let room = crate::exec::OUTPUT_CAP.saturating_sub(kept.len());
        let take = room.min(n);
        kept.extend_from_slice(line.get(..take).unwrap_or_default());
        if take < n {
            truncated = true;
        }
    }
    (kept, truncated)
}
fn run_output(
    binary: &Path,
    args: &[String],
    cwd: &Path,
    timeout: Duration,
    cancel: &AtomicBool,
    output: Option<(std::fs::File, u64)>,
    stop_on_match: bool,
) -> Result<Reply, String> {
    if cancel.load(Ordering::SeqCst) {
        return Err("cancelled".into());
    }
    let mut command = Command::new(binary);
    command
        .args(args)
        .current_dir(cwd)
        .env_clear()
        .env("PATH", crate::exec::PATH_ENV)
        .env("LANG", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let max_bytes = output.as_ref().map(|(_, max)| *max);
    if let Some((file, _)) = output {
        command.stdout(Stdio::from(file));
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // SAFETY: only async-signal-safe libc calls run between fork and exec.
        unsafe {
            command.pre_exec(move || {
                if let Some(max_bytes) = max_bytes {
                    let limit = libc::rlimit {
                        rlim_cur: max_bytes,
                        rlim_max: max_bytes,
                    };
                    if libc::setrlimit(libc::RLIMIT_FSIZE, &limit) != 0 {
                        return Err(std::io::Error::last_os_error());
                    }
                }
                let cpu = libc::rlimit {
                    rlim_cur: 120,
                    rlim_max: 120,
                };
                let files = libc::rlimit {
                    rlim_cur: 128,
                    rlim_max: 128,
                };
                if libc::setrlimit(libc::RLIMIT_CPU, &cpu) != 0
                    || libc::setrlimit(libc::RLIMIT_NOFILE, &files) != 0
                {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
    let mut child = command
        .spawn()
        .map_err(|_| "engine_unavailable".to_owned())?;
    let matched = Arc::new(AtomicBool::new(false));
    let flag = matched.clone();
    let stdout = child.stdout.take().and_then(|reader| {
        if stop_on_match {
            std::thread::Builder::new()
                .name("talos-detection-output".into())
                .spawn(move || scan_reader(reader, &flag))
                .ok()
        } else {
            crate::exec::spawn_reader(reader)
        }
    });
    let stderr = child.stderr.take().and_then(crate::exec::spawn_reader);
    let started = Instant::now();
    let mut stopped = None;
    let code = loop {
        if cancel.load(Ordering::SeqCst) {
            stopped = Some("cancelled");
            break None;
        }
        if matched.load(Ordering::SeqCst) {
            stopped = Some("detection");
            break None;
        }
        if started.elapsed() >= timeout {
            stopped = Some("timeout");
            break None;
        }
        match child.wait_timeout(Duration::from_millis(100)) {
            Ok(Some(status)) => break status.code(),
            Ok(None) => {}
            Err(_) => {
                stopped = Some("engine_failed");
                break None;
            }
        }
    };
    if stopped.is_some() {
        let _ = child.kill();
        let _ = child.wait();
    }
    let (bytes, out_cut) = crate::exec::join(stdout);
    let (_, err_cut) = crate::exec::join(stderr);
    Ok(Reply {
        code,
        stdout: String::from_utf8_lossy(&bytes).into_owned(),
        stopped,
        truncated: out_cut || err_cut,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_detection_wakes_the_early_review_path() {
        for (line, expected) in [
            ("/snapshot: Win.Test.EICAR FOUND\n", true),
            ("/snapshot: Heuristics.Limits.Exceeded FOUND\n", false),
            ("/snapshot: Heuristics.Encrypted.Zip FOUND\n", false),
            ("/snapshot: OK\n", false),
        ] {
            let flag = AtomicBool::new(false);
            let (bytes, cut) = scan_reader(line.as_bytes(), &flag);
            assert_eq!(flag.load(Ordering::SeqCst), expected);
            assert_eq!(bytes, line.as_bytes());
            assert!(!cut);
        }
    }
    #[test]
    fn oversized_scanner_output_is_bounded_and_marked_incomplete() {
        let line = vec![b'x'; crate::exec::OUTPUT_CAP + 2];
        let (bytes, cut) = scan_reader(line.as_slice(), &AtomicBool::new(false));
        assert_eq!(bytes.len(), crate::exec::OUTPUT_CAP);
        assert!(cut);
    }
}
