//! Pinned offline GGUF runtime. Weights are opt-in; prompts go through private files, never argv.
use super::{GenerateRequest, StreamPayload};
use crate::protection::{files, worker};
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

pub const MODEL_BYTES: u64 = 1_280_835_840;
pub const MODEL_SHA256: &str = "aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223";
pub const MODEL_FILE: &str = "qwen3.5-2b-q4-k-m.gguf";
pub const MODEL_URL: &str = "https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/resolve/f6d5376be1edb4d416d56da11e5397a961aca8ae/Qwen3.5-2B-Q4_K_M.gguf";
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Model {
    #[default]
    #[serde(rename = "qwen_2b")]
    Qwen2b,
    #[serde(rename = "qwen_4b")]
    Qwen4b,
}
struct Spec {
    bytes: u64,
    sha256: &'static str,
    file: &'static str,
    url: &'static str,
    name: &'static str,
}
impl Model {
    fn spec(self) -> Spec {
        match self {
            Self::Qwen2b => Spec {
                bytes: MODEL_BYTES,
                sha256: MODEL_SHA256,
                file: MODEL_FILE,
                url: MODEL_URL,
                name: "Qwen3.5 2B · Q4_K_M",
            },
            Self::Qwen4b => Spec {
                bytes: 2_740_937_888,
                sha256: "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4",
                file: "qwen3.5-4b-q4-k-m.gguf",
                url: "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/Qwen3.5-4B-Q4_K_M.gguf",
                name: "Qwen3.5 4B · Q4_K_M",
            },
        }
    }
    pub fn file(self) -> &'static str {
        self.spec().file
    }
}
fn selected_model(dir: &Path) -> Result<Model, String> {
    use std::io::Read;
    match files::open(&dir.join("choice.json")) {
        Ok(file) => serde_json::from_reader(file.take(4096)).map_err(|_| "storage_invalid".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Model::default()),
        Err(_) => Err("storage_unavailable".into()),
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    pub id: Model,
    pub name: &'static str,
    pub bytes: u64,
    pub present: bool,
    pub ready: bool,
}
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
    pub selected_model: Model,
    pub models: Vec<ModelStatus>,
    pub activity: Option<&'static str>,
    pub installing_model: Option<Model>,
}
struct Job {
    id: String,
    cancel: Arc<AtomicBool>,
    model: Option<Model>,
}
#[derive(Default)]
pub struct LocalEngine {
    closed: AtomicBool,
    job: Mutex<Option<Job>>,
    verified: Mutex<std::collections::HashMap<Model, String>>,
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
            model: None,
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
    fn verified_model(&self, dir: &Path, model: Model) -> bool {
        let spec = model.spec();
        let Ok(mut file) = files::open(&dir.join(spec.file)) else {
            return false;
        };
        let Ok(before) = stamp(&file) else {
            return false;
        };
        if !file.metadata().is_ok_and(|m| m.len() == spec.bytes) {
            return false;
        }
        let mut cached = self.verified.lock().unwrap_or_else(PoisonError::into_inner);
        if cached.get(&model) == Some(&before) {
            return true;
        }
        let Ok((hash, bytes)) = files::digest(&mut file, spec.bytes) else {
            return false;
        };
        if bytes != spec.bytes || hash != spec.sha256 || stamp(&file).ok().as_ref() != Some(&before)
        {
            cached.remove(&model);
            return false;
        }
        cached.insert(model, before);
        true
    }
    pub fn status(&self, data: &Path) -> Result<LocalStatus, String> {
        if self.closed.load(Ordering::SeqCst) {
            return Err("removed".into());
        }
        let dir = model_dir(data)?;
        let runtime = runtime_path().is_some();
        let selected_model = selected_model(&dir)?;
        let spec = selected_model.spec();
        let model = files::open(&dir.join(spec.file)).is_ok();
        let (activity, installing_model) = self
            .job
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .as_ref()
            .map_or((None, None), |job| {
                (
                    Some(if job.id == "install" {
                        "download"
                    } else if job.id == "select" {
                        "select"
                    } else {
                        "answer"
                    }),
                    job.model,
                )
            });
        let models = [Model::Qwen2b, Model::Qwen4b]
            .into_iter()
            .map(|id| {
                let spec = id.spec();
                ModelStatus {
                    id,
                    name: spec.name,
                    bytes: spec.bytes,
                    present: files::open(&dir.join(spec.file)).is_ok(),
                    ready: runtime && self.verified_model(&dir, id),
                }
            })
            .collect();
        Ok(LocalStatus {
            runtime_present: runtime,
            model_present: model,
            ready: runtime && self.verified_model(&dir, selected_model),
            busy: self.busy(),
            downloaded_bytes: self
                .download_path
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .as_ref()
                .and_then(|p| std::fs::metadata(p).ok())
                .map_or_else(
                    || self.downloaded.load(Ordering::SeqCst),
                    |m| {
                        m.len()
                            .min(installing_model.unwrap_or(selected_model).spec().bytes)
                    },
                ),
            model_bytes: spec.bytes,
            model_name: spec.name,
            model_source: "Qwen weights, quantized by Unsloth. Apache 2.0.",
            selected_model,
            models,
            activity,
            installing_model,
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
    pub fn select(self: &Arc<Self>, data: &Path, model: Model) -> Result<LocalStatus, String> {
        let guard = self.enter("select")?;
        let dir = model_dir(data)?;
        if !self.verified_model(&dir, model) {
            return Err("assets_unavailable".into());
        }
        crate::report_store::write_private(
            &dir.join("choice.json"),
            &serde_json::to_vec(&model).map_err(|_| "internal")?,
        )
        .map_err(|_| "storage_unavailable")?;
        drop(guard);
        self.status(data)
    }
    pub fn install(self: &Arc<Self>, data: &Path, model: Model) -> Result<LocalStatus, String> {
        if runtime_path().is_none() {
            return Err("helper_unavailable".into());
        }
        let guard = self.enter("install")?;
        if let Some(job) = self
            .job
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .as_mut()
        {
            job.model = Some(model);
        }
        let spec = model.spec();
        let dir = model_dir(data)?;
        if self.verified_model(&dir, model) {
            drop(guard);
            return self.status(data);
        }
        let cpath = std::ffi::CString::new(dir.to_string_lossy().as_bytes())
            .map_err(|_| "storage_unavailable")?;
        let mut stats = std::mem::MaybeUninit::<libc::statvfs>::uninit();
        if unsafe { libc::statvfs(cpath.as_ptr(), stats.as_mut_ptr()) } != 0 {
            return Err("storage_unavailable".into());
        }
        let stats = unsafe { stats.assume_init() };
        if u64::from(stats.f_bavail).saturating_mul(stats.f_frsize) < spec.bytes + 512 * 1024 * 1024
        {
            return Err("disk_full".into());
        }
        let work = dir.join(format!("download-{}", files::id()));
        files::private_dir(&work).map_err(|_| "storage_unavailable")?;
        let _scratch = Scratch(work.clone());
        let target = work.join(spec.file);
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
            spec.bytes.to_string(),
            "--output".into(),
            "-".into(),
            spec.url.into(),
        ];
        let response = worker::download(
            Path::new("/usr/bin/curl"),
            &args,
            &work,
            Duration::from_secs(905),
            &guard.cancel,
            output,
            spec.bytes,
        )?;
        if let Some(stopped) = response.stopped {
            return Err(stopped.into());
        }
        if response.code != Some(0) || response.truncated {
            return Err("download_failed".into());
        }
        let mut file = files::open(&target).map_err(|_| "storage_unavailable")?;
        let (hash, total) = files::digest(&mut file, spec.bytes).map_err(|_| "integrity_failed")?;
        if total != spec.bytes || hash != spec.sha256 {
            return Err("integrity_failed".into());
        }
        file.sync_all().map_err(|_| "storage_unavailable")?;
        self.downloaded.store(total, Ordering::SeqCst);
        let destination = dir.join(spec.file);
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
        let model = selected_model(&dir)?;
        if !self.verified_model(&dir, model) {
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
            dir.join(model.spec().file).to_string_lossy().into_owned(),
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
        let spec = Model::Qwen4b.spec();
        assert_eq!(spec.bytes, 2_740_937_888);
        assert_eq!(spec.sha256.len(), 64);
        assert!(
            spec.url
                .contains("/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/")
        );
        assert!(serde_json::from_str::<Model>(r#""https://example.com/model.gguf""#).is_err());
    }
    #[test]
    fn missing_or_corrupt_choices_never_select_a_different_model() {
        let dir = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("talos-model-choice-{}", files::id()));
        files::private_dir(&dir).unwrap();
        assert_eq!(selected_model(&dir).unwrap(), Model::Qwen2b);
        std::fs::write(dir.join("choice.json"), r#""unknown""#).unwrap();
        assert_eq!(selected_model(&dir).unwrap_err(), "storage_invalid");
        let e = Arc::new(LocalEngine::default());
        assert!(e.select(&dir, Model::Qwen4b).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
