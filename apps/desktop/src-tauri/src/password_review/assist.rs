//! Fixed local actions used by the password assistant. Models never receive credential values.
use super::*;
use rand::RngExt;
use serde::Deserialize;

#[derive(Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkflowStatus {
    #[default]
    Ready,
    Prepared,
    Opened,
    SelfConfirmed,
    Deferred,
}

pub(super) struct WorkItem {
    pub status: WorkflowStatus,
    pub replacement: Option<Zeroizing<String>>,
}

fn check_revision(registry: &Registry, revision: u64) -> Result<(), String> {
    if registry.revision == revision {
        Ok(())
    } else {
        Err("stale_review".into())
    }
}

pub(super) fn replacement() -> Zeroizing<String> {
    const LETTERS: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%*-_";
    loop {
        let mut rng = rand::rng();
        let value = Zeroizing::new(
            (0..24)
                .filter_map(|_| {
                    LETTERS
                        .get(rng.random_range(0..LETTERS.len()))
                        .map(|b| char::from(*b))
                })
                .collect::<String>(),
        );
        if value.bytes().any(|b| b.is_ascii_uppercase())
            && value.bytes().any(|b| b.is_ascii_lowercase())
            && value.bytes().any(|b| b.is_ascii_digit())
            && value.bytes().any(|b| !b.is_ascii_alphanumeric())
        {
            return value;
        }
    }
}

pub(super) fn invalidate_browser(registry: &mut Registry) {
    if let Some(bridge) = registry.browser.as_ref() {
        bridge.revoke();
    }
}

fn saved_report(registry: &mut Registry) -> PasswordReviewReport {
    registry.revision = registry.revision.saturating_add(1);
    let report = make_report(registry);
    registry.report = Some(report.clone());
    report
}

#[tauri::command]
pub fn password_review_prefer_source(
    window: Window,
    state: State<'_, PasswordReviewState>,
    revision: u64,
    source: String,
    confirmed: bool,
) -> Result<PasswordReviewReport, String> {
    ensure_main(&window)?;
    if !confirmed {
        return Err("confirmation_required".into());
    }
    let source = Source::parse(&source).ok_or("invalid_source")?;
    let mut registry = lock(&state);
    check_revision(&registry, revision)?;
    if registry
        .work
        .values()
        .any(|work| work.replacement.is_some() || work.status == WorkflowStatus::SelfConfirmed)
    {
        return Err("pending_changes".into());
    }
    registry.work.clear();
    for group in &mut registry.groups {
        if group.variants.len() <= 1 {
            continue;
        }
        let matches = group
            .variants
            .iter()
            .filter(|variant| variant.records.iter().any(|record| record.source == source))
            .collect::<Vec<_>>();
        if matches.len() == 1 {
            group.selected_variant_id = matches.first().map(|v| v.id.clone());
        }
    }
    invalidate_browser(&mut registry);
    Ok(saved_report(&mut registry))
}

#[tauri::command]
pub fn password_review_generate(
    window: Window,
    state: State<'_, PasswordReviewState>,
    revision: u64,
    account_id: String,
) -> Result<PasswordReviewReport, String> {
    ensure_main(&window)?;
    let mut registry = lock(&state);
    check_revision(&registry, revision)?;
    let group = registry
        .groups
        .iter()
        .find(|g| g.id == account_id)
        .ok_or("unknown_account")?;
    if group.selected_variant_id.is_none() {
        return Err("unresolved_conflicts".into());
    }
    if registry
        .work
        .get(&account_id)
        .is_some_and(|w| w.status == WorkflowStatus::SelfConfirmed)
    {
        return Err("already_confirmed".into());
    }
    invalidate_browser(&mut registry);
    registry.work.insert(
        account_id,
        WorkItem {
            status: WorkflowStatus::Prepared,
            replacement: Some(replacement()),
        },
    );
    Ok(saved_report(&mut registry))
}

/// Clipboard output is explicit. Clear only our own unchanged clipboard entry after 30 seconds.
#[cfg(target_os = "macos")]
pub(super) fn copy_private(app: &AppHandle, value: &str) -> Result<(), String> {
    use objc2_app_kit::{NSPasteboard, NSPasteboardTypeString};
    use objc2_foundation::NSString;
    let pasteboard = NSPasteboard::generalPasteboard();
    pasteboard.clearContents();
    if !pasteboard.setString_forType(&NSString::from_str(value), unsafe {
        NSPasteboardTypeString
    }) {
        return Err("clipboard_unavailable".into());
    }
    let change = pasteboard.changeCount();
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(30));
        let _ = handle.run_on_main_thread(move || {
            let board = NSPasteboard::generalPasteboard();
            if board.changeCount() == change {
                board.clearContents();
            }
        });
    });
    Ok(())
}
#[cfg(not(target_os = "macos"))]
pub(super) fn copy_private(_app: &AppHandle, _value: &str) -> Result<(), String> {
    Err("not_supported".into())
}

#[tauri::command]
pub fn password_review_copy_replacement(
    window: Window,
    app: AppHandle,
    state: State<'_, PasswordReviewState>,
    revision: u64,
    account_id: String,
) -> Result<(), String> {
    ensure_main(&window)?;
    let registry = lock(&state);
    check_revision(&registry, revision)?;
    let value = registry
        .work
        .get(&account_id)
        .and_then(|w| w.replacement.as_ref())
        .ok_or("replacement_required")?;
    copy_private(&app, value)
}

#[tauri::command]
pub fn password_review_progress(
    window: Window,
    state: State<'_, PasswordReviewState>,
    revision: u64,
    account_id: String,
    status: WorkflowStatus,
    confirmed: bool,
    used_replacement: Option<bool>,
) -> Result<PasswordReviewReport, String> {
    ensure_main(&window)?;
    let mut registry = lock(&state);
    check_revision(&registry, revision)?;
    if !registry.groups.iter().any(|g| g.id == account_id) {
        return Err("unknown_account".into());
    }
    if !matches!(
        status,
        WorkflowStatus::SelfConfirmed | WorkflowStatus::Deferred | WorkflowStatus::Ready
    ) {
        return Err("invalid_status".into());
    }
    if status == WorkflowStatus::SelfConfirmed && !confirmed {
        return Err("confirmation_required".into());
    }
    if registry
        .work
        .get(&account_id)
        .is_some_and(|w| w.status == WorkflowStatus::SelfConfirmed)
    {
        return Err("already_confirmed".into());
    }
    let entry = registry.work.entry(account_id).or_insert(WorkItem {
        status: WorkflowStatus::Ready,
        replacement: None,
    });
    if status == WorkflowStatus::SelfConfirmed && !used_replacement.unwrap_or(false) {
        entry.replacement = None;
    }
    entry.status = status;
    invalidate_browser(&mut registry);
    Ok(saved_report(&mut registry))
}

#[tauri::command]
pub fn password_review_open_change(
    window: Window,
    app: AppHandle,
    state: State<'_, PasswordReviewState>,
    revision: u64,
    account_id: String,
) -> Result<PasswordReviewReport, String> {
    ensure_main(&window)?;
    let mut registry = lock(&state);
    check_revision(&registry, revision)?;
    let group = registry
        .groups
        .iter()
        .find(|g| g.id == account_id)
        .ok_or("unknown_account")?;
    let url = super::routes::change_url(&group.url).ok_or("https_required")?;
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|_| "site_unavailable")?;
    let entry = registry.work.entry(account_id).or_insert(WorkItem {
        status: WorkflowStatus::Ready,
        replacement: None,
    });
    if entry.status != WorkflowStatus::SelfConfirmed {
        entry.status = WorkflowStatus::Opened;
    }
    Ok(saved_report(&mut registry))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn generated_values_are_unique_and_meet_the_authored_policy() {
        let values = (0..500).map(|_| replacement()).collect::<Vec<_>>();
        let unique = values.iter().map(|v| v.as_str()).collect::<HashSet<_>>();
        assert_eq!(unique.len(), 500);
        assert!(values.iter().all(|v| v.len() == 24 && !weak_password(v)));
    }
}

#[cfg(test)]
mod export_workflow_tests {
    use super::*;
    #[test]
    fn only_user_confirmed_replacements_enter_the_reviewed_export() {
        let mut registry = Registry::default();
        registry.imports.insert(
            Source::Apple,
            parse_import(
                b"url,username,password\nhttps://example.test/,user,OriginalSecret75!\n",
                Source::Apple,
            )
            .unwrap(),
        );
        refresh(&mut registry);
        let id = registry.groups.first().unwrap().id.clone();
        registry.work.insert(
            id.clone(),
            WorkItem {
                status: WorkflowStatus::Prepared,
                replacement: Some(Zeroizing::new("ReplacementSecret75!".into())),
            },
        );
        let (bytes, _, _) = export_bytes(&registry, Source::Apple).unwrap();
        assert!(
            std::str::from_utf8(&bytes)
                .unwrap()
                .contains("OriginalSecret75!")
        );
        registry.work.get_mut(&id).unwrap().status = WorkflowStatus::SelfConfirmed;
        let (bytes, _, _) = export_bytes(&registry, Source::Apple).unwrap();
        let text = std::str::from_utf8(&bytes).unwrap();
        assert!(text.contains("ReplacementSecret75!"));
        assert!(!text.contains("OriginalSecret75!"));
        assert!(
            !serde_json::to_string(&make_report(&registry))
                .unwrap()
                .contains("ReplacementSecret75!")
        );
        registry.work.get_mut(&id).unwrap().replacement = None;
        assert_eq!(
            export_bytes(&registry, Source::Apple).err().as_deref(),
            Some("credentials_need_refresh")
        );
    }
}
