//! `<app data>/watch-settings.json`, mode 0600: the truth for enabled, the interval, the notify
//! flag, the profile and the webview's licence flag. The local loop runs under `--watch`
//! without the webview. Turning the watch off keeps these preferences.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::types::ExplainerProfile;
use super::{ModelProvider, NextRow};
use crate::report_store::write_private;

pub const FILE_NAME: &str = "watch-settings.json";
pub const INTERVALS: [u32; 3] = [15, 60, 240];
pub const DEFAULT_INTERVAL: u32 = 60;

/// The AI switch and provider choice as the webview reports them; `None` means auto-pick a
/// connected provider.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchAi {
    pub enabled: bool,
    #[serde(default)]
    pub provider: Option<ModelProvider>,
}

impl Default for WatchAi {
    fn default() -> Self {
        WatchAi {
            enabled: true,
            provider: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchSettingsFile {
    pub version: u8,
    pub enabled: bool,
    pub every_minutes: u32,
    pub notify: bool,
    /// The webview's product gate; Rust never verifies a key. Absent in pre-change files.
    #[serde(default)]
    pub licensed: bool,
    #[serde(default)]
    pub profile: ExplainerProfile,
    #[serde(default)]
    pub ai: WatchAi,
    /// The rule ids the person chose to leave alone, pushed by the webview with the profile.
    /// Persisted only: no cycle reads them, and Rust never writes them on its own.
    #[serde(default)]
    pub accepted: Vec<String>,
    /// The main webview's "Do this next" step (a report id, a rule id and a kind), pushed with
    /// the profile so a `--watch` launch has it. Persisted only; the window reads it.
    #[serde(default)]
    pub next: Option<NextRow>,
}

impl Default for WatchSettingsFile {
    fn default() -> Self {
        WatchSettingsFile {
            version: 2,
            enabled: false,
            every_minutes: DEFAULT_INTERVAL,
            notify: true,
            licensed: false,
            profile: ExplainerProfile::default(),
            ai: WatchAi::default(),
            accepted: Vec::new(),
            next: None,
        }
    }
}

impl WatchSettingsFile {
    /// A stored interval outside the three options falls back to the default.
    fn normalised(mut self) -> Self {
        if !INTERVALS.contains(&self.every_minutes) {
            self.every_minutes = DEFAULT_INTERVAL;
        }
        // Version 1 defaulted to enabled even when the licence prevented it from running.
        // Preserve running watches and explicit opt-outs without starting previously inactive ones.
        if self.version == 1 {
            self.enabled &= self.licensed;
        }
        self.version = 2;
        self
    }
}

pub fn valid_interval(minutes: u32) -> bool {
    INTERVALS.contains(&minutes)
}

pub fn path(dir: &Path) -> PathBuf {
    dir.join(FILE_NAME)
}

/// The stored settings, or the defaults when the file is absent or unreadable.
pub fn load(dir: &Path) -> WatchSettingsFile {
    std::fs::read(path(dir))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<WatchSettingsFile>(&bytes).ok())
        .map(WatchSettingsFile::normalised)
        .unwrap_or_default()
}

pub fn save(dir: &Path, settings: &WatchSettingsFile) -> std::io::Result<()> {
    let bytes = serde_json::to_vec(settings).map_err(std::io::Error::other)?;
    write_private(&path(dir), &bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "talos-watch-settings-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn defaults_are_off_with_hourly_checks_and_notifications_available() {
        let d = WatchSettingsFile::default();
        assert!(!d.enabled && d.notify);
        assert!(!d.licensed, "a licence is reported, never assumed");
        assert_eq!(d.every_minutes, 60);
        assert_eq!(d.profile, ExplainerProfile::default());
        assert_eq!(
            d.ai,
            WatchAi {
                enabled: true,
                provider: None
            }
        );
        let json = serde_json::to_value(&d).unwrap();
        assert_eq!(json["version"], 2);
        assert_eq!(json["profile"]["role"], "individual");
        assert_eq!(json["ai"]["provider"], serde_json::Value::Null);
        assert_eq!(json["licensed"], false);
    }

    #[test]
    fn the_licensed_flag_round_trips_and_defaults_to_false_in_a_pre_change_file() {
        let dir = scratch("licensed");
        let settings = WatchSettingsFile {
            licensed: true,
            ..WatchSettingsFile::default()
        };
        save(&dir, &settings).unwrap();
        assert_eq!(load(&dir), settings);
        std::fs::write(
            path(&dir),
            br#"{"version":1,"enabled":true,"everyMinutes":60,"notify":true}"#,
        )
        .unwrap();
        let loaded = load(&dir);
        assert!(!loaded.enabled && !loaded.licensed);
        assert_eq!(loaded.version, 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_file_is_private_and_survives_a_disable() {
        let dir = scratch("survive");
        let settings = WatchSettingsFile {
            enabled: false,
            every_minutes: 15,
            ..WatchSettingsFile::default()
        };
        save(&dir, &settings).unwrap();
        let mode = std::fs::metadata(path(&dir)).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
        super::super::baseline::delete(&dir).unwrap();
        assert_eq!(
            load(&dir),
            settings,
            "disable deletes watch.json, not the settings"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_bad_interval_or_a_corrupt_file_falls_back() {
        let dir = scratch("bad");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            path(&dir),
            br#"{"version":1,"enabled":true,"everyMinutes":7,"notify":false}"#,
        )
        .unwrap();
        let loaded = load(&dir);
        assert_eq!(loaded.every_minutes, 60);
        assert!(!loaded.notify);
        assert_eq!(
            loaded.profile,
            ExplainerProfile::default(),
            "an absent profile is the neutral one"
        );
        std::fs::write(path(&dir), b"nope").unwrap();
        assert_eq!(load(&dir), WatchSettingsFile::default());
        assert!(valid_interval(240) && !valid_interval(30));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_accepted_ids_round_trip_default_to_empty_in_a_pre_change_file_and_survive_a_disable() {
        let dir = scratch("accepted");
        let settings = WatchSettingsFile {
            accepted: vec!["TL-MAC-001".to_owned(), "TL-MAC-010".to_owned()],
            ..WatchSettingsFile::default()
        };
        save(&dir, &settings).unwrap();
        assert_eq!(load(&dir), settings);
        let json: serde_json::Value =
            serde_json::from_slice(&std::fs::read(path(&dir)).unwrap()).unwrap();
        assert_eq!(
            json["accepted"],
            serde_json::json!(["TL-MAC-001", "TL-MAC-010"]),
            "the key is `accepted` and carries ids only"
        );
        assert!(WatchSettingsFile::default().accepted.is_empty());
        std::fs::write(
            path(&dir),
            br#"{"version":1,"enabled":true,"everyMinutes":60,"notify":true,"licensed":true}"#,
        )
        .unwrap();
        assert!(
            load(&dir).accepted.is_empty(),
            "a pre-change file loads with no accepted ids"
        );
        let disabled = WatchSettingsFile {
            enabled: false,
            ..settings
        };
        save(&dir, &disabled).unwrap();
        super::super::baseline::delete(&dir).unwrap();
        assert_eq!(
            load(&dir).accepted,
            vec!["TL-MAC-001".to_owned(), "TL-MAC-010".to_owned()],
            "a disable deletes watch.json, not the accepted ids"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_next_step_round_trips_defaults_to_none_in_a_pre_change_file_and_survives_a_disable() {
        let dir = scratch("next");
        let row = NextRow {
            report_id: "r-1".to_owned(),
            rule_id: "TL-MAC-001".to_owned(),
            kind: super::super::NextKind::Fix,
        };
        let settings = WatchSettingsFile {
            next: Some(row.clone()),
            ..WatchSettingsFile::default()
        };
        save(&dir, &settings).unwrap();
        assert_eq!(load(&dir), settings);
        let json: serde_json::Value =
            serde_json::from_slice(&std::fs::read(path(&dir)).unwrap()).unwrap();
        assert_eq!(
            json["next"],
            serde_json::json!({ "reportId": "r-1", "ruleId": "TL-MAC-001", "kind": "fix" }),
            "the key is `next` and carries ids and a kind word only"
        );
        assert!(WatchSettingsFile::default().next.is_none());
        std::fs::write(
            path(&dir),
            br#"{"version":1,"enabled":true,"everyMinutes":60,"notify":true,"licensed":true}"#,
        )
        .unwrap();
        assert_eq!(
            load(&dir).next,
            None,
            "a pre-change file loads with no next step"
        );
        let disabled = WatchSettingsFile {
            enabled: false,
            ..settings
        };
        save(&dir, &disabled).unwrap();
        super::super::baseline::delete(&dir).unwrap();
        assert_eq!(
            load(&dir).next,
            Some(row),
            "a disable deletes watch.json, not the next step"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
