//! The Claude plan route: Anthropic's own Claude Code program, verified by codesign before every
//! spawn, run with a Talos-owned config folder, a scrubbed environment and no shell.
//!
//! Layout under `<app_data>/claude-code/`: `config/` (CLAUDE_CONFIG_DIR), `versions/<v>` and
//! `installed.json`. HOME and USER are the real account's, so the login keychain is reachable.
//! Each explanation gets a fresh 0700 cwd under `/private/tmp`; the probes run in `config/`.
//! The chat keeps one child alive across turns (`ChatSession`): same checks, same env, one
//! JSON line per turn on stdin, ended by closing stdin.

use std::io::{Read, Write};
use std::os::fd::{AsRawFd, FromRawFd};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, SyncSender, TrySendError};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, TryLockError};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use wait_timeout::ChildExt;

use super::claude_stream::{self, Classified, Parsed};
use super::engine::{GenerateRequest, StreamPayload, valid_id};
use super::partial_json;
use super::protocol::Task;
use super::provider::{
    CONNECT_DEADLINE, ConnectJob, ConnectOutcome, ConnectPoll, ProviderState, ProviderStatus,
    Stage, lock,
};
use super::schemas;
use crate::exec::{self, Bin};

pub const IDENTITY: &str = "Developer ID Application: Anthropic PBC (Q6L2SF6YDW)";
/// The codesign requirement every binary must satisfy before it is spawned.
pub const REQUIREMENT: &str = "identifier \"com.anthropic.claude-code\" and anchor apple generic and certificate leaf[subject.OU] = \"Q6L2SF6YDW\"";
pub const MIN_VERSION: Version = Version(2, 1, 259);
pub const RELEASES_BASE: &str = "https://downloads.claude.ai/claude-code-releases";
pub const MAX_INSTRUCTIONS_CHARS: usize = 40_000;
pub const MAX_PROMPT_CHARS: usize = 60_000;
pub const FIRST_PARTIAL_TIMEOUT: Duration = Duration::from_secs(60);
pub const WHOLE_TIMEOUT: Duration = Duration::from_secs(180);
pub const PARTIAL_INTERVAL: Duration = Duration::from_millis(80);
const SHORT_TIMEOUT: Duration = Duration::from_secs(15);
const AUTH_TTL_AVAILABLE: Duration = Duration::from_secs(600);
const AUTH_TTL_OTHER: Duration = Duration::from_secs(10);
/// How long a `limit_reached` without a reset time is believed.
const LIMIT_TTL: Duration = Duration::from_secs(300);
const DOWNLOAD_LIMIT: u64 = 1024 * 1024 * 1024;

/// Offered in every build since the sign-in was verified live on 2026-10-17. Setting
/// `TALOS_CLAUDE_PLAN_OFF` to any value at build time is the kill switch for a build that must
/// not offer it; the row then reads "Not available yet".
pub fn offered() -> bool {
    offered_given(option_env!("TALOS_CLAUDE_PLAN_OFF"))
}

/// The kill switch rule on its own: any value, even empty, turns the provider off.
pub(crate) fn offered_given(kill_switch: Option<&str>) -> bool {
    kill_switch.is_none()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Version(pub u32, pub u32, pub u32);

impl Version {
    /// "2.1.287", "2.1.287 (Claude Code)" or "v2.1.287".
    pub fn parse(text: &str) -> Option<Version> {
        let first = text.split_whitespace().next()?;
        let first = first.strip_prefix('v').unwrap_or(first);
        let mut parts = first.split('.');
        let major = parts.next()?.parse().ok()?;
        let minor = parts.next()?.parse().ok()?;
        let patch = parts.next()?.parse().ok()?;
        if parts.next().is_some() {
            return None;
        }
        Some(Version(major, minor, patch))
    }

    pub fn supported(self) -> bool {
        self >= MIN_VERSION
    }
}

impl std::fmt::Display for Version {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}.{}.{}", self.0, self.1, self.2)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Dirs {
    pub root: PathBuf,
    pub config: PathBuf,
    pub versions: PathBuf,
    pub installed: PathBuf,
}

impl Dirs {
    pub fn under(app_data: &Path) -> Dirs {
        let root = app_data.join("claude-code");
        Dirs {
            config: root.join("config"),
            versions: root.join("versions"),
            installed: root.join("installed.json"),
            root,
        }
    }

    /// Creates the folders with owner-only permissions.
    pub fn ensure(&self) -> std::io::Result<()> {
        for dir in [&self.root, &self.config, &self.versions] {
            create_private_dir(dir)?;
        }
        Ok(())
    }
}

/// The account Talos runs as: its home folder and user name from the password database, with
/// the process environment as the fallback. Never taken from the webview.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Account {
    pub home: PathBuf,
    pub user: String,
}

/// Resolved once per process. Claude Code keeps the plan credential in the login keychain, which
/// the Security framework finds under the real `$HOME/Library/Keychains` and files under `$USER`;
/// a made-up HOME gets "Keychain Not Found" and the sign-in is lost.
pub fn account() -> Option<Account> {
    static ACCOUNT: OnceLock<Option<Account>> = OnceLock::new();
    ACCOUNT.get_or_init(resolve_account).clone()
}

fn resolve_account() -> Option<Account> {
    let passwd = passwd_entry();
    let home = passwd
        .as_ref()
        .map(|(_, dir)| dir.clone())
        .filter(|dir| !dir.as_os_str().is_empty())
        .or_else(|| std::env::var_os("HOME").map(PathBuf::from))
        .filter(|dir| !dir.as_os_str().is_empty())?;
    let user = passwd
        .map(|(name, _)| name)
        .filter(|name| !name.is_empty())
        .or_else(|| std::env::var("USER").ok())
        .or_else(|| std::env::var("LOGNAME").ok())
        .filter(|name| !name.is_empty())?;
    Some(Account { home, user })
}

/// `pw_name` and `pw_dir` for the current uid.
fn passwd_entry() -> Option<(String, PathBuf)> {
    use std::ffi::CStr;
    let mut buf = vec![0 as libc::c_char; 16 * 1024];
    // SAFETY: passwd is plain data, so a zeroed value is valid until getpwuid_r fills it.
    let mut pwd: libc::passwd = unsafe { std::mem::zeroed() };
    let mut result: *mut libc::passwd = std::ptr::null_mut();
    // SAFETY: the buffer outlives every read of the entry, and the fields are only read when
    // the call succeeded and set `result`.
    let rc = unsafe {
        libc::getpwuid_r(
            libc::getuid(),
            &mut pwd,
            buf.as_mut_ptr(),
            buf.len(),
            &mut result,
        )
    };
    if rc != 0 || result.is_null() || pwd.pw_name.is_null() || pwd.pw_dir.is_null() {
        return None;
    }
    // SAFETY: both pointers are into `buf`, which is still alive, and are NUL-terminated.
    let (name, dir) = unsafe { (CStr::from_ptr(pwd.pw_name), CStr::from_ptr(pwd.pw_dir)) };
    let name = name.to_str().ok()?.to_owned();
    let dir = PathBuf::from(dir.to_str().ok()?);
    Some((name, dir))
}

fn create_private_dir(dir: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true).mode(0o700);
    builder.create(dir)?;
    std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
}

/// A binary that passed `verify`. Only `verify` (and tests) can make one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Verified(PathBuf);

impl Verified {
    pub fn path(&self) -> &Path {
        &self.0
    }

    #[cfg(test)]
    pub(crate) fn trusted_for_tests(path: &Path) -> Verified {
        Verified(path.to_path_buf())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VerifyError {
    Missing,
    Rejected,
    Tool(String),
}

/// Runs `codesign --verify --strict -R=<requirement>` on every call: there is no cached verdict, so
/// each spawn site (`--version`, `auth status`, `auth login`, `auth logout`, the explanation)
/// checks the signature right before it spawns. `locate` verifies for the probes it spawns at
/// once; a spawn that follows a wait (after the sign-in, after the logout) verifies again.
pub fn verify(bin: &Path) -> Result<Verified, VerifyError> {
    if !bin.is_file() {
        return Err(VerifyError::Missing);
    }
    let Some(text) = bin.to_str() else {
        return Err(VerifyError::Rejected);
    };
    let requirement = format!("-R={REQUIREMENT}");
    let out = exec::run(
        Bin::Codesign,
        &["--verify", "--strict", &requirement, text],
        Duration::from_secs(10),
        &AtomicBool::new(false),
    )
    .map_err(|e| VerifyError::Tool(e.to_string()))?;
    if !out.success() {
        return Err(VerifyError::Rejected);
    }
    Ok(Verified(bin.to_path_buf()))
}

/// The one way to build a Claude Code command: scrubbed env, the Talos config folder, the real
/// HOME and USER (for the login keychain), no shell.
pub fn claude_command(bin: &Verified, dirs: &Dirs, cwd: &Path, args: &[&str]) -> Command {
    let mut command = Command::new(bin.path());
    command
        .args(args)
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("LANG", "en_GB.UTF-8")
        .env("CLAUDE_CONFIG_DIR", &dirs.config)
        .env("DISABLE_AUTOUPDATER", "1")
        .env("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1")
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped());
    if let Some(account) = account() {
        command
            .env("HOME", &account.home)
            .env("USER", &account.user)
            .env("LOGNAME", &account.user);
    }
    #[cfg(feature = "debug-raw")]
    command.stderr(Stdio::inherit());
    #[cfg(not(feature = "debug-raw"))]
    command.stderr(Stdio::null());
    command
}

/// The parent of every run dir. Not the per-user temp dir: its path carries a token that is
/// stable for this account on this Mac, and Claude Code names the cwd in every request.
pub const RUN_DIR_ROOT: &str = "/private/tmp";

/// Every run dir name: this prefix and sixteen hex digits.
const RUN_DIR_PREFIX: &str = "talos-claude-";
const RUN_DIR_HEX: usize = 16;

/// A run dir older than this is not held by any call: the longest hold is the sign-in's
/// `CONNECT_DEADLINE` (600 s), and an explanation ends at `WHOLE_TIMEOUT` (180 s). A live chat
/// session holds its run dir for up to `ChatLimits::DEFAULT.lifetime`; `LIVE_RUN_DIRS` protects
/// it from the sweep.
pub const RUN_DIR_MAX_AGE: Duration = Duration::from_secs(15 * 60);

/// The run dirs this process holds, so a sweep never removes one under a live call.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct RunDirIdentity {
    device: u64,
    inode: u64,
}

#[derive(Clone)]
struct LiveRunDir {
    path: PathBuf,
    name: std::ffi::OsString,
    identity: RunDirIdentity,
}

static LIVE_RUN_DIRS: Mutex<Vec<LiveRunDir>> = Mutex::new(Vec::new());

/// A fresh 0700 folder under `/private/tmp`, so no ancestor CLAUDE.md, account name or per-user
/// path is in reach.
pub struct RunDir {
    path: PathBuf,
    root: std::fs::File,
    name: std::ffi::OsString,
    identity: RunDirIdentity,
}

impl RunDir {
    pub fn create() -> std::io::Result<RunDir> {
        Self::create_under(Path::new(RUN_DIR_ROOT))
    }

    fn create_under(root_path: &Path) -> std::io::Result<RunDir> {
        let root = open_run_dir_root(root_path)?;
        let name =
            std::ffi::OsString::from(format!("{RUN_DIR_PREFIX}{}", random_hex(RUN_DIR_HEX / 2)));
        let directory = create_run_dir_at(&root, &name)?;
        let identity = run_dir_identity(&directory)?;
        let path = root_path.join(&name);
        lock(&LIVE_RUN_DIRS).push(LiveRunDir {
            path: path.clone(),
            name: name.clone(),
            identity,
        });
        Ok(RunDir {
            path,
            root,
            name,
            identity,
        })
    }
    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for RunDir {
    fn drop(&mut self) {
        lock(&LIVE_RUN_DIRS).retain(|dir| dir.path != self.path);
        let _ = remove_run_dir_at(&self.root, &self.name, self.identity);
    }
}

fn open_run_dir_root(path: &Path) -> std::io::Result<std::fs::File> {
    use std::os::unix::fs::OpenOptionsExt;
    std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(path)
}

fn run_dir_identity(file: &std::fs::File) -> std::io::Result<RunDirIdentity> {
    use std::os::unix::fs::MetadataExt;
    let metadata = file.metadata()?;
    Ok(RunDirIdentity {
        device: metadata.dev(),
        inode: metadata.ino(),
    })
}

fn run_name(name: &std::ffi::OsStr) -> std::io::Result<std::ffi::CString> {
    let Some(text) = name.to_str().filter(|text| is_run_dir_name(text)) else {
        return Err(std::io::Error::other("invalid run directory name"));
    };
    std::ffi::CString::new(text.as_bytes()).map_err(std::io::Error::other)
}

fn run_stat_at(parent: &std::fs::File, name: &std::ffi::OsStr) -> std::io::Result<libc::stat> {
    let name = run_component(name)?;
    let mut metadata = std::mem::MaybeUninit::<libc::stat>::uninit();
    let result = unsafe {
        libc::fstatat(
            parent.as_raw_fd(),
            name.as_ptr(),
            metadata.as_mut_ptr(),
            libc::AT_SYMLINK_NOFOLLOW,
        )
    };
    if result != 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(unsafe { metadata.assume_init() })
}

fn run_component(name: &std::ffi::OsStr) -> std::io::Result<std::ffi::CString> {
    use std::os::unix::ffi::OsStrExt;
    std::ffi::CString::new(name.as_bytes()).map_err(std::io::Error::other)
}

fn run_entry_identity(metadata: &libc::stat) -> RunDirIdentity {
    RunDirIdentity {
        device: metadata.st_dev as u64,
        inode: metadata.st_ino,
    }
}

fn open_run_dir_at(
    parent: &std::fs::File,
    name: &std::ffi::OsStr,
    expected: RunDirIdentity,
) -> std::io::Result<std::fs::File> {
    use std::os::unix::fs::MetadataExt;
    let name_c = run_name(name)?;
    let before = run_stat_at(parent, name)?;
    if before.st_mode & libc::S_IFMT != libc::S_IFDIR
        || before.st_uid != unsafe { libc::getuid() }
        || before.st_mode & 0o077 != 0
        || run_entry_identity(&before) != expected
    {
        return Err(std::io::Error::other("run directory identity changed"));
    }
    let fd = unsafe {
        libc::openat(
            parent.as_raw_fd(),
            name_c.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err(std::io::Error::last_os_error());
    }
    let directory = unsafe { std::fs::File::from_raw_fd(fd) };
    let metadata = directory.metadata()?;
    if !metadata.is_dir()
        || metadata.uid() != unsafe { libc::getuid() }
        || metadata.mode() & 0o077 != 0
        || run_dir_identity(&directory)? != expected
    {
        return Err(std::io::Error::other("run directory identity changed"));
    }
    Ok(directory)
}

const MAX_RUN_CLEANUP_ENTRIES: usize = 100_000;
const MAX_RUN_CLEANUP_BYTES: u64 = 3_000_000_000;
const MAX_RUN_CLEANUP_DEPTH: usize = 32;

struct RunCleanupBudget {
    entries: usize,
    bytes: u64,
}

fn remove_run_contents(
    directory: &std::fs::File,
    depth: usize,
    budget: &mut RunCleanupBudget,
) -> std::io::Result<()> {
    remove_run_contents_with(directory, depth, budget, &mut |_, _| {})
}

fn remove_run_contents_with(
    directory: &std::fs::File,
    depth: usize,
    budget: &mut RunCleanupBudget,
    after_stat: &mut impl FnMut(&std::fs::File, &std::ffi::OsStr),
) -> std::io::Result<()> {
    use std::os::unix::fs::MetadataExt;

    if depth > MAX_RUN_CLEANUP_DEPTH {
        return Err(std::io::Error::other("run cleanup depth limit"));
    }
    let mut entries = crate::protection::files::entries(directory)?;
    while let Some(name) = entries.next_name()? {
        budget.entries = budget
            .entries
            .checked_add(1)
            .filter(|count| *count <= MAX_RUN_CLEANUP_ENTRIES)
            .ok_or_else(|| std::io::Error::other("run cleanup entry limit"))?;
        let metadata = run_stat_at(directory, &name)?;
        let name_c = run_component(&name)?;
        after_stat(directory, &name);
        if metadata.st_uid != unsafe { libc::getuid() } {
            return Err(std::io::Error::other("run entry owner changed"));
        }
        if metadata.st_mode & libc::S_IFMT == libc::S_IFDIR {
            let fd = unsafe {
                libc::openat(
                    directory.as_raw_fd(),
                    name_c.as_ptr(),
                    libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                )
            };
            if fd < 0 {
                return Err(std::io::Error::last_os_error());
            }
            let child = unsafe { std::fs::File::from_raw_fd(fd) };
            let child_metadata = child.metadata()?;
            if child_metadata.uid() != unsafe { libc::getuid() }
                || run_dir_identity(&child)? != run_entry_identity(&metadata)
            {
                return Err(std::io::Error::other("run entry identity changed"));
            }
            remove_run_contents_with(&child, depth + 1, budget, after_stat)?;
            let current = run_stat_at(directory, &name)?;
            if run_entry_identity(&current) != run_entry_identity(&metadata)
                || current.st_mode & libc::S_IFMT != libc::S_IFDIR
            {
                return Err(std::io::Error::other("run entry identity changed"));
            }
            if unsafe { libc::unlinkat(directory.as_raw_fd(), name_c.as_ptr(), libc::AT_REMOVEDIR) }
                != 0
            {
                return Err(std::io::Error::last_os_error());
            }
        } else {
            if metadata.st_mode & libc::S_IFMT == libc::S_IFREG {
                let size = u64::try_from(metadata.st_size)
                    .map_err(|_| std::io::Error::other("invalid run entry size"))?;
                budget.bytes = budget
                    .bytes
                    .checked_add(size)
                    .filter(|total| *total <= MAX_RUN_CLEANUP_BYTES)
                    .ok_or_else(|| std::io::Error::other("run cleanup byte limit"))?;
            }
            let current = run_stat_at(directory, &name)?;
            if run_entry_identity(&current) != run_entry_identity(&metadata)
                || current.st_mode & libc::S_IFMT == libc::S_IFDIR
            {
                return Err(std::io::Error::other("run entry identity changed"));
            }
            if unsafe { libc::unlinkat(directory.as_raw_fd(), name_c.as_ptr(), 0) } != 0 {
                return Err(std::io::Error::last_os_error());
            }
        }
    }
    Ok(())
}

fn create_run_dir_at(
    root: &std::fs::File,
    name: &std::ffi::OsStr,
) -> std::io::Result<std::fs::File> {
    let name_c = run_name(name)?;
    if unsafe { libc::mkdirat(root.as_raw_fd(), name_c.as_ptr(), 0o700) } != 0 {
        return Err(std::io::Error::last_os_error());
    }
    let expected = run_entry_identity(&run_stat_at(root, name)?);
    open_run_dir_at(root, name, expected)
}

fn remove_run_dir_at(
    root: &std::fs::File,
    name: &std::ffi::OsStr,
    expected: RunDirIdentity,
) -> std::io::Result<()> {
    let directory = open_run_dir_at(root, name, expected)?;
    let mut budget = RunCleanupBudget {
        entries: 0,
        bytes: 0,
    };
    remove_run_contents(&directory, 0, &mut budget)?;
    let name_c = run_name(name)?;
    let current = run_stat_at(root, name)?;
    if run_entry_identity(&current) != expected || current.st_mode & libc::S_IFMT != libc::S_IFDIR {
        return Err(std::io::Error::other("run directory identity changed"));
    }
    if unsafe { libc::unlinkat(root.as_raw_fd(), name_c.as_ptr(), libc::AT_REMOVEDIR) } != 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}

fn is_run_dir_name(name: &str) -> bool {
    name.strip_prefix(RUN_DIR_PREFIX).is_some_and(|hex| {
        hex.len() == RUN_DIR_HEX
            && hex
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    })
}

/// Removes the run dirs under `root` that a killed or quit process left behind: named like ours,
/// a real directory (no symlink), owned by this uid, older than `RUN_DIR_MAX_AGE` and not held by
/// a live call in this process. Returns how many went.
pub fn sweep_run_dirs(root: &Path, now: std::time::SystemTime) -> usize {
    sweep_run_dirs_inner(root, now, |_| {})
}

fn sweep_run_dirs_inner(
    root: &Path,
    now: std::time::SystemTime,
    mut after_stale_check: impl FnMut(&Path),
) -> usize {
    let Ok(root_directory) = open_run_dir_root(root) else {
        return 0;
    };
    let Ok(mut entries) = crate::protection::files::entries(&root_directory) else {
        return 0;
    };
    let live = lock(&LIVE_RUN_DIRS).clone();
    let mut removed = 0;
    while let Ok(Some(name)) = entries.next_name() {
        if !name.to_str().is_some_and(is_run_dir_name) {
            continue;
        }
        let path = root.join(&name);
        if live.iter().any(|live| live.path == path) {
            continue;
        }
        let Ok(meta) = run_stat_at(&root_directory, &name) else {
            continue;
        };
        if meta.st_mode & libc::S_IFMT != libc::S_IFDIR || meta.st_uid != unsafe { libc::getuid() }
        {
            continue;
        }
        let identity = run_entry_identity(&meta);
        let Ok(directory) = open_run_dir_at(&root_directory, &name, identity) else {
            continue;
        };
        let stale = directory
            .metadata()
            .ok()
            .and_then(|meta| meta.modified().ok())
            .and_then(|at| now.duration_since(at).ok())
            .is_some_and(|age| age >= RUN_DIR_MAX_AGE);
        if stale {
            after_stale_check(&path);
            if remove_run_dir_at(&root_directory, &name, identity).is_ok() {
                removed += 1;
            }
        }
    }
    removed
}

/// The startup sweep of `/private/tmp`.
pub fn sweep_stale_run_dirs() {
    sweep_run_dirs(Path::new(RUN_DIR_ROOT), std::time::SystemTime::now());
}

/// At `RunEvent::Exit`: `app.exit(0)` ends the process without unwinding the thread that holds
/// a run dir, so the live ones go too, then the stale ones.
pub fn sweep_run_dirs_at_exit() {
    let live = std::mem::take(&mut *lock(&LIVE_RUN_DIRS));
    if let Ok(root) = open_run_dir_root(Path::new(RUN_DIR_ROOT)) {
        for run in live {
            let _ = remove_run_dir_at(&root, &run.name, run.identity);
        }
    }
    sweep_stale_run_dirs();
}

fn random_hex(bytes: usize) -> String {
    use rand::RngCore;
    let mut buf = vec![0u8; bytes];
    rand::rng().fill_bytes(&mut buf);
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

/// A lower-case version 4 UUID, the id Claude Code echoes back as `user_message_uuid`.
fn random_uuid_v4() -> String {
    let hex = random_hex(16);
    let digit = |i: usize| hex.get(i..i + 1).unwrap_or("0");
    // Version nibble 4; variant nibble 8 to b.
    let variant = match digit(16) {
        "0" | "4" | "8" | "c" => "8",
        "1" | "5" | "9" | "d" => "9",
        "2" | "6" | "a" | "e" => "a",
        _ => "b",
    };
    format!(
        "{}-{}-4{}-{}{}-{}",
        hex.get(0..8).unwrap_or(""),
        hex.get(8..12).unwrap_or(""),
        hex.get(13..16).unwrap_or(""),
        variant,
        hex.get(17..20).unwrap_or(""),
        hex.get(20..32).unwrap_or("")
    )
}

/// The sessions registry Claude Code keeps under its config dir: `sessions/<pid>.json` (0644,
/// Claude Code's own mode) naming the cwd, and `sessions/<pid>.<hash>.key` (0600).
const SESSIONS_DIR: &str = "sessions";

/// Removes the registry entry Claude Code left for one child, by name.
fn remove_session_files(dirs: &Dirs, pid: u32) {
    let sessions = dirs.config.join(SESSIONS_DIR);
    let _ = std::fs::remove_file(sessions.join(format!("{pid}.json")));
    let Ok(entries) = std::fs::read_dir(&sessions) else {
        return;
    };
    let prefix = format!("{pid}.");
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if name.starts_with(&prefix) && name.ends_with(".key") {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// The cwd a `sessions/<pid>.json` names when it belongs to a dead Talos child: one of our run
/// dirs, not held by this process, and gone from disk.
fn names_a_dead_run_dir(cwd: &str) -> bool {
    let path = Path::new(cwd);
    if path.parent() != Some(Path::new(RUN_DIR_ROOT)) {
        return false;
    }
    if !path
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(is_run_dir_name)
    {
        return false;
    }
    if lock(&LIVE_RUN_DIRS).iter().any(|live| live.path == path) {
        return false;
    }
    !path.exists()
}

/// Removes every `sessions/<pid>.json` (and its keys) whose cwd names a dead Talos run dir.
/// Claude Code leaves one per child it did not get to clean up; a killed run is one of those.
/// Files naming any other folder are left alone.
pub fn sweep_session_files(dirs: &Dirs) -> usize {
    let sessions = dirs.config.join(SESSIONS_DIR);
    let Ok(entries) = std::fs::read_dir(&sessions) else {
        return 0;
    };
    let mut removed = 0;
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(pid) = name
            .to_str()
            .and_then(|n| n.strip_suffix(".json"))
            .and_then(|n| n.parse::<u32>().ok())
        else {
            continue;
        };
        let Ok(bytes) = std::fs::read(entry.path()) else {
            continue;
        };
        let Ok(value) = serde_json::from_slice::<Value>(&bytes) else {
            continue;
        };
        if value
            .get("cwd")
            .and_then(Value::as_str)
            .is_some_and(names_a_dead_run_dir)
        {
            remove_session_files(dirs, pid);
            removed += 1;
        }
    }
    removed
}

/// Runs a prepared command to completion with a timeout; None when it timed out.
fn run_capture(
    mut command: Command,
    timeout: Duration,
) -> std::io::Result<Option<(String, Option<i32>)>> {
    let mut child = command.spawn()?;
    let stdout = child.stdout.take().and_then(exec::spawn_reader);
    let status = match child.wait_timeout(timeout)? {
        Some(status) => status,
        None => {
            let _ = child.kill();
            let _ = child.wait();
            exec::join(stdout);
            return Ok(None);
        }
    };
    let (out, _) = exec::join(stdout);
    Ok(Some((
        String::from_utf8_lossy(&out).into_owned(),
        status.code(),
    )))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Existing,
    Fetched,
    None,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Located {
    pub bin: Verified,
    pub version: Version,
    pub source: Source,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Installed {
    version: String,
    path: PathBuf,
}

fn version_from_file_name(path: &Path) -> Option<Version> {
    Version::parse(path.file_name()?.to_str()?)
}

/// Finds a supported, verified binary: the person's own install first (read-only), then ours.
pub fn locate(dirs: &Dirs) -> Option<Located> {
    locate_in(dirs::home_dir().as_deref(), dirs)
}

/// `locate` with the home folder as a parameter: `None` keeps the person's own install out of
/// the search, so a test can exercise the fetched copy alone. Real codesign, real `--version`.
pub(crate) fn locate_in(home: Option<&Path>, dirs: &Dirs) -> Option<Located> {
    let version_of = |bin: &Verified| -> Option<Version> {
        let (stdout, _) = run_capture(
            claude_command(bin, dirs, &dirs.config, &["--version"]),
            SHORT_TIMEOUT,
        )
        .ok()
        .flatten()?;
        Version::parse(&stdout)
    };
    locate_with(home, dirs, &|path| verify(path).ok(), &version_of)
}

pub(crate) fn locate_with(
    home: Option<&Path>,
    dirs: &Dirs,
    verify: &dyn Fn(&Path) -> Option<Verified>,
    version_of: &dyn Fn(&Verified) -> Option<Version>,
) -> Option<Located> {
    if let Some(home) = home {
        let versions = home.join(".local/share/claude/versions");
        let mut candidates: Vec<(Version, PathBuf)> = std::fs::read_dir(&versions)
            .map(|entries| {
                entries
                    .flatten()
                    .map(|e| e.path())
                    .filter(|p| p.is_file())
                    .filter_map(|p| version_from_file_name(&p).map(|v| (v, p)))
                    .filter(|(v, _)| v.supported())
                    .collect()
            })
            .unwrap_or_default();
        candidates.sort_by_key(|(v, _)| std::cmp::Reverse(*v));
        for (version, path) in candidates {
            if let Some(bin) = verify(&path) {
                return Some(Located {
                    bin,
                    version,
                    source: Source::Existing,
                });
            }
        }
        let link = home.join(".local/bin/claude");
        if let Ok(real) = std::fs::canonicalize(&link)
            && let Some(bin) = verify(&real)
        {
            let version = version_from_file_name(&real).or_else(|| version_of(&bin));
            if let Some(version) = version.filter(|v| v.supported()) {
                return Some(Located {
                    bin,
                    version,
                    source: Source::Existing,
                });
            }
        }
    }
    let installed: Installed =
        serde_json::from_slice(&std::fs::read(&dirs.installed).ok()?).ok()?;
    let version = Version::parse(&installed.version).filter(|v| v.supported())?;
    if !installed.path.starts_with(&dirs.versions) {
        return None;
    }
    let bin = verify(&installed.path)?;
    Some(Located {
        bin,
        version,
        source: Source::Fetched,
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Manifest {
    pub checksum: String,
    pub size: u64,
}

/// `platforms[<platform>].{checksum,size}` from `<v>/manifest.json`.
pub fn parse_manifest(text: &str, platform: &str) -> Option<Manifest> {
    let value: Value = serde_json::from_str(text).ok()?;
    let entry = value.get("platforms")?.get(platform)?;
    let checksum = entry.get("checksum")?.as_str()?.to_ascii_lowercase();
    if checksum.len() != 64 || !checksum.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some(Manifest {
        checksum,
        size: entry.get("size")?.as_u64()?,
    })
}

pub fn platform() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "darwin-arm64"
    } else {
        "darwin-x64"
    }
}

pub fn valid_release_version(text: &str) -> Option<Version> {
    let trimmed = text.trim();
    if trimmed.len() > 32 || trimmed.split_whitespace().count() != 1 {
        return None;
    }
    Version::parse(trimmed)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FetchError {
    Cancelled,
    Network,
    BadManifest,
    ChecksumMismatch,
    Io(String),
    Rejected,
}

fn http_agent(global: Option<Duration>) -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(global)
        .timeout_connect(Some(Duration::from_secs(30)))
        .build()
        .into()
}

fn get_text(agent: &ureq::Agent, url: &str, limit: u64) -> Result<String, FetchError> {
    let mut response = agent.get(url).call().map_err(|_| FetchError::Network)?;
    if response.status().as_u16() != 200 {
        return Err(FetchError::Network);
    }
    response
        .body_mut()
        .with_config()
        .limit(limit)
        .read_to_string()
        .map_err(|_| FetchError::Network)
}

/// Downloads the stable build into `versions/<v>`, checking the manifest's sha256, then verifies it.
pub fn fetch(dirs: &Dirs, cancel: &AtomicBool) -> Result<Located, FetchError> {
    dirs.ensure().map_err(|e| FetchError::Io(e.to_string()))?;
    let agent = http_agent(Some(Duration::from_secs(30)));
    let stable = get_text(&agent, &format!("{RELEASES_BASE}/stable"), 64)?;
    let version = valid_release_version(&stable).ok_or(FetchError::BadManifest)?;
    let manifest_text = get_text(
        &agent,
        &format!("{RELEASES_BASE}/{version}/manifest.json"),
        64 * 1024,
    )?;
    let manifest = parse_manifest(&manifest_text, platform()).ok_or(FetchError::BadManifest)?;
    if cancel.load(Ordering::SeqCst) {
        return Err(FetchError::Cancelled);
    }
    let target = dirs.versions.join(version.to_string());
    let part = dirs.versions.join(format!("{version}.part"));
    let url = format!("{RELEASES_BASE}/{version}/{}/claude", platform());
    let result = download(&url, &manifest, &part, cancel);
    if let Err(err) = result {
        let _ = std::fs::remove_file(&part);
        return Err(err);
    }
    finish_install(dirs, &version, &part, &target).inspect_err(|_| {
        let _ = std::fs::remove_file(&part);
    })
}

/// Total budget for receiving the body; ureq has no per-read timeout, so this is the backstop.
const DOWNLOAD_BODY_BUDGET: Duration = Duration::from_secs(15 * 60);
/// How often the download loop looks at the cancel flag while no chunk arrives.
const DOWNLOAD_CANCEL_POLL: Duration = Duration::from_millis(250);

/// Fetches `url` on its own thread and hands the body over chunk by chunk, so the loop below
/// still sees Cancel when the connection stalls. Stops as soon as the loop has gone.
fn read_body(url: &str, limit: u64, tx: &mpsc::SyncSender<Result<Vec<u8>, FetchError>>) {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(30)))
        .timeout_recv_response(Some(Duration::from_secs(30)))
        .timeout_recv_body(Some(DOWNLOAD_BODY_BUDGET))
        .build()
        .into();
    let response = match agent.get(url).call() {
        Ok(response) if response.status().as_u16() == 200 => response,
        _ => {
            let _ = tx.send(Err(FetchError::Network));
            return;
        }
    };
    let mut reader = response
        .into_body()
        .into_with_config()
        .limit(limit)
        .reader();
    let mut chunk = vec![0u8; 64 * 1024];
    loop {
        match reader.read(&mut chunk) {
            Ok(0) => return,
            Ok(n) => {
                let bytes = chunk.get(..n).unwrap_or(&[]).to_vec();
                if tx.send(Ok(bytes)).is_err() {
                    return;
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => {
                let _ = tx.send(Err(FetchError::Network));
                return;
            }
        }
    }
}

fn download(
    url: &str,
    manifest: &Manifest,
    part: &Path,
    cancel: &AtomicBool,
) -> Result<(), FetchError> {
    let mut file = {
        use std::os::unix::fs::OpenOptionsExt;
        std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o700)
            .open(part)
            .map_err(|e| FetchError::Io(e.to_string()))?
    };
    let (tx, rx) = mpsc::sync_channel::<Result<Vec<u8>, FetchError>>(4);
    let limit = DOWNLOAD_LIMIT.min(manifest.size.saturating_add(1));
    let owned_url = url.to_owned();
    std::thread::Builder::new()
        .name("talos-claude-download".into())
        .spawn(move || read_body(&owned_url, limit, &tx))
        .map_err(|e| FetchError::Io(e.to_string()))?;
    let mut hasher = Sha256::new();
    let mut total: u64 = 0;
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err(FetchError::Cancelled);
        }
        let bytes = match rx.recv_timeout(DOWNLOAD_CANCEL_POLL) {
            Ok(Ok(bytes)) => bytes,
            Ok(Err(err)) => return Err(err),
            Err(RecvTimeoutError::Timeout) => continue,
            Err(RecvTimeoutError::Disconnected) => break,
        };
        hasher.update(&bytes);
        file.write_all(&bytes)
            .map_err(|e| FetchError::Io(e.to_string()))?;
        total = total.saturating_add(bytes.len() as u64);
    }
    file.sync_all().map_err(|e| FetchError::Io(e.to_string()))?;
    let digest: String = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if total != manifest.size || digest != manifest.checksum {
        return Err(FetchError::ChecksumMismatch);
    }
    Ok(())
}

fn finish_install(
    dirs: &Dirs,
    version: &Version,
    part: &Path,
    target: &Path,
) -> Result<Located, FetchError> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(part, std::fs::Permissions::from_mode(0o755))
        .map_err(|e| FetchError::Io(e.to_string()))?;
    std::fs::rename(part, target).map_err(|e| FetchError::Io(e.to_string()))?;
    let bin = verify(target).map_err(|_| {
        let _ = std::fs::remove_file(target);
        FetchError::Rejected
    })?;
    let installed = Installed {
        version: version.to_string(),
        path: target.to_path_buf(),
    };
    let bytes = serde_json::to_vec(&installed).map_err(|e| FetchError::Io(e.to_string()))?;
    crate::report_store::write_private(&dirs.installed, &bytes)
        .map_err(|e| FetchError::Io(e.to_string()))?;
    Ok(Located {
        bin,
        version: *version,
        source: Source::Fetched,
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuthStatus {
    pub logged_in: bool,
    pub auth_method: String,
}

impl AuthStatus {
    pub fn plan_signed_in(&self) -> bool {
        self.logged_in && self.auth_method == "claude.ai"
    }
}

/// `{ "loggedIn": bool, "authMethod": "..." }` from `claude auth status`; nothing else is kept.
pub fn parse_auth_status(stdout: &str) -> Option<AuthStatus> {
    let value: Value = serde_json::from_str(stdout.trim()).ok()?;
    let auth_method = value
        .get("authMethod")
        .or_else(|| value.get("auth_method"))
        .and_then(Value::as_str)
        .unwrap_or("none")
        .to_owned();
    let logged_in = value
        .get("loggedIn")
        .or_else(|| value.get("logged_in"))
        .and_then(Value::as_bool)
        .unwrap_or(auth_method != "none");
    Some(AuthStatus {
        logged_in,
        auth_method,
    })
}

/// The probe runs in the config dir, never the real home, so no ancestor CLAUDE.md is in play.
fn auth_status(bin: &Verified, dirs: &Dirs) -> Option<AuthStatus> {
    let (stdout, _) = run_capture(
        claude_command(bin, dirs, &dirs.config, &["auth", "status"]),
        SHORT_TIMEOUT,
    )
    .ok()
    .flatten()?;
    parse_auth_status(&stdout)
}

/// What a finished `auth login` child means when the probe afterwards shows no plan sign-in: a
/// clean exit is the person closing the sign-in, any other exit is Claude Code not answering.
fn login_exit(status: ExitStatus) -> ConnectOutcome {
    if status.success() {
        ConnectOutcome::Closed
    } else {
        ConnectOutcome::ProviderUnavailable
    }
}

/// The locked-down explanation run. No positional: the prompt goes on stdin.
/// `--permission-mode default` is added to the verified set: without it Claude Code 2.1.287 runs
/// in "auto" mode and sends a classifier context naming the config and home folders.
pub fn generate_args(instructions: &str, schema: &str) -> Vec<String> {
    [
        "-p",
        "--safe-mode",
        "--disable-slash-commands",
        "--tools",
        "",
        "--allowedTools",
        "StructuredOutput",
        "--strict-mcp-config",
        "--system-prompt",
        instructions,
        "--max-turns",
        "2",
        "--no-session-persistence",
        "--permission-prompts",
        "none",
        "--permission-mode",
        "default",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--json-schema",
        schema,
    ]
    .iter()
    .map(|s| (*s).to_owned())
    .collect()
}

/// Internet research uses an explicit web-only tool set. No file, command, MCP or mutation tools.
pub fn research_args(instructions: &str, schema: &str) -> Vec<String> {
    let mut args = generate_args(instructions, schema);
    for (flag, value) in [
        ("--tools", "WebSearch,WebFetch"),
        ("--allowedTools", "WebSearch,WebFetch,StructuredOutput"),
        ("--max-turns", "12"),
    ] {
        if let Some(at) = args.iter().position(|s| s == flag)
            && let Some(argument) = args.get_mut(at + 1)
        {
            *argument = value.into();
        }
    }
    args.extend(["--disallowedTools".into(), "mcp__*".into()]);
    args
}

/// The chat session run: the same locked-down set with `--input-format stream-json` after
/// `--output-format stream-json`, so one process answers one JSON line per turn. `--max-turns 2`
/// applies per queued message in this mode (CLI reference, checked 2026-10-17).
pub fn chat_args(instructions: &str, schema: &str) -> Vec<String> {
    let mut args = generate_args(instructions, schema);
    if let Some(at) = args
        .windows(2)
        .position(|pair| matches!(pair, [a, b] if a == "--output-format" && b == "stream-json"))
    {
        args.insert(at + 2, "--input-format".to_owned());
        args.insert(at + 3, "stream-json".to_owned());
    }
    args
}

pub fn validate_instructions(instructions: &str) -> Result<(), String> {
    if instructions.chars().count() > MAX_INSTRUCTIONS_CHARS {
        return Err("instructions_too_long".into());
    }
    if instructions.starts_with('-') {
        return Err("invalid_text".into());
    }
    Ok(())
}

pub fn validate(request: &GenerateRequest) -> Result<(), String> {
    if !valid_id(&request.id) {
        return Err("invalid_id".into());
    }
    if request.instructions.chars().count() > MAX_INSTRUCTIONS_CHARS {
        return Err("instructions_too_long".into());
    }
    if request.prompt.chars().count() > MAX_PROMPT_CHARS {
        return Err("prompt_too_long".into());
    }
    validate_instructions(&request.instructions)
}

/// How long a chat session may live: idle between turns, in total, and in turns answered.
/// The turn cap is low because Claude Code resends its whole in-process transcript on every
/// request: the k-th turn carries k-1 stale copies of earlier envelopes plus the earlier
/// StructuredOutput calls. At 3 the stale part is at most two envelopes. Raised only with POST
/// sizes measured by the live recorder test and written into DESIGN-CHAT section 6.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ChatLimits {
    pub idle: Duration,
    pub lifetime: Duration,
    pub max_turns: u32,
}

impl ChatLimits {
    pub const DEFAULT: ChatLimits = ChatLimits {
        idle: Duration::from_secs(600),
        lifetime: Duration::from_secs(1800),
        max_turns: 3,
    };
}

/// After stdin closes, how long the child may take to exit before SIGKILL.
pub const CHAT_END_WAIT: Duration = Duration::from_secs(2);
/// After an interrupt control line, how long the interrupted turn's result may take.
pub const CHAT_INTERRUPT_WAIT: Duration = Duration::from_secs(2);
/// Lines queued for the stdin writer thread; a full queue ends the session.
pub const CHAT_WRITE_QUEUE: usize = 4;
/// How often the idle sweeper looks at the chat session.
pub const CHAT_SWEEP_INTERVAL: Duration = Duration::from_secs(15);
/// The `api_retry` attempt at which a failed authentication ends a chat turn as
/// `needs_sign_in`. Attempt 1 is let through: Claude Code refreshes an expired plan token
/// and retries once before it; a second failure means the refresh did not help.
pub const AUTH_RETRY_GIVE_UP: u64 = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ChatWarmState {
    Ready,
}

/// `claude_chat_warm`'s answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct ChatWarm {
    pub state: ChatWarmState,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ChatWarmRequest {
    pub instructions: String,
}

/// What a session was spawned with; a different prompt or schema needs a new process.
#[derive(Debug, Clone, PartialEq, Eq)]
struct SessionKey {
    instructions: [u8; 32],
    schema: [u8; 32],
}

impl SessionKey {
    fn of(instructions: &str, schema: &str) -> SessionKey {
        SessionKey {
            instructions: Sha256::digest(instructions.as_bytes()).into(),
            schema: Sha256::digest(schema.as_bytes()).into(),
        }
    }
}

/// One long-lived `claude -p --input-format stream-json` child, fed one line per turn.
struct ChatSession {
    child: Child,
    pid: u32,
    /// The writer thread's inlet; dropped to close the child's stdin.
    stdin: Option<SyncSender<String>>,
    writer: Option<JoinHandle<()>>,
    rx: Receiver<Parsed>,
    reader: Option<JoinHandle<()>>,
    /// Held for its Drop: the cwd goes when the session does.
    #[allow(dead_code)]
    run_dir: RunDir,
    dirs: Dirs,
    key: SessionKey,
    spawned_at: Instant,
    last_used: Instant,
    turns: u32,
    next_control: u32,
    /// `system/init.capabilities` named `interrupt_receipt_v1`.
    interrupt_supported: bool,
}

impl ChatSession {
    fn alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    fn expired(&self, limits: &ChatLimits) -> bool {
        self.last_used.elapsed() >= limits.idle
            || self.spawned_at.elapsed() >= limits.lifetime
            || self.turns >= limits.max_turns
    }

    /// Queues one line for the child's stdin; false when the writer is gone or backed up.
    fn send_line(&self, line: String) -> bool {
        match self.stdin.as_ref().map(|tx| tx.try_send(line)) {
            Some(Ok(())) => true,
            Some(Err(TrySendError::Full(_) | TrySendError::Disconnected(_))) | None => false,
        }
    }

    fn user_line(uuid: &str, prompt: &str) -> String {
        let mut line = serde_json::json!({
            "type": "user",
            "message": { "role": "user", "content": prompt },
            "parent_tool_use_id": null,
            "uuid": uuid,
            "client_composed": true,
        })
        .to_string();
        line.push('\n');
        line
    }

    fn interrupt_line(&mut self) -> String {
        self.next_control = self.next_control.wrapping_add(1);
        let mut line = serde_json::json!({
            "type": "control_request",
            "request_id": format!("int-{}", self.next_control),
            "request": { "subtype": "interrupt" },
        })
        .to_string();
        line.push('\n');
        line
    }
}

/// What ending a session observed; read by the live recorder test, ignored elsewhere.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
struct EndReport {
    /// The interrupted turn's result arrived within `CHAT_INTERRUPT_WAIT`.
    interrupted: bool,
    /// The child exited on its own within `CHAT_END_WAIT` of stdin closing.
    exited: bool,
    /// `sessions/<pid>.json` was still there after the exit.
    session_file_left: bool,
}

/// Waits up to `wait` for the child to exit, SIGKILLs it otherwise, and reaps it under the
/// `ending` lock with the pid delisted in the same critical section, so a listed pid is always
/// an unreaped child. Polls `try_wait`: `wait_timeout` would reap outside the lock. True when
/// the child exited on its own.
fn reap_listed(child: &mut Child, pid: u32, ending: &Ending, wait: Duration) -> bool {
    let deadline = Instant::now() + wait;
    loop {
        let mut listed = lock(ending);
        if matches!(child.try_wait(), Ok(Some(_))) {
            listed.retain(|p| *p != pid);
            return true;
        }
        if Instant::now() >= deadline {
            kill(child);
            listed.retain(|p| *p != pid);
            return false;
        }
        drop(listed);
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// Ends one session: an interrupt line for the turn in flight when the child supports it, then
/// stdin closed, `CHAT_END_WAIT`, SIGKILL if still running. The run dir and the registry entry
/// go whatever the exit. `fast` skips both waits (the exit hook). The pid leaves `ending` as
/// the child is reaped.
fn end_session(
    mut session: ChatSession,
    interrupt: Option<String>,
    fast: bool,
    ending: &Ending,
) -> EndReport {
    let mut report = EndReport::default();
    if let Some(uuid) = interrupt
        && !fast
        && session.interrupt_supported
    {
        let line = session.interrupt_line();
        if session.send_line(line) {
            let deadline = Instant::now() + CHAT_INTERRUPT_WAIT;
            while let Some(left) = deadline.checked_duration_since(Instant::now()) {
                match session.rx.recv_timeout(left) {
                    Ok(Parsed::Result(result))
                        if result.user_message_uuid.as_deref() == Some(uuid.as_str()) =>
                    {
                        report.interrupted = true;
                        break;
                    }
                    Ok(_) => continue,
                    Err(_) => break,
                }
            }
        }
    }
    drop(session.stdin.take());
    let wait = if fast { Duration::ZERO } else { CHAT_END_WAIT };
    report.exited = reap_listed(&mut session.child, session.pid, ending, wait);
    if let Some(handle) = session.reader.take() {
        let _ = handle.join();
    }
    if let Some(handle) = session.writer.take() {
        let _ = handle.join();
    }
    let sessions = session.dirs.config.join(SESSIONS_DIR);
    report.session_file_left = sessions.join(format!("{}.json", session.pid)).exists();
    remove_session_files(&session.dirs, session.pid);
    let dirs = session.dirs.clone();
    drop(session);
    sweep_session_files(&dirs);
    report
}

/// Pids of children handed to end threads and not yet reaped. A pid is delisted under this
/// lock as its child is reaped, and the exit hook signals under it, so a listed pid is never
/// one the OS could have reused.
type Ending = Arc<Mutex<Vec<u32>>>;

/// `end_session` on its own thread, so no turn or command waits for a child to go. When the
/// thread cannot start, the session ends here on the kill path, so no child is left unreaped.
/// The pid is listed in `ending` until the child is reaped, so `end_chat_now` can still kill
/// it when the process exits mid-end. A child `alive()` already reaped is not listed: its pid
/// is free for reuse and must never be signalled. An exited child not yet reaped keeps its
/// pid as a zombie until `reap_listed` takes it under the lock, so listing it is safe.
fn end_session_in_background(ending: &Ending, mut session: ChatSession, interrupt: Option<String>) {
    let pid = session.pid;
    if matches!(session.child.try_wait(), Ok(None)) {
        lock(ending).push(pid);
    }
    let shared = Arc::new(Mutex::new(Some(session)));
    let handoff = Arc::clone(&shared);
    let listed = Arc::clone(ending);
    let spawned = std::thread::Builder::new()
        .name("talos-claude-chat-end".into())
        .spawn(move || {
            if let Some(session) = lock(&handoff).take() {
                end_session(session, interrupt, false, &listed);
            }
        });
    if spawned.is_err() {
        end_session_inline(&shared, ending);
    }
}

/// The fallback when the end thread could not start: the kill path, run by the caller.
fn end_session_inline(shared: &Mutex<Option<ChatSession>>, ending: &Ending) {
    if let Some(session) = lock(shared).take() {
        end_session(session, None, true, ending);
    }
}

/// Holds the credential gate: no chat session is spawned or used while it is set.
struct GateHold<'a>(&'a AtomicBool);

impl<'a> GateHold<'a> {
    fn new(gate: &'a AtomicBool) -> GateHold<'a> {
        gate.store(true, Ordering::SeqCst);
        GateHold(gate)
    }
}

impl Drop for GateHold<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// How one streamed turn ended.
enum TurnEnd {
    Done(Value),
    Cancelled,
    Timeout,
    Error(Classified),
    /// The child's stdout closed without a result for this turn.
    Exit,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeCodeInfo {
    pub offered: bool,
    pub version: Option<String>,
    pub path: Option<String>,
    pub signed: bool,
    pub identity: Option<String>,
    pub source: Source,
}

struct InFlight {
    id: String,
    task: Task,
    cancel: Arc<AtomicBool>,
}

/// How long the person's request waits for a cancelled watch call to let go of the slot.
const YIELD_WAIT: Duration = Duration::from_secs(5);
/// How long a person's request waits for another person's to end: a typical explanation takes
/// 5 to 15 s, so 45 s covers a slow one and stays well under `WHOLE_TIMEOUT`.
const QUEUE_WAIT: Duration = Duration::from_secs(45);

#[derive(Debug, Clone)]
struct CachedError {
    code: &'static str,
    until: Option<String>,
    at: Instant,
}

pub struct ClaudeCode {
    pub job: ConnectJob,
    auth_cache: Mutex<Option<(bool, Instant)>>,
    stream_error: Mutex<Option<CachedError>>,
    busy: AtomicBool,
    inflight: Mutex<Option<InFlight>>,
    /// The one request waiting for the slot; a second is answered `busy`.
    waiting: Mutex<Option<InFlight>>,
    /// The chat session; a turn holds the lock for its whole stream.
    chat: Mutex<Option<ChatSession>>,
    chat_limits: ChatLimits,
    /// Set while credentials change (sign-in, sign-out): no session is spawned or used.
    chat_gate: AtomicBool,
    /// Children handed to end threads and not yet reaped; killed by the exit hook.
    ending: Ending,
    /// Tests only: spawned in place of the located binary, with no codesign.
    #[cfg(test)]
    fake_bin: Mutex<Option<PathBuf>>,
    /// Tests only: a shorter `QUEUE_WAIT`.
    #[cfg(test)]
    queue_wait: Mutex<Option<Duration>>,
}

impl Default for ClaudeCode {
    fn default() -> Self {
        ClaudeCode::with_chat_limits(ChatLimits::DEFAULT)
    }
}

fn until_in_future(until: &str) -> bool {
    chrono::DateTime::parse_from_rfc3339(until)
        .map(|t| t > chrono::Utc::now())
        .unwrap_or(false)
}

/// The guard when the lock is free (a poisoned one is taken as is); None while another thread
/// holds it.
fn try_lock<T>(mutex: &Mutex<T>) -> Option<MutexGuard<'_, T>> {
    match mutex.try_lock() {
        Ok(guard) => Some(guard),
        Err(TryLockError::Poisoned(poisoned)) => Some(poisoned.into_inner()),
        Err(TryLockError::WouldBlock) => None,
    }
}

impl ClaudeCode {
    pub fn with_chat_limits(chat_limits: ChatLimits) -> Self {
        ClaudeCode {
            job: ConnectJob::default(),
            auth_cache: Mutex::new(None),
            stream_error: Mutex::new(None),
            busy: AtomicBool::new(false),
            inflight: Mutex::new(None),
            waiting: Mutex::new(None),
            chat: Mutex::new(None),
            chat_limits,
            chat_gate: AtomicBool::new(false),
            ending: Arc::new(Mutex::new(Vec::new())),
            #[cfg(test)]
            fake_bin: Mutex::new(None),
            #[cfg(test)]
            queue_wait: Mutex::new(None),
        }
    }

    /// `locate`, or the test fake in place of it.
    fn located(&self, dirs: &Dirs) -> Option<Located> {
        #[cfg(test)]
        if let Some(fake) = lock(&self.fake_bin).clone() {
            return Some(Located {
                bin: Verified::trusted_for_tests(&fake),
                version: MIN_VERSION,
                source: Source::Existing,
            });
        }
        locate(dirs)
    }

    /// The second codesign check, right before a spawn; the test fake skips it.
    fn reverify(&self, bin: &Verified) -> Result<Verified, VerifyError> {
        #[cfg(test)]
        if lock(&self.fake_bin).is_some() {
            return Ok(bin.clone());
        }
        verify(bin.path())
    }

    fn remember_error(&self, code: &'static str, until: Option<String>) {
        *lock(&self.stream_error) = Some(CachedError {
            code,
            until,
            at: Instant::now(),
        });
    }

    fn clear_errors(&self) {
        *lock(&self.stream_error) = None;
        *lock(&self.auth_cache) = None;
    }

    /// The cached stream error that still applies, if any.
    fn current_error(&self, fresh: bool) -> Option<ProviderStatus> {
        let mut guard = lock(&self.stream_error);
        let cached = guard.clone()?;
        let keep = match cached.code {
            "limit_reached" => match &cached.until {
                Some(until) => until_in_future(until),
                None => cached.at.elapsed() < LIMIT_TTL,
            },
            "provider_unavailable" => !fresh,
            _ => true,
        };
        if !keep {
            *guard = None;
            return None;
        }
        let state = match cached.code {
            "limit_reached" => ProviderState::LimitReached,
            "needs_sign_in" => ProviderState::NeedsSignIn,
            "plan_not_eligible" => ProviderState::PlanNotEligible,
            _ => ProviderState::ProviderUnavailable,
        };
        Some(ProviderStatus {
            state,
            until: cached.until,
        })
    }

    fn signed_in(&self, bin: &Verified, dirs: &Dirs, fresh: bool) -> bool {
        if !fresh && let Some((logged_in, at)) = *lock(&self.auth_cache) {
            let ttl = if logged_in {
                AUTH_TTL_AVAILABLE
            } else {
                AUTH_TTL_OTHER
            };
            if at.elapsed() < ttl {
                return logged_in;
            }
        }
        let logged_in = auth_status(bin, dirs).is_some_and(|s| s.plan_signed_in());
        *lock(&self.auth_cache) = Some((logged_in, Instant::now()));
        logged_in
    }

    pub fn status(&self, dirs: &Dirs, fresh: bool) -> ProviderStatus {
        if !offered() {
            return ProviderStatus::plain(ProviderState::NotOffered);
        }
        if self.job.alive() {
            return ProviderStatus::plain(ProviderState::Connecting);
        }
        let Some(located) = locate(dirs) else {
            return ProviderStatus::plain(ProviderState::NotConnected);
        };
        if let Some(status) = self.current_error(fresh) {
            return status;
        }
        if self.signed_in(&located.bin, dirs, fresh) {
            ProviderStatus::plain(ProviderState::Available)
        } else {
            ProviderStatus::plain(ProviderState::NotConnected)
        }
    }

    pub fn info(&self, dirs: &Dirs) -> ClaudeCodeInfo {
        match locate(dirs) {
            Some(located) => ClaudeCodeInfo {
                offered: offered(),
                version: Some(located.version.to_string()),
                path: Some(located.bin.path().to_string_lossy().into_owned()),
                signed: true,
                identity: Some(IDENTITY.to_owned()),
                source: located.source,
            },
            None => ClaudeCodeInfo {
                offered: offered(),
                version: None,
                path: None,
                signed: false,
                identity: None,
                source: Source::None,
            },
        }
    }

    /// Starts the sign-in job: fetch when absent, then `claude auth login` in the browser. Answers
    /// with the seeded stage, so a helper already on the Mac skips the fetching screen.
    pub fn start(self: &Arc<Self>, dirs: Dirs) -> Result<ConnectPoll, String> {
        if !offered() {
            return Err("not_offered".to_owned());
        }
        if !self.job.try_start() {
            return Err("busy".to_owned());
        }
        // The stage is seeded before the worker starts, so the first poll never reads idle.
        let located = dirs.ensure().ok().and_then(|()| locate(&dirs));
        let seeded = ConnectPoll::stage(if located.is_some() {
            Stage::SigningIn
        } else {
            Stage::Fetching
        });
        self.job.set(seeded);
        // The gate is set here, before the worker runs, so no session is spawned under the old
        // credential in the meantime; the worker's hold clears it when the sign-in ends.
        self.chat_gate.store(true, Ordering::SeqCst);
        let me = Arc::clone(self);
        let spawned = std::thread::Builder::new()
            .name("talos-claude-connect".into())
            .spawn(move || {
                let gate = GateHold::new(&me.chat_gate);
                me.end_chat();
                let outcome = me.connect(&dirs, located);
                me.clear_errors();
                me.end_chat();
                drop(gate);
                me.job.finish(outcome);
            });
        if spawned.is_err() {
            self.chat_gate.store(false, Ordering::SeqCst);
            self.job
                .finish(ConnectPoll::failed(ConnectOutcome::ProviderUnavailable));
            return Err("busy".to_owned());
        }
        Ok(seeded)
    }

    fn connect(&self, dirs: &Dirs, located: Option<Located>) -> ConnectPoll {
        if dirs.ensure().is_err() {
            return ConnectPoll::failed(ConnectOutcome::FetchFailed);
        }
        let located = match located {
            Some(located) => located,
            None => {
                self.job.set(ConnectPoll::stage(Stage::Fetching));
                match fetch(dirs, self.job.cancel_flag()) {
                    Ok(located) => located,
                    Err(FetchError::Cancelled) => {
                        return ConnectPoll::failed(ConnectOutcome::Closed);
                    }
                    Err(_) => return ConnectPoll::failed(ConnectOutcome::FetchFailed),
                }
            }
        };
        if self.job.cancelled() {
            return ConnectPoll::failed(ConnectOutcome::Closed);
        }
        self.job.set(ConnectPoll::stage(Stage::SigningIn));
        // The signature is checked again right before the sign-in spawn.
        let Ok(bin) = verify(located.bin.path()) else {
            return ConnectPoll::failed(ConnectOutcome::ProviderUnavailable);
        };
        let Ok(run_dir) = RunDir::create() else {
            return ConnectPoll::failed(ConnectOutcome::ProviderUnavailable);
        };
        let mut command = claude_command(&bin, dirs, run_dir.path(), &["auth", "login"]);
        command.stdin(Stdio::piped());
        let Ok(mut child) = command.spawn() else {
            return ConnectPoll::failed(ConnectOutcome::ProviderUnavailable);
        };
        // stdin stays open until the child exits; stdout is drained and dropped.
        let stdin = child.stdin.take();
        let stdout = child.stdout.take().and_then(exec::spawn_reader);
        let deadline = Instant::now() + CONNECT_DEADLINE;
        let outcome = loop {
            if self.job.cancelled() {
                kill(&mut child);
                break ConnectOutcome::Closed;
            }
            if Instant::now() >= deadline {
                kill(&mut child);
                break ConnectOutcome::Timeout;
            }
            match child.wait_timeout(Duration::from_millis(500)) {
                Ok(Some(status)) => {
                    // The sign-in may have taken minutes: the signature is checked again before the probe.
                    let Ok(bin) = verify(located.bin.path()) else {
                        break ConnectOutcome::ProviderUnavailable;
                    };
                    let signed_in = auth_status(&bin, dirs).is_some_and(|s| s.plan_signed_in());
                    if signed_in {
                        drop(stdin);
                        exec::join(stdout);
                        return ConnectPoll::stage(Stage::Done);
                    }
                    break login_exit(status);
                }
                Ok(None) => continue,
                Err(_) => {
                    kill(&mut child);
                    break ConnectOutcome::ProviderUnavailable;
                }
            }
        };
        drop(stdin);
        exec::join(stdout);
        ConnectPoll::failed(outcome)
    }

    /// `claude auth logout` under the Talos config dir, then the credentials file by name.
    /// Claude Code keys its Keychain item to `CLAUDE_CONFIG_DIR` (code.claude.com/docs/en/iam,
    /// "Credential management"; probed on 2.1.287 with a throwaway dir and the real HOME, see
    /// the ignored auth status test), so the owner's own item is out of reach. Only a logout that
    /// ran and a status probe that no longer reports claude.ai count as cleared; anything else is
    /// an error and the webview keeps showing the sign-in.
    pub fn disconnect(&self, dirs: &Dirs) -> Result<(), String> {
        // No chat session outlives the sign-out, and none starts until it has ended.
        let _gate = GateHold::new(&self.chat_gate);
        self.end_chat();
        let result = self.logout(dirs);
        self.end_chat();
        result
    }

    fn logout(&self, dirs: &Dirs) -> Result<(), String> {
        *lock(&self.auth_cache) = None;
        if dirs.ensure().is_err() {
            return Err("provider_unavailable".to_owned());
        }
        let Some(located) = self.located(dirs) else {
            return Err("provider_unavailable".to_owned());
        };
        let logged_out = matches!(
            run_capture(
                claude_command(&located.bin, dirs, &dirs.config, &["auth", "logout"]),
                SHORT_TIMEOUT,
            ),
            Ok(Some((_, Some(0))))
        );
        match std::fs::remove_file(dirs.config.join(".credentials.json")) {
            Ok(()) => {}
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(err.to_string()),
        }
        if !logged_out {
            return Err("provider_unavailable".to_owned());
        }
        // The signature is checked again before the status probe.
        let Ok(bin) = verify(located.bin.path()) else {
            return Err("provider_unavailable".to_owned());
        };
        if auth_status(&bin, dirs).is_some_and(|s| s.plan_signed_in()) {
            return Err("provider_unavailable".to_owned());
        }
        self.clear_errors();
        Ok(())
    }

    /// Streams one explanation; events go to `emit`. Returns once the stream has ended.
    pub fn generate(
        &self,
        dirs: &Dirs,
        request: GenerateRequest,
        emit: &dyn Fn(StreamPayload),
    ) -> Result<(), String> {
        self.generate_with(dirs, request, None, emit)
    }

    /// `generate` with the output schema handed in; the watch narrows its id lists per call.
    pub fn generate_with(
        &self,
        dirs: &Dirs,
        request: GenerateRequest,
        schema: Option<&str>,
        emit: &dyn Fn(StreamPayload),
    ) -> Result<(), String> {
        validate(&request)?;
        if !offered() {
            return Err("not_offered".into());
        }
        let cancel = self.take_slot(request.task, &request.id)?;
        let result = self.run(dirs, &request, schema, &cancel, emit);
        *lock(&self.inflight) = None;
        self.busy.store(false, Ordering::SeqCst);
        result
    }

    /// True while an explanation or a watch call runs.
    pub fn is_busy(&self) -> bool {
        self.busy.load(Ordering::SeqCst)
    }

    /// The removal: cancels the waiting and running explanations and waits for the slot, at
    /// most `within`, so no child writes the config folder after it goes. True once it is free.
    pub fn stop_all(&self, within: Duration) -> bool {
        for slot in [&self.waiting, &self.inflight] {
            if let Some(holder) = lock(slot).as_ref() {
                holder.cancel.store(true, Ordering::SeqCst);
            }
        }
        let deadline = Instant::now() + within;
        while self.is_busy() {
            if Instant::now() >= deadline {
                return false;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        true
    }

    /// Takes the busy slot, registers the holder and returns its cancel flag. The person's
    /// request wins over the watch's: an in-flight watch call is cancelled and the slot waited
    /// for, briefly. A holder already cancelled (Stop, then Send before its poll saw the flag)
    /// is waited for the same way. Another person's request is waited for up to `QUEUE_WAIT`,
    /// one waiter at most: a second waiter and the watch answer `busy` at once, and a waiter
    /// cancelled meanwhile answers `cancelled` without the slot.
    fn take_slot(&self, task: Task, id: &str) -> Result<Arc<AtomicBool>, String> {
        let cancel = Arc::new(AtomicBool::new(false));
        if !self.busy.swap(true, Ordering::SeqCst) {
            self.register(task, id, &cancel);
            return Ok(cancel);
        }
        if matches!(task, Task::Watch | Task::Research) {
            return Err("busy".into());
        }
        let wait = if self.yield_holder() {
            YIELD_WAIT
        } else {
            self.queue_wait()
        };
        {
            let mut waiting = lock(&self.waiting);
            if waiting.is_some() {
                return Err("busy".into());
            }
            *waiting = Some(InFlight {
                id: id.to_owned(),
                task,
                cancel: Arc::clone(&cancel),
            });
        }
        let result = self.wait_for_slot(wait, &cancel);
        if result.is_ok() {
            self.register(task, id, &cancel);
        }
        // Cleared after the registration, so a cancel by id finds the request in one place or
        // the other.
        *lock(&self.waiting) = None;
        result.map(|()| cancel)
    }

    /// Names the slot's holder, so a cancel by id or an end of the chat finds it.
    fn register(&self, task: Task, id: &str, cancel: &Arc<AtomicBool>) {
        *lock(&self.inflight) = Some(InFlight {
            id: id.to_owned(),
            task,
            cancel: Arc::clone(cancel),
        });
    }

    /// Cancels an in-flight watch call; true when the holder is on its way out (a watch call,
    /// or a holder already cancelled).
    fn yield_holder(&self) -> bool {
        lock(&self.inflight).as_ref().is_some_and(|f| {
            if matches!(f.task, Task::Watch | Task::Research) {
                f.cancel.store(true, Ordering::SeqCst);
            }
            matches!(f.task, Task::Watch | Task::Research) || f.cancel.load(Ordering::SeqCst)
        })
    }

    /// Polls for the slot every 20 ms: `cancelled` once the waiter's flag is set, `busy` once
    /// `wait` runs out. A watch call that takes the slot meanwhile is cancelled on the next poll.
    fn wait_for_slot(&self, wait: Duration, cancel: &AtomicBool) -> Result<(), String> {
        let deadline = Instant::now() + wait;
        loop {
            if cancel.load(Ordering::SeqCst) {
                return Err("cancelled".into());
            }
            if !self.busy.swap(true, Ordering::SeqCst) {
                return Ok(());
            }
            if Instant::now() >= deadline {
                return Err("busy".into());
            }
            self.yield_holder();
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// `QUEUE_WAIT`, or the shorter wait a test set.
    fn queue_wait(&self) -> Duration {
        #[cfg(test)]
        if let Some(wait) = *lock(&self.queue_wait) {
            return wait;
        }
        QUEUE_WAIT
    }

    fn run(
        &self,
        dirs: &Dirs,
        request: &GenerateRequest,
        schema: Option<&str>,
        cancel: &AtomicBool,
        emit: &dyn Fn(StreamPayload),
    ) -> Result<(), String> {
        let id = request.id.as_str();
        let Some(located) = locate(dirs) else {
            return Err("not_connected".into());
        };
        if dirs.ensure().is_err() {
            return Err("not_connected".into());
        }
        // The signature is checked again right before the explanation spawn.
        let Ok(bin) = verify(located.bin.path()) else {
            emit(StreamPayload::error(id, "internal"));
            return Ok(());
        };
        let Ok(run_dir) = RunDir::create() else {
            emit(StreamPayload::error(id, "internal"));
            return Ok(());
        };
        let schema = schema.unwrap_or_else(|| schemas::for_task(request.task));
        let args = if request.task == Task::Research {
            research_args(&request.instructions, schema)
        } else {
            generate_args(&request.instructions, schema)
        };
        let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
        let mut command = claude_command(&bin, dirs, run_dir.path(), &arg_refs);
        command.stdin(Stdio::piped());
        let Ok(mut child) = command.spawn() else {
            emit(StreamPayload::error(id, "internal"));
            return Ok(());
        };
        let pid = child.id();
        let prompt = request.prompt.clone();
        let writer = child.stdin.take().map(|mut stdin| {
            std::thread::spawn(move || {
                let _ = stdin.write_all(prompt.as_bytes());
                let _ = stdin.flush();
            })
        });
        let (tx, rx) = mpsc::channel();
        let evidence = Arc::new(Mutex::new(crate::advisories::research::Evidence::default()));
        let capture = (request.task == Task::Research).then(|| Arc::clone(&evidence));
        let reader = child.stdout.take().map(|stdout| {
            std::thread::spawn(move || read_lines_with_evidence(stdout, tx, capture))
        });

        let mut interrupt_supported = false;
        let end = stream_turn(&rx, id, None, cancel, &mut interrupt_supported, None, emit);
        kill(&mut child);
        if let Some(handle) = reader {
            let _ = handle.join();
        }
        if let Some(handle) = writer {
            let _ = handle.join();
        }
        match end {
            TurnEnd::Done(output) => {
                *lock(&self.stream_error) = None;
                let output = if request.task == Task::Research {
                    lock(&evidence).envelope(output)
                } else {
                    output
                };
                emit(StreamPayload::done(id, output));
            }
            TurnEnd::Cancelled => emit(StreamPayload::error(id, "cancelled")),
            TurnEnd::Timeout => emit(StreamPayload::error(id, "timeout")),
            TurnEnd::Error(classified) => {
                self.remember_error(classified.code, classified.until.clone());
                emit(StreamPayload::error_until(
                    id,
                    classified.code,
                    classified.until,
                ));
            }
            TurnEnd::Exit => {
                self.remember_error("provider_unavailable", None);
                emit(StreamPayload::error(id, "provider_unavailable"));
            }
        }
        // The registry entry for this child, then any left by children killed before.
        drop(run_dir);
        remove_session_files(dirs, pid);
        sweep_session_files(dirs);
        Ok(())
    }

    /// Flags the run by id, running or waiting for the slot; a no-op for an unknown id.
    pub fn cancel(&self, id: &str) {
        // The waiter first: one that just took the slot is in `inflight` before it leaves
        // `waiting`.
        if let Some(waiting) = lock(&self.waiting).as_ref().filter(|f| f.id == id) {
            waiting.cancel.store(true, Ordering::SeqCst);
        }
        if let Some(inflight) = lock(&self.inflight).as_ref().filter(|f| f.id == id) {
            inflight.cancel.store(true, Ordering::SeqCst);
        }
    }

    /// Spawns the chat child: gate, kill switch, locate (codesign), the folders, codesign again,
    /// a fresh run dir, then the process. Nothing is written to it here.
    fn spawn_chat(&self, dirs: &Dirs, instructions: &str) -> Result<ChatSession, &'static str> {
        if self.chat_gate.load(Ordering::SeqCst) {
            return Err("not_connected");
        }
        if !offered() {
            return Err("not_offered");
        }
        let Some(located) = self.located(dirs) else {
            return Err("not_connected");
        };
        if dirs.ensure().is_err() {
            return Err("not_connected");
        }
        // The signature is checked again right before the spawn.
        let Ok(bin) = self.reverify(&located.bin) else {
            return Err("internal");
        };
        spawn_chat_with(&bin, dirs, instructions, schemas::CHAT)
    }

    /// Starts the session for these instructions when none is usable, so the first turn pays
    /// no spawn. Never takes the busy slot, never writes to the child, emits nothing.
    pub fn warm_chat(&self, dirs: &Dirs, instructions: &str) -> Result<ChatWarm, String> {
        validate_instructions(instructions)?;
        let key = SessionKey::of(instructions, schemas::CHAT);
        let mut guard = lock(&self.chat);
        if guard
            .as_mut()
            .is_some_and(|s| s.key == key && s.alive() && !s.expired(&self.chat_limits))
        {
            return Ok(ChatWarm {
                state: ChatWarmState::Ready,
            });
        }
        if let Some(old) = guard.take() {
            end_session_in_background(&self.ending, old, None);
        }
        if self.chat_gate.load(Ordering::SeqCst) {
            return Err("not_connected".into());
        }
        if !offered() {
            return Err("not_offered".into());
        }
        let Some(located) = self.located(dirs) else {
            return Err("not_connected".into());
        };
        // A cached refusal (sign-in, limit, plan, provider) is answered without a spawn.
        if let Some(status) = self.current_error(false) {
            return Err(match status.state {
                ProviderState::LimitReached => "limit_reached",
                ProviderState::NeedsSignIn => "needs_sign_in",
                ProviderState::PlanNotEligible => "plan_not_eligible",
                _ => "provider_unavailable",
            }
            .into());
        }
        if dirs.ensure().is_err() {
            return Err("not_connected".into());
        }
        if !self.signed_in(&located.bin, dirs, false) {
            return Err("not_connected".into());
        }
        let Ok(bin) = self.reverify(&located.bin) else {
            return Err("internal".into());
        };
        let session = spawn_chat_with(&bin, dirs, instructions, schemas::CHAT)?;
        *guard = Some(session);
        Ok(ChatWarm {
            state: ChatWarmState::Ready,
        })
    }

    /// One chat turn over the long-lived session: one JSON line in, the stream out. Spawns the
    /// session when none is usable (the cold path). Returns once the stream has ended.
    pub fn chat_turn(
        &self,
        dirs: &Dirs,
        request: GenerateRequest,
        emit: &dyn Fn(StreamPayload),
    ) -> Result<(), String> {
        validate(&request)?;
        if request.task != Task::Chat {
            return Err("invalid_input".into());
        }
        if !offered() {
            return Err("not_offered".into());
        }
        if self.chat_gate.load(Ordering::SeqCst) {
            return Err("not_connected".into());
        }
        let cancel = self.take_slot(Task::Chat, &request.id)?;
        let result = self.chat_run(dirs, &request, &cancel, emit);
        *lock(&self.inflight) = None;
        self.busy.store(false, Ordering::SeqCst);
        result
    }

    /// `cancel` was registered with the slot, before the session lock, so an end or a cancel
    /// that lands during the spawn is seen before the first line goes out, not after the turn.
    fn chat_run(
        &self,
        dirs: &Dirs,
        request: &GenerateRequest,
        cancel: &AtomicBool,
        emit: &dyn Fn(StreamPayload),
    ) -> Result<(), String> {
        let id = request.id.as_str();
        let key = SessionKey::of(&request.instructions, schemas::CHAT);
        let mut guard = lock(&self.chat);
        let usable = guard
            .as_mut()
            .is_some_and(|s| s.key == key && s.alive() && !s.expired(&self.chat_limits));
        if !usable {
            if let Some(old) = guard.take() {
                end_session_in_background(&self.ending, old, None);
            }
            match self.spawn_chat(dirs, &request.instructions) {
                Ok(session) => *guard = Some(session),
                Err("internal") => {
                    emit(StreamPayload::error(id, "internal"));
                    return Ok(());
                }
                Err(code) => return Err(code.into()),
            }
        }
        let Some(session) = guard.as_mut() else {
            emit(StreamPayload::error(id, "internal"));
            return Ok(());
        };
        // Lines from before this turn: the init line sets the interrupt capability, the rest goes.
        while let Ok(parsed) = session.rx.try_recv() {
            if let Parsed::Init { capabilities } = parsed {
                session.interrupt_supported =
                    capabilities.iter().any(|c| c == "interrupt_receipt_v1");
            }
        }
        let uuid = random_uuid_v4();
        let mut sent = false;
        // Flagged while the session was spawned or waited for: nothing is sent to it.
        let end = if cancel.load(Ordering::SeqCst) {
            TurnEnd::Cancelled
        } else if session.send_line(ChatSession::user_line(&uuid, &request.prompt)) {
            sent = true;
            stream_turn(
                &session.rx,
                id,
                Some(&uuid),
                cancel,
                &mut session.interrupt_supported,
                Some(serde_json::json!({ "reply": "" })),
                emit,
            )
        } else {
            TurnEnd::Exit
        };
        match end {
            TurnEnd::Done(output) => {
                *lock(&self.stream_error) = None;
                session.turns = session.turns.saturating_add(1);
                session.last_used = Instant::now();
                let spent = session.turns >= self.chat_limits.max_turns
                    || session.spawned_at.elapsed() >= self.chat_limits.lifetime;
                emit(StreamPayload::done(id, output));
                if spent && let Some(old) = guard.take() {
                    end_session_in_background(&self.ending, old, None);
                }
            }
            TurnEnd::Cancelled => {
                // The interrupted process is never reused. The slot is released once, by
                // `chat_turn`, right after this returns; the end thread never waits on it.
                // The hand-off happens under the lock, so an exit that takes it next finds
                // the pid listed. No interrupt for a line that was never sent.
                if let Some(old) = guard.take() {
                    end_session_in_background(&self.ending, old, sent.then_some(uuid));
                }
                drop(guard);
                emit(StreamPayload::error(id, "cancelled"));
            }
            TurnEnd::Timeout => {
                if let Some(old) = guard.take() {
                    end_session_in_background(&self.ending, old, None);
                }
                emit(StreamPayload::error(id, "timeout"));
            }
            TurnEnd::Error(classified) => {
                self.remember_error(classified.code, classified.until.clone());
                emit(StreamPayload::error_until(
                    id,
                    classified.code,
                    classified.until,
                ));
                if let Some(old) = guard.take() {
                    end_session_in_background(&self.ending, old, None);
                }
            }
            TurnEnd::Exit => {
                self.remember_error("provider_unavailable", None);
                emit(StreamPayload::error(id, "provider_unavailable"));
                if let Some(old) = guard.take() {
                    end_session_in_background(&self.ending, old, None);
                }
            }
        }
        Ok(())
    }

    /// Flags the chat turn in flight or waiting for the slot, if any, so it ends within one poll.
    fn cancel_chat_turn(&self) {
        // The waiter first, as in `cancel`.
        if let Some(waiting) = lock(&self.waiting)
            .as_ref()
            .filter(|f| f.task == Task::Chat)
        {
            waiting.cancel.store(true, Ordering::SeqCst);
        }
        if let Some(inflight) = lock(&self.inflight)
            .as_ref()
            .filter(|f| f.task == Task::Chat)
        {
            inflight.cancel.store(true, Ordering::SeqCst);
        }
    }

    /// Ends the session in the background; the turn in flight, if any, ends as cancelled first.
    /// The flag is set again on every look, so a turn that registered after the first one is
    /// cancelled too rather than holding the end for its whole stream.
    pub fn end_chat(&self) {
        loop {
            self.cancel_chat_turn();
            if let Some(mut guard) = try_lock(&self.chat) {
                if let Some(session) = guard.take() {
                    end_session_in_background(&self.ending, session, None);
                }
                return;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// The exit hook: ends the session now, kill path, no waits. A turn in flight holds the
    /// lock until it sees the cancel flag and hands its child to an end thread; that child,
    /// and any other still with an end thread, is killed here so none outlives the exit.
    /// A turn that has not let go within half a second leaves its child to exit on stdin EOF.
    pub fn end_chat_now(&self) {
        let deadline = Instant::now() + Duration::from_millis(500);
        loop {
            self.cancel_chat_turn();
            if let Some(mut guard) = try_lock(&self.chat) {
                if let Some(session) = guard.take() {
                    end_session(session, None, true, &self.ending);
                }
                break;
            }
            if Instant::now() >= deadline {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        self.kill_ending();
    }

    /// SIGKILL for every child still with an end thread, under the `ending` lock. End threads
    /// reap and delist under the same lock, so a listed pid is an unreaped child of ours and
    /// cannot have been reused.
    fn kill_ending(&self) {
        let listed = lock(&self.ending);
        for pid in listed.iter() {
            let Ok(pid) = libc::pid_t::try_from(*pid) else {
                continue;
            };
            // SAFETY: a signal to our own unreaped child by pid; no memory is touched.
            unsafe {
                libc::kill(pid, libc::SIGKILL);
            }
        }
    }

    /// Ends a session past its idle or lifetime limit, or whose child has gone. Skipped while a
    /// turn holds it. True when something ended.
    pub fn chat_sweep(&self) -> bool {
        let Ok(mut guard) = self.chat.try_lock() else {
            return false;
        };
        let stale = guard.as_mut().is_some_and(|s| {
            !s.alive()
                || s.last_used.elapsed() >= self.chat_limits.idle
                || s.spawned_at.elapsed() >= self.chat_limits.lifetime
        });
        if stale && let Some(session) = guard.take() {
            end_session_in_background(&self.ending, session, None);
            return true;
        }
        false
    }

    /// The live child's pid; tests and the live recorder read it.
    #[cfg(test)]
    fn chat_pid(&self) -> Option<u32> {
        lock(&self.chat).as_ref().map(|s| s.pid)
    }
}

/// The command for a chat session: the locked-down set plus stream-json input, stdin piped.
fn chat_command(
    bin: &Verified,
    dirs: &Dirs,
    cwd: &Path,
    instructions: &str,
    schema: &str,
) -> Command {
    let args = chat_args(instructions, schema);
    let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let mut command = claude_command(bin, dirs, cwd, &arg_refs);
    command.stdin(Stdio::piped());
    command
}

/// The spawn after locate and verify: a fresh run dir, the process, its two threads.
fn spawn_chat_with(
    bin: &Verified,
    dirs: &Dirs,
    instructions: &str,
    schema: &str,
) -> Result<ChatSession, &'static str> {
    let run_dir = RunDir::create().map_err(|_| "internal")?;
    let command = chat_command(bin, dirs, run_dir.path(), instructions, schema);
    spawn_chat_from(command, run_dir, dirs, SessionKey::of(instructions, schema))
}

fn spawn_chat_from(
    mut command: Command,
    run_dir: RunDir,
    dirs: &Dirs,
    key: SessionKey,
) -> Result<ChatSession, &'static str> {
    let mut child = command.spawn().map_err(|_| "internal")?;
    let pid = child.id();
    let (stdin_tx, stdin_rx) = mpsc::sync_channel::<String>(CHAT_WRITE_QUEUE);
    let writer = child.stdin.take().and_then(|mut stdin| {
        std::thread::Builder::new()
            .name("talos-claude-chat-stdin".into())
            .spawn(move || {
                for line in stdin_rx {
                    if stdin.write_all(line.as_bytes()).is_err() || stdin.flush().is_err() {
                        break;
                    }
                }
                // stdin drops here: the child sees EOF.
            })
            .ok()
    });
    let (tx, rx) = mpsc::channel();
    let reader = child.stdout.take().and_then(|stdout| {
        std::thread::Builder::new()
            .name("talos-claude-chat-stdout".into())
            .spawn(move || read_lines_into(stdout, tx))
            .ok()
    });
    if writer.is_none() || reader.is_none() {
        kill(&mut child);
        return Err("internal");
    }
    let now = Instant::now();
    Ok(ChatSession {
        child,
        pid,
        stdin: Some(stdin_tx),
        writer,
        rx,
        reader,
        run_dir,
        dirs: dirs.clone(),
        key,
        spawned_at: now,
        last_used: now,
        turns: 0,
        next_control: 0,
        interrupt_supported: false,
    })
}

fn read_lines_into(stdout: std::process::ChildStdout, tx: mpsc::Sender<Parsed>) {
    read_lines_with_evidence(stdout, tx, None);
}

fn read_lines_with_evidence(
    stdout: std::process::ChildStdout,
    tx: mpsc::Sender<Parsed>,
    evidence: Option<Arc<Mutex<crate::advisories::research::Evidence>>>,
) {
    let mut lines = super::protocol::LineReader::new(std::io::BufReader::new(stdout));
    while let Ok(line) = lines.next_line() {
        match line {
            super::protocol::Line::Text(text) => {
                if evidence
                    .as_ref()
                    .is_some_and(|capture| lock(capture).observe_claude(&text))
                {
                    // Web work counts as progress while the final structured answer is pending.
                    let _ = tx.send(Parsed::ToolStart);
                }
                if tx.send(claude_stream::parse_line(&text)).is_err() {
                    break;
                }
            }
            super::protocol::Line::TooLong | super::protocol::Line::NotUtf8 => {}
            super::protocol::Line::Eof => break,
        }
    }
}

/// One turn's stream: partials at `PARTIAL_INTERVAL`, the cancel flag every 50 ms, the two
/// timeouts from now. With `uuid` set only a result naming it (or none) ends the turn; a result
/// for another message is ignored. A second `api_retry` for a failed authentication ends the
/// turn at once as `needs_sign_in` instead of waiting out the retries; the first is let
/// through, because Claude Code refreshes an expired plan token and retries after it.
fn stream_turn(
    rx: &Receiver<Parsed>,
    id: &str,
    uuid: Option<&str>,
    cancel: &AtomicBool,
    interrupt_supported: &mut bool,
    first_snapshot: Option<Value>,
    emit: &dyn Fn(StreamPayload),
) -> TurnEnd {
    let started = Instant::now();
    let mut buffer = String::new();
    let mut pending: Option<Value> = None;
    // Sent the moment the model starts its answer, so the chat can leave its waiting state.
    let mut first_snapshot = first_snapshot;
    let mut last_emit: Option<Instant> = None;
    let mut first_deadline = Some(started + FIRST_PARTIAL_TIMEOUT);
    let whole_deadline = started + WHOLE_TIMEOUT;
    loop {
        if cancel.load(Ordering::SeqCst) {
            return TurnEnd::Cancelled;
        }
        let now = Instant::now();
        if now >= whole_deadline || first_deadline.is_some_and(|d| now >= d) {
            return TurnEnd::Timeout;
        }
        if let Some(json) = pending.take() {
            if last_emit.is_none_or(|t| t.elapsed() >= PARTIAL_INTERVAL) {
                last_emit = Some(Instant::now());
                emit(StreamPayload::partial(id, json));
            } else {
                pending = Some(json);
            }
        }
        match rx.recv_timeout(Duration::from_millis(50)) {
            Err(RecvTimeoutError::Timeout) => continue,
            Err(RecvTimeoutError::Disconnected) => return TurnEnd::Exit,
            Ok(Parsed::Other) => continue,
            Ok(Parsed::ToolStart) => {
                first_deadline = None;
                if let Some(json) = first_snapshot.take() {
                    last_emit = Some(Instant::now());
                    emit(StreamPayload::partial(id, json));
                }
            }
            Ok(Parsed::Init { capabilities }) => {
                *interrupt_supported = capabilities.iter().any(|c| c == "interrupt_receipt_v1");
            }
            Ok(Parsed::ApiRetry { auth, attempt }) => {
                if auth && attempt >= AUTH_RETRY_GIVE_UP && uuid.is_some() {
                    return TurnEnd::Error(Classified {
                        code: "needs_sign_in",
                        until: None,
                    });
                }
            }
            Ok(Parsed::Delta(piece)) => {
                first_deadline = None;
                buffer.push_str(&piece);
                if let Some(object) = partial_json::complete_object(&buffer) {
                    pending = Some(Value::Object(object));
                }
            }
            Ok(Parsed::Result(result)) => {
                let mine = match (uuid, result.user_message_uuid.as_deref()) {
                    (Some(want), Some(got)) => want == got,
                    _ => true,
                };
                if !mine {
                    continue;
                }
                return match result.outcome {
                    Ok(output) => TurnEnd::Done(output),
                    Err(error) => {
                        TurnEnd::Error(claude_stream::classify(&error, chrono::Local::now()))
                    }
                };
            }
        }
    }
}

fn kill(child: &mut Child) {
    if matches!(child.try_wait(), Ok(None)) {
        let _ = child.kill();
    }
    let _ = child.wait();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stop_all_cancels_the_holder_and_waits_for_the_slot() {
        let claude = ClaudeCode::default();
        assert!(
            claude.stop_all(Duration::ZERO),
            "an idle slot is free at once"
        );
        let cancel = Arc::new(AtomicBool::new(false));
        claude.busy.store(true, Ordering::SeqCst);
        claude.register(Task::Explain, "abc", &cancel);
        assert!(!claude.stop_all(Duration::from_millis(40)));
        assert!(
            cancel.load(Ordering::SeqCst),
            "the running explanation is told to stop"
        );
        claude.busy.store(false, Ordering::SeqCst);
        assert!(claude.stop_all(Duration::from_millis(40)));
    }

    /// The chat turn tells the webview the answer has started before any text exists, then
    /// streams the reply as it grows; the per-call path announces nothing.
    #[test]
    fn the_chat_turn_announces_the_answer_then_streams_the_reply() {
        use crate::ai::StreamKind;
        use crate::ai::claude_stream::{Parsed, TurnResult};
        let (tx, rx) = mpsc::channel();
        let cancel = AtomicBool::new(false);
        let mut interrupt = false;
        let events = Mutex::new(Vec::new());
        tx.send(Parsed::ToolStart).unwrap_or_default();
        tx.send(Parsed::Delta("{\"reply\":\"Hel".into()))
            .unwrap_or_default();
        tx.send(Parsed::Delta("lo there".into()))
            .unwrap_or_default();
        let late = std::thread::spawn(move || {
            std::thread::sleep(PARTIAL_INTERVAL * 3);
            tx.send(Parsed::Result(TurnResult {
                outcome: Ok(serde_json::json!({
                    "reply": "Hello there", "relatedRuleIds": [], "outsideScope": false, "intents": []
                })),
                user_message_uuid: None,
                result_index: None,
            }))
            .unwrap_or_default();
        });
        let end = stream_turn(
            &rx,
            "t1",
            None,
            &cancel,
            &mut interrupt,
            Some(serde_json::json!({ "reply": "" })),
            &|p| lock(&events).push(p),
        );
        let _ = late.join();
        assert!(matches!(end, TurnEnd::Done(_)));
        let events = events.into_inner().unwrap_or_default();
        let replies: Vec<String> = events
            .iter()
            .filter(|e| e.kind == StreamKind::Partial)
            .filter_map(|e| e.json.as_ref()?.get("reply")?.as_str().map(str::to_owned))
            .collect();
        assert_eq!(replies.first().map(String::as_str), Some(""), "{replies:?}");
        assert!(
            replies.iter().any(|r| r.starts_with("Hel")),
            "the reply streams as it grows: {replies:?}"
        );
        // The caller emits Done from the returned output; the turn itself only streams.
        assert!(events.iter().all(|e| e.kind == StreamKind::Partial));
    }
    use std::os::unix::fs::PermissionsExt;

    fn temp_root(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "talos-claude-test-{tag}-{}-{}",
            std::process::id(),
            random_hex(4)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn live_run_entry(path: &Path) -> LiveRunDir {
        let name = path.file_name().unwrap().to_os_string();
        let directory = std::fs::File::open(path).unwrap();
        LiveRunDir {
            path: path.to_path_buf(),
            name,
            identity: run_dir_identity(&directory).unwrap(),
        }
    }

    fn copy_of_ls(dir: &Path) -> PathBuf {
        let copy = dir.join("ls-copy");
        std::fs::copy("/bin/ls", &copy).unwrap();
        std::fs::set_permissions(&copy, std::fs::Permissions::from_mode(0o755)).unwrap();
        copy
    }

    #[test]
    fn versions_parse_and_compare() {
        assert_eq!(
            Version::parse("2.1.287 (Claude Code)"),
            Some(Version(2, 1, 287))
        );
        assert_eq!(Version::parse("v2.1.259"), Some(Version(2, 1, 259)));
        assert_eq!(Version::parse("2.1"), None);
        assert_eq!(Version::parse("2.1.2.3"), None);
        assert_eq!(Version::parse("latest"), None);
        assert!(Version(2, 1, 259).supported());
        assert!(Version(2, 2, 0).supported());
        assert!(Version(3, 0, 0).supported());
        assert!(!Version(2, 1, 258).supported());
        assert!(!Version(1, 9, 999).supported());
        assert!(Version(2, 1, 287) > Version(2, 1, 259));
        assert_eq!(Version(2, 1, 287).to_string(), "2.1.287");
        assert_eq!(valid_release_version("2.1.292\n"), Some(Version(2, 1, 292)));
        assert_eq!(valid_release_version("<html>"), None);
        assert_eq!(valid_release_version("2.1.292 beta"), None);
    }

    #[test]
    fn the_command_is_absolute_literal_and_scrubbed() {
        let root = temp_root("cmd");
        let dirs = Dirs::under(&root);
        let bin = Verified::trusted_for_tests(Path::new("/opt/talos/claude"));
        let instructions = "You explain. Secret canary: NEVER-IN-ARGS";
        let args = generate_args("You explain.", schemas::EXPLAIN);
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        let command = claude_command(&bin, &dirs, &dirs.config, &refs);
        assert_eq!(command.get_program(), "/opt/talos/claude");
        let got: Vec<String> = command
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert_eq!(got[0], "-p");
        assert!(got.contains(&"--safe-mode".to_owned()));
        assert!(got.contains(&"--no-session-persistence".to_owned()));
        assert!(!got.iter().any(|a| a == "--bare" || a == "--model"));
        let mode = got.iter().position(|a| a == "--permission-mode").unwrap();
        assert_eq!(got[mode + 1], "default");
        assert!(!got.iter().any(|a| a.contains(instructions)));
        assert_eq!(got.last().map(String::as_str), Some(schemas::EXPLAIN));
        let prompt_position = got.iter().position(|a| a == "--json-schema").unwrap();
        assert_eq!(
            prompt_position + 2,
            got.len(),
            "no positional after the schema"
        );
        let envs: Vec<(String, Option<String>)> = command
            .get_envs()
            .map(|(k, v)| {
                (
                    k.to_string_lossy().into_owned(),
                    v.map(|v| v.to_string_lossy().into_owned()),
                )
            })
            .collect();
        let mut keys: Vec<&str> = envs.iter().map(|(k, _)| k.as_str()).collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            [
                "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
                "CLAUDE_CONFIG_DIR",
                "DISABLE_AUTOUPDATER",
                "HOME",
                "LANG",
                "LOGNAME",
                "PATH",
                "USER",
            ]
        );
        let value = |key: &str| {
            envs.iter()
                .find(|(k, _)| k == key)
                .and_then(|(_, v)| v.clone())
                .unwrap()
        };
        assert_eq!(value("PATH"), "/usr/bin:/bin");
        assert_eq!(value("LANG"), "en_GB.UTF-8");
        assert_eq!(value("CLAUDE_CONFIG_DIR"), dirs.config.to_string_lossy());
        // The real account, so the login keychain is found; never a folder of ours.
        let account = account().unwrap();
        assert_eq!(account.home, dirs::home_dir().unwrap());
        assert!(!account.user.is_empty());
        assert!(!account.user.contains('/'));
        assert_eq!(value("HOME"), account.home.to_string_lossy());
        assert_eq!(value("USER"), account.user);
        assert_eq!(value("LOGNAME"), account.user);
        assert!(!value("HOME").starts_with(&*root.to_string_lossy()));
        assert_eq!(command.get_current_dir(), Some(dirs.config.as_path()));
        let _ = std::fs::remove_dir_all(&root);
    }

    /// `option_env!` is read at compile time and cargo rebuilds when it changes, so the test
    /// binary's own environment says which build this is.
    #[test]
    fn the_kill_switch_turns_the_plan_off_for_any_value() {
        assert!(offered_given(None));
        assert!(!offered_given(Some("1")));
        assert!(!offered_given(Some("")));
        assert!(!offered_given(Some("0")));
        let switched_off = std::env::var_os("TALOS_CLAUDE_PLAN_OFF").is_some();
        assert_eq!(offered(), !switched_off);
        let claude = ClaudeCode::default();
        let root = temp_root("kill-switch");
        let dirs = Dirs::under(&root.join("data"));
        if switched_off {
            assert_eq!(claude.status(&dirs, true).state, ProviderState::NotOffered);
            assert!(!claude.info(&dirs).offered);
            let request = GenerateRequest {
                id: "ok1".into(),
                task: super::super::protocol::Task::Explain,
                instructions: "Explain.".into(),
                prompt: "{}".into(),
            };
            let outcome = claude.generate(&dirs, request, &|_| panic!("nothing streams"));
            assert_eq!(outcome, Err("not_offered".into()));
            assert_eq!(Arc::new(claude).start(dirs), Err("not_offered".into()));
        } else {
            assert_ne!(claude.status(&dirs, true).state, ProviderState::NotOffered);
            assert!(claude.info(&dirs).offered);
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    /// The live fetch, run by hand: `cargo test fetch_downloads -- --ignored --nocapture`. It
    /// downloads Anthropic's stable build into a throwaway app-data dir under the temp dir,
    /// checks the manifest's sha256 and the Developer ID signature, then finds the copy again
    /// with the person's own install kept out of the search (`locate_in(None, ..)`) and reads
    /// its `--version` under the throwaway config dir. Starts no sign-in. The dir is deleted
    /// at the end.
    #[test]
    #[ignore]
    fn fetch_downloads_verifies_and_reports_the_version() {
        let root = temp_root("fetch");
        let dirs = Dirs::under(&root.join("data"));
        let started = Instant::now();
        let fetched = fetch(&dirs, &AtomicBool::new(false)).unwrap();
        let took = started.elapsed();
        assert_eq!(fetched.source, Source::Fetched);
        assert!(fetched.version.supported());
        let target = dirs.versions.join(fetched.version.to_string());
        assert_eq!(fetched.bin.path(), target);
        assert!(
            !dirs
                .versions
                .join(format!("{}.part", fetched.version))
                .exists()
        );
        let meta = std::fs::metadata(&target).unwrap();
        assert_eq!(meta.permissions().mode() & 0o777, 0o755);
        let size = meta.len();
        let installed: Installed =
            serde_json::from_slice(&std::fs::read(&dirs.installed).unwrap()).unwrap();
        assert_eq!(installed.version, fetched.version.to_string());
        assert_eq!(installed.path, target);
        // The requirement names the identifier and the team; the signing identity is read for
        // the report only.
        assert!(
            verify(&target).is_ok(),
            "a second codesign check passes too"
        );
        let details = Command::new("/usr/bin/codesign")
            .args(["-d", "--verbose=2", "--"])
            .arg(&target)
            .output()
            .unwrap();
        let details = String::from_utf8_lossy(&details.stderr).into_owned();
        let identity: Vec<&str> = details
            .lines()
            .filter(|l| {
                l.starts_with("Identifier=")
                    || l.starts_with("TeamIdentifier=")
                    || l.starts_with("Authority=")
            })
            .collect();
        // The person's own install is out of the search: only the fetched copy can answer.
        let again = locate_in(None, &dirs).unwrap();
        assert_eq!(again.source, Source::Fetched);
        assert_eq!(again.bin, fetched.bin);
        assert_eq!(again.version, fetched.version);
        let (stdout, code) = run_capture(
            claude_command(&again.bin, &dirs, &dirs.config, &["--version"]),
            SHORT_TIMEOUT,
        )
        .unwrap()
        .unwrap();
        std::fs::remove_dir_all(&root).unwrap();
        eprintln!(
            "--- fetched {} ({size} bytes) in {took:?}\n{}\n--- --version (exit {code:?}): {} ---",
            fetched.version,
            identity.join("\n"),
            stdout.trim()
        );
        assert!(identity.contains(&"Identifier=com.anthropic.claude-code"));
        assert!(identity.contains(&"TeamIdentifier=Q6L2SF6YDW"));
        assert_eq!(Version::parse(&stdout), Some(fetched.version), "{stdout}");
        assert_eq!(code, Some(0));
        assert!(!root.exists(), "the throwaway dir is gone");
    }

    #[test]
    fn a_failed_login_child_is_unavailable_and_a_clean_one_is_closed() {
        let clean = Command::new("/usr/bin/true").status().unwrap();
        let failed = Command::new("/usr/bin/false").status().unwrap();
        assert_eq!(login_exit(clean), ConnectOutcome::Closed);
        assert_eq!(login_exit(failed), ConnectOutcome::ProviderUnavailable);
    }

    #[test]
    fn verify_refuses_other_signers_and_unsigned_copies() {
        let helper = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("binaries/talos-ai-aarch64-apple-darwin");
        assert_eq!(verify(&helper), Err(VerifyError::Rejected));
        let root = temp_root("verify");
        let copy = copy_of_ls(&root);
        assert_eq!(verify(&copy), Err(VerifyError::Rejected));
        assert_eq!(
            verify(Path::new("/nonexistent/claude")),
            Err(VerifyError::Missing)
        );
        assert_eq!(
            verify(&root),
            Err(VerifyError::Missing),
            "a folder is not a binary"
        );
        // Every call runs codesign: a second check of the same copy is rejected the same way.
        assert_eq!(verify(&copy), Err(VerifyError::Rejected));
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Needs the owner's install; run with `cargo test -- --ignored`. The real HOME and USER are
    /// passed, so the login keychain is reachable, and the probe under a throwaway config dir
    /// must still see no sign-in: Claude Code keys its keychain item to CLAUDE_CONFIG_DIR.
    /// Starts no sign-in.
    #[test]
    #[ignore]
    fn auth_status_under_a_throwaway_config_dir_sees_no_sign_in() {
        let bin_path = dirs::home_dir()
            .unwrap()
            .join(".local/share/claude/versions/2.1.287");
        let bin = verify(&bin_path).unwrap();
        let root = temp_root("auth-status");
        let dirs = Dirs::under(&root.join("data"));
        dirs.ensure().unwrap();
        let (stdout, code) = run_capture(
            claude_command(&bin, &dirs, &dirs.config, &["auth", "status"]),
            SHORT_TIMEOUT,
        )
        .unwrap()
        .unwrap();
        let status = auth_status(&bin, &dirs);
        let _ = std::fs::remove_dir_all(&root);
        eprintln!("--- auth status (exit {code:?}) ---\n{stdout}");
        let status = status.unwrap();
        assert!(!status.logged_in, "{stdout}");
        assert_eq!(status.auth_method, "none", "{stdout}");
        assert!(!status.plan_signed_in());
        let real = account().unwrap();
        assert!(
            !stdout.contains(&real.user),
            "no account name in the probe output"
        );
        assert!(!stdout.contains('@'), "no email in the probe output");
    }

    /// Needs the owner's install; run with `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn verify_accepts_the_installed_claude_code() {
        let bin = dirs::home_dir()
            .unwrap()
            .join(".local/share/claude/versions/2.1.287");
        let verified = verify(&bin).unwrap();
        assert_eq!(verified.path(), bin);
        assert!(verify(&bin).is_ok(), "a second check passes too");
    }

    #[test]
    fn locate_prefers_the_highest_supported_verified_install() {
        let root = temp_root("locate");
        let home = root.join("home");
        let versions = home.join(".local/share/claude/versions");
        std::fs::create_dir_all(&versions).unwrap();
        for name in ["2.1.258", "2.1.260", "2.1.290", "junk"] {
            std::fs::write(versions.join(name), b"x").unwrap();
        }
        std::fs::create_dir_all(home.join(".local/bin")).unwrap();
        std::os::unix::fs::symlink(versions.join("2.1.260"), home.join(".local/bin/claude"))
            .unwrap();
        let dirs = Dirs::under(&root.join("data"));
        let rejects_290 = |path: &Path| -> Option<Verified> {
            (path.file_name()?.to_str()? != "2.1.290").then(|| Verified::trusted_for_tests(path))
        };
        let never = |_: &Verified| -> Option<Version> { panic!("file names carry the version") };
        let found = locate_with(Some(&home), &dirs, &rejects_290, &never).unwrap();
        assert_eq!(found.version, Version(2, 1, 260));
        assert_eq!(found.source, Source::Existing);
        assert_eq!(found.bin.path(), versions.join("2.1.260"));

        let accepts_all =
            |path: &Path| -> Option<Verified> { Some(Verified::trusted_for_tests(path)) };
        let found = locate_with(Some(&home), &dirs, &accepts_all, &never).unwrap();
        assert_eq!(found.version, Version(2, 1, 290));

        // Only the symlink remains: its canonical name carries the version.
        for name in ["2.1.258", "2.1.290", "junk"] {
            std::fs::remove_file(versions.join(name)).unwrap();
        }
        let only_link = |path: &Path| -> Option<Verified> {
            (path == versions.join("2.1.260")).then(|| Verified::trusted_for_tests(path))
        };
        let found = locate_with(Some(&home), &dirs, &only_link, &never).unwrap();
        assert_eq!(found.version, Version(2, 1, 260));

        // Nothing of the person's verifies: fall back to installed.json under our versions dir.
        let none = |_: &Path| -> Option<Verified> { None };
        assert!(locate_with(Some(&home), &dirs, &none, &never).is_none());
        std::fs::create_dir_all(&dirs.versions).unwrap();
        let ours = dirs.versions.join("2.1.292");
        std::fs::write(&ours, b"x").unwrap();
        let installed = serde_json::json!({ "version": "2.1.292", "path": ours });
        std::fs::write(&dirs.installed, installed.to_string()).unwrap();
        assert!(
            locate_with(Some(&home), &dirs, &none, &never).is_none(),
            "ours must verify too"
        );
        let found = locate_with(None, &dirs, &accepts_all, &never).unwrap();
        assert_eq!(found.source, Source::Fetched);
        assert_eq!(found.version, Version(2, 1, 292));
        // A path outside our versions dir is never trusted.
        let elsewhere = serde_json::json!({ "version": "2.1.292", "path": "/tmp/claude" });
        std::fs::write(&dirs.installed, elsewhere.to_string()).unwrap();
        assert!(locate_with(None, &dirs, &accepts_all, &never).is_none());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn manifest_parse_reads_the_platform_entry() {
        let text = r#"{"version":"2.1.292","platforms":{"darwin-arm64":{"binary":"claude","checksum":"97A01E5BC74A199E67189435D0331EA3A24EAC2E07DB4B76D9148C5B0386138F","size":235017328},"darwin-x64":{"binary":"claude","checksum":"a9739a215728ce72435885fedb19d1317ee1ccec61e246fbfb3acaf01689c473","size":243514624}}}"#;
        assert_eq!(
            parse_manifest(text, "darwin-arm64"),
            Some(Manifest {
                checksum: "97a01e5bc74a199e67189435d0331ea3a24eac2e07db4b76d9148c5b0386138f".into(),
                size: 235017328,
            })
        );
        assert_eq!(parse_manifest(text, "linux-x64"), None);
        assert_eq!(
            parse_manifest(
                r#"{"platforms":{"darwin-arm64":{"checksum":"zz","size":1}}}"#,
                "darwin-arm64"
            ),
            None
        );
        assert_eq!(parse_manifest("nope", "darwin-arm64"), None);
        assert!(platform().starts_with("darwin-"));
    }

    #[test]
    fn auth_status_parses_a_fixture_and_keeps_two_fields() {
        let fixture = r#"{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","email":"someone@example.com","orgName":"Example","subscriptionType":"max"}"#;
        let status = parse_auth_status(fixture).unwrap();
        assert_eq!(
            status,
            AuthStatus {
                logged_in: true,
                auth_method: "claude.ai".into()
            }
        );
        assert!(status.plan_signed_in());
        let none = parse_auth_status(r#"{"loggedIn":false,"authMethod":"none"}"#).unwrap();
        assert!(!none.plan_signed_in());
        let key = parse_auth_status(r#"{"loggedIn":true,"authMethod":"api_key"}"#).unwrap();
        assert!(!key.plan_signed_in(), "an API key is not the plan");
        assert_eq!(parse_auth_status("Not logged in (exit 1)"), None);
    }

    #[test]
    fn validation_adds_the_leading_dash_rule() {
        let mut req = GenerateRequest {
            id: "ok1".into(),
            task: super::super::protocol::Task::Explain,
            instructions: "Explain.".into(),
            prompt: "{}".into(),
        };
        assert_eq!(validate(&req), Ok(()));
        req.instructions = "--system-prompt".into();
        assert_eq!(validate(&req), Err("invalid_text".into()));
        req.instructions = "x".repeat(MAX_INSTRUCTIONS_CHARS + 1);
        assert_eq!(validate(&req), Err("instructions_too_long".into()));
        req.instructions = "ok".into();
        req.prompt = "y".repeat(MAX_PROMPT_CHARS + 1);
        assert_eq!(validate(&req), Err("prompt_too_long".into()));
        req.prompt.clear();
        req.id = "Bad".into();
        assert_eq!(validate(&req), Err("invalid_id".into()));
    }

    #[test]
    fn dirs_are_owner_only_and_run_dirs_vanish() {
        let root = temp_root("dirs");
        let dirs = Dirs::under(&root);
        dirs.ensure().unwrap();
        for dir in [&dirs.root, &dirs.config, &dirs.versions] {
            let mode = std::fs::metadata(dir).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o700, "{}", dir.display());
        }
        assert!(!dirs.root.join("home").exists(), "no HOME of our own");
        let path = {
            let run = RunDir::create().unwrap();
            assert_eq!(run.path().parent(), Some(Path::new(RUN_DIR_ROOT)));
            assert!(
                !run.path().starts_with(std::env::temp_dir()),
                "never under the per-user temp dir"
            );
            let mode = std::fs::metadata(run.path()).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o700);
            run.path().to_path_buf()
        };
        assert!(!path.exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_sweep_removes_a_stale_run_dir_and_leaves_a_fresh_or_live_one() {
        let root = temp_root("sweep");
        let now = std::time::SystemTime::now();
        let old = now - RUN_DIR_MAX_AGE - Duration::from_secs(60);
        let make = |name: &str, at: std::time::SystemTime| {
            let dir = root.join(name);
            create_private_dir(&dir).unwrap();
            std::fs::File::open(&dir).unwrap().set_modified(at).unwrap();
            dir
        };
        let stale = make("talos-claude-0123456789abcdef", old);
        let fresh = make("talos-claude-fedcba9876543210", now);
        let other = make("talos-claude-test-not-a-run-dir", old);
        let short = make("talos-claude-0123", old);
        let link = root.join("talos-claude-aaaaaaaaaaaaaaaa");
        std::os::unix::fs::symlink(&other, &link).unwrap();
        std::fs::File::open(&link)
            .unwrap()
            .set_modified(old)
            .unwrap();
        // A dir this process holds is never swept, whatever its age.
        let live = make("talos-claude-1111111111111111", old);
        lock(&LIVE_RUN_DIRS).push(live_run_entry(&live));

        assert_eq!(sweep_run_dirs(&root, now), 1);
        assert!(!stale.exists(), "the stale dir is gone");
        assert!(
            fresh.exists(),
            "a fresh dir may be under a live call elsewhere"
        );
        assert!(other.exists(), "not our name");
        assert!(short.exists(), "not our name");
        assert!(link.exists(), "a symlink is never followed");
        assert!(live.exists(), "held by this process");

        lock(&LIVE_RUN_DIRS).retain(|dir| dir.path != live);
        assert_eq!(sweep_run_dirs(&root, now), 1, "released, it is stale");
        assert!(!live.exists());
        assert_eq!(sweep_run_dirs(&root, now), 0);
        assert_eq!(sweep_run_dirs(&root.join("missing"), now), 0);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn stale_sweep_does_not_follow_a_swapped_root() {
        use std::os::unix::fs::symlink;

        let base = temp_root("sweep-swap");
        let root = base.join("validated-root");
        let replacement = base.join("replacement-root");
        std::fs::create_dir(&root).unwrap();
        std::fs::create_dir(&replacement).unwrap();
        let base = base.canonicalize().unwrap();
        let root = base.join("validated-root");
        let moved = base.join("validated-root-moved");
        let replacement = base.join("replacement-root");
        let name = "talos-claude-0123456789abcdef";
        let original = root.join(name);
        let outside = replacement.join(name);
        create_private_dir(&original).unwrap();
        create_private_dir(&outside).unwrap();
        std::fs::write(original.join("contents"), b"original fixture").unwrap();
        std::fs::write(outside.join("contents"), b"outside fixture").unwrap();
        let now = std::time::SystemTime::now();
        let stale_at = now - RUN_DIR_MAX_AGE - Duration::from_secs(60);
        std::fs::File::open(&original)
            .unwrap()
            .set_modified(stale_at)
            .unwrap();
        std::fs::File::open(&outside)
            .unwrap()
            .set_modified(stale_at)
            .unwrap();

        let removed = sweep_run_dirs_inner(&root, now, |_| {
            std::fs::rename(&root, &moved).unwrap();
            symlink(&replacement, &root).unwrap();
        });

        assert_eq!(removed, 1);
        assert!(
            outside.join("contents").exists(),
            "sweep must stay inside the opened root"
        );
        assert!(!moved.join(name).exists());
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn stale_sweep_refuses_a_file_replacing_the_checked_run_dir() {
        let root = temp_root("sweep-file-swap").canonicalize().unwrap();
        let moved = root.join("original-moved");
        let name = "talos-claude-0123456789abcdef";
        let candidate = root.join(name);
        create_private_dir(&candidate).unwrap();
        std::fs::write(candidate.join("contents"), b"original fixture").unwrap();
        let now = std::time::SystemTime::now();
        std::fs::File::open(&candidate)
            .unwrap()
            .set_modified(now - RUN_DIR_MAX_AGE - Duration::from_secs(60))
            .unwrap();

        let removed = sweep_run_dirs_inner(&root, now, |_| {
            std::fs::rename(&candidate, &moved).unwrap();
            std::fs::write(&candidate, b"replacement file").unwrap();
        });

        assert_eq!(removed, 0);
        assert_eq!(std::fs::read(&candidate).unwrap(), b"replacement file");
        assert!(moved.join("contents").exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn stale_sweep_refuses_a_directory_replacing_the_checked_run_dir() {
        let root = temp_root("sweep-dir-swap").canonicalize().unwrap();
        let moved = root.join("original-moved");
        let name = "talos-claude-0123456789abcdef";
        let candidate = root.join(name);
        create_private_dir(&candidate).unwrap();
        std::fs::write(candidate.join("contents"), b"original fixture").unwrap();
        let now = std::time::SystemTime::now();
        std::fs::File::open(&candidate)
            .unwrap()
            .set_modified(now - RUN_DIR_MAX_AGE - Duration::from_secs(60))
            .unwrap();

        let removed = sweep_run_dirs_inner(&root, now, |_| {
            std::fs::rename(&candidate, &moved).unwrap();
            create_private_dir(&candidate).unwrap();
            std::fs::write(candidate.join("contents"), b"replacement directory").unwrap();
        });

        assert_eq!(removed, 0);
        assert_eq!(
            std::fs::read(candidate.join("contents")).unwrap(),
            b"replacement directory"
        );
        assert!(moved.join("contents").exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn run_dir_drop_stays_inside_its_opened_root() {
        use std::os::unix::fs::symlink;

        let base = temp_root("run-dir-drop-swap").canonicalize().unwrap();
        let root = base.join("root");
        let moved = base.join("root-moved");
        let replacement = base.join("replacement");
        std::fs::create_dir(&root).unwrap();
        std::fs::create_dir(&replacement).unwrap();

        let run = RunDir::create_under(&root).unwrap();
        let original = run.path().to_path_buf();
        let name = original.file_name().unwrap();
        let outside = replacement.join(name);
        create_private_dir(&outside).unwrap();
        std::fs::write(outside.join("contents"), b"outside fixture").unwrap();

        std::fs::rename(&root, &moved).unwrap();
        symlink(&replacement, &root).unwrap();
        drop(run);

        assert!(
            !moved.join(name).exists(),
            "the original run dir is removed"
        );
        assert_eq!(
            std::fs::read(outside.join("contents")).unwrap(),
            b"outside fixture",
            "drop must not follow the replaced root path"
        );
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn run_cleanup_checks_child_identity_before_removing_replacement_contents() {
        let root = temp_root("run-child-swap").canonicalize().unwrap();
        let child = root.join("nested");
        let moved = root.join("nested-moved");
        create_private_dir(&child).unwrap();
        std::fs::write(child.join("original"), b"original fixture").unwrap();
        let directory = std::fs::File::open(&root).unwrap();
        let mut budget = RunCleanupBudget {
            entries: 0,
            bytes: 0,
        };
        let mut swapped = false;

        let result = remove_run_contents_with(&directory, 0, &mut budget, &mut |_, name| {
            if name == "nested" && !swapped {
                std::fs::rename(&child, &moved).unwrap();
                create_private_dir(&child).unwrap();
                std::fs::write(child.join("replacement"), b"replacement fixture").unwrap();
                swapped = true;
            }
        });

        assert!(
            swapped,
            "the test replaced the entry after its initial stat"
        );
        assert!(result.is_err(), "cleanup refuses a different opened inode");
        assert_eq!(
            std::fs::read(child.join("replacement")).unwrap(),
            b"replacement fixture"
        );
        assert_eq!(
            std::fs::read(moved.join("original")).unwrap(),
            b"original fixture"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn run_dir_names_are_the_prefix_and_sixteen_hex_digits() {
        assert!(is_run_dir_name("talos-claude-0123456789abcdef"));
        assert!(!is_run_dir_name("talos-claude-0123456789ABCDEF"));
        assert!(!is_run_dir_name("talos-claude-0123456789abcde"));
        assert!(!is_run_dir_name("talos-claude-0123456789abcdefg"));
        assert!(!is_run_dir_name("talos-claude-test-x"));
        assert!(!is_run_dir_name("claude-0123456789abcdef"));
        let run = RunDir::create().unwrap();
        let name = run.path().file_name().unwrap().to_str().unwrap();
        assert!(is_run_dir_name(name), "{name}");
        assert!(
            lock(&LIVE_RUN_DIRS)
                .iter()
                .any(|live| live.path == run.path())
        );
        let path = run.path().to_path_buf();
        drop(run);
        assert!(!lock(&LIVE_RUN_DIRS).iter().any(|live| live.path == path));
    }

    #[test]
    fn status_without_a_binary_is_not_connected_and_errors_are_remembered() {
        let root = temp_root("status");
        let dirs = Dirs::under(&root.join("data"));
        let claude = ClaudeCode::default();
        if offered() {
            // The person's own install may exist on this Mac; only the error cache is asserted.
            claude.remember_error("limit_reached", Some("2099-01-01T00:00:00Z".into()));
            let status = claude.current_error(false).unwrap();
            assert_eq!(status.state, ProviderState::LimitReached);
            assert_eq!(status.until.as_deref(), Some("2099-01-01T00:00:00Z"));
            claude.remember_error("limit_reached", Some("2000-01-01T00:00:00Z".into()));
            assert!(
                claude.current_error(false).is_none(),
                "a past reset time expires"
            );
            claude.remember_error("provider_unavailable", None);
            assert_eq!(
                claude.current_error(false).map(|s| s.state),
                Some(ProviderState::ProviderUnavailable)
            );
            assert!(claude.current_error(true).is_none(), "fresh clears it");
            claude.remember_error("needs_sign_in", None);
            assert_eq!(
                claude.current_error(true).map(|s| s.state),
                Some(ProviderState::NeedsSignIn)
            );
            // With a binary on this Mac the logout runs under the throwaway config dir and the
            // status probe reports no sign-in; without one, disconnect must refuse rather than
            // claim the sign-in is cleared.
            let has_binary = locate(&dirs).is_some();
            let cleared = claude.disconnect(&dirs);
            assert_eq!(cleared.is_ok(), has_binary, "{cleared:?}");
            assert_eq!(claude.current_error(false).is_none(), has_binary);
        } else {
            assert_eq!(claude.status(&dirs, true).state, ProviderState::NotOffered);
        }
        let info = ClaudeCode::default().info(&Dirs::under(&root.join("empty")));
        assert_eq!(info.offered, offered());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_cancel_during_a_stalled_download_is_seen_and_a_full_body_is_checked() {
        use std::net::TcpListener;
        let root = temp_root("download");
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (release, held) = mpsc::channel::<()>();
        // Headers and one chunk, then nothing until the test lets go.
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut head = [0u8; 4096];
            let _ = stream.read(&mut head);
            let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 1000000\r\n\r\n");
            let _ = stream.write_all(&[7u8; 1024]);
            let _ = stream.flush();
            let _ = held.recv_timeout(Duration::from_secs(20));
        });
        let url = format!("http://127.0.0.1:{port}/stalled");
        let manifest = Manifest {
            checksum: "0".repeat(64),
            size: 1_000_000,
        };
        let part = root.join("stalled.part");
        let cancel = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&cancel);
        let canceller = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(400));
            flag.store(true, Ordering::SeqCst);
        });
        let started = Instant::now();
        let result = download(&url, &manifest, &part, &cancel);
        assert_eq!(result.unwrap_err(), FetchError::Cancelled);
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "cancel seen while the body stalls"
        );
        canceller.join().unwrap();
        let _ = release.send(());
        server.join().unwrap();

        // A complete body is hashed and compared with the manifest.
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let body = vec![9u8; 200 * 1024];
        let digest: String = Sha256::digest(&body)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        let served = body.clone();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut head = [0u8; 4096];
            let _ = stream.read(&mut head);
            let _ = stream.write_all(
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n",
                    served.len()
                )
                .as_bytes(),
            );
            let _ = stream.write_all(&served);
            let _ = stream.flush();
        });
        let url = format!("http://127.0.0.1:{port}/claude");
        let part = root.join("whole.part");
        let wrong = Manifest {
            checksum: "0".repeat(64),
            size: body.len() as u64,
        };
        assert_eq!(
            download(&url, &wrong, &part, &AtomicBool::new(false)).unwrap_err(),
            FetchError::ChecksumMismatch
        );
        server.join().unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let served = body.clone();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut head = [0u8; 4096];
            let _ = stream.read(&mut head);
            let _ = stream.write_all(
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n",
                    served.len()
                )
                .as_bytes(),
            );
            let _ = stream.write_all(&served);
            let _ = stream.flush();
        });
        let url = format!("http://127.0.0.1:{port}/claude");
        let right = Manifest {
            checksum: digest,
            size: body.len() as u64,
        };
        download(&url, &right, &part, &AtomicBool::new(false)).unwrap();
        assert_eq!(std::fs::read(&part).unwrap(), body);
        server.join().unwrap();
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Manual recorder, run once by hand. Points Claude Code at a local listener that answers 401
    /// and checks what the first request carries. The child gets the real HOME and USER, as in
    /// the app, and a throwaway config dir under the temp dir; nothing is signed in.
    #[test]
    #[ignore]
    fn recorder_shows_the_prompt_on_stdin_and_no_canary() {
        use std::io::BufRead;
        use std::net::TcpListener;
        let bin_path = dirs::home_dir()
            .unwrap()
            .join(".local/share/claude/versions/2.1.287");
        let bin = verify(&bin_path).unwrap();
        let root = temp_root("recorder");
        let dirs = Dirs::under(&root.join("data"));
        dirs.ensure().unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let capture = std::thread::spawn(move || {
            // Claude Code first sends HEAD /api/hello, then POSTs the message, maybe on the same
            // keep-alive connection. Answer the probe 200 and capture the first POST.
            let deadline = Instant::now() + Duration::from_secs(45);
            while Instant::now() < deadline {
                let Ok((mut stream, _)) = listener.accept() else {
                    continue;
                };
                let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
                let mut reader = std::io::BufReader::new(stream.try_clone().unwrap());
                loop {
                    let mut head = String::new();
                    let mut length = 0usize;
                    loop {
                        let mut line = String::new();
                        if reader.read_line(&mut line).unwrap_or(0) == 0 {
                            break;
                        }
                        if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                            length = v.trim().parse().unwrap_or(0);
                        }
                        head.push_str(&line);
                        if line == "\r\n" {
                            break;
                        }
                    }
                    if head.is_empty() {
                        break;
                    }
                    let mut body = vec![0u8; length];
                    let _ = reader.read_exact(&mut body);
                    if head.starts_with("POST ") {
                        let _ = stream.write_all(
                            b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}",
                        );
                        return (head, String::from_utf8_lossy(&body).into_owned());
                    }
                    let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n");
                }
            }
            (String::new(), String::new())
        });
        let run_dir = RunDir::create().unwrap();
        let canary_dir = run_dir.path().parent().unwrap().to_path_buf();
        let canary = canary_dir.join("CLAUDE.md");
        std::fs::write(&canary, "CANARY-CLAUDE-MD-7731").unwrap();
        let args = generate_args("SYSTEM-PROMPT-MARKER-4412 You explain.", schemas::EXPLAIN);
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        let mut command = claude_command(&bin, &dirs, run_dir.path(), &refs);
        command
            .stdin(Stdio::piped())
            .env("ANTHROPIC_API_KEY", "dummy")
            .env("ANTHROPIC_BASE_URL", format!("http://127.0.0.1:{port}"));
        let mut child = command.spawn().unwrap();
        {
            let mut stdin = child.stdin.take().unwrap();
            stdin
                .write_all(b"{\"turns\":[{\"role\":\"user\",\"content\":\"PROMPT-MARKER-9901\"}]}")
                .unwrap();
        }
        let stdout = child.stdout.take().and_then(exec::spawn_reader);
        let _ = child.wait_timeout(Duration::from_secs(60));
        kill(&mut child);
        let (out, _) = exec::join(stdout);
        let (head, body) = capture.join().unwrap();
        let _ = std::fs::remove_file(&canary);
        let _ = std::fs::remove_dir_all(&root);
        let real = account().unwrap();
        let home = real.home.to_string_lossy().into_owned();
        let account = real.user;
        let config = dirs.config.to_string_lossy().into_owned();
        eprintln!(
            "--- request head ---\n{head}\n--- body ({} bytes) ---\n{body}\n--- stdout ---\n{}",
            body.len(),
            String::from_utf8_lossy(out.as_slice())
        );
        assert!(
            body.contains("PROMPT-MARKER-9901"),
            "the prompt arrived via stdin"
        );
        assert!(
            body.contains("SYSTEM-PROMPT-MARKER-4412"),
            "the system prompt is sent"
        );
        assert!(
            !body.contains("CANARY-CLAUDE-MD-7731"),
            "no ancestor CLAUDE.md"
        );
        assert!(!body.contains(&home), "no home path");
        assert!(!body.contains(&account), "no account name");
        assert!(!body.contains("/Users/"), "no path under /Users");
        assert!(!body.contains(&config), "no config dir path");
        // Claude Code names the cwd; it must carry no per-user path.
        assert!(!body.contains("/var/folders/"), "no per-user temp path");
        assert!(
            !body.contains(&std::env::temp_dir().to_string_lossy().into_owned()),
            "no per-user temp path"
        );
    }

    // ----- the chat session -----

    /// A `#!/bin/sh` stand-in for Claude Code's stream-json loop. It prints the init line,
    /// logs every stdin line under `out/<pid>.lines`, and answers each user line by the
    /// `MODE:<name>` word in its content (two deltas and a result by default). `AUTH_RETRY` is
    /// one authentication retry line before the normal reply; `AUTH_DEAD` is two and no reply.
    const FAKE_CHILD: &str = r#"#!/bin/sh
    OUT=__OUT__
    LOG="$OUT/$$.lines"
    : > "$LOG"
    echo '{"type":"system","subtype":"init","capabilities":["interrupt_receipt_v1"],"session_id":"s","uuid":"i"}'
    while IFS= read -r line; do
      printf '%s\n' "$line" >> "$LOG"
      case "$line" in
        *'"type":"user"'*) ;;
        *) continue ;;
      esac
      uuid=$(printf '%s' "$line" | sed -n 's/.*"uuid":"\([^"]*\)".*/\1/p')
      mode=$(printf '%s' "$line" | sed -n 's/.*MODE:\([A-Z0-9_]*\).*/\1/p')
      case "$mode" in
        SLEEP)
          IFS= read -r ctl && printf '%s\n' "$ctl" >> "$LOG"
          echo '{"type":"result","subtype":"error_during_execution","is_error":true,"errors":["Request interrupted by user"],"user_message_uuid":"'"$uuid"'"}'
          continue ;;
        AUTH_RETRY)
          echo '{"type":"system","subtype":"api_retry","attempt":1,"max_retries":10,"retry_delay_ms":500,"error_status":401,"error":"authentication_failed"}' ;;
        AUTH_DEAD)
          echo '{"type":"system","subtype":"api_retry","attempt":1,"max_retries":10,"retry_delay_ms":500,"error_status":401,"error":"authentication_failed"}'
          echo '{"type":"system","subtype":"api_retry","attempt":2,"max_retries":10,"retry_delay_ms":1000,"error_status":401,"error":"authentication_failed"}'
          IFS= read -r ctl && printf '%s\n' "$ctl" >> "$LOG"
          continue ;;
        HANG)
          exec sleep 30 ;;
        EXIT)
          echo eof >> "$LOG"
          exit 0 ;;
        ERR400)
          echo '{"type":"result","subtype":"success","is_error":true,"api_error_status":"400","result":"bad request","user_message_uuid":"'"$uuid"'"}'
          continue ;;
        STRAY)
          echo '{"type":"result","subtype":"success","is_error":false,"user_message_uuid":"not-this-one","structured_output":{"reply":"stray","relatedRuleIds":[],"outsideScope":false,"intents":[]}}' ;;
      esac
      echo '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"reply\":\"Hello"}}}'
      echo '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":" there\",\"relatedRuleIds\":[],\"outsideScope\":false,\"intents\":[]}"}}}'
      echo '{"type":"result","subtype":"success","is_error":false,"user_message_uuid":"'"$uuid"'","result_index":0,"structured_output":{"reply":"Hello there","relatedRuleIds":[],"outsideScope":false,"intents":[]}}'
    done
    echo eof >> "$LOG"
    "#;

    struct FakeSetup {
        claude: ClaudeCode,
        dirs: Dirs,
        out: PathBuf,
        root: PathBuf,
    }

    /// A `ClaudeCode` whose located binary is the fake, under a throwaway app-data dir.
    fn with_fake(tag: &str, limits: ChatLimits) -> FakeSetup {
        let root = temp_root(tag);
        let out = root.join("out");
        std::fs::create_dir_all(&out).unwrap();
        let script = root.join("claude-fake");
        std::fs::write(
            &script,
            FAKE_CHILD.replace("__OUT__", &out.to_string_lossy()),
        )
        .unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        let dirs = Dirs::under(&root.join("data"));
        dirs.ensure().unwrap();
        let claude = ClaudeCode::with_chat_limits(limits);
        *lock(&claude.fake_bin) = Some(script);
        FakeSetup {
            claude,
            dirs,
            out,
            root,
        }
    }

    impl FakeSetup {
        /// Marks the cached sign-in so a warm spawns without a probe.
        fn signed_in(&self) {
            *lock(&self.claude.auth_cache) = Some((true, Instant::now()));
        }

        fn lines_of(&self, pid: u32) -> String {
            std::fs::read_to_string(self.out.join(format!("{pid}.lines"))).unwrap_or_default()
        }

        /// Polls until the child's log holds `needle`.
        fn wait_for_line(&self, pid: u32, needle: &str) -> String {
            let deadline = Instant::now() + Duration::from_secs(5);
            loop {
                let text = self.lines_of(pid);
                if text.contains(needle) || Instant::now() >= deadline {
                    return text;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
        }

        fn turn(
            &self,
            id: &str,
            instructions: &str,
            prompt: &str,
        ) -> Result<Vec<StreamPayload>, String> {
            let events = Mutex::new(Vec::new());
            let request = GenerateRequest {
                id: id.into(),
                task: Task::Chat,
                instructions: instructions.into(),
                prompt: prompt.into(),
            };
            self.claude
                .chat_turn(&self.dirs, request, &|p| lock(&events).push(p))?;
            Ok(events.into_inner().unwrap_or_default())
        }

        /// Ends the session and removes the root, retried while an end thread or the fake
        /// child is still writing under it.
        fn finish(self) {
            self.claude.end_chat();
            let deadline = Instant::now() + Duration::from_secs(5);
            loop {
                std::thread::sleep(Duration::from_millis(100));
                let _ = std::fs::remove_dir_all(&self.root);
                if !self.root.exists() || Instant::now() >= deadline {
                    return;
                }
            }
        }
    }

    fn kinds(events: &[StreamPayload]) -> Vec<(super::super::StreamKind, Option<String>)> {
        events.iter().map(|e| (e.kind, e.code.clone())).collect()
    }

    fn done_reply(events: &[StreamPayload]) -> Option<String> {
        events
            .iter()
            .find(|e| e.kind == super::super::StreamKind::Done)
            .and_then(|e| e.json.as_ref())
            .and_then(|j| j.get("reply"))
            .and_then(Value::as_str)
            .map(str::to_owned)
    }

    const INSTR: &str = "You chat. Chat prompt marker.";

    #[test]
    fn chat_args_add_stream_json_input_and_keep_the_locked_flags() {
        let plain = generate_args(INSTR, schemas::CHAT);
        let chat = chat_args(INSTR, schemas::CHAT);
        assert_eq!(chat.len(), plain.len() + 2);
        let out = chat.iter().position(|a| a == "--output-format").unwrap();
        assert_eq!(
            chat.get(out..out + 4).unwrap(),
            [
                "--output-format",
                "stream-json",
                "--input-format",
                "stream-json"
            ]
        );
        let mut without: Vec<String> = chat.clone();
        without.drain(out + 2..out + 4);
        assert_eq!(without, plain, "nothing else differs");
        for flag in [
            "-p",
            "--safe-mode",
            "--disable-slash-commands",
            "--tools",
            "--allowedTools",
            "--strict-mcp-config",
            "--system-prompt",
            "--max-turns",
            "--no-session-persistence",
            "--permission-prompts",
            "--permission-mode",
            "--verbose",
            "--include-partial-messages",
            "--json-schema",
        ] {
            assert!(chat.contains(&flag.to_owned()), "{flag}");
        }
        for absent in [
            "--replay-user-messages",
            "--resume",
            "--bare",
            "--model",
            "--continue",
        ] {
            assert!(!chat.contains(&absent.to_owned()), "{absent}");
        }
        assert_eq!(chat.last().map(String::as_str), Some(schemas::CHAT));
        let turns = chat.iter().position(|a| a == "--max-turns").unwrap();
        assert_eq!(chat.get(turns + 1).map(String::as_str), Some("2"));
        assert_ne!(
            SessionKey::of(INSTR, schemas::CHAT),
            SessionKey::of("other", schemas::CHAT)
        );
        let uuid = random_uuid_v4();
        assert_eq!(uuid.len(), 36);
        assert_eq!(uuid.get(14..15), Some("4"));
        assert!(matches!(uuid.get(19..20), Some("8" | "9" | "a" | "b")));
        assert_eq!(
            ChatLimits::DEFAULT,
            ChatLimits {
                idle: Duration::from_secs(600),
                lifetime: Duration::from_secs(1800),
                max_turns: 3
            }
        );
    }

    #[test]
    fn a_chat_session_answers_two_turns_over_one_child() {
        let f = with_fake("chat-two", ChatLimits::DEFAULT);
        f.signed_in();
        assert_eq!(
            f.claude.warm_chat(&f.dirs, INSTR),
            Ok(ChatWarm {
                state: ChatWarmState::Ready
            })
        );
        let pid = f.claude.chat_pid().unwrap();
        assert_eq!(
            f.claude.warm_chat(&f.dirs, INSTR).map(|w| w.state),
            Ok(ChatWarmState::Ready),
            "idempotent"
        );
        assert_eq!(f.claude.chat_pid(), Some(pid));
        assert!(!f.claude.is_busy());

        let one = f
            .turn("one", INSTR, "{\"turns\":[\"first MARKER-1\"]}")
            .unwrap();
        assert_eq!(done_reply(&one).as_deref(), Some("Hello there"));
        assert!(
            one.iter()
                .any(|e| e.kind == super::super::StreamKind::Partial),
            "{:?}",
            kinds(&one)
        );
        let two = f
            .turn("two", INSTR, "{\"turns\":[\"second MARKER-2\"]}")
            .unwrap();
        assert_eq!(done_reply(&two).as_deref(), Some("Hello there"));
        assert_eq!(f.claude.chat_pid(), Some(pid), "the same child");
        assert!(!f.claude.is_busy());
        assert!(lock(&f.claude.inflight).is_none());

        let log = f.lines_of(pid);
        let users: Vec<&str> = log
            .lines()
            .filter(|l| l.contains("\"type\":\"user\""))
            .collect();
        assert_eq!(users.len(), 2, "{log}");
        for (line, marker) in users.iter().zip(["MARKER-1", "MARKER-2"]) {
            let value: Value = serde_json::from_str(line).unwrap();
            assert_eq!(value["type"], "user");
            assert_eq!(value["message"]["role"], "user");
            assert!(
                value["message"]["content"]
                    .as_str()
                    .unwrap()
                    .contains(marker)
            );
            assert_eq!(value["parent_tool_use_id"], Value::Null);
            assert_eq!(value["client_composed"], true);
            assert_eq!(value["uuid"].as_str().unwrap().len(), 36);
            assert_eq!(value.as_object().unwrap().len(), 5, "no other field");
        }
        let first: Value = serde_json::from_str(users[0]).unwrap();
        let second: Value = serde_json::from_str(users[1]).unwrap();
        assert_ne!(first["uuid"], second["uuid"]);
        assert!(!log.contains("control_request"));
        f.finish();
    }

    #[test]
    fn a_turn_without_a_warm_spawns_and_a_changed_instructions_respawns() {
        let f = with_fake("chat-cold", ChatLimits::DEFAULT);
        assert_eq!(f.claude.chat_pid(), None);
        let one = f.turn("one", INSTR, "{}").unwrap();
        assert_eq!(done_reply(&one).as_deref(), Some("Hello there"));
        let first = f.claude.chat_pid().unwrap();
        let two = f.turn("two", "You chat differently.", "{}").unwrap();
        assert_eq!(done_reply(&two).as_deref(), Some("Hello there"));
        let second = f.claude.chat_pid().unwrap();
        assert_ne!(first, second, "a changed prompt is a new process");
        let old = f.wait_for_line(first, "eof");
        assert!(old.contains("eof"), "the old child saw stdin close: {old}");
        assert!(
            !old.contains("control_request"),
            "no interrupt without a turn in flight"
        );
        let held = lock(&f.claude.chat)
            .as_ref()
            .unwrap()
            .run_dir
            .path()
            .to_path_buf();
        assert!(
            lock(&LIVE_RUN_DIRS).iter().any(|live| live.path == held),
            "the live session holds its run dir"
        );
        assert!(held.exists());
        f.finish();
    }

    #[test]
    fn a_cancel_interrupts_then_closes_stdin_and_frees_the_slot_at_once() {
        let f = Arc::new(with_fake("chat-cancel", ChatLimits::DEFAULT));
        f.signed_in();
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        let first = f.claude.chat_pid().unwrap();
        let first_dir = lock(&f.claude.chat)
            .as_ref()
            .unwrap()
            .run_dir
            .path()
            .to_path_buf();
        let runner = Arc::clone(&f);
        let turn = std::thread::spawn(move || runner.turn("stall", INSTR, "MODE:SLEEP {}"));
        let deadline = Instant::now() + Duration::from_secs(5);
        while lock(&f.claude.inflight).as_ref().map(|i| i.id.as_str()) != Some("stall") {
            assert!(Instant::now() < deadline, "the turn registers");
            std::thread::sleep(Duration::from_millis(10));
        }
        f.wait_for_line(first, "\"type\":\"user\"");
        f.claude.cancel("stall");
        let events = turn.join().unwrap().unwrap();
        assert_eq!(
            kinds(&events),
            [(super::super::StreamKind::Error, Some("cancelled".into()))]
        );
        // The slot is free at once: a turn within 100 ms answers on a new child.
        let started = Instant::now();
        let next = f.turn("next", INSTR, "{}").unwrap();
        assert!(started.elapsed() < Duration::from_secs(3));
        assert_eq!(done_reply(&next).as_deref(), Some("Hello there"));
        let second = f.claude.chat_pid().unwrap();
        assert_ne!(first, second, "the interrupted process is never reused");
        let old = f.wait_for_line(first, "eof");
        let control = old.find("control_request").expect(&old);
        let eof = old.find("eof").expect(&old);
        assert!(control < eof, "interrupt, then stdin closed: {old}");
        assert!(
            old.contains("\"request\":{\"subtype\":\"interrupt\"}"),
            "{old}"
        );
        assert!(old.contains("\"request_id\":\"int-1\""), "{old}");
        let deadline = Instant::now() + Duration::from_secs(5);
        while lock(&LIVE_RUN_DIRS)
            .iter()
            .any(|live| live.path == first_dir)
            && Instant::now() < deadline
        {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(
            !lock(&LIVE_RUN_DIRS)
                .iter()
                .any(|live| live.path == first_dir),
            "the old run dir is released"
        );
        assert!(!first_dir.exists(), "and removed");
        Arc::try_unwrap(f).ok().unwrap().finish();
    }

    #[test]
    fn a_cancelled_turn_releases_the_slot_once() {
        let f = Arc::new(with_fake("chat-cancel-once", ChatLimits::DEFAULT));
        f.signed_in();
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        let first = f.claude.chat_pid().unwrap();
        let runner = Arc::clone(&f);
        let turn = std::thread::spawn(move || runner.turn("stall", INSTR, "MODE:SLEEP {}"));
        let deadline = Instant::now() + Duration::from_secs(5);
        while lock(&f.claude.inflight).as_ref().map(|i| i.id.as_str()) != Some("stall") {
            assert!(Instant::now() < deadline, "the turn registers");
            std::thread::sleep(Duration::from_millis(10));
        }
        f.wait_for_line(first, "\"type\":\"user\"");
        // A watch call takes the slot the instant it is free and registers itself.
        let taker = Arc::clone(&f);
        let intruder = std::thread::spawn(move || {
            let deadline = Instant::now() + Duration::from_secs(5);
            while taker
                .claude
                .busy
                .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                .is_err()
            {
                assert!(Instant::now() < deadline, "the slot frees");
                std::thread::yield_now();
            }
            *lock(&taker.claude.inflight) = Some(InFlight {
                id: "watch-after".into(),
                task: Task::Watch,
                cancel: Arc::new(AtomicBool::new(false)),
            });
        });
        f.claude.cancel("stall");
        let events = turn.join().unwrap().unwrap();
        intruder.join().unwrap();
        assert_eq!(
            kinds(&events),
            [(super::super::StreamKind::Error, Some("cancelled".into()))]
        );
        // The cancelled turn's return must not wipe the new holder.
        assert!(f.claude.is_busy(), "the slot stays with the new holder");
        assert_eq!(
            lock(&f.claude.inflight).as_ref().map(|i| i.id.clone()),
            Some("watch-after".into()),
            "the new holder's registration survives"
        );
        *lock(&f.claude.inflight) = None;
        f.claude.busy.store(false, Ordering::SeqCst);
        f.wait_for_line(first, "eof");
        Arc::try_unwrap(f).ok().unwrap().finish();
    }

    /// Stop, then Send: the adapter resolves the stopped turn at once, so the next turn can reach
    /// `take_slot` before the cancelled one has seen its flag on the 50 ms poll. It waits.
    #[test]
    fn a_turn_sent_right_after_a_cancel_waits_for_the_slot_instead_of_busy() {
        let f = Arc::new(with_fake("chat-cancel-send", ChatLimits::DEFAULT));
        f.signed_in();
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        let first = f.claude.chat_pid().unwrap();
        let runner = Arc::clone(&f);
        let stalled = std::thread::spawn(move || runner.turn("stall", INSTR, "MODE:SLEEP {}"));
        let deadline = Instant::now() + Duration::from_secs(5);
        while lock(&f.claude.inflight).as_ref().map(|i| i.id.as_str()) != Some("stall") {
            assert!(Instant::now() < deadline, "the turn registers");
            std::thread::sleep(Duration::from_millis(10));
        }
        f.wait_for_line(first, "\"type\":\"user\"");
        f.claude.cancel("stall");
        // No join: the next turn lands while the cancelled one still holds the slot.
        let next = f.turn("next", INSTR, "{}").unwrap();
        assert_eq!(done_reply(&next).as_deref(), Some("Hello there"));
        let events = stalled.join().unwrap().unwrap();
        assert_eq!(
            kinds(&events),
            [(super::super::StreamKind::Error, Some("cancelled".into()))]
        );
        let second = f.claude.chat_pid().unwrap();
        assert_ne!(first, second, "the interrupted process is never reused");
        f.wait_for_line(first, "eof");
        Arc::try_unwrap(f).ok().unwrap().finish();
    }

    /// The same on the cold path, where the cancelled turn reads its flag only once the session
    /// lock is its own, about a second into a spawn: the next turn waits that out, never busy.
    #[test]
    fn a_turn_sent_after_a_cancel_during_a_cold_spawn_waits_for_the_slot() {
        let f = Arc::new(with_fake("chat-cancel-cold-send", ChatLimits::DEFAULT));
        f.signed_in();
        assert_eq!(f.claude.chat_pid(), None);
        // The test holds the session lock where the cold spawn would.
        let held = lock(&f.claude.chat);
        let runner = Arc::clone(&f);
        let cold = std::thread::spawn(move || runner.turn("cold", INSTR, "MODE:SLEEP {}"));
        let deadline = Instant::now() + Duration::from_secs(5);
        while lock(&f.claude.inflight).as_ref().map(|i| i.id.as_str()) != Some("cold") {
            assert!(Instant::now() < deadline, "the turn registers");
            std::thread::sleep(Duration::from_millis(10));
        }
        f.claude.cancel("cold");
        let sender = Arc::clone(&f);
        let next = std::thread::spawn(move || sender.turn("next", INSTR, "{}"));
        // The next turn is waiting on the slot, not answered busy, while the lock is held.
        std::thread::sleep(Duration::from_millis(200));
        assert!(
            !next.is_finished(),
            "the next turn waits for the cancelled holder"
        );
        drop(held);
        let events = cold.join().unwrap().unwrap();
        assert_eq!(
            kinds(&events),
            [(super::super::StreamKind::Error, Some("cancelled".into()))]
        );
        let next = next.join().unwrap().unwrap();
        assert_eq!(done_reply(&next).as_deref(), Some("Hello there"));
        assert!(!f.claude.is_busy());
        Arc::try_unwrap(f).ok().unwrap().finish();
    }

    /// Parks a fake holder on the slot and returns its cancel flag.
    fn hold_slot_as(f: &FakeSetup, id: &str, task: Task) -> Arc<AtomicBool> {
        let cancel = Arc::new(AtomicBool::new(false));
        f.claude.busy.store(true, Ordering::SeqCst);
        *lock(&f.claude.inflight) = Some(InFlight {
            id: id.into(),
            task,
            cancel: Arc::clone(&cancel),
        });
        cancel
    }

    /// Lets the fake holder go, in the order a real one does.
    fn free_slot(f: &FakeSetup) {
        *lock(&f.claude.inflight) = None;
        f.claude.busy.store(false, Ordering::SeqCst);
    }

    /// Polls until the request with `id` is registered as the waiter.
    fn wait_for_waiter(f: &FakeSetup, id: &str) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while lock(&f.claude.waiting).as_ref().map(|w| w.id.as_str()) != Some(id) {
            assert!(Instant::now() < deadline, "the request waits for the slot");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    fn explain_request(id: &str, task: Task) -> GenerateRequest {
        GenerateRequest {
            id: id.into(),
            task,
            instructions: INSTR.into(),
            prompt: "{}".into(),
        }
    }

    /// A chat turn typed while an explanation streams: the turn waits for the slot instead of
    /// answering `busy`, then runs.
    #[test]
    fn a_chat_turn_during_an_explanation_waits_for_the_slot_then_runs() {
        let f = Arc::new(with_fake("chat-queue-wait", ChatLimits::DEFAULT));
        f.signed_in();
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        hold_slot_as(&f, "explain1", Task::Explain);
        let runner = Arc::clone(&f);
        let turn = std::thread::spawn(move || runner.turn("one", INSTR, "{}"));
        wait_for_waiter(&f, "one");
        std::thread::sleep(Duration::from_millis(200));
        assert!(!turn.is_finished(), "the turn waits, not busy");
        assert_eq!(
            lock(&f.claude.inflight).as_ref().map(|i| i.id.clone()),
            Some("explain1".into()),
            "the explanation keeps the slot while the turn waits"
        );
        free_slot(&f);
        let events = turn.join().unwrap().unwrap();
        assert_eq!(done_reply(&events).as_deref(), Some("Hello there"));
        assert!(lock(&f.claude.waiting).is_none(), "the waiter is cleared");
        assert!(!f.claude.is_busy());
        Arc::try_unwrap(f).ok().unwrap().finish();
    }

    /// One waiter at most: a chat turn and an explanation that land while one request already
    /// waits are refused with `busy` at once, and the first waiter keeps its place.
    #[test]
    fn a_second_waiter_is_refused_with_busy() {
        let f = Arc::new(with_fake("chat-queue-second", ChatLimits::DEFAULT));
        f.signed_in();
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        hold_slot_as(&f, "explain1", Task::Explain);
        let runner = Arc::clone(&f);
        let turn = std::thread::spawn(move || runner.turn("one", INSTR, "{}"));
        wait_for_waiter(&f, "one");
        let started = Instant::now();
        assert_eq!(f.turn("two", INSTR, "{}"), Err("busy".into()));
        let refused = f
            .claude
            .generate(&f.dirs, explain_request("e2", Task::Explain), &|_| {
                panic!("nothing streams")
            });
        assert_eq!(refused, Err("busy".into()));
        assert!(
            started.elapsed() < Duration::from_secs(1),
            "refused without a wait"
        );
        assert_eq!(
            lock(&f.claude.waiting).as_ref().map(|w| w.id.clone()),
            Some("one".into()),
            "the first waiter keeps its place"
        );
        free_slot(&f);
        let events = turn.join().unwrap().unwrap();
        assert_eq!(done_reply(&events).as_deref(), Some("Hello there"));
        Arc::try_unwrap(f).ok().unwrap().finish();
    }

    /// Stop while the turn waits (the adapter calls `claude_cancel` with the turn's id), and an
    /// end of the chat while a turn waits: the waiter answers `cancelled` without the slot and
    /// sends nothing to the session.
    #[test]
    fn a_waiter_whose_cancel_flag_is_set_returns_cancelled_without_the_slot() {
        let f = Arc::new(with_fake("chat-queue-cancel", ChatLimits::DEFAULT));
        f.signed_in();
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        let pid = f.claude.chat_pid().unwrap();
        hold_slot_as(&f, "explain1", Task::Explain);
        let runner = Arc::clone(&f);
        let turn = std::thread::spawn(move || runner.turn("one", INSTR, "{}"));
        wait_for_waiter(&f, "one");
        f.claude.cancel("one");
        assert_eq!(turn.join().unwrap(), Err("cancelled".into()));
        assert!(f.claude.is_busy(), "the explanation keeps the slot");
        assert_eq!(
            lock(&f.claude.inflight).as_ref().map(|i| i.id.clone()),
            Some("explain1".into())
        );
        assert!(lock(&f.claude.waiting).is_none());
        assert!(
            !f.lines_of(pid).contains("\"type\":\"user\""),
            "nothing was sent to the session"
        );
        let runner = Arc::clone(&f);
        let turn = std::thread::spawn(move || runner.turn("two", INSTR, "{}"));
        wait_for_waiter(&f, "two");
        f.claude.end_chat();
        assert_eq!(turn.join().unwrap(), Err("cancelled".into()));
        assert!(f.claude.is_busy(), "the explanation still keeps the slot");
        assert!(lock(&f.claude.waiting).is_none());
        free_slot(&f);
        Arc::try_unwrap(f).ok().unwrap().finish();
    }

    /// The watch keeps today's rule: `busy` at once, never a wait, and a watch call that takes
    /// the slot while a person waits is cancelled for them.
    #[test]
    fn the_watch_gets_busy_at_once_and_yields_to_a_waiting_person() {
        let f = Arc::new(with_fake("chat-queue-watch", ChatLimits::DEFAULT));
        f.signed_in();
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        hold_slot_as(&f, "explain1", Task::Explain);
        let started = Instant::now();
        let refused = f
            .claude
            .generate(&f.dirs, explain_request("w1", Task::Watch), &|_| {
                panic!("nothing streams")
            });
        assert_eq!(refused, Err("busy".into()));
        assert!(started.elapsed() < Duration::from_millis(500));
        assert!(lock(&f.claude.waiting).is_none(), "the watch never queues");
        let runner = Arc::clone(&f);
        let turn = std::thread::spawn(move || runner.turn("one", INSTR, "{}"));
        wait_for_waiter(&f, "one");
        // The explanation ends and a watch call grabs the slot between two polls.
        let watch_cancel = Arc::new(AtomicBool::new(false));
        *lock(&f.claude.inflight) = Some(InFlight {
            id: "w2".into(),
            task: Task::Watch,
            cancel: Arc::clone(&watch_cancel),
        });
        let deadline = Instant::now() + Duration::from_secs(5);
        while !watch_cancel.load(Ordering::SeqCst) {
            assert!(
                Instant::now() < deadline,
                "the waiting person cancels the watch call"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        free_slot(&f);
        let events = turn.join().unwrap().unwrap();
        assert_eq!(done_reply(&events).as_deref(), Some("Hello there"));
        assert!(!f.claude.is_busy());
        Arc::try_unwrap(f).ok().unwrap().finish();
    }

    /// A holder that outlasts `QUEUE_WAIT` (shortened here) leaves the waiter with `busy`.
    #[test]
    fn a_wait_longer_than_queue_wait_ends_in_busy() {
        let f = with_fake("chat-queue-timeout", ChatLimits::DEFAULT);
        f.signed_in();
        *lock(&f.claude.queue_wait) = Some(Duration::from_millis(200));
        hold_slot_as(&f, "explain1", Task::Explain);
        let started = Instant::now();
        assert_eq!(f.turn("one", INSTR, "{}"), Err("busy".into()));
        let took = started.elapsed();
        assert!(
            took >= Duration::from_millis(200) && took < Duration::from_secs(2),
            "waited {took:?}"
        );
        assert!(lock(&f.claude.waiting).is_none());
        assert!(f.claude.is_busy(), "the holder keeps the slot");
        free_slot(&f);
        f.finish();
    }

    /// A turn in flight at exit: the turn hands its child to an end thread, and the exit hook
    /// kills that child instead of leaving it to the thread's waits (2 s + 2 s) that the exit
    /// would cut short.
    #[test]
    fn the_exit_hook_kills_a_child_handed_to_an_end_thread() {
        let f = Arc::new(with_fake("chat-exit-mid-turn", ChatLimits::DEFAULT));
        f.signed_in();
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        let first = f.claude.chat_pid().unwrap();
        let runner = Arc::clone(&f);
        // The child ignores stdin from here on, so only a signal ends it within the waits.
        let turn = std::thread::spawn(move || runner.turn("hang", INSTR, "MODE:HANG {}"));
        f.wait_for_line(first, "\"type\":\"user\"");
        std::thread::sleep(Duration::from_millis(50));
        let started = Instant::now();
        f.claude.end_chat_now();
        assert!(
            started.elapsed() < Duration::from_secs(1),
            "no waits at exit"
        );
        let events = turn.join().unwrap().unwrap();
        assert_eq!(
            kinds(&events),
            [(super::super::StreamKind::Error, Some("cancelled".into()))]
        );
        // The end thread reaps the killed child at once; without the kill it would hold the
        // pid for the interrupt and end waits.
        let deadline = Instant::now() + Duration::from_secs(1);
        while !lock(&f.claude.ending).is_empty() {
            assert!(
                Instant::now() < deadline,
                "the killed child is reaped at once"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        // SAFETY: signal 0 checks the pid without sending anything; our own child, now reaped.
        let still_there = unsafe { libc::kill(first as i32, 0) } == 0;
        assert!(!still_there, "the child is gone");
        assert!(f.claude.chat_pid().is_none());
        Arc::try_unwrap(f).ok().unwrap().finish();
    }

    #[test]
    fn the_exit_hook_kills_a_child_an_earlier_end_thread_still_holds() {
        let f = with_fake("chat-exit-ending", ChatLimits::DEFAULT);
        f.signed_in();
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        let first = f.claude.chat_pid().unwrap();
        // The child becomes deaf to stdin, then a new warm with other instructions hands it
        // to an end thread while it still runs.
        let events = std::thread::scope(|s| {
            let runner = &f;
            let turn = s.spawn(move || runner.turn("hang", INSTR, "MODE:HANG {}"));
            f.wait_for_line(first, "\"type\":\"user\"");
            std::thread::sleep(Duration::from_millis(50));
            f.claude.cancel("hang");
            turn.join().unwrap().unwrap()
        });
        assert_eq!(
            kinds(&events),
            [(super::super::StreamKind::Error, Some("cancelled".into()))]
        );
        assert_eq!(lock(&f.claude.ending).as_slice(), [first]);
        f.claude.end_chat_now();
        let deadline = Instant::now() + Duration::from_secs(1);
        while !lock(&f.claude.ending).is_empty() {
            assert!(
                Instant::now() < deadline,
                "the killed child is reaped at once"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        // SAFETY: signal 0 checks the pid without sending anything; our own child, now reaped.
        let still_there = unsafe { libc::kill(first as i32, 0) } == 0;
        assert!(!still_there, "the child is gone");
        f.finish();
    }

    /// The exit hook signals by pid, so a pid leaves `ending` in the critical section that reaps
    /// it; a reaped pid left listed could be reused by the OS and killed by mistake.
    #[test]
    fn a_listed_ending_pid_is_never_a_reaped_child() {
        let f = with_fake("chat-ending-reaped", ChatLimits::DEFAULT);
        f.signed_in();
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        let pid = f.claude.chat_pid().unwrap();
        // The fake exits on stdin EOF, so the end thread reaps it well within CHAT_END_WAIT and
        // then does its file work.
        f.claude.end_chat();
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let listed = lock(&f.claude.ending);
            if !listed.contains(&pid) {
                break;
            }
            // SAFETY: signal 0 checks the pid without sending anything; our own child.
            let exists = unsafe { libc::kill(pid as i32, 0) } == 0;
            assert!(exists, "a listed pid is an unreaped child");
            drop(listed);
            assert!(Instant::now() < deadline, "the end thread delists the pid");
            std::thread::yield_now();
        }
        f.finish();
    }

    /// A child that died on its own is reaped by `alive()` before the sweep hands it off, so
    /// its pid is free for reuse; the hand-off must not list it, not even until the end thread
    /// runs. The `ending` lock is held across the sweep: a hand-off that lists the pid blocks
    /// on it and the sweep never returns.
    #[test]
    fn a_child_reaped_before_hand_off_is_never_listed() {
        let f = with_fake("chat-ending-dead", ChatLimits::DEFAULT);
        f.signed_in();
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        let pid = f.claude.chat_pid().unwrap();
        // SAFETY: SIGKILL to our own child by pid, read from the live session; no memory is
        // touched.
        unsafe {
            libc::kill(pid as i32, libc::SIGKILL);
        }
        let listed = lock(&f.claude.ending);
        let (tx, rx) = mpsc::channel();
        std::thread::scope(|s| {
            let runner = &f;
            s.spawn(move || {
                let deadline = Instant::now() + Duration::from_secs(5);
                while !runner.claude.chat_sweep() && Instant::now() < deadline {
                    std::thread::sleep(Duration::from_millis(10));
                }
                let _ = tx.send(());
            });
            let swept = rx.recv_timeout(Duration::from_secs(2));
            assert!(
                swept.is_ok(),
                "the sweep hands off a reaped child without listing its pid"
            );
            assert!(
                !listed.contains(&pid),
                "a reaped pid is never listed in ending"
            );
            drop(listed);
        });
        assert!(f.claude.chat_pid().is_none(), "the dead session was swept");
        f.finish();
    }

    #[test]
    fn a_stray_result_for_another_uuid_is_ignored() {
        let f = with_fake("chat-stray", ChatLimits::DEFAULT);
        let events = f.turn("one", INSTR, "MODE:STRAY {}").unwrap();
        assert_eq!(done_reply(&events).as_deref(), Some("Hello there"));
        let pid = f.claude.chat_pid().unwrap();
        // An API error filed under success ends the turn and the session.
        let bad = f.turn("two", INSTR, "MODE:ERR400 {}").unwrap();
        assert_eq!(
            kinds(&bad),
            [(
                super::super::StreamKind::Error,
                Some("provider_unavailable".into())
            )]
        );
        assert_eq!(f.claude.chat_pid(), None);
        f.wait_for_line(pid, "eof");
        f.finish();
    }

    #[test]
    fn one_auth_retry_is_waited_out_and_the_turn_completes() {
        let f = with_fake("chat-auth-once", ChatLimits::DEFAULT);
        let events = f.turn("one", INSTR, "MODE:AUTH_RETRY {}").unwrap();
        assert_eq!(done_reply(&events).as_deref(), Some("Hello there"));
        assert!(f.claude.chat_pid().is_some(), "the session is kept");
        assert_eq!(f.claude.current_error(false), None, "nothing cached");
        assert_eq!(
            f.claude.warm_chat(&f.dirs, INSTR).map(|w| w.state),
            Ok(ChatWarmState::Ready),
            "the live session is reused"
        );
        f.finish();
    }

    #[test]
    fn a_second_auth_retry_ends_the_turn_as_needs_sign_in_and_the_session() {
        let f = with_fake("chat-auth", ChatLimits::DEFAULT);
        let started = Instant::now();
        let events = f.turn("one", INSTR, "MODE:AUTH_DEAD {}").unwrap();
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "no wait for the retries"
        );
        assert_eq!(
            kinds(&events),
            [(
                super::super::StreamKind::Error,
                Some("needs_sign_in".into())
            )]
        );
        assert_eq!(f.claude.chat_pid(), None);
        assert_eq!(
            f.claude.current_error(false).map(|s| s.state),
            Some(ProviderState::NeedsSignIn)
        );
        assert_eq!(
            f.claude.warm_chat(&f.dirs, INSTR),
            Err("needs_sign_in".into()),
            "the cached error refuses the respawn"
        );
        f.finish();
    }

    #[test]
    fn an_exit_without_a_result_is_provider_unavailable() {
        let f = with_fake("chat-exit", ChatLimits::DEFAULT);
        let events = f.turn("one", INSTR, "MODE:EXIT {}").unwrap();
        assert_eq!(
            kinds(&events),
            [(
                super::super::StreamKind::Error,
                Some("provider_unavailable".into())
            )]
        );
        assert_eq!(f.claude.chat_pid(), None);
        assert_eq!(
            f.claude.current_error(false).map(|s| s.state),
            Some(ProviderState::ProviderUnavailable)
        );
        assert!(!f.claude.is_busy());
        f.finish();
    }

    #[test]
    fn idle_lifetime_and_the_turn_cap_end_the_session() {
        let limits = ChatLimits {
            idle: Duration::from_millis(100),
            lifetime: Duration::from_secs(1),
            max_turns: 2,
        };
        let f = with_fake("chat-limits", limits);
        f.signed_in();
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        assert!(!f.claude.chat_sweep(), "fresh");
        std::thread::sleep(Duration::from_millis(150));
        assert!(f.claude.chat_sweep(), "idle");
        assert_eq!(f.claude.chat_pid(), None);

        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        let pid = f.claude.chat_pid().unwrap();
        f.turn("one", INSTR, "{}").unwrap();
        assert_eq!(f.claude.chat_pid(), Some(pid));
        f.turn("two", INSTR, "{}").unwrap();
        assert_eq!(
            f.claude.chat_pid(),
            None,
            "the turn cap ends it after the done"
        );
        f.wait_for_line(pid, "eof");

        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        std::thread::sleep(Duration::from_millis(1100));
        // Past the lifetime a turn respawns rather than reuse the old child.
        let old = f.claude.chat_pid().unwrap();
        f.turn("three", INSTR, "{}").unwrap();
        assert_ne!(f.claude.chat_pid(), Some(old));
        f.claude.end_chat();
        std::thread::sleep(Duration::from_millis(100));
        // A child that died on its own is swept too.
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        let pid = f.claude.chat_pid().unwrap();
        // SAFETY: our own child, by the pid we spawned.
        unsafe {
            libc::kill(pid as i32, libc::SIGKILL);
        }
        std::thread::sleep(Duration::from_millis(50));
        assert!(f.claude.chat_sweep(), "gone");
        assert_eq!(f.claude.chat_pid(), None);
        f.finish();
    }

    /// The end thread's fallback: the session is taken back and ended on the kill path, so the
    /// child is reaped and its run dir removed before the caller continues.
    #[test]
    fn the_inline_end_reaps_the_child_and_removes_its_run_dir() {
        let f = with_fake("chat-end-inline", ChatLimits::DEFAULT);
        f.signed_in();
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        let session = lock(&f.claude.chat).take().unwrap();
        let pid = session.pid;
        let run_dir = session.run_dir.path().to_path_buf();
        let shared = Mutex::new(Some(session));
        end_session_inline(&shared, &f.claude.ending);
        assert!(lock(&shared).is_none(), "taken");
        // SAFETY: signal 0 checks the pid without sending anything; our own child, now waited.
        let still_there = unsafe { libc::kill(pid as i32, 0) } == 0;
        assert!(!still_there, "reaped");
        assert!(!run_dir.exists(), "run dir gone");
        assert!(
            !lock(&LIVE_RUN_DIRS).iter().any(|live| live.path == run_dir),
            "not held"
        );
        f.finish();
    }

    #[test]
    fn the_credential_gate_refuses_warm_and_turn_and_ends_the_session() {
        let f = with_fake("chat-gate", ChatLimits::DEFAULT);
        f.signed_in();
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        let pid = f.claude.chat_pid().unwrap();
        {
            let _hold = GateHold::new(&f.claude.chat_gate);
            f.claude.end_chat();
            assert_eq!(f.claude.chat_pid(), None);
            assert_eq!(
                f.claude.warm_chat(&f.dirs, INSTR),
                Err("not_connected".into())
            );
            assert_eq!(f.turn("one", INSTR, "{}"), Err("not_connected".into()));
            assert!(!f.claude.is_busy());
            f.wait_for_line(pid, "eof");
        }
        assert!(!f.claude.chat_gate.load(Ordering::SeqCst));
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        assert!(f.claude.chat_pid().is_some());
        f.finish();
    }

    #[test]
    fn a_disconnect_ends_the_chat_session() {
        let f = with_fake("chat-disconnect", ChatLimits::DEFAULT);
        f.signed_in();
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        let pid = f.claude.chat_pid().unwrap();
        // The fake's logout exits 0; the real codesign then rejects the script, so the
        // sign-out reports unavailable. The session is gone either way.
        let _ = f.claude.disconnect(&f.dirs);
        assert_eq!(f.claude.chat_pid(), None);
        assert!(
            !f.claude.chat_gate.load(Ordering::SeqCst),
            "the hold is released"
        );
        f.wait_for_line(pid, "eof");
        f.signed_in();
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        f.finish();
    }

    #[test]
    fn an_end_chat_during_a_cold_spawn_cancels_the_turn_at_once() {
        let f = Arc::new(with_fake("chat-end-cold", ChatLimits::DEFAULT));
        assert_eq!(f.claude.chat_pid(), None);
        // The test holds the session lock where the cold spawn would. The turn must register
        // before it waits, or an end landing in the spawn window waits out the whole turn.
        let held = lock(&f.claude.chat);
        let runner = Arc::clone(&f);
        let turn = std::thread::spawn(move || runner.turn("cold", INSTR, "MODE:SLEEP {}"));
        let deadline = Instant::now() + Duration::from_secs(5);
        while lock(&f.claude.inflight).as_ref().map(|i| i.id.as_str()) != Some("cold") {
            assert!(
                Instant::now() < deadline,
                "the turn registers before the session lock"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        let ender = Arc::clone(&f);
        let end = std::thread::spawn(move || {
            let started = Instant::now();
            ender.claude.end_chat();
            started.elapsed()
        });
        std::thread::sleep(Duration::from_millis(100));
        drop(held);
        let events = turn.join().unwrap().unwrap();
        assert_eq!(
            kinds(&events),
            [(super::super::StreamKind::Error, Some("cancelled".into()))]
        );
        let took = end.join().unwrap();
        assert!(took < Duration::from_secs(5), "end_chat waited {took:?}");
        assert_eq!(f.claude.chat_pid(), None, "nothing outlives the end");
        assert!(!f.claude.is_busy());
        Arc::try_unwrap(f).ok().unwrap().finish();
    }

    #[test]
    fn an_end_chat_whose_first_look_predates_the_turn_still_cancels_it() {
        let f = Arc::new(with_fake("chat-end-early", ChatLimits::DEFAULT));
        // The test holds the session lock so the end's first look finds no turn in flight and
        // the turn registers after it. The end must flag it on a later look, not wait it out.
        let held = lock(&f.claude.chat);
        let ender = Arc::clone(&f);
        let end = std::thread::spawn(move || {
            let started = Instant::now();
            ender.claude.end_chat();
            started.elapsed()
        });
        std::thread::sleep(Duration::from_millis(100));
        let runner = Arc::clone(&f);
        let turn = std::thread::spawn(move || runner.turn("late", INSTR, "MODE:SLEEP {}"));
        let deadline = Instant::now() + Duration::from_secs(5);
        while lock(&f.claude.inflight).as_ref().map(|i| i.id.as_str()) != Some("late") {
            assert!(Instant::now() < deadline, "the turn registers");
            std::thread::sleep(Duration::from_millis(10));
        }
        std::thread::sleep(Duration::from_millis(100));
        drop(held);
        let events = turn.join().unwrap().unwrap();
        assert_eq!(
            kinds(&events),
            [(super::super::StreamKind::Error, Some("cancelled".into()))]
        );
        let took = end.join().unwrap();
        assert!(took < Duration::from_secs(5), "end_chat waited {took:?}");
        assert_eq!(f.claude.chat_pid(), None, "nothing outlives the end");
        assert!(!f.claude.is_busy());
        Arc::try_unwrap(f).ok().unwrap().finish();
    }

    #[test]
    fn the_busy_slot_is_shared_with_the_judge() {
        let f = with_fake("chat-busy", ChatLimits::DEFAULT);
        // A watch call holds the slot: the chat cancels it and waits for the slot.
        let cancel = Arc::new(AtomicBool::new(false));
        f.claude.busy.store(true, Ordering::SeqCst);
        *lock(&f.claude.inflight) = Some(InFlight {
            id: "watch1".into(),
            task: Task::Watch,
            cancel: Arc::clone(&cancel),
        });
        let flag = Arc::clone(&cancel);
        let events = std::thread::scope(|scope| {
            scope.spawn(|| {
                while !flag.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(10));
                }
                *lock(&f.claude.inflight) = None;
                f.claude.busy.store(false, Ordering::SeqCst);
            });
            f.turn("one", INSTR, "{}").unwrap()
        });
        assert_eq!(done_reply(&events).as_deref(), Some("Hello there"));
        assert!(!f.claude.is_busy());
        // An explanation holds the slot: the chat waits for it to end, then runs.
        hold_slot_as(&f, "explain1", Task::Explain);
        let events = std::thread::scope(|scope| {
            scope.spawn(|| {
                std::thread::sleep(Duration::from_millis(200));
                free_slot(&f);
            });
            f.turn("two", INSTR, "{}").unwrap()
        });
        assert_eq!(done_reply(&events).as_deref(), Some("Hello there"));
        assert!(!f.claude.is_busy());
        // And a chat turn holds it against the judge.
        let bad = GenerateRequest {
            id: "x".into(),
            task: Task::Explain,
            instructions: INSTR.into(),
            prompt: "{}".into(),
        };
        assert_eq!(
            f.claude
                .chat_turn(&f.dirs, bad, &|_| panic!("nothing streams")),
            Err("invalid_input".into())
        );
        f.finish();
    }

    #[test]
    fn a_full_writer_queue_ends_the_session() {
        let f = with_fake("chat-queue", ChatLimits::DEFAULT);
        f.signed_in();
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        let pid = f.claude.chat_pid().unwrap();
        // A rendezvous channel with nobody receiving reads as full.
        let (full, _kept) = mpsc::sync_channel::<String>(0);
        let original = lock(&f.claude.chat).as_mut().unwrap().stdin.replace(full);
        let events = f.turn("one", INSTR, "{}").unwrap();
        drop(original);
        assert_eq!(
            kinds(&events),
            [(
                super::super::StreamKind::Error,
                Some("provider_unavailable".into())
            )]
        );
        assert_eq!(f.claude.chat_pid(), None);
        f.wait_for_line(pid, "eof");
        // A writer that has gone reads the same.
        f.claude.clear_errors();
        f.signed_in();
        f.claude.warm_chat(&f.dirs, INSTR).unwrap();
        let (gone, dropped) = mpsc::sync_channel::<String>(1);
        drop(dropped);
        let original = lock(&f.claude.chat).as_mut().unwrap().stdin.replace(gone);
        let events = f.turn("two", INSTR, "{}").unwrap();
        drop(original);
        assert_eq!(
            kinds(&events)
                .first()
                .and_then(|(_, c)| c.clone())
                .as_deref(),
            Some("provider_unavailable")
        );
        assert_eq!(f.claude.chat_pid(), None);
        f.finish();
    }

    #[test]
    fn session_files_naming_a_dead_run_dir_are_removed() {
        let root = temp_root("sessions");
        let dirs = Dirs::under(&root.join("data"));
        dirs.ensure().unwrap();
        let sessions = dirs.config.join(SESSIONS_DIR);
        std::fs::create_dir_all(&sessions).unwrap();
        let live = RunDir::create().unwrap();
        let write = |pid: u32, cwd: &str| {
            std::fs::write(
                sessions.join(format!("{pid}.json")),
                serde_json::json!({ "pid": pid, "cwd": cwd, "sessionId": "s" }).to_string(),
            )
            .unwrap();
            std::fs::write(sessions.join(format!("{pid}.abc.key")), "k").unwrap();
        };
        write(101, "/private/tmp/talos-claude-0123456789abcdef");
        write(102, "/Users/someone/project");
        write(103, &live.path().to_string_lossy());
        write(104, "/private/tmp/talos-claude-not-a-run-dir");
        std::fs::write(sessions.join("notes.json"), "{}").unwrap();
        std::fs::write(sessions.join("105.json"), "not json").unwrap();
        assert_eq!(sweep_session_files(&dirs), 1);
        assert!(!sessions.join("101.json").exists());
        assert!(!sessions.join("101.abc.key").exists());
        assert!(sessions.join("102.json").exists(), "another folder");
        assert!(sessions.join("102.abc.key").exists());
        assert!(sessions.join("103.json").exists(), "held by this process");
        assert!(sessions.join("104.json").exists(), "not our name");
        assert!(sessions.join("105.json").exists());
        assert!(sessions.join("notes.json").exists());
        let gone = live.path().to_path_buf();
        drop(live);
        assert!(!gone.exists());
        assert_eq!(
            sweep_session_files(&dirs),
            1,
            "released and gone, it is swept"
        );
        assert!(!sessions.join("103.json").exists());
        assert!(!sessions.join("103.abc.key").exists());
        remove_session_files(&dirs, 102);
        assert!(!sessions.join("102.json").exists());
        assert!(!sessions.join("102.abc.key").exists());
        assert_eq!(sweep_session_files(&Dirs::under(&root.join("none"))), 0);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn warm_skips_the_spawn_on_a_cached_error_or_no_sign_in() {
        let f = with_fake("chat-warm", ChatLimits::DEFAULT);
        assert_eq!(
            f.claude.warm_chat(&f.dirs, "-flag"),
            Err("invalid_text".into())
        );
        assert_eq!(
            f.claude
                .warm_chat(&f.dirs, &"x".repeat(MAX_INSTRUCTIONS_CHARS + 1)),
            Err("instructions_too_long".into())
        );
        f.claude
            .remember_error("limit_reached", Some("2099-01-01T00:00:00Z".into()));
        assert_eq!(
            f.claude.warm_chat(&f.dirs, INSTR),
            Err("limit_reached".into())
        );
        assert_eq!(f.claude.chat_pid(), None, "no spawn");
        f.claude.remember_error("plan_not_eligible", None);
        assert_eq!(
            f.claude.warm_chat(&f.dirs, INSTR),
            Err("plan_not_eligible".into())
        );
        f.claude.remember_error("provider_unavailable", None);
        assert_eq!(
            f.claude.warm_chat(&f.dirs, INSTR),
            Err("provider_unavailable".into())
        );
        f.claude.clear_errors();
        // No cached sign-in: the probe runs the fake's `auth status`, which reports none.
        assert_eq!(
            f.claude.warm_chat(&f.dirs, INSTR),
            Err("not_connected".into())
        );
        assert_eq!(f.claude.chat_pid(), None);
        f.signed_in();
        assert_eq!(
            f.claude.warm_chat(&f.dirs, INSTR).map(|w| w.state),
            Ok(ChatWarmState::Ready)
        );
        assert!(f.claude.chat_pid().is_some());
        assert!(!f.claude.is_busy(), "warm never takes the slot");
        f.finish();
    }

    /// One POST the recorder saw.
    struct Recorded {
        head: String,
        body: String,
    }

    /// A canned Anthropic streaming body: one StructuredOutput call.
    fn sse(events: &[(&str, Value)]) -> String {
        events
            .iter()
            .map(|(name, data)| format!("event: {name}\ndata: {data}\n\n"))
            .collect()
    }

    fn sse_tool_use(reply: &str) -> String {
        let input = serde_json::json!({
            "reply": reply,
            "relatedRuleIds": [],
            "outsideScope": false,
            "intents": []
        })
        .to_string();
        let (head, tail) = input.split_at(input.len() / 2);
        sse(&[
            (
                "message_start",
                serde_json::json!({"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"claude-sonnet-4-5","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":10,"output_tokens":1}}}),
            ),
            (
                "content_block_start",
                serde_json::json!({"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_1","name":"StructuredOutput","input":{}}}),
            ),
            (
                "content_block_delta",
                serde_json::json!({"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":head}}),
            ),
            (
                "content_block_delta",
                serde_json::json!({"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":tail}}),
            ),
            (
                "content_block_stop",
                serde_json::json!({"type":"content_block_stop","index":0}),
            ),
            (
                "message_delta",
                serde_json::json!({"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":20}}),
            ),
            ("message_stop", serde_json::json!({"type":"message_stop"})),
        ])
    }

    /// Answers HEAD and GET with 200 and empty, POSTs with the canned StructuredOutput stream;
    /// holds a POST open while `stall` is set.
    fn recorder(
        listener: std::net::TcpListener,
        records: Arc<Mutex<Vec<Recorded>>>,
        stall: Arc<AtomicBool>,
        stop: Arc<AtomicBool>,
    ) {
        use std::io::BufRead;
        listener.set_nonblocking(true).unwrap();
        while !stop.load(Ordering::SeqCst) {
            let Ok((mut stream, _)) = listener.accept() else {
                std::thread::sleep(Duration::from_millis(20));
                continue;
            };
            let records = Arc::clone(&records);
            let stall = Arc::clone(&stall);
            let stop = Arc::clone(&stop);
            std::thread::spawn(move || {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
                let mut reader = std::io::BufReader::new(stream.try_clone().unwrap());
                loop {
                    let mut head = String::new();
                    let mut length = 0usize;
                    loop {
                        let mut line = String::new();
                        if reader.read_line(&mut line).unwrap_or(0) == 0 {
                            break;
                        }
                        if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                            length = v.trim().parse().unwrap_or(0);
                        }
                        head.push_str(&line);
                        if line == "\r\n" {
                            break;
                        }
                    }
                    if head.is_empty() {
                        return;
                    }
                    let mut body = vec![0u8; length];
                    let _ = reader.read_exact(&mut body);
                    let body = String::from_utf8_lossy(&body).into_owned();
                    if !head.starts_with("POST ") {
                        let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n");
                        continue;
                    }
                    lock(&records).push(Recorded {
                        head: head.clone(),
                        body: body.clone(),
                    });
                    if stall.load(Ordering::SeqCst) {
                        // Hold the request open; the client gives up or the test ends.
                        while stall.load(Ordering::SeqCst) && !stop.load(Ordering::SeqCst) {
                            std::thread::sleep(Duration::from_millis(50));
                        }
                        return;
                    }
                    // The newest user message names the marker; the reply quotes it. Every
                    // POST is answered with the StructuredOutput call: on 2.1.287 that call
                    // ends the turn with no second request.
                    let marker = body
                        .rfind("PROMPT-MARKER-99")
                        .and_then(|i| body.get(i..i + 18))
                        .unwrap_or("")
                        .to_owned();
                    let payload = sse_tool_use(&format!("Reply to {marker}"));
                    let _ = stream.write_all(
                        format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\n\r\n{payload}",
                            payload.len()
                        )
                        .as_bytes(),
                    );
                    let _ = stream.flush();
                }
            });
        }
    }

    /// The go/no-go gate for the long-lived session, run by hand:
    /// `cargo test chat_session_recorder -- --ignored --nocapture`. Needs the owner's 2.1.287.
    /// A throwaway config dir, a dummy API key and a local recorder in place of the API; the
    /// real HOME and USER as in the app; nothing signed in; everything removed at the end.
    #[test]
    #[ignore]
    fn chat_session_recorder_answers_two_messages_over_one_process() {
        use std::net::TcpListener;
        let bin_path = dirs::home_dir()
            .unwrap()
            .join(".local/share/claude/versions/2.1.287");
        let bin = verify(&bin_path).unwrap();
        let root = temp_root("chat-recorder");
        let dirs = Dirs::under(&root.join("data"));
        dirs.ensure().unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let records = Arc::new(Mutex::new(Vec::<Recorded>::new()));
        let stall = Arc::new(AtomicBool::new(false));
        let stop = Arc::new(AtomicBool::new(false));
        let server = {
            let (records, stall, stop) =
                (Arc::clone(&records), Arc::clone(&stall), Arc::clone(&stop));
            std::thread::spawn(move || recorder(listener, records, stall, stop))
        };
        let posts = |n: usize| -> Vec<(String, String)> {
            lock(&records)
                .iter()
                .skip(n)
                .map(|r| (r.head.clone(), r.body.clone()))
                .collect()
        };

        let instructions = "SYSTEM-PROMPT-MARKER-4412 You chat.";
        let run_dir = RunDir::create().unwrap();
        let canary = run_dir.path().parent().unwrap().join("CLAUDE.md");
        std::fs::write(&canary, "CANARY-CLAUDE-MD-7731").unwrap();
        let mut command = chat_command(&bin, &dirs, run_dir.path(), instructions, schemas::CHAT);
        command
            .env("ANTHROPIC_API_KEY", "dummy")
            .env("ANTHROPIC_BASE_URL", format!("http://127.0.0.1:{port}"));
        let spawned_at = Instant::now();
        let session = spawn_chat_from(
            command,
            run_dir,
            &dirs,
            SessionKey::of(instructions, schemas::CHAT),
        )
        .unwrap();
        let pid = session.pid;
        let claude = ClaudeCode::default();
        *lock(&claude.auth_cache) = Some((true, Instant::now()));
        *lock(&claude.chat) = Some(session);
        std::thread::sleep(Duration::from_secs(3));
        let before_first = lock(&records).len();

        // Each turn reports its whole time and the time to its first event.
        let turn = |id: &str, prompt: &str| -> (Vec<StreamPayload>, Duration, Option<Duration>) {
            let events = Mutex::new(Vec::new());
            let first_event = Mutex::new(None);
            let request = GenerateRequest {
                id: id.into(),
                task: Task::Chat,
                instructions: instructions.into(),
                prompt: prompt.into(),
            };
            let started = Instant::now();
            claude
                .chat_turn(&dirs, request, &|p| {
                    lock(&first_event).get_or_insert_with(|| started.elapsed());
                    lock(&events).push(p);
                })
                .unwrap();
            let first = *lock(&first_event);
            (events.into_inner().unwrap(), started.elapsed(), first)
        };
        let (one, one_took, one_first) = turn(
            "one",
            "{\"turns\":[{\"role\":\"user\",\"content\":\"PROMPT-MARKER-9901\"}]}",
        );
        let after_one = lock(&records).len();
        let (two, two_took, two_first) = turn(
            "two",
            "{\"turns\":[{\"role\":\"user\",\"content\":\"PROMPT-MARKER-9902\"}]}",
        );
        let after_two = lock(&records).len();
        let pid_after_two = claude.chat_pid();
        let rss_kb = Command::new("/bin/ps")
            .args(["-o", "rss=", "-p", &pid.to_string()])
            .output()
            .ok()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned())
            .unwrap_or_default();

        // Turn three stalls at the recorder; the session is ended with an interrupt.
        stall.store(true, Ordering::SeqCst);
        let session = lock(&claude.chat).take().unwrap();
        let uuid = random_uuid_v4();
        assert!(session.send_line(ChatSession::user_line(
            &uuid,
            "{\"turns\":[{\"role\":\"user\",\"content\":\"PROMPT-MARKER-9903\"}]}"
        )));
        let stalled_deadline = Instant::now() + Duration::from_secs(20);
        while lock(&records).len() == after_two && Instant::now() < stalled_deadline {
            std::thread::sleep(Duration::from_millis(50));
        }
        let three_posted = lock(&records).len() > after_two;
        std::thread::sleep(Duration::from_millis(500));
        let interrupt_supported = session.interrupt_supported;
        let ending = Instant::now();
        let report = end_session(session, Some(uuid.clone()), false, &claude.ending);
        let end_took = ending.elapsed();
        stall.store(false, Ordering::SeqCst);
        stop.store(true, Ordering::SeqCst);
        let still_running = Command::new("/bin/ps")
            .args(["-p", &pid.to_string()])
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).contains(&pid.to_string()))
            .unwrap_or(false);
        let sessions_left: Vec<String> = std::fs::read_dir(dirs.config.join(SESSIONS_DIR))
            .map(|d| {
                d.flatten()
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        let _ = std::fs::remove_file(&canary);
        let _ = std::fs::remove_dir_all(&root);
        server.join().unwrap();

        let real = account().unwrap();
        let home = real.home.to_string_lossy().into_owned();
        let config = dirs.config.to_string_lossy().into_owned();
        let all = posts(0);
        eprintln!(
            "--- Claude Code 2.1.287, pid {pid}, alive {:?} at the end ---",
            spawned_at.elapsed()
        );
        eprintln!("POSTs before the first user line: {before_first}");
        eprintln!(
            "turn one: {one_took:?}, first event after {one_first:?}, POSTs {} ({:?})",
            after_one - before_first,
            kinds(&one)
        );
        eprintln!(
            "turn two: {two_took:?}, first event after {two_first:?}, POSTs {} ({:?})",
            after_two - after_one,
            kinds(&two)
        );
        eprintln!("same pid after two turns: {:?}", pid_after_two == Some(pid));
        eprintln!("idle RSS after turn two: {rss_kb} kB");
        eprintln!("init capabilities had interrupt_receipt_v1: {interrupt_supported}");
        eprintln!("turn three POSTed before the interrupt: {three_posted}");
        eprintln!("end: {report:?} in {end_took:?}; still running after: {still_running}");
        eprintln!("sessions files left after the end: {sessions_left:?}");
        for (i, (head, body)) in all.iter().enumerate() {
            let value: Value = serde_json::from_str(body).unwrap_or(Value::Null);
            let messages = value["messages"].as_array().map(Vec::len).unwrap_or(0);
            let first_line = head.lines().next().unwrap_or("");
            eprintln!(
                "POST {}: {first_line}; {} bytes; {messages} messages; markers 9901 {} 9902 {} 9903 {}",
                i + 1,
                body.len(),
                body.contains("PROMPT-MARKER-9901"),
                body.contains("PROMPT-MARKER-9902"),
                body.contains("PROMPT-MARKER-9903"),
            );
        }
        if let Some((_, body)) = all.first() {
            eprintln!("--- first body ---\n{body}");
        }
        if let Some((_, body)) = all.get(after_one) {
            eprintln!("--- first body of turn two ---\n{body}");
        }

        assert_eq!(before_first, 0, "no POST before the first user line");
        assert_eq!(
            done_reply(&one).as_deref(),
            Some("Reply to PROMPT-MARKER-9901")
        );
        assert_eq!(
            done_reply(&two).as_deref(),
            Some("Reply to PROMPT-MARKER-9902")
        );
        assert_eq!(pid_after_two, Some(pid), "one process for both messages");
        assert!(
            interrupt_supported,
            "system/init names interrupt_receipt_v1"
        );
        let turn_one = all.get(before_first..after_one).unwrap_or(&[]);
        let turn_two = all.get(after_one..after_two).unwrap_or(&[]);
        assert!(!turn_one.is_empty() && !turn_two.is_empty());
        assert!(turn_one.iter().all(|(_, b)| b.contains("PROMPT-MARKER-9901") && !b.contains("PROMPT-MARKER-9902")));
        assert!(
            turn_two
                .iter()
                .all(|(_, b)| b.contains("PROMPT-MARKER-9902"))
        );
        assert!(
            turn_two
                .iter()
                .all(|(_, b)| b.contains("SYSTEM-PROMPT-MARKER-4412")),
            "the second POST still carries the system prompt"
        );
        for (_, body) in &all {
            assert!(
                !body.contains("CANARY-CLAUDE-MD-7731"),
                "no ancestor CLAUDE.md"
            );
            assert!(!body.contains(&home), "no home path");
            assert!(!body.contains(&real.user), "no account name");
            assert!(!body.contains("/Users/"), "no path under /Users");
            assert!(!body.contains(&config), "no config dir path");
            assert!(!body.contains("/var/folders/"), "no per-user temp path");
        }
        assert!(three_posted, "the stalled turn reached the recorder");
        assert!(
            report.interrupted,
            "the interrupted turn answered within CHAT_INTERRUPT_WAIT"
        );
        assert!(
            report.exited,
            "the child exited within CHAT_END_WAIT of stdin closing"
        );
        assert!(!still_running, "the child is gone");
        assert!(
            sessions_left
                .iter()
                .all(|n| !n.starts_with(&format!("{pid}."))),
            "the registry entry is removed: {sessions_left:?}"
        );
    }
}
