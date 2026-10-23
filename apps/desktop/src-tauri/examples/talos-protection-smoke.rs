//! Opt-in file-check QA. Uses an existing official database and only throwaway files.
//! cargo run --example talos-protection-smoke -- --run /path/to/database
use notify::{RecursiveMode, Watcher};
use std::sync::atomic::AtomicBool;
use talos_desktop_lib::protection::{self, IncidentState, Scope};
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    if args.len() != 2 || args.first().map(String::as_str) != Some("--run") {
        return Err("usage: talos-protection-smoke --run /path/to/official/database".into());
    }
    let database = std::path::PathBuf::from(args.get(1).ok_or("missing database")?);
    let scratch = std::env::temp_dir()
        .canonicalize()?
        .join(format!("talos-file-smoke-{}", protection::files::id()));
    std::fs::create_dir(&scratch)?;
    let result = (|| -> Result<(), Box<dyn std::error::Error>> {
        let data = scratch.join("data");
        std::fs::create_dir(&data)?;
        let home = scratch.join("home");
        std::fs::create_dir_all(home.join("Downloads"))?;
        let root = protection::root(&data)?;
        protection::files::private_dir(&root.join("db"))?;
        for name in ["main.cvd", "daily.cvd", "daily.cld", "bytecode.cvd"] {
            if database.join(name).is_file() {
                std::fs::copy(database.join(name), root.join("db").join(name))?;
            }
        }
        let (sender, receiver) = std::sync::mpsc::sync_channel(1);
        let mut watcher =
            notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
                if event.is_ok() {
                    let _ = sender.try_send(());
                }
            })?;
        watcher.watch(&home.join("Downloads"), RecursiveMode::Recursive)?;
        let event_started = std::time::Instant::now();
        let file = home.join("Downloads/eicar-test.txt");
        // EICAR is an inert standard antivirus test string, not malware.
        std::fs::write(
            &file,
            b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*",
        )?;
        std::fs::write(
            home.join("Downloads/ordinary.txt"),
            b"A harmless test document.",
        )?;
        let large = std::fs::File::create(home.join("Downloads/large.bin"))?;
        large.set_len(protection::MAX_FILE + 1)?;
        #[cfg(unix)]
        std::os::unix::fs::symlink(&file, home.join("Downloads/link"))?;
        receiver.recv_timeout(std::time::Duration::from_secs(10))?;
        let event_ms = event_started.elapsed().as_millis();
        let report = protection::scan(&data, &home, Scope::Downloads, &AtomicBool::new(false))?;
        println!("{}", serde_json::to_string_pretty(&report)?);
        println!(
            "File event arrived in {event_ms} ms. Event-to-persisted-verdict: {} ms.",
            event_started.elapsed().as_millis()
        );
        let state = protection::load(&root)?;
        if report.detections != 1
            || report.status != "partial"
            || state.incidents.len() != 1
            || !state.incidents.first().is_some_and(|x| x.test_file)
        {
            return Err("EICAR/coverage assertion failed".into());
        }
        let id = state
            .incidents
            .first()
            .ok_or("missing detection")?
            .id
            .clone();
        let action_started = std::time::Instant::now();
        let moved = protection::act(&data, &home, &id, false)?;
        if moved.state != IncidentState::MovedAside || file.exists() {
            return Err("move verification failed".into());
        }
        println!(
            "Verified move: {} ms after requested action.",
            action_started.elapsed().as_millis()
        );
        let restored = protection::act(&data, &home, &id, true)?;
        if restored.state != IncidentState::Restored || !file.is_file() {
            return Err("restore verification failed".into());
        }
        println!(
            "Official ClamAV detection, incomplete coverage, persistent incident, verified move and restore passed. Only throwaway files were used."
        );
        Ok(())
    })();
    std::fs::remove_dir_all(&scratch)?;
    result
}
