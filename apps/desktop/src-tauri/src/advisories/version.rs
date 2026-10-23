use semver::{Version, VersionReq};
use std::sync::OnceLock;

fn range(version: &Version, raw: &str) -> Option<bool> {
    if raw.trim().is_empty() {
        return None;
    }
    static SPACES: OnceLock<Option<regex::Regex>> = OnceLock::new();
    let spaces = SPACES
        .get_or_init(|| regex::Regex::new(r"([<>=~^]+)\s+").ok())
        .as_ref()?;
    let mut unknown = false;
    for branch in raw.split("||") {
        let compact = spaces.replace_all(branch.trim(), "$1");
        let normalized = compact
            .replace(',', " ")
            .split_whitespace()
            .map(|token| {
                // npm's bare full versions are exact; Cargo's default is caret.
                // Bare partial versions describe that minor/major only.
                let numeric = token
                    .split('.')
                    .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()));
                if numeric {
                    match token.split('.').count() {
                        3 => format!("={token}"),
                        1 | 2 => format!("{token}.*"),
                        _ => token.into(),
                    }
                } else {
                    token.into()
                }
            })
            .collect::<Vec<_>>()
            .join(",");
        match VersionReq::parse(&normalized) {
            Ok(req) if req.matches(version) => return Some(true),
            Ok(_) => {}
            Err(_) => unknown = true,
        }
    }
    if unknown { None } else { Some(false) }
}

/// Unsupported syntax and prereleases remain unevaluated, never silently safe.
pub fn affected(version: &str, vulnerable: &str, patched: &str) -> Option<bool> {
    let version = Version::parse(version.strip_prefix('v').unwrap_or(version)).ok()?;
    if !version.pre.is_empty() {
        return None;
    }
    // Node's upstream database often marks an entire major vulnerable and supplies
    // a separate patched range. Patch exclusions must be applied before matching.
    if !patched.is_empty() {
        match range(&version, patched) {
            Some(true) => return Some(false),
            None => return None,
            _ => {}
        }
    }
    range(&version, vulnerable)
}
