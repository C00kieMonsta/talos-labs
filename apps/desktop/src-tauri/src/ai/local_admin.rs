//! Local Admin's local model, through its fixed loopback endpoint. No cloud model,
//! proxy, redirect, credential or renderer-supplied URL is accepted.
use super::{GenerateRequest, StreamPayload, schemas};
use serde_json::{Value, json};
use std::io::Read;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};
use std::time::Duration;
use tauri::{Emitter, State};

const ENDPOINT: &str = "http://127.0.0.1:11435";
const MAX_BYTES: usize = 1024 * 1024;

fn agent(timeout: u64) -> ureq::Agent {
    ureq::Agent::config_builder()
        .proxy(None)
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(timeout)))
        .build()
        .into()
}

/// Local Admin lists one chosen local model beside its cloud routes. Cloud IDs
/// contain a slash or start with `claude-`; cloud tags are refused as well.
fn local_model(value: &Value) -> Result<String, String> {
    let rows = value
        .get("data")
        .and_then(Value::as_array)
        .ok_or("provider_unavailable")?;
    let mut names = rows.iter().filter_map(|row| {
        let name = row.get("id")?.as_str()?;
        (row.get("owned_by")?.as_str()? == "local-admin"
            && !name.is_empty()
            && name.len() <= 128
            && name
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._:-".contains(&b))
            && name != "pick"
            && !name.starts_with("claude-")
            && !name.contains("cloud"))
        .then(|| name.to_owned())
    });
    let name = names.next().ok_or("not_connected")?;
    if names.next().is_some() {
        return Err("provider_unavailable".into());
    }
    Ok(name)
}

fn selected_model() -> Result<String, String> {
    let mut response = agent(3)
        .get(&format!("{ENDPOINT}/v1/models"))
        .call()
        .map_err(|_| "not_connected")?;
    if response.status() != 200 {
        return Err("provider_unavailable".into());
    }
    let value = response
        .body_mut()
        .with_config()
        .limit(MAX_BYTES as u64)
        .read_to_string()
        .map_err(|_| "provider_unavailable")?;
    let value = serde_json::from_str(&value).map_err(|_| "provider_unavailable")?;
    local_model(&value)
}

struct Job {
    id: String,
    cancelled: Arc<AtomicBool>,
}
#[derive(Default)]
pub struct Engine {
    job: Mutex<Option<Job>>,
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
    pub fn generate_value(self: &Arc<Self>, request: &GenerateRequest) -> Result<Value, String> {
        super::engine::validate(request)?;
        let guard = self.enter(&request.id)?;
        let model = selected_model()?;
        if guard.cancelled.load(Ordering::SeqCst) {
            return Err("cancelled".into());
        }
        let schema: Value =
            serde_json::from_str(schemas::for_task(request.task)).map_err(|_| "internal")?;
        let body = json!({
            "model": model, "stream": true, "temperature": 0.2, "max_tokens": 4096,
            "messages": [{"role": "system", "content": request.instructions}, {"role": "user", "content": request.prompt}],
            "response_format": {"type": "json_schema", "json_schema": {"name": "talos", "strict": true, "schema": schema}}
        });
        let mut response = agent(90)
            .post(&format!("{ENDPOINT}/v1/chat/completions"))
            .header("Content-Type", "application/json")
            .send(serde_json::to_vec(&body).map_err(|_| "invalid_input")?)
            .map_err(|error| {
                if matches!(error, ureq::Error::Timeout(_)) {
                    "timeout"
                } else {
                    "provider_unavailable"
                }
            })?;
        if response.status() != 200 {
            return Err("provider_unavailable".into());
        }
        read_reply(&mut response.body_mut().as_reader(), &guard.cancelled)
    }
}

fn read_reply(reader: &mut impl Read, cancelled: &AtomicBool) -> Result<Value, String> {
    let mut pending = Vec::new();
    let mut reply = String::new();
    let mut total = 0;
    let mut stopped = false;
    let mut buffer = [0u8; 8192];
    loop {
        if cancelled.load(Ordering::SeqCst) {
            return Err("cancelled".into());
        }
        let count = reader.read(&mut buffer).map_err(|_| "network")?;
        if count == 0 {
            return Err("rejected_output".into());
        }
        total += count;
        if total > MAX_BYTES {
            return Err("too_long".into());
        }
        pending.extend_from_slice(buffer.get(..count).ok_or("internal")?);
        while let Some(end) = pending.iter().position(|byte| *byte == b'\n') {
            let line: Vec<u8> = pending.drain(..=end).collect();
            let text = std::str::from_utf8(&line).map_err(|_| "rejected_output")?;
            let Some(data) = text.trim().strip_prefix("data:").map(str::trim) else {
                continue;
            };
            if data == "[DONE]" {
                if cancelled.load(Ordering::SeqCst) {
                    return Err("cancelled".into());
                }
                if !stopped {
                    return Err("rejected_output".into());
                }
                return serde_json::from_str(&reply).map_err(|_| "rejected_output".into());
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
                continue;
            };
            if let Some(content) = choice.pointer("/delta/content").and_then(Value::as_str) {
                reply.push_str(content);
            }
            if let Some(reason) = choice.get("finish_reason").and_then(Value::as_str) {
                if reason != "stop" {
                    return Err(if reason == "length" {
                        "too_long"
                    } else {
                        "rejected_output"
                    }
                    .into());
                }
                stopped = true;
            }
        }
    }
}

#[tauri::command]
pub async fn local_admin_availability(window: tauri::Window) -> Result<String, String> {
    crate::commands::guard::check(&window, crate::commands::guard::Callers::MainOnly)?;
    tauri::async_runtime::spawn_blocking(|| {
        selected_model()
            .map(|_| "available".into())
            .unwrap_or_else(|code| code)
    })
    .await
    .map_err(|_| "internal".into())
}

#[tauri::command]
pub async fn local_admin_connect(window: tauri::Window) -> Result<bool, String> {
    crate::commands::guard::check(&window, crate::commands::guard::Callers::MainOnly)?;
    tauri::async_runtime::spawn_blocking(|| {
        #[cfg(target_os = "macos")]
        if offered() {
            let _ = std::process::Command::new("/usr/bin/open")
                .args(["-g", "/Applications/Local Admin.app"])
                .status();
        }
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        while std::time::Instant::now() < deadline {
            if selected_model().is_ok() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(500));
        }
        false
    })
    .await
    .map_err(|_| "internal".into())
}

pub fn offered() -> bool {
    cfg!(target_os = "macos") && std::path::Path::new("/Applications/Local Admin.app").is_dir()
}

#[tauri::command]
pub async fn local_admin_generate(
    window: tauri::Window,
    app: tauri::AppHandle,
    state: State<'_, Runtime>,
    request: GenerateRequest,
) -> Result<(), String> {
    crate::commands::guard::check(&window, crate::commands::guard::Callers::MainOnly)?;
    super::webview_task(request.task)?;
    let engine = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let payload = match engine.generate_value(&request) {
            Ok(value) => StreamPayload::done(&request.id, value),
            Err(code) => StreamPayload::error(&request.id, &code),
        };
        let _ = app.emit(super::STREAM_EVENT, payload);
    })
    .await
    .map_err(|_| "internal".into())
}

#[tauri::command]
pub fn local_admin_cancel(
    window: tauri::Window,
    state: State<'_, Runtime>,
    id: String,
) -> Result<(), String> {
    crate::commands::guard::check(&window, crate::commands::guard::Callers::MainOnly)?;
    state.0.cancel(&id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires the installed Local Admin endpoint and local model"]
    fn live_local_admin_answers_a_bounded_question() {
        let engine = Arc::new(Engine::default());
        let answer = engine.generate_value(&GenerateRequest {
            id: "localadminsmoke".into(), task: super::super::Task::Ask,
            instructions: "Answer Mac security questions in one short sentence. Return JSON with answer, relatedRuleIds and outsideScope. Use no rule ids when none are provided. Do not use tools.".into(),
            prompt: "What does the macOS firewall do?".into(),
        }).unwrap_or_else(|code| unreachable!("Local Admin failed: {code}"));
        assert!(
            answer
                .get("answer")
                .and_then(Value::as_str)
                .is_some_and(|text| !text.is_empty())
        );
        assert_eq!(answer.get("outsideScope"), Some(&Value::Bool(false)));
        assert_eq!(answer.get("relatedRuleIds"), Some(&json!([])));
        println!("{answer}");
    }
    #[test]
    fn selects_only_one_local_admin_local_model() {
        let row = |id| json!({"id": id, "owned_by": "local-admin"});
        assert_eq!(
            local_model(
                &json!({"data": [row("claude-opus-5"), row("bedrock/qwen"), row("hf/model"), row("inkling2:mini")]})
            ),
            Ok("inkling2:mini".into())
        );
        for rows in [
            vec![row("claude-opus-5")],
            vec![row("model:cloud")],
            vec![row("a:1"), row("b:1")],
            vec![json!({"id":"a:1","owned_by":"other"})],
        ] {
            assert!(local_model(&json!({"data":rows})).is_err());
        }
    }
    #[test]
    fn stream_requires_json_and_successful_terminal_reason() {
        let stream = |finish| {
            format!(
                "data: {{\"choices\":[{{\"delta\":{{\"content\":\"{{\\\"answer\\\":\\\"hello\\\"}}\"}},\"finish_reason\":\"{finish}\"}}]}}\n\ndata: [DONE]\n\n"
            )
        };
        let flag = AtomicBool::new(false);
        assert_eq!(
            read_reply(&mut stream("stop").as_bytes(), &flag),
            Ok(json!({"answer":"hello"}))
        );
        assert_eq!(
            read_reply(&mut stream("length").as_bytes(), &flag),
            Err("too_long".into())
        );
        assert!(read_reply(&mut b"data: [DONE]\n".as_slice(), &flag).is_err());
        flag.store(true, Ordering::SeqCst);
        assert_eq!(
            read_reply(&mut stream("stop").as_bytes(), &flag),
            Err("cancelled".into())
        );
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
}
