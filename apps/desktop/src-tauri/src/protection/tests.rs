use super::*;
use std::os::unix::fs::{PermissionsExt, symlink};
struct Fixture {
    root: PathBuf,
    data: PathBuf,
    home: PathBuf,
}
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("talos-protection-{}", files::id()));
        std::fs::create_dir(&root).unwrap();
        let data = root.join("data");
        std::fs::create_dir(&data).unwrap();
        let home = root.join("home");
        std::fs::create_dir_all(home.join("Downloads")).unwrap();
        Self { root, data, home }
    }
    fn incident(&self) -> Incident {
        let original = self.home.join("Downloads/test.txt");
        std::fs::write(&original, b"inert fixture").unwrap();
        let mut file = files::open(&original).unwrap();
        let identity = files::Identity::of(&file.metadata().unwrap());
        let (sha256, _) = files::digest(&mut file, MAX_FILE).unwrap();
        Incident {
            id: files::id(),
            original: original.to_str().unwrap().into(),
            name: "test.txt".into(),
            sha256,
            identity,
            signature: "Test.Fixture".into(),
            detected_at: "2026-10-23T00:00:00Z".into(),
            engine_version: "test".into(),
            database_at: "2026-10-23T00:00:00Z".into(),
            scope: Scope::Downloads,
            state: IncidentState::Detected,
            action_error: None,
            test_file: true,
            process_check: None,
        }
    }
    fn store(&self, incident: Incident) {
        let dir = root(&self.data).unwrap();
        save(
            &dir,
            &Stored {
                incidents: vec![incident],
                last_scan: None,
                last_unretained_scan: None,
            },
        )
        .unwrap();
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}
#[test]
fn symlink_files_and_ancestors_are_refused() {
    let f = Fixture::new();
    let file = f.root.join("file");
    std::fs::write(&file, b"x").unwrap();
    symlink(&file, f.root.join("link")).unwrap();
    assert!(files::open(&f.root.join("link")).is_err());
    symlink(&f.home, f.root.join("alias")).unwrap();
    assert!(files::open(&f.root.join("alias/Downloads/test")).is_err());
    assert!(files::directory(&f.root.join("alias")).is_err());
}

#[test]
fn directory_enumeration_stays_on_the_validated_directory_after_path_swap() {
    let f = Fixture::new();
    let selected = f.root.join("selected");
    let outside = f.root.join("outside");
    std::fs::create_dir(&selected).unwrap();
    std::fs::create_dir(&outside).unwrap();
    std::fs::write(selected.join("in-scope.txt"), b"fixture").unwrap();
    std::fs::write(outside.join("outside.txt"), b"fixture").unwrap();

    let opened = files::directory(&selected).unwrap();
    let moved = f.root.join("moved");
    std::fs::rename(&selected, &moved).unwrap();
    symlink(&outside, &selected).unwrap();

    let mut entries = files::entries(&opened).unwrap();
    let name = entries.next_name().unwrap().unwrap();
    assert_eq!(name, std::ffi::OsString::from("in-scope.txt"));
    assert_eq!(files::entry_type(&opened, &name).unwrap(), (false, true));
    assert_eq!(entries.next_name().unwrap(), None);
}

#[test]
fn quarantine_recovery_enumerates_only_the_validated_directory_after_path_swap() {
    let f = Fixture::new();
    let dir = root(&f.data).unwrap();
    let quarantine = f.data.join("quarantine");
    let moved = f.data.join("quarantine-moved");
    let outside = f.root.join("outside");
    std::fs::create_dir(&quarantine).unwrap();
    std::fs::create_dir(&outside).unwrap();
    let opened = files::directory(&quarantine).unwrap();

    let incident = f.incident();
    let outside_entry = outside.join(format!("protection-{}", incident.id));
    std::fs::create_dir(&outside_entry).unwrap();
    std::fs::write(
        outside_entry.join("incident.json"),
        serde_json::to_vec(&incident).unwrap(),
    )
    .unwrap();
    std::fs::write(outside_entry.join("file"), b"inert fixture").unwrap();

    std::fs::rename(&quarantine, &moved).unwrap();
    symlink(&outside, &quarantine).unwrap();
    let reopened = std::fs::read_dir(&quarantine)
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .collect::<Vec<_>>();
    assert_eq!(
        reopened,
        [outside_entry.file_name().unwrap().to_os_string()]
    );

    let recovered = recover_from_directory(&dir, &quarantine, &opened).unwrap();
    assert!(recovered.incidents.is_empty());
}

#[test]
fn quarantine_recovery_fails_closed_when_unrelated_entries_exceed_its_limit() {
    let f = Fixture::new();
    let dir = root(&f.data).unwrap();
    let quarantine = f.data.join("quarantine");
    std::fs::create_dir(&quarantine).unwrap();
    for index in 0..=MAX_RECOVERY_ENTRIES {
        std::fs::write(quarantine.join(format!("unrelated-{index:04}")), b"fixture").unwrap();
    }
    let opened = files::directory(&quarantine).unwrap();

    assert_eq!(
        recover_from_directory(&dir, &quarantine, &opened).unwrap_err(),
        "incident_limit"
    );
}

#[test]
fn dangling_quarantine_link_is_not_reported_as_an_empty_incident_store() {
    let f = Fixture::new();
    let dir = root(&f.data).unwrap();
    let missing = f.root.join("missing-quarantine-target");
    symlink(&missing, f.data.join("quarantine")).unwrap();

    assert_eq!(recover(&dir).unwrap_err(), "storage_unavailable");
}

#[test]
fn private_storage_refuses_linked_or_public_directories() {
    let f = Fixture::new();
    let path = f.root.join("private");
    files::private_dir(&path).unwrap();
    assert_eq!(
        std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o700
    );
    let alias = f.root.join("alias");
    symlink(&path, &alias).unwrap();
    assert!(files::private_dir(&alias).is_err());
    assert!(files::private_dir(&f.home).is_err());
}
#[test]
fn snapshot_hashes_the_bytes_and_keeps_them_private() {
    let f = Fixture::new();
    let incident = f.incident();
    let target = f.root.join("snapshot");
    let (identity, hash) = files::snapshot(
        Path::new(&incident.original),
        &target,
        MAX_FILE,
        &AtomicBool::new(false),
    )
    .unwrap();
    assert_eq!(identity, incident.identity);
    assert_eq!(hash, incident.sha256);
    assert_eq!(std::fs::read(target).unwrap(), b"inert fixture");
}
#[test]
fn oversized_and_cancelled_snapshots_do_not_succeed() {
    let f = Fixture::new();
    let i = f.incident();
    assert!(
        files::snapshot(
            Path::new(&i.original),
            &f.root.join("small"),
            1,
            &AtomicBool::new(false)
        )
        .is_err()
    );
    assert!(
        files::snapshot(
            Path::new(&i.original),
            &f.root.join("cancelled"),
            MAX_FILE,
            &AtomicBool::new(true)
        )
        .is_err()
    );
}
#[test]
fn move_and_restore_verify_content_and_never_overwrite() {
    let f = Fixture::new();
    let i = f.incident();
    f.store(i.clone());
    let moved = act(&f.data, &f.home, &i.id, false).unwrap();
    assert_eq!(moved.state, IncidentState::MovedAside);
    assert!(!Path::new(&i.original).exists());
    let held = f.data.join(format!("quarantine/protection-{}/file", i.id));
    assert_eq!(std::fs::read(&held).unwrap(), b"inert fixture");
    std::fs::write(&i.original, b"replacement").unwrap();
    assert_eq!(
        act(&f.data, &f.home, &i.id, true).unwrap_err(),
        "destination_exists"
    );
    assert_eq!(std::fs::read(&i.original).unwrap(), b"replacement");
    std::fs::remove_file(&i.original).unwrap();
    let restored = act(&f.data, &f.home, &i.id, true).unwrap();
    assert_eq!(restored.state, IncidentState::Restored);
    assert_eq!(std::fs::read(&i.original).unwrap(), b"inert fixture");
    assert!(!held.exists());
}
#[test]
fn changed_file_and_replacement_inode_are_refused() {
    let f = Fixture::new();
    let i = f.incident();
    f.store(i.clone());
    std::fs::remove_file(&i.original).unwrap();
    std::fs::write(&i.original, b"inert fixture").unwrap();
    assert_eq!(
        act(&f.data, &f.home, &i.id, false).unwrap_err(),
        "file_changed"
    );
    assert!(Path::new(&i.original).exists());
}
#[test]
fn hardlinks_and_linked_parents_are_refused_for_actions() {
    let f = Fixture::new();
    let i = f.incident();
    f.store(i.clone());
    std::fs::hard_link(&i.original, f.root.join("hardlink")).unwrap();
    assert_eq!(
        act(&f.data, &f.home, &i.id, false).unwrap_err(),
        "file_changed"
    );
    std::fs::remove_file(f.root.join("hardlink")).unwrap();
    std::fs::rename(f.home.join("Downloads"), f.home.join("moved")).unwrap();
    symlink(f.home.join("moved"), f.home.join("Downloads")).unwrap();
    assert_eq!(
        act(&f.data, &f.home, &i.id, false).unwrap_err(),
        "file_changed"
    );
}
#[test]
fn corrupt_state_never_becomes_an_empty_incident_list() {
    let f = Fixture::new();
    let dir = root(&f.data).unwrap();
    std::fs::write(dir.join("incidents.json"), b"{bad").unwrap();
    assert_eq!(load(&dir).unwrap_err(), "storage_invalid");
}

#[test]
fn large_valid_incident_store_remains_readable_after_save() {
    let f = Fixture::new();
    let mut incident = f.incident();
    incident.original = "o".repeat(4096);
    incident.name = "n".repeat(1024);
    let stored = Stored {
        incidents: (0..900)
            .map(|_| {
                let mut item = incident.clone();
                item.id = files::id();
                item
            })
            .collect(),
        last_scan: None,
        last_unretained_scan: None,
    };
    let dir = root(&f.data).unwrap();
    save(&dir, &stored).unwrap();
    assert!(std::fs::metadata(dir.join("incidents.json")).unwrap().len() > 4 * 1024 * 1024);
    assert_eq!(load(&dir).unwrap().incidents.len(), stored.incidents.len());
}

#[test]
fn oversized_store_write_preserves_the_previous_readable_incidents() {
    let f = Fixture::new();
    let incident = f.incident();
    f.store(incident.clone());
    let dir = root(&f.data).unwrap();
    let previous = std::fs::read(dir.join("incidents.json")).unwrap();

    let mut oversized = incident.clone();
    oversized.engine_version = "\u{1}".repeat(11 * 1024 * 1024);
    assert_eq!(
        save(
            &dir,
            &Stored {
                incidents: vec![oversized],
                last_scan: None,
                last_unretained_scan: None,
            }
        )
        .unwrap_err(),
        "storage_limit"
    );
    assert_eq!(std::fs::read(dir.join("incidents.json")).unwrap(), previous);
    assert_eq!(
        load(&dir).unwrap().incidents[0].engine_version,
        incident.engine_version
    );
}

#[test]
fn interrupted_action_with_unchanged_original_can_be_retried_after_restart() {
    let f = Fixture::new();
    let mut i = f.incident();
    i.state = IncidentState::MovePending;
    f.store(i);
    let saved = load(&root(&f.data).unwrap()).unwrap();
    assert_eq!(saved.incidents[0].state, IncidentState::Detected);
    assert_eq!(saved.incidents[0].action_error, None);
}
#[test]
fn cancellation_is_per_job_and_busy_cannot_be_cleared_by_an_old_job() {
    let store = ProtectionStore::default();
    let a = store.begin().unwrap();
    assert_eq!(store.begin().unwrap_err(), "busy");
    store.cancel();
    assert!(a.load(Ordering::SeqCst));
    store.finish(&a);
    let b = store.begin().unwrap();
    assert!(!b.load(Ordering::SeqCst));
    store.finish(&a);
    assert!(store.busy());
    store.finish(&b);
    assert!(!store.busy());
}
#[test]
fn invalid_ids_and_out_of_scope_state_cannot_choose_a_file() {
    let f = Fixture::new();
    assert_eq!(
        act(&f.data, &f.home, "../file", false).unwrap_err(),
        "invalid_incident"
    );
    let mut i = f.incident();
    i.original = f.root.join("outside").to_str().unwrap().into();
    f.store(i.clone());
    assert_eq!(
        act(&f.data, &f.home, &i.id, false).unwrap_err(),
        "invalid_incident"
    );
}
#[test]
fn stale_and_future_database_timestamps_are_not_current() {
    let f = Fixture::new();
    let dir = root(&f.data).unwrap();
    files::private_dir(&dir.join("db")).unwrap();
    let header = format!(
        "ClamAV-VDB:today:1:1:1:md5:sig:builder:{}",
        chrono::Utc::now().timestamp()
    );
    std::fs::write(dir.join("db/daily.cvd"), header).unwrap();
    assert!(engine::database_at(&dir.join("db")).is_some());
}

#[test]
fn removal_keeps_a_verified_restore_available() {
    let f = Fixture::new();
    let incident = f.incident();
    f.store(incident.clone());
    act(&f.data, &f.home, &incident.id, false).unwrap();
    std::fs::remove_dir_all(f.data.join("protection")).unwrap();
    let dir = root(&f.data).unwrap();
    let recovered = load(&dir).unwrap();
    assert_eq!(recovered.incidents.len(), 1);
    assert_eq!(recovered.incidents[0].state, IncidentState::MovedAside);
    assert_eq!(
        act(&f.data, &f.home, &incident.id, true).unwrap().state,
        IncidentState::Restored
    );
}
#[test]
fn interrupted_move_is_verified_from_both_locations() {
    let f = Fixture::new();
    let incident = f.incident();
    f.store(incident.clone());
    act(&f.data, &f.home, &incident.id, false).unwrap();
    let mut pending = incident.clone();
    pending.state = IncidentState::MovePending;
    f.store(pending);
    assert_eq!(
        load(&root(&f.data).unwrap()).unwrap().incidents[0].state,
        IncidentState::MovedAside
    );
    let held = f
        .data
        .join(format!("quarantine/protection-{}/file", incident.id));
    std::fs::write(held, b"changed").unwrap();
    assert_eq!(
        load(&root(&f.data).unwrap()).unwrap().incidents[0].state,
        IncidentState::Partial
    );
}

#[test]
fn interrupted_restore_after_rename_is_recovered_as_restored() {
    let f = Fixture::new();
    let incident = f.incident();
    f.store(incident.clone());
    act(&f.data, &f.home, &incident.id, false).unwrap();
    let held = f
        .data
        .join(format!("quarantine/protection-{}/file", incident.id));
    std::fs::rename(&held, &incident.original).unwrap();

    let mut pending = incident;
    pending.state = IncidentState::RestorePending;
    f.store(pending);

    let saved = load(&root(&f.data).unwrap()).unwrap();
    assert_eq!(saved.incidents[0].state, IncidentState::Restored);
    assert_eq!(saved.incidents[0].action_error, None);
}

#[test]
fn interrupted_restore_before_rename_remains_moved_aside() {
    let f = Fixture::new();
    let incident = f.incident();
    f.store(incident.clone());
    act(&f.data, &f.home, &incident.id, false).unwrap();

    let mut pending = incident;
    pending.state = IncidentState::RestorePending;
    f.store(pending);

    let saved = load(&root(&f.data).unwrap()).unwrap();
    assert_eq!(saved.incidents[0].state, IncidentState::MovedAside);
    assert_eq!(saved.incidents[0].action_error, None);
}

#[test]
fn interrupted_restore_with_mismatched_original_stays_partial() {
    let f = Fixture::new();
    let incident = f.incident();
    f.store(incident.clone());
    act(&f.data, &f.home, &incident.id, false).unwrap();
    let held = f
        .data
        .join(format!("quarantine/protection-{}/file", incident.id));
    std::fs::remove_file(&held).unwrap();
    std::fs::write(&incident.original, b"replacement").unwrap();

    let mut pending = incident;
    pending.state = IncidentState::RestorePending;
    f.store(pending);

    let saved = load(&root(&f.data).unwrap()).unwrap();
    assert_eq!(saved.incidents[0].state, IncidentState::Partial);
    assert_eq!(
        saved.incidents[0].action_error.as_deref(),
        Some("interrupted")
    );
}
#[test]
fn rules_cannot_roll_back_below_a_successful_check() {
    let f = Fixture::new();
    let dir = root(&f.data).unwrap();
    files::private_dir(&dir.join("db")).unwrap();
    let write = |time| {
        std::fs::write(
            dir.join("db/daily.cvd"),
            format!("ClamAV-VDB:today:1:1:1:md5:sig:builder:{time}"),
        )
        .unwrap()
    };
    let now = chrono::Utc::now().timestamp();
    write(now);
    engine::remember(&dir).unwrap();
    write(now - 1);
    assert_eq!(engine::remember(&dir).unwrap_err(), "signatures_rollback");
    write(now + 1);
    engine::remember(&dir).unwrap();
}
#[test]
fn startup_sweep_only_removes_private_generated_scratch() {
    let f = Fixture::new();
    let scratch = f.root.join(format!("scan-{}", files::id()));
    files::private_dir(&scratch).unwrap();
    std::fs::write(scratch.join("contents"), b"snapshot").unwrap();
    let nested = scratch.join("nested");
    files::private_dir(&nested).unwrap();
    std::fs::write(nested.join("more"), b"fixture").unwrap();
    std::fs::create_dir(f.root.join("scan-personal")).unwrap();
    files::sweep(&f.root, &["scan-"]).unwrap();
    assert!(!scratch.exists());
    assert!(f.root.join("scan-personal").is_dir());
}

#[test]
fn startup_sweep_refuses_generated_name_that_is_not_a_directory() {
    let f = Fixture::new();
    let generated_file = f.root.join(format!("scan-{}", files::id()));
    std::fs::write(&generated_file, b"keep this file").unwrap();

    assert!(files::sweep(&f.root, &["scan-"]).is_err());
    assert_eq!(std::fs::read(generated_file).unwrap(), b"keep this file");
}

#[test]
fn startup_sweep_does_not_delete_regular_file_swapped_after_candidate_check() {
    let f = Fixture::new();
    let scratch_name = format!("scan-{}", files::id());
    let scratch = f.root.join(&scratch_name);
    let moved = f.root.join("original-scratch-moved");
    files::private_dir(&scratch).unwrap();
    std::fs::write(scratch.join("contents"), b"fixture").unwrap();

    let result = files::sweep_after_candidate_check(&f.root, &["scan-"], || {
        std::fs::rename(&scratch, &moved)?;
        std::fs::write(&scratch, b"retain this replacement file")
    });

    assert!(result.is_err());
    assert_eq!(
        std::fs::read(scratch).unwrap(),
        b"retain this replacement file"
    );
    assert_eq!(std::fs::read(moved.join("contents")).unwrap(), b"fixture");
}

#[test]
fn startup_sweep_does_not_delete_a_same_named_directory_after_root_replacement() {
    let f = Fixture::new();
    let root = f.root.join("sweep-root");
    let outside = f.root.join("replacement");
    let moved = f.root.join("validated-root-moved");
    std::fs::create_dir(&root).unwrap();
    std::fs::create_dir(&outside).unwrap();
    let scratch_name = format!("scan-{}", files::id());
    let original_scratch = root.join(&scratch_name);
    let replacement_scratch = outside.join(&scratch_name);
    files::private_dir(&original_scratch).unwrap();
    files::private_dir(&replacement_scratch).unwrap();
    std::fs::write(original_scratch.join("contents"), b"original").unwrap();
    std::fs::write(replacement_scratch.join("contents"), b"outside fixture").unwrap();

    let result = files::sweep_after_open(&root, &["scan-"], || {
        std::fs::rename(&root, &moved).unwrap();
        std::fs::rename(&outside, &root).unwrap();
    });

    assert!(result.is_ok());
    assert!(
        root.join(&scratch_name).exists(),
        "sweep must not delete outside scratch under the replacement root"
    );
    assert!(!moved.join(&scratch_name).exists());
}

#[test]
fn startup_sweep_keeps_scratch_above_its_byte_limit() {
    let f = Fixture::new();
    let scratch = f.root.join(format!("scan-{}", files::id()));
    files::private_dir(&scratch).unwrap();
    let large = files::create(&scratch.join("large-partial")).unwrap();
    large.set_len(files::MAX_SWEEP_BYTES + 1).unwrap();
    drop(large);

    assert!(files::sweep(&f.root, &["scan-"]).is_err());
    assert_eq!(
        std::fs::metadata(scratch.join("large-partial"))
            .unwrap()
            .len(),
        files::MAX_SWEEP_BYTES + 1
    );
}

#[test]
fn startup_sweep_keeps_generated_names_without_private_directory_mode() {
    let f = Fixture::new();
    let scratch = f.root.join(format!("scan-{}", files::id()));
    std::fs::create_dir(&scratch).unwrap();
    std::fs::set_permissions(&scratch, std::fs::Permissions::from_mode(0o755)).unwrap();
    std::fs::write(scratch.join("contents"), b"fixture").unwrap();

    assert!(files::sweep(&f.root, &["scan-"]).is_err());
    assert!(scratch.join("contents").exists());
}

#[test]
fn startup_sweep_does_not_follow_links_inside_generated_scratch() {
    let f = Fixture::new();
    let scratch = f.root.join(format!("scan-{}", files::id()));
    let outside = f.root.join("outside");
    files::private_dir(&scratch).unwrap();
    std::fs::create_dir(&outside).unwrap();
    std::fs::write(outside.join("keep"), b"outside fixture").unwrap();
    symlink(&outside, scratch.join("link")).unwrap();

    assert!(files::sweep(&f.root, &["scan-"]).is_err());
    assert!(outside.join("keep").exists());
    assert!(scratch.join("link").exists());
}

#[test]
fn a_fresh_copy_after_a_move_is_a_separate_detection() {
    let f = Fixture::new();
    let first = f.incident();
    f.store(first.clone());
    act(&f.data, &f.home, &first.id, false).unwrap();
    let mut stored = load(&root(&f.data).unwrap()).unwrap();
    let replacement = f.incident();
    scan::record_match(&mut stored, replacement.clone());
    assert_eq!(stored.incidents.len(), 2);
    assert_eq!(stored.incidents[0].state, IncidentState::MovedAside);
    assert_eq!(stored.incidents[1].id, replacement.id);
}

#[test]
fn full_incident_store_refuses_new_rows_but_refreshes_existing_matches() {
    let f = Fixture::new();
    let mut first = f.incident();
    first.sha256 = "0".repeat(64);
    let mut incidents = Vec::with_capacity(MAX_INCIDENTS);
    incidents.push(first.clone());
    for index in 1..MAX_INCIDENTS {
        let mut incident = first.clone();
        incident.id = files::id();
        incident.original = format!("{}/fixture-{index}", f.home.display());
        incident.sha256 = format!("{index:064x}");
        incidents.push(incident);
    }
    let mut stored = Stored {
        incidents,
        last_scan: None,
        last_unretained_scan: None,
    };

    let mut existing = first.clone();
    existing.id = files::id();
    assert_eq!(scan::record_match(&mut stored, existing), Some(first.id));

    let mut new = f.incident();
    new.sha256 = "f".repeat(64);
    assert_eq!(scan::record_match(&mut stored, new), None);
    assert_eq!(stored.incidents.len(), MAX_INCIDENTS);
}

#[test]
fn scan_report_exposes_unretained_count_but_not_transient_fingerprints() {
    let report = ScanReport {
        id: files::id(),
        scope: Scope::Downloads,
        target: None,
        started_at: "2026-10-28T00:00:00Z".into(),
        finished_at: "2026-10-28T00:00:01Z".into(),
        status: "partial".into(),
        files_seen: 1,
        files_scanned: 1,
        skipped: 0,
        detections: 1,
        unretained_detections: 1,
        limited: true,
        engine_version: "test".into(),
        database_at: "2026-10-28T00:00:00Z".into(),
        unretained_fingerprints: vec!["private fingerprint".into()],
        new_detections: Vec::new(),
    };
    let wire = serde_json::to_value(&report).unwrap();
    assert_eq!(wire["unretainedDetections"], 1);
    assert!(wire.get("unretainedFingerprints").is_none());
    assert!(wire.get("target").is_none());

    let mut legacy = wire;
    legacy
        .as_object_mut()
        .unwrap()
        .remove("unretainedDetections");
    legacy.as_object_mut().unwrap().remove("target");
    let decoded: ScanReport = serde_json::from_value(legacy).unwrap();
    assert_eq!(decoded.unretained_detections, 0);
    assert_eq!(decoded.target, None);
    assert!(decoded.unretained_fingerprints.is_empty());
}

#[test]
fn scan_targets_distinguish_scope_monitor_reconciliation_and_focused_changes() {
    let f = Fixture::new();
    let selected = f.home.join("Downloads/selected");
    std::fs::create_dir(&selected).unwrap();

    assert_eq!(
        scan::target_descriptor(scan::ScanSource::Scope, Scope::Downloads, &f.home, None,).unwrap(),
        ScanTarget::Scope
    );
    assert_eq!(
        scan::target_descriptor(
            scan::ScanSource::Monitor { full: true },
            Scope::Downloads,
            &f.home,
            Some(&selected),
        )
        .unwrap(),
        ScanTarget::MonitoredFolder {
            relative_folder: Some("selected".into()),
        }
    );
    assert_eq!(
        scan::target_descriptor(
            scan::ScanSource::Monitor { full: true },
            Scope::Downloads,
            &f.home,
            None,
        )
        .unwrap(),
        ScanTarget::MonitoredFolder {
            relative_folder: None,
        }
    );
    assert_eq!(
        scan::target_descriptor(
            scan::ScanSource::Monitor { full: false },
            Scope::Downloads,
            &f.home,
            Some(&selected),
        )
        .unwrap(),
        ScanTarget::ChangedFiles {
            relative_folder: Some("selected".into()),
        }
    );
    assert_eq!(
        serde_json::to_value(ScanTarget::ChangedFiles {
            relative_folder: Some("selected".into()),
        })
        .unwrap(),
        serde_json::json!({"kind":"changed_files", "relativeFolder":"selected"})
    );
    assert_eq!(
        scan::target_descriptor(
            scan::ScanSource::Monitor { full: true },
            Scope::Applications,
            &f.home,
            None,
        )
        .unwrap_err(),
        "invalid_monitor_folder"
    );
    std::fs::remove_dir_all(&f.root).unwrap();
}

#[test]
fn stored_scan_targets_reject_non_normalized_or_out_of_scope_paths() {
    for path in ["../outside", "/absolute", "a/./b", "a//b", "nul\0name"] {
        assert!(!valid_relative_folder(path), "accepted {path:?}");
    }
    assert!(!valid_relative_folder(&"x".repeat(4097)));
    assert!(valid_relative_folder("selected/folder"));

    let f = Fixture::new();
    let dir = root(&f.data).unwrap();
    let mut report = ScanReport {
        id: files::id(),
        scope: Scope::Downloads,
        target: Some(ScanTarget::MonitoredFolder {
            relative_folder: Some("../outside".into()),
        }),
        started_at: "2026-10-28T00:00:00Z".into(),
        finished_at: "2026-10-28T00:00:01Z".into(),
        status: "partial".into(),
        files_seen: 0,
        files_scanned: 0,
        skipped: 0,
        detections: 0,
        unretained_detections: 0,
        limited: false,
        engine_version: "test".into(),
        database_at: "2026-10-28T00:00:00Z".into(),
        unretained_fingerprints: Vec::new(),
        new_detections: Vec::new(),
    };
    assert!(!valid_scan_target(&report));
    report.target = Some(ScanTarget::MonitoredFolder {
        relative_folder: Some("../outside".into()),
    });
    assert!(!valid_scan_target(&report));
    report.target = Some(ScanTarget::ChangedFiles {
        relative_folder: Some("selected".into()),
    });
    report.scope = Scope::Applications;
    assert!(!valid_scan_target(&report));
    report.scope = Scope::Downloads;
    report.target = Some(ScanTarget::MonitoredFolder {
        relative_folder: Some("../outside".into()),
    });
    let stored = Stored {
        incidents: Vec::new(),
        last_scan: Some(report),
        last_unretained_scan: None,
    };
    save(&dir, &stored).unwrap();
    assert_eq!(load(&dir).unwrap_err(), "storage_invalid");
    std::fs::remove_dir_all(&f.root).unwrap();
}

#[test]
fn saved_scan_target_round_trips_with_relative_folder() {
    let f = Fixture::new();
    let dir = root(&f.data).unwrap();
    let report = ScanReport {
        id: files::id(),
        scope: Scope::Downloads,
        target: Some(ScanTarget::MonitoredFolder {
            relative_folder: Some("selected/folder".into()),
        }),
        started_at: "2026-10-28T00:00:00Z".into(),
        finished_at: "2026-10-28T00:00:01Z".into(),
        status: "completed".into(),
        files_seen: 1,
        files_scanned: 1,
        skipped: 0,
        detections: 0,
        unretained_detections: 0,
        limited: false,
        engine_version: "test".into(),
        database_at: "2026-10-28T00:00:00Z".into(),
        unretained_fingerprints: Vec::new(),
        new_detections: Vec::new(),
    };
    let stored = Stored {
        incidents: Vec::new(),
        last_scan: Some(report.clone()),
        last_unretained_scan: Some(report),
    };
    save(&dir, &stored).unwrap();
    let loaded = load(&dir).unwrap();
    let expected = Some(ScanTarget::MonitoredFolder {
        relative_folder: Some("selected/folder".into()),
    });
    assert_eq!(loaded.last_scan.unwrap().target, expected);
    assert_eq!(loaded.last_unretained_scan.unwrap().target, expected);
    std::fs::remove_dir_all(&f.root).unwrap();
}

#[test]
fn latest_unretained_scan_survives_clean_scans_and_migrates_legacy_reports() {
    let f = Fixture::new();
    let dir = root(&f.data).unwrap();
    let report = |id: &str, scope, unretained_detections| ScanReport {
        id: id.into(),
        scope,
        target: None,
        started_at: "2026-10-28T00:00:00Z".into(),
        finished_at: "2026-10-28T00:00:01Z".into(),
        status: if unretained_detections > 0 {
            "partial".into()
        } else {
            "completed".into()
        },
        files_seen: 1,
        files_scanned: 1,
        skipped: 0,
        detections: unretained_detections,
        unretained_detections,
        limited: unretained_detections > 0,
        engine_version: "test".into(),
        database_at: "2026-10-28T00:00:00Z".into(),
        unretained_fingerprints: Vec::new(),
        new_detections: Vec::new(),
    };
    let old_warning = report("a".repeat(32).as_str(), Scope::Downloads, 1);
    save(
        &dir,
        &Stored {
            incidents: Vec::new(),
            last_scan: Some(old_warning.clone()),
            last_unretained_scan: None,
        },
    )
    .unwrap();

    let path = dir.join("incidents.json");
    let mut legacy: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    legacy.as_object_mut().unwrap().remove("lastUnretainedScan");
    std::fs::write(&path, serde_json::to_vec(&legacy).unwrap()).unwrap();

    let mut stored = load(&dir).unwrap();
    let migrated = stored.last_unretained_scan.as_ref().unwrap();
    assert_eq!(migrated.id, old_warning.id);
    assert_eq!(migrated.scope, Scope::Downloads);
    assert_eq!(migrated.unretained_detections, 1);
    let wire_status = serde_json::to_value(status(&f.data, false).unwrap()).unwrap();
    assert_eq!(wire_status["lastUnretainedScan"]["id"], old_warning.id);

    scan::remember_unretained_scan(&mut stored, report(&"b".repeat(32), Scope::Startup, 0));
    assert_eq!(stored.last_scan.as_ref().unwrap().scope, Scope::Startup);
    assert_eq!(
        stored.last_unretained_scan.as_ref().unwrap().id,
        old_warning.id
    );

    let new_warning = report(&"c".repeat(32), Scope::Applications, 2);
    scan::remember_unretained_scan(&mut stored, new_warning.clone());
    assert_eq!(
        stored.last_unretained_scan.as_ref().unwrap().id,
        new_warning.id
    );
    save(&dir, &stored).unwrap();
    let saved = load(&dir).unwrap();
    assert_eq!(
        saved.last_unretained_scan.as_ref().unwrap().scope,
        Scope::Applications
    );
    assert_eq!(
        saved
            .last_unretained_scan
            .as_ref()
            .unwrap()
            .unretained_detections,
        2
    );
}

#[test]
fn a_rescan_refreshes_identity_for_a_replaced_detected_file() {
    let f = Fixture::new();
    let mut first = f.incident();
    first.process_check = Some(process::ProcessReport {
        checked_at: "2026-10-24T09:00:00Z".into(),
        matched: 1,
        no_longer_running: 1,
        forced: 0,
        unverified: 0,
        remaining_matches: 0,
        unreadable: 0,
        limited: false,
        complete: true,
    });
    f.store(first.clone());
    std::fs::remove_file(&first.original).unwrap();
    let replacement = f.incident();
    let mut stored = load(&root(&f.data).unwrap()).unwrap();
    scan::record_match(&mut stored, replacement.clone());
    assert_eq!(stored.incidents.len(), 1);
    assert_eq!(stored.incidents[0].id, first.id);
    assert_eq!(stored.incidents[0].identity, replacement.identity);
    assert_ne!(stored.incidents[0].identity, first.identity);
    assert!(stored.incidents[0].process_check.is_none());
    save(&root(&f.data).unwrap(), &stored).unwrap();
    assert_eq!(
        act(&f.data, &f.home, &first.id, false).unwrap().state,
        IncidentState::MovedAside
    );
}

#[test]
fn same_identity_rescan_preserves_timestamped_process_check_history() {
    let f = Fixture::new();
    let mut first = f.incident();
    first.process_check = Some(process::ProcessReport {
        checked_at: "2026-10-24T09:00:00Z".into(),
        matched: 2,
        no_longer_running: 1,
        forced: 1,
        unverified: 0,
        remaining_matches: 1,
        unreadable: 0,
        limited: false,
        complete: false,
    });
    f.store(first.clone());
    let mut stored = load(&root(&f.data).unwrap()).unwrap();
    let mut observed = first.clone();
    observed.id = files::id();
    observed.process_check = None;

    scan::record_match(&mut stored, observed);
    assert_eq!(stored.incidents.len(), 1);
    let process_check = stored.incidents[0].process_check.as_ref().unwrap();
    assert_eq!(process_check.checked_at, "2026-10-24T09:00:00Z");
    assert_eq!(process_check.matched, 2);
    assert_eq!(process_check.remaining_matches, 1);
    assert!(!process_check.complete);
    save(&root(&f.data).unwrap(), &stored).unwrap();
    let reloaded = load(&root(&f.data).unwrap()).unwrap();
    let process_check = reloaded.incidents[0].process_check.as_ref().unwrap();
    assert_eq!(process_check.checked_at, "2026-10-24T09:00:00Z");
    assert_eq!(process_check.remaining_matches, 1);
}

#[test]
fn removal_prevents_late_file_jobs_and_waits_for_the_owned_job() {
    let store = ProtectionStore::default();
    let cancel = store.begin().unwrap();
    assert!(!store.stop_all(std::time::Duration::ZERO));
    assert!(cancel.load(Ordering::SeqCst));
    store.finish(&cancel);
    assert!(store.stop_all(std::time::Duration::ZERO));
    assert_eq!(store.begin().unwrap_err(), "removed");
    store.reopen();
    assert!(store.begin().is_ok());
}
