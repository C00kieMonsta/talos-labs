//! The default fix engine runs no shell: the admin path launches catalogue programs directly and
//! the osascript text lives only in `admin_osascript.rs`, compiled under the `admin-osascript` feature.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::path::Path;

const FILES: [&str; 5] = [
    "src/fix/privileged.rs",
    "src/fix/admin.rs",
    "src/fix/admin_authorization.rs",
    "src/fix/run.rs",
    "src/fix/batch.rs",
];

const NEEDLES: [&str; 4] = [
    "/bin/sh",
    "/usr/bin/osascript",
    "do shell script",
    "with administrator privileges",
];

#[test]
fn no_shell_text_outside_tests() {
    for file in FILES {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(file);
        let text = std::fs::read_to_string(&path).unwrap();
        // Only the trailing test module is skipped; a `#[cfg(test)]` helper earlier must not shrink the body.
        let body = text.split("#[cfg(test)]\nmod ").next().unwrap();
        assert!(
            body.lines().count() > 20,
            "{file}: the scanned body is too short to be the whole file"
        );
        for (number, line) in body.lines().enumerate() {
            for needle in NEEDLES {
                assert!(
                    !line.contains(needle),
                    "{file}:{}: `{needle}` is not allowed on the default admin path",
                    number + 1
                );
            }
        }
    }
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
