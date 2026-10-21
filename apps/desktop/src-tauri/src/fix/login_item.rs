//! 025: the one AppleScript statement the fix engine writes, sent to osascript over stdin at user level.
//! tests/fix_no_shell.rs keeps this the only module that names it.

use super::FixError;
use super::inputs::check_slot;

const PREFIX: &str = "tell application \"System Events\" to delete login item \"";
const SUFFIX: &str = "\"";

pub const NAME_MAX: usize = 64;

/// `^[A-Za-z0-9 ._-]{1,64}$`: no quote, no backslash, no line break, ASCII only.
pub fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.chars().count() <= NAME_MAX
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '.' | '_' | '-'))
}

/// The name from Rust's own listing, when it passes `valid_name` and appears there exactly once.
pub fn bind_name(chosen: &str, names: &[String]) -> Result<String, FixError> {
    check_slot(chosen).map_err(|_| FixError::InvalidChoice)?;
    let mut matches = names.iter().filter(|n| n.as_str() == chosen);
    let (Some(name), None) = (matches.next(), matches.next()) else {
        return Err(FixError::InvalidChoice);
    };
    if !valid_name(name) {
        return Err(FixError::InvalidChoice);
    }
    Ok(name.clone())
}

/// The body of an AppleScript string literal for `text`, or `None` for anything outside printable ASCII.
pub fn quote(text: &str) -> Option<String> {
    if text.is_empty() || !text.chars().all(|c| matches!(c, ' '..='~')) {
        return None;
    }
    Some(text.replace('\\', r"\\").replace('"', "\\\""))
}

/// The whole script for one name: one line, one statement.
pub fn delete_script(name: &str) -> Option<String> {
    quote(name).map(|body| format!("{PREFIX}{body}{SUFFIX}"))
}

/// The script as the plan shows it before a name is bound.
pub fn placeholder_script() -> String {
    format!("{PREFIX}<name>{SUFFIX}")
}

/// A plan line: the program, then what goes to its stdin.
pub fn with_stdin(argv: &str, script: &str) -> String {
    format!("{argv}, stdin: {script}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::process::Stdio;

    /// Where the string literal that starts at `body` ends, honouring backslash escapes.
    fn literal_end(body: &str) -> Option<usize> {
        let mut escaped = false;
        for (i, c) in body.char_indices() {
            match (escaped, c) {
                (true, _) => escaped = false,
                (false, '\\') => escaped = true,
                (false, '"') => return Some(i),
                _ => {}
            }
        }
        None
    }

    /// True when the script is the prefix, one literal, and the closing quote as its last character.
    fn one_statement(script: &str) -> bool {
        let Some(body) = script.strip_prefix(PREFIX) else {
            return false;
        };
        !script.contains(['\n', '\r']) && literal_end(body) == Some(body.len() - 1)
    }

    /// osascript's answer, one line per literal, to `return "<q1>" & linefeed & ...` read from stdin.
    fn round_trip(quoted: &[String]) -> Vec<String> {
        let source = quoted
            .iter()
            .map(|q| format!("\"{q}\""))
            .collect::<Vec<_>>()
            .join(" & linefeed & ");
        let mut child = crate::fix::privileged::clean_command("/usr/bin/osascript", &[])
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(format!("return {source}").as_bytes())
            .unwrap();
        let out = child.wait_with_output().unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        let text = String::from_utf8_lossy(&out.stdout).into_owned();
        let text = text.strip_suffix('\n').unwrap_or(&text);
        text.split(['\n', '\r']).map(str::to_owned).collect()
    }

    const ESCAPED: [&str; 8] = [
        "Slack",
        "say \"hi\"",
        "back\\slash",
        "trailing\\",
        "\\\"",
        "\" & \"INJECTED\" & \"",
        "end\" -- a comment",
        "tab-free ~ `x` 'y'",
    ];

    const REFUSED: [&str; 9] = [
        "",
        "two\nlines",
        "carriage\rreturn",
        "nul\0byte",
        "tab\there",
        "curly \u{201c}quote\u{201d}",
        "fullwidth \u{ff02}quote",
        "no\u{a0}break",
        "Caf\u{e9}",
    ];

    #[test]
    fn quoting_round_trips_through_osascript_and_keeps_one_statement() {
        // One spawn for every literal, so this test barely widens other tests' child-process windows.
        let quoted: Vec<String> = ESCAPED.iter().map(|t| quote(t).unwrap()).collect();
        assert_eq!(round_trip(&quoted), ESCAPED);
        for text in ESCAPED {
            let script = delete_script(text).unwrap();
            assert!(one_statement(&script), "{script}");
        }
    }

    #[test]
    fn line_breaks_nul_and_lookalikes_are_refused_before_quoting() {
        for text in REFUSED {
            assert_eq!(quote(text), None, "{text:?}");
            assert_eq!(delete_script(text), None, "{text:?}");
            assert!(!valid_name(text), "{text:?}");
        }
    }

    #[test]
    fn only_a_valid_name_that_appears_once_binds() {
        let names: Vec<String> = [
            "Slack",
            "Docker",
            "Docker",
            "Raycast \"Pro\"",
            "Café",
            "a,b",
        ]
        .iter()
        .map(|s| (*s).to_owned())
        .collect();
        assert_eq!(bind_name("Slack", &names), Ok("Slack".into()));
        assert_eq!(
            bind_name("Docker", &names),
            Err(FixError::InvalidChoice),
            "two of them"
        );
        assert_eq!(
            bind_name("Raycast \"Pro\"", &names),
            Err(FixError::InvalidChoice)
        );
        assert_eq!(bind_name("Café", &names), Err(FixError::InvalidChoice));
        assert_eq!(bind_name("a,b", &names), Err(FixError::InvalidChoice));
        assert_eq!(
            bind_name("Zoom", &names),
            Err(FixError::InvalidChoice),
            "not listed"
        );
        assert_eq!(
            bind_name("slack", &names),
            Err(FixError::InvalidChoice),
            "exact only"
        );
        assert_eq!(bind_name("", &names), Err(FixError::InvalidChoice));
        let long = "a".repeat(65);
        assert_eq!(
            bind_name(&long, std::slice::from_ref(&long)),
            Err(FixError::InvalidChoice)
        );
        for text in ESCAPED.iter().chain(REFUSED.iter()) {
            let listed = vec![(*text).to_owned()];
            if bind_name(text, &listed).is_ok() {
                assert!(valid_name(text) && one_statement(&delete_script(text).unwrap()));
            }
        }
    }

    #[test]
    fn the_script_is_the_one_statement_with_the_name_inside() {
        assert_eq!(
            delete_script("Slack").unwrap(),
            "tell application \"System Events\" to delete login item \"Slack\""
        );
        assert_eq!(
            placeholder_script(),
            "tell application \"System Events\" to delete login item \"<name>\""
        );
        assert!(!PREFIX.contains("shell") && !PREFIX.contains("administrator"));
        assert_eq!(
            with_stdin("/usr/bin/osascript", "x"),
            "/usr/bin/osascript, stdin: x"
        );
    }
}
