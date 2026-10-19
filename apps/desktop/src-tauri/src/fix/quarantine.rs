//! 024's quarantine: `<app data>/quarantine/<timestamp>-<folder word>/`, 0700 and the person's own.
//! A moved plist stays there until the person puts it back from Developer mode; the app deletes
//! nothing in it. A plist that root moved keeps root as its owner inside the person's folder.
//! File names here are machine text: Developer mode draws them, no journal line or model sees them.

use std::os::unix::fs::{DirBuilderExt, MetadataExt, PermissionsExt};
use std::path::{Component, Path, PathBuf};

use chrono::{DateTime, NaiveDateTime, Utc};

use super::FixError;
use super::catalog::LaunchFolder;
use super::inputs::check_slot;

/// The one folder under app data that holds moved plists.
pub const ROOT: &str = "quarantine";
/// UTC to the millisecond, so two previews in one second get two folders.
const STAMP: &str = "%Y%m%dT%H%M%S%3fZ";

/// One plist in the quarantine.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Quarantined {
    pub file: PathBuf,
    pub name: String,
    pub folder: LaunchFolder,
    pub moved_at: DateTime<Utc>,
}

impl Quarantined {
    /// Where the plist sat before the move.
    pub fn original(&self) -> Option<PathBuf> {
        self.folder.path().map(|dir| dir.join(&self.name))
    }
}

fn uid() -> u32 {
    // SAFETY: getuid has no preconditions and cannot fail.
    unsafe { libc::getuid() }
}

/// `<data>/quarantine/<time>-<folder word>`, for a plan line. Nothing is made yet.
pub fn dir_for(data: &Path, folder: LaunchFolder, now: DateTime<Utc>) -> Result<PathBuf, FixError> {
    let data = data.canonicalize().unwrap_or_else(|_| data.to_path_buf());
    let text = data.to_str().ok_or(FixError::InvalidChoice)?;
    check_slot(text).map_err(|_| FixError::InvalidChoice)?;
    let plain = data
        .components()
        .all(|c| matches!(c, Component::RootDir | Component::Normal(_)));
    if !data.is_absolute() || !plain {
        return Err(FixError::InvalidChoice);
    }
    Ok(data
        .join(ROOT)
        .join(format!("{}-{}", now.format(STAMP), folder.word())))
}

/// The time and folder a quarantine folder's name carries; `None` for any other name.
fn parse_dir_name(name: &str) -> Option<(DateTime<Utc>, LaunchFolder)> {
    let (stamp, word) = name.split_once('-')?;
    let at = NaiveDateTime::parse_from_str(stamp, STAMP).ok()?.and_utc();
    Some((at, LaunchFolder::parse(word)?))
}

/// A real folder, not a link, owned by the person and closed to everyone else.
fn private_dir(path: &Path) -> bool {
    std::fs::symlink_metadata(path)
        .is_ok_and(|m| m.is_dir() && m.uid() == uid() && m.mode() & 0o077 == 0)
}

/// Makes the plan's folder right before the run: the quarantine root 0700 when it is missing, then
/// this folder, new and 0700. A folder that exists already, a link anywhere on the way, or a path
/// that is not the shape `dir_for` builds is refused, and nothing runs.
pub fn create(dir: &Path) -> Result<(), FixError> {
    let refused = |_| FixError::PreconditionChanged;
    let name = dir
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or(FixError::PreconditionChanged)?;
    parse_dir_name(name).ok_or(FixError::PreconditionChanged)?;
    let root = dir.parent().ok_or(FixError::PreconditionChanged)?;
    if root.file_name() != Some(ROOT.as_ref()) {
        return Err(FixError::PreconditionChanged);
    }
    let data = root.parent().ok_or(FixError::PreconditionChanged)?;
    std::fs::create_dir_all(data).map_err(refused)?;
    match std::fs::symlink_metadata(root) {
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => std::fs::DirBuilder::new()
            .mode(0o700)
            .create(root)
            .map_err(refused)?,
        Err(err) => return Err(refused(err)),
        Ok(_) => {}
    }
    if !private_dir(root) {
        return Err(FixError::PreconditionChanged);
    }
    std::fs::DirBuilder::new()
        .mode(0o700)
        .create(dir)
        .map_err(refused)?;
    // The umask can only narrow the mode; this keeps the owner's own bits.
    std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700)).map_err(refused)?;
    let canonical = dir.canonicalize().map_err(refused)?;
    if canonical != dir || !private_dir(dir) {
        return Err(FixError::PreconditionChanged);
    }
    Ok(())
}

/// Every plist in the quarantine, newest first. Anything without the shape is skipped, never touched.
pub fn list(data: &Path) -> Vec<Quarantined> {
    let root = data.join(ROOT);
    if !private_dir(&root) {
        return Vec::new();
    }
    let Ok(entries) = std::fs::read_dir(&root) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let Some((moved_at, folder)) = entry.file_name().to_str().and_then(parse_dir_name) else {
            continue;
        };
        let dir = entry.path();
        if !private_dir(&dir) {
            continue;
        }
        let Ok(files) = std::fs::read_dir(&dir) else {
            continue;
        };
        for file in files.flatten() {
            let Some(name) = file.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            let path = file.path();
            let regular = std::fs::symlink_metadata(&path).is_ok_and(|m| m.is_file());
            if regular && name.ends_with(".plist") && check_slot(&name).is_ok() {
                out.push(Quarantined {
                    file: path,
                    name,
                    folder,
                    moved_at,
                });
            }
        }
    }
    out.sort_by(|a, b| {
        b.moved_at
            .cmp(&a.moved_at)
            .then_with(|| a.name.cmp(&b.name))
    });
    out
}

/// The newest quarantined copy of `chosen`, a plist path as it was before the move. The copy must
/// be a regular file with one link and no link on its path, owned by the person when it came from
/// their own folder and by root when it came from a system folder.
pub fn bind_restore(
    chosen: &str,
    entries: &[Quarantined],
) -> Result<(LaunchFolder, PathBuf), FixError> {
    check_slot(chosen).map_err(|_| FixError::InvalidChoice)?;
    let entry = entries
        .iter()
        .find(|e| e.original().is_some_and(|p| p.as_os_str() == chosen))
        .ok_or(FixError::InvalidChoice)?;
    let meta = std::fs::symlink_metadata(&entry.file).map_err(|_| FixError::InvalidChoice)?;
    let owner = if entry.folder.is_user() { uid() } else { 0 };
    if !meta.is_file() || meta.nlink() != 1 || meta.uid() != owner {
        return Err(FixError::InvalidChoice);
    }
    let canonical = entry
        .file
        .canonicalize()
        .map_err(|_| FixError::InvalidChoice)?;
    if canonical != entry.file {
        return Err(FixError::InvalidChoice);
    }
    Ok((entry.folder, canonical))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "talos-quarantine-{name}-{}",
            super::super::plan::new_id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir.canonicalize().unwrap()
    }

    fn at(text: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(text)
            .unwrap()
            .with_timezone(&Utc)
    }

    fn mode(path: &Path) -> u32 {
        std::fs::symlink_metadata(path).unwrap().mode() & 0o777
    }

    #[test]
    fn the_folder_sits_under_app_data_and_is_made_0700_only_at_create() {
        let data = scratch("create");
        let now = at("2026-10-19T14:30:12.026Z");
        let dir = dir_for(&data, LaunchFolder::SystemDaemon, now).unwrap();
        assert_eq!(
            dir,
            data.join("quarantine/20261019T143012026Z-system_daemon")
        );
        assert!(dir.starts_with(data.join(ROOT)));
        assert!(!data.join(ROOT).exists(), "dir_for makes nothing");
        create(&dir).unwrap();
        assert_eq!(mode(&data.join(ROOT)), 0o700);
        assert_eq!(mode(&dir), 0o700);
        assert_eq!(
            create(&dir),
            Err(FixError::PreconditionChanged),
            "a folder that exists already"
        );
        let second = dir_for(
            &data,
            LaunchFolder::UserAgent,
            at("2026-10-19T14:30:12.027Z"),
        )
        .unwrap();
        create(&second).unwrap();
        assert_eq!(mode(&second), 0o700);
        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn a_path_outside_the_shape_or_through_a_link_is_refused() {
        let data = scratch("shape");
        let now = at("2026-10-19T14:30:12Z");
        assert_eq!(
            dir_for(Path::new("relative/data"), LaunchFolder::UserAgent, now),
            Err(FixError::InvalidChoice)
        );
        assert_eq!(
            dir_for(
                Path::new("/nonexistent-talos/../etc"),
                LaunchFolder::UserAgent,
                now
            ),
            Err(FixError::InvalidChoice),
            "a parent step that cannot be resolved"
        );
        std::fs::create_dir(data.join("x")).unwrap();
        assert!(
            dir_for(&data.join("x/.."), LaunchFolder::UserAgent, now)
                .unwrap()
                .starts_with(data.join(ROOT)),
            "an existing folder is taken in its canonical spelling"
        );
        assert_eq!(
            dir_for(Path::new("/tmp/a\nb"), LaunchFolder::UserAgent, now),
            Err(FixError::InvalidChoice)
        );
        for bad in [
            data.join("elsewhere/20261019T143012000Z-user_agent"),
            data.join("quarantine/not-a-stamp"),
            data.join("quarantine/20261019T143012000Z-daemons"),
            data.join("quarantine"),
        ] {
            assert_eq!(create(&bad), Err(FixError::PreconditionChanged), "{bad:?}");
        }
        // A root that is a link, even to a private folder, is refused before anything is made.
        let target = scratch("target");
        std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o700)).unwrap();
        symlink(&target, data.join(ROOT)).unwrap();
        let dir = dir_for(&data, LaunchFolder::SystemAgent, now).unwrap();
        assert_eq!(create(&dir), Err(FixError::PreconditionChanged));
        assert!(std::fs::read_dir(&target).unwrap().next().is_none());
        std::fs::remove_file(data.join(ROOT)).unwrap();
        // A root another user could read is refused.
        std::fs::DirBuilder::new()
            .mode(0o755)
            .create(data.join(ROOT))
            .unwrap();
        std::fs::set_permissions(data.join(ROOT), std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(create(&dir), Err(FixError::PreconditionChanged));
        assert!(list(&data).is_empty());
        let _ = std::fs::remove_dir_all(&data);
        let _ = std::fs::remove_dir_all(&target);
    }

    #[test]
    fn the_listing_is_newest_first_and_skips_what_does_not_have_the_shape() {
        let data = scratch("list");
        let old = dir_for(&data, LaunchFolder::UserAgent, at("2026-10-18T09:00:00Z")).unwrap();
        let new = dir_for(&data, LaunchFolder::UserAgent, at("2026-10-19T09:00:00Z")).unwrap();
        create(&old).unwrap();
        create(&new).unwrap();
        std::fs::write(old.join("com.old.helper.plist"), b"<plist/>").unwrap();
        std::fs::write(new.join("com.old.helper.plist"), b"<plist/>").unwrap();
        std::fs::write(new.join("notes.txt"), b"x").unwrap();
        symlink(new.join("com.old.helper.plist"), new.join("link.plist")).unwrap();
        std::fs::create_dir(data.join(ROOT).join("stray")).unwrap();
        let entries = list(&data);
        assert_eq!(entries.len(), 2, "{entries:?}");
        assert_eq!(entries[0].file, new.join("com.old.helper.plist"));
        assert_eq!(entries[1].file, old.join("com.old.helper.plist"));
        assert!(entries.iter().all(|e| e.folder == LaunchFolder::UserAgent));
        assert!(list(&data.join("nowhere")).is_empty());
        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn put_back_binds_the_newest_copy_of_a_listed_original_and_refuses_the_rest() {
        let data = scratch("restore");
        let old = dir_for(&data, LaunchFolder::UserAgent, at("2026-10-18T09:00:00Z")).unwrap();
        let new = dir_for(&data, LaunchFolder::UserAgent, at("2026-10-19T09:00:00Z")).unwrap();
        let daemon = dir_for(
            &data,
            LaunchFolder::SystemDaemon,
            at("2026-10-19T10:00:00Z"),
        )
        .unwrap();
        for dir in [&old, &new, &daemon] {
            create(dir).unwrap();
        }
        std::fs::write(old.join("com.old.helper.plist"), b"<plist/>").unwrap();
        std::fs::write(new.join("com.old.helper.plist"), b"<plist/>").unwrap();
        std::fs::write(daemon.join("com.old.daemon.plist"), b"<plist/>").unwrap();
        std::fs::write(new.join("linked.plist"), b"<plist/>").unwrap();
        std::fs::hard_link(new.join("linked.plist"), data.join("second-link")).unwrap();
        let entries = list(&data);
        let home = LaunchFolder::UserAgent.path().unwrap();
        let original = home.join("com.old.helper.plist");
        assert_eq!(
            bind_restore(original.to_str().unwrap(), &entries),
            Ok((LaunchFolder::UserAgent, new.join("com.old.helper.plist"))),
            "the newest copy"
        );
        assert_eq!(
            bind_restore("/Library/LaunchDaemons/com.old.daemon.plist", &entries),
            Err(FixError::InvalidChoice),
            "a system copy the person owns was not moved by root"
        );
        assert_eq!(
            bind_restore(home.join("linked.plist").to_str().unwrap(), &entries),
            Err(FixError::InvalidChoice),
            "a file with a second link"
        );
        assert_eq!(
            bind_restore(home.join("com.never.plist").to_str().unwrap(), &entries),
            Err(FixError::InvalidChoice),
            "not in the quarantine"
        );
        assert_eq!(
            bind_restore(new.join("com.old.helper.plist").to_str().unwrap(), &entries),
            Err(FixError::InvalidChoice),
            "the quarantine path itself is not a choice"
        );
        assert_eq!(bind_restore("", &entries), Err(FixError::InvalidChoice));
        let _ = std::fs::remove_dir_all(&data);
    }
}
