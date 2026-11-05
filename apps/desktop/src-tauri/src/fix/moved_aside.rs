//! The watch's moved-aside folder (docs/design/DESIGN-MOVE-ASIDE.md): `<app data>/quarantine/<stamp>-user_agent/`,
//! 0700 and the person's own. The app deletes nothing here, and `removal.rs` keeps the folder
//! while it holds a file. Only user-agent folders are listed; older system copies stay unlisted.

use std::os::unix::fs::{DirBuilderExt, MetadataExt, PermissionsExt};
use std::path::{Component, Path, PathBuf};

use chrono::{DateTime, NaiveDateTime, Utc};

use super::FixError;
use super::inputs::check_slot;

/// The one folder under app data that holds moved plists; earlier builds used the same name.
pub const ROOT: &str = "quarantine";
/// The word after the stamp for a plist from `~/Library/LaunchAgents`.
const USER_AGENT: &str = "user_agent";
/// UTC to the millisecond, so two previews in one second get two folders.
const STAMP: &str = "%Y%m%dT%H%M%S%3fZ";

/// One plist in the moved-aside folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MovedAside {
    pub file: PathBuf,
    pub name: String,
    pub moved_at: DateTime<Utc>,
}

impl MovedAside {
    /// Where the plist sat before the move.
    pub fn original(&self, agents: &Path) -> PathBuf {
        agents.join(&self.name)
    }
}

fn uid() -> u32 {
    // SAFETY: getuid has no preconditions and cannot fail.
    unsafe { libc::getuid() }
}

/// `~/Library/LaunchAgents`: the one folder the move takes from and put back returns to.
pub fn user_agents() -> Option<PathBuf> {
    dirs::home_dir().map(|home| home.join("Library/LaunchAgents"))
}

/// `<data>/quarantine/<time>-user_agent`, for a plan line. Nothing is made yet.
pub fn dir_for(data: &Path, now: DateTime<Utc>) -> Result<PathBuf, FixError> {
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
        .join(format!("{}-{USER_AGENT}", now.format(STAMP))))
}

/// The time a user-agent folder's name carries; `None` for any other name.
fn parse_dir_name(name: &str) -> Option<DateTime<Utc>> {
    let (stamp, word) = name.split_once('-')?;
    if word != USER_AGENT {
        return None;
    }
    Some(NaiveDateTime::parse_from_str(stamp, STAMP).ok()?.and_utc())
}

/// A real folder, not a link, owned by the person and closed to everyone else.
fn private_dir(path: &Path) -> bool {
    std::fs::symlink_metadata(path)
        .is_ok_and(|m| m.is_dir() && m.uid() == uid() && m.mode() & 0o077 == 0)
}

/// Makes the plan's folder right before the run, new and 0700, or refuses so that nothing runs.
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

/// Drops a folder that holds nothing; `remove_dir` refuses one that holds anything.
pub fn discard_if_empty(dir: &Path) {
    let _ = std::fs::remove_dir(dir);
}

/// True when `from` is gone and `to` is a regular file: what a move must leave behind.
pub fn moved(from: &Path, to: &Path) -> bool {
    let gone = matches!(
        std::fs::symlink_metadata(from),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound
    );
    gone && std::fs::symlink_metadata(to).is_ok_and(|m| m.is_file())
}

/// Every plist in a user-agent folder, newest first; anything without the shape is skipped.
pub fn list(data: &Path) -> Vec<MovedAside> {
    let data = data.canonicalize().unwrap_or_else(|_| data.to_path_buf());
    let root = data.join(ROOT);
    if !private_dir(&root) {
        return Vec::new();
    }
    let Ok(entries) = std::fs::read_dir(&root) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let Some(moved_at) = entry.file_name().to_str().and_then(parse_dir_name) else {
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
                out.push(MovedAside {
                    file: path,
                    name,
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

/// The newest copy of the plist that sat at `chosen`: one link, the person's own, no link on its
/// path, and nothing at `chosen` now. `agents` must be a real folder.
pub fn bind_restore(
    chosen: &str,
    entries: &[MovedAside],
    agents: &Path,
) -> Result<PathBuf, FixError> {
    check_slot(chosen).map_err(|_| FixError::InvalidChoice)?;
    let entry = entries
        .iter()
        .find(|e| e.original(agents).as_os_str() == chosen)
        .ok_or(FixError::InvalidChoice)?;
    let meta = std::fs::symlink_metadata(&entry.file).map_err(|_| FixError::InvalidChoice)?;
    if !meta.is_file() || meta.nlink() != 1 || meta.uid() != uid() {
        return Err(FixError::InvalidChoice);
    }
    let canonical = entry
        .file
        .canonicalize()
        .map_err(|_| FixError::InvalidChoice)?;
    if canonical != entry.file {
        return Err(FixError::InvalidChoice);
    }
    if !std::fs::symlink_metadata(agents).is_ok_and(|m| m.is_dir()) {
        return Err(FixError::InvalidChoice);
    }
    match std::fs::symlink_metadata(entry.original(agents)) {
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(canonical),
        _ => Err(FixError::InvalidChoice),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "talos-moved-aside-{name}-{}",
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
        let dir = dir_for(&data, at("2026-10-19T14:30:12.026Z")).unwrap();
        assert_eq!(dir, data.join("quarantine/20261019T143012026Z-user_agent"));
        assert!(!data.join(ROOT).exists(), "dir_for makes nothing");
        create(&dir).unwrap();
        assert_eq!(mode(&data.join(ROOT)), 0o700);
        assert_eq!(mode(&dir), 0o700);
        assert!(std::fs::read_dir(&dir).unwrap().next().is_none(), "empty");
        assert_eq!(
            create(&dir),
            Err(FixError::PreconditionChanged),
            "a folder that exists already"
        );
        let second = dir_for(&data, at("2026-10-19T14:30:12.027Z")).unwrap();
        create(&second).unwrap();
        assert_eq!(mode(&second), 0o700);
        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn a_path_outside_the_shape_or_through_a_link_is_refused() {
        let data = scratch("shape");
        let now = at("2026-10-19T14:30:12Z");
        assert_eq!(
            dir_for(Path::new("relative/data"), now),
            Err(FixError::InvalidChoice)
        );
        assert_eq!(
            dir_for(Path::new("/nonexistent-talos/../etc"), now),
            Err(FixError::InvalidChoice),
            "a parent step that cannot be resolved"
        );
        assert_eq!(
            dir_for(Path::new("/tmp/a\nb"), now),
            Err(FixError::InvalidChoice)
        );
        for bad in [
            data.join("elsewhere/20261019T143012000Z-user_agent"),
            data.join("quarantine/not-a-stamp"),
            data.join("quarantine/20261019T143012000Z-system_daemon"),
            data.join("quarantine/20261019T143012000Z-system_agent"),
            data.join("quarantine"),
        ] {
            assert_eq!(create(&bad), Err(FixError::PreconditionChanged), "{bad:?}");
        }
        // A root that is a link, even to a private folder, is refused before anything is made.
        let target = scratch("target");
        std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o700)).unwrap();
        symlink(&target, data.join(ROOT)).unwrap();
        let dir = dir_for(&data, now).unwrap();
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
    fn the_listing_is_user_agent_plists_newest_first() {
        let data = scratch("list");
        let old = dir_for(&data, at("2026-10-18T09:00:00Z")).unwrap();
        let new = dir_for(&data, at("2026-10-19T09:00:00Z")).unwrap();
        create(&old).unwrap();
        create(&new).unwrap();
        std::fs::write(old.join("com.old.helper.plist"), b"<plist/>").unwrap();
        std::fs::write(new.join("com.old.helper.plist"), b"<plist/>").unwrap();
        std::fs::write(new.join("notes.txt"), b"x").unwrap();
        symlink(new.join("com.old.helper.plist"), new.join("link.plist")).unwrap();
        std::fs::create_dir(data.join(ROOT).join("stray")).unwrap();
        // An earlier build's system copy stays on disk, unlisted.
        let system = data.join(ROOT).join("20261019T100000000Z-system_daemon");
        std::fs::DirBuilder::new()
            .mode(0o700)
            .create(&system)
            .unwrap();
        std::fs::write(system.join("com.old.daemon.plist"), b"<plist/>").unwrap();
        let entries = list(&data);
        assert_eq!(entries.len(), 2, "{entries:?}");
        assert_eq!(entries[0].file, new.join("com.old.helper.plist"));
        assert_eq!(entries[0].moved_at, at("2026-10-19T09:00:00Z"));
        assert_eq!(entries[1].file, old.join("com.old.helper.plist"));
        assert!(system.join("com.old.daemon.plist").exists());
        assert!(list(&data.join("nowhere")).is_empty());
        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn put_back_binds_the_newest_copy_of_a_listed_original_and_refuses_the_rest() {
        let data = scratch("restore");
        let agents = scratch("agents");
        let old = dir_for(&data, at("2026-10-18T09:00:00Z")).unwrap();
        let new = dir_for(&data, at("2026-10-19T09:00:00Z")).unwrap();
        create(&old).unwrap();
        create(&new).unwrap();
        std::fs::write(old.join("com.old.helper.plist"), b"<plist/>").unwrap();
        std::fs::write(new.join("com.old.helper.plist"), b"<plist/>").unwrap();
        std::fs::write(new.join("linked.plist"), b"<plist/>").unwrap();
        std::fs::hard_link(new.join("linked.plist"), data.join("second-link")).unwrap();
        std::fs::write(new.join("com.taken.plist"), b"<plist/>").unwrap();
        std::fs::write(agents.join("com.taken.plist"), b"<plist/>").unwrap();
        let entries = list(&data);
        let original = |name: &str| agents.join(name).to_string_lossy().into_owned();
        assert_eq!(
            bind_restore(&original("com.old.helper.plist"), &entries, &agents),
            Ok(new.join("com.old.helper.plist")),
            "the newest copy"
        );
        assert_eq!(
            bind_restore(&original("linked.plist"), &entries, &agents),
            Err(FixError::InvalidChoice),
            "a file with a second link"
        );
        assert_eq!(
            bind_restore(&original("com.taken.plist"), &entries, &agents),
            Err(FixError::InvalidChoice),
            "something sits at the original path again"
        );
        assert_eq!(
            bind_restore(&original("com.never.plist"), &entries, &agents),
            Err(FixError::InvalidChoice),
            "not in the listing"
        );
        assert_eq!(
            bind_restore(
                new.join("com.old.helper.plist").to_str().unwrap(),
                &entries,
                &agents
            ),
            Err(FixError::InvalidChoice),
            "the moved-aside path itself is not a choice"
        );
        assert_eq!(
            bind_restore(
                "/Library/LaunchAgents/com.old.helper.plist",
                &entries,
                &agents
            ),
            Err(FixError::InvalidChoice),
            "the system folder is never a destination"
        );
        assert_eq!(
            bind_restore("", &entries, &agents),
            Err(FixError::InvalidChoice)
        );
        let gone = agents.join("gone");
        assert_eq!(
            bind_restore(
                gone.join("com.old.helper.plist").to_str().unwrap(),
                &entries,
                &gone
            ),
            Err(FixError::InvalidChoice),
            "a missing LaunchAgents folder"
        );
        let _ = std::fs::remove_dir_all(&data);
        let _ = std::fs::remove_dir_all(&agents);
    }

    #[test]
    fn a_move_counts_only_when_the_source_is_gone_and_the_target_is_a_file() {
        let dir = scratch("moved");
        let from = dir.join("a.plist");
        let to = dir.join("b.plist");
        std::fs::write(&to, b"<plist/>").unwrap();
        assert!(moved(&from, &to));
        std::fs::write(&from, b"<plist/>").unwrap();
        assert!(!moved(&from, &to), "the source is still there");
        std::fs::remove_file(&from).unwrap();
        std::fs::remove_file(&to).unwrap();
        assert!(!moved(&from, &to), "nothing arrived");
        std::fs::create_dir(&to).unwrap();
        assert!(!moved(&from, &to), "a folder is not the file");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
