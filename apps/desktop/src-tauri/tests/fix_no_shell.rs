//! The fix engine runs no shell and nothing as root (docs/design/DESIGN-V1-NO-ADMIN.md): no
//! Authorization Services launch, no root wrapper, no osascript admin dialog. The one osascript
//! shape is user level and shell-free: the System Events statement in `login_item.rs` that
//! removes one login item, sent over stdin. It is allowed there and nowhere else, because a login
//! item can only be removed through System Events, and the Automation permission it needs is the
//! one the login-items read already asks for.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::path::{Path, PathBuf};

/// The only module that may name System Events.
const SYSTEM_EVENTS_MODULE: &str = "src/fix/login_item.rs";
/// The only line that may hold System Events: the statement's fixed prefix.
const SYSTEM_EVENTS_LINE: &str =
    r#"const PREFIX: &str = "tell application \"System Events\" to delete login item \"";"#;
/// The only module that may name the osascript binary: `FixBin::path`.
const OSASCRIPT_MODULE: &str = "src/fix/catalog.rs";

const NEVER: [&str; 8] = [
    "/bin/sh",
    "do shell script",
    "with administrator privileges",
    "AuthorizationExecuteWithPrivileges",
    "AuthorizationCreate",
    "security_framework",
    "/usr/sbin/chroot",
    "sudo",
];

fn fix_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("src/fix")
}

/// Every non-test source file of the fix engine.
fn default_build_files() -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = std::fs::read_dir(fix_dir())
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|name| name.ends_with(".rs"))
        .filter(|name| !name.starts_with("tests_"))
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
fn no_shell_and_no_root_text_in_the_fix_engine() {
    let files = default_build_files();
    for expected in [
        "src/fix/privileged.rs",
        "src/fix/run.rs",
        "src/fix/batch.rs",
        "src/fix/catalog.rs",
        "src/fix/login_item.rs",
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
                    "{file}:{}: `{needle}` is not allowed in the fix engine",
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
fn the_admin_modules_and_the_feature_are_gone() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    for gone in [
        "src/fix/admin.rs",
        "src/fix/admin_authorization.rs",
        "src/fix/admin_osascript.rs",
        "src/fix/account_policy.rs",
        "src/fix/quarantine.rs",
    ] {
        assert!(
            !root.join(gone).exists(),
            "{gone} is removed, not left dormant"
        );
    }
    let manifest = std::fs::read_to_string(root.join("Cargo.toml")).unwrap();
    assert!(!manifest.contains("admin-osascript"));
    assert!(!manifest.contains("security-framework"));
}
