//! SSE framing and bounded connection diagnostics. Never retains request or reply text.
use std::io::Read;
use std::path::Path;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Terminal {
    pub kind: String,
    pub code: Option<String>,
}

#[derive(Default)]
pub struct Framing(Vec<u8>);
impl Framing {
    pub fn push(&mut self, bytes: &[u8]) -> Option<Terminal> {
        self.0.extend_from_slice(bytes);
        loop {
            let lf = self.0.windows(2).position(|w| w == b"\n\n").map(|n| (n, 2));
            let crlf = self
                .0
                .windows(4)
                .position(|w| w == b"\r\n\r\n")
                .map(|n| (n, 4));
            let (end, separator) = match (lf, crlf) {
                (Some(a), Some(b)) => a.min(b),
                (Some(a), None) | (None, Some(a)) => a,
                (None, None) => return None,
            };
            let frame: Vec<u8> = self.0.drain(..end + separator).collect();
            let text = std::str::from_utf8(&frame).ok()?;
            let data = text
                .lines()
                .filter_map(|l| l.strip_prefix("data:").map(str::trim_start))
                .collect::<Vec<_>>()
                .join("\n");
            let Ok(event) = serde_json::from_str::<Value>(&data) else {
                continue;
            };
            let kind = match event.get("type").and_then(Value::as_str) {
                Some("response.completed") => "completed",
                Some("response.failed" | "error") => "failed",
                Some("response.incomplete") => "incomplete",
                _ => continue,
            };
            let error = event.get("response").unwrap_or(&event);
            let code = error
                .get("error")
                .unwrap_or(error)
                .get("code")
                .and_then(Value::as_str)
                .map(known_code);
            return Some(Terminal {
                kind: kind.into(),
                code,
            });
        }
    }
}

fn known_code(code: &str) -> String {
    match code {
        "server_error"
        | "internal_error"
        | "internal_server_error"
        | "service_unavailable"
        | "temporarily_unavailable"
        | "overloaded"
        | "subscription_sharing_usage_limit_exceeded"
        | "subscription_sharing_user_not_eligible"
        | "model_not_found" => code.into(),
        _ => "other".into(),
    }
}

/// Background providers buffer a reply, but still finish at the SSE terminal event.
pub fn read_response(reader: &mut impl Read, cap: usize) -> std::io::Result<String> {
    let mut bytes = Vec::new();
    let mut framing = Framing::default();
    let mut buffer = [0u8; 8192];
    loop {
        let count = reader.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        if bytes.len() + count > cap {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "response too large",
            ));
        }
        let chunk = buffer
            .get(..count)
            .ok_or_else(|| std::io::Error::other("invalid read size"))?;
        bytes.extend_from_slice(chunk);
        if framing.push(chunk).is_some() {
            break;
        }
    }
    String::from_utf8(bytes)
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidData, "response is not UTF-8"))
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostic {
    pub at: String,
    pub endpoint: String,
    pub phase: String,
    pub error_class: Option<String>,
    pub status: Option<u16>,
    pub request_id: Option<String>,
    pub elapsed_ms: u64,
    pub bytes: usize,
    pub terminal: Option<Terminal>,
    pub error: Option<String>,
}

static LOG: Mutex<()> = Mutex::new(());
const NAME: &str = "ai-requests.json";

pub fn record(dir: &Path, diagnostic: Diagnostic) {
    let Ok(_held) = LOG.lock() else {
        return;
    };
    let path = dir.join(NAME);
    let mut saved = String::new();
    if let Ok(file) = crate::protection::files::open(&path) {
        let _ = file.take(64 * 1024).read_to_string(&mut saved);
    }
    let mut rows: Vec<Diagnostic> = serde_json::from_str(&saved).unwrap_or_default();
    if rows.len() >= 20 {
        rows.drain(..rows.len() - 19);
    }
    rows.push(diagnostic);
    if let Ok(bytes) = serde_json::to_vec(&rows) {
        let _ = crate::report_store::write_private(&path, &bytes);
    }
}

pub fn clear(dir: &Path) -> std::io::Result<()> {
    let _held = LOG
        .lock()
        .map_err(|_| std::io::Error::other("diagnostic log busy"))?;
    match std::fs::remove_file(dir.join(NAME)) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn buffered_background_responses_also_finish_at_completion_and_keep_the_size_cap() {
        struct Disconnect;
        impl Read for Disconnect {
            fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> {
                Err(std::io::ErrorKind::ConnectionReset.into())
            }
        }
        let frame = "data: {\"type\":\"response.completed\",\"response\":{}}\n\n";
        assert_eq!(
            read_response(&mut std::io::Cursor::new(frame).chain(Disconnect), 1024).unwrap(),
            frame
        );
        assert!(read_response(&mut std::io::Cursor::new(frame), 2).is_err());
        assert_eq!(
            read_response(&mut std::io::Cursor::new("{\"error\":{}}"), 1024).unwrap(),
            "{\"error\":{}}"
        );
    }
    #[test]
    fn terminal_requires_a_complete_real_event_and_handles_split_crlf() {
        let mut framing = Framing::default();
        assert_eq!(framing.push(b"data: {\"type\":\"response.output_text.delta\",\"delta\":\"response.completed\"}\r\n\r\n"), None);
        assert_eq!(framing.push(b"data: {\"type\":\"response.comp"), None);
        assert_eq!(
            framing.push(b"leted\",\"response\":{}}\r\n\r\n"),
            Some(Terminal {
                kind: "completed".into(),
                code: None
            })
        );
    }
    #[test]
    fn diagnostics_keep_only_fixed_error_codes_and_twenty_private_records() {
        use std::os::unix::fs::PermissionsExt;
        let dir =
            std::env::temp_dir().join(format!("talos-ai-log-{}", crate::protection::files::id()));
        std::fs::create_dir(&dir).unwrap();
        let dir = dir.canonicalize().unwrap();
        let mut framing = Framing::default();
        let terminal = framing.push(b"data: {\"type\":\"error\",\"code\":\"private-sentinel\",\"message\":\"private-sentinel\"}\n\n");
        for index in 0..25 {
            record(
                &dir,
                Diagnostic {
                    at: index.to_string(),
                    endpoint: "responses".into(),
                    phase: "body".into(),
                    error_class: None,
                    status: Some(200),
                    request_id: None,
                    elapsed_ms: 1,
                    bytes: 2,
                    terminal: terminal.clone(),
                    error: None,
                },
            );
        }
        let path = dir.join(NAME);
        let text = std::fs::read_to_string(&path).unwrap();
        let rows: Vec<Diagnostic> = serde_json::from_str(&text).unwrap();
        assert_eq!(rows.len(), 20);
        assert_eq!(rows.first().unwrap().at, "5");
        assert!(!text.contains("private-sentinel"));
        assert_eq!(
            std::fs::metadata(path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        clear(&dir).unwrap();
        assert!(!dir.join(NAME).exists());
        std::fs::remove_dir(dir).unwrap();
    }
}
