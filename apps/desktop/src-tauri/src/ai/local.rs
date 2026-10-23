//! Pinned offline GGUF runtime. Weights are opt-in; prompts go through private files, never argv.
use super::{GenerateRequest, StreamPayload};
use crate::protection::{files, worker};
use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

pub const MODEL_BYTES: u64 = 1_280_835_840;
pub const MODEL_SHA256: &str = "aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223";
pub const MODEL_FILE: &str = "qwen3.5-2b-q4-k-m.gguf";
pub const MODEL_URL: &str = "https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/resolve/f6d5376be1edb4d416d56da11e5397a961aca8ae/Qwen3.5-2B-Q4_K_M.gguf";
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalStatus {
    pub runtime_present: bool,
    pub model_present: bool,
    pub ready: bool,
    pub busy: bool,
    pub downloaded_bytes: u64,
    pub model_bytes: u64,
    pub model_name: &'static str,
    pub model_source: &'static str,
}
struct Job {
    id: String,
    cancel: Arc<AtomicBool>,
}
#[derive(Default)]
pub struct LocalEngine {
    closed: AtomicBool,
    job: Mutex<Option<Job>>,
    verified: Mutex<Option<String>>,
    downloaded: AtomicU64,
    download_path: Mutex<Option<PathBuf>>,
}
struct JobGuard {
    engine: Arc<LocalEngine>,
    cancel: Arc<AtomicBool>,
}
impl Drop for JobGuard {
    fn drop(&mut self) {
        let mut job = self
            .engine
            .job
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if job
            .as_ref()
            .is_some_and(|j| Arc::ptr_eq(&j.cancel, &self.cancel))
        {
            *job = None;
            *self
                .engine
                .download_path
                .lock()
                .unwrap_or_else(PoisonError::into_inner) = None;
        }
    }
}
#[derive(Default)]
pub struct LocalRuntime(pub Arc<LocalEngine>);
struct Scratch(PathBuf);
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub fn runtime_path() -> Option<PathBuf> {
    let bundled = std::env::current_exe().ok()?.parent()?.join("talos-local");
    if bundled.is_file() {
        return Some(bundled);
    }
    #[cfg(debug_assertions)]
    {
        let triple = if cfg!(target_arch = "aarch64") {
            "aarch64-apple-darwin"
        } else {
            "x86_64-apple-darwin"
        };
        let dev =
            Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("binaries/talos-local-{triple}"));
        if dev.is_file() {
            return Some(dev);
        }
    }
    None
}
pub fn model_dir(data: &Path) -> Result<PathBuf, String> {
    if !data.exists() {
        files::private_dir(data).map_err(|_| "storage_unavailable")?;
    }
    let dir = data.join("local-models");
    files::private_dir(&dir).map_err(|_| "storage_unavailable")?;
    Ok(dir)
}
fn stamp(file: &std::fs::File) -> std::io::Result<String> {
    use std::os::unix::fs::MetadataExt;
    let m = file.metadata()?;
    if !m.is_file()
        || m.nlink() != 1
        || m.uid() != unsafe { libc::geteuid() }
        || m.mode() & 0o077 != 0
    {
        return Err(std::io::Error::other("private model required"));
    }
    Ok(format!(
        "{}:{}:{}:{}:{}:{}:{}",
        m.dev(),
        m.ino(),
        m.len(),
        m.mtime(),
        m.mtime_nsec(),
        m.ctime(),
        m.ctime_nsec()
    ))
}
impl LocalEngine {
    fn enter(self: &Arc<Self>, id: &str) -> Result<JobGuard, String> {
        let mut job = self.job.lock().unwrap_or_else(PoisonError::into_inner);
        if self.closed.load(Ordering::SeqCst) {
            return Err("removed".into());
        }
        if job.is_some() {
            return Err("busy".into());
        }
        let cancel = Arc::new(AtomicBool::new(false));
        *job = Some(Job {
            id: id.into(),
            cancel: cancel.clone(),
        });
        Ok(JobGuard {
            engine: self.clone(),
            cancel,
        })
    }
    pub fn stop_all(&self, timeout: std::time::Duration) -> bool {
        self.closed.store(true, Ordering::SeqCst);
        if let Some(job) = self
            .job
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .as_ref()
        {
            job.cancel.store(true, Ordering::SeqCst);
        }
        let start = std::time::Instant::now();
        while self.busy() && start.elapsed() < timeout {
            std::thread::sleep(Duration::from_millis(10));
        }
        !self.busy()
    }
    pub fn reopen(&self) {
        self.closed.store(false, Ordering::SeqCst);
    }
    pub fn busy(&self) -> bool {
        self.job
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .is_some()
    }
    pub fn cancel(&self, id: &str) {
        if let Some(job) = self
            .job
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .as_ref()
            .filter(|j| j.id == id)
        {
            job.cancel.store(true, Ordering::SeqCst);
        }
    }
    fn verified_model(&self, dir: &Path) -> bool {
        let Ok(mut file) = files::open(&dir.join(MODEL_FILE)) else {
            return false;
        };
        let Ok(before) = stamp(&file) else {
            return false;
        };
        if !file.metadata().is_ok_and(|m| m.len() == MODEL_BYTES) {
            return false;
        }
        let mut cached = self.verified.lock().unwrap_or_else(PoisonError::into_inner);
        if cached.as_ref() == Some(&before) {
            return true;
        }
        let Ok((hash, bytes)) = files::digest(&mut file, MODEL_BYTES) else {
            return false;
        };
        if bytes != MODEL_BYTES
            || hash != MODEL_SHA256
            || stamp(&file).ok().as_ref() != Some(&before)
        {
            *cached = None;
            return false;
        }
        *cached = Some(before);
        true
    }
    pub fn status(&self, data: &Path) -> Result<LocalStatus, String> {
        if self.closed.load(Ordering::SeqCst) {
            return Err("removed".into());
        }
        let dir = model_dir(data)?;
        let runtime = runtime_path().is_some();
        let model = files::open(&dir.join(MODEL_FILE)).is_ok();
        Ok(LocalStatus {
            runtime_present: runtime,
            model_present: model,
            ready: runtime && self.verified_model(&dir),
            busy: self.busy(),
            downloaded_bytes: self
                .download_path
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .as_ref()
                .and_then(|p| std::fs::metadata(p).ok())
                .map_or_else(
                    || self.downloaded.load(Ordering::SeqCst),
                    |m| m.len().min(MODEL_BYTES),
                ),
            model_bytes: MODEL_BYTES,
            model_name: "Qwen3.5 2B · Q4_K_M",
            model_source: "Qwen weights, quantized by Unsloth. Apache 2.0.",
        })
    }
    pub fn availability(&self, data: &Path) -> String {
        match self.status(data) {
            Ok(s) if s.ready => "available",
            Ok(s) if s.runtime_present => "model_not_ready",
            _ => "helper_unavailable",
        }
        .into()
    }
    pub fn install(self: &Arc<Self>, data: &Path) -> Result<LocalStatus, String> {
        if runtime_path().is_none() {
            return Err("helper_unavailable".into());
        }
        let guard = self.enter("install")?;
        let dir = model_dir(data)?;
        if self.verified_model(&dir) {
            return self.status(data);
        }
        let cpath = std::ffi::CString::new(dir.to_string_lossy().as_bytes())
            .map_err(|_| "storage_unavailable")?;
        let mut stats = std::mem::MaybeUninit::<libc::statvfs>::uninit();
        if unsafe { libc::statvfs(cpath.as_ptr(), stats.as_mut_ptr()) } != 0 {
            return Err("storage_unavailable".into());
        }
        let stats = unsafe { stats.assume_init() };
        if u64::from(stats.f_bavail).saturating_mul(stats.f_frsize)
            < MODEL_BYTES + 512 * 1024 * 1024
        {
            return Err("disk_full".into());
        }
        let work = dir.join(format!("download-{}", files::id()));
        files::private_dir(&work).map_err(|_| "storage_unavailable")?;
        let _scratch = Scratch(work.clone());
        let target = work.join(MODEL_FILE);
        let output = files::create(&target).map_err(|_| "storage_unavailable")?;
        *self
            .download_path
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = Some(target.clone());
        self.downloaded.store(0, Ordering::SeqCst);
        let args = vec![
            "-q".into(),
            "--fail".into(),
            "--silent".into(),
            "--show-error".into(),
            "--location".into(),
            "--max-redirs".into(),
            "5".into(),
            "--proto".into(),
            "=https".into(),
            "--proto-redir".into(),
            "=https".into(),
            "--connect-timeout".into(),
            "10".into(),
            "--max-time".into(),
            "900".into(),
            "--speed-limit".into(),
            "1024".into(),
            "--speed-time".into(),
            "30".into(),
            "--max-filesize".into(),
            MODEL_BYTES.to_string(),
            "--output".into(),
            "-".into(),
            MODEL_URL.into(),
        ];
        let response = worker::download(
            Path::new("/usr/bin/curl"),
            &args,
            &work,
            Duration::from_secs(905),
            &guard.cancel,
            output,
        )?;
        if let Some(stopped) = response.stopped {
            return Err(stopped.into());
        }
        if response.code != Some(0) || response.truncated {
            return Err("download_failed".into());
        }
        let mut file = files::open(&target).map_err(|_| "storage_unavailable")?;
        let (hash, total) =
            files::digest(&mut file, MODEL_BYTES).map_err(|_| "integrity_failed")?;
        if total != MODEL_BYTES || hash != MODEL_SHA256 {
            return Err("integrity_failed".into());
        }
        file.sync_all().map_err(|_| "storage_unavailable")?;
        self.downloaded.store(total, Ordering::SeqCst);
        let destination = dir.join(MODEL_FILE);
        if std::fs::symlink_metadata(&destination).is_ok() {
            files::rename_exclusive(&destination, &dir.join(format!("invalid-{}", files::id())))
                .map_err(|_| "storage_unavailable")?;
        }
        files::rename_exclusive(&target, &destination).map_err(|_| "storage_unavailable")?;
        drop(guard);
        self.status(data)
    }
    pub fn generate(
        self: &Arc<Self>,
        data: &Path,
        request: GenerateRequest,
        emit: &dyn Fn(StreamPayload),
    ) -> Result<(), String> {
        super::engine::validate(&request)?;
        let result = self.generate_value(data, &request);
        match result {
            Ok(value) => emit(StreamPayload::done(&request.id, value)),
            Err(code) => emit(StreamPayload::error(&request.id, &code)),
        };
        Ok(())
    }
    pub fn generate_value(
        self: &Arc<Self>,
        data: &Path,
        request: &GenerateRequest,
    ) -> Result<serde_json::Value, String> {
        super::engine::validate(request)?;
        let guard = self.enter(&request.id)?;
        let dir = model_dir(data)?;
        if !self.verified_model(&dir) {
            return Err("assets_unavailable".into());
        }
        let runtime = runtime_path().ok_or("internal")?;
        let work = dir.join(format!("request-{}", files::id()));
        files::private_dir(&work).map_err(|_| "internal")?;
        let _scratch = Scratch(work.clone());
        let prompt = format_prompt(request)?;
        let schema = schema_for(request)?;
        for (name, bytes) in [
            ("prompt.txt", prompt.as_bytes()),
            ("schema.json", schema.as_bytes()),
        ] {
            files::create(&work.join(name))
                .and_then(|mut f| f.write_all(bytes))
                .map_err(|_| "internal")?;
        }
        let args = vec![
            "--model".into(),
            dir.join(MODEL_FILE).to_string_lossy().into_owned(),
            "--offline".into(),
            "--ctx-size".into(),
            "8192".into(),
            "--predict".into(),
            "600".into(),
            "--threads".into(),
            "4".into(),
            "--temp".into(),
            "0.2".into(),
            "--no-conversation".into(),
            "--simple-io".into(),
            "--no-display-prompt".into(),
            "--color".into(),
            "off".into(),
            "--no-perf".into(),
            "--no-warmup".into(),
            "--verbosity".into(),
            "0".into(),
            "--file".into(),
            work.join("prompt.txt").to_string_lossy().into_owned(),
            "--json-schema-file".into(),
            work.join("schema.json").to_string_lossy().into_owned(),
        ];
        let result = worker::run(
            &runtime,
            &args,
            &work,
            Duration::from_secs(90),
            &guard.cancel,
        )?;
        if let Some(stopped) = result.stopped {
            return Err(stopped.into());
        }
        if result.code != Some(0) || result.truncated {
            return Err("internal".into());
        }
        parse_output(&result.stdout)
    }
}
fn schema_for(request: &GenerateRequest) -> Result<String, String> {
    if request.task == super::Task::Checkup {
        return Ok(r#"{"type":"object","additionalProperties":false,"required":["summary"],"properties":{"summary":{"type":"string","maxLength":500}}}"#.into());
    }
    let mut schema: serde_json::Value =
        serde_json::from_str(super::schemas::for_task(request.task)).map_err(|_| "internal")?;
    if request.task == super::Task::Explain {
        let input: serde_json::Value =
            serde_json::from_str(&request.prompt).map_err(|_| "invalid_input")?;
        let id = input
            .get("ruleId")
            .and_then(serde_json::Value::as_str)
            .filter(|id| crate::journal::rule_id_ok(id))
            .ok_or("invalid_input")?;
        if let Some(property) = schema
            .get_mut("properties")
            .and_then(|v| v.get_mut("ruleId"))
        {
            *property = serde_json::json!({"type":"string","const":id});
        }
    }
    serde_json::to_string(&schema).map_err(|_| "internal".into())
}
/// Qwen3.5's pinned text-only template, with thinking disabled. Special role tokens cannot arrive from a prompt.
fn format_prompt(request: &GenerateRequest) -> Result<String, String> {
    if request.instructions.contains("<|") || request.prompt.contains("<|") {
        return Err("invalid_input".into());
    }
    Ok(format!(
        "<|im_start|>system\n{}<|im_end|>\n<|im_start|>user\n{}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n",
        request.instructions, request.prompt
    ))
}
fn parse_output(text: &str) -> Result<serde_json::Value, String> {
    let value: serde_json::Value = serde_json::from_str(
        text.trim()
            .strip_suffix("[end of text]")
            .unwrap_or(text.trim())
            .trim(),
    )
    .map_err(|_| "decoding")?;
    if !value.is_object() {
        return Err("decoding".into());
    }
    Ok(value)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn incomplete_or_missing_json_is_refused() {
        assert!(parse_output("banner only").is_err());
        assert!(parse_output("{} {}").is_err());
        assert!(parse_output("banner {}").is_err());
        assert!(parse_output("[]").is_err());
        assert!(parse_output("{} [end of text]").is_ok());
        assert!(parse_output("{\"answer\":").is_err());
        assert_eq!(
            parse_output("{\"answer\":\"hello\"}").unwrap()["answer"],
            "hello"
        );
    }
    #[test]
    fn an_old_cancel_cannot_stop_another_request() {
        let e = Arc::new(LocalEngine::default());
        let guard = e.enter("current").unwrap();
        e.cancel("old");
        assert!(!guard.cancel.load(Ordering::SeqCst));
        e.cancel("current");
        assert!(guard.cancel.load(Ordering::SeqCst));
    }
    #[test]
    fn removal_blocks_late_generation_and_downloads() {
        let engine = Arc::new(LocalEngine::default());
        let guard = engine.enter("request").unwrap();
        assert!(!engine.stop_all(Duration::ZERO));
        assert!(guard.cancel.load(Ordering::SeqCst));
        drop(guard);
        assert!(engine.stop_all(Duration::ZERO));
        assert!(engine.enter("late").is_err());
        engine.reopen();
        assert!(engine.enter("again").is_ok());
    }
    #[test]
    fn weights_are_pinned_and_never_a_webview_url() {
        assert!(MODEL_URL.contains("/resolve/f6d5376be1edb4d416d56da11e5397a961aca8ae/"));
        assert_eq!(MODEL_SHA256.len(), 64);
        assert_eq!(MODEL_BYTES, 1_280_835_840);
    }
}
