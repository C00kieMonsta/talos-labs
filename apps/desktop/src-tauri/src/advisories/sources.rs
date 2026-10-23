//! Fixed public HTTPS sources. No installation names, versions, or paths leave the Mac.
use super::{Advisory, Kind, Product};
use serde_json::Value;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

const NODE: &str = "https://raw.githubusercontent.com/nodejs/security-wg/main/vuln/core/index.json";
const PHP: &str = "https://api.github.com/repos/php/php-src/security-advisories";
const LITELLM: &str = "https://api.github.com/repos/BerriAI/litellm/security-advisories";

pub fn valid(a: &Advisory) -> bool {
    !a.id.is_empty()
        && a.id.len() <= 80
        && a.id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        && !a.title.is_empty()
        && a.title.len() <= 500
        && !a.title.chars().any(char::is_control)
        && ["critical", "high", "medium", "low", "unknown"].contains(&a.severity.as_str())
        && !a.affected.is_empty()
        && a.affected.len() <= 2048
        && a.patched.len() <= 2048
        && a.fixed.len() <= 2048
        && a.source.len() <= 500
        && source_url(&a.source)
}

fn source_url(url: &str) -> bool {
    [
        "https://nodejs.org/",
        "https://www.php.net/",
        "https://github.com/php/php-src/",
        "https://github.com/nodejs/",
        "https://github.com/BerriAI/litellm/",
    ]
    .iter()
    .any(|prefix| url.starts_with(prefix))
        && !url.chars().any(char::is_control)
}

fn text(value: &Value, field: &str) -> String {
    value
        .get(field)
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_owned()
}

pub(super) fn github(value: &Value, product: Product) -> Result<Vec<Advisory>, String> {
    let rows = value.as_array().ok_or("source_invalid")?;
    let mut out = Vec::new();
    for row in rows {
        if row.get("withdrawn_at").is_some_and(|v| !v.is_null())
            || text(row, "state") != "published"
        {
            continue;
        }
        let id = if row.get("cve_id").and_then(Value::as_str).is_some() {
            text(row, "cve_id")
        } else {
            text(row, "ghsa_id")
        };
        let vulnerabilities = row
            .get("vulnerabilities")
            .and_then(Value::as_array)
            .ok_or("source_invalid")?;
        for v in vulnerabilities {
            let package = v.get("package").ok_or("source_invalid")?;
            let name = text(package, "name").to_ascii_lowercase();
            let relevant = match product {
                Product::Php => name == "php" || name == "php-src",
                Product::Litellm => name == "litellm",
                _ => false,
            };
            if !relevant {
                continue;
            }
            let a = Advisory {
                id: id.clone(),
                product,
                title: text(row, "summary"),
                severity: text(row, "severity"),
                affected: text(v, "vulnerable_version_range"),
                // PHP publishes multiple fixed branches. These are display data;
                // the explicit vulnerable ranges carry the patch boundaries.
                patched: String::new(),
                fixed: text(v, "patched_versions"),
                source: text(row, "html_url"),
                kind: Kind::VulnerableVersion,
            };
            if !valid(&a) {
                return Err("source_invalid".into());
            }
            out.push(a);
        }
    }
    Ok(out)
}

pub(super) fn node(value: &Value) -> Result<Vec<Advisory>, String> {
    let rows = value.as_object().ok_or("source_invalid")?;
    if rows.is_empty() {
        return Err("source_invalid".into());
    }
    let mut out = Vec::new();
    for (id, row) in rows {
        if let Some(platforms) = row.get("affectedEnvironments").and_then(Value::as_array)
            && !platforms.is_empty()
            && platforms.iter().all(|p| {
                matches!(
                    p.as_str(),
                    Some(
                        "win32"
                            | "linux"
                            | "aix"
                            | "freebsd"
                            | "openbsd"
                            | "sunos"
                            | "android"
                            | "os390"
                            | "netbsd"
                    )
                )
            })
        {
            continue;
        }
        let cves = row
            .get("cve")
            .and_then(Value::as_array)
            .ok_or("source_invalid")?;
        let a = Advisory {
            id: cves
                .first()
                .and_then(Value::as_str)
                .map(str::to_owned)
                .unwrap_or_else(|| format!("NODE-{id}")),
            product: Product::Node,
            title: {
                let title = [text(row, "description"), text(row, "title")]
                    .into_iter()
                    .find(|v| !v.is_empty())
                    .unwrap_or_else(|| format!("Node.js security advisory {id}"));
                title.replace(['\n', '\r', '\t'], " ")
            },
            severity: match text(row, "severity").as_str() {
                "moderate" => "medium".into(),
                "critical" => "critical".into(),
                "high" => "high".into(),
                "medium" => "medium".into(),
                "low" => "low".into(),
                _ => "unknown".into(),
            },
            affected: text(row, "vulnerable"),
            patched: text(row, "patched"),
            fixed: text(row, "patched"),
            source: if source_url(&text(row, "ref")) {
                text(row, "ref")
            } else {
                "https://github.com/nodejs/security-wg/tree/main/vuln/core".into()
            },
            kind: Kind::VulnerableVersion,
        };
        if !valid(&a) {
            return Err("source_invalid".into());
        }
        out.push(a);
    }
    Ok(out)
}

struct Download {
    value: Value,
    next: Option<String>,
}

pub(super) fn next_cursor(link: Option<&str>) -> Result<Option<String>, String> {
    let Some(next) = link.and_then(|l| l.split(',').find(|part| part.contains("rel=\"next\"")))
    else {
        return Ok(None);
    };
    let url = next
        .split('<')
        .nth(1)
        .and_then(|s| s.split('>').next())
        .ok_or("source_invalid")?;
    let cursor = url
        .split('?')
        .nth(1)
        .and_then(|q| q.split('&').find_map(|p| p.strip_prefix("after=")))
        .ok_or("source_invalid")?;
    if cursor.is_empty()
        || cursor.len() > 1024
        || !cursor
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_=%+/".contains(&c))
    {
        return Err("source_invalid".into());
    }
    Ok(Some(cursor.into()))
}

fn fetch(agent: &ureq::Agent, url: &str, cancel: &AtomicBool) -> Result<Download, String> {
    if cancel.load(Ordering::SeqCst) {
        return Err("cancelled".into());
    }
    let mut response = agent
        .get(url)
        .header("User-Agent", "Talos-Labs-Advisories")
        .header("Accept", "application/json")
        .call()
        .map_err(|_| "update_failed")?;
    if response.status().as_u16() != 200 {
        return Err(
            if response.status().as_u16() == 403 || response.status().as_u16() == 429 {
                "source_rate_limited"
            } else {
                "update_failed"
            }
            .into(),
        );
    }
    let next = next_cursor(response.headers().get("link").and_then(|v| v.to_str().ok()))?;
    let body = response
        .body_mut()
        .with_config()
        .limit(4 * 1024 * 1024)
        .read_to_string()
        .map_err(|_| "source_invalid")?;
    if cancel.load(Ordering::SeqCst) {
        return Err("cancelled".into());
    }
    Ok(Download {
        value: serde_json::from_str(&body).map_err(|_| "source_invalid")?,
        next,
    })
}

fn get(agent: &ureq::Agent, url: &str, cancel: &AtomicBool) -> Result<Download, String> {
    match fetch(agent, url, cancel) {
        Err(code) if code == "update_failed" && !cancel.load(Ordering::SeqCst) => {
            fetch(agent, url, cancel)
        }
        result => result,
    }
}

pub fn download(cancel: &AtomicBool) -> Result<Vec<Advisory>, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .max_redirects(0)
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(12)))
        .timeout_connect(Some(Duration::from_secs(5)))
        .build()
        .into();
    let mut out = node(
        &get(&agent, NODE, cancel)
            .map_err(|e| format!("node_{e}"))?
            .value,
    )
    .map_err(|e| format!("node_{e}"))?;
    for (url, product) in [(PHP, Product::Php), (LITELLM, Product::Litellm)] {
        let mut complete = false;
        let mut cursor: Option<String> = None;
        let before = out.len();
        for _ in 0..3 {
            let query = cursor
                .as_ref()
                .map(|c| format!("&after={c}"))
                .unwrap_or_default();
            let label = if product == Product::Php {
                "php"
            } else {
                "litellm"
            };
            let response = get(&agent, &format!("{url}?per_page=100{query}"), cancel)
                .map_err(|e| format!("{label}_{e}"))?;
            out.extend(github(&response.value, product)?);
            match response.next {
                None => {
                    complete = true;
                    break;
                }
                Some(next) if cursor.as_ref() == Some(&next) => return Err("source_invalid".into()),
                Some(next) => cursor = Some(next),
            }
        }
        if out.len() == before {
            return Err("source_invalid".into());
        }
        if !complete {
            return Err("source_limit".into());
        }
    }
    if out.len() > 2000 {
        return Err("source_limit".into());
    }
    Ok(out)
}
