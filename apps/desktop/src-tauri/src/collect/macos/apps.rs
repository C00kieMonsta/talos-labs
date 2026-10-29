//! App bundles under `/Applications` and `~/Applications`, and the library inserts: the one
//! place for the apps probe, the check-up rule TL-MAC-035, TL-MAC-036 and the reveal binder.
//! No bytes of any file are read here: a directory listing, `stat`, `listxattr(2)` (attribute
//! names only, never a value), `defaults read`, `launchctl getenv` and `codesign` on a bundle,
//! which hashes it on the app's behalf. Bundle paths and names stay in the values the callers
//! digest, count or show in Details; they never reach a `WatchSignal`.

use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::{Duration, Instant};

use super::{check_cancel, check_exit, defaults, home, is_not_found, run};
use crate::collect::{Fail, to_section};
use crate::exec::{self, Bin, ExecError, Output};
use crate::protection::files;
use crate::state::{AppsCheck, FlaggedBundle, LibraryInserts, Section, SignatureWord};
use crate::watch::signals::{
    CODESIGN_TIMEOUT, CodesignOutcome, classify_codesign, in_forbidden_folder, is_local_mount,
    normalise,
};

/// Bundles looked at by the check-up, in name order.
pub const CHECKUP_BUNDLE_CAP: usize = 60;
/// The check-up's wall budget for `codesign`; bundles past it stay unchecked.
pub const CHECKUP_CODESIGN_BUDGET: Duration = Duration::from_secs(15);
/// Maximum raw directory entries inspected in either Applications folder.
pub const MAX_BUNDLE_DIRECTORY_ENTRIES: usize = 4096;
/// Cooperative listing deadline checked between directory entries and candidate metadata reads.
pub const BUNDLE_LISTING_BUDGET: Duration = Duration::from_secs(2);
const SYSTEM_APPLICATIONS: &str = "/Applications";
const USER_APPLICATIONS: &str = "Applications";
const QUARANTINE_ATTR: &[u8] = b"com.apple.quarantine";
const MAX_XATTR_NAMES_SIZE: usize = 1024 * 1024;
const LAUNCHD_CONF: &str = "/etc/launchd.conf";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BundleEntry {
    pub path: PathBuf,
    /// The `.app` display name. Watch derives a root-scoped member key from it.
    pub name: String,
    pub mtime: i64,
}

/// Stable internal member key for Watch. The root namespace prevents same-named bundles in the two
/// eligible Applications folders from collapsing to one member. JSON escaping keeps separators
/// and newlines inside the name from colliding with the set digest's newline format.
pub fn bundle_member_key(bundle: &BundleEntry, home: &Path) -> Option<String> {
    let parent = bundle.path.parent()?;
    let root = if parent == Path::new(SYSTEM_APPLICATIONS) {
        "system"
    } else if parent == normalise(home).join(USER_APPLICATIONS) {
        "user"
    } else {
        return None;
    };
    let name = serde_json::to_string(&bundle.name).ok()?;
    Some(format!("applications-v2:{root}:{name}"))
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct BundleListing {
    entries: Vec<BundleEntry>,
    /// Number of validated bundle directories observed. A lower bound when incomplete.
    observed_count: u64,
    /// Every raw entry in both roots was visited within the listing bounds.
    enumeration_complete: bool,
    /// Every direct `.app` entry was safely inspectable as a candidate.
    inventory_complete: bool,
}

/// A bundle is a codesign candidate only when it is absolute, is a directory (not a symlink)
/// named `*.app` directly under `/Applications` or `~/Applications`, canonicalises to itself,
/// is not under a prompting folder or a mount root, and sits on a local filesystem. A symlink
/// (Safari's), a file, a path under `~/Downloads` or a nested bundle is refused. The `lstat`
/// comes first so a link into `/Volumes` or `/Network` is refused before anything walks its
/// target.
pub fn bundle_candidate(path: &Path, home: &Path) -> Option<PathBuf> {
    bundle_candidate_under(path, home, Path::new(SYSTEM_APPLICATIONS))
}

fn bundle_candidate_under(path: &Path, home: &Path, system_applications: &Path) -> Option<PathBuf> {
    if !path.is_absolute() {
        return None;
    }
    let meta = std::fs::symlink_metadata(path).ok()?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return None;
    }
    let canonical = path.canonicalize().ok()?;
    if canonical != path {
        return None;
    }
    let name = path.file_name()?.to_str()?;
    if !name.ends_with(".app") || name == ".app" {
        return None;
    }
    let parent = normalise(path.parent()?);
    let allowed = [
        normalise(system_applications),
        normalise(home).join(USER_APPLICATIONS),
    ];
    if !allowed.contains(&parent) {
        return None;
    }
    if in_forbidden_folder(&canonical, home) {
        return None;
    }
    if !is_local_mount(&canonical) {
        return None;
    }
    Some(canonical)
}

/// True when the folder itself is a symlink, so a user Applications folder linked into
/// `~/Documents`, iCloud Drive or a mounted volume is never listed from the background.
fn folder_is_link(dir: &Path) -> bool {
    std::fs::symlink_metadata(dir)
        .map(|meta| meta.file_type().is_symlink())
        .unwrap_or(false)
}

fn open_bundle_directory(dir: &Path) -> std::io::Result<std::fs::File> {
    files::directory(dir)
}

fn next_bundle_path(entries: &mut files::Entries, root: &Path) -> std::io::Result<Option<PathBuf>> {
    entries
        .next_name()
        .map(|name| name.map(|name| root.join(name)))
}

/// Eligible local bundles directly under both Applications folders, sorted by name. A full raw
/// enumeration is required for watch baselines and reveal allowlists. `.app` entries that are
/// symlinks or otherwise ineligible are skipped; check-up coverage reports those separately.
pub fn list_bundles(home: &Path) -> Result<Vec<BundleEntry>, Fail> {
    let listing = scan_bundles(
        home,
        Path::new(SYSTEM_APPLICATIONS),
        &home.join(USER_APPLICATIONS),
        MAX_BUNDLE_DIRECTORY_ENTRIES,
        Instant::now() + BUNDLE_LISTING_BUDGET,
    );
    enumerated_bundle_entries(listing)
}

/// Returns validated eligible bundles only when every raw entry in both roots was visited.
fn enumerated_bundle_entries(listing: BundleListing) -> Result<Vec<BundleEntry>, Fail> {
    if listing.enumeration_complete {
        Ok(listing.entries)
    } else {
        Err(Fail::collector("apps: incomplete Applications enumeration"))
    }
}

fn is_app_bundle_entry(path: &Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    path.file_name()
        .is_some_and(|name| name.as_bytes().ends_with(b".app"))
}

/// Root names are read from pinned directory descriptors. Candidate metadata and signature
/// checks still use the returned pathnames and validate them separately.
fn scan_bundles(
    home: &Path,
    system_applications: &Path,
    user_applications: &Path,
    per_dir_cap: usize,
    deadline: Instant,
) -> BundleListing {
    use std::os::unix::fs::MetadataExt;
    let mut entries_found = Vec::new();
    let mut enumeration_complete = true;
    let mut inventory_complete = true;
    let folders = [system_applications, user_applications];
    for dir in folders {
        let dir = dir.to_path_buf();
        if folder_is_link(&dir) {
            enumeration_complete = false;
            inventory_complete = false;
            continue;
        }
        let opened = match open_bundle_directory(&dir) {
            Ok(directory) => directory,
            Err(err) if is_not_found(&err) => continue,
            Err(_) => {
                enumeration_complete = false;
                inventory_complete = false;
                continue;
            }
        };
        let mut directory = match files::entries(&opened) {
            Ok(entries) => entries,
            Err(_) => {
                enumeration_complete = false;
                inventory_complete = false;
                continue;
            }
        };
        let mut visited = 0usize;
        loop {
            if Instant::now() >= deadline {
                enumeration_complete = false;
                inventory_complete = false;
                break;
            }
            if visited >= per_dir_cap {
                if !matches!(next_bundle_path(&mut directory, &dir), Ok(None)) {
                    enumeration_complete = false;
                    inventory_complete = false;
                }
                break;
            }
            let path = match next_bundle_path(&mut directory, &dir) {
                Ok(None) => break,
                Err(_) => {
                    enumeration_complete = false;
                    inventory_complete = false;
                    break;
                }
                Ok(Some(path)) => path,
            };
            visited += 1;
            if !is_app_bundle_entry(&path) {
                continue;
            }
            let Some(canonical) = bundle_candidate_under(&path, home, system_applications) else {
                inventory_complete = false;
                continue;
            };
            let name = canonical
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            let mtime = std::fs::metadata(&canonical)
                .map(|m| m.mtime())
                .unwrap_or_else(|_| {
                    inventory_complete = false;
                    0
                });
            entries_found.push(BundleEntry {
                path: canonical,
                name,
                mtime,
            });
        }
    }
    entries_found.sort_by(|a, b| a.name.cmp(&b.name).then_with(|| a.path.cmp(&b.path)));
    BundleListing {
        observed_count: entries_found.len() as u64,
        entries: entries_found,
        enumeration_complete,
        inventory_complete,
    }
}

/// Whether the bundle folder carries `com.apple.quarantine`, from the attribute names alone;
/// None when the listing fails.
pub fn quarantined(path: &Path) -> Option<bool> {
    use std::os::unix::ffi::OsStrExt;
    let c_path = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    // SAFETY: a NUL-terminated path, a null buffer and size 0 ask for the needed size only.
    let size = unsafe {
        libc::listxattr(
            c_path.as_ptr(),
            std::ptr::null_mut(),
            0,
            libc::XATTR_NOFOLLOW,
        )
    };
    let len = xattr_names_len(size)?;
    if len == 0 {
        return Some(false);
    }
    let mut names = vec![0u8; len];
    // SAFETY: the buffer is exactly the size the first call reported; the kernel writes at most that many bytes.
    let got = unsafe {
        libc::listxattr(
            c_path.as_ptr(),
            names.as_mut_ptr().cast::<libc::c_char>(),
            names.len(),
            libc::XATTR_NOFOLLOW,
        )
    };
    if got < 0 {
        return None;
    }
    names.truncate(got as usize);
    Some(names.split(|b| *b == 0).any(|name| name == QUARANTINE_ATTR))
}

fn xattr_names_len(size: libc::ssize_t) -> Option<usize> {
    let size = usize::try_from(size).ok()?;
    (size <= MAX_XATTR_NAMES_SIZE).then_some(size)
}

/// What a `codesign -dvv` listing says about a bundle that verified.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SignatureKind {
    Apple,
    AppStore,
    DeveloperId,
    Adhoc,
}

/// Reads the `-dvv` listing (on stderr): the leaf `Authority=` line names the signer, and an
/// ad-hoc signature has none. The text never leaves this function.
pub fn parse_signature(stderr: &str) -> Option<SignatureKind> {
    let mut adhoc = false;
    for line in stderr.lines().map(str::trim) {
        if let Some(authority) = line.strip_prefix("Authority=") {
            if authority.contains("Software Signing") {
                return Some(SignatureKind::Apple);
            }
            if authority == "Apple Mac OS Application Signing" {
                return Some(SignatureKind::AppStore);
            }
            if authority.starts_with("Developer ID Application:") {
                return Some(SignatureKind::DeveloperId);
            }
        }
        if line == "Signature=adhoc" {
            adhoc = true;
        }
    }
    adhoc.then_some(SignatureKind::Adhoc)
}

/// The closed word for a bundle: the kind when it verified and the listing named one, else
/// `invalid`; `unsigned` when `--verify` said so; `invalid` for anything that did not verify.
pub fn signature_word(outcome: CodesignOutcome, kind: Option<SignatureKind>) -> SignatureWord {
    match (outcome, kind) {
        (CodesignOutcome::Valid, Some(SignatureKind::Apple)) => SignatureWord::Apple,
        (CodesignOutcome::Valid, Some(SignatureKind::AppStore)) => SignatureWord::AppStore,
        (CodesignOutcome::Valid, Some(SignatureKind::DeveloperId)) => SignatureWord::DeveloperId,
        (CodesignOutcome::Valid, Some(SignatureKind::Adhoc)) => SignatureWord::Adhoc,
        (CodesignOutcome::Valid, None) => SignatureWord::Invalid,
        (CodesignOutcome::Unsigned, _) => SignatureWord::Unsigned,
        (CodesignOutcome::Invalid | CodesignOutcome::Missing | CodesignOutcome::Unbound, _) => {
            SignatureWord::Invalid
        }
    }
}

/// The two fixed argument lists `codesign` is run with on a bundle.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CodesignArgs {
    /// `--verify --strict -- <bundle>`
    Verify,
    /// `-dvv -- <bundle>`, on a bundle that verified only
    Dvv,
}

pub type CodesignRunner<'a> = dyn Fn(&Path, CodesignArgs) -> Result<Output, ExecError> + 'a;

/// Runs `codesign` on a bundle with one of the two fixed argument lists, honouring `cancel`.
pub fn run_codesign(
    path: &Path,
    args: CodesignArgs,
    cancel: &AtomicBool,
) -> Result<Output, ExecError> {
    let text = path.to_string_lossy();
    match args {
        CodesignArgs::Verify => exec::run(
            Bin::Codesign,
            &["--verify", "--strict", "--", text.as_ref()],
            CODESIGN_TIMEOUT,
            cancel,
        ),
        CodesignArgs::Dvv => exec::run(
            Bin::Codesign,
            &["-dvv", "--", text.as_ref()],
            CODESIGN_TIMEOUT,
            cancel,
        ),
    }
}

/// A runner bound to a cancel flag: the check-up passes the collector's, the watch a fresh one.
pub fn codesign_runner(
    cancel: &AtomicBool,
) -> impl Fn(&Path, CodesignArgs) -> Result<Output, ExecError> + '_ {
    move |path, args| run_codesign(path, args, cancel)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AppCheck {
    /// None when `listxattr` failed.
    pub quarantined: Option<bool>,
    /// None when no `codesign` run was left for it (budget, deadline or cancel).
    pub signature: Option<SignatureWord>,
}

fn past(deadline: Option<Instant>) -> bool {
    deadline.is_some_and(|d| Instant::now() >= d)
}

/// `--verify --strict`, then `-dvv` on `Valid`; both runs decrement the budget. No run starts
/// past the deadline or on an empty budget, and a cancelled run empties the budget.
fn check_signature(
    path: &Path,
    budget: &mut usize,
    deadline: Option<Instant>,
    run: &CodesignRunner<'_>,
) -> Option<SignatureWord> {
    if *budget == 0 || past(deadline) {
        return None;
    }
    *budget -= 1;
    let verify = run(path, CodesignArgs::Verify);
    match verify {
        Err(ExecError::Cancelled) => {
            *budget = 0;
            return None;
        }
        Err(_) => return None,
        Ok(_) => {}
    }
    let outcome = classify_codesign(&verify);
    if outcome != CodesignOutcome::Valid {
        return Some(signature_word(outcome, None));
    }
    if *budget == 0 || past(deadline) {
        return None;
    }
    *budget -= 1;
    match run(path, CodesignArgs::Dvv) {
        Ok(out) => Some(signature_word(outcome, parse_signature(&out.stderr))),
        Err(ExecError::Cancelled) => {
            *budget = 0;
            None
        }
        Err(_) => None,
    }
}

/// `listxattr` first, then the signature within the budget and the deadline. The path is
/// re-bound through `bundle_candidate` right before its `codesign` runs: a bundle swapped for a
/// symlink since the listing is left unchecked, and spends nothing.
pub fn check_bundles(
    paths: &[PathBuf],
    home: &Path,
    budget: &mut usize,
    deadline: Option<Instant>,
    run: &CodesignRunner<'_>,
) -> Vec<AppCheck> {
    paths
        .iter()
        .map(|path| {
            let is_candidate = bundle_candidate(path, home).as_deref() == Some(path.as_path());
            AppCheck {
                quarantined: if is_candidate {
                    quarantined(path)
                } else {
                    None
                },
                signature: if is_candidate {
                    check_signature(path, budget, deadline, run)
                } else {
                    None
                },
            }
        })
        .collect()
}

/// A bundle observed as `adhoc` or `unsigned` without the quarantine attribute.
pub fn flagged(check: &AppCheck) -> bool {
    matches!(
        check.signature,
        Some(SignatureWord::Adhoc | SignatureWord::Unsigned)
    ) && check.quarantined == Some(false)
}

fn quarantine_checked_count(checks: &[AppCheck]) -> u64 {
    checks
        .iter()
        .filter(|check| check.quarantined.is_some())
        .count() as u64
}

fn apps_check_from_listing(listing: &BundleListing, checks: &[AppCheck]) -> AppsCheck {
    let checked_entries = listing.entries.iter().zip(checks);
    let flagged = checked_entries
        .filter(|(_, check)| flagged(check))
        .filter_map(|(bundle, check)| {
            Some(FlaggedBundle {
                path: bundle.path.to_string_lossy().into_owned(),
                name: bundle.name.clone(),
                signature: check.signature?,
                quarantined: check.quarantined.unwrap_or(false),
            })
        })
        .collect();
    AppsCheck {
        bundle_count: listing.observed_count,
        checked_count: checks
            .iter()
            .filter(|check| check.signature.is_some())
            .count() as u64,
        quarantine_checked_count: quarantine_checked_count(checks),
        inventory_complete: listing.inventory_complete && listing.enumeration_complete,
        flagged,
    }
}

fn apps_inner(cancel: &AtomicBool) -> Result<AppsCheck, Fail> {
    check_cancel(cancel)?;
    let home = home()?;
    let listing = scan_bundles(
        &home,
        Path::new(SYSTEM_APPLICATIONS),
        &home.join(USER_APPLICATIONS),
        MAX_BUNDLE_DIRECTORY_ENTRIES,
        Instant::now() + BUNDLE_LISTING_BUDGET,
    );
    check_cancel(cancel)?;
    let paths: Vec<PathBuf> = listing
        .entries
        .iter()
        .take(CHECKUP_BUNDLE_CAP)
        .map(|bundle| bundle.path.clone())
        .collect();
    let mut budget = CHECKUP_BUNDLE_CAP * 2;
    let deadline = Some(Instant::now() + CHECKUP_CODESIGN_BUDGET);
    let run = codesign_runner(cancel);
    let checks = check_bundles(&paths, &home, &mut budget, deadline, &run);
    Ok(apps_check_from_listing(&listing, &checks))
}

/// The check-up's app scan: a cooperative 2 s listing of at most 4096 raw entries per folder,
/// then at most `CHECKUP_BUNDLE_CAP` bundles and 15 s of `codesign`. Incomplete inventory and
/// unchecked bundles remain explicit in the returned coverage fields.
pub fn collect_apps(cancel: &AtomicBool) -> Section<AppsCheck> {
    to_section(apps_inner(cancel))
}

/// The running session's insert variable, the three login hook keys and the legacy file.
pub fn read_inserts(cancel: &AtomicBool) -> Result<LibraryInserts, Fail> {
    check_cancel(cancel)?;
    let dyld = run(Bin::Launchctl, &["getenv", "DYLD_INSERT_LIBRARIES"], cancel)?;
    check_exit(&dyld, Bin::Launchctl)?;
    let dyld_insert_set = !dyld.stdout.trim().is_empty();
    let hooks = [
        ("/Library/Preferences/com.apple.loginwindow", "LoginHook"),
        ("/Library/Preferences/com.apple.loginwindow", "LogoutHook"),
        ("com.apple.loginwindow", "LoginHook"),
    ];
    let mut login_hook_set = false;
    for (domain, key) in hooks {
        let value = defaults::read_key(domain, key, "loginwindow hook", cancel)?;
        login_hook_set |= value.is_some_and(|v| !v.trim().is_empty());
    }
    Ok(LibraryInserts {
        dyld_insert_set,
        login_hook_set,
        launchd_conf_present: Path::new(LAUNCHD_CONF).exists(),
    })
}

pub fn collect_inserts(cancel: &AtomicBool) -> Section<LibraryInserts> {
    to_section(read_inserts(cancel))
}

/// Every bundle path of a fresh listing, for the 035 reveal binder.
pub fn fresh_bundles() -> Vec<String> {
    home()
        .ok()
        .and_then(|home| {
            let listing = scan_bundles(
                &home,
                Path::new(SYSTEM_APPLICATIONS),
                &home.join(USER_APPLICATIONS),
                MAX_BUNDLE_DIRECTORY_ENTRIES,
                Instant::now() + BUNDLE_LISTING_BUDGET,
            );
            enumerated_bundle_entries(listing).ok()
        })
        .map(|bundles| {
            bundles
                .into_iter()
                .map(|b| b.path.to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;
    use std::sync::atomic::Ordering;

    fn fixture(name: &str) -> String {
        std::fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("tests/fixtures")
                .join(name),
        )
        .unwrap()
    }

    fn tmp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("talos-apps-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir.canonicalize().unwrap()
    }

    fn scan_temporary(home: &Path, system_apps: &Path, cap: usize) -> BundleListing {
        scan_bundles(
            home,
            system_apps,
            &home.join(USER_APPLICATIONS),
            cap,
            Instant::now() + Duration::from_secs(5),
        )
    }

    fn out(code: i32, stderr: &str) -> Result<Output, ExecError> {
        Ok(Output {
            stdout: String::new(),
            stderr: stderr.to_owned(),
            exit_code: Some(code),
            truncated: false,
        })
    }

    #[test]
    fn watch_bundle_keys_scope_roots_and_json_escape_names() {
        let home = Path::new("/Users/demo");
        let system = BundleEntry {
            path: PathBuf::from("/Applications/Same.app"),
            name: "Same.app\nother".into(),
            mtime: 0,
        };
        let user = BundleEntry {
            path: PathBuf::from("/Users/demo/Applications/Same.app"),
            name: "Same.app\nother".into(),
            mtime: 0,
        };
        let system_key = bundle_member_key(&system, home).unwrap();
        let user_key = bundle_member_key(&user, home).unwrap();
        assert_ne!(system_key, user_key);
        assert_eq!(system_key, "applications-v2:system:\"Same.app\\nother\"");
        assert_eq!(user_key, "applications-v2:user:\"Same.app\\nother\"");
        assert!(!system_key.contains("/Applications"));
        assert!(
            bundle_member_key(
                &BundleEntry {
                    path: PathBuf::from("/Users/demo/Downloads/Same.app"),
                    name: "Same.app".into(),
                    mtime: 0,
                },
                home
            )
            .is_none()
        );
    }

    fn collect_entry_paths(
        entries: impl IntoIterator<Item = std::io::Result<PathBuf>>,
    ) -> std::io::Result<Vec<PathBuf>> {
        entries.into_iter().collect()
    }

    #[test]
    fn app_directory_entry_error_is_not_silently_dropped() {
        let entries = [
            Ok(PathBuf::from("visible.app")),
            Err(std::io::Error::other("fixture iterator failure")),
        ];
        assert!(collect_entry_paths(entries).is_err());
    }

    #[test]
    fn parse_signature_reads_the_four_dvv_fixtures() {
        assert_eq!(
            parse_signature(&fixture("codesign-dvv-adhoc.txt")),
            Some(SignatureKind::Adhoc)
        );
        assert_eq!(
            parse_signature(&fixture("codesign-dvv-app-store.txt")),
            Some(SignatureKind::AppStore)
        );
        assert_eq!(
            parse_signature(&fixture("codesign-dvv-developer-id.txt")),
            Some(SignatureKind::DeveloperId)
        );
        assert_eq!(
            parse_signature(&fixture("codesign-dvv-apple.txt")),
            Some(SignatureKind::Apple)
        );
        assert_eq!(parse_signature(""), None);
        assert_eq!(
            parse_signature("Authority=Apple Root CA\n"),
            None,
            "a root alone names no signer"
        );
        assert_eq!(
            parse_signature("Authority=Developer ID Certification Authority\n"),
            None
        );
        assert_eq!(
            classify_codesign(&out(1, "/x: code object is not signed at all\n")),
            CodesignOutcome::Unsigned
        );
    }

    #[test]
    fn signature_words_follow_the_outcome_then_the_kind() {
        assert_eq!(
            signature_word(CodesignOutcome::Valid, Some(SignatureKind::Apple)),
            SignatureWord::Apple
        );
        assert_eq!(
            signature_word(CodesignOutcome::Valid, Some(SignatureKind::AppStore)),
            SignatureWord::AppStore
        );
        assert_eq!(
            signature_word(CodesignOutcome::Valid, Some(SignatureKind::DeveloperId)),
            SignatureWord::DeveloperId
        );
        assert_eq!(
            signature_word(CodesignOutcome::Valid, Some(SignatureKind::Adhoc)),
            SignatureWord::Adhoc
        );
        assert_eq!(
            signature_word(CodesignOutcome::Valid, None),
            SignatureWord::Invalid
        );
        assert_eq!(
            signature_word(CodesignOutcome::Unsigned, None),
            SignatureWord::Unsigned
        );
        for outcome in [
            CodesignOutcome::Invalid,
            CodesignOutcome::Missing,
            CodesignOutcome::Unbound,
        ] {
            assert_eq!(
                signature_word(outcome, Some(SignatureKind::Apple)),
                SignatureWord::Invalid
            );
        }
    }

    #[test]
    fn flagged_is_adhoc_or_unsigned_with_no_quarantine_flag() {
        let check = |signature: Option<SignatureWord>, quarantined: Option<bool>| AppCheck {
            quarantined,
            signature,
        };
        assert!(flagged(&check(Some(SignatureWord::Unsigned), Some(false))));
        assert!(flagged(&check(Some(SignatureWord::Adhoc), Some(false))));
        assert!(!flagged(&check(Some(SignatureWord::Unsigned), Some(true))));
        assert!(!flagged(&check(Some(SignatureWord::Unsigned), None)));
        assert!(!flagged(&check(Some(SignatureWord::Invalid), Some(false))));
        assert!(!flagged(&check(
            Some(SignatureWord::DeveloperId),
            Some(false)
        )));
        assert!(!flagged(&check(Some(SignatureWord::AppStore), Some(false))));
        assert!(!flagged(&check(Some(SignatureWord::Apple), Some(false))));
        assert!(!flagged(&check(None, Some(false))));
    }

    #[test]
    fn quarantine_coverage_counts_only_successful_attribute_listings() {
        let checks = [
            AppCheck {
                quarantined: Some(false),
                signature: None,
            },
            AppCheck {
                quarantined: Some(true),
                signature: None,
            },
            AppCheck {
                quarantined: None,
                signature: Some(SignatureWord::Unsigned),
            },
        ];
        assert_eq!(quarantine_checked_count(&checks), 2);
    }

    #[test]
    fn bounded_bundle_listing_keeps_an_observed_prefix_and_marks_the_inventory_incomplete() {
        let home = tmp("listing-cap");
        let system_apps = home.join("SystemApplications");
        let user_apps = home.join(USER_APPLICATIONS);
        for name in ["One.app", "Two.app", "Three.app"] {
            std::fs::create_dir_all(user_apps.join(name)).unwrap();
        }
        let listing = scan_bundles(
            &home,
            &system_apps,
            &user_apps,
            2,
            Instant::now() + Duration::from_secs(5),
        );
        assert!(!listing.enumeration_complete);
        assert_eq!(listing.observed_count, 2);
        assert_eq!(listing.entries.len(), 2);
        assert!(enumerated_bundle_entries(listing).is_err());
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn opened_bundle_root_keeps_listing_the_original_directory_after_path_swap() {
        use std::os::unix::fs::symlink;

        let home = tmp("listing-root-swap");
        let root = home.join("Applications");
        let saved = home.join("Applications.saved");
        let target = home.join("Documents/OtherApplications");
        std::fs::create_dir_all(root.join("Original.app")).unwrap();
        std::fs::create_dir_all(target.join("Replacement.app")).unwrap();

        // Open and validate the directory, then replace its pathname before enumeration.
        let opened = open_bundle_directory(&root).unwrap();
        std::fs::rename(&root, &saved).unwrap();
        symlink(&target, &root).unwrap();

        let mut entries = files::entries(&opened).unwrap();
        assert_eq!(
            next_bundle_path(&mut entries, &root).unwrap(),
            Some(root.join("Original.app")),
            "the iterator reads names from the opened directory descriptor"
        );
        assert_eq!(
            next_bundle_path(&mut entries, &root).unwrap(),
            None,
            "the replacement directory is not enumerated"
        );

        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn expired_listing_budget_produces_an_empty_incomplete_prefix() {
        let home = tmp("listing-deadline");
        let system_apps = home.join("SystemApplications");
        let user_apps = home.join(USER_APPLICATIONS);
        std::fs::create_dir_all(user_apps.join("Known.app")).unwrap();
        let listing = scan_bundles(
            &home,
            &system_apps,
            &user_apps,
            MAX_BUNDLE_DIRECTORY_ENTRIES,
            Instant::now() - Duration::from_millis(1),
        );
        assert!(!listing.enumeration_complete);
        assert_eq!(listing.observed_count, 0);
        assert!(listing.entries.is_empty());
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn an_incomplete_inventory_keeps_a_known_unsigned_unmarked_finding() {
        let listing = BundleListing {
            entries: vec![
                BundleEntry {
                    path: PathBuf::from("/private/tmp/One.app"),
                    name: "One.app".into(),
                    mtime: 1,
                },
                BundleEntry {
                    path: PathBuf::from("/private/tmp/Two.app"),
                    name: "Two.app".into(),
                    mtime: 2,
                },
            ],
            observed_count: 2,
            enumeration_complete: true,
            inventory_complete: false,
        };
        let checks = [
            AppCheck {
                quarantined: Some(false),
                signature: Some(SignatureWord::Unsigned),
            },
            AppCheck {
                quarantined: Some(true),
                signature: Some(SignatureWord::DeveloperId),
            },
        ];
        let report = apps_check_from_listing(&listing, &checks);
        assert_eq!(
            report.bundle_count, 2,
            "observed count is the known lower bound"
        );
        assert_eq!(report.checked_count, 2);
        assert_eq!(report.quarantine_checked_count, 2);
        assert!(!report.inventory_complete);
        assert_eq!(report.flagged.len(), 1);
        assert_eq!(report.flagged[0].name, "One.app");
    }

    #[test]
    fn the_binder_refuses_symlinks_files_downloads_and_nested_bundles() {
        let home = tmp("binder");
        let apps = home.join("Applications");
        let system_apps = home.join("System/Applications");
        std::fs::create_dir_all(&apps).unwrap();
        std::fs::create_dir_all(&system_apps).unwrap();
        let good = apps.join("Good.app");
        std::fs::create_dir_all(good.join("Contents/MacOS")).unwrap();
        let system_good = system_apps.join("System.app");
        std::fs::create_dir_all(&system_good).unwrap();
        let nested = good.join("Contents/Helpers/Nested.app");
        std::fs::create_dir_all(&nested).unwrap();
        let link = apps.join("Link.app");
        symlink(&good, &link).unwrap();
        let file = apps.join("File.app");
        std::fs::write(&file, b"x").unwrap();
        let plain = apps.join("Plain");
        std::fs::create_dir_all(&plain).unwrap();
        let downloads = home.join("Downloads/Dl.app");
        std::fs::create_dir_all(&downloads).unwrap();
        let elsewhere = home.join("Elsewhere/Other.app");
        std::fs::create_dir_all(&elsewhere).unwrap();

        let dangling = apps.join("Dangling.app");
        symlink(Path::new("/Volumes/talos-no-such-share/Far.app"), &dangling).unwrap();

        assert_eq!(
            bundle_candidate_under(&good, &home, &system_apps),
            Some(good.clone())
        );
        assert_eq!(
            bundle_candidate_under(&system_good, &home, &system_apps),
            Some(system_good.clone())
        );
        assert_eq!(bundle_candidate(&link, &home), None, "symlink");
        assert_eq!(
            bundle_candidate(&dangling, &home),
            None,
            "a link out of the folder is refused on its own lstat, before any walk of the target"
        );
        assert_eq!(bundle_candidate(&file, &home), None, "a file");
        assert_eq!(bundle_candidate(&plain, &home), None, "not .app");
        assert_eq!(bundle_candidate(&nested, &home), None, "nested bundle");
        assert_eq!(bundle_candidate(&downloads, &home), None, "~/Downloads");
        assert_eq!(
            bundle_candidate(&elsewhere, &home),
            None,
            "not an Applications folder"
        );
        assert_eq!(
            bundle_candidate(Path::new("Good.app"), &home),
            None,
            "relative"
        );
        let listing = scan_temporary(&home, &system_apps, MAX_BUNDLE_DIRECTORY_ENTRIES);
        assert!(
            !listing.inventory_complete,
            "uninspectable .app entries leave a coverage gap"
        );
        assert!(listing.enumeration_complete);
        assert_eq!(enumerated_bundle_entries(listing.clone()).unwrap().len(), 2);
        let listed = listing.entries;
        let names: Vec<&str> = listed.iter().map(|b| b.name.as_str()).collect();
        assert_eq!(names, ["Good.app", "System.app"]);
        let good_entry = listed.iter().find(|b| b.name == "Good.app").unwrap();
        assert!(good_entry.mtime > 0);
        let mut sorted = listed.iter().map(|b| b.name.clone()).collect::<Vec<_>>();
        sorted.sort();
        assert_eq!(
            listed.iter().map(|b| b.name.clone()).collect::<Vec<_>>(),
            sorted,
            "sorted by name"
        );
        let no_user_apps = tmp("binder-empty");
        let only_system_root = no_user_apps.join("SystemApplications");
        let only_system_app = only_system_root.join("Only.app");
        std::fs::create_dir_all(&only_system_app).unwrap();
        let only_system = scan_temporary(
            &no_user_apps,
            &only_system_root,
            MAX_BUNDLE_DIRECTORY_ENTRIES,
        );
        assert!(only_system.enumeration_complete);
        assert!(only_system.inventory_complete);
        assert_eq!(only_system.entries.len(), 1);
        assert_eq!(only_system.entries[0].path, only_system_app);

        // ~/Applications as a link into ~/Documents: the folder is lstat'ed and skipped, so
        // the unreadable target (mode 000 would turn a read_dir into an error) is never listed.
        use std::os::unix::fs::PermissionsExt;
        let linked_home = tmp("binder-linked");
        let target = linked_home.join("Documents/Apps");
        std::fs::create_dir_all(target.join("Linked.app/Contents/MacOS")).unwrap();
        symlink(&target, linked_home.join("Applications")).unwrap();
        std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o000)).unwrap();
        let linked_system = linked_home.join("SystemApplications");
        let through_link =
            scan_temporary(&linked_home, &linked_system, MAX_BUNDLE_DIRECTORY_ENTRIES);
        assert!(
            through_link
                .entries
                .iter()
                .all(|b| !b.path.starts_with(&linked_home)),
            "nothing under the link target is listed"
        );
        assert!(
            !through_link.enumeration_complete,
            "a linked Applications root is incomplete"
        );
        std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o755)).unwrap();

        let _ = std::fs::remove_dir_all(&home);
        let _ = std::fs::remove_dir_all(&no_user_apps);
        let _ = std::fs::remove_dir_all(&linked_home);
    }

    #[test]
    fn quarantine_is_read_from_attribute_names_only() {
        use std::os::unix::ffi::OsStrExt;
        let dir = tmp("xattr");
        let clean = dir.join("Clean.app");
        std::fs::create_dir_all(&clean).unwrap();
        assert_eq!(quarantined(&clean), Some(false));
        assert_eq!(quarantined(Path::new("/nonexistent/talos/x.app")), None);
        let flagged_dir = dir.join("Flagged.app");
        std::fs::create_dir_all(&flagged_dir).unwrap();
        let c_path = std::ffi::CString::new(flagged_dir.as_os_str().as_bytes()).unwrap();
        let name = std::ffi::CString::new("com.apple.quarantine").unwrap();
        let value = b"0083;00000000;Talos;";
        // SAFETY: NUL-terminated path and name, a value buffer of the given length, on a temp dir we own.
        let rc = unsafe {
            libc::setxattr(
                c_path.as_ptr(),
                name.as_ptr(),
                value.as_ptr().cast(),
                value.len(),
                0,
                0,
            )
        };
        if rc == 0 {
            assert_eq!(quarantined(&flagged_dir), Some(true));
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn check_bundles_stops_at_the_budget_and_the_deadline_and_on_cancel() {
        let home = tmp("budget");
        let dir = home.join("Applications");
        let paths: Vec<PathBuf> = (0..4)
            .map(|i| {
                let p = dir.join(format!("A{i}.app"));
                std::fs::create_dir_all(&p).unwrap();
                p
            })
            .collect();
        let runs = std::cell::Cell::new(0usize);
        let valid_developer = |_: &Path, args: CodesignArgs| {
            runs.set(runs.get() + 1);
            match args {
                CodesignArgs::Verify => out(0, ""),
                CodesignArgs::Dvv => out(0, &fixture("codesign-dvv-developer-id.txt")),
            }
        };
        let mut budget = 5usize;
        let checks = check_bundles(&paths, &home, &mut budget, None, &valid_developer);
        assert_eq!(runs.get(), 5, "two runs per valid bundle until the budget");
        assert_eq!(budget, 0);
        assert_eq!(checks[0].signature, Some(SignatureWord::DeveloperId));
        assert_eq!(checks[1].signature, Some(SignatureWord::DeveloperId));
        assert_eq!(
            checks[2].signature, None,
            "a verify with no -dvv left is unchecked"
        );
        assert_eq!(checks[3].signature, None);
        assert!(checks.iter().all(|c| c.quarantined == Some(false)));

        let unsigned = |_: &Path, args: CodesignArgs| match args {
            CodesignArgs::Verify => out(1, "/x: code object is not signed at all\n"),
            CodesignArgs::Dvv => panic!("never -dvv on an unsigned bundle"),
        };
        let mut budget = 10usize;
        let checks = check_bundles(&paths, &home, &mut budget, None, &unsigned);
        assert_eq!(budget, 6, "one run per unsigned bundle");
        assert!(
            checks
                .iter()
                .all(|c| c.signature == Some(SignatureWord::Unsigned))
        );
        assert!(checks.iter().all(flagged));

        let invalid = |_: &Path, _: CodesignArgs| out(1, "/x: invalid signature\n");
        let mut budget = 10usize;
        let checks = check_bundles(&paths, &home, &mut budget, None, &invalid);
        assert!(
            checks
                .iter()
                .all(|c| c.signature == Some(SignatureWord::Invalid))
        );
        assert!(checks.iter().all(|c| !flagged(c)));

        let sleepy = |_: &Path, args: CodesignArgs| {
            std::thread::sleep(Duration::from_millis(60));
            match args {
                CodesignArgs::Verify => out(0, ""),
                CodesignArgs::Dvv => out(0, &fixture("codesign-dvv-app-store.txt")),
            }
        };
        let mut budget = 100usize;
        let deadline = Some(Instant::now() + Duration::from_millis(50));
        let checks = check_bundles(&paths, &home, &mut budget, deadline, &sleepy);
        assert_eq!(
            checks[0].signature, None,
            "the deadline passed during the first verify, so no -dvv"
        );
        assert!(
            checks.iter().skip(1).all(|c| c.signature.is_none()),
            "past the deadline no codesign runs"
        );
        assert_eq!(budget, 99);

        let cancel = AtomicBool::new(false);
        let runs = std::cell::Cell::new(0usize);
        let cancelling = |_: &Path, _: CodesignArgs| {
            runs.set(runs.get() + 1);
            cancel.store(true, Ordering::SeqCst);
            Err(ExecError::Cancelled)
        };
        let mut budget = 100usize;
        let checks = check_bundles(&paths, &home, &mut budget, None, &cancelling);
        assert_eq!(runs.get(), 1, "a cancelled runner stops");
        assert_eq!(budget, 0);
        assert!(checks.iter().all(|c| c.signature.is_none()));
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn failed_signature_tool_invocations_are_unchecked_but_explicit_invalid_results_are_checked() {
        let home = tmp("verify-errors");
        let bundle = home.join("Applications/One.app");
        std::fs::create_dir_all(&bundle).unwrap();

        for timeout in [true, false] {
            let run = move |_: &Path, _: CodesignArgs| {
                Err(if timeout {
                    ExecError::Timeout(Bin::Codesign)
                } else {
                    ExecError::ToolMissing(Bin::Codesign)
                })
            };
            let mut budget = 2;
            let checks = check_bundles(
                std::slice::from_ref(&bundle),
                &home,
                &mut budget,
                None,
                &run,
            );
            assert_eq!(
                checks[0].signature, None,
                "failed invocation is unavailable evidence"
            );
            assert_eq!(checks[0].quarantined, Some(false));
        }

        let invalid = |_: &Path, _: CodesignArgs| out(1, "signature rejected\n");
        let mut budget = 2;
        let checks = check_bundles(
            std::slice::from_ref(&bundle),
            &home,
            &mut budget,
            None,
            &invalid,
        );
        assert_eq!(checks[0].signature, Some(SignatureWord::Invalid));
        assert_eq!(checks[0].quarantined, Some(false));
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn xattr_list_size_is_bounded_before_allocation() {
        assert_eq!(xattr_names_len(-1), None);
        assert_eq!(xattr_names_len(0), Some(0));
        assert_eq!(
            xattr_names_len(MAX_XATTR_NAMES_SIZE as libc::ssize_t),
            Some(MAX_XATTR_NAMES_SIZE)
        );
        assert_eq!(
            xattr_names_len((MAX_XATTR_NAMES_SIZE + 1) as libc::ssize_t),
            None
        );
    }

    #[test]
    fn a_bundle_swapped_for_a_symlink_after_the_listing_is_left_unchecked() {
        let home = tmp("swap");
        let apps = home.join("Applications");
        let real = apps.join("Real.app");
        let kept = apps.join("Kept.app");
        std::fs::create_dir_all(&real).unwrap();
        std::fs::create_dir_all(&kept).unwrap();
        let paths: Vec<PathBuf> = scan_temporary(
            &home,
            &home.join("SystemApplications"),
            MAX_BUNDLE_DIRECTORY_ENTRIES,
        )
        .entries
        .into_iter()
        .map(|b| b.path)
        .collect();
        assert_eq!(paths, vec![kept.clone(), real.clone()]);
        // Between the listing and the check, Real.app becomes a link to a folder under ~/Documents.
        let target = home.join("Documents/Target.app");
        std::fs::create_dir_all(&target).unwrap();
        std::fs::remove_dir_all(&real).unwrap();
        symlink(&target, &real).unwrap();
        let seen = std::cell::RefCell::new(Vec::<PathBuf>::new());
        let runner = |path: &Path, _: CodesignArgs| {
            seen.borrow_mut().push(path.to_path_buf());
            out(1, "/x: code object is not signed at all\n")
        };
        let mut budget = 10usize;
        let checks = check_bundles(&paths, &home, &mut budget, None, &runner);
        assert_eq!(
            checks[0].signature,
            Some(SignatureWord::Unsigned),
            "Kept.app is checked"
        );
        assert_eq!(
            checks[1].signature, None,
            "the swapped path runs no codesign"
        );
        assert_eq!(
            checks[1].quarantined, None,
            "the swapped path adds no coverage"
        );
        assert_eq!(seen.borrow().as_slice(), std::slice::from_ref(&kept));
        assert_eq!(budget, 9, "the swapped path spends nothing");
        // A path that is gone is unchecked too.
        std::fs::remove_file(&real).unwrap();
        let mut budget = 10usize;
        let checks = check_bundles(&paths, &home, &mut budget, None, &runner);
        assert_eq!(checks[1].signature, None);
        assert_eq!(budget, 9);
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn the_real_runner_reads_a_system_binary_and_an_unsigned_file() {
        let cancel = AtomicBool::new(false);
        let run = codesign_runner(&cancel);
        let verify = run(Path::new("/bin/ls"), CodesignArgs::Verify);
        assert_eq!(classify_codesign(&verify), CodesignOutcome::Valid);
        let dvv = run(Path::new("/bin/ls"), CodesignArgs::Dvv).unwrap();
        assert_eq!(parse_signature(&dvv.stderr), Some(SignatureKind::Apple));
        let dir = tmp("real");
        let file = dir.join("plain");
        std::fs::write(&file, b"#!/bin/sh\n").unwrap();
        assert_eq!(
            classify_codesign(&run(&file, CodesignArgs::Verify)),
            CodesignOutcome::Unsigned
        );
        cancel.store(true, Ordering::SeqCst);
        assert!(matches!(
            run(Path::new("/bin/ls"), CodesignArgs::Verify),
            Err(ExecError::Cancelled)
        ));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_check_up_scan_stays_ok_with_a_sleeping_runner() {
        let home = tmp("checkup");
        let dir = home.join("Applications");
        let paths: Vec<PathBuf> = (0..3)
            .map(|i| {
                let p = dir.join(format!("B{i}.app"));
                std::fs::create_dir_all(&p).unwrap();
                p
            })
            .collect();
        let sleepy = |_: &Path, _: CodesignArgs| {
            std::thread::sleep(Duration::from_millis(40));
            out(0, "")
        };
        let mut budget = CHECKUP_BUNDLE_CAP * 2;
        let deadline = Some(Instant::now() + Duration::from_millis(10));
        let checks = check_bundles(&paths, &home, &mut budget, deadline, &sleepy);
        let checked = checks.iter().filter(|c| c.signature.is_some()).count();
        assert_eq!(checked, 0, "later bundles stay unchecked");
        assert_eq!(checks.len(), paths.len(), "every bundle keeps its row");
        assert_eq!(CHECKUP_CODESIGN_BUDGET, Duration::from_secs(15));
        assert_eq!(CHECKUP_BUNDLE_CAP, 60);
        let _ = std::fs::remove_dir_all(&home);
    }
}
