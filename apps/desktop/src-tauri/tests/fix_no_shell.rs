//! The default fix engine runs no shell: the admin path launches catalogue programs directly and
//! the osascript text lives only in `admin_osascript.rs`, compiled under the `admin-osascript` feature.
//! Since 025 there is one second osascript shape, user level and shell-free: the System Events
//! statement in `login_item.rs` that removes one login item, sent over stdin. It is allowed there
//! and nowhere else, because a login item can only be removed through System Events, and the
//! Automation permission it needs is the one the login-items read already asks for.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::path::{Path, PathBuf};

/// The only module that may name System Events.
const SYSTEM_EVENTS_MODULE: &str = "src/fix/login_item.rs";
/// The only line that may hold System Events: the statement's fixed prefix.
const SYSTEM_EVENTS_LINE: &str =
    r#"const PREFIX: &str = "tell application \"System Events\" to delete login item \"";"#;
/// The only module that may name the osascript binary on the default build: `FixBin::path`.
const OSASCRIPT_MODULE: &str = "src/fix/catalog.rs";

const NEVER: [&str; 3] = [
    "/bin/sh",
    "do shell script",
    "with administrator privileges",
];

fn fix_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("src/fix")
}

/// Every non-test source file of the fix engine, except the feature-gated fallback.
fn default_build_files() -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = std::fs::read_dir(fix_dir())
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|name| name.ends_with(".rs"))
        .filter(|name| !name.starts_with("tests_") && name != "admin_osascript.rs")
        .map(|name| {
            let text = std::fs::read_to_string(fix_dir().join(&name)).unwrap();
            (format!("src/fix/{name}"), text)
        })
        .collect();
    out.sort();
    out
}

/// The file up to its first inline test module (`#[cfg(test)]` then `mod name {`); a test helper
/// or a `mod tests_x;` declaration earlier must not shrink it.
fn body(file: &str, text: &str) -> String {
    let marker = "#[cfg(test)]\nmod ";
    let mut end = text.len();
    let mut from = 0;
    while let Some(at) = text.get(from..).and_then(|rest| rest.find(marker)) {
        let start = from + at;
        let line = text
            .get(start + marker.len()..)
            .and_then(|rest| rest.lines().next())
            .unwrap_or("");
        if line.trim_end().ends_with('{') {
            end = start;
            break;
        }
        from = start + marker.len();
    }
    let body = text.get(..end).unwrap().to_owned();
    assert!(
        body.lines().count() > 20,
        "{file}: the scanned body is too short to be the whole file"
    );
    body
}

#[test]
fn no_shell_text_outside_the_feature_gated_module() {
    let files = default_build_files();
    for expected in [
        "src/fix/privileged.rs",
        "src/fix/admin.rs",
        "src/fix/admin_authorization.rs",
        "src/fix/run.rs",
        "src/fix/batch.rs",
        "src/fix/catalog.rs",
        "src/fix/login_item.rs",
        "src/fix/quarantine.rs",
    ] {
        assert!(
            files.iter().any(|(f, _)| f == expected),
            "{expected} is scanned"
        );
    }
    for (file, text) in &files {
        for (number, line) in body(file, text).lines().enumerate() {
            for needle in NEVER {
                assert!(
                    !line.contains(needle),
                    "{file}:{}: `{needle}` is not allowed on the default build",
                    number + 1
                );
            }
        }
    }
}

#[test]
fn system_events_appears_once_as_the_login_item_statement() {
    let mut hits = Vec::new();
    for (file, text) in default_build_files() {
        // Comments may describe the statement; only code lines can send it.
        for line in body(&file, &text)
            .lines()
            .filter(|l| !l.trim_start().starts_with("//"))
        {
            if line.contains("System Events") || line.contains("tell application") {
                hits.push((file.clone(), line.trim().to_owned()));
            }
        }
    }
    assert_eq!(
        hits,
        [(
            SYSTEM_EVENTS_MODULE.to_owned(),
            SYSTEM_EVENTS_LINE.to_owned()
        )]
    );
    let text = std::fs::read_to_string(fix_dir().join("login_item.rs")).unwrap();
    let body = body(SYSTEM_EVENTS_MODULE, &text);
    for needle in ["-e", "administrator", "shell"] {
        assert!(
            !body.lines().any(|l| l.contains('"')
                && l.contains(needle)
                && !l.trim_start().starts_with("//")),
            "login_item.rs: `{needle}` in a string"
        );
    }
}

#[test]
fn the_osascript_binary_is_named_once_on_the_default_build() {
    let mut hits = Vec::new();
    for (file, text) in default_build_files() {
        for line in body(&file, &text)
            .lines()
            .filter(|l| !l.trim_start().starts_with("//"))
        {
            if line.contains("/usr/bin/osascript") {
                hits.push(file.clone());
            }
        }
    }
    assert_eq!(hits, [OSASCRIPT_MODULE]);
}

#[test]
fn the_osascript_module_is_feature_gated() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/fix/mod.rs");
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(
        text.contains("#[cfg(any(test, feature = \"admin-osascript\"))]\npub mod admin_osascript;"),
        "admin_osascript must stay behind the feature"
    );
}
