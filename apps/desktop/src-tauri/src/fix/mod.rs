//! In-app fix engine. The webview picks a catalog row; Rust binds every argument from its own listings.

pub mod account_policy;
pub mod admin;
pub mod admin_authorization;
#[cfg(any(test, feature = "admin-osascript"))]
pub mod admin_osascript;
pub mod batch;
pub mod catalog;
pub mod inputs;
pub mod login_item;
pub mod plan;
pub mod privileged;
pub mod pty;
pub mod quarantine;
pub mod reveal;
pub mod run;

#[cfg(test)]
mod tests_account_policy;
#[cfg(test)]
mod tests_admin;
#[cfg(test)]
mod tests_batch;
#[cfg(test)]
mod tests_inputs;
#[cfg(test)]
mod tests_orphan;
#[cfg(test)]
mod tests_plan;
#[cfg(test)]
mod tests_privileged;
#[cfg(test)]
mod tests_pty;

use serde::{Deserialize, Serialize, Serializer};

use crate::fix::admin_authorization::Exit;
use crate::journal::ExitWord;

/// The wire keeps only the exit's word; the journal also keeps the code or signal number.
pub(crate) fn exit_word<S: Serializer>(exit: &Option<Exit>, s: S) -> Result<S::Ok, S::Error> {
    exit.map(ExitWord::from).serialize(s)
}

/// Every error the fix surface can report. Serialised as the snake_case string the frontend matches.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FixError {
    NotInCatalog,
    InvalidChoice,
    InvalidInput,
    PlanExpired,
    Busy,
    PreconditionChanged,
    Cancelled,
    WrongPassword,
    CommandFailed,
    Timeout,
}

impl FixError {
    pub fn as_str(self) -> &'static str {
        match self {
            FixError::NotInCatalog => "not_in_catalog",
            FixError::InvalidChoice => "invalid_choice",
            FixError::InvalidInput => "invalid_input",
            FixError::PlanExpired => "plan_expired",
            FixError::Busy => "busy",
            FixError::PreconditionChanged => "precondition_changed",
            FixError::Cancelled => "cancelled",
            FixError::WrongPassword => "wrong_password",
            FixError::CommandFailed => "command_failed",
            FixError::Timeout => "timeout",
        }
    }
}

impl From<FixError> for String {
    fn from(err: FixError) -> String {
        err.as_str().to_owned()
    }
}

/// The wire shape of what the webview chose. Paths and names are candidates only; Rust re-lists and matches.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FixChoice {
    None,
    Share {
        path: String,
    },
    SshKey {
        path: String,
    },
    Plist {
        path: String,
    },
    File {
        path: String,
    },
    /// 025: a login item name, bound only when Rust's own listing has it exactly once.
    LoginItem {
        name: String,
    },
    /// 017 undo: no payload. Only `fix_preview` serves it, through `revert_spec_for`.
    Revert,
}

impl FixChoice {
    pub fn path(&self) -> Option<&str> {
        match self {
            FixChoice::None | FixChoice::LoginItem { .. } | FixChoice::Revert => None,
            FixChoice::Share { path }
            | FixChoice::SshKey { path }
            | FixChoice::Plist { path }
            | FixChoice::File { path } => Some(path),
        }
    }
}

/// Result of a run. Pre-run errors never reach this shape; they reject the invoke instead.
/// `exit` is the admin engine's reaped exit, on a failed admin step only; the webview gets its
/// word and ignores it, and the journal keeps the word with the code or signal number.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum FixOutcome {
    Ok {
        ok: bool,
    },
    Failed {
        ok: bool,
        error: FixError,
        step: Option<usize>,
        #[serde(skip_serializing_if = "Option::is_none", serialize_with = "exit_word")]
        exit: Option<Exit>,
    },
}

impl FixOutcome {
    pub fn ok() -> Self {
        FixOutcome::Ok { ok: true }
    }

    pub fn failed(error: FixError, step: Option<usize>) -> Self {
        FixOutcome::Failed {
            ok: false,
            error,
            step,
            exit: None,
        }
    }

    pub fn failed_with_exit(error: FixError, step: Option<usize>, exit: Exit) -> Self {
        FixOutcome::Failed {
            ok: false,
            error,
            step,
            exit: Some(exit),
        }
    }

    /// The error, the step and the exit of a failed run; `None` for an ok one.
    pub fn failure(&self) -> Option<(FixError, Option<usize>, Option<Exit>)> {
        match self {
            FixOutcome::Ok { .. } => None,
            FixOutcome::Failed {
                error, step, exit, ..
            } => Some((*error, *step, *exit)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn choice_wire_shape_round_trips() {
        let json = serde_json::json!({ "kind": "share", "path": "/Users/alice/Public" });
        let choice: FixChoice = serde_json::from_value(json.clone()).unwrap();
        assert_eq!(
            choice,
            FixChoice::Share {
                path: "/Users/alice/Public".into()
            }
        );
        assert_eq!(serde_json::to_value(&choice).unwrap(), json);
        let none: FixChoice =
            serde_json::from_value(serde_json::json!({ "kind": "none" })).unwrap();
        assert_eq!(none, FixChoice::None);
        let login = serde_json::json!({ "kind": "login_item", "name": "Slack" });
        let choice: FixChoice = serde_json::from_value(login.clone()).unwrap();
        assert_eq!(
            choice,
            FixChoice::LoginItem {
                name: "Slack".into()
            }
        );
        assert_eq!(serde_json::to_value(&choice).unwrap(), login);
        assert_eq!(choice.path(), None);
        assert!(
            serde_json::from_value::<FixChoice>(
                serde_json::json!({ "kind": "login_item", "path": "Slack" })
            )
            .is_err()
        );
        let revert: FixChoice =
            serde_json::from_value(serde_json::json!({ "kind": "revert" })).unwrap();
        assert_eq!(revert, FixChoice::Revert);
        assert_eq!(
            serde_json::to_value(&revert).unwrap(),
            serde_json::json!({ "kind": "revert" })
        );
        assert_eq!(revert.path(), None);
        let plist =
            serde_json::json!({ "kind": "plist", "path": "/Library/LaunchDaemons/com.old.plist" });
        let choice: FixChoice = serde_json::from_value(plist.clone()).unwrap();
        assert_eq!(serde_json::to_value(&choice).unwrap(), plist);
        assert!(
            serde_json::from_value::<FixChoice>(serde_json::json!({ "kind": "all_ssh_keys" }))
                .is_err()
        );
    }

    #[test]
    fn outcome_and_error_serialise_to_the_contract() {
        assert_eq!(
            serde_json::to_value(FixOutcome::ok()).unwrap(),
            serde_json::json!({ "ok": true })
        );
        assert_eq!(
            serde_json::to_value(FixOutcome::failed(FixError::CommandFailed, Some(1))).unwrap(),
            serde_json::json!({ "ok": false, "error": "command_failed", "step": 1 })
        );
        assert_eq!(String::from(FixError::WrongPassword), "wrong_password");
    }
}
