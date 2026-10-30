//! Local import and reconciliation of password-manager exports.
//!
//! Credential values live in a short-lived native session only. The serialized report contains
//! identifiers, site labels, and risk counts, never password values or password-derived hashes.

pub mod assist;
pub mod breach;
pub mod browser;
mod routes;

use rand::RngCore;
use serde::Serialize;
use std::{
    collections::{BTreeMap, HashSet},
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::Path,
    sync::Mutex,
};
use tauri::{AppHandle, State, Window};
use tauri_plugin_opener::OpenerExt;
use zeroize::Zeroizing;

const MAX_IMPORT_BYTES: u64 = 32 * 1024 * 1024;
const MAX_ROWS: usize = 10_001;
const MAX_COLUMNS: usize = 64;
const MAX_FIELD_BYTES: usize = 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Apple,
    Chrome,
}

impl Source {
    fn parse(value: &str) -> Option<Self> {
        match value {
            "apple" => Some(Self::Apple),
            "chrome" => Some(Self::Chrome),
            _ => None,
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Apple => "Apple Passwords",
            Self::Chrome => "Chrome",
        }
    }
}

struct Credential {
    source: Source,
    url: String,
    title: String,
    username: Zeroizing<String>,
    password: Zeroizing<String>,
    notes: Zeroizing<String>,
    extra_fields: Vec<(String, Zeroizing<String>)>,
}

struct SecretKey(Zeroizing<String>);

impl PartialEq for SecretKey {
    fn eq(&self, other: &Self) -> bool {
        self.0.as_str() == other.0.as_str()
    }
}
impl Eq for SecretKey {}
impl PartialOrd for SecretKey {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for SecretKey {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        self.0.as_str().cmp(other.0.as_str())
    }
}

impl Credential {
    fn has_unsupported_fields(&self) -> bool {
        self.extra_fields.iter().any(|(_, value)| !value.is_empty())
    }
}

struct Import {
    records: Vec<Credential>,
    skipped: usize,
    unsupported_rows: usize,
    imported_at: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordReviewSource {
    source: Source,
    count: usize,
    skipped: usize,
    unsupported_rows: usize,
    imported_at: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordReviewVariant {
    id: String,
    sources: Vec<Source>,
    weak: bool,
    reuse_count: usize,
    unsupported_fields: Vec<String>,
    exposure: breach::Exposure,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordReviewAccount {
    id: String,
    title: String,
    url: String,
    username: String,
    variants: Vec<PasswordReviewVariant>,
    selected_variant_id: Option<String>,
    priority: u8,
    workflow: assist::WorkflowStatus,
    has_replacement: bool,
    fill_origins: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordReviewSummary {
    accounts: usize,
    entries: usize,
    duplicates: usize,
    conflicts: usize,
    weak: usize,
    reused: usize,
    unsupported: usize,
    exposed: usize,
    breach_checked: usize,
    self_confirmed: usize,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordReviewReport {
    revision: u64,
    sources: Vec<PasswordReviewSource>,
    accounts: Vec<PasswordReviewAccount>,
    summary: PasswordReviewSummary,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordReviewExportResult {
    saved: bool,
    count: usize,
    unsupported: usize,
}

struct GroupVariant {
    id: String,
    password: Zeroizing<String>,
    records: Vec<Credential>,
    weak: bool,
    reuse_count: usize,
    unsupported_fields: Vec<String>,
}

struct Group {
    id: String,
    url: String,
    title: String,
    username: String,
    variants: Vec<GroupVariant>,
    selected_variant_id: Option<String>,
    priority: u8,
}

#[derive(Default)]
struct Registry {
    revision: u64,
    imports: BTreeMap<Source, Import>,
    groups: Vec<Group>,
    report: Option<PasswordReviewReport>,
    exposures: BTreeMap<String, breach::Exposure>,
    work: BTreeMap<String, assist::WorkItem>,
    breach_job: Option<std::sync::Arc<std::sync::atomic::AtomicBool>>,
    browser: Option<browser::BridgeHandle>,
}

#[derive(Default)]
pub struct PasswordReviewState(Mutex<Registry>);

fn lock(state: &PasswordReviewState) -> std::sync::MutexGuard<'_, Registry> {
    state
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn opaque_id() -> String {
    let mut bytes = [0u8; 16];
    rand::rng().fill_bytes(&mut bytes);
    let mut id = String::with_capacity(32);
    for byte in bytes {
        use std::fmt::Write as _;
        let _ = write!(id, "{byte:02x}");
    }
    id
}

fn normalized_url(value: &str) -> Option<String> {
    let parsed = url::Url::parse(value.trim()).ok()?;
    if !matches!(parsed.scheme(), "https" | "http")
        || parsed.host_str().is_none()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return None;
    }
    let mut normalized = parsed;
    normalized.set_fragment(None);
    Some(normalized.to_string())
}

fn site_title(title: &str, url: &str) -> String {
    if !title.trim().is_empty() {
        return title.trim().chars().take(160).collect();
    }
    url::Url::parse(url)
        .ok()
        .and_then(|parsed| parsed.host_str().map(str::to_owned))
        .unwrap_or_else(|| "Saved account".to_owned())
}

fn safe_origin(url: &str) -> String {
    url::Url::parse(url)
        .ok()
        .and_then(|parsed| {
            let host = parsed.host_str()?;
            Some(format!(
                "{}://{}{}",
                parsed.scheme(),
                host,
                parsed
                    .port()
                    .map(|port| format!(":{port}"))
                    .unwrap_or_default()
            ))
        })
        .unwrap_or_default()
}

/// Conservative local heuristic. This is a triage signal, not a strength guarantee.
fn weak_password(password: &str) -> bool {
    if password.chars().count() < 12 {
        return true;
    }
    let folded = Zeroizing::new(password.to_lowercase());
    if [
        "password", "qwerty", "letmein", "welcome", "admin", "123456",
    ]
    .iter()
    .any(|needle| folded.contains(needle))
    {
        return true;
    }
    let bytes = password.as_bytes();
    let mut characters = password.chars();
    let first = characters.next();
    let all_same = first.is_some_and(|first| characters.all(|character| character == first));
    let sequential = bytes.windows(4).any(|window| {
        window.windows(2).all(|pair| {
            pair.first().zip(pair.get(1)).is_some_and(|(a, b)| {
                (*a as u32).checked_add(1) == Some(*b as u32)
                    || (*a as u32).checked_sub(1) == Some(*b as u32)
            })
        })
    });
    all_same || sequential
}

fn build_groups(imports: &BTreeMap<Source, Import>) -> Vec<Group> {
    let mut groups: Vec<Group> = Vec::new();
    let mut accounts: std::collections::HashMap<(String, String), usize> =
        std::collections::HashMap::new();
    let mut variants: Vec<BTreeMap<SecretKey, usize>> = Vec::new();
    for import in imports.values() {
        for credential in &import.records {
            let account_key = (credential.url.clone(), credential.username.to_string());
            let index = match accounts.get(&account_key).copied() {
                Some(index) => index,
                None => {
                    groups.push(Group {
                        id: opaque_id(),
                        url: credential.url.clone(),
                        title: site_title(&credential.title, &credential.url),
                        username: credential.username.to_string(),
                        variants: Vec::new(),
                        selected_variant_id: None,
                        priority: 0,
                    });
                    let index = groups.len() - 1;
                    accounts.insert(account_key, index);
                    variants.push(BTreeMap::new());
                    index
                }
            };
            let Some(group) = groups.get_mut(index) else {
                continue;
            };
            if group.title == site_title(&group.url, &group.url)
                && !credential.title.trim().is_empty()
            {
                group.title = site_title(&credential.title, &credential.url);
            }
            let secret_key = SecretKey(Zeroizing::new(credential.password.to_string()));
            let variant_index = variants
                .get(index)
                .and_then(|map| map.get(&secret_key))
                .copied();
            if let Some(variant_index) = variant_index {
                if let Some(variant) = group.variants.get_mut(variant_index) {
                    variant.records.push(Credential {
                        source: credential.source,
                        url: credential.url.clone(),
                        title: credential.title.clone(),
                        username: Zeroizing::new(credential.username.to_string()),
                        password: Zeroizing::new(credential.password.to_string()),
                        notes: Zeroizing::new(credential.notes.to_string()),
                        extra_fields: credential
                            .extra_fields
                            .iter()
                            .map(|(key, value)| (key.clone(), Zeroizing::new(value.to_string())))
                            .collect(),
                    });
                    variant.weak = weak_password(&credential.password);
                    for field in credential
                        .extra_fields
                        .iter()
                        .filter(|(_, value)| !value.is_empty())
                        .map(|(key, _)| key.clone())
                    {
                        if !variant.unsupported_fields.contains(&field) {
                            variant.unsupported_fields.push(field);
                        }
                    }
                }
            } else {
                let variant_id = opaque_id();
                let next_variant_index = group.variants.len();
                group.variants.push(GroupVariant {
                    id: variant_id.clone(),
                    password: Zeroizing::new(credential.password.to_string()),
                    records: vec![Credential {
                        source: credential.source,
                        url: credential.url.clone(),
                        title: credential.title.clone(),
                        username: Zeroizing::new(credential.username.to_string()),
                        password: Zeroizing::new(credential.password.to_string()),
                        notes: Zeroizing::new(credential.notes.to_string()),
                        extra_fields: credential
                            .extra_fields
                            .iter()
                            .map(|(key, value)| (key.clone(), Zeroizing::new(value.to_string())))
                            .collect(),
                    }],
                    weak: weak_password(&credential.password),
                    reuse_count: 0,
                    unsupported_fields: credential
                        .extra_fields
                        .iter()
                        .filter(|(_, value)| !value.is_empty())
                        .map(|(key, _)| key.clone())
                        .collect(),
                });
                if let Some(map) = variants.get_mut(index) {
                    map.insert(secret_key, next_variant_index);
                }
            }
        }
    }

    let mut password_owners: BTreeMap<SecretKey, HashSet<usize>> = BTreeMap::new();
    for (group_index, group) in groups.iter().enumerate() {
        for variant in &group.variants {
            password_owners
                .entry(SecretKey(Zeroizing::new(variant.password.to_string())))
                .or_default()
                .insert(group_index);
        }
    }
    for (group_index, group) in groups.iter_mut().enumerate() {
        for variant in &mut group.variants {
            variant.reuse_count = password_owners
                .get(&SecretKey(Zeroizing::new(variant.password.to_string())))
                .map(|owners| {
                    owners
                        .len()
                        .saturating_sub(usize::from(owners.contains(&group_index)))
                })
                .unwrap_or(0);
        }
        if group.variants.len() == 1 {
            group.selected_variant_id = group.variants.first().map(|variant| variant.id.clone());
        }
        let conflict = group.variants.len() > 1;
        let weak = group.variants.iter().any(|variant| variant.weak);
        let reused = group.variants.iter().any(|variant| variant.reuse_count > 0);
        group.priority = if conflict || reused {
            1
        } else if weak {
            2
        } else {
            3
        };
    }
    groups.sort_by(|left, right| {
        left.priority
            .cmp(&right.priority)
            .then_with(|| left.title.cmp(&right.title))
    });
    groups
}

fn make_report(registry: &Registry) -> PasswordReviewReport {
    let accounts: Vec<PasswordReviewAccount> = registry
        .groups
        .iter()
        .map(|group| PasswordReviewAccount {
            id: group.id.clone(),
            title: group.title.clone(),
            url: safe_origin(&group.url),
            username: group.username.clone(),
            variants: group
                .variants
                .iter()
                .map(|variant| PasswordReviewVariant {
                    id: variant.id.clone(),
                    sources: {
                        let mut sources = variant
                            .records
                            .iter()
                            .map(|record| record.source)
                            .collect::<HashSet<_>>()
                            .into_iter()
                            .collect::<Vec<_>>();
                        sources.sort();
                        sources
                    },
                    weak: variant.weak,
                    reuse_count: variant.reuse_count,
                    unsupported_fields: variant.unsupported_fields.clone(),
                    exposure: registry
                        .exposures
                        .get(&variant.id)
                        .cloned()
                        .unwrap_or_default(),
                })
                .collect(),
            selected_variant_id: group.selected_variant_id.clone(),
            priority: group.priority,
            fill_origins: routes::fill_origins(&group.url),
            workflow: registry
                .work
                .get(&group.id)
                .map(|item| item.status)
                .unwrap_or_default(),
            has_replacement: registry
                .work
                .get(&group.id)
                .is_some_and(|item| item.replacement.is_some()),
        })
        .collect();
    let entries: usize = registry
        .imports
        .values()
        .map(|import| import.records.len())
        .sum();
    let duplicates =
        entries.saturating_sub(accounts.iter().map(|account| account.variants.len()).sum());
    let conflicts = accounts
        .iter()
        .filter(|account| account.variants.len() > 1)
        .count();
    let weak = accounts
        .iter()
        .filter(|account| account.variants.iter().any(|variant| variant.weak))
        .count();
    let reused = accounts
        .iter()
        .filter(|account| {
            account
                .variants
                .iter()
                .any(|variant| variant.reuse_count > 0)
        })
        .count();
    let unsupported = accounts
        .iter()
        .filter(|account| {
            account
                .variants
                .iter()
                .any(|variant| !variant.unsupported_fields.is_empty())
        })
        .count();
    PasswordReviewReport {
        revision: registry.revision,
        sources: registry
            .imports
            .iter()
            .map(|(source, import)| PasswordReviewSource {
                source: *source,
                count: import.records.len(),
                skipped: import.skipped,
                unsupported_rows: import.unsupported_rows,
                imported_at: import.imported_at.clone(),
            })
            .collect(),
        accounts: accounts.clone(),
        summary: PasswordReviewSummary {
            accounts: accounts.len(),
            entries,
            duplicates,
            conflicts,
            weak,
            reused,
            unsupported,
            exposed: accounts
                .iter()
                .filter(|a| {
                    a.variants
                        .iter()
                        .any(|v| v.exposure.status == breach::ExposureStatus::Exposed)
                })
                .count(),
            breach_checked: accounts
                .iter()
                .filter(|a| {
                    a.variants.iter().all(|v| {
                        matches!(
                            v.exposure.status,
                            breach::ExposureStatus::Exposed | breach::ExposureStatus::NotFound
                        )
                    })
                })
                .count(),
            self_confirmed: accounts
                .iter()
                .filter(|a| a.workflow == assist::WorkflowStatus::SelfConfirmed)
                .count(),
        },
    }
}

fn reset_assistance(registry: &mut Registry) {
    if let Some(cancel) = registry.breach_job.take() {
        cancel.store(true, std::sync::atomic::Ordering::SeqCst);
    }
    if let Some(bridge) = registry.browser.take() {
        bridge.close();
    }
    registry.exposures.clear();
    registry.work.clear();
}

fn refresh(registry: &mut Registry) {
    reset_assistance(registry);
    registry.groups = build_groups(&registry.imports);
    registry.revision = registry.revision.saturating_add(1);
    registry.report = Some(make_report(registry));
}

fn csv_rows(bytes: &[u8]) -> Result<Vec<Vec<Zeroizing<String>>>, String> {
    if bytes.len() as u64 > MAX_IMPORT_BYTES || bytes.contains(&0) {
        return Err("invalid_csv".to_owned());
    }
    let text = std::str::from_utf8(bytes).map_err(|_| "invalid_csv".to_owned())?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut field = Zeroizing::new(String::new());
    let mut chars = text.chars().peekable();
    let mut quoted = false;
    let mut after_quote = false;
    while let Some(ch) = chars.next() {
        if quoted {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    quoted = false;
                    after_quote = true;
                }
            } else {
                field.push(ch);
            }
        } else if after_quote {
            match ch {
                ',' => {
                    row.push(Zeroizing::new(std::mem::take(&mut *field)));
                    after_quote = false;
                }
                '\r' | '\n' => {
                    if ch == '\r' && chars.peek() == Some(&'\n') {
                        chars.next();
                    }
                    row.push(Zeroizing::new(std::mem::take(&mut *field)));
                    rows.push(std::mem::take(&mut row));
                    after_quote = false;
                    if rows.len() > MAX_ROWS {
                        return Err("too_many_rows".to_owned());
                    }
                }
                ' ' | '\t' => {}
                _ => return Err("invalid_csv".to_owned()),
            }
        } else {
            match ch {
                '"' if field.is_empty() => quoted = true,
                '"' => return Err("invalid_csv".to_owned()),
                ',' => row.push(Zeroizing::new(std::mem::take(&mut *field))),
                '\r' | '\n' => {
                    if ch == '\r' && chars.peek() == Some(&'\n') {
                        chars.next();
                    }
                    row.push(Zeroizing::new(std::mem::take(&mut *field)));
                    rows.push(std::mem::take(&mut row));
                    if rows.len() > MAX_ROWS {
                        return Err("too_many_rows".to_owned());
                    }
                }
                _ => field.push(ch),
            }
        }
        if field.len() > MAX_FIELD_BYTES || row.len() > MAX_COLUMNS {
            return Err("csv_limit".to_owned());
        }
    }
    if quoted {
        return Err("invalid_csv".to_owned());
    }
    if !field.is_empty() || !row.is_empty() || after_quote {
        row.push(field);
        rows.push(row);
    }
    if rows.len() > MAX_ROWS {
        return Err("too_many_rows".to_owned());
    }
    Ok(rows)
}

fn header_index(
    headers: &[Zeroizing<String>],
    candidates: &[&str],
) -> Result<Option<usize>, String> {
    let mut found = None;
    for (index, header) in headers.iter().enumerate() {
        if candidates
            .iter()
            .any(|candidate| header.as_str().trim().eq_ignore_ascii_case(candidate))
        {
            if found.is_some() {
                return Err("invalid_csv".to_owned());
            }
            found = Some(index);
        }
    }
    Ok(found)
}

fn validate_headers(headers: &[Zeroizing<String>]) -> Result<(), String> {
    for (index, header) in headers.iter().enumerate() {
        let header = header.as_str().trim();
        if header.is_empty() {
            continue;
        }
        for previous in headers.iter().take(index) {
            if header.eq_ignore_ascii_case(previous.as_str().trim()) {
                return Err("invalid_csv".to_owned());
            }
        }
    }
    Ok(())
}

fn value(row: &[Zeroizing<String>], index: Option<usize>) -> &str {
    index
        .and_then(|index| row.get(index))
        .map(|cell| cell.as_str())
        .unwrap_or_default()
}

fn unsupported_field_label(header: &str) -> &'static str {
    let header = Zeroizing::new(header.trim().to_ascii_lowercase());
    if [
        "otp",
        "totp",
        "verification",
        "one-time",
        "2fa",
        "authenticator",
    ]
    .iter()
    .any(|part| header.contains(part))
    {
        "verification_code"
    } else {
        "other"
    }
}

fn parse_import(bytes: &[u8], source: Source) -> Result<Import, String> {
    let mut rows = csv_rows(bytes)?;
    if rows.is_empty() {
        return Err("invalid_csv".to_owned());
    }
    let headers = rows.remove(0);
    validate_headers(&headers)?;
    let url_i = header_index(&headers, &["url", "website", "origin"])?
        .ok_or_else(|| "missing_url_column".to_owned())?;
    let username_i = header_index(&headers, &["username", "user name", "login"])?
        .ok_or_else(|| "missing_username_column".to_owned())?;
    let password_i = header_index(&headers, &["password", "pass"])?
        .ok_or_else(|| "missing_password_column".to_owned())?;
    if headers.len() > MAX_COLUMNS {
        return Err("csv_limit".to_owned());
    }
    let title_i = header_index(&headers, &["title", "name", "app/site name"])?;
    let notes_i = header_index(&headers, &["notes", "note"])?;
    let known: HashSet<usize> = [
        Some(url_i),
        Some(username_i),
        Some(password_i),
        title_i,
        notes_i,
    ]
    .into_iter()
    .flatten()
    .collect();
    let mut records = Vec::new();
    let mut skipped = 0usize;
    let mut unsupported_rows = 0usize;
    for row in rows {
        if row.iter().all(|cell| cell.trim().is_empty()) {
            continue;
        }
        if row.len() != headers.len() {
            return Err("invalid_csv".to_owned());
        }
        let Some(url) = normalized_url(value(&row, Some(url_i))) else {
            skipped += 1;
            continue;
        };
        let username = value(&row, Some(username_i));
        let password = value(&row, Some(password_i));
        if username.trim().is_empty() || password.is_empty() {
            skipped += 1;
            continue;
        }
        let extras: Vec<(String, Zeroizing<String>)> = headers
            .iter()
            .enumerate()
            .filter(|(index, _)| !known.contains(index))
            .filter_map(|(index, key)| {
                row.get(index)
                    .filter(|entry| !entry.is_empty())
                    .map(|entry| {
                        (
                            unsupported_field_label(key).to_owned(),
                            Zeroizing::new(entry.to_string()),
                        )
                    })
            })
            .collect();
        if !extras.is_empty() {
            unsupported_rows += 1;
        }
        records.push(Credential {
            source,
            url,
            title: value(&row, title_i).to_owned(),
            username: Zeroizing::new(username.to_owned()),
            password: Zeroizing::new(password.to_owned()),
            notes: Zeroizing::new(value(&row, notes_i).to_owned()),
            extra_fields: extras,
        });
    }
    if records.is_empty() {
        return Err("no_usable_rows".to_owned());
    }
    Ok(Import {
        records,
        skipped,
        unsupported_rows,
        imported_at: chrono::Utc::now().to_rfc3339(),
    })
}

fn snapshot(state: &PasswordReviewState) -> PasswordReviewReport {
    let registry = lock(state);
    registry
        .report
        .clone()
        .unwrap_or_else(|| make_report(&registry))
}

#[tauri::command]
pub fn password_review_status(
    window: Window,
    state: State<'_, PasswordReviewState>,
) -> Result<PasswordReviewReport, String> {
    ensure_main(&window)?;
    Ok(snapshot(&state))
}

#[tauri::command]
pub fn password_review_import(
    window: Window,
    state: State<'_, PasswordReviewState>,
    source: String,
) -> Result<Option<PasswordReviewReport>, String> {
    ensure_main(&window)?;
    let source = Source::parse(&source).ok_or_else(|| "invalid_source".to_owned())?;
    let starting_revision = lock(&state).revision;
    #[cfg(target_os = "macos")]
    if objc2::MainThreadMarker::new().is_none() {
        return Err("command_failed".to_owned());
    }
    let title = match source {
        Source::Apple => "Choose an Apple Passwords export",
        Source::Chrome => "Choose a Chrome Password Manager export",
    };
    let Some(path) = rfd::FileDialog::new()
        .set_title(title)
        .add_filter("CSV", &["csv"])
        .pick_file()
    else {
        return Ok(None);
    };
    let bytes = read_private_csv(&path)?;
    let imported = parse_import(&bytes, source)?;
    let mut registry = lock(&state);
    if registry.revision != starting_revision {
        return Err("stale_review".to_owned());
    }
    registry.imports.insert(source, imported);
    refresh(&mut registry);
    Ok(registry.report.clone())
}

#[tauri::command]
pub fn password_review_choose(
    window: Window,
    state: State<'_, PasswordReviewState>,
    revision: u64,
    account_id: String,
    variant_id: String,
) -> Result<PasswordReviewReport, String> {
    ensure_main(&window)?;
    let mut registry = lock(&state);
    if registry.revision != revision {
        return Err("stale_review".to_owned());
    }
    if registry.work.get(&account_id).is_some_and(|work| {
        work.replacement.is_some() || work.status == assist::WorkflowStatus::SelfConfirmed
    }) {
        return Err("pending_changes".into());
    }
    assist::invalidate_browser(&mut registry);
    let group = registry
        .groups
        .iter_mut()
        .find(|group| group.id == account_id)
        .ok_or_else(|| "unknown_account".to_owned())?;
    if !group
        .variants
        .iter()
        .any(|variant| variant.id == variant_id)
    {
        return Err("unknown_variant".to_owned());
    }
    group.selected_variant_id = Some(variant_id);
    registry.revision = registry.revision.saturating_add(1);
    registry.report = Some(make_report(&registry));
    registry
        .report
        .clone()
        .ok_or_else(|| "review_unavailable".to_owned())
}

fn csv_escape(value: &str) -> Zeroizing<String> {
    let must_quote = value.contains([',', '"', '\r', '\n']);
    let mut escaped = Zeroizing::new(String::with_capacity(value.len().saturating_add(2)));
    if must_quote {
        escaped.push('"');
    }
    for character in value.chars() {
        if character == '"' {
            escaped.push('"');
        }
        escaped.push(character);
    }
    if must_quote {
        escaped.push('"');
    }
    escaped
}

fn merged_notes(variant: &GroupVariant) -> Zeroizing<String> {
    let mut output = Zeroizing::new(String::new());
    let mut seen: Vec<&str> = Vec::new();
    for record in &variant.records {
        let note = record.notes.as_str();
        if note.is_empty() || seen.contains(&note) {
            continue;
        }
        if !output.is_empty() {
            output.push('\n');
        }
        output.push('[');
        output.push_str(record.source.label());
        output.push_str("] ");
        output.push_str(note);
        seen.push(note);
    }
    output
}

fn export_bytes(
    registry: &Registry,
    target: Source,
) -> Result<(Zeroizing<Vec<u8>>, usize, usize), String> {
    if registry.report.is_none() {
        return Err("review_unavailable".to_owned());
    }
    if registry.groups.iter().any(|group| {
        group.variants.iter().any(|variant| {
            variant
                .records
                .iter()
                .any(Credential::has_unsupported_fields)
        })
    }) {
        return Err("unsupported_credential_fields".to_owned());
    }
    let mut output = Zeroizing::new(Vec::new());
    let unsupported = 0;
    match target {
        Source::Apple => output.extend_from_slice(b"Title,URL,Username,Password,Notes\r\n"),
        Source::Chrome => output.extend_from_slice(b"url,username,password,note\r\n"),
    }
    for group in &registry.groups {
        let variant_id = group
            .selected_variant_id
            .as_deref()
            .ok_or_else(|| "unresolved_conflicts".to_owned())?;
        let variant = group
            .variants
            .iter()
            .find(|candidate| candidate.id == variant_id)
            .ok_or_else(|| "unknown_variant".to_owned())?;
        if variant
            .records
            .iter()
            .any(|record| record.has_unsupported_fields())
        {
            return Err("unsupported_credential_fields".to_owned());
        }
        let record = variant
            .records
            .first()
            .ok_or_else(|| "review_unavailable".to_owned())?;
        let notes = merged_notes(variant);
        let work = registry.work.get(&group.id);
        let export_password =
            if work.is_some_and(|w| w.status == assist::WorkflowStatus::SelfConfirmed) {
                work.and_then(|w| w.replacement.as_ref())
                    .map(|v| v.as_str())
                    .ok_or("credentials_need_refresh")?
            } else {
                record.password.as_str()
            };
        let fields = match target {
            Source::Apple => vec![
                group.title.as_str(),
                record.url.as_str(),
                group.username.as_str(),
                export_password,
                notes.as_str(),
            ],
            Source::Chrome => vec![
                record.url.as_str(),
                group.username.as_str(),
                export_password,
                notes.as_str(),
            ],
        };
        for (index, field) in fields.into_iter().enumerate() {
            if index > 0 {
                output.push(b',');
            }
            output.extend_from_slice(csv_escape(field).as_bytes());
        }
        output.extend_from_slice(b"\r\n");
    }
    Ok((output, registry.groups.len(), unsupported))
}

fn read_private_csv(path: &Path) -> Result<Zeroizing<Vec<u8>>, String> {
    #[cfg(unix)]
    let file = {
        use std::os::unix::fs::OpenOptionsExt;
        OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW)
            .open(path)
            .map_err(|_| "file_unavailable".to_owned())?
    };
    #[cfg(not(unix))]
    let file = OpenOptions::new()
        .read(true)
        .open(path)
        .map_err(|_| "file_unavailable".to_owned())?;
    let metadata = file.metadata().map_err(|_| "file_unavailable".to_owned())?;
    if !metadata.is_file() || metadata.len() > MAX_IMPORT_BYTES {
        return Err("invalid_csv".to_owned());
    }
    let mut bytes = Zeroizing::new(Vec::with_capacity(metadata.len() as usize));
    file.take(MAX_IMPORT_BYTES.saturating_add(1))
        .read_to_end(&mut bytes)
        .map_err(|_| "file_unavailable".to_owned())?;
    if bytes.len() as u64 > MAX_IMPORT_BYTES {
        return Err("invalid_csv".to_owned());
    }
    Ok(bytes)
}

fn write_private(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let file_name = path
        .file_name()
        .ok_or_else(|| "file_write_failed".to_owned())?;
    if let Ok(metadata) = fs::symlink_metadata(path) {
        if metadata.file_type().is_symlink() || metadata.is_dir() {
            return Err("unsafe_export_target".to_owned());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if metadata.nlink() > 1 {
                return Err("unsafe_export_target".to_owned());
            }
        }
    }
    let temp_path = parent.join(format!(
        ".{}.{}.tmp",
        file_name.to_string_lossy(),
        opaque_id()
    ));
    let result = (|| {
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .custom_flags(libc::O_NOFOLLOW)
                .open(&temp_path)
                .map_err(|_| "file_write_failed".to_owned())?;
            file.write_all(bytes)
                .map_err(|_| "file_write_failed".to_owned())?;
            file.sync_all()
                .map_err(|_| "file_write_failed".to_owned())?;
        }
        #[cfg(not(unix))]
        {
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temp_path)
                .map_err(|_| "file_write_failed".to_owned())?;
            file.write_all(bytes)
                .map_err(|_| "file_write_failed".to_owned())?;
            file.sync_all()
                .map_err(|_| "file_write_failed".to_owned())?;
        }
        fs::rename(&temp_path, path).map_err(|_| "file_write_failed".to_owned())?;
        if let Ok(directory) = fs::File::open(parent) {
            let _ = directory.sync_all();
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp_path);
    }
    result
}

#[tauri::command]
pub fn password_review_export(
    window: Window,
    state: State<'_, PasswordReviewState>,
    revision: u64,
    target: String,
    acknowledged_plaintext: bool,
) -> Result<PasswordReviewExportResult, String> {
    ensure_main(&window)?;
    if !acknowledged_plaintext {
        return Err("plaintext_acknowledgement_required".to_owned());
    }
    let target = Source::parse(&target).ok_or_else(|| "invalid_target".to_owned())?;
    let registry = lock(&state);
    if registry.revision != revision {
        return Err("stale_review".to_owned());
    }
    let (bytes, count, unsupported) = export_bytes(&registry, target)?;
    drop(registry);
    #[cfg(target_os = "macos")]
    if objc2::MainThreadMarker::new().is_none() {
        return Err("command_failed".to_owned());
    }
    let filename = match target {
        Source::Apple => "Talos Apple Passwords import.csv",
        Source::Chrome => "Talos Chrome Password Manager import.csv",
    };
    let Some(path) = rfd::FileDialog::new()
        .set_file_name(filename)
        .add_filter("CSV", &["csv"])
        .save_file()
    else {
        return Ok(PasswordReviewExportResult {
            saved: false,
            count: 0,
            unsupported,
        });
    };
    let registry = lock(&state);
    if registry.revision != revision {
        return Err("stale_review".to_owned());
    }
    write_private(&path, bytes.as_slice())?;
    drop(registry);
    Ok(PasswordReviewExportResult {
        saved: true,
        count,
        unsupported,
    })
}

#[tauri::command]
pub fn password_review_open_account(
    window: Window,
    app: AppHandle,
    state: State<'_, PasswordReviewState>,
    revision: u64,
    account_id: String,
) -> Result<(), String> {
    ensure_main(&window)?;
    let registry = lock(&state);
    if registry.revision != revision {
        return Err("stale_review".to_owned());
    }
    let group = registry
        .groups
        .iter()
        .find(|group| group.id == account_id)
        .ok_or_else(|| "unknown_account".to_owned())?;
    let parsed = url::Url::parse(&group.url).map_err(|_| "invalid_url".to_owned())?;
    if parsed.scheme() != "https" || parsed.host_str().is_none() {
        return Err("https_required".to_owned());
    }
    let origin = format!(
        "{}://{}{}",
        parsed.scheme(),
        parsed.host_str().ok_or_else(|| "invalid_url".to_owned())?,
        parsed
            .port()
            .map(|port| format!(":{port}"))
            .unwrap_or_default()
    );
    drop(registry);
    app.opener()
        .open_url(origin, None::<&str>)
        .map_err(|_| "site_unavailable".to_owned())
}

#[tauri::command]
pub fn password_review_open_help(
    window: Window,
    app: AppHandle,
    topic: String,
) -> Result<(), String> {
    ensure_main(&window)?;
    let url = match topic.as_str() {
        "apple_export" => {
            "https://support.apple.com/guide/passwords/export-passwords-from-your-mac-to-a-file-mchl35b12625/mac"
        }
        "chrome_export" => "https://support.google.com/chrome/answer/13068232?hl=en-GB",
        "icloud_extension" => {
            "https://chromewebstore.google.com/detail/icloud-passwords/pejdijmoenmkgeppbflobdenhhabjlaj"
        }
        _ => return Err("invalid_topic".to_owned()),
    };
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| "source_unavailable".to_owned())
}

#[tauri::command]
pub fn password_review_clear(
    window: Window,
    state: State<'_, PasswordReviewState>,
) -> Result<PasswordReviewReport, String> {
    ensure_main(&window)?;
    let mut registry = lock(&state);
    reset_assistance(&mut registry);
    registry.imports.clear();
    registry.groups.clear();
    registry.revision = registry.revision.saturating_add(1);
    registry.report = Some(make_report(&registry));
    registry
        .report
        .clone()
        .ok_or_else(|| "review_unavailable".to_owned())
}

fn ensure_main(window: &Window) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("main_window_only".to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(csv: &str, source: Source) -> Import {
        parse_import(csv.as_bytes(), source).expect("test CSV is valid")
    }

    #[test]
    fn csv_handles_bom_quotes_and_newlines() {
        let import = parsed(
            "\u{feff}Title,URL,Username,Password,Notes\r\n\"Example, Inc\",https://example.com/login,user,\"a\"\"b\",\"line 1\nline 2\"\r\n",
            Source::Apple,
        );
        assert_eq!(import.records.len(), 1);
        assert_eq!(
            import.records.first().map(|record| record.title.as_str()),
            Some("Example, Inc")
        );
        assert_eq!(
            import
                .records
                .first()
                .map(|record| record.password.as_str()),
            Some("a\"b")
        );
        assert_eq!(
            import.records.first().map(|record| record.notes.as_str()),
            Some("line 1\nline 2")
        );
    }

    #[test]
    fn malformed_csv_and_limits_are_rejected() {
        assert!(csv_rows(b"url,username,password\n\"unfinished").is_err());
        assert!(
            csv_rows(
                format!("url,username,password\n{}", "x".repeat(MAX_FIELD_BYTES + 1)).as_bytes()
            )
            .is_err()
        );
    }

    #[test]
    fn url_scope_keeps_paths_queries_trailing_slashes_and_subdomains_distinct() {
        assert_ne!(
            normalized_url("https://example.com/a"),
            normalized_url("https://example.com/b")
        );
        assert_ne!(
            normalized_url("https://example.com/a/"),
            normalized_url("https://example.com/a")
        );
        assert_ne!(
            normalized_url("https://example.com/a?tenant=one"),
            normalized_url("https://example.com/a?tenant=two")
        );
        assert_ne!(
            normalized_url("https://login.example.com/"),
            normalized_url("https://example.com/")
        );
        assert!(normalized_url("file:///tmp/pass").is_none());
        assert!(normalized_url("https://user:secret@example.com").is_none());
    }

    #[test]
    fn cross_source_duplicates_dedupe_and_conflicting_credentials_remain_unselected() {
        let apple = parsed(
            "Title,URL,Username,Password,Notes\nExample,https://example.com/login,user,Long-and-unique-passphrase-9!,\n",
            Source::Apple,
        );
        let chrome = parsed(
            "url,username,password\nhttps://example.com/login,user,Long-and-unique-passphrase-9!\nhttps://other.example/,user,Long-and-unique-passphrase-9!\n",
            Source::Chrome,
        );
        let mut imports = BTreeMap::new();
        imports.insert(Source::Apple, apple);
        imports.insert(Source::Chrome, chrome);
        let groups = build_groups(&imports);
        assert_eq!(groups.len(), 2);
        assert_eq!(
            groups
                .iter()
                .filter(|group| group.variants.len() == 1)
                .count(),
            2
        );
        assert!(
            groups
                .iter()
                .flat_map(|group| &group.variants)
                .any(|variant| variant.reuse_count > 0)
        );
        let conflict = parsed(
            "url,username,password\nhttps://example.com/login,user,Other-long-unique-password-7!\n",
            Source::Chrome,
        );
        imports.insert(Source::Chrome, conflict);
        let groups = build_groups(&imports);
        assert!(
            groups
                .iter()
                .any(|group| group.variants.len() > 1 && group.selected_variant_id.is_none())
        );
    }

    #[test]
    fn serialized_report_does_not_contain_password_or_notes() {
        let mut registry = Registry::default();
        registry.imports.insert(Source::Apple, parsed("Title,URL,Username,Password,Notes\nExample,https://example.com/,user,Secret-unique-password-77!,Private note\n", Source::Apple));
        registry.groups = build_groups(&registry.imports);
        let serialized = serde_json::to_string(&make_report(&registry)).expect("report serializes");
        assert!(!serialized.contains("Secret-unique-password-77!"));
        assert!(!serialized.contains("Private note"));
    }

    #[test]
    fn export_refuses_unresolved_conflicts_and_preserves_notes() {
        let mut registry = Registry::default();
        registry.imports.insert(Source::Apple, parsed("Title,URL,Username,Password,Notes\nExample,https://example.com/,user,Secret-unique-password-77!,Keep me\n", Source::Apple));
        registry.groups = build_groups(&registry.imports);
        registry.report = Some(make_report(&registry));
        let (bytes, count, unsupported) =
            export_bytes(&registry, Source::Chrome).expect("single variant exports");
        assert_eq!(count, 1);
        assert_eq!(unsupported, 0);
        assert!(String::from_utf8_lossy(&bytes).contains("Secret-unique-password-77!"));
        assert!(String::from_utf8_lossy(&bytes).contains("Keep me"));
        let conflict = parsed(
            "url,username,password\nhttps://example.com/,user,Different-secret-password-123!\n",
            Source::Chrome,
        );
        registry.imports.insert(Source::Chrome, conflict);
        registry.groups = build_groups(&registry.imports);
        registry.report = Some(make_report(&registry));
        assert_eq!(
            export_bytes(&registry, Source::Chrome).err().as_deref(),
            Some("unresolved_conflicts")
        );
    }

    #[test]
    fn rejects_ambiguous_headers_inconsistent_width_and_flags_otp_without_exporting_it() {
        assert_eq!(
            parse_import(
                b"url,URL,username,password\nhttps://x.test,u,p\n",
                Source::Chrome
            )
            .err()
            .as_deref(),
            Some("invalid_csv")
        );
        assert_eq!(
            parse_import(
                b"url,username,password\nhttps://x.test,u,p,extra\n",
                Source::Chrome
            )
            .err()
            .as_deref(),
            Some("invalid_csv")
        );
        let import = parsed(
            "url,username,password,OTPAuth\nhttps://x.test,u,Private-password-123!,Private-code\n",
            Source::Chrome,
        );
        let mut registry = Registry::default();
        registry.imports.insert(Source::Chrome, import);
        registry.groups = build_groups(&registry.imports);
        let report = make_report(&registry);
        registry.report = Some(report.clone());
        assert_eq!(report.summary.unsupported, 1);
        assert_eq!(
            report
                .accounts
                .first()
                .and_then(|account| account.variants.first())
                .map(|variant| variant.unsupported_fields.as_slice()),
            Some(&["verification_code".to_owned()][..])
        );
        assert_eq!(
            export_bytes(&registry, Source::Apple).err().as_deref(),
            Some("unsupported_credential_fields")
        );
        let serialized = serde_json::to_string(&report).expect("report serializes");
        assert!(!serialized.contains("Private-code"));
        assert!(!serialized.contains("OTPAuth"));
    }

    #[test]
    fn export_merges_distinct_notes_from_same_password_in_both_sources() {
        let mut registry = Registry::default();
        registry.imports.insert(
            Source::Apple,
            parsed(
                "Title,URL,Username,Password,Notes\nExample,https://example.com/,user,Same-password-ABC-456!,Apple recovery hint\n",
                Source::Apple,
            ),
        );
        registry.imports.insert(
            Source::Chrome,
            parsed(
                "url,username,password,note\nhttps://example.com/,user,Same-password-ABC-456!,Chrome recovery hint\n",
                Source::Chrome,
            ),
        );
        registry.groups = build_groups(&registry.imports);
        registry.report = Some(make_report(&registry));
        let (bytes, _, _) =
            export_bytes(&registry, Source::Apple).expect("resolved record exports");
        let rows = csv_rows(&bytes).expect("exported CSV is valid");
        let notes = rows
            .get(1)
            .and_then(|row| row.get(4))
            .map(|field| field.as_str())
            .unwrap_or_default();
        assert!(notes.contains("[Apple Passwords] Apple recovery hint"));
        assert!(notes.contains("[Chrome] Chrome recovery hint"));
    }

    #[test]
    fn export_refuses_unsupported_data_in_an_unselected_conflicting_variant() {
        let mut registry = Registry::default();
        registry.imports.insert(
            Source::Apple,
            parsed(
                "Title,URL,Username,Password,Notes\nExample,https://example.com/,user,Selected-password-ABC-123!,\n",
                Source::Apple,
            ),
        );
        registry.imports.insert(
            Source::Chrome,
            parsed(
                "url,username,password,OTPAuth\nhttps://example.com/,user,Other-password-DEF-456!,private-code\n",
                Source::Chrome,
            ),
        );
        registry.groups = build_groups(&registry.imports);
        let group = registry.groups.first_mut().expect("one account group");
        let selected = group
            .variants
            .iter()
            .find(|variant| {
                variant
                    .records
                    .first()
                    .is_some_and(|record| record.source == Source::Apple)
            })
            .map(|variant| variant.id.clone())
            .expect("Apple variant exists");
        group.selected_variant_id = Some(selected);
        registry.report = Some(make_report(&registry));

        let report = registry.report.as_ref().expect("report exists");
        assert_eq!(report.summary.unsupported, 1);
        assert_eq!(
            export_bytes(&registry, Source::Apple).err().as_deref(),
            Some("unsupported_credential_fields")
        );
    }

    #[test]
    fn five_hundred_accounts_reconcile_duplicates_conflicts_and_reuse_then_clear() {
        let mut apple_csv = String::from("url,username,password\n");
        let mut chrome_csv = String::from("url,username,password\n");
        for index in 0..500 {
            let url = format!("https://site{index}.example/login");
            let apple_password = match index {
                1 | 2 => "Shared-unique-password-ABC-789!".to_owned(),
                _ => format!("Apple-unique-password-{index}-ABC!"),
            };
            let chrome_password = if index == 3 {
                "Chrome-conflict-password-ABC-789!".to_owned()
            } else {
                apple_password.clone()
            };
            apple_csv.push_str(&format!("{url},user{index},{apple_password}\n"));
            chrome_csv.push_str(&format!("{url},user{index},{chrome_password}\n"));
        }
        let mut registry = Registry::default();
        registry
            .imports
            .insert(Source::Apple, parsed(&apple_csv, Source::Apple));
        registry
            .imports
            .insert(Source::Chrome, parsed(&chrome_csv, Source::Chrome));
        refresh(&mut registry);
        let report = registry.report.as_ref().expect("report exists");
        assert_eq!(report.summary.accounts, 500);
        assert_eq!(report.summary.entries, 1_000);
        assert_eq!(report.summary.duplicates, 499);
        assert_eq!(report.summary.conflicts, 1);
        assert_eq!(report.summary.reused, 2);
        let original_revision = report.revision;
        let original_ids = registry
            .groups
            .iter()
            .map(|group| group.id.clone())
            .collect::<HashSet<_>>();

        registry.imports.clear();
        registry.groups.clear();
        registry.revision = registry.revision.saturating_add(1);
        registry.report = Some(make_report(&registry));
        assert_eq!(
            registry
                .report
                .as_ref()
                .map(|current| current.summary.accounts),
            Some(0)
        );
        assert_eq!(registry.revision, original_revision + 1);

        registry
            .imports
            .insert(Source::Apple, parsed(&apple_csv, Source::Apple));
        refresh(&mut registry);
        let new_ids = registry
            .groups
            .iter()
            .map(|group| group.id.clone())
            .collect::<HashSet<_>>();
        assert!(original_ids.is_disjoint(&new_ids));
        assert_eq!(registry.revision, original_revision + 2);
    }

    #[cfg(unix)]
    #[test]
    fn exports_private_atomic_files_and_refuses_symlinks_and_hardlinks() {
        use std::os::unix::fs::{MetadataExt, PermissionsExt, symlink};
        let directory = tempfile::tempdir().expect("temporary directory");
        let target = directory.path().join("export.csv");
        write_private(&target, b"secret export").expect("private file saves");
        let metadata = fs::metadata(&target).expect("export metadata");
        assert_eq!(metadata.permissions().mode() & 0o777, 0o600);

        let actual = directory.path().join("actual.txt");
        fs::write(&actual, b"original remains").expect("write original");
        let symbolic = directory.path().join("symbolic.csv");
        symlink(&actual, &symbolic).expect("create symlink");
        assert_eq!(
            write_private(&symbolic, b"replacement").err().as_deref(),
            Some("unsafe_export_target")
        );
        assert_eq!(
            fs::read(&actual).expect("target remains unchanged"),
            b"original remains"
        );

        let linked = directory.path().join("linked.csv");
        fs::hard_link(&actual, &linked).expect("create hardlink");
        assert!(fs::metadata(&linked).expect("hardlink metadata").nlink() > 1);
        assert_eq!(
            write_private(&linked, b"replacement").err().as_deref(),
            Some("unsafe_export_target")
        );
        assert_eq!(
            fs::read(&actual).expect("hardlink source remains unchanged"),
            b"original remains"
        );
    }
}
