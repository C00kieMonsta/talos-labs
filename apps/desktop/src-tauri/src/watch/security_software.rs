//! A heuristic start-up alert must not disable verified malware protection.
//! This guard does not suppress a scanner's file-signature detections.
use crate::exec::{self, Bin, Output};
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::time::Duration;

const MALWAREBYTES_REQUIREMENT: &str = "anchor apple generic and certificate leaf[subject.OU] = \"GVZRY6KDKR\" and (identifier \"com.malwarebytes.mbam.frontend.agent\" or identifier \"com.malwarebytes.mbam.settings.daemon\" or identifier \"com.malwarebytes.mbam.rtprotection.daemon\")";

fn product_with(program: &str, verify: impl FnOnce(&Path) -> bool) -> Option<&'static str> {
    // A name only limits verification work. Trust comes from the fixed code requirement.
    if !matches!(
        Path::new(program).file_name()?.to_str()?,
        "FrontendAgent" | "SettingsDaemon" | "RTProtectionDaemon"
    ) {
        return None;
    }
    let home = dirs::home_dir()?;
    let path = super::signals::codesign_candidate(program, &home)?;
    verify(&path).then_some("Malwarebytes")
}
pub fn product(program: &str) -> Option<&'static str> {
    product_with(program, |path| {
        let requirement = format!("-R={MALWAREBYTES_REQUIREMENT}");
        exec::run(
            Bin::Codesign,
            &[
                "--verify",
                "--strict",
                &requirement,
                "--",
                &path.to_string_lossy(),
            ],
            Duration::from_secs(5),
            &AtomicBool::new(false),
        )
        .is_ok_and(|out: Output| out.success())
    })
}
pub fn protects_plist(path: &Path) -> bool {
    use std::io::Read;
    let Ok(file) = crate::protection::files::open(path) else {
        return false;
    };
    let mut bytes = Vec::new();
    if file.take(512 * 1024).read_to_end(&mut bytes).is_err() {
        return false;
    }
    crate::collect::macos::persistence::parse_launch_plist(&bytes)
        .and_then(|p| p.program)
        .is_some_and(|program| product(&program).is_some())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "read-only check of an installed Malwarebytes component"]
    fn installed_malwarebytes_cannot_be_bound_to_a_stop_plan() {
        let path = Path::new("/Library/LaunchAgents/com.malwarebytes.mbam.frontend.agent.plist");
        assert!(protects_plist(path));
        let choice = crate::fix::FixChoice::Plist {
            path: path.to_string_lossy().into_owned(),
        };
        assert!(matches!(
            crate::fix::run::preview_watch("watch.stop_user_agent", &choice, &Default::default()),
            Err(crate::fix::FixError::InvalidChoice)
        ));
    }
    #[test]
    fn an_unverified_name_never_establishes_trust() {
        assert!(product_with("/nonexistent/FrontendAgent", |_| true).is_none());
        assert!(MALWAREBYTES_REQUIREMENT.contains("anchor apple generic"));
        assert!(MALWAREBYTES_REQUIREMENT.contains("GVZRY6KDKR"));
        assert!(
            MALWAREBYTES_REQUIREMENT
                .contains("identifier \"com.malwarebytes.mbam.frontend.agent\"")
        );
    }
    #[test]
    fn only_a_successful_requirement_check_marks_a_component() {
        let dir = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("talos-security-{}", crate::protection::files::id()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("FrontendAgent");
        std::fs::write(&path, b"not a signed program").unwrap();
        let text = path.to_str().unwrap();
        assert_eq!(product_with(text, |_| true), Some("Malwarebytes"));
        assert_eq!(product_with(text, |_| false), None);
        assert_eq!(product(text), None);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
