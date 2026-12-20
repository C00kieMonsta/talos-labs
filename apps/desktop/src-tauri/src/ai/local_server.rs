//! A model server the person runs: Ollama, LM Studio, llama.cpp, vLLM, Jan, an Arx box or any
//! other server with an OpenAI-compatible API. Rust owns the address, the optional key and every
//! request. The address must resolve to this Mac or the local network, and it is checked again
//! before each call. No proxy or redirect is followed.
use super::{GenerateRequest, StreamPayload, schemas};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::io::Read;
use std::net::{IpAddr, Ipv4Addr, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use url::Url;

const CONFIG_FILE: &str = "local-server.json";
/// The Keychain item for the optional key. Rust-only: the webview can set it through connect, never read it.
pub const SECRET_NAME: &str = "local_server_api_key";
const MAX_BYTES: usize = 1024 * 1024;
/// A stream holds one line and the answer at a time. Its wire total is wider because a thinking
/// model streams every reasoning token as its own event: 8192 tokens at up to 2 KiB each.
const MAX_STREAM_BYTES: usize = 16 * 1024 * 1024;
const MAX_CONFIG_BYTES: u64 = 16 * 1024;
const MAX_ADDRESS_CHARS: usize = 300;
const MAX_KEY_CHARS: usize = 512;
const MAX_MODEL_CHARS: usize = 200;
const MAX_MODELS: usize = 200;
/// Thinking models spend part of this budget before the JSON starts.
const MAX_TOKENS: u32 = 8192;
/// A large model may load and think for a while before it answers.
const GENERATE_TIMEOUT: Duration = Duration::from_secs(240);
const PROBE_TIMEOUT: Duration = Duration::from_secs(3);
/// The connect check may have to wait for the server to load the model.
const LOAD_TIMEOUT: Duration = Duration::from_secs(90);
const DETECT_TIMEOUT: Duration = Duration::from_millis(800);
/// Well-known loopback ports, probed only when the person opens the form.
const KNOWN_SERVERS: &[(&str, u16)] = &[
    ("Ollama", 11434),
    ("LM Studio", 1234),
    ("llama.cpp", 8080),
    ("vLLM", 8000),
    ("Jan", 1337),
];

/// What the person connected. The key itself stays in the Keychain.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Config {
    base_url: String,
    model: String,
    has_key: bool,
}

/// Accepts forms such as `localhost:11434`, `http://box.local:8080/v1` or a pasted
/// `.../v1/chat/completions`. A bare host gets `http://` and an empty path gets `/v1`.
/// Credentials, queries and fragments are refused.
pub fn normalize_address(input: &str) -> Result<Url, &'static str> {
    let text = input.trim();
    if text.is_empty()
        || text.chars().count() > MAX_ADDRESS_CHARS
        || text.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err("invalid_address");
    }
    let full = if text.contains("://") {
        text.to_owned()
    } else {
        format!("http://{text}")
    };
    let mut url = Url::parse(&full).map_err(|_| "invalid_address")?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.host().is_none()
    {
        return Err("invalid_address");
    }
    let mut path = url.path().trim_end_matches('/').to_owned();
    for tail in ["/chat/completions", "/models"] {
        if let Some(stripped) = path.strip_suffix(tail) {
            path = stripped.to_owned();
            break;
        }
    }
    url.set_path(if path.is_empty() { "/v1" } else { &path });
    Ok(url)
}

fn endpoint(url: &Url, tail: &str) -> String {
    format!("{}/{tail}", url.as_str().trim_end_matches('/'))
}

/// Loopback, private (RFC 1918), link-local, shared address space (RFC 6598, used by Tailscale)
/// and IPv6 unique-local or link-local addresses.
fn local_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => local_v4(v4),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return local_v4(v4);
            }
            let [first, ..] = v6.segments();
            v6.is_loopback() || (first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80
        }
    }
}

fn local_v4(ip: Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || (a == 100 && (64..=127).contains(&b))
}

/// Every address the host resolves to must be local. Re-run before each request.
fn check_local(url: &Url) -> Result<(), &'static str> {
    let port = url.port_or_known_default().ok_or("invalid_address")?;
    let addresses: Vec<IpAddr> = match url.host().ok_or("invalid_address")? {
        url::Host::Ipv4(ip) => vec![IpAddr::V4(ip)],
        url::Host::Ipv6(ip) => vec![IpAddr::V6(ip)],
        url::Host::Domain(name) => (name, port)
            .to_socket_addrs()
            .map_err(|_| "not_reachable")?
            .map(|address| address.ip())
            .collect(),
    };
    if addresses.is_empty() {
        return Err("not_reachable");
    }
    if addresses.into_iter().all(local_ip) {
        Ok(())
    } else {
        Err("not_local")
    }
}

fn agent(timeout: Duration) -> ureq::Agent {
    ureq::Agent::config_builder()
        .proxy(None)
        .max_redirects(0)
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(5)))
        .timeout_global(Some(timeout))
        .build()
        .into()
}

fn valid_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= MAX_KEY_CHARS && key.bytes().all(|b| b.is_ascii_graphic())
}

fn valid_model(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_MODEL_CHARS
        && id.trim() == id
        && id
            .chars()
            .all(|c| (c.is_ascii_graphic() || c == ' ') && !matches!(c, '"' | '\\' | '`'))
}

/// Ollama's cloud tags (`:cloud`, `:480b-cloud`) and Claude ids run off this network.
fn cloud_model(id: &str) -> bool {
    let lower = id.to_ascii_lowercase();
    let tag = lower.rsplit_once(':').map_or("", |(_, tag)| tag);
    lower.starts_with("claude-") || tag.split('-').any(|part| part == "cloud")
}

fn models_from(value: &Value) -> Result<Vec<String>, &'static str> {
    let rows = value
        .get("data")
        .and_then(Value::as_array)
        .ok_or("not_compatible")?;
    let mut names: Vec<String> = Vec::new();
    for row in rows {
        let Some(id) = row.get("id").and_then(Value::as_str) else {
            continue;
        };
        if valid_model(id) && !cloud_model(id) && !names.iter().any(|name| name == id) {
            names.push(id.to_owned());
        }
        if names.len() == MAX_MODELS {
            break;
        }
    }
    if names.is_empty() {
        Err("no_models")
    } else {
        Ok(names)
    }
}

fn list_models(
    url: &Url,
    key: Option<&str>,
    timeout: Duration,
) -> Result<Vec<String>, &'static str> {
    check_local(url)?;
    let mut request = agent(timeout).get(&endpoint(url, "models"));
    if let Some(key) = key {
        request = request.header("Authorization", &format!("Bearer {key}"));
    }
    let mut response = request.call().map_err(|_| "not_reachable")?;
    match response.status().as_u16() {
        200 => {}
        401 | 403 => return Err("unauthorized"),
        300..=399 | 404 | 405 => return Err("not_compatible"),
        _ => return Err("not_reachable"),
    }
    let text = response
        .body_mut()
        .with_config()
        .limit(MAX_BYTES as u64)
        .read_to_string()
        .map_err(|_| "not_compatible")?;
    let value: Value = serde_json::from_str(&text).map_err(|_| "not_compatible")?;
    models_from(&value)
}

/// Some servers (llama.cpp with `--api-key`) list models without a key, so a one-token chat checks
/// the key and the model. It also loads the model. Only a refusal fails; a slow load does not.
fn probe_chat(url: &Url, key: Option<&str>, model: &str) -> Result<(), &'static str> {
    check_local(url)?;
    let body = json!({"model": model, "stream": false, "max_tokens": 1, "messages": [{"role": "user", "content": "Reply with OK."}]});
    let mut call = agent(LOAD_TIMEOUT)
        .post(&endpoint(url, "chat/completions"))
        .header("Content-Type", "application/json");
    if let Some(key) = key {
        call = call.header("Authorization", &format!("Bearer {key}"));
    }
    let Ok(response) = call.send(body.to_string()) else {
        return Ok(());
    };
    match response.status().as_u16() {
        401 | 403 => Err("unauthorized"),
        404 => Err("model_missing"),
        _ => Ok(()),
    }
}

fn config_path(dir: &Path) -> PathBuf {
    dir.join(CONFIG_FILE)
}

fn load_config(dir: &Path) -> Result<Option<Config>, String> {
    let file = match std::fs::File::open(config_path(dir)) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("storage_unavailable".into()),
    };
    let config: Config =
        serde_json::from_reader(file.take(MAX_CONFIG_BYTES)).map_err(|_| "storage_invalid")?;
    let normalized = normalize_address(&config.base_url).map_err(|_| "storage_invalid")?;
    if normalized.as_str() != config.base_url || !valid_model(&config.model) {
        return Err("storage_invalid".into());
    }
    Ok(Some(config))
}

fn save_config(dir: &Path, config: &Config) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(config).map_err(|_| "internal")?;
    crate::report_store::write_private(&config_path(dir), &bytes)
        .map_err(|_| "storage_unavailable".into())
}

fn stored_key(config: &Config) -> Option<String> {
    if !config.has_key {
        return None;
    }
    // The live test passes its key here so it never writes to the Keychain.
    #[cfg(test)]
    if let Ok(key) = std::env::var("TALOS_LOCAL_KEY") {
        return Some(key);
    }
    crate::secret::get(SECRET_NAME).ok().flatten()
}

/// How the request asks for JSON. The first try also turns thinking off: a small thinking model
/// can reason for thousands of tokens before a short answer. llama.cpp, vLLM and SGLang read the
/// switch and other servers ignore it. A server that refuses a field gets a plainer request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Format {
    SchemaNoThinking,
    Schema,
    Object,
    Plain,
}

impl Format {
    fn next(self) -> Option<Self> {
        match self {
            Format::SchemaNoThinking => Some(Format::Schema),
            Format::Schema => Some(Format::Object),
            Format::Object => Some(Format::Plain),
            Format::Plain => None,
        }
    }
}

fn request_body(model: &str, request: &GenerateRequest, schema: &Value, format: Format) -> Value {
    let system = match format {
        Format::SchemaNoThinking | Format::Schema => request.instructions.clone(),
        // Without enforcement the model sees the schema it must follow.
        Format::Object | Format::Plain => format!(
            "{}\nReply with one JSON object that matches this JSON Schema, and nothing else: {schema}",
            request.instructions
        ),
    };
    let mut body = serde_json::Map::new();
    body.insert("model".into(), json!(model));
    body.insert("stream".into(), json!(true));
    body.insert("temperature".into(), json!(0.2));
    body.insert("max_tokens".into(), json!(MAX_TOKENS));
    body.insert(
        "messages".into(),
        json!([{"role": "system", "content": system}, {"role": "user", "content": request.prompt}]),
    );
    if format == Format::SchemaNoThinking {
        body.insert(
            "chat_template_kwargs".into(),
            json!({"enable_thinking": false}),
        );
    }
    let response_format = match format {
        Format::SchemaNoThinking | Format::Schema => Some(
            json!({"type": "json_schema", "json_schema": {"name": "talos", "strict": true, "schema": schema}}),
        ),
        Format::Object => Some(json!({"type": "json_object"})),
        Format::Plain => None,
    };
    if let Some(response_format) = response_format {
        body.insert("response_format".into(), response_format);
    }
    Value::Object(body)
}

struct Job {
    id: String,
    cancelled: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct Engine {
    job: Mutex<Option<Job>>,
    /// The format the server accepted last, for its base URL.
    format: Mutex<Option<(String, Format)>>,
}

#[derive(Default)]
pub struct Runtime(pub Arc<Engine>);

struct Guard {
    engine: Arc<Engine>,
    cancelled: Arc<AtomicBool>,
}

impl Drop for Guard {
    fn drop(&mut self) {
        let mut job = super::provider::lock(&self.engine.job);
        if job
            .as_ref()
            .is_some_and(|job| Arc::ptr_eq(&job.cancelled, &self.cancelled))
        {
            *job = None;
        }
    }
}

impl Engine {
    pub fn busy(&self) -> bool {
        super::provider::lock(&self.job).is_some()
    }

    pub fn cancel(&self, id: &str) {
        if let Some(job) = super::provider::lock(&self.job)
            .as_ref()
            .filter(|job| job.id == id)
        {
            job.cancelled.store(true, Ordering::SeqCst);
        }
    }

    fn enter(self: &Arc<Self>, id: &str) -> Result<Guard, String> {
        let mut job = super::provider::lock(&self.job);
        if job.is_some() {
            return Err("busy".into());
        }
        let cancelled = Arc::new(AtomicBool::new(false));
        *job = Some(Job {
            id: id.into(),
            cancelled: cancelled.clone(),
        });
        Ok(Guard {
            engine: self.clone(),
            cancelled,
        })
    }

    fn format_for(&self, base_url: &str) -> Format {
        match &*super::provider::lock(&self.format) {
            Some((url, format)) if url == base_url => *format,
            _ => Format::SchemaNoThinking,
        }
    }

    fn remember_format(&self, base_url: &str, format: Format) {
        *super::provider::lock(&self.format) = Some((base_url.to_owned(), format));
    }

    fn forget_format(&self) {
        *super::provider::lock(&self.format) = None;
    }

    /// `available`, `not_connected` (nothing set up, key refused or model gone) or `provider_unavailable`.
    pub fn availability(&self, dir: &Path) -> String {
        let Ok(Some(config)) = load_config(dir) else {
            return "not_connected".into();
        };
        let Ok(url) = normalize_address(&config.base_url) else {
            return "not_connected".into();
        };
        match list_models(&url, stored_key(&config).as_deref(), PROBE_TIMEOUT) {
            Ok(models) if models.contains(&config.model) => "available".into(),
            Ok(_) | Err("unauthorized" | "no_models") => "not_connected".into(),
            Err(_) => "provider_unavailable".into(),
        }
    }

    pub fn generate_value(
        self: &Arc<Self>,
        dir: &Path,
        request: &GenerateRequest,
    ) -> Result<Value, String> {
        super::engine::validate(request)?;
        let guard = self.enter(&request.id)?;
        let config = load_config(dir)?.ok_or("not_connected")?;
        let url = normalize_address(&config.base_url).map_err(|_| "not_connected")?;
        check_local(&url).map_err(|code| {
            if code == "not_local" {
                "not_connected"
            } else {
                "provider_unavailable"
            }
        })?;
        let key = stored_key(&config);
        let schema: Value =
            serde_json::from_str(schemas::for_task(request.task)).map_err(|_| "internal")?;
        let mut format = self.format_for(&config.base_url);
        loop {
            if guard.cancelled.load(Ordering::SeqCst) {
                return Err("cancelled".into());
            }
            let body = request_body(&config.model, request, &schema, format);
            let mut call = agent(GENERATE_TIMEOUT)
                .post(&endpoint(&url, "chat/completions"))
                .header("Content-Type", "application/json");
            if let Some(key) = key.as_deref() {
                call = call.header("Authorization", &format!("Bearer {key}"));
            }
            let mut response = call
                .send(serde_json::to_vec(&body).map_err(|_| "invalid_input")?)
                .map_err(|error| {
                    if matches!(error, ureq::Error::Timeout(_)) {
                        "timeout"
                    } else {
                        "provider_unavailable"
                    }
                })?;
            let status = response.status().as_u16();
            if matches!(status, 400 | 422)
                && let Some(next) = format.next()
            {
                format = next;
                continue;
            }
            match status {
                200 => {}
                401 | 403 | 404 => return Err("not_connected".into()),
                _ => return Err("provider_unavailable".into()),
            }
            self.remember_format(&config.base_url, format);
            return read_reply(&mut response.body_mut().as_reader(), &guard.cancelled);
        }
    }
}

#[derive(Default)]
struct Reply {
    content: String,
    finish: Option<String>,
}

/// One `data:` line of a stream. True at `[DONE]`. Reasoning deltas are ignored.
fn stream_line(line: &[u8], reply: &mut Reply) -> Result<bool, String> {
    let text = std::str::from_utf8(line).map_err(|_| "rejected_output")?;
    let Some(data) = text.trim().strip_prefix("data:").map(str::trim) else {
        return Ok(false);
    };
    if data == "[DONE]" {
        return Ok(true);
    }
    let event: Value = serde_json::from_str(data).map_err(|_| "rejected_output")?;
    if event.get("error").is_some() {
        return Err("provider_unavailable".into());
    }
    let Some(choice) = event
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|rows| rows.first())
    else {
        return Ok(false);
    };
    if let Some(content) = choice.pointer("/delta/content").and_then(Value::as_str) {
        reply.content.push_str(content);
    }
    if let Some(reason) = choice.get("finish_reason").and_then(Value::as_str) {
        reply.finish = Some(reason.to_owned());
    }
    Ok(false)
}

/// A server that ignored `stream` answers with one completion object.
fn whole_completion(value: &Value, reply: &mut Reply) -> Result<(), String> {
    if value.get("error").is_some() {
        return Err("provider_unavailable".into());
    }
    let choice = value
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|rows| rows.first())
        .ok_or("rejected_output")?;
    reply.content = choice
        .pointer("/message/content")
        .and_then(Value::as_str)
        .ok_or("rejected_output")?
        .to_owned();
    reply.finish = choice
        .get("finish_reason")
        .and_then(Value::as_str)
        .map(str::to_owned);
    Ok(())
}

/// Models without enforced output may wrap the object in a think block, a code fence or a sentence.
fn extract_json(text: &str) -> Option<Value> {
    let mut rest = text.trim();
    if let Some(after) = rest.strip_prefix("<think>") {
        rest = after
            .split_once("</think>")
            .map_or("", |(_, tail)| tail)
            .trim();
    }
    if let Ok(value) = serde_json::from_str::<Value>(rest) {
        return value.is_object().then_some(value);
    }
    let start = rest.find('{')?;
    let end = rest.rfind('}')?;
    if end <= start {
        return None;
    }
    serde_json::from_str::<Value>(rest.get(start..=end)?)
        .ok()
        .filter(Value::is_object)
}

fn settle(reply: Reply, cancelled: &AtomicBool) -> Result<Value, String> {
    if cancelled.load(Ordering::SeqCst) {
        return Err("cancelled".into());
    }
    match reply.finish.as_deref() {
        None | Some("stop") => {}
        Some("length") => return Err("too_long".into()),
        Some(_) => return Err("rejected_output".into()),
    }
    extract_json(&reply.content).ok_or_else(|| "rejected_output".into())
}

fn read_reply(reader: &mut impl Read, cancelled: &AtomicBool) -> Result<Value, String> {
    let mut pending: Vec<u8> = Vec::new();
    let mut reply = Reply::default();
    // Some(true) for an event stream, Some(false) for one JSON body.
    let mut streaming: Option<bool> = None;
    let mut total = 0;
    let mut buffer = [0u8; 8192];
    loop {
        if cancelled.load(Ordering::SeqCst) {
            return Err("cancelled".into());
        }
        let count = reader.read(&mut buffer).map_err(|_| "network")?;
        if count == 0 {
            break;
        }
        total += count;
        pending.extend_from_slice(buffer.get(..count).ok_or("internal")?);
        if streaming.is_none() {
            streaming = pending
                .iter()
                .find(|byte| !byte.is_ascii_whitespace())
                .map(|byte| *byte != b'{');
        }
        if streaming == Some(true) {
            while let Some(end) = pending.iter().position(|byte| *byte == b'\n') {
                let line: Vec<u8> = pending.drain(..=end).collect();
                if stream_line(&line, &mut reply)? {
                    return settle(reply, cancelled);
                }
            }
        }
        let wire_limit = if streaming == Some(true) {
            MAX_STREAM_BYTES
        } else {
            MAX_BYTES
        };
        if total > wire_limit || pending.len() > MAX_BYTES || reply.content.len() > MAX_BYTES {
            return Err("too_long".into());
        }
    }
    match streaming {
        Some(true) => {
            if !pending.is_empty() {
                stream_line(&pending, &mut reply)?;
            }
            settle(reply, cancelled)
        }
        Some(false) => {
            let value: Value = serde_json::from_slice(&pending).map_err(|_| "rejected_output")?;
            whole_completion(&value, &mut reply)?;
            settle(reply, cancelled)
        }
        None => Err("rejected_output".into()),
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalServerStatus {
    pub configured: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    pub has_key: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundServer {
    pub name: &'static str,
    pub base_url: String,
}

/// `connected`, `choose_model` with the list, or `failed` with a code.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectResult {
    pub state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub models: Option<Vec<String>>,
}

impl ConnectResult {
    fn failed(code: &str) -> Self {
        ConnectResult {
            state: "failed",
            code: Some(code.to_owned()),
            base_url: None,
            model: None,
            models: None,
        }
    }
}

fn status(dir: &Path) -> LocalServerStatus {
    match load_config(dir) {
        Ok(Some(config)) => LocalServerStatus {
            configured: true,
            base_url: Some(config.base_url),
            model: Some(config.model),
            has_key: config.has_key,
        },
        _ => LocalServerStatus {
            configured: false,
            base_url: None,
            model: None,
            has_key: false,
        },
    }
}

fn detect() -> Vec<FoundServer> {
    let probes: Vec<_> = KNOWN_SERVERS
        .iter()
        .map(|&(name, port)| {
            std::thread::spawn(move || {
                let url = Url::parse(&format!("http://127.0.0.1:{port}/v1")).ok()?;
                list_models(&url, None, DETECT_TIMEOUT).ok()?;
                Some(FoundServer {
                    name,
                    base_url: url.to_string(),
                })
            })
        })
        .collect();
    probes
        .into_iter()
        .filter_map(|probe| probe.join().ok().flatten())
        .collect()
}

/// Checks the address and the model, then stores both and the key. A new address without a key
/// drops the old key, so a key is never sent to a server it was not given for.
fn connect(
    dir: &Path,
    address: &str,
    key: Option<&str>,
    model: Option<&str>,
    store_key: impl Fn(Option<&str>) -> Result<(), String>,
) -> ConnectResult {
    let url = match normalize_address(address) {
        Ok(url) => url,
        Err(code) => return ConnectResult::failed(code),
    };
    let key = key.map(str::trim).filter(|key| !key.is_empty());
    if key.is_some_and(|key| !valid_key(key)) {
        return ConnectResult::failed("invalid_key");
    }
    let model = model.map(str::trim).filter(|model| !model.is_empty());
    if model.is_some_and(|model| !valid_model(model) || cloud_model(model)) {
        return ConnectResult::failed("model_missing");
    }
    let models = match list_models(&url, key, PROBE_TIMEOUT) {
        Ok(models) => models,
        Err(code) => return ConnectResult::failed(code),
    };
    let base_url = url.to_string();
    let only = if models.len() == 1 {
        models.first().cloned()
    } else {
        None
    };
    let chosen = match (model, only) {
        (Some(model), _) if models.iter().any(|name| name == model) => model.to_owned(),
        (Some(_), _) => return ConnectResult::failed("model_missing"),
        (None, Some(only)) => only,
        (None, None) => {
            return ConnectResult {
                state: "choose_model",
                code: None,
                base_url: Some(base_url),
                model: None,
                models: Some(models),
            };
        }
    };
    if let Err(code) = probe_chat(&url, key, &chosen) {
        return ConnectResult::failed(code);
    }
    if store_key(key).is_err() {
        return ConnectResult::failed("key_not_saved");
    }
    let config = Config {
        base_url: base_url.clone(),
        model: chosen.clone(),
        has_key: key.is_some(),
    };
    if let Err(code) = save_config(dir, &config) {
        return ConnectResult::failed(&code);
    }
    ConnectResult {
        state: "connected",
        code: None,
        base_url: Some(base_url),
        model: Some(chosen),
        models: None,
    }
}

fn keychain_store(key: Option<&str>) -> Result<(), String> {
    match key {
        Some(key) => crate::secret::set(SECRET_NAME, key),
        None => crate::secret::delete(SECRET_NAME),
    }
}

fn forget(dir: &Path) -> Result<(), String> {
    match std::fs::remove_file(config_path(dir)) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err("storage_unavailable".into()),
    }
    crate::secret::delete(SECRET_NAME)
}

pub fn offered() -> bool {
    true
}

#[tauri::command]
pub async fn local_server_status(
    window: tauri::Window,
    app: AppHandle,
) -> Result<LocalServerStatus, String> {
    crate::commands::guard::check(&window, crate::commands::guard::Callers::MainOnly)?;
    let dir = crate::commands::app_data_dir(&app)?;
    Ok(status(&dir))
}

#[tauri::command]
pub async fn local_server_detect(window: tauri::Window) -> Result<Vec<FoundServer>, String> {
    crate::commands::guard::check(&window, crate::commands::guard::Callers::MainOnly)?;
    tauri::async_runtime::spawn_blocking(detect)
        .await
        .map_err(|_| "internal".into())
}

#[tauri::command]
pub async fn local_server_connect(
    window: tauri::Window,
    app: AppHandle,
    state: State<'_, Runtime>,
    address: String,
    api_key: Option<String>,
    model: Option<String>,
) -> Result<ConnectResult, String> {
    crate::commands::guard::check(&window, crate::commands::guard::Callers::MainOnly)?;
    let dir = crate::commands::app_data_dir(&app)?;
    let engine = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let result = connect(
            &dir,
            &address,
            api_key.as_deref(),
            model.as_deref(),
            keychain_store,
        );
        if result.state == "connected" {
            engine.forget_format();
        }
        result
    })
    .await
    .map_err(|_| "internal".into())
}

#[tauri::command]
pub async fn local_server_forget(
    window: tauri::Window,
    app: AppHandle,
    state: State<'_, Runtime>,
) -> Result<(), String> {
    crate::commands::guard::check(&window, crate::commands::guard::Callers::MainOnly)?;
    let dir = crate::commands::app_data_dir(&app)?;
    state.0.forget_format();
    tauri::async_runtime::spawn_blocking(move || forget(&dir))
        .await
        .map_err(|_| "internal")?
}

#[tauri::command]
pub async fn local_server_availability(
    window: tauri::Window,
    app: AppHandle,
    state: State<'_, Runtime>,
) -> Result<String, String> {
    crate::commands::guard::check(&window, crate::commands::guard::Callers::MainOnly)?;
    let dir = crate::commands::app_data_dir(&app)?;
    let engine = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || engine.availability(&dir))
        .await
        .map_err(|_| "internal".into())
}

#[tauri::command]
pub async fn local_server_generate(
    window: tauri::Window,
    app: AppHandle,
    state: State<'_, Runtime>,
    request: GenerateRequest,
) -> Result<(), String> {
    crate::commands::guard::check(&window, crate::commands::guard::Callers::MainOnly)?;
    super::webview_task(request.task)?;
    let dir = crate::commands::app_data_dir(&app)?;
    let engine = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let payload = match engine.generate_value(&dir, &request) {
            Ok(value) => StreamPayload::done(&request.id, value),
            Err(code) => StreamPayload::error(&request.id, &code),
        };
        let _ = app.emit(super::STREAM_EVENT, payload);
    })
    .await
    .map_err(|_| "internal".into())
}

#[tauri::command]
pub fn local_server_cancel(
    window: tauri::Window,
    state: State<'_, Runtime>,
    id: String,
) -> Result<(), String> {
    crate::commands::guard::check(&window, crate::commands::guard::Callers::MainOnly)?;
    state.0.cancel(&id);
    Ok(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::indexing_slicing)]
mod tests {
    use super::*;
    use std::net::Ipv6Addr;

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("talos-local-server-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn addresses_are_normalised_to_an_api_base() {
        let cases = [
            ("localhost:11434", "http://localhost:11434/v1"),
            ("http://127.0.0.1:1234/v1/", "http://127.0.0.1:1234/v1"),
            ("box.local", "http://box.local/v1"),
            (
                "https://box.tail1234.ts.net",
                "https://box.tail1234.ts.net/v1",
            ),
            (
                "http://192.168.1.20:8080/v1/chat/completions",
                "http://192.168.1.20:8080/v1",
            ),
            ("http://10.0.0.5:8000/v1/models", "http://10.0.0.5:8000/v1"),
            ("http://[::1]:8080/api/v1", "http://[::1]:8080/api/v1"),
        ];
        for (input, expected) in cases {
            assert_eq!(
                normalize_address(input).map(|url| url.to_string()),
                Ok(expected.to_owned()),
                "{input}"
            );
        }
        for input in [
            "",
            "ftp://box.local",
            "http://user:secret@box.local:8080",
            "http://box.local:8080/v1?key=x",
            "http://box.local/v1#top",
            "http://box local/v1",
            "file:///etc/passwd",
            "http://",
        ] {
            assert_eq!(normalize_address(input), Err("invalid_address"), "{input}");
        }
        assert!(normalize_address(&format!("http://{}.local", "a".repeat(400))).is_err());
    }

    #[test]
    fn only_local_network_addresses_count_as_local() {
        for ip in [
            "127.0.0.1",
            "10.1.2.3",
            "172.16.0.9",
            "172.31.255.1",
            "192.168.1.20",
            "169.254.10.1",
            "100.64.0.1",
            "100.127.255.254",
        ] {
            assert!(local_ip(ip.parse().unwrap()), "{ip}");
        }
        for ip in [
            "8.8.8.8",
            "1.1.1.1",
            "172.32.0.1",
            "100.128.0.1",
            "0.0.0.0",
            "255.255.255.255",
            "224.0.0.1",
            "203.0.113.5",
        ] {
            assert!(!local_ip(ip.parse().unwrap()), "{ip}");
        }
        for ip in [
            "::1",
            "fd7a:115c:a1e0::1",
            "fc00::1",
            "fe80::1",
            "::ffff:192.168.1.2",
        ] {
            assert!(local_ip(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["2001:4860:4860::8888", "::", "ff02::1", "::ffff:8.8.8.8"] {
            assert!(!local_ip(ip.parse::<Ipv6Addr>().unwrap().into()), "{ip}");
        }
    }

    #[test]
    fn addresses_are_checked_against_the_local_ranges() {
        assert_eq!(
            check_local(&normalize_address("http://192.168.1.20:8080").unwrap()),
            Ok(())
        );
        assert_eq!(
            check_local(&normalize_address("http://[fd7a:115c:a1e0::5]:8080").unwrap()),
            Ok(())
        );
        assert_eq!(
            check_local(&normalize_address("http://8.8.8.8:8080").unwrap()),
            Err("not_local")
        );
        assert_eq!(
            check_local(&normalize_address("https://[2001:db8::1]").unwrap()),
            Err("not_local")
        );
        assert_eq!(
            check_local(&normalize_address("http://localhost:9").unwrap()),
            Ok(())
        );
    }

    #[test]
    fn the_model_list_drops_cloud_and_malformed_ids() {
        let value = json!({"data": [
            {"id": "qwen3.5:9b"}, {"id": "gpt-oss:20b"}, {"id": "gpt-oss:120b-cloud"}, {"id": "kimi-k2:1t-cloud"},
            {"id": "claude-opus-5-5"}, {"id": "lmstudio-community/qwen3-8b"}, {"id": "Qwen/Qwen3-8B"},
            {"id": "bad\"id"}, {"id": " padded"}, {"id": 7}, {"name": "no id"}, {"id": "qwen3.5:9b"}
        ]});
        assert_eq!(
            models_from(&value),
            Ok(vec![
                "qwen3.5:9b".into(),
                "gpt-oss:20b".into(),
                "lmstudio-community/qwen3-8b".into(),
                "Qwen/Qwen3-8B".into()
            ])
        );
        assert_eq!(
            models_from(&json!({"data": [{"id": "x:cloud"}]})),
            Err("no_models")
        );
        assert_eq!(models_from(&json!({"models": []})), Err("not_compatible"));
    }

    #[test]
    fn keys_are_single_tokens() {
        assert!(valid_key("sk-local-123"));
        for key in [
            "",
            "has space",
            "line\nbreak",
            "tab\there",
            &"k".repeat(MAX_KEY_CHARS + 1),
            "é",
        ] {
            assert!(!valid_key(key), "{key:?}");
        }
    }

    #[test]
    fn a_stream_with_reasoning_and_a_repeated_done_yields_the_content() {
        let stream = concat!(
            "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\",\"reasoning_content\":\"The user asks {not json\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"{\\\"answer\\\":\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"\\\"hello\\\"}\"}}]}\n\n",
            "data: {\"choices\":[{\"finish_reason\":\"stop\",\"delta\":{}}]}\n\n",
            "data: [DONE]\n\ndata: [DONE]\n\n"
        );
        let flag = AtomicBool::new(false);
        assert_eq!(
            read_reply(&mut stream.as_bytes(), &flag),
            Ok(json!({"answer": "hello"}))
        );
    }

    #[test]
    fn long_reasoning_counts_against_the_wire_cap_but_not_the_answer_cap() {
        let thought = "data: {\"id\":\"chatcmpl-1\",\"object\":\"chat.completion.chunk\",\"choices\":[{\"index\":0,\"delta\":{\"reasoning_content\":\" step\"}}]}\n\n";
        let answer = "data: {\"choices\":[{\"delta\":{\"content\":\"{\\\"answer\\\":\\\"ok\\\"}\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n";
        let mut stream = thought.repeat(3 * MAX_BYTES / thought.len());
        stream.push_str(answer);
        let flag = AtomicBool::new(false);
        assert_eq!(
            read_reply(&mut stream.as_bytes(), &flag),
            Ok(json!({"answer": "ok"}))
        );
        let endless = thought.repeat(MAX_STREAM_BYTES / thought.len() + 1);
        assert_eq!(
            read_reply(&mut endless.as_bytes(), &flag),
            Err("too_long".into())
        );
        let long_answer = format!(
            "data: {{\"choices\":[{{\"delta\":{{\"content\":\"{}\"}}}}]}}\n\n",
            "a".repeat(64 * 1024)
        )
        .repeat(MAX_BYTES / (64 * 1024) + 1);
        assert_eq!(
            read_reply(&mut long_answer.as_bytes(), &flag),
            Err("too_long".into())
        );
    }

    #[test]
    fn a_stream_cut_by_length_is_too_long_and_errors_are_unavailable() {
        let flag = AtomicBool::new(false);
        let cut = "data: {\"choices\":[{\"delta\":{\"content\":\"{\\\"a\\\":\"}}]}\n\ndata: {\"choices\":[{\"finish_reason\":\"length\",\"delta\":{}}]}\n\ndata: [DONE]\n\n";
        assert_eq!(
            read_reply(&mut cut.as_bytes(), &flag),
            Err("too_long".into())
        );
        let error = "data: {\"error\":{\"message\":\"model not loaded\"}}\n\n";
        assert_eq!(
            read_reply(&mut error.as_bytes(), &flag),
            Err("provider_unavailable".into())
        );
        assert_eq!(
            read_reply(&mut b"data: [DONE]\n".as_slice(), &flag),
            Err("rejected_output".into())
        );
        assert_eq!(
            read_reply(&mut b"".as_slice(), &flag),
            Err("rejected_output".into())
        );
    }

    #[test]
    fn a_whole_completion_body_is_accepted() {
        let body = json!({"choices": [{"message": {"role": "assistant", "content": "```json\n{\"summary\": \"ok\"}\n```"}, "finish_reason": "stop"}]}).to_string();
        let flag = AtomicBool::new(false);
        assert_eq!(
            read_reply(&mut body.as_bytes(), &flag),
            Ok(json!({"summary": "ok"}))
        );
    }

    #[test]
    fn json_is_found_after_a_think_block_or_a_sentence() {
        assert_eq!(
            extract_json("<think>a { b</think>\n{\"a\":1}"),
            Some(json!({"a": 1}))
        );
        assert_eq!(
            extract_json("Here it is: {\"a\": {\"b\": 2}} Thanks."),
            Some(json!({"a": {"b": 2}}))
        );
        assert_eq!(extract_json("[1, 2]"), None);
        assert_eq!(extract_json("no json"), None);
        assert_eq!(extract_json("<think>never closed {\"a\":1}"), None);
    }

    #[test]
    fn a_cancelled_read_stops() {
        let flag = AtomicBool::new(true);
        assert_eq!(
            read_reply(&mut b"data: [DONE]\n".as_slice(), &flag),
            Err("cancelled".into())
        );
    }

    #[test]
    fn the_request_falls_back_from_a_schema_to_plain_json() {
        let request = GenerateRequest {
            id: "x".into(),
            task: super::super::Task::Ask,
            instructions: "Answer.".into(),
            prompt: "Q".into(),
        };
        let schema = json!({"type": "object"});
        let first = request_body("m", &request, &schema, Format::SchemaNoThinking);
        assert_eq!(first["response_format"]["type"], "json_schema");
        assert_eq!(
            first["chat_template_kwargs"],
            json!({"enable_thinking": false})
        );
        let strict = request_body("m", &request, &schema, Format::Schema);
        assert_eq!(strict["response_format"]["type"], "json_schema");
        assert!(strict.get("chat_template_kwargs").is_none());
        assert_eq!(strict["messages"][0]["content"], "Answer.");
        assert_eq!(strict["stream"], true);
        let object = request_body("m", &request, &schema, Format::Object);
        assert_eq!(object["response_format"], json!({"type": "json_object"}));
        assert!(
            object["messages"][0]["content"]
                .as_str()
                .unwrap()
                .contains("JSON Schema")
        );
        let plain = request_body("m", &request, &schema, Format::Plain);
        assert!(plain.get("response_format").is_none());
        assert!(plain.get("chat_template_kwargs").is_none());
        assert_eq!(Format::SchemaNoThinking.next(), Some(Format::Schema));
        assert_eq!(Format::Schema.next(), Some(Format::Object));
        assert_eq!(Format::Plain.next(), None);
    }

    #[test]
    fn the_config_round_trips_and_a_tampered_file_is_refused() {
        let dir = temp_dir("config");
        assert_eq!(load_config(&dir), Ok(None));
        let config = Config {
            base_url: "http://box.local:8080/v1".into(),
            model: "qwen3.6".into(),
            has_key: false,
        };
        save_config(&dir, &config).unwrap();
        assert_eq!(load_config(&dir), Ok(Some(config)));
        assert_eq!(
            status(&dir),
            LocalServerStatus {
                configured: true,
                base_url: Some("http://box.local:8080/v1".into()),
                model: Some("qwen3.6".into()),
                has_key: false
            }
        );
        std::fs::write(
            config_path(&dir),
            br#"{"baseUrl":"http://box.local:8080/v1/","model":"m","hasKey":false}"#,
        )
        .unwrap();
        assert_eq!(load_config(&dir), Err("storage_invalid".into()));
        std::fs::write(
            config_path(&dir),
            br#"{"baseUrl":"http://box.local/v1","model":"m","hasKey":false,"extra":1}"#,
        )
        .unwrap();
        assert_eq!(load_config(&dir), Err("storage_invalid".into()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn connect_refuses_bad_input_before_any_request() {
        let dir = temp_dir("refuse");
        let never = |_: Option<&str>| -> Result<(), String> { unreachable!("no key is stored") };
        assert_eq!(
            connect(&dir, "ftp://x", None, None, never).code.as_deref(),
            Some("invalid_address")
        );
        assert_eq!(
            connect(&dir, "http://8.8.8.8:11434", None, None, never)
                .code
                .as_deref(),
            Some("not_local")
        );
        assert_eq!(
            connect(&dir, "http://127.0.0.1:9", Some("has space"), None, never)
                .code
                .as_deref(),
            Some("invalid_key")
        );
        assert_eq!(
            connect(&dir, "http://127.0.0.1:9", None, Some("m:cloud"), never)
                .code
                .as_deref(),
            Some("model_missing")
        );
        assert_eq!(
            connect(&dir, "http://127.0.0.1:9", None, None, never)
                .code
                .as_deref(),
            Some("not_reachable")
        );
        assert_eq!(load_config(&dir), Ok(None));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_stale_cancel_does_not_cancel_the_next_job() {
        let engine = Arc::new(Engine::default());
        let guard = engine.enter("new").unwrap_or_else(|e| unreachable!("{e}"));
        engine.cancel("old");
        assert!(!guard.cancelled.load(Ordering::SeqCst));
        assert!(engine.enter("other").is_err());
        engine.cancel("new");
        assert!(guard.cancelled.load(Ordering::SeqCst));
        drop(guard);
        assert!(!engine.busy());
    }

    #[test]
    fn the_format_is_remembered_per_address() {
        let engine = Engine::default();
        assert_eq!(engine.format_for("http://a/v1"), Format::SchemaNoThinking);
        engine.remember_format("http://a/v1", Format::Object);
        assert_eq!(engine.format_for("http://a/v1"), Format::Object);
        assert_eq!(engine.format_for("http://b/v1"), Format::SchemaNoThinking);
        engine.forget_format();
        assert_eq!(engine.format_for("http://a/v1"), Format::SchemaNoThinking);
    }

    /// Run with a server on this Mac: `TALOS_LOCAL_SERVER=http://127.0.0.1:11434/v1 cargo test -- --ignored live_local_server`.
    /// Add `TALOS_LOCAL_KEY` for a server that needs a key.
    #[test]
    #[ignore = "requires a running OpenAI-compatible server named in TALOS_LOCAL_SERVER"]
    fn live_local_server_answers_a_bounded_question() {
        let address = std::env::var("TALOS_LOCAL_SERVER")
            .unwrap_or_else(|_| "http://127.0.0.1:11434/v1".into());
        let key = std::env::var("TALOS_LOCAL_KEY").ok();
        let dir = temp_dir("live");
        let first = connect(&dir, &address, key.as_deref(), None, |_| Ok(()));
        let model = match first.state {
            "choose_model" => std::env::var("TALOS_LOCAL_MODEL")
                .unwrap_or_else(|_| first.models.clone().unwrap()[0].clone()),
            _ => first.model.clone().unwrap_or_default(),
        };
        if key.is_some() {
            let wrong = connect(&dir, &address, Some("wrong-key"), Some(&model), |_| Ok(()));
            assert_eq!(wrong.code.as_deref(), Some("unauthorized"), "{wrong:?}");
        }
        let result = connect(&dir, &address, key.as_deref(), Some(&model), |_| Ok(()));
        assert_eq!(result.state, "connected", "{result:?}");
        let engine = Arc::new(Engine::default());
        assert_eq!(engine.availability(&dir), "available");
        let answer = engine
            .generate_value(&dir, &GenerateRequest {
                id: "localserversmoke".into(),
                task: super::super::Task::Ask,
                instructions: "Answer Mac security questions in one short sentence. Return JSON with answer, relatedRuleIds and outsideScope. Use no rule ids when none are provided. Do not use tools.".into(),
                prompt: "What does the macOS firewall do?".into(),
            })
            .unwrap_or_else(|code| unreachable!("the local server failed: {code}"));
        assert!(
            answer
                .get("answer")
                .and_then(Value::as_str)
                .is_some_and(|text| !text.is_empty()),
            "{answer}"
        );
        println!("{answer}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
