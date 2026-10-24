//! Opt-in live watch-provider QA with a synthetic context and redacted HTTP diagnostics.
//! Run: CARGO_TARGET_DIR=target-check cargo run --example talos-provider-smoke -- --run chatgpt
//! Or use `--run claude`. Uses the existing sign-in, never prints credentials or response bodies.

use std::error::Error;

use chrono::Utc;
use serde_json::Value;
use talos_desktop_lib::ai::chatgpt_oauth::{self, Credentials, Http, HttpReply, Store, Ureq};
use talos_desktop_lib::ai::chatgpt_watch;
use talos_desktop_lib::ai::claude_code::{ClaudeCode, Dirs};
use talos_desktop_lib::ai::provider::ProviderState;
use talos_desktop_lib::ai::{GenerateRequest, StreamKind, Task};
use talos_desktop_lib::state::Os;
use talos_desktop_lib::watch::context::{self, ContextInput, ContextMemory};
use talos_desktop_lib::watch::types::{ExplainerProfile, WatchCycle};
use talos_desktop_lib::watch::validate;

struct ObservedHttp;
struct ObservedStore(std::path::PathBuf);

fn claude_reply(
    dir: &std::path::Path,
    context: &talos_desktop_lib::watch::types::WatchContext,
) -> Result<Value, String> {
    let provider = ClaudeCode::default();
    let dirs = Dirs::under(dir);
    let status = provider.status(&dirs, true);
    eprintln!("phase=claude status={:?}", status.state);
    if status.state != ProviderState::Available {
        return Err("Claude is not available through the existing Talos sign-in".into());
    }
    let schema = validate::offered_schema(context).to_string();
    let result = std::sync::Mutex::new(None);
    provider.generate_with(
        &dirs,
        GenerateRequest {
            id: "native-watch-qa".into(),
            task: Task::Watch,
            instructions: chatgpt_watch::INSTRUCTIONS.into(),
            prompt: context::render(context),
        },
        Some(&schema),
        &|event| {
            let terminal = match event.kind {
                StreamKind::Done => Some(
                    event
                        .json
                        .ok_or_else(|| "Missing completed output".to_owned()),
                ),
                StreamKind::Error => Some(Err("Claude returned a provider error".to_owned())),
                _ => None,
            };
            if let Some(terminal) = terminal
                && let Ok(mut slot) = result.lock()
            {
                *slot = Some(terminal);
            }
        },
    )?;
    result
        .into_inner()
        .map_err(|_| "Result lock failed")?
        .ok_or_else(|| "Claude ended without completed output".to_owned())?
}

impl Store for ObservedStore {
    fn get(&self, name: &str) -> Result<Option<String>, String> {
        let result = Credentials::new(&self.0).get(name);
        if result.is_err() {
            eprintln!("phase=credentials read_failed; no credential or HTTP status was logged");
        }
        result
    }
    fn set(&self, name: &str, value: &str) -> Result<(), String> {
        Credentials::new(&self.0).set(name, value)
    }
    fn delete(&self, name: &str) -> Result<(), String> {
        Credentials::new(&self.0).delete(name)
    }
}

fn observe(phase: &str, reply: Option<HttpReply>) -> Option<HttpReply> {
    if let Some(reply) = &reply {
        let code = chatgpt_oauth::error_code(&reply.body).filter(|code| {
            code.len() <= 160
                && code
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "_.:/-".contains(c))
        });
        eprintln!(
            "phase={phase} status={} code={}",
            reply.status,
            code.as_deref().unwrap_or("none")
        );
    } else {
        eprintln!("phase={phase} transport_failed");
    }
    reply
}

impl Http for ObservedHttp {
    fn post_form(&self, url: &str, form: &[(&str, &str)]) -> Option<HttpReply> {
        observe("token", Ureq.post_form(url, form))
    }
    fn get_bearer(&self, url: &str, token: &str) -> Option<HttpReply> {
        observe("models", Ureq.get_bearer(url, token))
    }
    fn post_json_bearer(&self, url: &str, token: &str, body: &Value) -> Option<HttpReply> {
        observe("watch", Ureq.post_json_bearer(url, token, body))
    }
}

fn main() -> Result<(), Box<dyn Error>> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    let claude = args == ["--run", "claude"];
    let connect = args == ["--connect", "chatgpt"];
    let request_file = args.len() == 4
        && args.first().map(String::as_str) == Some("--request")
        && args.get(2).map(String::as_str) == Some("--response");
    if args != ["--run", "chatgpt"] && !claude && !connect && !request_file {
        return Err(
            "usage: talos-provider-smoke --run chatgpt|claude | --connect chatgpt | --request <body.json> --response <output.json>".into(),
        );
    }
    let dir = dirs::data_dir()
        .ok_or("No application data directory")?
        .join("si.taloslabs.desktop");
    if !dir.is_dir() {
        return Err(
            "Talos application data is absent; connect the provider in the app first".into(),
        );
    }
    if request_file {
        use talos_desktop_lib::ai::chatgpt_http::{self, Endpoint, HttpEvent};
        let input = std::fs::read_to_string(args.get(1).ok_or("request path missing")?)?;
        let received = std::sync::Mutex::new(Vec::new());
        chatgpt_http::request(
            &dir,
            Endpoint::Responses,
            Some(&input),
            &std::sync::atomic::AtomicBool::new(false),
            |event| {
                match event {
                    HttpEvent::Headers { status, .. } => {
                        eprintln!("phase=native-chat status={status}")
                    }
                    HttpEvent::Data { bytes } => received
                        .lock()
                        .map_err(|_| "failed".to_owned())?
                        .extend(bytes),
                    HttpEvent::Done => {}
                }
                Ok(())
            },
        )?;
        let bytes = received.into_inner().map_err(|_| "failed")?;
        let parsed = chatgpt_watch::parse_reply(std::str::from_utf8(&bytes)?)
            .ok_or("No completed JSON response")?;
        talos_desktop_lib::report_store::write_private(
            std::path::Path::new(args.get(3).ok_or("response path missing")?),
            &serde_json::to_vec(&parsed)?,
        )?;
        println!("Native ChatGPT transport returned completed JSON.");
        return Ok(());
    }
    if connect {
        use talos_desktop_lib::ai::chatgpt_oauth::ChatGpt;
        use talos_desktop_lib::ai::provider::Stage;
        let provider = std::sync::Arc::new(ChatGpt::default());
        provider.start(
            dir,
            Box::new(|url| {
                std::process::Command::new("/usr/bin/open")
                    .arg(url)
                    .status()
                    .map_err(|_| "browser_failed".to_owned())?
                    .success()
                    .then_some(())
                    .ok_or_else(|| "browser_failed".to_owned())
            }),
        )?;
        eprintln!("ChatGPT sign-in opened in the browser. Complete sign-in there.");
        loop {
            let status = provider.job.poll();
            if status.stage == Stage::Done {
                println!("ChatGPT connection saved without Keychain prompts.");
                return Ok(());
            }
            if status.stage == Stage::Failed {
                return Err(format!("ChatGPT sign-in ended: {:?}", status.outcome).into());
            }
            std::thread::sleep(std::time::Duration::from_secs(1));
        }
    }
    let memory = ContextMemory::default();
    let now = Utc::now().to_rfc3339();
    let context = context::to_watch_context(&ContextInput {
        previous_report: None,
        report: None,
        readings: &[],
        memory: &memory,
        recent: &[],
        now: &now,
        os: Os::Macos,
        os_version: "27.0.1",
        profile: ExplainerProfile::default(),
        cycle: WatchCycle {
            index: 1,
            minutes_since_full_check: 0,
            minutes_since_last_change: None,
            probes_left: 3,
        },
        last_verdict: None,
    });
    let reply = if claude {
        claude_reply(&dir, &context)
    } else {
        chatgpt_watch::call_with(
            chatgpt_oauth::offered(),
            &ObservedStore(dir.clone()),
            &ObservedHttp,
            &dir,
            &context,
        )
    }
    .map_err(|code| format!("Provider watch failed: {code}"))?;
    validate::validate(&reply, &context)
        .map_err(|_| "The watch reply failed production validation")?;
    println!("Provider watch: live synthetic request and production validation passed.");
    Ok(())
}
