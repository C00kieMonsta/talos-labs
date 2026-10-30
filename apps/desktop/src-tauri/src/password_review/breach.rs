//! Pwned Passwords screening: only five hexadecimal SHA-1 characters leave this process.
use super::*;
use sha1::{Digest, Sha1};
use std::sync::{
    Arc,
    atomic::{AtomicBool, AtomicUsize, Ordering},
};
use std::time::{Duration, Instant};
use tauri::Manager;

#[derive(Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ExposureStatus {
    #[default]
    NotChecked,
    Exposed,
    NotFound,
    Unavailable,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Exposure {
    pub status: ExposureStatus,
    pub count: Option<u64>,
}

fn digest(password: &str) -> Zeroizing<String> {
    use std::fmt::Write;
    let mut result = Zeroizing::new(String::with_capacity(40));
    for byte in Sha1::digest(password.as_bytes()) {
        let _ = write!(result, "{byte:02X}");
    }
    result
}

fn parse_range(text: &str) -> Result<BTreeMap<String, u64>, String> {
    if text.len() > 256 * 1024 {
        return Err("breach_unavailable".into());
    }
    let mut values = BTreeMap::new();
    for line in text.lines().filter(|line| !line.trim().is_empty()) {
        let (suffix, count) = line.trim().split_once(':').ok_or("breach_unavailable")?;
        if suffix.len() != 35 || !suffix.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("breach_unavailable".into());
        }
        let count = count.parse::<u64>().map_err(|_| "breach_unavailable")?;
        if count > 0 {
            values.insert(suffix.to_ascii_uppercase(), count);
        }
    }
    if text.trim().is_empty() {
        return Err("breach_unavailable".into());
    }
    Ok(values)
}

fn fetch_range(prefix: &str) -> Result<BTreeMap<String, u64>, String> {
    if prefix.len() != 5 || !prefix.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("invalid_input".into());
    }
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .max_redirects(0)
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(5)))
        .build()
        .into();
    let mut response = agent
        .get(format!("https://api.pwnedpasswords.com/range/{prefix}"))
        .header("Add-Padding", "true")
        .header("User-Agent", "Talos-Password-Review")
        .call()
        .map_err(|_| "breach_unavailable")?;
    if response.status() != 200 {
        return Err("breach_unavailable".into());
    }
    let text = response
        .body_mut()
        .with_config()
        .limit(256 * 1024)
        .read_to_string()
        .map_err(|_| "breach_unavailable")?;
    parse_range(&text)
}

fn screen(
    jobs: &[(String, Zeroizing<String>)],
    cancel: &AtomicBool,
    fetch: &(impl Fn(&str) -> Result<BTreeMap<String, u64>, String> + Sync),
) -> BTreeMap<String, Exposure> {
    let mut prefixes: BTreeMap<String, Vec<(String, Zeroizing<String>)>> = BTreeMap::new();
    for (id, hash) in jobs {
        if let (Some(prefix), Some(suffix)) = (hash.get(..5), hash.get(5..)) {
            prefixes
                .entry(prefix.to_owned())
                .or_default()
                .push((id.clone(), Zeroizing::new(suffix.to_owned())));
        }
    }
    let prefixes = prefixes.into_iter().collect::<Vec<_>>();
    let results = Mutex::new(BTreeMap::new());
    let next = AtomicUsize::new(0);
    let deadline = Instant::now() + Duration::from_secs(120);
    std::thread::scope(|scope| {
        for _ in 0..6 {
            scope.spawn(|| {
                loop {
                    if cancel.load(Ordering::SeqCst) {
                        break;
                    }
                    let index = next.fetch_add(1, Ordering::SeqCst);
                    let Some((prefix, rows)) = prefixes.get(index) else {
                        break;
                    };
                    let range = if Instant::now() < deadline {
                        fetch(prefix)
                    } else {
                        Err("breach_unavailable".into())
                    };
                    let mut result = results.lock().unwrap_or_else(|p| p.into_inner());
                    for (id, suffix) in rows {
                        let exposure = match &range {
                            Ok(values) => match values.get(suffix.as_str()) {
                                Some(count) => Exposure {
                                    status: ExposureStatus::Exposed,
                                    count: Some(*count),
                                },
                                None => Exposure {
                                    status: ExposureStatus::NotFound,
                                    count: Some(0),
                                },
                            },
                            Err(_) => Exposure {
                                status: ExposureStatus::Unavailable,
                                count: None,
                            },
                        };
                        result.insert(id.clone(), exposure);
                    }
                }
            });
        }
    });
    results.into_inner().unwrap_or_else(|p| p.into_inner())
}

#[tauri::command]
pub async fn password_review_check_breaches(
    window: Window,
    app: AppHandle,
    revision: u64,
    consent: bool,
) -> Result<PasswordReviewReport, String> {
    ensure_main(&window)?;
    if !consent {
        return Err("breach_consent_required".into());
    }
    let state = app.state::<PasswordReviewState>();
    let (jobs, cancel) = {
        let mut registry = lock(&state);
        if registry.revision != revision {
            return Err("stale_review".into());
        }
        if registry.breach_job.is_some() {
            return Err("breach_busy".into());
        }
        if registry.groups.is_empty() {
            return Err("review_unavailable".into());
        }
        let jobs = registry
            .groups
            .iter()
            .flat_map(|g| {
                g.variants
                    .iter()
                    .map(|v| (v.id.clone(), digest(&v.password)))
            })
            .collect::<Vec<_>>();
        let cancel = Arc::new(AtomicBool::new(false));
        registry.breach_job = Some(Arc::clone(&cancel));
        (jobs, cancel)
    };
    let output = tauri::async_runtime::spawn_blocking({
        let cancel = Arc::clone(&cancel);
        move || screen(&jobs, &cancel, &fetch_range)
    })
    .await;
    let mut registry = lock(&state);
    // A new import or Clear owns the state after it cancels the old job.
    if registry
        .breach_job
        .as_ref()
        .is_none_or(|job| !Arc::ptr_eq(job, &cancel))
    {
        return Err("stale_review".into());
    }
    registry.breach_job = None;
    if cancel.load(Ordering::SeqCst) {
        return Err("cancelled".into());
    }
    if registry.revision != revision {
        return Err("stale_review".into());
    }
    registry.exposures = output.map_err(|_| "breach_unavailable")?;
    registry.revision = registry.revision.saturating_add(1);
    registry.report = Some(make_report(&registry));
    registry
        .report
        .clone()
        .ok_or_else(|| "review_unavailable".into())
}

#[tauri::command]
pub fn password_review_cancel_breaches(
    window: Window,
    state: State<'_, PasswordReviewState>,
) -> Result<(), String> {
    ensure_main(&window)?;
    if let Some(job) = lock(&state).breach_job.as_ref() {
        job.store(true, Ordering::SeqCst);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn range_padding_and_exposure_are_matched_locally() {
        let hash = digest("password");
        assert_eq!(hash.as_str(), "5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8");
        let response = format!("{}:123\r\n{}:0\r\n", hash.get(5..).unwrap(), "0".repeat(35));
        let values = parse_range(&response).unwrap();
        assert_eq!(values.len(), 1);
        assert!(parse_range("garbage:0").is_err());
        let result = screen(&[("a".into(), hash)], &AtomicBool::new(false), &|prefix| {
            assert_eq!(prefix, "5BAA6");
            Ok(values.clone())
        });
        assert!(
            result
                .get("a")
                .is_some_and(|v| v.status == ExposureStatus::Exposed && v.count == Some(123))
        );
    }
    #[test]
    fn five_hundred_duplicates_use_one_range_request_and_failures_stay_unknown() {
        let jobs = (0..500)
            .map(|i| (format!("id{i}"), digest("identical-password")))
            .collect::<Vec<_>>();
        let calls = AtomicUsize::new(0);
        let result = screen(&jobs, &AtomicBool::new(false), &|_| {
            calls.fetch_add(1, Ordering::SeqCst);
            Err("offline".into())
        });
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(result.len(), 500);
        assert!(
            result
                .values()
                .all(|v| v.status == ExposureStatus::Unavailable)
        );
    }
}

#[cfg(test)]
mod live_tests {
    use super::*;
    #[test]
    #[ignore = "explicit live request using the public synthetic password example"]
    fn live_public_password_range_is_parsed_by_the_production_client() {
        let values = fetch_range("5BAA6").unwrap();
        assert!(
            values
                .get("1E4C9B93F3F0682250B6CF8331B7EE68FD8")
                .is_some_and(|count| *count > 0)
        );
    }
}
