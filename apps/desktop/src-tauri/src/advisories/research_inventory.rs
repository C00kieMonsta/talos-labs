//! Bounded, metadata-only product discovery. No binaries, imports or project scripts run.
use crate::protection::files;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Inventory {
    pub products: Vec<String>,
    pub gaps: Vec<String>,
}

pub(super) fn public_name(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 100
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b" ._+-@/()".contains(&b))
        && !value.starts_with('/')
        && !value.contains("..")
}

/// `Path::exists` follows links and hides dangling links and metadata errors. Keep optional
/// absent paths quiet, but report links, unreadable ancestors, and existing invalid paths.
fn requires_gap(path: &Path) -> bool {
    let mut candidate = Some(path);
    let mut final_path = true;
    while let Some(current) = candidate {
        match std::fs::symlink_metadata(current) {
            Ok(metadata) => {
                return final_path || metadata.file_type().is_symlink() || !metadata.is_dir();
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                candidate = current.parent();
                final_path = false;
            }
            Err(_) => return true,
        }
    }
    false
}

struct Reader<'a> {
    names: BTreeSet<String>,
    gaps: BTreeSet<String>,
    visits: usize,
    started: Instant,
    cancel: &'a AtomicBool,
}
impl Reader<'_> {
    fn bounded(&mut self) -> bool {
        let limited = self.visits >= 8000
            || self.names.len() >= 512
            || self.started.elapsed() > Duration::from_secs(5);
        if limited {
            self.gaps.insert(
                "The product inventory limit was reached. Some products were not read.".into(),
            );
        }
        !limited && !self.cancel.load(Ordering::SeqCst)
    }
    fn add(&mut self, name: &str) {
        let name = name.trim();
        if !public_name(name) {
            self.gaps
                .insert("Some product names could not be included in internet research.".into());
            return;
        }
        if self.bounded() {
            self.names.insert(name.to_owned());
        }
    }
    fn entries(&mut self, path: &Path) -> Vec<PathBuf> {
        if !self.bounded() {
            return vec![];
        }
        let directory = match files::directory(path) {
            Ok(directory) => directory,
            Err(_) => {
                if requires_gap(path) {
                    self.gaps.insert(
                        "An inventory folder could not be read without following links.".into(),
                    );
                }
                return vec![];
            }
        };
        self.entries_from_directory(path, &directory)
    }
    fn entries_from_directory(&mut self, path: &Path, directory: &std::fs::File) -> Vec<PathBuf> {
        let Ok(mut entries) = files::entries(directory) else {
            self.gaps
                .insert("An inventory folder could not be listed.".into());
            return vec![];
        };
        let mut out = vec![];
        loop {
            let name = match entries.next_name() {
                Ok(Some(name)) => name,
                Ok(None) => break,
                Err(_) => {
                    self.gaps
                        .insert("An inventory folder could not be listed.".into());
                    break;
                }
            };
            self.visits += 1;
            if !self.bounded() {
                break;
            }
            match files::entry_type(directory, &name) {
                Ok((is_dir, is_file)) if is_dir || is_file => out.push(path.join(name)),
                Ok(_) => {
                    self.gaps
                        .insert("Linked inventory entries were skipped.".into());
                }
                Err(_) => {
                    self.gaps
                        .insert("An inventory entry could not be read.".into());
                }
            }
        }
        out.sort();
        out
    }
    fn bytes(&mut self, path: &Path, limit: u64) -> Option<Vec<u8>> {
        if !self.bounded() {
            return None;
        }
        let file = match files::open(path) {
            Ok(file) => file,
            Err(_) => {
                if requires_gap(path) {
                    self.gaps.insert(
                        "Some product metadata was unreadable or linked and was skipped.".into(),
                    );
                }
                return None;
            }
        };
        self.read_bounded(file.metadata().map(|metadata| metadata.len()), file, limit)
    }
    fn read_bounded(
        &mut self,
        metadata_len: std::io::Result<u64>,
        input: impl Read,
        limit: u64,
    ) -> Option<Vec<u8>> {
        let metadata_len = match metadata_len {
            Ok(length) => length,
            Err(_) => {
                self.gaps
                    .insert("Some product metadata could not be read.".into());
                return None;
            }
        };
        if metadata_len > limit {
            self.gaps
                .insert("Some product metadata exceeded the read limit.".into());
            return None;
        }
        let mut bytes = vec![];
        if input
            .take(limit.saturating_add(1))
            .read_to_end(&mut bytes)
            .is_err()
            || u64::try_from(bytes.len()).map_or(true, |length| length > limit)
        {
            self.gaps
                .insert("Some product metadata could not be read within its limit.".into());
            return None;
        }
        Some(bytes)
    }
    fn apps(&mut self, path: &Path) {
        for app in self
            .entries(path)
            .into_iter()
            .filter(|p| p.extension().is_some_and(|e| e == "app"))
        {
            let Some(bytes) = self.bytes(&app.join("Contents/Info.plist"), 256 * 1024) else {
                self.gaps
                    .insert("Some app metadata could not identify a product.".into());
                continue;
            };
            let name = plist::from_bytes::<plist::Value>(&bytes)
                .ok()
                .and_then(|value| value.into_dictionary())
                .and_then(|dict| {
                    ["CFBundleDisplayName", "CFBundleName"]
                        .iter()
                        .find_map(|key| dict.get(key).and_then(plist::Value::as_string))
                        .map(str::to_owned)
                });
            if let Some(name) = name {
                self.add(&name);
            } else {
                self.gaps
                    .insert("Some app metadata could not identify a product.".into());
            }
        }
    }
    fn python(&mut self, path: &Path) {
        for dist in self
            .entries(path)
            .into_iter()
            .filter(|p| p.extension().is_some_and(|e| e == "dist-info"))
        {
            let Some(bytes) = self.bytes(&dist.join("METADATA"), 128 * 1024) else {
                self.gaps
                    .insert("Some Python package metadata could not identify a product.".into());
                continue;
            };
            match std::str::from_utf8(&bytes)
                .ok()
                .and_then(|text| text.lines().find_map(|line| line.strip_prefix("Name: ")))
            {
                Some(name) => self.add(name),
                None => {
                    self.gaps.insert(
                        "Some Python package metadata could not identify a product.".into(),
                    );
                }
            }
        }
    }
    fn python_lib(&mut self, lib: &Path) {
        for python in self.entries(lib).into_iter().filter(|p| {
            p.file_name()
                .is_some_and(|s| s.to_string_lossy().starts_with("python"))
        }) {
            self.python(&python.join("site-packages"));
        }
    }
    fn project(&mut self, path: &Path) {
        self.python(path);
        self.python_lib(&path.join("lib"));
        for venv in [".venv", "venv", "env"] {
            self.python_lib(&path.join(venv).join("lib"));
        }
        if let Some(bytes) = self.bytes(&path.join("package-lock.json"), 2 * 1024 * 1024) {
            if let Ok(value) = serde_json::from_slice::<serde_json::Value>(&bytes)
                && let Some(packages) = value.get("packages").and_then(serde_json::Value::as_object)
            {
                for key in packages.keys() {
                    self.visits += 1;
                    if !self.bounded() {
                        break;
                    }
                    if let Some((_, name)) = key.rsplit_once("node_modules/") {
                        self.add(name);
                    }
                }
            } else {
                self.gaps.insert(
                    "An npm lockfile could not be interpreted. Its products were not read.".into(),
                );
            }
        }
    }
}

pub fn collect(home: &Path, roots: &[PathBuf], cancel: &AtomicBool) -> Inventory {
    let mut reader = Reader {
        names: BTreeSet::new(),
        gaps: BTreeSet::new(),
        visits: 0,
        started: Instant::now(),
        cancel,
    };
    if cfg!(target_os = "macos") {
        reader.add("macOS");
    }
    reader.apps(Path::new("/Applications"));
    reader.apps(&home.join("Applications"));
    for prefix in ["/opt/homebrew", "/usr/local"] {
        for formula in reader.entries(&Path::new(prefix).join("Cellar")) {
            if let Some(name) = formula.file_name().and_then(|s| s.to_str()) {
                reader.add(name.split('@').next().unwrap_or(name));
            }
        }
        reader.python_lib(&Path::new(prefix).join("lib"));
    }
    reader.python_lib(&home.join(".local/lib"));
    for version in reader.entries(&home.join("Library/Python")) {
        reader.python(&version.join("lib/python/site-packages"));
    }
    for root in roots {
        reader.project(root);
    }
    // The existing runtime reader also covers version managers outside Homebrew.
    let runtimes = super::inventory::collect(home, roots, cancel);
    for asset in runtimes.assets {
        reader.add(match asset.product {
            super::Product::Node => "Node.js",
            super::Product::Php => "PHP",
            super::Product::Litellm => "LiteLLM",
        });
    }
    reader.gaps.extend(runtimes.gaps);
    Inventory {
        products: reader.names.into_iter().collect(),
        gaps: reader.gaps.into_iter().collect(),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;

    fn reader(cancel: &AtomicBool) -> Reader<'_> {
        Reader {
            names: BTreeSet::new(),
            gaps: BTreeSet::new(),
            visits: 0,
            started: Instant::now(),
            cancel,
        }
    }

    #[test]
    fn inventory_enumeration_stays_on_the_validated_directory_after_path_swap() {
        use std::os::unix::fs::symlink;

        let root = std::env::temp_dir().join(format!("talos-research-{}", files::id()));
        let selected = root.join("selected");
        let outside = root.join("outside");
        std::fs::create_dir_all(&selected).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        let root = root.canonicalize().unwrap();
        let selected = root.join("selected");
        let outside = root.join("outside");
        std::fs::write(selected.join("inside.app"), b"fixture").unwrap();
        std::fs::write(outside.join("outside.app"), b"fixture").unwrap();

        let opened = files::directory(&selected).unwrap();
        let moved = root.join("moved");
        std::fs::rename(&selected, &moved).unwrap();
        symlink(&outside, &selected).unwrap();

        let cancel = AtomicBool::new(false);
        let mut reader = reader(&cancel);
        let paths = reader.entries_from_directory(&selected, &opened);
        assert_eq!(paths, vec![selected.join("inside.app")]);
        assert!(!paths.iter().any(|path| path.ends_with("outside.app")));
        assert!(reader.gaps.is_empty());

        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn dangling_inventory_root_is_reported_as_incomplete() {
        use std::os::unix::fs::symlink;

        let root = std::env::temp_dir().join(format!("talos-research-{}", files::id()));
        std::fs::create_dir(&root).unwrap();
        let selected = root.join("selected");
        symlink(root.join("missing-target"), &selected).unwrap();
        let root = root.canonicalize().unwrap();
        let selected = root.join("selected");

        let cancel = AtomicBool::new(false);
        let mut reader = reader(&cancel);
        assert!(reader.entries(&selected).is_empty());
        assert_eq!(reader.gaps.len(), 1);

        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn absent_optional_paths_stay_quiet_but_dangling_metadata_links_add_gaps() {
        use std::os::unix::fs::symlink;

        let root = std::env::temp_dir().join(format!("talos-research-{}", files::id()));
        std::fs::create_dir(&root).unwrap();
        let missing = root.join("missing");
        let dangling = root.join("dangling");
        symlink(root.join("missing-target"), &dangling).unwrap();

        let cancel = AtomicBool::new(false);
        let mut reader = reader(&cancel);
        assert!(reader.bytes(&missing, 1024).is_none());
        assert!(reader.gaps.is_empty());
        assert!(reader.bytes(&dangling, 1024).is_none());
        assert_eq!(reader.gaps.len(), 1);

        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn metadata_and_read_errors_mark_inventory_incomplete() {
        use std::io::{Cursor, Read};

        struct FailingRead;
        impl Read for FailingRead {
            fn read(&mut self, _buffer: &mut [u8]) -> std::io::Result<usize> {
                Err(std::io::Error::other("fixture read failure"))
            }
        }

        let cancel = AtomicBool::new(false);
        let mut metadata_reader = reader(&cancel);
        assert!(
            metadata_reader
                .read_bounded(
                    Err(std::io::Error::other("fixture metadata failure")),
                    Cursor::new(b"package"),
                    32,
                )
                .is_none()
        );
        assert_eq!(metadata_reader.gaps.len(), 1);

        let mut read_reader = reader(&cancel);
        assert!(read_reader.read_bounded(Ok(7), FailingRead, 32).is_none());
        assert_eq!(read_reader.gaps.len(), 1);
    }

    #[test]
    fn metadata_that_grows_past_the_limit_marks_inventory_incomplete() {
        use std::io::Cursor;

        let cancel = AtomicBool::new(false);
        let mut reader = reader(&cancel);
        assert!(
            reader
                .read_bounded(Ok(1), Cursor::new(b"five!"), 4)
                .is_none()
        );
        assert_eq!(reader.gaps.len(), 1);
        assert!(reader.gaps.iter().next().unwrap().contains("limit"));
    }

    #[test]
    fn known_oversized_metadata_is_rejected_before_reading() {
        use std::cell::Cell;
        use std::io::Read;

        struct CountingRead<'a>(&'a Cell<usize>);
        impl Read for CountingRead<'_> {
            fn read(&mut self, _buffer: &mut [u8]) -> std::io::Result<usize> {
                self.0.set(self.0.get() + 1);
                Err(std::io::Error::other("oversized metadata must not be read"))
            }
        }

        let cancel = AtomicBool::new(false);
        let mut reader = reader(&cancel);
        let reads = Cell::new(0);
        assert!(
            reader
                .read_bounded(Ok(5), CountingRead(&reads), 4)
                .is_none()
        );
        assert_eq!(reads.get(), 0);
        assert_eq!(reader.gaps.len(), 1);
        assert!(reader.gaps.iter().next().unwrap().contains("limit"));
    }

    #[test]
    fn reads_unanticipated_python_and_npm_products_without_imports() {
        let dir = std::env::temp_dir().join(format!("talos-research-{}", files::id()));
        let site = dir.join(".venv/lib/python3.14/site-packages/unrelated-1.dist-info");
        std::fs::create_dir_all(&site).unwrap();
        std::fs::write(
            site.join("METADATA"),
            "Name: UnanticipatedPackage\nVersion: 1\n",
        )
        .unwrap();
        std::fs::write(
            dir.join("package-lock.json"),
            r#"{"packages":{"node_modules/@scope/new-library":{"version":"2"}}}"#,
        )
        .unwrap();
        let dir = dir.canonicalize().unwrap();
        let cancel = AtomicBool::new(false);
        let mut reader = reader(&cancel);
        reader.project(&dir);
        assert!(reader.names.contains("UnanticipatedPackage"));
        assert!(reader.names.contains("@scope/new-library"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn normalizes_safe_names_and_marks_whitespace_only_names_incomplete() {
        let cancel = AtomicBool::new(false);
        let mut reader = reader(&cancel);

        reader.add("  Example Product  ");
        reader.add("   ");

        assert_eq!(reader.names, BTreeSet::from(["Example Product".to_owned()]));
        assert_eq!(reader.gaps.len(), 1);
        assert!(reader.gaps.iter().next().unwrap().contains("product names"));
    }

    #[test]
    fn malformed_existing_app_and_python_metadata_mark_inventory_incomplete() {
        for (metadata, label) in [
            (&[0xff, 0xfe][..], "invalid encoding"),
            (b"Version: 1.0\n".as_slice(), "missing Name"),
        ] {
            let dir = std::env::temp_dir().join(format!("talos-research-{}", files::id()));
            let dist = dir.join("site-packages/Fixture-1.dist-info");
            std::fs::create_dir_all(&dist).unwrap();
            let dir = dir.canonicalize().unwrap();
            let site = dir.join("site-packages");
            std::fs::write(dist.join("METADATA"), metadata).unwrap();

            let cancel = AtomicBool::new(false);
            let mut reader = reader(&cancel);
            reader.python(&site);
            assert!(reader.names.is_empty(), "{label}");
            assert_eq!(reader.gaps.len(), 1, "{label}: {:?}", reader.gaps);
            assert!(
                reader
                    .gaps
                    .iter()
                    .next()
                    .unwrap()
                    .contains("Python package")
            );
            std::fs::remove_dir_all(dir).unwrap();
        }

        for (plist, label) in [
            (&b"not a plist"[..], "malformed plist"),
            (
                b"<?xml version=\"1.0\" encoding=\"UTF-8\"?><plist version=\"1.0\"><dict/></plist>"
                    .as_slice(),
                "missing app name",
            ),
        ] {
            let dir = std::env::temp_dir().join(format!("talos-research-{}", files::id()));
            let contents = dir.join("Fixture.app/Contents");
            std::fs::create_dir_all(&contents).unwrap();
            let dir = dir.canonicalize().unwrap();
            std::fs::write(contents.join("Info.plist"), plist).unwrap();

            let cancel = AtomicBool::new(false);
            let mut reader = reader(&cancel);
            reader.apps(&dir);
            assert!(reader.names.is_empty(), "{label}");
            assert_eq!(reader.gaps.len(), 1, "{label}: {:?}", reader.gaps);
            assert!(reader.gaps.iter().next().unwrap().contains("app metadata"));
            std::fs::remove_dir_all(dir).unwrap();
        }
    }

    #[test]
    fn enumerated_candidates_without_expected_metadata_mark_inventory_incomplete() {
        let dir = std::env::temp_dir().join(format!("talos-research-{}", files::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let dir = dir.canonicalize().unwrap();
        let app = dir.join("NoInfo.app/Contents");
        let site = dir.join("site-packages");
        std::fs::create_dir_all(&app).unwrap();
        std::fs::create_dir_all(site.join("NoMetadata-1.dist-info")).unwrap();

        let cancel = AtomicBool::new(false);
        let mut reader = reader(&cancel);
        reader.apps(&dir);
        reader.python(&site);

        assert!(reader.names.is_empty());
        assert_eq!(reader.gaps.len(), 2, "{:?}", reader.gaps);
        assert!(reader.gaps.iter().any(|gap| gap.contains("Python package")));
        assert!(reader.gaps.iter().any(|gap| gap.contains("app metadata")));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
