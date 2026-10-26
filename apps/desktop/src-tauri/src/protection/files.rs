//! File identity checks and private storage. Every ancestor is opened without following links.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{Read, Write};
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::{Component, Path};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    pub device: u64,
    pub inode: u64,
    pub size: u64,
    pub modified: i64,
    pub modified_ns: i64,
}
impl Identity {
    pub fn of(meta: &std::fs::Metadata) -> Self {
        Self {
            device: meta.dev(),
            inode: meta.ino(),
            size: meta.len(),
            modified: meta.mtime(),
            modified_ns: meta.mtime_nsec(),
        }
    }
}
pub fn id() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 16];
    rand::rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
pub fn valid_id(value: &str) -> bool {
    value.len() == 32
        && value
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
fn component(value: &std::ffi::OsStr) -> std::io::Result<std::ffi::CString> {
    use std::os::unix::ffi::OsStrExt;
    std::ffi::CString::new(value.as_bytes()).map_err(std::io::Error::other)
}
pub fn directory(path: &Path) -> std::io::Result<File> {
    if !path.is_absolute() {
        return Err(std::io::Error::other("absolute directory required"));
    }
    let mut current = File::open("/")?;
    for part in path.components() {
        match part {
            Component::RootDir => {}
            Component::Normal(name) => {
                let name = component(name)?;
                // SAFETY: live directory descriptor, NUL-terminated component, owned result.
                let fd = unsafe {
                    libc::openat(
                        current.as_raw_fd(),
                        name.as_ptr(),
                        libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                    )
                };
                if fd < 0 {
                    return Err(std::io::Error::last_os_error());
                }
                current = unsafe { File::from_raw_fd(fd) };
            }
            _ => return Err(std::io::Error::other("invalid directory component")),
        }
    }
    Ok(current)
}

/// Iterate names from an already validated directory descriptor. Reopening the path with
/// `read_dir` would allow a symlink swap between validation and enumeration.
pub struct Entries(*mut libc::DIR);
impl Drop for Entries {
    fn drop(&mut self) {
        unsafe { libc::closedir(self.0) };
    }
}
impl Entries {
    pub fn next_name(&mut self) -> std::io::Result<Option<std::ffi::OsString>> {
        use std::os::unix::ffi::OsStringExt;
        loop {
            #[cfg(target_os = "macos")]
            unsafe {
                *libc::__error() = 0;
            }
            #[cfg(not(target_os = "macos"))]
            unsafe {
                *libc::__errno_location() = 0;
            }
            let entry = unsafe { libc::readdir(self.0) };
            if entry.is_null() {
                #[cfg(target_os = "macos")]
                let errno = unsafe { *libc::__error() };
                #[cfg(not(target_os = "macos"))]
                let errno = unsafe { *libc::__errno_location() };
                if errno == libc::EINTR {
                    continue;
                }
                return if errno == 0 {
                    Ok(None)
                } else {
                    Err(std::io::Error::from_raw_os_error(errno))
                };
            }
            let name = unsafe { std::ffi::CStr::from_ptr((*entry).d_name.as_ptr()) };
            if name.to_bytes() != b"." && name.to_bytes() != b".." {
                return Ok(Some(std::ffi::OsString::from_vec(name.to_bytes().to_vec())));
            }
        }
    }
}

pub fn entries(directory: &File) -> std::io::Result<Entries> {
    // fdopendir takes ownership. Keep the duplicate out of child helpers launched by the app.
    let fd = unsafe { libc::fcntl(directory.as_raw_fd(), libc::F_DUPFD_CLOEXEC, 0) };
    if fd < 0 {
        return Err(std::io::Error::last_os_error());
    }
    let stream = unsafe { libc::fdopendir(fd) };
    if stream.is_null() {
        let error = std::io::Error::last_os_error();
        // POSIX leaves fd open when fdopendir fails.
        unsafe { libc::close(fd) };
        return Err(error);
    }
    Ok(Entries(stream))
}

/// Read an entry's type relative to a validated directory, without following links.
pub fn entry_type(directory: &File, name: &std::ffi::OsStr) -> std::io::Result<(bool, bool)> {
    let metadata = entry_stat(directory, name)?;
    let mode = metadata.st_mode;
    Ok((
        mode & libc::S_IFMT == libc::S_IFDIR,
        mode & libc::S_IFMT == libc::S_IFREG,
    ))
}

fn entry_stat(directory: &File, name: &std::ffi::OsStr) -> std::io::Result<libc::stat> {
    let name = component(name)?;
    let mut metadata = std::mem::MaybeUninit::<libc::stat>::uninit();
    let result = unsafe {
        libc::fstatat(
            directory.as_raw_fd(),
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
pub fn open(path: &Path) -> std::io::Result<File> {
    let parent = directory(
        path.parent()
            .ok_or_else(|| std::io::Error::other("no parent"))?,
    )?;
    let name = component(
        path.file_name()
            .ok_or_else(|| std::io::Error::other("no name"))?,
    )?;
    let fd = unsafe {
        libc::openat(
            parent.as_raw_fd(),
            name.as_ptr(),
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err(std::io::Error::last_os_error());
    }
    let file = unsafe { File::from_raw_fd(fd) };
    if !file.metadata()?.is_file() {
        return Err(std::io::Error::other("not a regular file"));
    }
    Ok(file)
}
pub fn private_dir(path: &Path) -> std::io::Result<()> {
    match directory(path) {
        Ok(file) => {
            let m = file.metadata()?;
            if m.uid() != unsafe { libc::geteuid() } || m.mode() & 0o077 != 0 {
                return Err(std::io::Error::other("private directory required"));
            }
            Ok(())
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            let parent = path
                .parent()
                .ok_or_else(|| std::io::Error::other("no parent"))?;
            let dir = directory(parent)?;
            let name = component(
                path.file_name()
                    .ok_or_else(|| std::io::Error::other("no name"))?,
            )?;
            if unsafe { libc::mkdirat(dir.as_raw_fd(), name.as_ptr(), 0o700) } != 0 {
                return Err(std::io::Error::last_os_error());
            }
            private_dir(path)
        }
        Err(err) => Err(err),
    }
}
pub fn create(path: &Path) -> std::io::Result<File> {
    let parent = directory(
        path.parent()
            .ok_or_else(|| std::io::Error::other("no parent"))?,
    )?;
    let name = component(
        path.file_name()
            .ok_or_else(|| std::io::Error::other("no name"))?,
    )?;
    let fd = unsafe {
        libc::openat(
            parent.as_raw_fd(),
            name.as_ptr(),
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            0o600,
        )
    };
    if fd < 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(unsafe { File::from_raw_fd(fd) })
}
pub fn digest(file: &mut File, limit: u64) -> std::io::Result<(String, u64)> {
    let mut hash = Sha256::new();
    let mut total = 0;
    let mut buffer = [0u8; 65536];
    loop {
        let n = file.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > limit {
            return Err(std::io::Error::other("file limit"));
        }
        hash.update(buffer.get(..n).unwrap_or_default());
    }
    Ok((format!("{:x}", hash.finalize()), total))
}
pub fn snapshot(
    source: &Path,
    target: &Path,
    limit: u64,
    cancel: &std::sync::atomic::AtomicBool,
) -> std::io::Result<(Identity, String)> {
    use std::sync::atomic::Ordering;
    let mut input = open(source)?;
    let before = Identity::of(&input.metadata()?);
    if before.size > limit {
        return Err(std::io::Error::other("file limit"));
    }
    let mut output = create(target)?;
    let mut hash = Sha256::new();
    let mut total = 0;
    let mut buffer = [0u8; 65536];
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err(std::io::Error::other("cancelled"));
        }
        let n = input.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > limit {
            return Err(std::io::Error::other("file limit"));
        }
        let chunk = buffer.get(..n).unwrap_or_default();
        output.write_all(chunk)?;
        hash.update(chunk);
    }
    output.sync_all()?;
    if before != Identity::of(&input.metadata()?)
        || total != before.size
        || before != Identity::of(&open(source)?.metadata()?)
    {
        return Err(std::io::Error::other("file changed"));
    }
    output.set_permissions(std::fs::Permissions::from_mode(0o600))?;
    Ok((before, format!("{:x}", hash.finalize())))
}
pub fn rename_exclusive(source: &Path, target: &Path) -> std::io::Result<()> {
    let from = directory(
        source
            .parent()
            .ok_or_else(|| std::io::Error::other("no parent"))?,
    )?;
    let to = directory(
        target
            .parent()
            .ok_or_else(|| std::io::Error::other("no parent"))?,
    )?;
    let a = component(
        source
            .file_name()
            .ok_or_else(|| std::io::Error::other("no name"))?,
    )?;
    let b = component(
        target
            .file_name()
            .ok_or_else(|| std::io::Error::other("no name"))?,
    )?;
    #[cfg(target_os = "macos")]
    let result = unsafe {
        libc::renameatx_np(
            from.as_raw_fd(),
            a.as_ptr(),
            to.as_raw_fd(),
            b.as_ptr(),
            libc::RENAME_EXCL,
        )
    };
    #[cfg(not(target_os = "macos"))]
    let result = unsafe {
        libc::renameat2(
            from.as_raw_fd(),
            a.as_ptr(),
            to.as_raw_fd(),
            b.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    };
    if result != 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}

/// Called once before background jobs start. Only app-generated, private scratch folders qualify.
pub fn sweep(dir: &Path, prefixes: &[&str]) -> std::io::Result<()> {
    let opened = directory(dir)?;
    sweep_from_directory(&opened, prefixes)
}

#[cfg(test)]
pub(super) fn sweep_after_open(
    dir: &Path,
    prefixes: &[&str],
    after_open: impl FnOnce(),
) -> std::io::Result<()> {
    let opened = directory(dir)?;
    after_open();
    sweep_from_directory(&opened, prefixes)
}

#[cfg(test)]
pub(super) fn sweep_after_candidate_check(
    dir: &Path,
    prefixes: &[&str],
    after_check: impl FnOnce() -> std::io::Result<()>,
) -> std::io::Result<()> {
    let opened = directory(dir)?;
    let mut hook = Some(after_check);
    sweep_from_directory_with(&opened, prefixes, &mut || {
        if let Some(after_check) = hook.take() {
            after_check()?;
        }
        Ok(())
    })
}

const MAX_SWEEP_ENTRIES: usize = 100_000;
pub(super) const MAX_SWEEP_BYTES: u64 = 3_000_000_000;
const MAX_SWEEP_DEPTH: usize = 32;

fn require_private_directory(file: &File) -> std::io::Result<()> {
    let metadata = file.metadata()?;
    if metadata.uid() != unsafe { libc::geteuid() } || metadata.mode() & 0o077 != 0 {
        return Err(std::io::Error::other("private directory required"));
    }
    Ok(())
}

fn open_directory_at(parent: &File, name: &std::ffi::OsStr) -> std::io::Result<File> {
    let name = component(name)?;
    let fd = unsafe {
        libc::openat(
            parent.as_raw_fd(),
            name.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(unsafe { File::from_raw_fd(fd) })
}

pub(super) fn create_private_directory_at(
    parent: &File,
    name: &std::ffi::OsStr,
) -> std::io::Result<File> {
    require_private_directory(parent)?;
    let name_c = component(name)?;
    if unsafe { libc::mkdirat(parent.as_raw_fd(), name_c.as_ptr(), 0o700) } != 0 {
        return Err(std::io::Error::last_os_error());
    }
    let directory = open_directory_at(parent, name)?;
    require_private_directory(&directory)?;
    Ok(directory)
}

fn unlink_at(parent: &File, name: &std::ffi::OsStr, flags: libc::c_int) -> std::io::Result<()> {
    let name = component(name)?;
    if unsafe { libc::unlinkat(parent.as_raw_fd(), name.as_ptr(), flags) } != 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}

struct SweepBudget {
    entries: usize,
    bytes: u64,
}

fn count_sweep_entry(budget: &mut SweepBudget) -> std::io::Result<()> {
    budget.entries = budget
        .entries
        .checked_add(1)
        .filter(|count| *count <= MAX_SWEEP_ENTRIES)
        .ok_or_else(|| std::io::Error::other("sweep entry limit"))?;
    Ok(())
}

fn remove_tree_at(
    parent: &File,
    name: &std::ffi::OsStr,
    depth: usize,
    budget: &mut SweepBudget,
) -> std::io::Result<()> {
    remove_tree_at_with(parent, name, depth, budget, &mut |_, _, _| Ok(()))
}

fn remove_tree_at_with(
    parent: &File,
    name: &std::ffi::OsStr,
    depth: usize,
    budget: &mut SweepBudget,
    after_stat: &mut dyn FnMut(&File, &std::ffi::OsStr, usize) -> std::io::Result<()>,
) -> std::io::Result<()> {
    if depth > MAX_SWEEP_DEPTH {
        return Err(std::io::Error::other("sweep depth limit"));
    }
    let metadata = entry_stat(parent, name)?;
    after_stat(parent, name, depth)?;
    if depth == 0 && metadata.st_mode & libc::S_IFMT != libc::S_IFDIR {
        return Err(std::io::Error::other("private directory required"));
    }
    match metadata.st_mode & libc::S_IFMT {
        libc::S_IFDIR => {
            let directory = open_directory_at(parent, name)?;
            require_private_directory(&directory)?;
            let opened_metadata = directory.metadata()?;
            if opened_metadata.dev() != metadata.st_dev as u64
                || opened_metadata.ino() != metadata.st_ino as u64
            {
                return Err(std::io::Error::other("scratch entry changed"));
            }
            let mut children = entries(&directory)?;
            loop {
                let child = children.next_name()?.map(|name| name.to_owned());
                let Some(child) = child else { break };
                count_sweep_entry(budget)?;
                remove_tree_at_with(&directory, &child, depth + 1, budget, after_stat)?;
            }
            let current = entry_stat(parent, name)?;
            if current.st_dev != metadata.st_dev || current.st_ino != metadata.st_ino {
                return Err(std::io::Error::other("scratch entry changed"));
            }
            unlink_at(parent, name, libc::AT_REMOVEDIR)
        }
        libc::S_IFREG => {
            if metadata.st_uid != unsafe { libc::geteuid() } {
                return Err(std::io::Error::other("private file required"));
            }
            let size = u64::try_from(metadata.st_size)
                .map_err(|_| std::io::Error::other("invalid file size"))?;
            budget.bytes = budget
                .bytes
                .checked_add(size)
                .filter(|total| *total <= MAX_SWEEP_BYTES)
                .ok_or_else(|| std::io::Error::other("sweep byte limit"))?;
            unlink_at(parent, name, 0)
        }
        _ => Err(std::io::Error::other("unexpected scratch entry")),
    }
}

fn sweep_from_directory(directory: &File, prefixes: &[&str]) -> std::io::Result<()> {
    sweep_from_directory_with(directory, prefixes, &mut || Ok(()))
}

fn sweep_from_directory_with(
    directory: &File,
    prefixes: &[&str],
    after_candidate_check: &mut dyn FnMut() -> std::io::Result<()>,
) -> std::io::Result<()> {
    let mut entries = entries(directory)?;
    let mut budget = SweepBudget {
        entries: 0,
        bytes: 0,
    };
    loop {
        let name = entries.next_name()?;
        let Some(name) = name else { break };
        count_sweep_entry(&mut budget)?;
        let Some(name) = name.to_str() else {
            continue;
        };
        if prefixes
            .iter()
            .any(|prefix| name.strip_prefix(prefix).is_some_and(valid_id))
        {
            let name = std::ffi::OsStr::new(name);
            if !entry_type(directory, name)?.0 {
                return Err(std::io::Error::other("private directory required"));
            }
            after_candidate_check()?;
            remove_tree_at(directory, name, 0, &mut budget)?;
        }
    }
    Ok(())
}

pub(super) fn remove_scan_tree_at(directory: &File, name: &std::ffi::OsStr) -> std::io::Result<()> {
    require_private_directory(directory)?;
    let name_text = name
        .to_str()
        .ok_or_else(|| std::io::Error::other("generated scratch name required"))?;
    if !name_text.strip_prefix("scan-").is_some_and(valid_id) {
        return Err(std::io::Error::other("generated scratch name required"));
    }
    let mut budget = SweepBudget {
        entries: 0,
        bytes: 0,
    };
    remove_tree_at(directory, name, 0, &mut budget)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scratch_cleanup_refuses_a_directory_replaced_after_stat_before_descent() {
        let base = std::env::temp_dir().join(format!("talos-sweep-swap-{}", id()));
        std::fs::create_dir_all(&base).unwrap();
        let base = base.canonicalize().unwrap();
        let root = base.join("root");
        let scratch = root.join(format!("scan-{}", id()));
        let original = scratch.join("child");
        let displaced = scratch.join("child-original");
        let replacement = base.join("replacement");
        std::fs::create_dir_all(&original).unwrap();
        std::fs::create_dir(&replacement).unwrap();
        std::fs::set_permissions(&root, std::fs::Permissions::from_mode(0o700)).unwrap();
        std::fs::set_permissions(&scratch, std::fs::Permissions::from_mode(0o700)).unwrap();
        std::fs::set_permissions(&original, std::fs::Permissions::from_mode(0o700)).unwrap();
        std::fs::set_permissions(&replacement, std::fs::Permissions::from_mode(0o700)).unwrap();
        std::fs::write(original.join("original-marker"), b"original fixture").unwrap();
        std::fs::write(
            replacement.join("replacement-marker"),
            b"replacement fixture",
        )
        .unwrap();

        let parent = directory(&root).unwrap();
        let mut budget = SweepBudget {
            entries: 0,
            bytes: 0,
        };
        let mut swapped = false;
        let result = remove_tree_at_with(
            &parent,
            scratch.file_name().unwrap(),
            0,
            &mut budget,
            &mut |_parent, name, depth| {
                if depth == 1 && name == std::ffi::OsStr::new("child") && !swapped {
                    std::fs::rename(&original, &displaced)?;
                    std::fs::rename(&replacement, &original)?;
                    swapped = true;
                }
                Ok(())
            },
        );

        assert!(swapped, "the replacement hook did not run: {result:?}");
        assert!(
            result.is_err(),
            "replacement directory must fail identity validation"
        );
        assert!(displaced.join("original-marker").exists());
        assert!(original.join("replacement-marker").exists());
        std::fs::remove_dir_all(base).unwrap();
    }
}
