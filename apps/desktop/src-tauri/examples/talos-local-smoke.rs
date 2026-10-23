//! Opt-in local inference QA. Uses throwaway app data and synthetic core prompts.
//! cargo run --example talos-local-smoke -- --run /path/to/model.gguf /path/to/requests.json
use std::sync::Arc;
use talos_desktop_lib::ai::{GenerateRequest, local};
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    if !(3..=4).contains(&args.len()) || args.first().map(String::as_str) != Some("--run") {
        return Err(
            "usage: talos-local-smoke --run /path/to/model.gguf /path/to/requests.json [qwen_4b]"
                .into(),
        );
    }
    let weights = std::path::PathBuf::from(args.get(1).ok_or("missing model")?);
    let model = match args.get(3).map(String::as_str) {
        None => local::Model::Qwen2b,
        Some("qwen_4b") => local::Model::Qwen4b,
        _ => return Err("unknown model".into()),
    };
    let requests: Vec<GenerateRequest> =
        serde_json::from_slice(&std::fs::read(args.get(2).ok_or("missing requests")?)?)?;
    let scratch = std::env::temp_dir().canonicalize()?.join(format!(
        "talos-local-smoke-{}",
        talos_desktop_lib::protection::files::id()
    ));
    std::fs::create_dir(&scratch)?;
    let result = (|| -> Result<(), Box<dyn std::error::Error>> {
        let dir = local::model_dir(&scratch)?;
        std::fs::copy(weights, dir.join(model.file()))?;
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(
            dir.join(model.file()),
            std::fs::Permissions::from_mode(0o600),
        )?;
        let engine = Arc::new(local::LocalEngine::default());
        engine.select(&scratch, model)?;
        if engine.availability(&scratch) != "available" {
            return Err("local runtime or model is unavailable".into());
        }
        let mut rows = Vec::new();
        for request in requests {
            let started = std::time::Instant::now();
            let value = engine.generate_value(&scratch, &request);
            rows.push(serde_json::json!({"id":request.id,"task":request.task,"milliseconds":started.elapsed().as_millis(),"result":value}));
        }
        println!("{}", serde_json::to_string_pretty(&rows)?);
        Ok(())
    })();
    std::fs::remove_dir_all(scratch)?;
    result
}
