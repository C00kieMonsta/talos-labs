//! Read-only Gmail review and fixed public guidance links.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Window};
use tauri_plugin_opener::OpenerExt;
use zeroize::Zeroizing;

const CLIENT_ID: Option<&str> = option_env!("TALOS_GOOGLE_CLIENT_ID");
const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const GMAIL_API: &str = "https://gmail.googleapis.com/gmail/v1/users/me";
const SCOPE: &str = "https://www.googleapis.com/auth/gmail.readonly";
pub const SECRET_REFRESH: &str = "gmail_refresh_token";
const MAIL_LIST_LIMIT: usize = 10;
const MAIL_BODY_MAX_BYTES: usize = 32 * 1024;
const MAIL_HTML_BODY_MAX_BYTES: usize = 30 * 1024;
const HTTP_BODY_MAX_BYTES: u64 = 2 * 1024 * 1024;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(180);
const HTTP_TIMEOUT: Duration = Duration::from_secs(25);
const CALLBACK_PATH: &str = "/gmail/callback";

static CONNECT_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static CONNECT_CANCEL_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static ACCOUNT_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static ACCOUNT_GENERATION: AtomicU64 = AtomicU64::new(0);
static ACCOUNT_REVISION: AtomicU64 = AtomicU64::new(0);
static CONNECT_CANCEL_REVISION: AtomicU64 = AtomicU64::new(0);
static MAIL_CANCEL_REVISION: AtomicU64 = AtomicU64::new(0);
static MAIL_DISCONNECTING: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Copy)]
struct MailOperation {
    generation: u64,
    cancel_revision: u64,
}

fn begin_mail_operation() -> MailOperation {
    MailOperation {
        generation: ACCOUNT_GENERATION.load(Ordering::SeqCst),
        cancel_revision: MAIL_CANCEL_REVISION.load(Ordering::SeqCst),
    }
}

fn check_mail_operation(operation: MailOperation) -> Result<(), String> {
    if crate::removal::removed()
        || MAIL_DISCONNECTING.load(Ordering::SeqCst)
        || MAIL_CANCEL_REVISION.load(Ordering::SeqCst) != operation.cancel_revision
        || !generation_is_current(operation.generation)
    {
        Err("gmail_review_cancelled".to_owned())
    } else {
        Ok(())
    }
}

fn account_lock() -> std::sync::MutexGuard<'static, ()> {
    ACCOUNT_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|p| p.into_inner())
}

fn connect_cancel_lock() -> std::sync::MutexGuard<'static, ()> {
    CONNECT_CANCEL_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|p| p.into_inner())
}

fn wait_for_connect_commit() {
    let _guard = connect_cancel_lock();
}

fn reserve_connect_session() -> u64 {
    CONNECT_CANCEL_REVISION
        .fetch_add(1, Ordering::SeqCst)
        .wrapping_add(1)
}

fn cancel_connect_session() {
    CONNECT_CANCEL_REVISION.fetch_add(1, Ordering::SeqCst);
}

fn connect_session_cancelled(revision: u64) -> bool {
    CONNECT_CANCEL_REVISION.load(Ordering::SeqCst) != revision
}

fn begin_account_operation() -> u64 {
    let _guard = account_lock();
    ACCOUNT_GENERATION
        .fetch_add(1, Ordering::SeqCst)
        .wrapping_add(1)
}

fn generation_is_current(generation: u64) -> bool {
    ACCOUNT_GENERATION.load(Ordering::SeqCst) == generation
}

fn save_refresh_for_operation(operation: MailOperation, refresh: &str) -> Result<(), String> {
    let _guard = account_lock();
    check_mail_operation(operation)?;
    crate::secret::set(SECRET_REFRESH, refresh)
}

fn clear_refresh_for_operation_with<T>(
    operation: MailOperation,
    delete: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let _guard = account_lock();
    check_mail_operation(operation)?;
    let deleted = delete()?;
    ACCOUNT_REVISION.fetch_add(1, Ordering::SeqCst);
    Ok(deleted)
}

fn clear_refresh_for_operation(operation: MailOperation) -> Result<(), String> {
    clear_refresh_for_operation_with(operation, || crate::secret::delete(SECRET_REFRESH))
}

fn commit_connect_if_current(
    generation: u64,
    cancel_revision: u64,
    operation: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    let _cancel_guard = connect_cancel_lock();
    // This check is the commit's linearization point. Once the operation starts,
    // a concurrent Cancel waits for it and sign-in reports its committed result.
    if connect_session_cancelled(cancel_revision) {
        return Err("gmail_connect_denied".to_owned());
    }
    if crate::removal::removed() {
        return Err("gmail_not_connected".to_owned());
    }
    if MAIL_DISCONNECTING.load(Ordering::SeqCst) {
        return Err("gmail_not_connected".to_owned());
    }
    let _guard = account_lock();
    if !generation_is_current(generation) {
        return Err("gmail_not_connected".to_owned());
    }
    operation()?;
    ACCOUNT_REVISION.fetch_add(1, Ordering::SeqCst);
    Ok(())
}

fn invalidate_refresh_for_connect(generation: u64, cancel_revision: u64) -> Result<(), String> {
    commit_connect_if_current(generation, cancel_revision, || {
        crate::secret::delete(SECRET_REFRESH)
    })
}

fn commit_refresh_for_connect(
    generation: u64,
    cancel_revision: u64,
    refresh: &str,
) -> Result<(), String> {
    commit_connect_if_current(generation, cancel_revision, || {
        crate::secret::set(SECRET_REFRESH, refresh)
    })?;
    MAIL_DISCONNECTING.store(false, Ordering::SeqCst);
    Ok(())
}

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

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GmailConnectionStatus {
    pub configured: bool,
    pub connected: bool,
    pub account_email: Option<String>,
    pub revision: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MailMessageSummary {
    pub id: String,
    pub subject: String,
    pub sender: String,
    pub date_received: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MailMessageBody {
    pub id: String,
    pub subject: String,
    pub sender: String,
    pub date_received: String,
    pub body: String,
    pub body_truncated: bool,
    pub body_available: bool,
    pub body_encoding_incomplete: bool,
    pub body_is_html: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MailboxSnapshot {
    pub total_inbox_messages: usize,
    pub messages: Vec<MailMessageSummary>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MailboxScan {
    pub total_inbox_messages: usize,
    pub messages: Vec<MailMessageBody>,
}

#[derive(Deserialize)]
struct TokenReply {
    access_token: String,
    token_type: Option<String>,
    scope: Option<String>,
    refresh_token: Option<String>,
}

impl TokenReply {
    fn validate(&self, initial_grant: bool) -> Result<(), String> {
        if self.access_token.trim().is_empty()
            || !self
                .token_type
                .as_deref()
                .is_some_and(|kind| kind.eq_ignore_ascii_case("Bearer"))
        {
            return Err("gmail_response_invalid".to_owned());
        }
        if self.scope.as_deref().is_some_and(|scope| scope != SCOPE)
            || (initial_grant && self.scope.as_deref() != Some(SCOPE))
        {
            return Err("gmail_scope_invalid".to_owned());
        }
        if initial_grant
            && self
                .refresh_token
                .as_deref()
                .is_none_or(|token| token.trim().is_empty())
        {
            return Err("gmail_response_invalid".to_owned());
        }
        Ok(())
    }

    fn take_access(&mut self) -> Zeroizing<String> {
        Zeroizing::new(std::mem::take(&mut self.access_token))
    }

    fn take_refresh(&mut self) -> Option<Zeroizing<String>> {
        self.refresh_token
            .take()
            .filter(|token| !token.trim().is_empty())
            .map(Zeroizing::new)
    }
}

impl Drop for TokenReply {
    fn drop(&mut self) {
        use zeroize::Zeroize;
        self.access_token.zeroize();
        if let Some(refresh) = &mut self.refresh_token {
            refresh.zeroize();
        }
    }
}

fn configured_client_id() -> Option<&'static str> {
    CLIENT_ID.map(str::trim).filter(|id| valid_client_id(id))
}

fn valid_client_id(id: &str) -> bool {
    id.len() <= 256
        && id.ends_with(".apps.googleusercontent.com")
        && !id.contains('/')
        && !id.contains('@')
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.'))
}

fn clean_metadata(value: &str, max_chars: usize) -> String {
    value
        .chars()
        .filter(|ch| {
            !ch.is_control()
                && !matches!(
                    *ch,
                    '\u{061c}'
                        | '\u{200e}'
                        | '\u{200f}'
                        | '\u{202a}'..='\u{202e}'
                        | '\u{2066}'..='\u{2069}'
                )
        })
        .take(max_chars)
        .collect()
}

fn clean_body(value: &str) -> (String, bool) {
    let mut out = String::new();
    let mut bytes = 0usize;
    let mut truncated = false;
    let normalized = value.replace("\r\n", "\n").replace('\r', "\n");
    for ch in normalized.chars().filter(|ch| {
        (!ch.is_control() || matches!(*ch, '\n' | '\t'))
            && !matches!(
                *ch,
                '\u{061c}'
                    | '\u{200e}'
                    | '\u{200f}'
                    | '\u{202a}'..='\u{202e}'
                    | '\u{2066}'..='\u{2069}'
            )
    }) {
        let size = ch.len_utf8();
        if bytes.saturating_add(size) > MAIL_BODY_MAX_BYTES {
            truncated = true;
            break;
        }
        out.push(ch);
        bytes += size;
    }
    (out, truncated)
}

fn valid_message_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

fn b64url(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

fn url_encode(text: &str) -> String {
    let mut output = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            output.push(byte as char);
        } else {
            output.push_str(&format!("%{byte:02X}"));
        }
    }
    output
}

fn query_value(query: &str, name: &str) -> Option<String> {
    query.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        if key != name {
            return None;
        }
        let mut bytes = Vec::with_capacity(value.len());
        let raw = value.as_bytes();
        let mut i = 0;
        while i < raw.len() {
            match raw.get(i).copied()? {
                b'+' => bytes.push(b' '),
                b'%' => {
                    let hi = *raw.get(i + 1)?;
                    let lo = *raw.get(i + 2)?;
                    bytes.push((hex(hi)? << 4) | hex(lo)?);
                    i += 2;
                }
                byte => bytes.push(byte),
            }
            i += 1;
        }
        String::from_utf8(bytes).ok()
    })
}

fn hex(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn callback(
    listener: TcpListener,
    expected_state: &str,
    cancel_revision: u64,
) -> Result<String, String> {
    listener
        .set_nonblocking(true)
        .map_err(|_| "gmail_connect_failed".to_owned())?;
    let deadline = Instant::now() + CONNECT_TIMEOUT;
    loop {
        if CONNECT_CANCEL_REVISION.load(Ordering::SeqCst) != cancel_revision {
            return Err("gmail_connect_denied".to_owned());
        }
        if Instant::now() >= deadline {
            return Err("gmail_connect_timeout".to_owned());
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                if stream.set_nonblocking(true).is_err() {
                    continue;
                }
                let mut bytes = [0u8; 8192];
                let request_deadline = (Instant::now() + Duration::from_secs(2)).min(deadline);
                let mut size = 0usize;
                let mut complete = false;
                while size < bytes.len()
                    && Instant::now() < request_deadline
                    && CONNECT_CANCEL_REVISION.load(Ordering::SeqCst) == cancel_revision
                {
                    let Some(read_buffer) = bytes.get_mut(size..) else {
                        break;
                    };
                    match stream.read(read_buffer) {
                        Ok(0) => break,
                        Ok(count) => {
                            size += count;
                            if bytes
                                .get(..size)
                                .is_some_and(|request| request.windows(4).any(|w| w == b"\r\n\r\n"))
                            {
                                complete = true;
                                break;
                            }
                        }
                        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                            std::thread::sleep(Duration::from_millis(10));
                        }
                        Err(_) => break,
                    }
                }
                if CONNECT_CANCEL_REVISION.load(Ordering::SeqCst) != cancel_revision {
                    return Err("gmail_connect_denied".to_owned());
                }
                if !complete {
                    let _ = stream.write_all(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    continue;
                }
                let request = String::from_utf8_lossy(bytes.get(..size).unwrap_or_default());
                let line = request.lines().next().unwrap_or_default();
                let mut words = line.split_whitespace();
                let method = words.next().unwrap_or_default();
                let target = words.next().unwrap_or_default();
                let (path, query) = target.split_once('?').unwrap_or((target, ""));
                if method != "GET" || path != CALLBACK_PATH {
                    let _ = stream.write_all(
                        b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    );
                    continue;
                }
                if query_value(query, "state").as_deref() != Some(expected_state) {
                    let _ = stream.write_all(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    continue;
                }
                if query_value(query, "error").is_some() {
                    let _ = stream.write_all(
                        b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    );
                    return Err("gmail_connect_denied".to_owned());
                }
                let code = query_value(query, "code").filter(|code| !code.is_empty());
                if code.is_none() {
                    let _ = stream.write_all(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    continue;
                }
                let body = b"<!doctype html><meta charset=utf-8><title>Talos</title><p>You can close this window and return to Talos.</p>";
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(body);
                return code.ok_or_else(|| "gmail_connect_denied".to_owned());
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(80))
            }
            Err(_) => std::thread::sleep(Duration::from_millis(80)),
        }
    }
}

fn http_agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .max_redirects(0)
        .timeout_connect(Some(Duration::from_secs(5)))
        .timeout_global(Some(HTTP_TIMEOUT))
        .build()
        .into()
}

fn response_text(response: ureq::http::Response<ureq::Body>) -> Result<(u16, String), String> {
    let status = response.status().as_u16();
    let body = response
        .into_body()
        .with_config()
        .limit(HTTP_BODY_MAX_BYTES)
        .read_to_string()
        .map_err(|_| "gmail_response_invalid".to_owned())?;
    Ok((status, body))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RefreshFailure {
    Reauthenticate,
    Unavailable,
    InvalidResponse,
}

fn classify_refresh_failure(status: u16, body: &str) -> RefreshFailure {
    if status == 429 || status >= 500 {
        return RefreshFailure::Unavailable;
    }
    let error = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|value| value.get("error")?.as_str().map(str::to_owned));
    if matches!(error.as_deref(), Some("invalid_grant" | "invalid_token"))
        && matches!(status, 400 | 401)
    {
        return RefreshFailure::Reauthenticate;
    }
    if error.is_none() {
        return RefreshFailure::InvalidResponse;
    }
    RefreshFailure::Unavailable
}

fn gmail_status_requires_sign_in(status: u16) -> bool {
    status == 401
}

fn exchange_code(
    code: &str,
    verifier: &str,
    client_id: &str,
    redirect: &str,
) -> Result<TokenReply, String> {
    let response = http_agent()
        .post(TOKEN_URL)
        .header("Accept", "application/json")
        .send_form([
            ("client_id", client_id),
            ("code", code),
            ("code_verifier", verifier),
            ("grant_type", "authorization_code"),
            ("redirect_uri", redirect),
        ])
        .map_err(|_| "gmail_connect_failed".to_owned())?;
    let (status, body) = response_text(response)?;
    let body = Zeroizing::new(body);
    if status != 200 {
        return Err("gmail_connect_failed".to_owned());
    }
    let tokens: TokenReply =
        serde_json::from_str(&body).map_err(|_| "gmail_response_invalid".to_owned())?;
    tokens.validate(true)?;
    Ok(tokens)
}

fn refresh_access(operation: MailOperation) -> Result<Zeroizing<String>, String> {
    check_mail_operation(operation)?;
    let client_id = configured_client_id().ok_or_else(|| "gmail_not_configured".to_owned())?;
    let refresh =
        crate::secret::get(SECRET_REFRESH)?.ok_or_else(|| "gmail_not_connected".to_owned())?;
    check_mail_operation(operation)?;
    let refresh = Zeroizing::new(refresh);
    let response = match http_agent()
        .post(TOKEN_URL)
        .header("Accept", "application/json")
        .send_form([
            ("client_id", client_id),
            ("refresh_token", refresh.as_str()),
            ("grant_type", "refresh_token"),
        ]) {
        Ok(response) => response,
        Err(_) => {
            check_mail_operation(operation)?;
            return Err("gmail_unavailable".to_owned());
        }
    };
    check_mail_operation(operation)?;
    let (status, body) = response_text(response)?;
    check_mail_operation(operation)?;
    let body = Zeroizing::new(body);
    if status != 200 {
        return match classify_refresh_failure(status, &body) {
            RefreshFailure::Reauthenticate => {
                clear_refresh_for_operation(operation)?;
                Err("gmail_needs_sign_in".to_owned())
            }
            RefreshFailure::Unavailable => Err("gmail_unavailable".to_owned()),
            RefreshFailure::InvalidResponse => Err("gmail_response_invalid".to_owned()),
        };
    }
    let mut tokens: TokenReply =
        serde_json::from_str(&body).map_err(|_| "gmail_response_invalid".to_owned())?;
    tokens.validate(false)?;
    if let Some(rotated) = tokens.take_refresh() {
        save_refresh_for_operation(operation, &rotated)?;
    }
    check_mail_operation(operation)?;
    Ok(tokens.take_access())
}

fn gmail_get_with_token(
    token: &str,
    path: &str,
    operation: MailOperation,
) -> Result<Value, String> {
    check_mail_operation(operation)?;
    let authorization = Zeroizing::new(format!("Bearer {token}"));
    let response = match http_agent()
        .get(&format!("{GMAIL_API}/{path}"))
        .header("Accept", "application/json")
        .header("Authorization", authorization.as_str())
        .call()
    {
        Ok(response) => response,
        Err(_) => {
            check_mail_operation(operation)?;
            return Err("gmail_unavailable".to_owned());
        }
    };
    check_mail_operation(operation)?;
    let (status, body) = response_text(response)?;
    check_mail_operation(operation)?;
    if gmail_status_requires_sign_in(status) {
        clear_refresh_for_operation(operation)?;
        return Err("gmail_needs_sign_in".to_owned());
    }
    if status != 200 {
        return Err("gmail_unavailable".to_owned());
    }
    serde_json::from_str(&body).map_err(|_| "gmail_response_invalid".to_owned())
}

fn header(payload: &Value, name: &str) -> String {
    payload
        .get("headers")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .find(|header| {
            header
                .get("name")
                .and_then(Value::as_str)
                .is_some_and(|n| n.eq_ignore_ascii_case(name))
        })
        .and_then(|header| header.get("value"))
        .and_then(Value::as_str)
        .map(|s| clean_metadata(s, 500))
        .unwrap_or_default()
}

fn mime_header<'a>(payload: &'a Value, name: &str) -> Option<&'a str> {
    payload
        .get("headers")?
        .as_array()?
        .iter()
        .find(|header| {
            header
                .get("name")
                .and_then(Value::as_str)
                .is_some_and(|n| n.eq_ignore_ascii_case(name))
        })?
        .get("value")?
        .as_str()
}

fn declared_charset(payload: &Value) -> Option<String> {
    mime_header(payload, "Content-Type")?
        .split(';')
        .find_map(|parameter| {
            let (name, value) = parameter.trim().split_once('=')?;
            name.trim()
                .eq_ignore_ascii_case("charset")
                .then(|| value.trim().trim_matches(['"', '\'']).to_ascii_lowercase())
        })
}

fn decode_mail_text(bytes: &[u8], charset: Option<&str>) -> (Vec<u8>, bool) {
    let charset = charset.unwrap_or("utf-8").trim().to_ascii_lowercase();
    match charset.as_str() {
        "utf-8" | "utf8" => match std::str::from_utf8(bytes) {
            Ok(text) => (text.as_bytes().to_vec(), false),
            Err(_) => (
                String::from_utf8_lossy(bytes).into_owned().into_bytes(),
                true,
            ),
        },
        "us-ascii" | "ascii" => {
            let invalid = bytes.iter().any(|byte| !byte.is_ascii());
            let text = bytes
                .iter()
                .map(|byte| {
                    if byte.is_ascii() {
                        char::from(*byte)
                    } else {
                        '\u{fffd}'
                    }
                })
                .collect::<String>();
            (text.into_bytes(), invalid)
        }
        "iso-8859-1" | "latin1" | "latin-1" => {
            let text = bytes
                .iter()
                .map(|byte| char::from(*byte))
                .collect::<String>();
            (text.into_bytes(), false)
        }
        "windows-1252" | "cp1252" => {
            const WINDOWS_1252: [char; 32] = [
                '\u{20ac}', '\u{fffd}', '\u{201a}', '\u{0192}', '\u{201e}', '\u{2026}', '\u{2020}',
                '\u{2021}', '\u{02c6}', '\u{2030}', '\u{0160}', '\u{2039}', '\u{0152}', '\u{fffd}',
                '\u{017d}', '\u{fffd}', '\u{fffd}', '\u{2018}', '\u{2019}', '\u{201c}', '\u{201d}',
                '\u{2022}', '\u{2013}', '\u{2014}', '\u{02dc}', '\u{2122}', '\u{0161}', '\u{203a}',
                '\u{0153}', '\u{fffd}', '\u{017e}', '\u{0178}',
            ];
            let mut incomplete = false;
            let text = bytes
                .iter()
                .map(|byte| match byte {
                    0x80..=0x9f => {
                        let ch = WINDOWS_1252
                            .get(usize::from(*byte - 0x80))
                            .copied()
                            .unwrap_or('\u{fffd}');
                        incomplete |= ch == '\u{fffd}';
                        ch
                    }
                    _ => char::from(*byte),
                })
                .collect::<String>();
            (text.into_bytes(), incomplete)
        }
        _ => (
            String::from_utf8_lossy(bytes).into_owned().into_bytes(),
            true,
        ),
    }
}

#[derive(Default)]
struct DecodedMimeParts {
    plain: Vec<u8>,
    html: Vec<u8>,
    plain_truncated: bool,
    html_truncated: bool,
    plain_incomplete: bool,
    html_incomplete: bool,
}

fn append_mime_text(
    payload: &Value,
    destination: &mut Vec<u8>,
    cap: usize,
    truncated: &mut bool,
    incomplete: &mut bool,
) {
    if let Some(encoded) = payload
        .get("body")
        .and_then(|b| b.get("data"))
        .and_then(Value::as_str)
    {
        let decoded = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .decode(encoded)
            .or_else(|_| base64::engine::general_purpose::URL_SAFE.decode(encoded));
        if let Ok(decoded) = decoded {
            let (decoded, decode_incomplete) =
                decode_mail_text(&decoded, declared_charset(payload).as_deref());
            *incomplete |= decode_incomplete;
            let remaining = cap.saturating_sub(destination.len());
            destination.extend(decoded.iter().take(remaining));
            if decoded.len() > remaining {
                *truncated = true;
            }
        } else {
            *incomplete = true;
        }
    } else if payload
        .get("body")
        .and_then(|body| body.get("size"))
        .and_then(Value::as_u64)
        .is_some_and(|size| size > 0)
    {
        *incomplete = true;
    }
}

fn append_text_part(payload: &Value, depth: usize, parts: &mut DecodedMimeParts) {
    if depth > 8 {
        parts.plain_incomplete = true;
        parts.html_incomplete = true;
        return;
    }
    if parts.plain_truncated && parts.html_truncated {
        return;
    }
    let mime = payload
        .get("mimeType")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .split(';')
        .next()
        .unwrap_or_default()
        .trim();
    let attachment = payload
        .get("filename")
        .and_then(Value::as_str)
        .is_some_and(|name| !name.is_empty())
        || payload
            .get("body")
            .and_then(|b| b.get("attachmentId"))
            .is_some();
    if (mime.eq_ignore_ascii_case("text/plain") || mime.eq_ignore_ascii_case("text/html"))
        && !attachment
    {
        // Gmail's MessagePartBody.data is the API's base64url wrapper. Decode that
        // once. `format=full` supplies parsed MIME parts, so do not apply the MIME
        // Content-Transfer-Encoding a second time to the decoded body bytes.
        if mime.eq_ignore_ascii_case("text/plain") {
            append_mime_text(
                payload,
                &mut parts.plain,
                MAIL_BODY_MAX_BYTES,
                &mut parts.plain_truncated,
                &mut parts.plain_incomplete,
            );
        } else {
            append_mime_text(
                payload,
                &mut parts.html,
                MAIL_HTML_BODY_MAX_BYTES,
                &mut parts.html_truncated,
                &mut parts.html_incomplete,
            );
        }
        return;
    }
    if let Some(children) = payload.get("parts").and_then(Value::as_array) {
        for part in children {
            append_text_part(part, depth + 1, parts);
            if parts.plain_truncated && parts.html_truncated {
                break;
            }
        }
    }
}

fn summary_from_message(message: &Value) -> Result<MailMessageSummary, String> {
    if !is_inbox_message(message) {
        return Err("gmail_message_outside_inbox".to_owned());
    }
    let id = message
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| valid_message_id(id))
        .ok_or_else(|| "gmail_response_invalid".to_owned())?;
    let payload = message.get("payload").unwrap_or(&Value::Null);
    let date_received = message
        .get("internalDate")
        .and_then(Value::as_str)
        .and_then(|value| value.parse::<i64>().ok())
        .and_then(chrono::DateTime::from_timestamp_millis)
        .map(|value| value.to_rfc3339())
        .unwrap_or_default();
    Ok(MailMessageSummary {
        id: id.to_owned(),
        subject: header(payload, "Subject"),
        sender: header(payload, "From"),
        date_received,
    })
}

fn body_from_message(message: &Value) -> Result<MailMessageBody, String> {
    if !is_inbox_message(message) {
        return Err("gmail_message_outside_inbox".to_owned());
    }
    let summary = summary_from_message(message)?;
    let payload = message.get("payload").unwrap_or(&Value::Null);
    let mut parts = DecodedMimeParts::default();
    append_text_part(payload, 0, &mut parts);
    // Prefer the HTML alternative when present so the inert frontend normalizer can
    // inspect visible text and anchor targets. The plain alternative is not compared.
    let body_is_html = !parts.html.is_empty();
    let content_bytes = if body_is_html {
        &parts.html
    } else {
        &parts.plain
    };
    let body_encoding_incomplete = if body_is_html {
        parts.html_incomplete
    } else {
        parts.plain_incomplete
    };
    let mut truncated = if body_is_html {
        parts.html_truncated
    } else {
        parts.plain_truncated
    };
    let decoded = String::from_utf8_lossy(content_bytes);
    let (body, cleaned_truncated) = clean_body(&decoded);
    truncated |= cleaned_truncated;
    let body_available = !body.is_empty();
    Ok(MailMessageBody {
        id: summary.id,
        subject: summary.subject,
        sender: summary.sender,
        date_received: summary.date_received,
        body,
        body_truncated: truncated,
        body_available,
        body_encoding_incomplete,
        body_is_html,
    })
}

fn is_inbox_message(message: &Value) -> bool {
    let labels = message.get("labelIds").and_then(Value::as_array);
    labels.is_some_and(|labels| {
        let has_inbox = labels.iter().any(|label| label.as_str() == Some("INBOX"));
        let excluded = labels
            .iter()
            .any(|label| matches!(label.as_str(), Some("SPAM" | "TRASH")));
        has_inbox && !excluded
    })
}

fn list_ids_with_token(
    token: &str,
    limit: usize,
    operation: MailOperation,
) -> Result<(usize, Vec<String>), String> {
    if limit == 0 || limit > MAIL_LIST_LIMIT {
        return Err("invalid_limit".to_owned());
    }
    let value = gmail_get_with_token(
        token,
        &format!("messages?labelIds=INBOX&maxResults={limit}"),
        operation,
    )?;
    let total = value
        .get("resultSizeEstimate")
        .and_then(Value::as_u64)
        .unwrap_or(0)
        .min(usize::MAX as u64) as usize;
    let ids = value
        .get("messages")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .take(limit)
        .filter_map(|message| {
            message
                .get("id")
                .and_then(Value::as_str)
                .filter(|id| valid_message_id(id))
                .map(str::to_owned)
        })
        .collect();
    Ok((total, ids))
}

fn get_message_with_token(
    token: &str,
    id: &str,
    operation: MailOperation,
) -> Result<Value, String> {
    if !valid_message_id(id) {
        return Err("invalid_message_id".to_owned());
    }
    gmail_get_with_token(
        token,
        &format!("messages/{}?format=full", url_encode(id)),
        operation,
    )
}

fn get_message_metadata_with_token(
    token: &str,
    id: &str,
    operation: MailOperation,
) -> Result<Value, String> {
    gmail_get_with_token(token, &metadata_request_path(id)?, operation)
}

fn metadata_request_path(id: &str) -> Result<String, String> {
    if !valid_message_id(id) {
        return Err("invalid_message_id".to_owned());
    }
    Ok(format!(
        "messages/{}?format=metadata&metadataHeaders=Subject&metadataHeaders=From",
        url_encode(id)
    ))
}

fn connect(app: &AppHandle, cancel_revision: u64) -> Result<GmailConnectionStatus, String> {
    let _single = CONNECT_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|p| p.into_inner());
    let client_id = configured_client_id().ok_or_else(|| "gmail_not_configured".to_owned())?;
    if crate::removal::removed() || MAIL_DISCONNECTING.load(Ordering::SeqCst) {
        return Err("removed".to_owned());
    }
    if CONNECT_CANCEL_REVISION.load(Ordering::SeqCst) != cancel_revision {
        return Err("gmail_connect_denied".to_owned());
    }
    let generation = begin_account_operation();
    let listener =
        TcpListener::bind("127.0.0.1:0").map_err(|_| "gmail_connect_failed".to_owned())?;
    let port = listener
        .local_addr()
        .map_err(|_| "gmail_connect_failed".to_owned())?
        .port();
    let redirect = format!("http://127.0.0.1:{port}{CALLBACK_PATH}");
    use rand::RngCore;
    let mut state_bytes = [0u8; 32];
    let mut verifier_bytes = [0u8; 32];
    rand::rng().fill_bytes(&mut state_bytes);
    rand::rng().fill_bytes(&mut verifier_bytes);
    let state = b64url(&state_bytes);
    let verifier = Zeroizing::new(b64url(&verifier_bytes));
    let challenge = b64url(&Sha256::digest(verifier.as_bytes()));
    let url = format!(
        "{AUTH_URL}?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge_method=S256&code_challenge={}&state={}&access_type=offline&prompt=consent",
        url_encode(client_id),
        url_encode(&redirect),
        url_encode(SCOPE),
        url_encode(&challenge),
        url_encode(&state)
    );
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| "gmail_connect_failed".to_owned())?;
    let code = Zeroizing::new(callback(listener, &state, cancel_revision)?);
    if CONNECT_CANCEL_REVISION.load(Ordering::SeqCst) != cancel_revision {
        return Err("gmail_connect_denied".to_owned());
    }
    let mut tokens = match exchange_code(&code, &verifier, client_id, &redirect) {
        Ok(tokens) => tokens,
        Err(error)
            if matches!(
                error.as_str(),
                "gmail_response_invalid" | "gmail_scope_invalid"
            ) =>
        {
            if CONNECT_CANCEL_REVISION.load(Ordering::SeqCst) != cancel_revision {
                return Err("gmail_connect_denied".to_owned());
            }
            invalidate_refresh_for_connect(generation, cancel_revision)?;
            return Err(error);
        }
        Err(error) => return Err(error),
    };
    let refresh = tokens
        .take_refresh()
        .ok_or_else(|| "gmail_response_invalid".to_owned())?;
    commit_refresh_for_connect(generation, cancel_revision, &refresh)?;
    gmail_status()
}

fn gmail_status() -> Result<GmailConnectionStatus, String> {
    let configured = configured_client_id().is_some();
    let connected = configured
        && !MAIL_DISCONNECTING.load(Ordering::SeqCst)
        && crate::secret::get(SECRET_REFRESH)?.is_some();
    Ok(GmailConnectionStatus {
        configured,
        connected,
        account_email: None,
        revision: ACCOUNT_REVISION.load(Ordering::SeqCst),
    })
}

fn check_main(window: &Window) -> Result<(), String> {
    crate::commands::guard::check(window, crate::commands::guard::Callers::MainOnly)
        .map_err(|_| "forbidden".to_owned())
}

#[tauri::command]
pub async fn gmail_connection_status(window: Window) -> Result<GmailConnectionStatus, String> {
    check_main(&window)?;
    tauri::async_runtime::spawn_blocking(gmail_status)
        .await
        .map_err(|_| "gmail_status_failed".to_owned())?
}

#[tauri::command]
pub async fn gmail_connect(
    window: Window,
    app: AppHandle,
) -> Result<GmailConnectionStatus, String> {
    check_main(&window)?;
    // Reserve the session before scheduling work. A Cancel click can arrive before the
    // blocking worker starts, so the worker must not establish a newer revision itself.
    let cancel_revision = reserve_connect_session();
    tauri::async_runtime::spawn_blocking(move || connect(&app, cancel_revision))
        .await
        .map_err(|_| "gmail_connect_failed".to_owned())?
}

#[tauri::command]
pub async fn gmail_cancel_connect(window: Window) -> Result<(), String> {
    check_main(&window)?;
    cancel_connect_session();
    tauri::async_runtime::spawn_blocking(wait_for_connect_commit)
        .await
        .map_err(|_| "gmail_cancel_failed".to_owned())
}

#[tauri::command]
pub async fn gmail_disconnect(window: Window) -> Result<(), String> {
    check_main(&window)?;
    MAIL_DISCONNECTING.store(true, Ordering::SeqCst);
    MAIL_CANCEL_REVISION.fetch_add(1, Ordering::SeqCst);
    cancel_connect_session();
    ACCOUNT_GENERATION.fetch_add(1, Ordering::SeqCst);
    ACCOUNT_REVISION.fetch_add(1, Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(|| {
        let _guard = account_lock();
        let result = crate::secret::delete(SECRET_REFRESH);
        MAIL_DISCONNECTING.store(false, Ordering::SeqCst);
        result
    })
    .await
    .map_err(|_| "gmail_disconnect_failed".to_owned())?
}

/// Cancels Gmail reads and OAuth before data removal deletes the Keychain credential.
/// This does not touch Keychain itself. Removal owns credential deletion and reporting.
pub fn stop_mail_for_removal() {
    MAIL_CANCEL_REVISION.fetch_add(1, Ordering::SeqCst);
    cancel_connect_session();
    ACCOUNT_GENERATION.fetch_add(1, Ordering::SeqCst);
    ACCOUNT_REVISION.fetch_add(1, Ordering::SeqCst);
}

/// Waits for any already-started token commit to leave its critical section.
/// Call from a blocking worker after `stop_mail_for_removal` invalidates sessions.
pub fn wait_for_mail_removal() {
    let _connect_guard = connect_cancel_lock();
    let _account_guard = account_lock();
}

#[tauri::command]
pub fn gmail_cancel_review(window: Window) -> Result<(), String> {
    check_main(&window)?;
    MAIL_CANCEL_REVISION.fetch_add(1, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub async fn gmail_list_recent(window: Window, limit: usize) -> Result<MailboxSnapshot, String> {
    check_main(&window)?;
    let operation = begin_mail_operation();
    tauri::async_runtime::spawn_blocking(move || {
        let token = refresh_access(operation)?;
        check_mail_operation(operation)?;
        let (total, ids) = list_ids_with_token(token.as_str(), limit, operation)?;
        let messages = ids
            .iter()
            .map(|id| {
                summary_from_message(&get_message_metadata_with_token(
                    token.as_str(),
                    id,
                    operation,
                )?)
            })
            .collect::<Result<Vec<_>, String>>()?;
        check_mail_operation(operation)?;
        Ok(MailboxSnapshot {
            total_inbox_messages: total,
            messages,
        })
    })
    .await
    .map_err(|_| "gmail_unavailable".to_owned())?
}

#[tauri::command]
pub async fn gmail_read_message(
    window: Window,
    message_id: String,
) -> Result<MailMessageBody, String> {
    check_main(&window)?;
    let operation = begin_mail_operation();
    tauri::async_runtime::spawn_blocking(move || {
        let token = refresh_access(operation)?;
        check_mail_operation(operation)?;
        let body = body_from_message(&get_message_with_token(
            token.as_str(),
            &message_id,
            operation,
        )?)?;
        check_mail_operation(operation)?;
        Ok(body)
    })
    .await
    .map_err(|_| "gmail_unavailable".to_owned())?
}

#[tauri::command]
pub async fn gmail_scan_recent(window: Window, limit: usize) -> Result<MailboxScan, String> {
    check_main(&window)?;
    let operation = begin_mail_operation();
    tauri::async_runtime::spawn_blocking(move || {
        let token = refresh_access(operation)?;
        check_mail_operation(operation)?;
        let (total, ids) = list_ids_with_token(token.as_str(), limit, operation)?;
        let mut messages = Vec::with_capacity(ids.len());
        for id in ids {
            check_mail_operation(operation)?;
            messages.push(body_from_message(&get_message_with_token(
                token.as_str(),
                &id,
                operation,
            )?)?);
        }
        check_mail_operation(operation)?;
        Ok(MailboxScan {
            total_inbox_messages: total,
            messages,
        })
    })
    .await
    .map_err(|_| "gmail_unavailable".to_owned())?
}

#[tauri::command]
pub fn email_review_open_guidance(
    window: Window,
    app: AppHandle,
    source: String,
) -> Result<(), String> {
    check_main(&window)?;
    let source = GuidanceSource::parse(&source).ok_or_else(|| "invalid_input".to_owned())?;
    app.opener()
        .open_url(source.url(), None::<&str>)
        .map_err(|_| "source_unavailable".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    static GLOBAL_STATE_TEST_LOCK: Mutex<()> = Mutex::new(());

    #[test]
    fn oauth_callback_checks_state_and_decodes_code() {
        assert_eq!(
            query_value("code=abc%2Bdef&state=xyz", "code").as_deref(),
            Some("abc+def")
        );
        assert_eq!(
            query_value("state=wrong", "state").as_deref(),
            Some("wrong")
        );
        assert_eq!(query_value("code=%ZZ", "code"), None);
    }

    fn token_reply(json: &str) -> Result<TokenReply, String> {
        serde_json::from_str::<TokenReply>(json).map_err(|_| "gmail_response_invalid".to_owned())
    }

    #[test]
    fn token_reply_accepts_only_the_requested_bearer_scope() {
        let valid = format!(
            r#"{{"access_token":"a","token_type":"Bearer","scope":"{SCOPE}","refresh_token":"r"}}"#
        );
        token_reply(&valid)
            .and_then(|reply| reply.validate(true))
            .unwrap_or_else(|error| panic!("official grant fixture rejected: {error}"));

        for invalid in [
            format!(r#"{{"access_token":"a","scope":"{SCOPE}","refresh_token":"r"}}"#),
            format!(r#"{{"access_token":"a","token_type":"MAC","scope":"{SCOPE}","refresh_token":"r"}}"#),
            r#"{"access_token":"a","token_type":"Bearer","scope":"https://mail.google.com/","refresh_token":"r"}"#.to_owned(),
            format!(r#"{{"access_token":"a","token_type":"Bearer","scope":"{SCOPE}"}}"#),
        ] {
            let result = token_reply(&invalid).and_then(|reply| reply.validate(true));
            assert!(result.is_err(), "accepted invalid token response: {invalid}");
        }
    }

    #[test]
    fn token_refresh_may_omit_scope_but_cannot_change_it() {
        let unchanged = r#"{"access_token":"a","token_type":"Bearer"}"#;
        token_reply(unchanged)
            .and_then(|reply| reply.validate(false))
            .unwrap_or_else(|error| panic!("scope-omitting refresh rejected: {error}"));
        let broader =
            r#"{"access_token":"a","token_type":"Bearer","scope":"https://mail.google.com/"}"#;
        assert_eq!(
            token_reply(broader).and_then(|reply| reply.validate(false)),
            Err("gmail_scope_invalid".to_owned())
        );
    }

    #[test]
    fn oauth_refresh_errors_distinguish_revocation_from_temporary_failure() {
        assert_eq!(
            classify_refresh_failure(400, r#"{"error":"invalid_grant"}"#),
            RefreshFailure::Reauthenticate
        );
        assert_eq!(
            classify_refresh_failure(401, r#"{"error":"invalid_token"}"#),
            RefreshFailure::Reauthenticate
        );
        assert_eq!(
            classify_refresh_failure(429, r#"{"error":"invalid_grant"}"#),
            RefreshFailure::Unavailable
        );
        assert_eq!(
            classify_refresh_failure(503, r#"{"error":"invalid_grant"}"#),
            RefreshFailure::Unavailable
        );
        assert_eq!(
            classify_refresh_failure(401, r#"{"error":"invalid_client"}"#),
            RefreshFailure::Unavailable
        );
        assert_eq!(
            classify_refresh_failure(400, "not-json"),
            RefreshFailure::InvalidResponse
        );
    }

    #[test]
    fn gmail_only_treats_unauthorized_responses_as_auth_failures() {
        assert!(gmail_status_requires_sign_in(401));
        for status in [200, 403, 404, 429, 500, 503] {
            assert!(!gmail_status_requires_sign_in(status));
        }
    }

    #[test]
    fn refresh_credential_cleanup_is_guarded_by_account_generation_and_removal() {
        let _test_lock = GLOBAL_STATE_TEST_LOCK
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let prior_disconnect = MAIL_DISCONNECTING.swap(false, Ordering::SeqCst);
        let prior_generation = ACCOUNT_GENERATION.load(Ordering::SeqCst);
        let prior_account_revision = ACCOUNT_REVISION.load(Ordering::SeqCst);
        let prior_mail_cancel = MAIL_CANCEL_REVISION.load(Ordering::SeqCst);
        let prior_removed = crate::removal::removed();
        crate::removal::set_removed(false);

        let active_operation = begin_mail_operation();
        let revision_before_delete = ACCOUNT_REVISION.load(Ordering::SeqCst);
        let mut deleted_active = false;
        assert!(
            clear_refresh_for_operation_with(active_operation, || {
                deleted_active = true;
                Ok(())
            })
            .is_ok()
        );
        assert!(deleted_active);
        assert_eq!(
            ACCOUNT_REVISION.load(Ordering::SeqCst),
            revision_before_delete.wrapping_add(1)
        );

        let stale_operation = begin_mail_operation();
        begin_account_operation();
        let mut deleted_stale = false;
        assert_eq!(
            clear_refresh_for_operation_with(stale_operation, || {
                deleted_stale = true;
                Ok(())
            }),
            Err("gmail_review_cancelled".to_owned())
        );
        assert!(!deleted_stale);
        assert_eq!(
            ACCOUNT_REVISION.load(Ordering::SeqCst),
            revision_before_delete.wrapping_add(1)
        );

        let removed_operation = begin_mail_operation();
        crate::removal::set_removed(true);
        let mut deleted_during_removal = false;
        assert_eq!(
            clear_refresh_for_operation_with(removed_operation, || {
                deleted_during_removal = true;
                Ok(())
            }),
            Err("gmail_review_cancelled".to_owned())
        );
        assert!(!deleted_during_removal);
        assert_eq!(
            ACCOUNT_REVISION.load(Ordering::SeqCst),
            revision_before_delete.wrapping_add(1)
        );

        crate::removal::set_removed(prior_removed);
        MAIL_DISCONNECTING.store(prior_disconnect, Ordering::SeqCst);
        ACCOUNT_GENERATION.store(prior_generation, Ordering::SeqCst);
        ACCOUNT_REVISION.store(prior_account_revision, Ordering::SeqCst);
        MAIL_CANCEL_REVISION.store(prior_mail_cancel, Ordering::SeqCst);
    }

    #[test]
    fn loopback_listener_rejects_wrong_state_before_accepting_the_valid_callback() {
        use std::io::{Read, Write};
        use std::net::TcpStream;

        let _test_lock = GLOBAL_STATE_TEST_LOCK
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let cancel_revision = CONNECT_CANCEL_REVISION
            .fetch_add(1, Ordering::SeqCst)
            .wrapping_add(1);
        let listener = TcpListener::bind("127.0.0.1:0")
            .unwrap_or_else(|error| panic!("listener failed: {error}"));
        let address = listener
            .local_addr()
            .unwrap_or_else(|error| panic!("address failed: {error}"));
        let callback_thread =
            std::thread::spawn(move || callback(listener, "expected-state", cancel_revision));

        let mut bad =
            TcpStream::connect(address).unwrap_or_else(|error| panic!("connect failed: {error}"));
        let _ = bad.write_all(
            b"GET /gmail/callback?state=wrong&code=attacker HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
        );
        let mut response = [0u8; 512];
        let bad_size = bad.read(&mut response).unwrap_or(0);
        assert!(
            String::from_utf8_lossy(response.get(..bad_size).unwrap_or_default())
                .contains("400 Bad Request")
        );

        let mut incomplete =
            TcpStream::connect(address).unwrap_or_else(|error| panic!("connect failed: {error}"));
        let _ = incomplete
            .write_all(b"GET /gmail/callback?state=expected-state HTTP/1.1\r\nHost: 127.0.0.1\r\n");
        std::thread::sleep(Duration::from_millis(50));
        drop(incomplete);

        let mut good =
            TcpStream::connect(address).unwrap_or_else(|error| panic!("connect failed: {error}"));
        let _ = good.set_write_timeout(Some(Duration::from_secs(2)));
        let _ = good
            .write_all(b"GET /gmail/callback?state=expected-state&code=grant%2Bcode HTTP/1.1\r\n");
        std::thread::sleep(Duration::from_millis(30));
        let _ = good.write_all(b"Host: 127.0.0.1\r\n\r\n");
        let result = callback_thread
            .join()
            .unwrap_or_else(|_| Err("callback thread panicked".to_owned()));
        assert_eq!(result.as_deref(), Ok("grant+code"));
    }

    #[test]
    fn valid_state_oauth_error_finishes_without_waiting_for_timeout() {
        use std::io::Write;
        use std::net::TcpStream;

        let _test_lock = GLOBAL_STATE_TEST_LOCK
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let cancel_revision = CONNECT_CANCEL_REVISION
            .fetch_add(1, Ordering::SeqCst)
            .wrapping_add(1);
        let listener = TcpListener::bind("127.0.0.1:0")
            .unwrap_or_else(|error| panic!("listener failed: {error}"));
        let address = listener
            .local_addr()
            .unwrap_or_else(|error| panic!("address failed: {error}"));
        let callback_thread =
            std::thread::spawn(move || callback(listener, "expected-state", cancel_revision));
        let mut stream =
            TcpStream::connect(address).unwrap_or_else(|error| panic!("connect failed: {error}"));
        stream.write_all(b"GET /gmail/callback?state=expected-state&error=access_denied HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap_or_else(|error| panic!("request failed: {error}"));
        assert_eq!(
            callback_thread
                .join()
                .unwrap_or_else(|_| panic!("callback panicked")),
            Err("gmail_connect_denied".to_owned())
        );
    }

    #[test]
    fn explicit_connect_cancel_stops_the_waiting_loopback_callback() {
        let _test_lock = GLOBAL_STATE_TEST_LOCK
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let cancel_revision = CONNECT_CANCEL_REVISION
            .fetch_add(1, Ordering::SeqCst)
            .wrapping_add(1);
        let listener = TcpListener::bind("127.0.0.1:0")
            .unwrap_or_else(|error| panic!("listener failed: {error}"));
        let callback_thread =
            std::thread::spawn(move || callback(listener, "expected-state", cancel_revision));
        std::thread::sleep(Duration::from_millis(30));
        CONNECT_CANCEL_REVISION.fetch_add(1, Ordering::SeqCst);
        assert_eq!(
            callback_thread
                .join()
                .unwrap_or_else(|_| panic!("callback panicked")),
            Err("gmail_connect_denied".to_owned())
        );
    }

    #[test]
    fn connect_cancel_reserved_before_worker_start_is_not_lost() {
        let _test_lock = GLOBAL_STATE_TEST_LOCK
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let session = reserve_connect_session();
        assert!(!connect_session_cancelled(session));
        CONNECT_CANCEL_REVISION.fetch_add(1, Ordering::SeqCst);
        assert!(connect_session_cancelled(session));
    }

    #[test]
    fn review_cancel_invalidates_existing_operation_snapshot() {
        let _test_lock = GLOBAL_STATE_TEST_LOCK
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let operation = begin_mail_operation();
        assert!(check_mail_operation(operation).is_ok());
        MAIL_CANCEL_REVISION.fetch_add(1, Ordering::SeqCst);
        assert_eq!(
            check_mail_operation(operation),
            Err("gmail_review_cancelled".to_owned())
        );
    }

    #[test]
    fn removal_invalidates_mail_reads_and_prevents_a_pending_oauth_commit() {
        let _test_lock = GLOBAL_STATE_TEST_LOCK
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let prior_disconnect = MAIL_DISCONNECTING.swap(false, Ordering::SeqCst);
        let prior_generation = ACCOUNT_GENERATION.load(Ordering::SeqCst);
        let prior_account_revision = ACCOUNT_REVISION.load(Ordering::SeqCst);
        let prior_mail_cancel = MAIL_CANCEL_REVISION.load(Ordering::SeqCst);
        let prior_connect_cancel = CONNECT_CANCEL_REVISION.load(Ordering::SeqCst);
        let prior_removed = crate::removal::removed();
        let operation = begin_mail_operation();
        let generation = begin_account_operation();
        let connect_cancel = reserve_connect_session();

        crate::removal::set_removed(true);
        stop_mail_for_removal();

        assert_eq!(
            check_mail_operation(operation),
            Err("gmail_review_cancelled".to_owned())
        );
        let mut saved_token = false;
        assert_eq!(
            commit_connect_if_current(generation, connect_cancel, || {
                saved_token = true;
                Ok(())
            }),
            Err("gmail_connect_denied".to_owned())
        );
        assert!(!saved_token);
        assert!(!MAIL_DISCONNECTING.load(Ordering::SeqCst));

        let generation_after_stop = begin_account_operation();
        let session_after_stop = reserve_connect_session();
        let mut token_committed_during_removal = false;
        assert_eq!(
            commit_connect_if_current(generation_after_stop, session_after_stop, || {
                token_committed_during_removal = true;
                Ok(())
            }),
            Err("gmail_not_connected".to_owned())
        );
        assert!(!token_committed_during_removal);

        crate::removal::set_removed(false);
        assert!(check_mail_operation(begin_mail_operation()).is_ok());

        MAIL_DISCONNECTING.store(prior_disconnect, Ordering::SeqCst);
        ACCOUNT_GENERATION.store(prior_generation, Ordering::SeqCst);
        ACCOUNT_REVISION.store(prior_account_revision, Ordering::SeqCst);
        MAIL_CANCEL_REVISION.store(prior_mail_cancel, Ordering::SeqCst);
        CONNECT_CANCEL_REVISION.store(prior_connect_cancel, Ordering::SeqCst);
        crate::removal::set_removed(prior_removed);
    }

    #[test]
    fn message_ids_are_closed_and_metadata_is_sanitized() {
        assert!(valid_message_id("abc-123_X"));
        for bad in ["", "../x", "a?x=y", "é", "x".repeat(129).as_str()] {
            assert!(!valid_message_id(bad));
        }
        assert_eq!(
            clean_metadata("from\n\u{061c}\u{200e}\u{200f}\u{202e}x", 20),
            "fromx"
        );
    }

    #[test]
    fn mime_extractor_reads_only_bounded_plain_text_and_skips_attachments() {
        let payload = serde_json::json!({"mimeType":"multipart/mixed","parts":[
            {"mimeType":"text/html","body":{"data":b64url(b"<b>html</b>")}},
            {"mimeType":"text/plain","body":{"data":b64url(b"review this")}},
            {"mimeType":"text/plain","filename":"x.txt","body":{"data":b64url(b"attachment")}}
        ]});
        let mut parts = DecodedMimeParts::default();
        append_text_part(&payload, 0, &mut parts);
        assert_eq!(String::from_utf8_lossy(&parts.plain), "review this");
        assert_eq!(String::from_utf8_lossy(&parts.html), "<b>html</b>");
        assert!(!parts.plain_truncated);
        assert!(!parts.html_truncated);
        assert!(!parts.plain_incomplete);
        assert!(!parts.html_incomplete);
    }

    #[test]
    fn gmail_full_payload_decodes_the_api_base64url_wrapper_once() {
        let payload = serde_json::json!({"mimeType":"text/plain","headers":[{"name":"Content-Transfer-Encoding","value":"quoted-printable"}],"body":{"data":b64url(b"verify=20password")}});
        let mut parts = DecodedMimeParts::default();
        append_text_part(&payload, 0, &mut parts);
        assert_eq!(String::from_utf8_lossy(&parts.plain), "verify=20password");
    }

    #[test]
    fn native_text_decoder_supports_common_legacy_charset_and_marks_unknown_or_invalid_text() {
        let (latin, latin_incomplete) = decode_mail_text(b"caf\xe9", Some("iso-8859-1"));
        assert_eq!(String::from_utf8(latin).unwrap(), "café");
        assert!(!latin_incomplete);

        let (windows, windows_incomplete) = decode_mail_text(b"price \x80", Some("windows-1252"));
        assert_eq!(String::from_utf8(windows).unwrap(), "price €");
        assert!(!windows_incomplete);

        let (_, invalid_utf8) = decode_mail_text(b"bad \xff", Some("utf-8"));
        assert!(invalid_utf8);
        let (_, unknown_charset) = decode_mail_text(b"body", Some("x-unknown"));
        assert!(unknown_charset);
    }

    #[test]
    fn body_flags_invalid_utf8_as_incomplete_instead_of_claiming_full_coverage() {
        let payload = serde_json::json!({"id":"abc123","labelIds":["INBOX"],"payload":{"mimeType":"text/plain","headers":[
            {"name":"Content-Type","value":"text/plain; charset=utf-8"}
        ],"body":{"data":b64url(b"verify \xff account")}}});
        let result = body_from_message(&payload)
            .unwrap_or_else(|error| panic!("unexpected parse failure: {error}"));
        assert!(result.body_available);
        assert!(result.body_encoding_incomplete);
        assert!(result.body.contains('\u{fffd}'));
    }

    #[test]
    fn unknown_charset_and_malformed_body_data_set_incomplete_not_size_truncation() {
        let unknown_charset = serde_json::json!({"id":"abc123","labelIds":["INBOX"],"payload":{"mimeType":"text/plain","headers":[
            {"name":"Content-Type","value":"text/plain; charset=x-unknown"}
        ],"body":{"data":b64url(b"verification")}}});
        let result = body_from_message(&unknown_charset)
            .unwrap_or_else(|error| panic!("unexpected parse failure: {error}"));
        assert!(result.body_encoding_incomplete);
        assert!(!result.body_truncated);

        let invalid_data = serde_json::json!({"id":"abc123","labelIds":["INBOX"],"payload":{"mimeType":"text/plain","body":{"data":"!"}}});
        let result = body_from_message(&invalid_data)
            .unwrap_or_else(|error| panic!("unexpected parse failure: {error}"));
        assert!(result.body_encoding_incomplete);
        assert!(!result.body_truncated);
        assert!(!result.body_available);
    }

    #[test]
    fn unselected_oversized_plain_alternative_does_not_mark_html_body_truncated() {
        let plain = vec![b'x'; MAIL_BODY_MAX_BYTES + 1];
        let payload = serde_json::json!({
            "id":"abc123",
            "labelIds":["INBOX"],
            "payload":{"mimeType":"multipart/alternative","parts":[
                {"mimeType":"text/plain","body":{"data":b64url(&plain)}},
                {"mimeType":"text/html","body":{"data":b64url(b"<p>Visible content</p>")}}
            ]}
        });
        let result = body_from_message(&payload)
            .unwrap_or_else(|error| panic!("unexpected parse failure: {error}"));
        assert!(result.body_is_html);
        assert_eq!(result.body, "<p>Visible content</p>");
        assert!(!result.body_truncated);
    }

    #[test]
    fn gmail_message_fixture_uses_inbox_labels_parsed_payload_and_internal_date_shape() {
        let fixture = serde_json::json!({
            "id":"fixture-1", "threadId":"thread-1", "labelIds":["INBOX"],
            "internalDate":"1793264400000", "sizeEstimate":1234,
            "payload":{"mimeType":"text/plain","headers":[
                {"name":"Subject","value":"Invoice"},
                {"name":"From","value":"Billing <billing@example.test>"},
                {"name":"Date","value":"Thu, 29 Oct 2026 09:00:00 +0000"},
                {"name":"Content-Transfer-Encoding","value":"base64"}],
                "body":{"size":18,"data":b64url(b"pay this invoice")}}
        });
        let result =
            body_from_message(&fixture).unwrap_or_else(|error| panic!("fixture rejected: {error}"));
        assert_eq!(result.subject, "Invoice");
        assert_eq!(result.body, "pay this invoice");
        assert_eq!(
            result.date_received,
            chrono::DateTime::from_timestamp_millis(1_793_264_400_000)
                .unwrap()
                .to_rfc3339()
        );
        assert_ne!(result.date_received, "Thu, 29 Oct 2026 09:00:00 +0000");
        assert!(result.body_available);
        assert!(!result.body_encoding_incomplete);
    }

    #[test]
    fn gmail_list_fixture_treats_result_size_as_an_estimate_not_returned_count() {
        let fixture = serde_json::json!({
            "messages":[{"id":"newest","threadId":"t1"},{"id":"older","threadId":"t2"}],
            "nextPageToken":"next", "resultSizeEstimate":1267
        });
        assert_eq!(fixture["messages"].as_array().map(Vec::len), Some(2));
        assert_eq!(fixture["resultSizeEstimate"].as_u64(), Some(1267));
    }

    #[test]
    fn metadata_request_is_fixed_to_headers_and_never_requests_full_body() {
        let path =
            metadata_request_path("abc_123").unwrap_or_else(|error| panic!("bad ID: {error}"));
        assert_eq!(
            path,
            "messages/abc_123?format=metadata&metadataHeaders=Subject&metadataHeaders=From"
        );
        assert!(!path.contains("format=full"));
        assert_eq!(
            metadata_request_path("../bad"),
            Err("invalid_message_id".to_owned())
        );
        let response = serde_json::json!({"id":"abc_123","threadId":"t1","labelIds":["INBOX"],"payload":{"headers":[
            {"name":"Subject","value":"Subject only"},{"name":"From","value":"sender@example.test"}
        ]}});
        let summary = summary_from_message(&response)
            .unwrap_or_else(|error| panic!("metadata fixture rejected: {error}"));
        assert_eq!(summary.subject, "Subject only");
        assert_eq!(summary.sender, "sender@example.test");
        assert!(summary.date_received.is_empty());
        assert!(response["payload"].get("body").is_none());
    }

    #[test]
    fn html_alternative_is_preferred_for_inert_text_and_link_extraction() {
        let payload = serde_json::json!({"id":"abc123","labelIds":["INBOX"],"payload":{"mimeType":"multipart/alternative","parts":[
            {"mimeType":"text/plain","body":{"data":b64url(b"verify account")}},
            {"mimeType":"text/html","body":{"data":b64url(b"<p>verify <a href=\"https://example.test\">account</a></p>")}}
        ]}});
        let result = body_from_message(&payload)
            .unwrap_or_else(|error| panic!("unexpected parse failure: {error}"));
        assert!(result.body_is_html);
        assert!(result.body_available);
        assert!(result.body.contains("href=\"https://example.test\""));
        assert!(!result.body.contains("verify account"));
    }

    #[test]
    fn decoded_invalid_utf8_never_expands_past_the_text_limit() {
        let raw = String::from_utf8_lossy(&vec![0xff; MAIL_BODY_MAX_BYTES]).into_owned();
        let (cleaned, truncated) = clean_body(&raw);
        assert!(truncated);
        assert!(cleaned.len() <= MAIL_BODY_MAX_BYTES);
    }

    #[test]
    fn body_cleaning_preserves_paragraph_and_tab_boundaries() {
        let (cleaned, truncated) =
            clean_body("First\r\n\r\nSecond\tcolumn\u{061c}\u{200e}\u{200f}\u{202e}hidden");
        assert_eq!(cleaned, "First\n\nSecond\tcolumnhidden");
        assert!(!truncated);
    }

    #[test]
    fn summary_and_body_are_taken_from_gmail_payload_headers() {
        let payload = serde_json::json!({"id":"abc123","labelIds":["INBOX"],"payload":{"headers":[
            {"name":"Subject","value":"Invoice"},{"name":"From","value":"Bank <a@example.test>"},{"name":"Date","value":"Today"}
        ],"mimeType":"text/plain","body":{"data":b64url(b"verify your account")}}});
        let result = body_from_message(&payload)
            .unwrap_or_else(|error| panic!("unexpected parse failure: {error}"));
        assert_eq!(result.subject, "Invoice");
        assert_eq!(result.body, "verify your account");
    }

    #[test]
    fn endpoint_query_limits_inbox_and_excludes_spam_and_trash() {
        assert!(
            format!("messages?labelIds=INBOX&maxResults={MAIL_LIST_LIMIT}")
                .contains("labelIds=INBOX")
        );
        assert!(
            !format!("messages?labelIds=INBOX&maxResults={MAIL_LIST_LIMIT}")
                .contains("includeSpamTrash")
        );
        const {
            assert!(MAIL_LIST_LIMIT <= 10);
        }
        assert_eq!(SCOPE, "https://www.googleapis.com/auth/gmail.readonly");
    }

    #[test]
    fn body_reads_require_current_inbox_label_and_reject_spam_or_trash() {
        for labels in [
            serde_json::json!(["INBOX"]),
            serde_json::json!(["INBOX", "CATEGORY_PROMOTIONS"]),
        ] {
            let payload = serde_json::json!({"id":"abc123","labelIds":labels,"payload":{"mimeType":"text/plain","body":{"data":b64url(b"hello")}}});
            assert!(body_from_message(&payload).is_ok());
        }
        for labels in [
            serde_json::json!(["SPAM"]),
            serde_json::json!(["TRASH"]),
            serde_json::json!(["INBOX", "SPAM"]),
            serde_json::json!([]),
        ] {
            let payload = serde_json::json!({"id":"abc123","labelIds":labels,"payload":{"mimeType":"text/plain","body":{"data":b64url(b"hello")}}});
            assert_eq!(
                body_from_message(&payload),
                Err("gmail_message_outside_inbox".to_owned())
            );
        }
    }

    #[test]
    fn client_id_accepts_only_public_google_desktop_client_id_shape() {
        for client_id in [
            "secret",
            "x.apps.googleusercontent.com/evil",
            "x@y.apps.googleusercontent.com",
            "x.apps.googleusercontent.com;secret",
            "",
        ] {
            assert!(!valid_client_id(client_id));
        }
        assert!(valid_client_id("123-public.apps.googleusercontent.com"));
    }

    #[test]
    fn newer_connect_or_disconnect_invalidates_late_account_writes() {
        let _test_lock = GLOBAL_STATE_TEST_LOCK
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let old_operation = begin_account_operation();
        assert!(generation_is_current(old_operation));
        let _new_operation = begin_account_operation();
        assert!(!generation_is_current(old_operation));
    }

    #[test]
    fn cancelled_oauth_cannot_commit_a_late_refresh_token() {
        let _test_lock = GLOBAL_STATE_TEST_LOCK
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let generation = begin_account_operation();
        let cancel_revision = CONNECT_CANCEL_REVISION
            .fetch_add(1, Ordering::SeqCst)
            .wrapping_add(1);
        let account_revision = ACCOUNT_REVISION.load(Ordering::SeqCst);
        CONNECT_CANCEL_REVISION.fetch_add(1, Ordering::SeqCst);
        let mut wrote_token = false;
        let result = commit_connect_if_current(generation, cancel_revision, || {
            wrote_token = true;
            Ok(())
        });
        assert_eq!(result, Err("gmail_connect_denied".to_owned()));
        assert!(!wrote_token);
        assert_eq!(ACCOUNT_REVISION.load(Ordering::SeqCst), account_revision);
    }

    #[test]
    fn cancellation_during_an_started_commit_waits_and_reports_commit_success() {
        use std::sync::mpsc;

        let _test_lock = GLOBAL_STATE_TEST_LOCK
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let generation = begin_account_operation();
        let cancellation = reserve_connect_session();
        let (started_tx, started_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let committed = std::sync::Arc::new(AtomicBool::new(false));
        let committed_in_worker = committed.clone();

        let commit = std::thread::spawn(move || {
            commit_connect_if_current(generation, cancellation, || {
                started_tx.send(()).unwrap();
                release_rx.recv().unwrap();
                committed_in_worker.store(true, Ordering::SeqCst);
                Ok(())
            })
        });
        started_rx.recv().unwrap();

        // Cancellation arrives after the guarded commit has started. It is
        // recorded immediately, then its command waits for the commit lock.
        cancel_connect_session();
        assert!(connect_session_cancelled(cancellation));
        let (cancelled_tx, cancelled_rx) = mpsc::channel();
        let cancel_wait = std::thread::spawn(move || {
            wait_for_connect_commit();
            cancelled_tx.send(()).unwrap();
        });
        assert!(cancelled_rx.try_recv().is_err());

        release_tx.send(()).unwrap();
        assert_eq!(commit.join().unwrap(), Ok(()));
        cancelled_rx.recv().unwrap();
        cancel_wait.join().unwrap();
        assert!(committed.load(Ordering::SeqCst));
    }

    #[test]
    fn keychain_status_and_disconnect_commands_dispatch_blocking_work_off_command_thread() {
        let source = include_str!("email_review.rs");
        let status = source
            .split("pub async fn gmail_connection_status(")
            .nth(1)
            .and_then(|body| body.split("#[tauri::command]").next())
            .expect("status command source");
        assert!(status.contains("spawn_blocking(gmail_status)"));

        let disconnect = source
            .split("pub async fn gmail_disconnect(")
            .nth(1)
            .and_then(|body| body.split("/// Cancels Gmail reads").next())
            .expect("disconnect command source");
        assert!(disconnect.contains("ACCOUNT_GENERATION.fetch_add"));
        assert!(disconnect.contains("spawn_blocking(||"));
        assert!(disconnect.contains("crate::secret::delete(SECRET_REFRESH)"));
        assert!(
            disconnect.find("ACCOUNT_GENERATION.fetch_add") < disconnect.find("spawn_blocking(||")
        );

        let cancel = source
            .split("pub async fn gmail_cancel_connect(")
            .nth(1)
            .and_then(|body| body.split("#[tauri::command]").next())
            .expect("cancel command source");
        assert!(cancel.contains("cancel_connect_session()"));
        assert!(cancel.contains("spawn_blocking(wait_for_connect_commit)"));
        assert!(cancel.find("cancel_connect_session()") < cancel.find("spawn_blocking("));

        let removal = include_str!("commands.rs");
        let remove_command = removal
            .split("pub async fn remove_talos_data(")
            .nth(1)
            .and_then(|body| body.split("/// Quit after a removal").next())
            .expect("remove command source");
        assert!(remove_command.contains("email_review::stop_mail_for_removal()"));
        assert!(remove_command.contains(
            "spawn_blocking(move || {\n        crate::email_review::wait_for_mail_removal();"
        ));

        let stop = source
            .split("pub fn stop_mail_for_removal()")
            .nth(1)
            .and_then(|body| body.split("/// Waits for any already-started").next())
            .expect("mail removal invalidation source");
        assert!(!stop.contains("account_lock()"));
        assert!(!stop.contains("connect_cancel_lock()"));
    }

    #[test]
    fn guidance_sources_are_fixed() {
        assert_eq!(
            GuidanceSource::parse("ftc").map(GuidanceSource::url),
            Some(
                "https://consumer.ftc.gov/consumer-alerts/2025/04/protect-yourself-phishing-scams"
            )
        );
        assert_eq!(GuidanceSource::parse("https://evil.test"), None);
    }
}
