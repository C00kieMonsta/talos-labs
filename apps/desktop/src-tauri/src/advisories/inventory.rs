//! Bounded metadata reads. Never invoke node, php, Python, pip, or project code.
use super::{Asset, Product};
use crate::protection::files;
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

pub struct Inventory {
    pub assets: Vec<Asset>,
    pub artifacts: Vec<(Asset, String)>,
    pub gaps: Vec<String>,
    seen: BTreeSet<PathBuf>,
    visited: usize,
    started: Instant,
}

impl Inventory {
    fn new() -> Self {
        Self {
            assets: Vec::new(),
            artifacts: Vec::new(),
            gaps: Vec::new(),
            seen: BTreeSet::new(),
            visited: 0,
            started: Instant::now(),
        }
    }
    fn gap(&mut self, text: &str) {
        if self.gaps.len() < 30 && !self.gaps.iter().any(|g| g == text) {
            self.gaps.push(text.into());
        }
    }
    fn available(&mut self, cancel: &AtomicBool) -> bool {
        if cancel.load(Ordering::SeqCst)
            || self.started.elapsed() > Duration::from_secs(5)
            || self.visited >= 5000
            || self.assets.len() >= 512
        {
            self.gap("The software inventory reached its time or item limit.");
            false
        } else {
            self.visited += 1;
            true
        }
    }
    fn children(&mut self, path: &Path, cancel: &AtomicBool) -> Vec<PathBuf> {
        self.children_matching(path, cancel, |_| true)
    }
    fn children_matching(
        &mut self,
        path: &Path,
        cancel: &AtomicBool,
        relevant: impl Fn(&str) -> bool,
    ) -> Vec<PathBuf> {
        if !self.available(cancel) {
            return Vec::new();
        }
        let directory = match files::directory(path) {
            Ok(directory) => directory,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Vec::new(),
            Err(_) => {
                self.gap("An inventory folder could not be read. Linked folders are skipped.");
                return Vec::new();
            }
        };
        self.children_from_directory(path, &directory, cancel, relevant)
    }

    fn children_from_directory(
        &mut self,
        path: &Path,
        directory: &std::fs::File,
        cancel: &AtomicBool,
        relevant: impl Fn(&str) -> bool,
    ) -> Vec<PathBuf> {
        let mut entries = match files::entries(directory) {
            Ok(entries) => entries,
            Err(_) => {
                self.gap("An inventory folder could not be listed.");
                return Vec::new();
            }
        };
        let mut paths = Vec::new();
        loop {
            if !self.available(cancel) {
                break;
            }
            let name = match entries.next_name() {
                Ok(Some(name)) => name,
                Ok(None) => break,
                Err(_) => {
                    self.gap("An inventory entry could not be read.");
                    break;
                }
            };
            if !relevant(&name.to_string_lossy()) {
                continue;
            }
            match files::entry_type(directory, &name) {
                Ok((true, _)) => paths.push(path.join(name)),
                Ok((false, false)) => self.gap("A non-regular inventory entry was skipped."),
                Ok((false, true)) => {}
                Err(_) => self.gap("An inventory entry could not be read."),
            }
        }
        paths.sort();
        paths
    }
    fn text(&mut self, path: &Path) -> Option<String> {
        let file = match files::open(path) {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return None,
            Err(_) => {
                self.gap("An installation metadata file could not be read.");
                return None;
            }
        };
        let mut text = String::new();
        if file.take(65537).read_to_string(&mut text).is_err() || text.len() > 65536 {
            self.gap("An installation metadata file was unreadable or too large.");
            return None;
        }
        Some(text)
    }
    fn add(&mut self, product: Product, version: String, path: PathBuf, evidence: &str) {
        if !self.seen.insert(path.clone()) {
            return;
        }
        if version.len() > 64 || version.chars().any(char::is_control) || version.is_empty() {
            self.gap("An installation version could not be read.");
            return;
        }
        self.assets.push(Asset {
            product,
            version,
            path: path.to_string_lossy().into_owned(),
            evidence: evidence.into(),
        });
    }
    fn runtime(&mut self, root: &Path, product: Product) {
        let relative = match product {
            Product::Node => "include/node/node_version.h",
            Product::Php => "include/php/main/php_version.h",
            _ => return,
        };
        let path = root.join(relative);
        // Homebrew's standard include path points into its Cellar. Resolve only
        // inside the known installation root, then retain no-follow file opens.
        let path = match path.canonicalize() {
            Ok(real) if real.starts_with(root) && real.ends_with(relative) => real,
            Ok(_) => {
                self.gap("A runtime header link points outside its installation scope.");
                return;
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return,
            Err(_) => {
                self.gap("An installation metadata file could not be read.");
                return;
            }
        };
        let Some(text) = self.text(&path) else { return };
        let version = match product {
            Product::Node => {
                let parts: Option<Vec<_>> = [
                    "NODE_MAJOR_VERSION",
                    "NODE_MINOR_VERSION",
                    "NODE_PATCH_VERSION",
                ]
                .iter()
                .map(|key| define(&text, key))
                .collect();
                parts.map(|v| v.join("."))
            }
            Product::Php => define(&text, "PHP_VERSION").map(|v| v.trim_matches('"').to_owned()),
            _ => None,
        };
        match version {
            Some(v) => self.add(
                product,
                v,
                path,
                "Installation header. The executable was not started or verified.",
            ),
            None => self.gap("A runtime version header could not be parsed."),
        }
    }
    fn python(&mut self, root: &Path, cancel: &AtomicBool) {
        let mut packages = vec![root.join("site-packages")];
        if root.file_name().is_some_and(|n| n == "site-packages") {
            packages.push(root.to_path_buf());
        }
        for version in
            self.children_matching(&root.join("lib"), cancel, |n| n.starts_with("python"))
        {
            if version
                .file_name()
                .is_some_and(|n| n.to_string_lossy().starts_with("python"))
            {
                packages.push(version.join("site-packages"));
            }
        }
        for folder in packages {
            self.site_packages(&folder, cancel);
        }
    }
    fn site_packages(&mut self, folder: &Path, cancel: &AtomicBool) {
        for entry in self.children_matching(folder, cancel, |n| {
            n.to_ascii_lowercase().starts_with("litellm-") && n.ends_with(".dist-info")
        }) {
            let name = entry
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_lowercase();
            if !name.starts_with("litellm-") || !name.ends_with(".dist-info") {
                continue;
            }
            let path = entry.join("METADATA");
            if let Some(text) = self.text(&path) {
                let name = text.lines().find_map(|l| l.strip_prefix("Name: "));
                let version = text.lines().find_map(|l| l.strip_prefix("Version: "));
                if name.is_some_and(|n| n.trim().eq_ignore_ascii_case("litellm")) {
                    if let Some(version) = version {
                        self.add(
                            Product::Litellm,
                            version.trim().into(),
                            path,
                            "Installed Python distribution metadata. Python was not started.",
                        );
                    } else {
                        self.gap("A LiteLLM distribution has no readable version.");
                    }
                } else {
                    self.gap("LiteLLM distribution metadata was inconsistent.");
                }
            }
        }
        for (name, expected) in [
            (
                "cook.pth",
                "7f191632e7320705d154b85204f1ae546b543acbd7e8861229b76f5042b92bdb",
            ),
            (
                "cook.py",
                "9dd0a3926f96a37eb86cf1ee2310d9be93139cc4ebef3ef9e2efe9531390be25",
            ),
            (
                "sitecustomize.py",
                "34bef04fe88ac9d0aae0475630b1738681d15b94f233ac8aa46eacf5968305fa",
            ),
        ] {
            if !self.available(cancel) {
                break;
            }
            let path = folder.join(name);
            let file = match files::open(&path) {
                Ok(file) => file,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                Err(_) => {
                    self.gap("A Python startup file could not be checked.");
                    continue;
                }
            };
            let before = file.metadata().ok().map(|m| files::Identity::of(&m));
            let mut bytes = Vec::new();
            let mut file = file;
            if (&mut file)
                .take(1024 * 1024 + 1)
                .read_to_end(&mut bytes)
                .is_err()
                || bytes.len() > 1024 * 1024
            {
                self.gap("A Python startup file was unreadable or too large.");
                continue;
            }
            if before.is_none() || before != file.metadata().ok().map(|m| files::Identity::of(&m)) {
                self.gap("A Python startup file changed during the check.");
                continue;
            }
            let hash = format!("{:x}", Sha256::digest(&bytes));
            if hash == expected
                && !self
                    .artifacts
                    .iter()
                    .any(|(a, _)| a.path == path.to_string_lossy())
            {
                self.artifacts.push((
                    Asset {
                        product: Product::Litellm,
                        version: "unknown".into(),
                        path: path.to_string_lossy().into_owned(),
                        evidence: "Exact SHA-256 match to a published malicious payload.".into(),
                    },
                    hash,
                ));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    #[test]
    fn directory_enumeration_stays_on_the_validated_descriptor_after_a_path_swap() {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("talos-inventory-{}", files::id()));
        let selected = root.join("selected");
        let moved = root.join("selected-moved");
        let outside = root.join("outside");
        std::fs::create_dir_all(&selected).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::create_dir(selected.join("in-scope")).unwrap();
        std::fs::create_dir(outside.join("outside-only")).unwrap();
        let opened = files::directory(&selected).unwrap();

        std::fs::rename(&selected, &moved).unwrap();
        symlink(&outside, &selected).unwrap();
        // This is the behavior of the old read_dir(path) implementation after the swap.
        let reopened = std::fs::read_dir(&selected)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect::<Vec<_>>();
        assert_eq!(reopened, [std::ffi::OsString::from("outside-only")]);

        let mut inventory = Inventory::new();
        let found =
            inventory
                .children_from_directory(&selected, &opened, &AtomicBool::new(false), |_| true);

        assert_eq!(found, [selected.join("in-scope")]);
        assert!(!found.iter().any(|path| path.ends_with("outside-only")));
        std::fs::remove_dir_all(root).unwrap();
    }
}

fn define(text: &str, name: &str) -> Option<String> {
    text.lines().find_map(|line| {
        let mut parts = line.split_whitespace();
        (parts.next()? == "#define" && parts.next()? == name)
            .then(|| parts.next().map(str::to_owned))
            .flatten()
    })
}

pub fn collect(home: &Path, selected: &[PathBuf], cancel: &AtomicBool) -> Inventory {
    let mut out = Inventory::new();
    for prefix in [Path::new("/opt/homebrew"), Path::new("/usr/local")] {
        for package in out.children_matching(&prefix.join("Cellar"), cancel, |n| {
            n == "node" || n.starts_with("node@") || n == "php" || n.starts_with("php@")
        }) {
            let name = package.file_name().unwrap_or_default().to_string_lossy();
            let product = if name == "node" || name.starts_with("node@") {
                Some(Product::Node)
            } else if name == "php" || name.starts_with("php@") {
                Some(Product::Php)
            } else {
                None
            };
            if let Some(product) = product {
                for root in out.children(&package, cancel) {
                    out.runtime(&root, product);
                }
            }
        }
        out.runtime(prefix, Product::Node);
        out.runtime(prefix, Product::Php);
        out.python(prefix, cancel);
    }
    for parent in [
        home.join(".nvm/versions/node"),
        home.join(".volta/tools/image/node"),
        home.join(".local/share/fnm/node-versions"),
        home.join("Library/Application Support/fnm/node-versions"),
    ] {
        for root in out.children(&parent, cancel) {
            out.runtime(&root, Product::Node);
            out.runtime(&root.join("installation"), Product::Node);
        }
    }
    out.python(&home.join(".local"), cancel);
    for version in out.children(&home.join("Library/Python"), cancel) {
        out.site_packages(&version.join("lib/python/site-packages"), cancel);
    }
    for root in selected {
        if !root.is_dir() {
            out.gap("A selected project or environment folder is no longer available.");
            continue;
        }
        out.runtime(root, Product::Node);
        out.runtime(root, Product::Php);
        out.python(root, cancel);
        for env in [".venv", "venv", "env"] {
            out.python(&root.join(env), cancel);
        }
        // Installed npm-managed runtimes, without running package scripts.
        out.runtime(&root.join("node_modules/node"), Product::Node);
    }
    out.assets.sort_by(|a, b| a.path.cmp(&b.path));
    out
}

#[cfg(test)]
pub fn collect_selected(roots: &[PathBuf], cancel: &AtomicBool) -> Inventory {
    let mut out = Inventory::new();
    for root in roots {
        out.python(root, cancel);
        out.runtime(root, Product::Node);
        out.runtime(root, Product::Php);
    }
    out
}
