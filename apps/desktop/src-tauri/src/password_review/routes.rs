//! Reviewed account routes. Only exact known provider hosts receive related-origin approval.
pub(super) fn change_url(saved: &str) -> Option<url::Url> {
    let mut url = url::Url::parse(saved).ok()?;
    if url.scheme() != "https" {
        return None;
    }
    let fixed = match url.host_str()? {
        "accounts.google.com" | "myaccount.google.com" => {
            Some("https://myaccount.google.com/signinoptions/password")
        }
        "appleid.apple.com" | "account.apple.com" => Some("https://account.apple.com/"),
        "login.live.com" | "account.live.com" | "account.microsoft.com" => {
            Some("https://account.microsoft.com/security")
        }
        "github.com" => Some("https://github.com/settings/security"),
        _ => None,
    };
    if let Some(fixed) = fixed {
        return url::Url::parse(fixed).ok();
    }
    url.set_path("/.well-known/change-password");
    url.set_query(None);
    url.set_fragment(None);
    Some(url)
}
pub(super) fn fill_origins(saved: &str) -> Vec<String> {
    let Ok(url) = url::Url::parse(saved) else {
        return Vec::new();
    };
    if url.scheme() != "https" {
        return Vec::new();
    }
    let hosts: &[&str] = match url.host_str().unwrap_or_default() {
        "accounts.google.com" | "myaccount.google.com" => {
            &["accounts.google.com", "myaccount.google.com"]
        }
        "appleid.apple.com" | "account.apple.com" => &["appleid.apple.com", "account.apple.com"],
        "login.live.com" | "account.live.com" | "account.microsoft.com" => &[
            "login.live.com",
            "account.live.com",
            "account.microsoft.com",
        ],
        _ => return vec![url.origin().ascii_serialization()],
    };
    // Custom ports never inherit the provider's normal HTTPS account routes.
    if url.port().is_some() {
        return vec![url.origin().ascii_serialization()];
    }
    hosts.iter().map(|host| format!("https://{host}")).collect()
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn known_provider_redirects_are_explicit_and_lookalikes_get_no_extra_origins() {
        assert_eq!(
            change_url("https://accounts.google.com/")
                .unwrap()
                .host_str(),
            Some("myaccount.google.com")
        );
        assert_eq!(fill_origins("https://accounts.google.com/").len(), 2);
        assert_eq!(
            fill_origins("https://accounts.google.com.evil.test/").len(),
            1
        );
        assert_eq!(fill_origins("https://tenant.google.com/").len(), 1);
        assert_eq!(fill_origins("https://accounts.google.com:8443/").len(), 1);
        assert!(fill_origins("http://accounts.google.com/").is_empty());
    }
}
