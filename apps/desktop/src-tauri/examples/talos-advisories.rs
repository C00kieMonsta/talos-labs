//! Read-only inventory smoke test. --update fetches fixed public sources into a private temp folder.
use std::os::unix::fs::PermissionsExt;
use std::sync::atomic::AtomicBool;
use talos_desktop_lib::advisories;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let data = std::env::temp_dir()
        .canonicalize()?
        .join(format!("talos-advisory-smoke-{}", std::process::id()));
    std::fs::create_dir(&data)?;
    std::fs::set_permissions(&data, std::fs::Permissions::from_mode(0o700))?;
    let home = dirs::home_dir().ok_or("home unavailable")?.canonicalize()?;
    let cancel = AtomicBool::new(false);
    let result = if std::env::args().any(|a| a == "--update") {
        advisories::update(&data, &home, &cancel)
    } else {
        advisories::scan(&data, &home, None, false, &cancel)
    };
    let status = advisories::status(&data, false);
    if result.is_ok() && std::env::args().any(|a| a == "--preview-updates") {
        let preview = advisories::updates::preview(&data, advisories::Product::Node, &cancel)?;
        println!(
            "{}",
            serde_json::json!({"readOnlyUpdatePreview":true,"installations":preview.items.iter().map(|i|serde_json::json!({"manager":i.manager,"from":i.version,"to":i.target,"reason":i.reason})).collect::<Vec<_>>()})
        );
    }
    let _ = std::fs::remove_dir_all(&data);
    result?;
    if let Some(report) = status?.report {
        println!(
            "{}",
            serde_json::json!({"installations":report.assets.len(),"findings":report.findings.len(),"gaps":report.gaps,"unevaluated":report.unevaluated,"sampleIds":report.findings.iter().map(|f| &f.advisory.id).collect::<std::collections::BTreeSet<_>>().into_iter().take(12).collect::<Vec<_>>()})
        );
    }
    Ok(())
}
