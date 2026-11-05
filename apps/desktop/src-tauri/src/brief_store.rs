//! The last readings in `<app_data>/last-brief.json`, mode 0600, written atomically through the
//! report store's private write. Rust keeps the file only: the webview validates every string
//! before a save and again on load (docs/design/DESIGN-AI-PRESENCE.md section 3, SECURITY-MODEL "Data at
//! rest"). The text is never read here and never part of an error.

use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::report_store;

pub const FILE_NAME: &str = "last-brief.json";
/// Two readings with their keys fit in a few KiB; anything larger is not a brief.
pub const MAX_BYTES: usize = 16 * 1024;

fn path(dir: &Path) -> PathBuf {
    dir.join(FILE_NAME)
}

/// Refuses anything but a JSON object of at most `MAX_BYTES` once serialised.
pub fn save(dir: &Path, brief: &Value) -> Result<(), String> {
    if !brief.is_object() {
        return Err("invalid_input".to_owned());
    }
    let bytes = serde_json::to_vec(brief).map_err(|_| "invalid_input".to_owned())?;
    if bytes.len() > MAX_BYTES {
        return Err("invalid_input".to_owned());
    }
    report_store::write_private(&path(dir), &bytes).map_err(|e| e.to_string())
}

/// None when there is no file yet or it does not parse.
pub fn load(dir: &Path) -> std::io::Result<Option<Value>> {
    match std::fs::read(path(dir)) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes).ok()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err),
    }
}

/// Deletes the file; no file is not an error.
pub fn clear(dir: &Path) -> std::io::Result<()> {
    match std::fs::remove_file(path(dir)) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(err),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn scratch_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("talos-brief-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn brief(summary: &str) -> Value {
        serde_json::json!({
            "version": 1,
            "plan": { "planKey": "k", "provider": "claude_plan", "summary": summary, "stepLines": [], "writtenAt": "2026-10-18T08:00:00Z" },
            "daily": null
        })
    }

    #[test]
    fn round_trip_with_private_mode_then_clear() {
        let dir = scratch_dir("roundtrip");
        assert_eq!(load(&dir).unwrap(), None);
        let doc = brief("Your disk is not locked.");
        save(&dir, &doc).unwrap();
        assert_eq!(load(&dir).unwrap(), Some(doc));
        let mode = std::fs::metadata(path(&dir)).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
        clear(&dir).unwrap();
        assert_eq!(load(&dir).unwrap(), None);
        clear(&dir).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_that_does_not_parse_reads_as_none() {
        let dir = scratch_dir("garbage");
        save(&dir, &brief("x")).unwrap();
        std::fs::write(path(&dir), b"{ not json").unwrap();
        assert_eq!(load(&dir).unwrap(), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_an_object_under_the_cap_is_written() {
        let dir = scratch_dir("refused");
        assert_eq!(
            save(&dir, &serde_json::json!(["version", 1])),
            Err("invalid_input".to_owned())
        );
        assert_eq!(
            save(&dir, &serde_json::json!("text")),
            Err("invalid_input".to_owned())
        );
        assert_eq!(
            save(&dir, &brief(&"x".repeat(MAX_BYTES))),
            Err("invalid_input".to_owned())
        );
        assert!(!path(&dir).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
