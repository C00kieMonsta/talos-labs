//! Explicit synthetic QA only. Never included in the app bundle.
use std::{path::PathBuf, sync::atomic::AtomicBool};
use talos_desktop_lib::{
    ai::{
        chatgpt_http::{self, Endpoint, HttpEvent},
        chatgpt_oauth, chatgpt_watch,
    },
    password_review,
};

fn main() {
    if let Err(error) = run() {
        eprintln!("Password rehearsal: {error}");
        std::process::exit(1);
    }
}
fn run() -> Result<(), String> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    if args.first().map(String::as_str) == Some("--browser") {
        let path = args.get(1).map(PathBuf::from).ok_or("pair_file_required")?;
        #[cfg(debug_assertions)]
        return password_review::browser::rehearsal(&path);
        #[cfg(not(debug_assertions))]
        {
            let _ = path;
            return Err("debug_only".into());
        }
    }
    if !matches!(args.first().map(String::as_str), Some("--ai" | "--claude")) {
        return Err("use_explicit_browser_or_ai_rehearsal".into());
    }
    let request = args.get(1).ok_or("request_required")?;
    let output = args.get(2).ok_or("output_required")?;
    let mut body: serde_json::Value =
        serde_json::from_slice(&std::fs::read(request).map_err(|_| "request_unavailable")?)
            .map_err(|_| "invalid_request")?;
    if body
        .pointer("/text/format/name")
        .and_then(serde_json::Value::as_str)
        != Some("password_review")
    {
        return Err("password_task_only".into());
    }
    let data = dirs::data_local_dir()
        .ok_or("data_unavailable")?
        .join("si.taloslabs.desktop");
    if args.first().map(String::as_str) == Some("--claude") {
        use talos_desktop_lib::ai::{
            GenerateRequest, StreamKind, Task,
            claude_code::{ClaudeCode, Dirs, locate},
        };
        let dirs = Dirs::under(&data);
        if locate(&dirs).is_none() {
            return Err("claude_not_connected".into());
        }
        let reply = std::sync::Mutex::new(None);
        let failure = std::sync::Mutex::new(None);
        let request = GenerateRequest {
            id: "passwordqa".into(),
            task: Task::PasswordReview,
            instructions: body
                .get("instructions")
                .and_then(serde_json::Value::as_str)
                .ok_or("instructions_required")?
                .into(),
            prompt: serde_json::json!({ "turns": body.get("input").ok_or("input_required")? })
                .to_string(),
        };
        ClaudeCode::default().generate(&dirs, request, &|event| {
            if event.kind == StreamKind::Done {
                if let Ok(mut value) = reply.lock() {
                    *value = event.json;
                }
            } else if event.kind == StreamKind::Error
                && let Ok(mut value) = failure.lock()
            {
                *value = event.code;
            }
        })?;
        if let Some(error) = failure.into_inner().map_err(|_| "qa_failed")? {
            return Err(error);
        }
        let reply = reply
            .into_inner()
            .map_err(|_| "qa_failed")?
            .ok_or("invalid_response")?;
        std::fs::write(
            output,
            serde_json::to_vec(&reply).map_err(|_| "invalid_response")?,
        )
        .map_err(|_| "output_unavailable")?;
        println!("Synthetic Claude password planning response received.");
        return Ok(());
    }
    let model = chatgpt_oauth::read_host_state(&data).model;
    if model.is_empty() {
        return Err("chatgpt_not_connected".into());
    }
    body.as_object_mut()
        .ok_or("invalid_request")?
        .insert("model".into(), model.into());
    let bytes = std::sync::Mutex::new(Vec::new());
    let status = std::sync::Mutex::new(0u16);
    chatgpt_http::request(
        &data,
        Endpoint::Responses,
        Some(&body.to_string()),
        &AtomicBool::new(false),
        |event| {
            match event {
                HttpEvent::Headers { status: code, .. } => {
                    *status.lock().map_err(|_| "qa_failed")? = code;
                }
                HttpEvent::Data { bytes: chunk } => bytes
                    .lock()
                    .map_err(|_| "qa_failed")?
                    .extend_from_slice(&chunk),
                HttpEvent::Done => {}
            }
            Ok(())
        },
    )?;
    if *status.lock().map_err(|_| "qa_failed")? != 200 {
        return Err("provider_request_failed".into());
    }
    let bytes = bytes.into_inner().map_err(|_| "qa_failed")?;
    let text = std::str::from_utf8(&bytes).map_err(|_| "invalid_response")?;
    let reply = chatgpt_watch::parse_reply(text).ok_or("invalid_response")?;
    std::fs::write(
        output,
        serde_json::to_vec(&reply).map_err(|_| "invalid_response")?,
    )
    .map_err(|_| "output_unavailable")?;
    println!("Synthetic password planning response received. No credentials were printed.");
    Ok(())
}
