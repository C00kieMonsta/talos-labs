//! TL-MAC-017: Rust reads the Mac's account password rules, adds or takes out its one entry, and
//! holds the XML the admin launch writes on the tool's stdin. Nothing here writes a file, and the
//! webview sends no policy text: the only variable in the entry is a `u8`.

use std::sync::{Arc, LazyLock};

use plist::{Dictionary, Value};
use regex::Regex;
use serde::Serialize;
use sha2::{Digest, Sha256};

use super::FixError;

/// New passwords need this many characters; the rule passes at `CIS_MIN_PASSWORD_LENGTH`, also 15.
pub const MIN_LENGTH: u8 = 15;
/// The one entry Talos Labs adds and the only one its undo takes out.
pub const IDENTIFIER: &str = "com.taloslabs.minimumlength";
/// Apple's stock entry, which the add keeps and `kept` does not count.
pub const APPLE_DEFAULT: &str = "com.apple.defaultpasswordpolicy";
/// pwpolicy's first stdout line before the plist.
pub const PREAMBLE: &str = "Getting global account policies";
/// The read, on the node the write goes to.
pub const CAPTURE: [&str; 4] = [
    "/usr/bin/pwpolicy",
    "-n",
    "/Local/Default",
    "-getaccountpolicies",
];
/// A capture larger than this is refused.
pub const MAX_CAPTURE: usize = 64 * 1024;
/// The document fits the launch's 64 KiB send buffer with room to spare.
pub const MAX_DOCUMENT: usize = 32 * 1024;
const MAX_ENTRIES: usize = 32;
const MAX_IDENTIFIER: usize = 128;
pub const CONTENT: &str = "policyCategoryPasswordContent";
/// The three categories `man pwpolicy` names.
pub const CATEGORIES: [&str; 3] = [
    "policyCategoryAuthentication",
    "policyCategoryPasswordChange",
    CONTENT,
];

/// Whether the plan adds the app's entry or takes it out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Direction {
    Add,
    Remove,
}

/// The one entry Talos Labs adds; its only variable is the number.
pub fn entry(min: u8) -> Value {
    let mut parameters = Dictionary::new();
    parameters.insert(
        "minimumLength".into(),
        Value::Integer(u64::from(min).into()),
    );
    let mut description = Dictionary::new();
    description.insert(
        "en".into(),
        format!("Enter a password that is {min} characters or more.").into(),
    );
    let mut entry = Dictionary::new();
    entry.insert(
        "policyContent".into(),
        format!("policyAttributePassword matches '.{{{min},}}+'").into(),
    );
    entry.insert(
        "policyContentDescription".into(),
        Value::Dictionary(description),
    );
    entry.insert("policyIdentifier".into(), IDENTIFIER.into());
    entry.insert("policyParameters".into(), Value::Dictionary(parameters));
    Value::Dictionary(entry)
}

/// One run of the read: pwpolicy's exit status and stdout.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Capture {
    pub status: Option<i32>,
    pub stdout: String,
}

impl Capture {
    fn failed() -> Self {
        Capture {
            status: None,
            stdout: String::new(),
        }
    }
}

const REFUSED: FixError = FixError::PreconditionChanged;

/// The rules as a dictionary, or `precondition_changed` for anything outside the known shape.
pub fn parse(capture: &Capture) -> Result<Dictionary, FixError> {
    if capture.status != Some(0) || capture.stdout.len() > MAX_CAPTURE {
        return Err(REFUSED);
    }
    let (first, rest) = capture
        .stdout
        .split_once('\n')
        .unwrap_or((capture.stdout.as_str(), ""));
    if first != PREAMBLE {
        return Err(REFUSED);
    }
    let body = rest.trim();
    if body.is_empty() {
        return Ok(Dictionary::new());
    }
    // The reader stops at the root's end, so any text after it is refused here.
    if !body.starts_with("<?xml")
        || !body.ends_with("</plist>")
        || body.matches("</plist>").count() != 1
    {
        return Err(REFUSED);
    }
    let value = Value::from_reader_xml(body.as_bytes()).map_err(|_| REFUSED)?;
    let dict = value.into_dictionary().ok_or(REFUSED)?;
    check_shape(&dict)?;
    Ok(dict)
}

/// Identifiers that look set by a profile. Guesses until a managed Mac shows the real names.
fn managed(identifier: &str) -> bool {
    identifier.starts_with("ProfilePayload") || identifier.contains("mobiledevice")
}

fn check_shape(dict: &Dictionary) -> Result<(), FixError> {
    for (key, value) in dict {
        if !CATEGORIES.contains(&key.as_str()) {
            return Err(REFUSED);
        }
        let entries = value.as_array().ok_or(REFUSED)?;
        if entries.len() > MAX_ENTRIES {
            return Err(REFUSED);
        }
        for entry in entries {
            check_entry(entry)?;
        }
    }
    Ok(())
}

fn plain_value(value: &Value) -> bool {
    matches!(
        value,
        Value::String(_) | Value::Integer(_) | Value::Real(_) | Value::Boolean(_) | Value::Date(_)
    )
}

fn check_entry(entry: &Value) -> Result<(), FixError> {
    let dict = entry.as_dictionary().ok_or(REFUSED)?;
    for (key, value) in dict {
        let fits = match key.as_str() {
            "policyContent" => value.as_string().is_some(),
            "policyIdentifier" => value.as_string().is_some_and(|id| {
                id.len() <= MAX_IDENTIFIER && !id.chars().any(char::is_control) && !managed(id)
            }),
            "policyParameters" => value
                .as_dictionary()
                .is_some_and(|p| p.values().all(plain_value)),
            "policyContentDescription" => value
                .as_dictionary()
                .is_some_and(|d| d.values().all(|v| v.as_string().is_some())),
            _ => false,
        };
        if !fits {
            return Err(REFUSED);
        }
    }
    if !dict.contains_key("policyContent") || !dict.contains_key("policyIdentifier") {
        return Err(REFUSED);
    }
    Ok(())
}

fn identifier(entry: &Value) -> Option<&str> {
    entry
        .as_dictionary()
        .and_then(|d| d.get("policyIdentifier"))
        .and_then(Value::as_string)
}

/// Every place the app's identifier sits: (category, index).
fn ours(dict: &Dictionary) -> Vec<(&str, usize)> {
    dict.iter()
        .flat_map(|(key, value)| {
            value
                .as_array()
                .into_iter()
                .flatten()
                .enumerate()
                .filter(|(_, e)| identifier(e) == Some(IDENTIFIER))
                .map(move |(i, _)| (key.as_str(), i))
        })
        .collect()
}

/// True when the entry is `entry(n)` for its own `minimumLength` n: nobody edited it.
fn unedited(found: &Value) -> bool {
    found
        .as_dictionary()
        .and_then(|d| d.get("policyParameters"))
        .and_then(Value::as_dictionary)
        .and_then(|p| p.get("minimumLength"))
        .and_then(Value::as_unsigned_integer)
        .and_then(|n| u8::try_from(n).ok())
        .is_some_and(|n| *found == entry(n))
}

/// The capture with `entry(MIN_LENGTH)` first in the content category. Nothing else changes.
pub fn add(dict: &Dictionary) -> Result<Dictionary, FixError> {
    if !ours(dict).is_empty() {
        return Err(REFUSED);
    }
    let mut out = dict.clone();
    match out.get_mut(CONTENT) {
        Some(Value::Array(entries)) => entries.insert(0, entry(MIN_LENGTH)),
        Some(_) => return Err(REFUSED),
        None => {
            out.insert(CONTENT.into(), Value::Array(vec![entry(MIN_LENGTH)]));
        }
    }
    Ok(out)
}

/// The capture without the app's one entry; an emptied content category goes with it.
pub fn remove(dict: &Dictionary) -> Result<Dictionary, FixError> {
    let found = ours(dict);
    let [(category, index)] = found.as_slice() else {
        return Err(REFUSED);
    };
    if *category != CONTENT {
        return Err(REFUSED);
    }
    let mut out = dict.clone();
    let entries = out
        .get_mut(CONTENT)
        .and_then(Value::as_array_mut)
        .ok_or(REFUSED)?;
    if !entries.get(*index).is_some_and(unedited) {
        return Err(REFUSED);
    }
    entries.remove(*index);
    if entries.is_empty() {
        out.remove(CONTENT);
    }
    Ok(out)
}

/// The XML bytes, with the final newline pwpolicy's own output has.
pub fn to_xml(dict: &Dictionary) -> Result<Vec<u8>, FixError> {
    let mut out = Vec::new();
    Value::Dictionary(dict.clone())
        .to_writer_xml(&mut out)
        .map_err(|_| REFUSED)?;
    out.push(b'\n');
    Ok(out)
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn contents(dict: &Dictionary) -> impl Iterator<Item = &str> {
    dict.get(CONTENT)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_dictionary)
        .filter_map(|d| d.get("policyContent"))
        .filter_map(Value::as_string)
}

/// The largest `.{N,}` in the content category, as the collector reads it.
pub fn min_length(dict: &Dictionary) -> Option<u64> {
    contents(dict).filter_map(length_in).max()
}

/// The collector's `MIN_LENGTH_RE`; a test pins the two to the same reading.
static LENGTH_RE: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r"\.\{(\d+),\}").ok());

/// N from the first `.{N,}` in a predicate.
fn length_in(content: &str) -> Option<u64> {
    LENGTH_RE
        .as_ref()?
        .captures(content)?
        .get(1)?
        .as_str()
        .parse()
        .ok()
}

/// Entries other than Apple's default and the app's own, in every category.
pub fn kept(dict: &Dictionary) -> usize {
    dict.values()
        .filter_map(Value::as_array)
        .flatten()
        .filter(|e| !matches!(identifier(e), Some(APPLE_DEFAULT | IDENTIFIER)))
        .count()
}

/// What a 017 plan binds: the exact bytes, their digest, the digest of the rules it was built
/// from, and the numbers the sheet shows. Memory only; never stored.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PolicyInput {
    pub direction: Direction,
    pub payload: Arc<[u8]>,
    pub payload_sha256: String,
    /// Over the reserialised capture, so a change in pwpolicy's whitespace refuses nothing.
    pub previous_sha256: String,
    /// The minimum after the change.
    pub min_length: Option<u64>,
    /// The minimum now.
    pub current_min_length: Option<u64>,
    pub kept: usize,
}

/// The wire shape on `FixPlan.policy`. `text` is machine text: shown, never stored or sent to a model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PolicyPlan {
    pub direction: Direction,
    pub min_length: Option<u64>,
    pub current_min_length: Option<u64>,
    pub kept: usize,
    pub sha256: String,
    pub text: String,
}

impl PolicyInput {
    pub fn wire(&self) -> PolicyPlan {
        PolicyPlan {
            direction: self.direction,
            min_length: self.min_length,
            current_min_length: self.current_min_length,
            kept: self.kept,
            sha256: self.payload_sha256.clone(),
            text: String::from_utf8_lossy(&self.payload).into_owned(),
        }
    }
}

/// The plan for one direction over a parsed capture. Refuses what the merge cannot do.
pub fn plan(direction: Direction, capture: &Dictionary) -> Result<PolicyInput, FixError> {
    let previous = to_xml(capture)?;
    let merged = match direction {
        Direction::Add => add(capture)?,
        Direction::Remove => remove(capture)?,
    };
    let payload = to_xml(&merged)?;
    if payload.len() > MAX_DOCUMENT {
        return Err(REFUSED);
    }
    Ok(PolicyInput {
        direction,
        payload_sha256: sha256_hex(&payload),
        payload: payload.into(),
        previous_sha256: sha256_hex(&previous),
        min_length: min_length(&merged),
        current_min_length: min_length(capture),
        kept: kept(capture),
    })
}

/// True when `profiles status -type enrollment` read and says the Mac is not enrolled.
pub fn unmanaged(enrollment: Option<&str>) -> bool {
    enrollment.is_some_and(|text| {
        text.contains("MDM enrollment:") && !crate::watch::probes::parse_mdm_enrolled(text)
    })
}

/// Preview: the MDM check, a fresh read, the refusals and the plan.
pub fn bind(direction: Direction) -> Result<PolicyInput, FixError> {
    if !unmanaged(enrollment().as_deref()) {
        return Err(REFUSED);
    }
    plan(direction, &parse(&capture())?)
}

/// Apply, before the dialog: the rules read again give the same plan, byte for byte.
pub fn unchanged(input: &PolicyInput) -> bool {
    sha256_hex(&input.payload) == input.payload_sha256
        && bind(input.direction).is_ok_and(|fresh| {
            fresh.previous_sha256 == input.previous_sha256
                && fresh.payload_sha256 == input.payload_sha256
        })
}

/// The categories without empty arrays, as sorted keys.
fn categories(dict: &Dictionary) -> Vec<&str> {
    let mut keys: Vec<&str> = dict
        .iter()
        .filter(|(_, v)| v.as_array().is_none_or(|a| !a.is_empty()))
        .map(|(k, _)| k.as_str())
        .collect();
    keys.sort_unstable();
    keys
}

/// The same entries in each list, order ignored.
fn same_entries(sent: Option<&Value>, read: Option<&Value>) -> bool {
    let (Some(sent), Some(read)) = (
        sent.and_then(Value::as_array),
        read.and_then(Value::as_array),
    ) else {
        return false;
    };
    if sent.len() != read.len() {
        return false;
    }
    let mut left: Vec<&Value> = read.iter().collect();
    sent.iter().all(
        |entry| match left.iter().position(|other| *other == entry) {
            Some(at) => {
                left.swap_remove(at);
                true
            }
            None => false,
        },
    )
}

/// Each category holds exactly the entries sent, compared as plist values, order ignored.
pub fn same_rules(sent: &Dictionary, read: &Dictionary) -> bool {
    let keys = categories(sent);
    keys == categories(read)
        && keys
            .iter()
            .all(|key| same_entries(sent.get(key), read.get(key)))
}

/// After the write: the rules read back are the document the plan sent.
pub fn read_back_matches(input: &PolicyInput) -> bool {
    let Ok(sent) = Value::from_reader_xml(input.payload.as_ref()) else {
        return false;
    };
    let Some(sent) = sent.as_dictionary() else {
        return false;
    };
    parse(&capture()).is_ok_and(|read| same_rules(sent, &read))
}

#[cfg(test)]
thread_local! {
    /// Tests queue the reads here; with none queued a read fails, so no test runs pwpolicy.
    pub(super) static CAPTURES: std::cell::RefCell<std::collections::VecDeque<Capture>> =
        const { std::cell::RefCell::new(std::collections::VecDeque::new()) };
    /// Tests set the `profiles status -type enrollment` text here; `None` reads as unreadable.
    pub(super) static ENROLLMENT: std::cell::RefCell<Option<String>> =
        const { std::cell::RefCell::new(None) };
    /// How many pwpolicy reads the code asked for.
    pub(super) static READS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

#[cfg(test)]
fn capture() -> Capture {
    READS.with(|n| n.set(n.get() + 1));
    CAPTURES
        .with(|c| c.borrow_mut().pop_front())
        .unwrap_or_else(Capture::failed)
}

#[cfg(test)]
fn enrollment() -> Option<String> {
    ENROLLMENT.with(|e| e.borrow().clone())
}

/// One user-level read: no shell, a clean environment, 30 s.
#[cfg(not(test))]
fn capture() -> Capture {
    let tokens: Vec<String> = CAPTURE.iter().map(|t| (*t).to_owned()).collect();
    match super::privileged::read_user(&tokens) {
        Ok(out) => Capture {
            status: out.status,
            stdout: out.stdout,
        },
        Err(_) => Capture::failed(),
    }
}

/// The collectors' `profiles status -type enrollment`; `None` when it did not read.
#[cfg(not(test))]
fn enrollment() -> Option<String> {
    let cancel = std::sync::atomic::AtomicBool::new(false);
    let out = crate::exec::run(
        crate::exec::Bin::Profiles,
        &["status", "-type", "enrollment"],
        crate::exec::DEFAULT_TIMEOUT,
        &cancel,
    )
    .ok()?;
    (out.exit_code == Some(0) && !out.truncated).then_some(out.stdout)
}
