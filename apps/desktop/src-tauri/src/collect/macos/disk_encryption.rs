//! FileVault state from `fdesetup status`.

use std::sync::atomic::AtomicBool;

use super::{check_exit, run};
use crate::collect::{Fail, to_section};
use crate::exec::Bin;
use crate::state::{DiskEncryption, DiskEncryptionMethod, Section};

/// true for "FileVault is On.", false for "FileVault is Off.".
pub fn parse_fdesetup(text: &str) -> Result<bool, Fail> {
    let mut state = None;
    for line in text.lines() {
        let line = line.trim();
        let parsed = if line == "FileVault is On" || line == "FileVault is On." {
            Some(true)
        } else if line == "FileVault is Off" || line == "FileVault is Off." {
            Some(false)
        } else {
            None
        };
        if let Some(parsed) = parsed {
            if state.replace(parsed).is_some() {
                return Err(Fail::parse("fdesetup"));
            }
        }
    }
    state.ok_or_else(|| Fail::parse("fdesetup"))
}

/// These compatibility fields mirror FileVault state, not hardware volume encryption or
/// completion of background conversion. `fdesetup` can report FileVault On during conversion.
fn from_status(on: bool) -> DiskEncryption {
    let method = if on {
        DiskEncryptionMethod::Filevault
    } else {
        DiskEncryptionMethod::None
    };
    DiskEncryption {
        system_volume_encrypted: on,
        method,
    }
}

fn inner(cancel: &AtomicBool) -> Result<DiskEncryption, Fail> {
    let out = run(Bin::Fdesetup, &["status"], cancel)?;
    check_exit(&out, Bin::Fdesetup)?;
    Ok(from_status(parse_fdesetup(&out.stdout)?))
}

pub fn collect(cancel: &AtomicBool) -> Section<DiskEncryption> {
    to_section(inner(cancel))
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn parses_captured_off() {
        let text = include_str!("../../../tests/fixtures/fdesetup.txt");
        assert!(!parse_fdesetup(text).unwrap());
    }

    #[test]
    fn parses_exact_states_and_background_encryption() {
        assert!(parse_fdesetup("FileVault is On.\n").unwrap());
        assert!(parse_fdesetup("FileVault is On\n").unwrap());
        assert!(parse_fdesetup("FileVault is On.\nEncryption in progress: 40%\n").unwrap());
        assert!(
            !parse_fdesetup(
                "FileVault is Off.\nDeferred enablement appears to be active for user 'x'.\n"
            )
            .unwrap()
        );
    }

    #[test]
    fn legacy_fields_encode_filevault_state() {
        assert_eq!(from_status(false).method, DiskEncryptionMethod::None);
        assert!(!from_status(false).system_volume_encrypted);
        assert_eq!(from_status(true).method, DiskEncryptionMethod::Filevault);
    }

    #[test]
    fn rejects_unknown_output() {
        for output in [
            "",
            "FileVault is On, status pending.\n",
            "Encryption in progress: 40%\n",
            "Decryption in progress: 40%\n",
        ] {
            assert_eq!(
                parse_fdesetup(output).unwrap_err().detail.as_deref(),
                Some("parser: fdesetup"),
                "{output:?}"
            );
        }
    }

    #[test]
    fn rejects_duplicate_or_conflicting_status_lines() {
        for output in [
            "FileVault is On.\nFileVault is On.\n",
            "FileVault is On.\nFileVault is Off.\n",
        ] {
            assert_eq!(
                parse_fdesetup(output).unwrap_err().detail.as_deref(),
                Some("parser: fdesetup"),
                "{output:?}"
            );
        }
    }
}
