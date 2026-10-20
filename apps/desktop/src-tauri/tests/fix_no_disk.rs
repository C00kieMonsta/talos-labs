//! The 017 policy document never touches disk: it lives in the plan and goes to the tool's stdin
//! over the launch socket. A grep over the modules that build and send it, and a runtime run of
//! the admin engine with TMPDIR and HOME pointed at empty folders that must stay empty.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing
)]

use std::os::fd::{AsFd, OwnedFd};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use talos_desktop_lib::fix::account_policy::{Capture, Direction, parse, plan};
use talos_desktop_lib::fix::admin::{
    AdminBackend, AdminItem, AdminItemResult, AdminJob, AdminStep,
};
use talos_desktop_lib::fix::admin_authorization::{
    AuthorizationBackend, FEED_BUDGET, Launched, Launcher, close_write, feed,
};
use talos_desktop_lib::fix::plan::Running;

const SCANNED: [&str; 4] = [
    "src/fix/account_policy.rs",
    "src/fix/admin_authorization.rs",
    "src/fix/admin.rs",
    "src/fix/run.rs",
];

const NEVER: [&str; 9] = [
    "std::fs::write",
    "File::create",
    "OpenOptions",
    "tempfile",
    "temp_dir",
    "TMPDIR",
    "/tmp",
    "mkdtemp",
    "mkdirat",
];

/// The file up to its first inline test module, as `tests/fix_no_shell.rs` reads it.
fn body(file: &str, text: &str) -> String {
    let marker = "#[cfg(test)]\nmod ";
    let mut end = text.len();
    let mut from = 0;
    while let Some(at) = text.get(from..).and_then(|rest| rest.find(marker)) {
        let start = from + at;
        let line = text
            .get(start + marker.len()..)
            .and_then(|rest| rest.lines().next())
            .unwrap_or("");
        if line.trim_end().ends_with('{') {
            end = start;
            break;
        }
        from = start + marker.len();
    }
    let body = text.get(..end).unwrap().to_owned();
    assert!(
        body.lines().count() > 20,
        "{file}: the scanned body is too short to be the whole file"
    );
    body
}

#[test]
fn the_modules_that_carry_the_document_write_no_file() {
    for file in SCANNED {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(file);
        let text = std::fs::read_to_string(&path).unwrap();
        for (number, line) in body(file, &text).lines().enumerate() {
            for needle in NEVER {
                assert!(
                    !line.contains(needle),
                    "{file}:{}: `{needle}` is not allowed where the 017 document travels",
                    number + 1
                );
            }
        }
    }
}

/// Apple's layout without root: one end of a socketpair is the tool's stdin and stdout.
struct SocketLauncher {
    children: Mutex<Vec<Child>>,
}

impl Drop for SocketLauncher {
    fn drop(&mut self) {
        for child in self.children.lock().unwrap().iter_mut() {
            let _ = child.wait();
        }
    }
}

impl Launcher for SocketLauncher {
    type Session = ();

    fn authorize(&self, _prompt: &str) -> Result<(), i32> {
        Ok(())
    }

    fn launch(
        &self,
        _session: &(),
        program: &str,
        args: &[String],
        stdin: Option<&[u8]>,
    ) -> Result<Launched, i32> {
        let (ours, theirs) = UnixStream::pair().map_err(|_| -60031)?;
        let out = theirs.try_clone().map_err(|_| -60031)?;
        let child = Command::new(program)
            .args(args)
            .stdin(Stdio::from(OwnedFd::from(theirs)))
            .stdout(Stdio::from(OwnedFd::from(out)))
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| -60031)?;
        self.children.lock().unwrap().push(child);
        let fed = stdin.is_none_or(|bytes| feed(ours.as_fd(), bytes, FEED_BUDGET));
        close_write(ours.as_fd());
        Ok(Launched {
            pipe: OwnedFd::from(ours),
            pid: None,
            fed,
        })
    }
}

fn empty_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("talos-no-disk-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn is_empty(dir: &Path) -> bool {
    std::fs::read_dir(dir).unwrap().next().is_none()
}

#[test]
fn a_017_run_leaves_tmpdir_and_home_empty() {
    let tmp = empty_dir("tmp");
    let home = empty_dir("home");
    // SAFETY: the only test in this binary that reads or writes the environment.
    unsafe {
        std::env::set_var("TMPDIR", &tmp);
        std::env::set_var("HOME", &home);
    }
    let stock = include_str!("fixtures/pwpolicy.txt");
    let capture = parse(&Capture {
        status: Some(0),
        stdout: stock.to_owned(),
    })
    .unwrap();
    let input = plan(Direction::Add, &capture).unwrap();
    let item = AdminItem {
        steps: vec![AdminStep {
            step: 0,
            tokens: ["/usr/bin/shasum", "-a", "256", "/dev/stdin"]
                .iter()
                .map(|s| (*s).to_owned())
                .collect(),
            tolerate_exit: None,
            stdin: Some(Arc::clone(&input.payload)),
        }],
    };
    let backend = AuthorizationBackend::with(SocketLauncher {
        children: Mutex::new(Vec::new()),
    });
    let report = backend.run(
        &AdminJob {
            items: std::slice::from_ref(&item),
            prompt: "Talos Labs wants to test.",
            dialog_timeout: Duration::from_secs(5),
            step_timeout: Duration::from_secs(5),
        },
        &Arc::new(Running::default()),
    );
    backend.end_session();
    assert_eq!(report.items, [AdminItemResult::Done]);
    assert!(is_empty(&tmp), "nothing was written under TMPDIR");
    assert!(is_empty(&home), "nothing was written under HOME");
    let _ = std::fs::remove_dir_all(&tmp);
    let _ = std::fs::remove_dir_all(&home);
}
