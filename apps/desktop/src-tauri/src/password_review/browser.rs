//! An authenticated, origin-bound local bridge. Credentials go only to the paired extension.
use super::*;
use serde::Deserialize;
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;
use std::time::{Duration, Instant};

const EXTENSION_ID: &str = include_str!("extension-id.txt");
const MAX_REQUEST: usize = 16 * 1024;
const SESSION_SECONDS: u64 = 30 * 60;
struct Grant {
    origin: String,
    other_origins: Vec<String>,
    username: Zeroizing<String>,
    current: Zeroizing<String>,
    replacement: Zeroizing<String>,
    expires: Instant,
    uses: u8,
}
struct Session {
    token: Zeroizing<String>,
    port: u16,
    expires: Instant,
    closed: bool,
    grant: Option<Grant>,
    connected: bool,
    fills: usize,
}
pub(super) struct BridgeHandle(Arc<Mutex<Session>>);
impl BridgeHandle {
    pub fn close(&self) {
        let mut session = self.0.lock().unwrap_or_else(|p| p.into_inner());
        session.closed = true;
        session.token.clear();
        session.grant = None;
    }
    pub fn revoke(&self) {
        self.0.lock().unwrap_or_else(|p| p.into_inner()).grant = None;
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserStatus {
    pub running: bool,
    pub connected: bool,
    pub prepared_origin: Option<String>,
    pub fills: usize,
    pub extension_id: &'static str,
}
fn status(bridge: Option<&BridgeHandle>) -> BrowserStatus {
    let empty = BrowserStatus {
        running: false,
        connected: false,
        prepared_origin: None,
        fills: 0,
        extension_id: EXTENSION_ID,
    };
    let Some(bridge) = bridge else {
        return empty;
    };
    let session = bridge.0.lock().unwrap_or_else(|p| p.into_inner());
    if session.closed || Instant::now() >= session.expires {
        return empty;
    }
    BrowserStatus {
        running: true,
        connected: session.connected,
        prepared_origin: session
            .grant
            .as_ref()
            .filter(|g| g.expires > Instant::now())
            .map(|g| g.origin.clone()),
        fills: session.fills,
        extension_id: EXTENSION_ID,
    }
}
fn constant_eq(left: &str, right: &str) -> bool {
    if left.len() != right.len() {
        return false;
    }
    left.bytes()
        .zip(right.bytes())
        .fold(0u8, |difference, (a, b)| difference | (a ^ b))
        == 0
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FillRequest {
    origin: String,
    #[serde(default)]
    submit: bool,
}
struct Request {
    method: String,
    path: String,
    origin: String,
    authorization: Zeroizing<String>,
    extension: String,
    host: String,
    body: Zeroizing<Vec<u8>>,
}
fn read_request(stream: &mut TcpStream) -> Result<Request, ()> {
    stream
        .set_read_timeout(Some(Duration::from_secs(1)))
        .map_err(|_| ())?;
    let mut bytes = Zeroizing::new(Vec::new());
    let header_end = loop {
        if bytes.len() > MAX_REQUEST {
            return Err(());
        }
        let mut block = [0u8; 1024];
        let n = stream.read(&mut block).map_err(|_| ())?;
        if n == 0 {
            return Err(());
        }
        bytes.extend_from_slice(block.get(..n).ok_or(())?);
        zeroize::Zeroize::zeroize(&mut block);
        if let Some(index) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
            break index + 4;
        }
    };
    let header = std::str::from_utf8(bytes.get(..header_end).ok_or(())?).map_err(|_| ())?;
    let mut lines = header.split("\r\n");
    let words = lines
        .next()
        .ok_or(())?
        .split_whitespace()
        .collect::<Vec<_>>();
    if words.len() != 3 || words.get(2) != Some(&"HTTP/1.1") {
        return Err(());
    }
    let method = words.first().ok_or(())?.to_string();
    let path = words.get(1).ok_or(())?.to_string();
    let mut origin = None;
    let mut authorization = None;
    let mut extension = None;
    let mut size = None;
    let mut host = None;
    for line in lines.filter(|line| !line.is_empty()) {
        let (name, value) = line.split_once(':').ok_or(())?;
        match name.to_ascii_lowercase().as_str() {
            "origin" if origin.is_none() => origin = Some(value.trim().to_owned()),
            "authorization" if authorization.is_none() => {
                authorization = Some(Zeroizing::new(value.trim().to_owned()))
            }
            "content-length" if size.is_none() => {
                size = Some(value.trim().parse::<usize>().map_err(|_| ())?)
            }
            "x-talos-extension" if extension.is_none() => extension = Some(value.trim().to_owned()),
            "host" if host.is_none() => host = Some(value.trim().to_owned()),
            "transfer-encoding" => return Err(()),
            "origin" | "authorization" | "content-length" | "host" | "x-talos-extension" => {
                return Err(());
            }
            _ => {}
        }
    }
    if !host.as_ref().is_some_and(|h| h.starts_with("127.0.0.1:")) {
        return Err(());
    }
    let size = size.unwrap_or(0);
    if size > 1024 || header_end + size > MAX_REQUEST {
        return Err(());
    }
    while bytes.len() < header_end + size {
        let mut block = [0u8; 1024];
        let n = stream.read(&mut block).map_err(|_| ())?;
        if n == 0 {
            return Err(());
        }
        bytes.extend_from_slice(block.get(..n).ok_or(())?);
        zeroize::Zeroize::zeroize(&mut block);
    }
    Ok(Request {
        method,
        path,
        origin: origin.unwrap_or_default(),
        authorization: authorization.unwrap_or_default(),
        extension: extension.unwrap_or_default(),
        host: host.unwrap_or_default(),
        body: Zeroizing::new(bytes.get(header_end..header_end + size).ok_or(())?.to_vec()),
    })
}

fn respond(stream: &mut TcpStream, code: u16, origin: &str, body: &[u8]) {
    let _ = stream.set_write_timeout(Some(Duration::from_secs(1)));
    let header = format!(
        "HTTP/1.1 {code} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\nAccess-Control-Allow-Origin: {origin}\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Authorization, Content-Type, X-Talos-Extension\r\nAccess-Control-Allow-Private-Network: true\r\nVary: Origin\r\n\r\n",
        if code == 200 { "OK" } else { "Denied" },
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
}

fn handle(stream: &mut TcpStream, session: &Mutex<Session>) {
    let Ok(request) = read_request(stream) else {
        return;
    };
    let allowed_origin = format!("chrome-extension://{EXTENSION_ID}");
    if request.origin != allowed_origin
        && !(request.origin.is_empty() && request.extension == EXTENSION_ID)
    {
        respond(stream, 403, "null", b"{\"error\":\"extension_required\"}");
        return;
    }
    if request.method == "OPTIONS" {
        respond(stream, 200, &allowed_origin, b"{}");
        return;
    }
    let mut session = session.lock().unwrap_or_else(|p| p.into_inner());
    if request.host != format!("127.0.0.1:{}", session.port) {
        respond(
            stream,
            403,
            &allowed_origin,
            b"{\"error\":\"invalid_host\"}",
        );
        return;
    }
    let expected = Zeroizing::new(format!("Bearer {}", session.token.as_str()));
    if session.closed
        || Instant::now() >= session.expires
        || !constant_eq(&request.authorization, &expected)
    {
        respond(stream, 403, &allowed_origin, b"{\"error\":\"pair_again\"}");
        return;
    }
    if session
        .grant
        .as_ref()
        .is_some_and(|grant| grant.expires <= Instant::now())
    {
        session.grant = None;
    }
    session.connected = true;
    if request.method == "POST" && request.path == "/disconnect" {
        session.closed = true;
        session.grant = None;
        session.token.clear();
        respond(stream, 200, &allowed_origin, b"{}");
        return;
    }
    if request.method == "GET" && request.path == "/status" {
        let data = serde_json::json!({ "ready": session.grant.as_ref().is_some_and(|g| g.expires > Instant::now() && g.uses < 3), "origin": session.grant.as_ref().map(|g| &g.origin), "allowedOrigins": session.grant.as_ref().map(|g| { let mut origins = vec![g.origin.clone()]; origins.extend(g.other_origins.clone()); origins }), "fills": session.fills });
        if let Ok(body) = serde_json::to_vec(&data) {
            respond(stream, 200, &allowed_origin, &body);
        }
        return;
    }
    if request.method != "POST" || request.path != "/fill" {
        respond(
            stream,
            404,
            &allowed_origin,
            b"{\"error\":\"unknown_action\"}",
        );
        return;
    }
    let Ok(fill) = serde_json::from_slice::<FillRequest>(&request.body) else {
        respond(
            stream,
            400,
            &allowed_origin,
            b"{\"error\":\"invalid_request\"}",
        );
        return;
    };
    let Some(grant) = session.grant.as_mut() else {
        respond(
            stream,
            403,
            &allowed_origin,
            b"{\"error\":\"prepare_in_talos\"}",
        );
        return;
    };
    if Instant::now() >= grant.expires
        || grant.uses >= 3
        || fill.origin != grant.origin && !grant.other_origins.contains(&fill.origin)
    {
        respond(
            stream,
            403,
            &allowed_origin,
            b"{\"error\":\"origin_or_expiry\"}",
        );
        return;
    }
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Credentials<'a> {
        origin: &'a str,
        username: &'a str,
        current_password: &'a str,
        replacement_password: &'a str,
    }
    let data = Credentials {
        origin: &fill.origin,
        username: &grant.username,
        current_password: &grant.current,
        replacement_password: &grant.replacement,
    };
    if let Ok(body) = serde_json::to_vec(&data) {
        let body = Zeroizing::new(body);
        respond(stream, 200, &allowed_origin, &body);
        grant.uses = if fill.submit {
            3
        } else {
            grant.uses.saturating_add(1)
        };
        session.fills = session.fills.saturating_add(1);
    }
}

fn start() -> Result<BridgeHandle, String> {
    let listener =
        TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).map_err(|_| "browser_unavailable")?;
    listener
        .set_nonblocking(true)
        .map_err(|_| "browser_unavailable")?;
    let port = listener
        .local_addr()
        .map_err(|_| "browser_unavailable")?
        .port();
    let shared = Arc::new(Mutex::new(Session {
        token: Zeroizing::new(format!("{}{}", opaque_id(), opaque_id())),
        port,
        expires: Instant::now() + Duration::from_secs(SESSION_SECONDS),
        closed: false,
        grant: None,
        connected: false,
        fills: 0,
    }));
    let worker = Arc::clone(&shared);
    std::thread::Builder::new()
        .name("talos-password-browser".into())
        .spawn(move || {
            loop {
                {
                    let mut session = worker.lock().unwrap_or_else(|p| p.into_inner());
                    if session
                        .grant
                        .as_ref()
                        .is_some_and(|grant| grant.expires <= Instant::now())
                    {
                        session.grant = None;
                    }
                    if session.closed || Instant::now() >= session.expires {
                        break;
                    }
                }
                match listener.accept() {
                    Ok((mut stream, peer)) if peer.ip().is_loopback() => {
                        handle(&mut stream, &worker)
                    }
                    Ok(_) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(50))
                    }
                    Err(_) => break,
                }
            }
            let mut session = worker.lock().unwrap_or_else(|p| p.into_inner());
            session.closed = true;
            session.token.clear();
            session.grant = None;
        })
        .map_err(|_| "browser_unavailable")?;
    Ok(BridgeHandle(shared))
}

/// Opt-in debug rehearsal. This owns synthetic credentials only and never reads the user's vault.
#[cfg(debug_assertions)]
pub fn rehearsal(pair_file: &Path) -> Result<(), String> {
    let bridge = start()?;
    {
        let mut session = bridge.0.lock().map_err(|_| "browser_unavailable")?;
        session.grant = Some(Grant {
            origin: "https://accounts.password-rehearsal.test".into(),
            other_origins: Vec::new(),
            username: Zeroizing::new("synthetic@example.test".into()),
            current: Zeroizing::new("SyntheticCurrent55!".into()),
            replacement: Zeroizing::new("SyntheticReplacement75!".into()),
            expires: Instant::now() + Duration::from_secs(300),
            uses: 0,
        });
        let code = Zeroizing::new(format!(
            "talos-password://127.0.0.1:{}#{}",
            session.port,
            session.token.as_str()
        ));
        write_private(pair_file, code.as_bytes())?;
    }
    std::thread::sleep(Duration::from_secs(300));
    bridge.close();
    let _ = std::fs::remove_file(pair_file);
    Ok(())
}

#[tauri::command]
pub fn password_review_browser_status(
    window: Window,
    state: State<'_, PasswordReviewState>,
) -> Result<BrowserStatus, String> {
    ensure_main(&window)?;
    Ok(status(lock(&state).browser.as_ref()))
}

/// The pairing code goes to the clipboard only. It is never returned to the webview or AI.
#[tauri::command]
pub fn password_review_browser_pair(
    window: Window,
    app: AppHandle,
    state: State<'_, PasswordReviewState>,
) -> Result<BrowserStatus, String> {
    ensure_main(&window)?;
    let mut registry = lock(&state);
    if !status(registry.browser.as_ref()).running {
        registry.browser = Some(start()?);
    }
    let bridge = registry.browser.as_ref().ok_or("browser_unavailable")?;
    {
        let session = bridge.0.lock().unwrap_or_else(|p| p.into_inner());
        let code = Zeroizing::new(format!(
            "talos-password://127.0.0.1:{}#{}",
            session.port,
            session.token.as_str()
        ));
        assist::copy_private(&app, &code)?;
    }
    Ok(status(Some(bridge)))
}

#[tauri::command]
pub fn password_review_browser_prepare(
    window: Window,
    state: State<'_, PasswordReviewState>,
    revision: u64,
    account_id: String,
    confirmed: bool,
) -> Result<PasswordReviewReport, String> {
    ensure_main(&window)?;
    if !confirmed {
        return Err("confirmation_required".into());
    }
    let mut registry = lock(&state);
    if registry.revision != revision {
        return Err("stale_review".into());
    }
    if !status(registry.browser.as_ref()).running {
        return Err("pair_browser_first".into());
    }
    let group = registry
        .groups
        .iter()
        .find(|g| g.id == account_id)
        .ok_or("unknown_account")?;
    let variant = group
        .variants
        .iter()
        .find(|v| Some(&v.id) == group.selected_variant_id.as_ref())
        .ok_or("unresolved_conflicts")?;
    let origin = safe_origin(&group.url);
    let other_origins = super::routes::fill_origins(&group.url)
        .into_iter()
        .filter(|value| value != &origin)
        .collect();
    if !origin.starts_with("https://") {
        return Err("https_required".into());
    }
    let username = Zeroizing::new(group.username.clone());
    let current = Zeroizing::new(variant.password.to_string());
    if registry
        .work
        .get(&account_id)
        .is_some_and(|w| w.status == assist::WorkflowStatus::SelfConfirmed)
    {
        return Err("already_confirmed".into());
    }
    let work = registry.work.entry(account_id).or_insert(assist::WorkItem {
        status: assist::WorkflowStatus::Prepared,
        replacement: None,
    });
    if work.replacement.is_none() {
        work.replacement = Some(assist::replacement());
    }
    let replacement = Zeroizing::new(
        work.replacement
            .as_ref()
            .ok_or("replacement_required")?
            .to_string(),
    );
    work.status = assist::WorkflowStatus::Prepared;
    let bridge = registry.browser.as_ref().ok_or("browser_unavailable")?;
    bridge.0.lock().unwrap_or_else(|p| p.into_inner()).grant = Some(Grant {
        origin,
        other_origins,
        username,
        current,
        replacement,
        expires: Instant::now() + Duration::from_secs(300),
        uses: 0,
    });
    registry.revision = registry.revision.saturating_add(1);
    registry.report = Some(make_report(&registry));
    registry
        .report
        .clone()
        .ok_or_else(|| "review_unavailable".into())
}

#[tauri::command]
pub fn password_review_browser_folder(window: Window, app: AppHandle) -> Result<(), String> {
    use tauri::Manager;
    ensure_main(&window)?;
    let path = app
        .path()
        .resource_dir()
        .map_err(|_| "browser_unavailable")?
        .join("password-companion");
    if !path.join("manifest.json").is_file() {
        return Err("companion_not_bundled".into());
    }
    app.opener()
        .open_path(path.to_string_lossy().to_string(), None::<&str>)
        .map_err(|_| "browser_unavailable".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tokens_are_checked_in_full_and_the_server_is_loopback_only() {
        assert!(constant_eq("abc", "abc"));
        assert!(!constant_eq("abc", "abd"));
        assert!(!constant_eq("abc", "abc1"));
        let bridge = start().unwrap();
        assert!(status(Some(&bridge)).running);
        let port = bridge.0.lock().unwrap().port;
        let mut stream = TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port)).unwrap();
        stream.write_all(format!("GET /status HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: https://malicious.test\r\n\r\n").as_bytes()).unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        assert!(response.contains("403"));
        assert!(!response.contains("token"));
        bridge.close();
        assert!(!status(Some(&bridge)).running);
    }
}
