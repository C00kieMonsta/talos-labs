//! Fixed-origin native streaming transport. Credentials remain in Rust.
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, State, Window, ipc::Channel};

use super::chatgpt_oauth::{self, Credentials, Ureq};

const BODY_CAP: usize = 256 * 1024;
const RESPONSE_CAP: usize = 2 * 1024 * 1024;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Endpoint {
    Responses,
    Models,
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum HttpEvent {
    Headers {
        status: u16,
        request_id: Option<String>,
    },
    Data {
        bytes: Vec<u8>,
    },
    Done,
}

#[derive(Default)]
pub struct Requests(Mutex<HashMap<String, Arc<AtomicBool>>>);

fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
}

fn checked_body(endpoint: Endpoint, body: Option<&str>) -> Result<Option<Value>, String> {
    match endpoint {
        Endpoint::Models if body.is_none() => Ok(None),
        Endpoint::Models => Err("invalid_input".into()),
        Endpoint::Responses => {
            let body = body
                .filter(|b| b.len() <= BODY_CAP)
                .ok_or("invalid_input")?;
            let value: Value = serde_json::from_str(body).map_err(|_| "invalid_input")?;
            if !value.is_object()
                || value.get("store") != Some(&Value::Bool(false))
                || value.get("stream") != Some(&Value::Bool(true))
                || !value
                    .get("model")
                    .and_then(Value::as_str)
                    .is_some_and(|m| !m.is_empty() && m.len() <= 160)
                || !value.get("input").is_some_and(Value::is_array)
            {
                return Err("invalid_input".into());
            }
            Ok(Some(value))
        }
    }
}

/// Shared with opt-in native smoke checks. No URL or credentials come from the webview.
pub fn request(
    data: &Path,
    endpoint: Endpoint,
    body: Option<&str>,
    cancel: &AtomicBool,
    emit: impl Fn(HttpEvent) -> Result<(), String>,
) -> Result<(), String> {
    if !chatgpt_oauth::offered() {
        return Err("not_offered".into());
    }
    let body = checked_body(endpoint, body)?;
    if cancel.load(Ordering::SeqCst) {
        return Err("cancelled".into());
    }
    let tokens =
        chatgpt_oauth::current_tokens(&Credentials::new(data), &Ureq, chrono::Utc::now(), false)
            .map_err(|e| e.code().to_owned())?;
    if cancel.load(Ordering::SeqCst) {
        return Err("cancelled".into());
    }
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(90)))
        .build()
        .into();
    let authorization = zeroize::Zeroizing::new(format!("Bearer {}", tokens.access.as_str()));
    let mut response = match endpoint {
        Endpoint::Models => agent
            .get(chatgpt_oauth::MODELS_URL)
            .header("Authorization", authorization.as_str())
            .call(),
        Endpoint::Responses => agent
            .post(super::chatgpt_watch::RESPONSES_URL)
            .header("Authorization", authorization.as_str())
            .header("Content-Type", "application/json")
            .header("Accept", "text/event-stream")
            .send(serde_json::to_vec(&body.ok_or("invalid_input")?).map_err(|_| "invalid_input")?),
    }
    .map_err(|_| "network".to_owned())?;
    if cancel.load(Ordering::SeqCst) {
        return Err("cancelled".into());
    }
    let request_id = response
        .headers()
        .get("x-request-id")
        .and_then(|v| v.to_str().ok())
        .filter(|v| {
            v.len() <= 160
                && v.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
        })
        .map(str::to_owned);
    emit(HttpEvent::Headers {
        status: response.status().as_u16(),
        request_id,
    })?;
    let mut reader = response.body_mut().as_reader();
    let mut buffer = [0u8; 8192];
    let mut size = 0;
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err("cancelled".into());
        }
        let count = reader.read(&mut buffer).map_err(|_| "network")?;
        if count == 0 {
            break;
        }
        size += count;
        if size > RESPONSE_CAP {
            return Err("rejected_output".into());
        }
        emit(HttpEvent::Data {
            bytes: buffer.get(..count).ok_or("rejected_output")?.to_vec(),
        })?;
    }
    if cancel.load(Ordering::SeqCst) {
        return Err("cancelled".into());
    }
    emit(HttpEvent::Done)
}

#[tauri::command]
pub async fn chatgpt_http(
    window: Window,
    app: AppHandle,
    state: State<'_, Requests>,
    id: String,
    endpoint: Endpoint,
    body: Option<String>,
    events: Channel<HttpEvent>,
) -> Result<(), String> {
    crate::commands::guard::check(&window, crate::commands::guard::Callers::MainOnly)?;
    if !valid_id(&id) {
        return Err("invalid_input".into());
    }
    let data = crate::commands::app_data_dir(&app)?;
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut jobs = state.0.lock().map_err(|_| "busy")?;
        if jobs.len() >= 4 || jobs.contains_key(&id) {
            return Err("busy".into());
        }
        jobs.insert(id.clone(), Arc::clone(&cancel));
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        request(&data, endpoint, body.as_deref(), &cancel, |event| {
            events.send(event).map_err(|_| "cancelled".into())
        })
    })
    .await;
    state.0.lock().map_err(|_| "busy")?.remove(&id);
    result.map_err(|_| "provider_unavailable".to_owned())?
}

#[tauri::command]
pub fn chatgpt_http_cancel(
    window: Window,
    state: State<'_, Requests>,
    id: String,
) -> Result<(), String> {
    crate::commands::guard::check(&window, crate::commands::guard::Callers::MainOnly)?;
    if !valid_id(&id) {
        return Err("invalid_input".into());
    }
    if let Some(flag) = state.0.lock().map_err(|_| "busy")?.get(&id) {
        flag.store(true, Ordering::SeqCst);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_http_accepts_only_fixed_endpoints_and_nonstored_streams() {
        assert!(checked_body(Endpoint::Models, None).is_ok());
        assert!(checked_body(Endpoint::Models, Some("{}")).is_err());
        let mut body =
            serde_json::json!({"model":"account-model","input":[],"store":false,"stream":true});
        assert!(checked_body(Endpoint::Responses, Some(&body.to_string())).is_ok());
        body["store"] = Value::Bool(true);
        assert!(checked_body(Endpoint::Responses, Some(&body.to_string())).is_err());
        assert!(!valid_id("../../other"));
    }
}
