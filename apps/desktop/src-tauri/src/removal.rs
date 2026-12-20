//! "Remove Talos from this Mac" (Settings, Privacy): the watch stops, then the login item, the
//! Claude sign-in, the Keychain items, the app's own folders and the window's stored data go.
//! A quarantine folder that holds anything stays where it is. No path comes from the webview.

use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::ai::chatgpt_oauth;
use crate::ai::claude_code::Dirs;
use crate::ai::provider::{ProviderState, Providers};
use crate::secret;

/// The folder under app data where earlier builds moved 024's plists aside; it is kept when it holds anything.
const QUARANTINE: &str = "quarantine";

/// Set by `remove_talos_data`; from then on `commands::app_data_dir` refuses, so nothing writes the folder again.
static REMOVED: AtomicBool = AtomicBool::new(false);

pub fn removed() -> bool {
    REMOVED.load(Ordering::SeqCst)
}

pub fn set_removed(value: bool) {
    REMOVED.store(value, Ordering::SeqCst);
}

/// What the summary names. Closed words; the webview maps each to its own label.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Item {
    LoginItem,
    ClaudeSignIn,
    Keychain,
    AppData,
    Caches,
    Logs,
    WebviewData,
}

/// What `remove_talos_data` answers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemovalSummary {
    pub removed: Vec<Item>,
    pub failed: Vec<Item>,
    /// The quarantine folder left in place, home shown as `~`; None when nothing was moved aside.
    pub kept: Option<String>,
    /// The files that folder holds.
    pub kept_files: u32,
}

/// The Library folders an app folder may sit in, under the home folder.
pub const PARENTS: [&str; 3] = [
    "Library/Application Support",
    "Library/Caches",
    "Library/Logs",
];

/// The folders Tauri's path resolver gives the app. On macOS data, config and local data are one folder.
#[derive(Debug, Clone)]
pub struct Bases {
    pub home: PathBuf,
    pub identifier: String,
    pub data: PathBuf,
    pub config: PathBuf,
    pub local_data: PathBuf,
    pub cache: PathBuf,
    pub logs: PathBuf,
}

impl Bases {
    /// Read straight from the resolver, before the removed flag closes `commands::app_data_dir`.
    pub fn from_app(app: &AppHandle) -> Result<Bases, String> {
        let path = app.path();
        let text = |e: tauri::Error| e.to_string();
        Ok(Bases {
            home: path.home_dir().map_err(text)?,
            identifier: app.config().identifier.clone(),
            data: path.app_data_dir().map_err(text)?,
            config: path.app_config_dir().map_err(text)?,
            local_data: path.app_local_data_dir().map_err(text)?,
            cache: path.app_cache_dir().map_err(text)?,
            logs: path.app_log_dir().map_err(text)?,
        })
    }

    fn roots(&self) -> [(Item, &Path); 5] {
        [
            (Item::AppData, self.data.as_path()),
            (Item::AppData, self.config.as_path()),
            (Item::AppData, self.local_data.as_path()),
            (Item::Caches, self.cache.as_path()),
            (Item::Logs, self.logs.as_path()),
        ]
    }
}

/// Every Keychain item Talos writes under `secret::SERVICE`: the API key, the ChatGPT sign-in and the five items it replaced.
pub fn keychain_names() -> Vec<&'static str> {
    let mut names: Vec<&'static str> = secret::WEBVIEW_SECRET_NAMES.to_vec();
    names.extend(chatgpt_oauth::KEYCHAIN_NAMES);
    names.push(crate::email_review::SECRET_REFRESH);
    names.push(crate::ai::local_server::SECRET_NAME);
    names
}

/// The steps outside the folders. `Live` in the app, a fake in tests.
pub trait Effects {
    /// Turns the watch off in memory and waits for a running cycle; writes nothing.
    fn stop_watch(&self);
    fn remove_login_item(&self) -> Result<(), String>;
    /// None when Talos's Claude Code holds no sign-in.
    fn sign_out_claude(&self) -> Option<Result<(), String>>;
    fn delete_secret(&self, name: &str) -> Result<(), String>;
    fn clear_webview(&self) -> Result<(), String>;
}

fn identifier_ok(identifier: &str) -> bool {
    !identifier.is_empty()
        && identifier.len() <= 255
        && identifier != "."
        && identifier != ".."
        && identifier
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-' || b == b'_')
}

/// Absolute with no `.` or `..` part.
fn plain(path: &Path) -> bool {
    path.is_absolute()
        && path
            .components()
            .all(|c| matches!(c, Component::RootDir | Component::Normal(_)))
}

/// The guard: `root` is `<home>/<one of PARENTS>/<identifier>`, a real folder and not a link.
/// Returns the resolved path to delete, or None to refuse.
pub fn owned_root(root: &Path, home: &Path, identifier: &str) -> Option<PathBuf> {
    if !identifier_ok(identifier) || !plain(root) || !plain(home) {
        return None;
    }
    // The home folder itself sits at least two levels down, so `/` never qualifies.
    if home.components().count() < 3 {
        return None;
    }
    if !std::fs::symlink_metadata(root).is_ok_and(|m| m.is_dir()) {
        return None;
    }
    let real = root.canonicalize().ok()?;
    PARENTS
        .iter()
        .filter_map(|parent| home.join(parent).canonicalize().ok())
        .any(|parent| real == parent.join(identifier))
        .then_some(real)
}

/// How deep the count looks inside the quarantine; anything deeper counts as held.
const COUNT_DEPTH: u32 = 4;

/// Files and links under `path`, never following a link. A path that is not a real folder counts as one.
fn held_files(path: &Path, depth: u32) -> u32 {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return 0;
    };
    if !meta.is_dir() {
        return 1;
    }
    if depth == 0 {
        return 1;
    }
    let Ok(entries) = std::fs::read_dir(path) else {
        return 1;
    };
    entries
        .map(|entry| match entry {
            Ok(entry) => held_files(&entry.path(), depth - 1),
            Err(_) => 1,
        })
        .fold(0u32, u32::saturating_add)
}

/// A folder goes whole, a file or a link goes as itself; `remove_dir_all` never follows a link.
fn remove_entry(path: &Path) -> std::io::Result<()> {
    if std::fs::symlink_metadata(path)?.is_dir() {
        std::fs::remove_dir_all(path)
    } else {
        std::fs::remove_file(path)
    }
}

struct Cleared {
    ok: bool,
    kept_files: u32,
}

/// Empties `root` and removes it. A quarantine folder that holds a file stays, and `root` with it.
fn clear_root(root: &Path) -> Cleared {
    let Ok(entries) = std::fs::read_dir(root) else {
        return Cleared {
            ok: false,
            kept_files: 0,
        };
    };
    let mut ok = true;
    let mut kept_files = 0u32;
    for entry in entries {
        let Ok(entry) = entry else {
            ok = false;
            continue;
        };
        let path = entry.path();
        if entry.file_name() == QUARANTINE {
            let held = held_files(&path, COUNT_DEPTH);
            if held > 0 {
                kept_files = kept_files.saturating_add(held);
                continue;
            }
        }
        ok &= remove_entry(&path).is_ok();
    }
    if kept_files == 0 {
        ok &= std::fs::remove_dir(root).is_ok();
    }
    Cleared { ok, kept_files }
}

/// The path as the person reads it: the home folder as `~`.
pub fn shown(path: &Path, home: &Path) -> String {
    match path.strip_prefix(home) {
        Ok(rest) => format!("~/{}", rest.display()),
        Err(_) => path.display().to_string(),
    }
}

/// Each item once, in first-seen order; one failure marks the item failed.
#[derive(Default)]
struct Tally(Vec<(Item, bool)>);

impl Tally {
    fn note(&mut self, item: Item, ok: bool) {
        match self.0.iter_mut().find(|(seen, _)| *seen == item) {
            Some((_, was)) => *was &= ok,
            None => self.0.push((item, ok)),
        }
    }

    fn split(self) -> (Vec<Item>, Vec<Item>) {
        let removed = self.0.iter().filter(|(_, ok)| *ok).map(|(i, _)| *i);
        let failed = self.0.iter().filter(|(_, ok)| !*ok).map(|(i, _)| *i);
        (removed.collect(), failed.collect())
    }
}

/// The removal itself. The watch stops first; the Claude sign-out runs before its folder goes;
/// the window's data is cleared last. A folder that was never there is in neither list.
pub fn run(bases: &Bases, effects: &dyn Effects) -> RemovalSummary {
    effects.stop_watch();
    let mut tally = Tally::default();
    tally.note(Item::LoginItem, effects.remove_login_item().is_ok());
    if let Some(result) = effects.sign_out_claude() {
        tally.note(Item::ClaudeSignIn, result.is_ok());
    }
    // Every name is tried, so one failure does not leave the rest behind.
    let deleted: Vec<bool> = keychain_names()
        .into_iter()
        .map(|name| effects.delete_secret(name).is_ok())
        .collect();
    tally.note(Item::Keychain, deleted.iter().all(|ok| *ok));

    let mut seen: Vec<PathBuf> = Vec::new();
    let mut kept: Option<String> = None;
    let mut kept_files = 0u32;
    for (item, root) in bases.roots() {
        match std::fs::symlink_metadata(root) {
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => continue,
            _ => {}
        }
        let Some(real) = owned_root(root, &bases.home, &bases.identifier) else {
            tally.note(item, false);
            continue;
        };
        // Data, config and local data are one folder on macOS: it is cleared once.
        if seen.contains(&real) {
            continue;
        }
        seen.push(real.clone());
        let cleared = clear_root(&real);
        tally.note(item, cleared.ok);
        if cleared.kept_files > 0 {
            kept_files = kept_files.saturating_add(cleared.kept_files);
            kept.get_or_insert_with(|| shown(&root.join(QUARANTINE), &bases.home));
        }
    }
    tally.note(Item::WebviewData, effects.clear_webview().is_ok());
    let (removed, failed) = tally.split();
    RemovalSummary {
        removed,
        failed,
        kept,
        kept_files,
    }
}

/// How long the removal waits for a cancelled Claude explanation to end.
const STOP_WAIT: std::time::Duration = std::time::Duration::from_secs(5);

/// The app's effects: the watch, the login item plugin, Claude Code, the Keychain and WebKit.
pub struct Live {
    app: AppHandle,
    claude: Dirs,
}

impl Live {
    pub fn new(app: AppHandle, data: &Path) -> Live {
        Live {
            app,
            claude: Dirs::under(data),
        }
    }
}

impl Effects for Live {
    fn stop_watch(&self) {
        crate::watch::stop_for_removal(&self.app);
    }

    fn remove_login_item(&self) -> Result<(), String> {
        crate::watch::remove_login_item(&self.app)
    }

    /// `claude auth logout` under Talos's config folder, as Disconnect runs it; Claude Code keys
    /// its Keychain item to that folder.
    fn sign_out_claude(&self) -> Option<Result<(), String>> {
        let providers = self.app.try_state::<Providers>()?;
        let claude = Arc::clone(&providers.claude);
        providers.chatgpt.job.cancel();
        claude.job.cancel();
        // A running explanation's child writes the config folder; it ends before the folder goes.
        claude.stop_all(STOP_WAIT);
        if !self.claude.config.exists() {
            claude.end_chat_now();
            return None;
        }
        match claude.status(&self.claude, true).state {
            ProviderState::NotConnected | ProviderState::NotOffered => {
                claude.end_chat_now();
                None
            }
            _ => Some(claude.disconnect(&self.claude)),
        }
    }

    fn delete_secret(&self, name: &str) -> Result<(), String> {
        secret::delete(name)
    }

    /// WebKit's own clear: localStorage (settings, guided and watch memory), caches and cookies.
    fn clear_webview(&self) -> Result<(), String> {
        self.app
            .get_webview_window(crate::commands::guard::MAIN_LABEL)
            .ok_or_else(|| "no_window".to_owned())?
            .clear_all_browsing_data()
            .map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::os::unix::fs::symlink;
    use std::sync::atomic::AtomicU32;

    const ID: &str = "si.taloslabs.desktop";

    static COUNTER: AtomicU32 = AtomicU32::new(0);

    /// A fresh home folder under the temp dir, removed on drop.
    struct Home(PathBuf);

    impl Home {
        fn new(tag: &str) -> Home {
            let n = COUNTER.fetch_add(1, Ordering::SeqCst);
            let base = std::env::temp_dir()
                .canonicalize()
                .unwrap()
                .join(format!("talos-removal-{tag}-{}-{n}", std::process::id()));
            let _ = std::fs::remove_dir_all(&base);
            for parent in PARENTS {
                std::fs::create_dir_all(base.join(parent)).unwrap();
            }
            Home(base)
        }

        fn bases(&self) -> Bases {
            let support = self.0.join("Library/Application Support").join(ID);
            Bases {
                home: self.0.clone(),
                identifier: ID.to_owned(),
                data: support.clone(),
                config: support.clone(),
                local_data: support,
                cache: self.0.join("Library/Caches").join(ID),
                logs: self.0.join("Library/Logs").join(ID),
            }
        }

        fn write(&self, relative: &str, bytes: &[u8]) -> PathBuf {
            let path = self.0.join(relative);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, bytes).unwrap();
            path
        }
    }

    impl Drop for Home {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// Records every call in order; each step answers what the test set.
    #[derive(Default)]
    struct Fake {
        calls: RefCell<Vec<String>>,
        login_fails: bool,
        claude: Option<Result<(), String>>,
        secret_fails: Option<&'static str>,
        webview_fails: bool,
    }

    impl Fake {
        fn calls(&self) -> Vec<String> {
            self.calls.borrow().clone()
        }
        fn push(&self, call: impl Into<String>) {
            self.calls.borrow_mut().push(call.into());
        }
    }

    impl Effects for Fake {
        fn stop_watch(&self) {
            self.push("stop_watch");
        }
        fn remove_login_item(&self) -> Result<(), String> {
            self.push("login_item");
            if self.login_fails {
                Err("io".to_owned())
            } else {
                Ok(())
            }
        }
        fn sign_out_claude(&self) -> Option<Result<(), String>> {
            self.push("claude");
            self.claude.clone()
        }
        fn delete_secret(&self, name: &str) -> Result<(), String> {
            self.push(format!("secret:{name}"));
            if self.secret_fails == Some(name) {
                Err("keychain".to_owned())
            } else {
                Ok(())
            }
        }
        fn clear_webview(&self) -> Result<(), String> {
            self.push("webview");
            if self.webview_fails {
                Err("no_window".to_owned())
            } else {
                Ok(())
            }
        }
    }

    /// The files a used Talos leaves in its data folder.
    fn seed_data(home: &Home) {
        let data = "Library/Application Support/si.taloslabs.desktop";
        for name in [
            "journal.jsonl",
            "license.key",
            "last-report.json",
            "last-brief.json",
            "daily.json",
            "watch.json",
            "watch-settings.json",
            "chatgpt.json",
        ] {
            home.write(&format!("{data}/{name}"), b"{}");
        }
        home.write(
            &format!("{data}/claude-code/config/.credentials.json"),
            b"x",
        );
        home.write(&format!("{data}/claude-code/versions/2.1.287"), b"bin");
        home.write(&format!("{data}/claude-code/installed.json"), b"{}");
        std::fs::create_dir_all(home.0.join(data).join("quarantine")).unwrap();
        home.write(
            "Library/Caches/si.taloslabs.desktop/WebKit/NetworkCache/x",
            b"x",
        );
        home.write("Library/Logs/si.taloslabs.desktop/talos.log", b"x");
    }

    #[test]
    fn the_keychain_list_includes_gmail_refresh_token() {
        assert_eq!(
            keychain_names(),
            [
                "anthropic_api_key",
                "chatgpt_sign_in",
                "chatgpt_access_token",
                "chatgpt_refresh_token",
                "chatgpt_client_id",
                "chatgpt_scope",
                "chatgpt_token_expires_at",
                "gmail_refresh_token",
                "local_server_api_key",
            ]
        );
    }

    #[test]
    fn everything_goes_in_order_and_an_empty_quarantine_goes_with_the_folder() {
        let home = Home::new("all");
        seed_data(&home);
        let fake = Fake {
            claude: Some(Ok(())),
            ..Fake::default()
        };
        let summary = run(&home.bases(), &fake);
        let mut expected = vec![
            "stop_watch".to_owned(),
            "login_item".into(),
            "claude".into(),
        ];
        expected.extend(keychain_names().iter().map(|n| format!("secret:{n}")));
        expected.push("webview".into());
        assert_eq!(fake.calls(), expected);
        assert_eq!(
            summary,
            RemovalSummary {
                removed: vec![
                    Item::LoginItem,
                    Item::ClaudeSignIn,
                    Item::Keychain,
                    Item::AppData,
                    Item::Caches,
                    Item::Logs,
                    Item::WebviewData,
                ],
                failed: vec![],
                kept: None,
                kept_files: 0,
            }
        );
        for base in [home.bases().data, home.bases().cache, home.bases().logs] {
            assert!(!base.exists(), "{}", base.display());
        }
        // The Library folders themselves stay.
        for parent in PARENTS {
            assert!(home.0.join(parent).is_dir(), "{parent}");
        }
    }

    #[test]
    fn a_quarantine_that_holds_a_plist_stays_untouched_and_the_summary_says_where() {
        let home = Home::new("kept");
        seed_data(&home);
        let plist = home.write(
            "Library/Application Support/si.taloslabs.desktop/quarantine/20261020T101500000Z-user_agent/com.old.helper.plist",
            b"<plist/>",
        );
        let summary = run(&home.bases(), &Fake::default());
        assert_eq!(std::fs::read(&plist).unwrap(), b"<plist/>");
        let data = home.bases().data;
        let left: Vec<String> = std::fs::read_dir(&data)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(left, ["quarantine"], "only the quarantine is left");
        assert_eq!(
            summary.kept.as_deref(),
            Some("~/Library/Application Support/si.taloslabs.desktop/quarantine")
        );
        assert_eq!(summary.kept_files, 1);
        assert!(summary.removed.contains(&Item::AppData));
        assert!(summary.failed.is_empty(), "{:?}", summary.failed);
        // No sign-in: the Claude step is in neither list.
        assert!(!summary.removed.contains(&Item::ClaudeSignIn));
    }

    #[test]
    fn a_link_inside_the_data_folder_goes_as_a_link_and_its_target_stays() {
        let home = Home::new("link");
        seed_data(&home);
        let outside = home.write("Documents/mine.txt", b"keep me");
        let outside_dir = home.0.join("Documents");
        let data = home.bases().data;
        symlink(&outside, data.join("to-file")).unwrap();
        symlink(&outside_dir, data.join("to-dir")).unwrap();
        // A link named quarantine is held, never followed.
        std::fs::remove_dir(data.join("quarantine")).unwrap();
        symlink(&outside_dir, data.join("quarantine")).unwrap();
        let summary = run(&home.bases(), &Fake::default());
        assert_eq!(std::fs::read(&outside).unwrap(), b"keep me");
        assert!(outside_dir.is_dir());
        assert!(
            !data.join("to-file").exists()
                && std::fs::symlink_metadata(data.join("to-file")).is_err()
        );
        assert!(std::fs::symlink_metadata(data.join("to-dir")).is_err());
        assert!(
            std::fs::symlink_metadata(data.join("quarantine"))
                .unwrap()
                .file_type()
                .is_symlink()
        );
        assert_eq!(summary.kept_files, 1);
    }

    #[test]
    fn the_guard_refuses_a_folder_outside_the_library_parents_or_under_another_name_or_a_link() {
        let home = Home::new("guard");
        let elsewhere = home.write("Documents/si.taloslabs.desktop/keep.txt", b"x");
        let other = home.write("Library/Caches/com.other.app/keep.txt", b"x");
        let target = home.write("Projects/keep.txt", b"x");
        symlink(
            home.0.join("Projects"),
            home.0.join("Library/Logs").join(ID),
        )
        .unwrap();
        let mut bases = home.bases();
        bases.data = home.0.join("Documents").join(ID);
        bases.config = bases.data.clone();
        bases.local_data = bases.data.clone();
        bases.cache = home.0.join("Library/Caches/com.other.app");
        let summary = run(&bases, &Fake::default());
        for kept in [&elsewhere, &other, &target] {
            assert!(kept.exists(), "{}", kept.display());
        }
        assert_eq!(summary.failed, [Item::AppData, Item::Caches, Item::Logs]);
        assert_eq!(
            summary.removed,
            [Item::LoginItem, Item::Keychain, Item::WebviewData]
        );
    }

    #[test]
    fn the_guard_needs_an_identifier_a_plain_path_and_a_real_home() {
        let home = Home::new("shape");
        let root = home.0.join("Library/Caches").join(ID);
        std::fs::create_dir_all(&root).unwrap();
        assert_eq!(owned_root(&root, &home.0, ID), Some(root.clone()));
        assert_eq!(owned_root(&root, &home.0, ""), None);
        assert_eq!(owned_root(&root, &home.0, "../x"), None);
        assert_eq!(owned_root(&root, &home.0, "si.taloslabs"), None);
        let dotted = home.0.join("Library/Caches/../Caches").join(ID);
        assert_eq!(owned_root(&dotted, &home.0, ID), None);
        assert_eq!(owned_root(Path::new("relative/x"), &home.0, ID), None);
        assert_eq!(owned_root(&root, Path::new("/"), ID), None);
        assert_eq!(owned_root(&root, Path::new("/Users"), ID), None);
        let missing = home.0.join("Library/Logs").join(ID);
        assert_eq!(owned_root(&missing, &home.0, ID), None);
    }

    #[test]
    fn missing_folders_are_in_neither_list_and_a_failed_step_is_named() {
        let home = Home::new("failures");
        let fake = Fake {
            login_fails: true,
            claude: Some(Err("provider_unavailable".to_owned())),
            secret_fails: Some("chatgpt_scope"),
            webview_fails: true,
            ..Fake::default()
        };
        let summary = run(&home.bases(), &fake);
        assert!(summary.removed.is_empty(), "{:?}", summary.removed);
        assert_eq!(
            summary.failed,
            [
                Item::LoginItem,
                Item::ClaudeSignIn,
                Item::Keychain,
                Item::WebviewData
            ]
        );
        // One failed name does not stop the others.
        let secrets = fake
            .calls()
            .iter()
            .filter(|c| c.starts_with("secret:"))
            .count();
        assert_eq!(secrets, keychain_names().len());
    }

    #[test]
    fn the_summary_is_camel_case_with_snake_case_words() {
        let summary = RemovalSummary {
            removed: vec![Item::LoginItem, Item::AppData],
            failed: vec![Item::WebviewData],
            kept: Some("~/x".to_owned()),
            kept_files: 2,
        };
        assert_eq!(
            serde_json::to_value(summary).unwrap(),
            serde_json::json!({
                "removed": ["login_item", "app_data"],
                "failed": ["webview_data"],
                "kept": "~/x",
                "keptFiles": 2
            })
        );
    }

    #[test]
    fn shown_puts_a_tilde_for_the_home_folder_only() {
        let home = Path::new("/Users/me");
        assert_eq!(shown(&home.join("Library/x"), home), "~/Library/x");
        assert_eq!(shown(Path::new("/tmp/x"), home), "/tmp/x");
    }
}
