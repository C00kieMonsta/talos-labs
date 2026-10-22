//! Opt-in native QA for TL-MAC-025. Creates and removes only a throwaway login item.
//! Run: CARGO_TARGET_DIR=target-check cargo run --example talos-login-item-smoke -- --run

use std::error::Error;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use talos_desktop_lib::collect::macos::login_items;
use talos_desktop_lib::fix::plan::{PlanStore, Running};
use talos_desktop_lib::fix::{FixChoice, login_item, privileged, run};

type Result<T> = std::result::Result<T, Box<dyn Error>>;

fn script(source: &str) -> Result<()> {
    let result = privileged::run_user_with_stdin(
        &["/usr/bin/osascript".to_owned()],
        source,
        Duration::from_secs(15),
        &Running::default(),
    )
    .map_err(|e| format!("System Events: {e:?}"))?;
    if result.status != Some(0) {
        return Err("System Events refused the QA operation".into());
    }
    Ok(())
}

fn names() -> Result<Vec<String>> {
    let section = login_items::collect(&AtomicBool::new(false));
    let mut names = section
        .as_ok()
        .ok_or("Login Items is unavailable; grant Automation to the launching app and retry")?
        .names
        .clone();
    names.sort();
    Ok(names)
}

struct Cleanup {
    root: PathBuf,
    quoted_app: String,
    finished: bool,
}

impl Cleanup {
    fn finish(&mut self) -> Result<()> {
        // The path is inside our new private folder. Never delete an item by a user's name.
        let cleanup = format!(
            "tell application \"System Events\" to delete (every login item whose path is \"{}\")",
            self.quoted_app
        );
        script(&cleanup)?;
        std::fs::remove_dir_all(&self.root)?;
        self.finished = true;
        Ok(())
    }
}

impl Drop for Cleanup {
    fn drop(&mut self) {
        if !self.finished
            && let Err(error) = self.finish()
        {
            eprintln!(
                "QA cleanup failed: {error}. Its bundle is kept at {}",
                self.root.display()
            );
        }
    }
}

fn make_bundle(root: &Path, name: &str) -> Result<PathBuf> {
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};

    std::fs::DirBuilder::new().mode(0o700).create(root)?;
    let app = root.join(format!("{name}.app"));
    let contents = app.join("Contents");
    let bin = contents.join("MacOS");
    std::fs::create_dir_all(&bin)?;
    let executable = bin.join("qa-noop");
    std::fs::write(&executable, "#!/bin/sh\nexit 0\n")?;
    std::fs::set_permissions(&executable, std::fs::Permissions::from_mode(0o700))?;
    std::fs::write(
        contents.join("Info.plist"),
        format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<plist version=\"1.0\"><dict>\
             <key>CFBundleExecutable</key><string>qa-noop</string>\
             <key>CFBundleIdentifier</key><string>si.taloslabs.qa.login-item</string>\
             <key>CFBundleName</key><string>{name}</string>\
             <key>CFBundlePackageType</key><string>APPL</string>\
             </dict></plist>\n"
        ),
    )?;
    Ok(app)
}

fn main() -> Result<()> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    let pause = args == ["--run", "--pause"];
    if args != ["--run"] && !pause {
        return Err(
            "usage: talos-login-item-smoke --run [--pause] (creates a throwaway login item)".into(),
        );
    }
    let before = names()?;
    let name = format!("TalosLoginItemQA-{}", std::process::id());
    if before.contains(&name) {
        return Err("QA item already exists; nothing changed".into());
    }
    let root = std::env::temp_dir().join(&name);
    let app = make_bundle(&root, &name)?;
    let quoted_app = app
        .to_str()
        .and_then(login_item::quote)
        .ok_or("QA bundle path cannot be quoted")?;
    let mut cleanup = Cleanup {
        root,
        quoted_app,
        finished: false,
    };
    script(&format!(
        "tell application \"System Events\" to make new login item at end with properties {{path:\"{}\", hidden:true}}",
        cleanup.quoted_app
    ))?;
    let mut expected = before.clone();
    expected.push(name.clone());
    expected.sort();
    if names()? != expected {
        return Err("QA item was not the only added login item; aborting".into());
    }
    if pause {
        use std::io::Write;
        println!(
            "QA login item created. Open its finding in Talos, then press Enter here to apply and recheck."
        );
        std::io::stdout().flush()?;
        std::io::stdin().read_line(&mut String::new())?;
    }
    let plan = run::preview("TL-MAC-025", &FixChoice::LoginItem { name })
        .map_err(|e| format!("preview: {e:?}"))?;
    let store = PlanStore::default();
    let wire = store.insert(plan);
    let (stored, running): (_, Arc<Running>) = store
        .start(&wire.plan_id)
        .map_err(|e| format!("start: {e:?}"))?;
    let plan = stored.into_single().map_err(|e| format!("plan: {e:?}"))?;
    let result = run::apply(&plan, &running, None, &|_| {});
    store.finish(&wire.plan_id);
    let outcome = result.map_err(|e| format!("apply: {e:?}"))?;
    if let Some((error, _)) = outcome.failure() {
        return Err(format!("apply failed: {error:?}").into());
    }
    if names()? != before {
        return Err("Recheck differs from the original login-item list".into());
    }
    cleanup.finish()?;
    println!(
        "TL-MAC-025: native preview, apply and collector recheck passed. Original login items preserved."
    );
    Ok(())
}
