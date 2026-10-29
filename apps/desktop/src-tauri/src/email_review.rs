//! Fixed, allowlisted external guidance links for local email review.

use tauri::{AppHandle, Window};
use tauri_plugin_opener::OpenerExt;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum GuidanceSource {
    Apple,
    Ftc,
}

impl GuidanceSource {
    fn parse(source: &str) -> Option<Self> {
        match source {
            "apple" => Some(Self::Apple),
            "ftc" => Some(Self::Ftc),
            _ => None,
        }
    }

    const fn url(self) -> &'static str {
        match self {
            Self::Apple => "https://support.apple.com/en-us/102568",
            Self::Ftc => {
                "https://consumer.ftc.gov/consumer-alerts/2025/04/protect-yourself-phishing-scams"
            }
        }
    }
}

#[tauri::command]
pub fn email_review_open_guidance(
    window: Window,
    app: AppHandle,
    source: String,
) -> Result<(), String> {
    crate::commands::guard::check(&window, crate::commands::guard::Callers::MainOnly)?;
    let source = GuidanceSource::parse(&source).ok_or_else(|| "invalid_input".to_owned())?;
    app.opener()
        .open_url(source.url(), None::<&str>)
        .map_err(|_| "source_unavailable".to_owned())
}

#[cfg(test)]
mod tests {
    use super::GuidanceSource;

    #[test]
    fn guidance_sources_are_closed_and_map_to_fixed_https_urls() {
        assert_eq!(
            GuidanceSource::parse("apple").map(GuidanceSource::url),
            Some("https://support.apple.com/en-us/102568")
        );
        assert_eq!(
            GuidanceSource::parse("ftc").map(GuidanceSource::url),
            Some(
                "https://consumer.ftc.gov/consumer-alerts/2025/04/protect-yourself-phishing-scams"
            )
        );
        for invalid in [
            "",
            "Apple",
            "https://example.com",
            "file:///etc/passwd",
            "other",
        ] {
            assert_eq!(GuidanceSource::parse(invalid), None);
        }
    }
}
