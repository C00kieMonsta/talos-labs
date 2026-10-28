//! Native response tests use disposable executables, never installed applications.
#![cfg(target_os = "macos")]
#![allow(clippy::unwrap_used)]
use std::io::Read;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::AtomicBool;
use talos_desktop_lib::protection::{
    self, Incident, IncidentState, Scope, Stored, files, process::ProcessPlans,
};

struct Program(Child);
impl Drop for Program {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
struct Fixture {
    home: PathBuf,
    data: PathBuf,
    incident: Incident,
}
impl Fixture {
    fn new(source: &str) -> Self {
        let home = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("talos-response-{}", files::id()));
        files::private_dir(&home).unwrap();
        files::private_dir(&home.join("Downloads")).unwrap();
        let data = home.join("data");
        files::private_dir(&data).unwrap();
        let path = home.join("Downloads/inert-program");
        // A byte copy excludes Apple's compressed-file attributes and platform
        // signature cache. Re-sign before taking the fixture's detection identity.
        let mut output = files::create(&path).unwrap();
        std::io::copy(&mut std::fs::File::open(source).unwrap(), &mut output).unwrap();
        use std::os::unix::fs::PermissionsExt;
        output
            .set_permissions(std::fs::Permissions::from_mode(0o700))
            .unwrap();
        let signing = Command::new("/usr/bin/codesign")
            .args(["--force", "--sign", "-"])
            .arg(&path)
            .output()
            .unwrap();
        assert!(
            signing.status.success(),
            "{}",
            String::from_utf8_lossy(&signing.stderr)
        );
        let mut file = files::open(&path).unwrap();
        let incident = Incident {
            id: files::id(),
            original: path.to_str().unwrap().into(),
            name: "inert-program".into(),
            sha256: files::digest(&mut file, protection::MAX_FILE).unwrap().0,
            identity: files::Identity::of(&file.metadata().unwrap()),
            signature: "QA.Inert".into(),
            detected_at: "2026-10-23T00:00:00Z".into(),
            engine_version: "QA".into(),
            database_at: "2026-10-23T00:00:00Z".into(),
            scope: Scope::Downloads,
            state: IncidentState::Detected,
            action_error: None,
            test_file: true,
            process_check: None,
        };
        protection::save(
            &protection::root(&data).unwrap(),
            &Stored {
                incidents: vec![incident.clone()],
                last_scan: None,
                last_unretained_scan: None,
            },
        )
        .unwrap();
        Self {
            home,
            data,
            incident,
        }
    }
    fn preview(&self, plans: &ProcessPlans) -> protection::process::ProcessPreview {
        let start = std::time::Instant::now();
        loop {
            let preview = plans
                .preview(&self.data, &self.home, &self.incident.id)
                .unwrap();
            if preview.matched == 1 {
                return preview;
            }
            assert!(start.elapsed() < std::time::Duration::from_secs(3));
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.home);
    }
}

#[test]
fn a_confirmed_program_ignoring_term_is_force_stopped() {
    let f = Fixture::new("/bin/bash");
    let mut child = Program(
        Command::new(&f.incident.original)
            .args(["-c", "trap '' TERM; printf ready; read hold"])
            .env_clear()
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let mut ready = [0u8; 5];
    child
        .0
        .stdout
        .as_mut()
        .unwrap()
        .read_exact(&mut ready)
        .unwrap();
    assert_eq!(&ready, b"ready");
    let plans = ProcessPlans::default();
    let preview = f.preview(&plans);
    let report = plans
        .stop(&f.data, &f.home, &preview.plan_id, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(report.forced, 1);
    assert_eq!(report.no_longer_running, 1);
    assert_eq!(report.remaining_matches, 0);
    assert!(child.0.try_wait().unwrap().is_some());
}

#[test]
fn a_respawn_is_reported_and_left_for_a_new_confirmation() {
    let f = Fixture::new("/bin/sleep");
    let mut original = Program(
        Command::new(&f.incident.original)
            .arg("30")
            .spawn()
            .unwrap(),
    );
    let plans = ProcessPlans::default();
    let preview = f.preview(&plans);
    let path = f.incident.original.clone();
    let worker = std::thread::spawn(move || {
        original.0.wait().unwrap();
        Program(Command::new(path).arg("30").spawn().unwrap())
    });
    let report = plans
        .stop(&f.data, &f.home, &preview.plan_id, &AtomicBool::new(false))
        .unwrap();
    let mut replacement = worker.join().unwrap();
    assert_eq!(report.no_longer_running, 1);
    assert_eq!(report.remaining_matches, 1);
    assert!(!report.complete);
    assert!(replacement.0.try_wait().unwrap().is_none());
}
