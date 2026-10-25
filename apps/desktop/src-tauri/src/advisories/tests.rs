#![allow(clippy::unwrap_used)]
use super::*;
use std::os::unix::fs::{PermissionsExt, symlink};

fn asset(product: Product, version: &str) -> Asset {
    Asset {
        product,
        version: version.into(),
        path: format!("/test/{product:?}/METADATA"),
        evidence: "Fixture metadata".into(),
    }
}
struct Scratch(PathBuf);
impl Scratch {
    fn new() -> Self {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("talos-advisory-{}", files::id()));
        std::fs::create_dir(&root).unwrap();
        std::fs::set_permissions(&root, std::fs::Permissions::from_mode(0o700)).unwrap();
        Self(root)
    }
    fn write(&self, path: &str, text: &str) -> PathBuf {
        let path = self.0.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, text).unwrap();
        path
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn emergency_catalog_matches_each_release_branch_and_patch_boundary() {
    let catalog = bundled().unwrap();
    assert!(catalog.iter().all(sources::valid));
    for (product, old, fixed) in [
        (Product::Php, "8.2.34", "8.2.35"),
        (Product::Php, "8.3.35", "8.3.36"),
        (Product::Php, "8.4.26", "8.4.27"),
        (Product::Php, "8.5.11", "8.5.12"),
        (Product::Node, "22.23.3", "22.23.4"),
        (Product::Node, "24.22.0", "24.22.1"),
        (Product::Node, "26.12.0", "26.12.1"),
        (Product::Litellm, "1.107.0", "1.107.1"),
    ] {
        let (found, unknown, _) = matches(&[asset(product, old)], &catalog, REVIEWED_AT);
        assert!(!found.is_empty(), "{product:?} {old}");
        assert_eq!(unknown, 0);
        let (found, unknown, _) = matches(&[asset(product, fixed)], &catalog, REVIEWED_AT);
        assert!(found.is_empty(), "{product:?} {fixed}");
        assert_eq!(unknown, 0);
    }
    assert!(
        matches(&[asset(Product::Litellm, "1.106.2")], &catalog, REVIEWED_AT)
            .0
            .is_empty()
    );
}

#[test]
fn version_semantics_preserve_patch_exclusions_and_unknown_syntax() {
    for (v, range, patched, expected) in [
        (
            "22.23.4",
            "22.x || 24.x",
            "^22.23.4 || ^24.22.1",
            Some(false),
        ),
        (
            "24.22.0",
            "22.x || 24.x",
            "^22.23.4 || ^24.22.1",
            Some(true),
        ),
        ("8.4.26", ">= 8.4.0, < 8.4.27", "", Some(true)),
        ("8.4.27", ">= 8.4.0, < 8.4.27", "", Some(false)),
        ("1.107.0", "=1.107.0", "", Some(true)),
        ("1.107.0-rc.1", "=1.107.0", "", None),
        ("1.0.0", "unsupported", "", None),
        ("1.0.0", "", "", None),
        ("bad", "*", "", None),
    ] {
        assert_eq!(
            version::affected(v, range, patched),
            expected,
            "{v} {range}"
        );
    }
}

#[test]
fn inventory_reads_metadata_without_executing_python_or_startup_files() {
    let dir = Scratch::new();
    dir.write(
        "lib/python3.14/site-packages/litellm-1.107.0.dist-info/METADATA",
        "Name: litellm\nVersion: 1.107.0\n",
    );
    dir.write(
        "lib/python3.14/site-packages/cook.pth",
        "import pathlib; pathlib.Path('/tmp/talos-should-never-run').touch()\n",
    );
    dir.write("include/node/node_version.h", "#define NODE_MAJOR_VERSION 24\n#define NODE_MINOR_VERSION 22\n#define NODE_PATCH_VERSION 0\n");
    let out = inventory::collect_selected(std::slice::from_ref(&dir.0), &AtomicBool::new(false));
    assert_eq!(out.assets.len(), 2);
    assert!(out.artifacts.is_empty());
    assert!(out.gaps.is_empty());
    assert!(
        out.assets
            .iter()
            .any(|a| a.product == Product::Litellm && a.version == "1.107.0")
    );
    assert!(
        out.assets
            .iter()
            .any(|a| a.product == Product::Node && a.version == "24.22.0")
    );
}

#[test]
fn linked_and_oversized_metadata_leave_coverage_gaps() {
    let dir = Scratch::new();
    let target = dir.write("outside", "Name: litellm\nVersion: 1.107.0\n");
    let folder = dir
        .0
        .join("lib/python3.14/site-packages/litellm-1.107.0.dist-info");
    std::fs::create_dir_all(&folder).unwrap();
    symlink(target, folder.join("METADATA")).unwrap();
    let out = inventory::collect_selected(std::slice::from_ref(&dir.0), &AtomicBool::new(false));
    assert!(out.assets.is_empty());
    assert!(!out.gaps.is_empty());
    std::fs::remove_file(folder.join("METADATA")).unwrap();
    std::fs::write(folder.join("METADATA"), "x".repeat(65537)).unwrap();
    let out = inventory::collect_selected(std::slice::from_ref(&dir.0), &AtomicBool::new(false));
    assert!(out.assets.is_empty());
    assert!(!out.gaps.is_empty());
}

#[test]
fn upstream_parsers_validate_sources_and_keep_branch_ranges() {
    let raw = serde_json::json!([{"state":"published","cve_id":"CVE-2026-109618","summary":"PHP issue","severity":"critical","html_url":"https://github.com/php/php-src/security/advisories/GHSA-test-test-test","withdrawn_at":null,"vulnerabilities":[{"package":{"name":"PHP"},"vulnerable_version_range":">=8.4.0, <8.4.27","patched_versions":"8.4.27"}]}]);
    let entries = sources::github(&raw, Product::Php).unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries.first().unwrap().fixed, "8.4.27");
    assert!(
        !matches(&[asset(Product::Php, "8.4.26")], &entries, REVIEWED_AT)
            .0
            .is_empty()
    );
    let mut wrong = raw.clone();
    wrong[0]["html_url"] = serde_json::json!("https://github.com.evil.example/php/php-src/");
    assert!(sources::github(&wrong, Product::Php).is_err());
    let mut withdrawn = raw;
    withdrawn[0]["withdrawn_at"] = serde_json::json!(REVIEWED_AT);
    assert!(
        sources::github(&withdrawn, Product::Php)
            .unwrap()
            .is_empty()
    );
    let raw = serde_json::json!({"1":{"cve":["CVE-2026-111497"],"description":"Node issue","severity":"high","vulnerable":"22.x || 24.x","patched":"^22.23.4 || ^24.22.1","ref":"https://nodejs.org/en/blog/vulnerability/october-2026-security-releases"}});
    let entries = sources::node(&raw).unwrap();
    assert!(
        matches(&[asset(Product::Node, "24.22.1")], &entries, REVIEWED_AT)
            .0
            .is_empty()
    );
    assert!(
        !matches(&[asset(Product::Node, "24.22.0")], &entries, REVIEWED_AT)
            .0
            .is_empty()
    );
}

#[test]
fn private_persistence_corruption_and_cancellation_are_visible() {
    let dir = Scratch::new();
    let cancel = AtomicBool::new(false);
    let mut stored = load(&dir.0).unwrap();
    stored.advisories = bundled().unwrap();
    save(&dir.0, &stored, &cancel).unwrap();
    let path = storage(&dir.0).unwrap();
    assert_eq!(
        std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o600
    );
    let original = std::fs::read(&path).unwrap();
    cancel.store(true, Ordering::SeqCst);
    assert!(save(&dir.0, &Stored::default(), &cancel).is_err());
    assert_eq!(std::fs::read(&path).unwrap(), original);
    std::fs::write(&path, "{").unwrap();
    assert!(load(&dir.0).is_err());
}

#[test]
fn stale_data_includes_missing_future_and_expired_dates() {
    let now = chrono::DateTime::parse_from_rfc3339(REVIEWED_AT)
        .unwrap()
        .with_timezone(&chrono::Utc);
    assert!(stale(None, now));
    assert!(stale(Some("bad"), now));
    assert!(stale(Some("2026-10-24T00:00:00Z"), now));
    assert!(stale(Some("2026-10-15T00:00:00Z"), now));
    assert!(!stale(Some(REVIEWED_AT), now));
}

#[test]
fn subsecond_future_advisory_timestamp_is_stale() {
    let now = chrono::DateTime::parse_from_rfc3339(REVIEWED_AT)
        .unwrap()
        .with_timezone(&chrono::Utc);
    let future = (now + chrono::Duration::milliseconds(500)).to_rfc3339();
    assert!(stale(Some(&future), now));
}

#[test]
fn npm_bare_versions_are_exact_and_partial_versions_stay_in_their_minor() {
    assert_eq!(version::affected("8.5.0", "8.5.0", ""), Some(true));
    assert_eq!(version::affected("8.5.1", "8.5.0", ""), Some(false));
    assert_eq!(version::affected("8.6.0", "8.5", ""), Some(false));
    assert_eq!(version::affected("8.5.9", "8.5", ""), Some(true));
}

#[test]
fn missing_node_titles_do_not_discard_valid_upstream_version_evidence() {
    let raw = serde_json::json!({"10":{"cve":["CVE-2016-5172"],"description":null,"severity":"high","vulnerable":"6.x","patched":"^6.9.0"}});
    let records = sources::node(&raw).unwrap();
    assert!(records.iter().all(sources::valid));
    assert!(
        !matches(&[asset(Product::Node, "6.8.0")], &records, REVIEWED_AT)
            .0
            .is_empty()
    );
    assert!(
        matches(&[asset(Product::Node, "6.9.0")], &records, REVIEWED_AT)
            .0
            .is_empty()
    );
}

#[test]
fn pagination_only_extracts_a_cursor_for_the_fixed_source_endpoint() {
    let link = "<https://api.github.com/repositories/1/security-advisories?after=Y3Vy%3D&per_page=100>; rel=\"next\"";
    assert_eq!(
        sources::next_cursor(Some(link)).unwrap().as_deref(),
        Some("Y3Vy%3D")
    );
    assert_eq!(sources::next_cursor(None).unwrap(), None);
    assert!(sources::next_cursor(Some("<https://evil.example/>; rel=\"next\"")).is_err());
    assert!(
        sources::next_cursor(Some(
            "<https://evil.example/?after=bad#fragment>; rel=\"next\""
        ))
        .is_err()
    );
}

#[test]
fn notifications_only_describe_new_current_urgent_matches() {
    let findings = matches(
        &[asset(Product::Litellm, "1.107.0")],
        &bundled().unwrap(),
        REVIEWED_AT,
    )
    .0;
    let report = Report {
        checked_at: REVIEWED_AT.into(),
        assets: Vec::new(),
        findings,
        gaps: Vec::new(),
        unevaluated: 0,
    };
    assert!(new_urgent(None, &report));
    assert!(!new_urgent(Some(&report), &report));
    let mut old = report.clone();
    for f in &mut old.findings {
        f.current = false;
    }
    assert!(!new_urgent(None, &old));
}

#[test]
fn cancelled_update_preserves_the_previous_download_and_report() {
    let dir = Scratch::new();
    let stored = Stored {
        schema_version: 1,
        downloaded_at: Some(REVIEWED_AT.into()),
        advisories: bundled().unwrap(),
        ..Stored::default()
    };
    save(&dir.0, &stored, &AtomicBool::new(false)).unwrap();
    let path = storage(&dir.0).unwrap();
    let bytes = std::fs::read(&path).unwrap();
    assert!(update(&dir.0, &dir.0, &AtomicBool::new(true)).is_err());
    assert_eq!(std::fs::read(&path).unwrap(), bytes);
}

#[test]
fn a_status_read_does_not_create_app_data() {
    let dir = Scratch::new();
    let missing = dir.0.join("absent");
    assert!(status(&missing, false).unwrap().report.is_none());
    assert!(!missing.exists());
}

#[test]
fn windows_only_node_advisories_do_not_flag_a_mac_installation() {
    let raw = serde_json::json!({"154":{"cve":["CVE-2025-27210"],"description":"Windows path issue","severity":"high","vulnerable":"24.x","patched":"^24.4.1","affectedEnvironments":["win32"]}});
    assert!(sources::node(&raw).unwrap().is_empty());
}

#[test]
fn unrelated_library_links_are_outside_the_inventory_and_scoped_headers_deduplicate() {
    let dir = Scratch::new();
    let metadata = dir.write("Cellar/node/24.22.1/include/node/node_version.h", "#define NODE_MAJOR_VERSION 24\n#define NODE_MINOR_VERSION 22\n#define NODE_PATCH_VERSION 1\n");
    std::fs::create_dir_all(dir.0.join("include")).unwrap();
    symlink(metadata.parent().unwrap(), dir.0.join("include/node")).unwrap();
    std::fs::create_dir_all(dir.0.join("lib")).unwrap();
    symlink("/outside", dir.0.join("lib/unrelated-library")).unwrap();
    let out = inventory::collect_selected(
        &[dir.0.clone(), dir.0.join("Cellar/node/24.22.1")],
        &AtomicBool::new(false),
    );
    assert_eq!(out.assets.len(), 1);
    assert!(out.gaps.is_empty());
}

#[test]
fn incomplete_rechecks_retain_previous_evidence_without_duplicates() {
    let findings = matches(
        &[asset(Product::Litellm, "1.107.0")],
        &bundled().unwrap(),
        REVIEWED_AT,
    )
    .0;
    let previous = Report {
        checked_at: REVIEWED_AT.into(),
        assets: Vec::new(),
        findings,
        gaps: Vec::new(),
        unevaluated: 0,
    };
    let mut next = Vec::new();
    retain_unresolved(&mut next, Some(&previous), true);
    assert_eq!(next.len(), 1);
    assert!(!next.first().unwrap().current);
    retain_unresolved(&mut next, Some(&previous), true);
    assert_eq!(next.len(), 1);
    let mut complete = Vec::new();
    retain_unresolved(&mut complete, Some(&previous), false);
    assert!(complete.is_empty());
}

#[test]
fn large_match_sets_are_bounded_before_allocating_each_finding() {
    let prototype = bundled()
        .unwrap()
        .into_iter()
        .find(|a| a.product == Product::Litellm)
        .unwrap();
    let advisories: Vec<_> = (0..2000)
        .map(|i| Advisory {
            id: format!("TALOS-FIXTURE-{i}"),
            ..prototype.clone()
        })
        .collect();
    let assets: Vec<_> = (0..3)
        .map(|i| Asset {
            path: format!("/fixture/{i}"),
            ..asset(Product::Litellm, "1.107.0")
        })
        .collect();
    let (found, unknown, limited) = matches(&assets, &advisories, REVIEWED_AT);
    assert_eq!(found.len(), 4096);
    assert_eq!(unknown, 0);
    assert!(limited);
}
