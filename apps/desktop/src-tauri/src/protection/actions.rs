//! User-level move and restore. Never calls a shell, deletes a file, stops a process or claims host isolation.
use super::*;
use std::os::unix::fs::MetadataExt;

pub(super) fn checked(path: &Path, incident: &Incident, identity: bool) -> Result<(), String> {
    let mut file = files::open(path).map_err(|_| "file_changed")?;
    let meta = file.metadata().map_err(|_| "file_changed")?;
    if meta.uid() != unsafe { libc::geteuid() } || meta.nlink() != 1 || meta.len() > MAX_FILE {
        return Err("file_changed".into());
    }
    if identity && files::Identity::of(&meta) != incident.identity {
        return Err("file_changed".into());
    }
    let (sha256, _) = files::digest(&mut file, MAX_FILE).map_err(|_| "file_changed")?;
    if sha256 != incident.sha256
        || files::Identity::of(&file.metadata().map_err(|_| "file_changed")?)
            != files::Identity::of(&meta)
        || files::Identity::of(
            &files::open(path)
                .and_then(|file| file.metadata())
                .map_err(|_| "file_changed")?,
        ) != files::Identity::of(&meta)
    {
        return Err("file_changed".into());
    }
    Ok(())
}
pub fn run(data: &Path, home: &Path, id: &str, restore: bool) -> Result<Incident, String> {
    if !files::valid_id(id) {
        return Err("invalid_incident".into());
    }
    let dir = root(data)?;
    let mut stored = load(&dir)?;
    let index = stored
        .incidents
        .iter()
        .position(|x| x.id == id)
        .ok_or("invalid_incident")?;
    let incident = stored
        .incidents
        .get(index)
        .cloned()
        .ok_or("invalid_incident")?;
    let original = PathBuf::from(&incident.original);
    let scope_root = incident.scope.under(home);
    if !original.starts_with(&scope_root)
        || original
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
        || original.file_name().is_none()
    {
        return Err("invalid_incident".into());
    }
    if restore && incident.state != IncidentState::MovedAside
        || !restore
            && !matches!(
                incident.state,
                IncidentState::Detected | IncidentState::Restored
            )
    {
        return Err("invalid_state".into());
    }
    // Keep bytes and restore metadata under removal.rs's preserved quarantine subtree.
    let quarantine = data.join("quarantine");
    files::private_dir(&quarantine).map_err(|_| "storage_unavailable")?;
    let container = quarantine.join(format!("protection-{id}"));
    if !restore {
        files::private_dir(&container).map_err(|_| "storage_unavailable")?;
    }
    let held = container.join("file");
    let (source, target) = if restore {
        (&held, &original)
    } else {
        (&original, &held)
    };
    checked(source, &incident, !restore)?;
    if std::fs::symlink_metadata(target).is_ok() {
        return Err("destination_exists".into());
    }
    // Save recovery information before the filesystem mutation, including inside the preserved folder.
    crate::report_store::write_private(
        &container.join("incident.json"),
        &serde_json::to_vec(&incident).map_err(|_| "storage_invalid")?,
    )
    .map_err(|_| "storage_unavailable")?;
    if let Some(item) = stored.incidents.get_mut(index) {
        item.state = if restore {
            IncidentState::RestorePending
        } else {
            IncidentState::MovePending
        };
        item.action_error = None;
    }
    save(&dir, &stored)?;
    let result = files::rename_exclusive(source, target)
        .map_err(|_| "move_failed".to_owned())
        .and_then(|()| checked(target, &incident, true));
    let source_gone = matches!(std::fs::symlink_metadata(source),Err(e) if e.kind()==std::io::ErrorKind::NotFound);
    let verified = result.is_ok() && source_gone;
    // A pathname race must not leave an unrelated replacement moved aside. Roll back exclusively.
    if !verified && source_gone && std::fs::symlink_metadata(target).is_ok() {
        let _ = files::rename_exclusive(target, source);
    }
    let item = stored.incidents.get_mut(index).ok_or("invalid_incident")?;
    if verified {
        item.state = if restore {
            IncidentState::Restored
        } else {
            IncidentState::MovedAside
        };
        item.action_error = None;
    } else {
        item.state = IncidentState::Partial;
        item.action_error = Some(result.err().unwrap_or_else(|| "verification_failed".into()));
    }
    let answer = item.clone();
    save(&dir, &stored)?;
    crate::report_store::write_private(
        &container.join("incident.json"),
        &serde_json::to_vec(&answer).map_err(|_| "storage_invalid")?,
    )
    .map_err(|_| "storage_unavailable")?;
    Ok(answer)
}
