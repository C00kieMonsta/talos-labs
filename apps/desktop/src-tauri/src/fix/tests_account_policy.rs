//! TL-MAC-017 without touching the Mac: the known shape, the merge and its undo, the plan's
//! digests, the apply-time comparison and the read-back. Every pwpolicy and profiles read is a
//! recorded fixture queued in `account_policy`'s stubs; nothing here runs pwpolicy.

use std::sync::{Arc, Mutex};

use plist::{Dictionary, Value};

use super::account_policy::{
    self, CAPTURES, CONTENT, Capture, Direction, ENROLLMENT, IDENTIFIER, MAX_CAPTURE, MAX_DOCUMENT,
    MIN_LENGTH, PREAMBLE, PolicyInput, READS, add, entry, parse, plan, remove, same_rules,
    sha256_hex, to_xml,
};
use super::admin::{AdminBackend, AdminItem, AdminItemResult, AdminJob, AdminReport};
use super::catalog::{Choice, spec_for};
use super::plan::{Bound, Plan, Running};
use super::run::{apply_with, preview_in, preview_watch, prompt_for};
use super::{FixChoice, FixError, FixOutcome, batch};

const STOCK: &str = include_str!("../../tests/fixtures/pwpolicy.txt");
const NOT_ENROLLED: &str = "Enrolled via DEP: No\nMDM enrollment: No\n";

/// The collector's CIS lockout text, with identifiers and parameters as pwpolicy prints them,
/// and its `.{15,}` entry swapped for Apple's stock one.
const CIS: &str = r#"Getting global account policies
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>policyCategoryAuthentication</key>
	<array>
		<dict>
			<key>policyContent</key>
			<string>(policyAttributeFailedAuthentications &lt; policyAttributeMaximumFailedAuthentications) OR (policyAttributeCurrentTime &gt; (policyAttributeLastFailedAuthenticationTime + autoEnableInSeconds))</string>
			<key>policyIdentifier</key>
			<string>Authentication Lockout</string>
			<key>policyParameters</key>
			<dict>
				<key>autoEnableInSeconds</key>
				<integer>900</integer>
				<key>policyAttributeMaximumFailedAuthentications</key>
				<integer>10</integer>
			</dict>
		</dict>
		<dict>
			<key>policyContent</key>
			<string>policyAttributeFailedAuthentications &lt; 10</string>
			<key>policyIdentifier</key>
			<string>com.example.maxfailed</string>
		</dict>
	</array>
	<key>policyCategoryPasswordContent</key>
	<array>
		<dict>
			<key>policyContent</key>
			<string>policyAttributePassword matches '^$|.{4,}+'</string>
			<key>policyIdentifier</key>
			<string>com.apple.defaultpasswordpolicy</string>
		</dict>
	</array>
</dict>
</plist>
"#;

/// A history rule beside Apple's entry.
const HISTORY: &str = r#"Getting global account policies
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>policyCategoryPasswordContent</key>
	<array>
		<dict>
			<key>policyContent</key>
			<string>policyAttributePassword matches '^$|.{4,}+'</string>
			<key>policyIdentifier</key>
			<string>com.apple.defaultpasswordpolicy</string>
		</dict>
		<dict>
			<key>policyContent</key>
			<string>none policyAttributePasswordHashes in policyAttributePasswordHistory</string>
			<key>policyContentDescription</key>
			<dict>
				<key>en</key>
				<string>Do not reuse your last 5 passwords.</string>
			</dict>
			<key>policyIdentifier</key>
			<string>com.example.history</string>
			<key>policyParameters</key>
			<dict>
				<key>policyAttributePasswordHistoryDepth</key>
				<integer>5</integer>
			</dict>
		</dict>
	</array>
</dict>
</plist>
"#;

/// An expiry rule in the change category, with every plain parameter type.
const EXPIRY: &str = r#"Getting global account policies
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>policyCategoryPasswordChange</key>
	<array>
		<dict>
			<key>policyContent</key>
			<string>policyAttributeCurrentTime &gt; policyAttributeLastPasswordChangeTime + (policyAttributeExpiresEveryNDays * 24 * 60 * 60)</string>
			<key>policyIdentifier</key>
			<string>com.example.expiry</string>
			<key>policyParameters</key>
			<dict>
				<key>policyAttributeExpiresEveryNDays</key>
				<integer>90</integer>
				<key>graceDays</key>
				<real>1.5</real>
				<key>enforced</key>
				<true/>
				<key>since</key>
				<date>2026-01-01T00:00:00Z</date>
				<key>note</key>
				<string>set by hand</string>
			</dict>
		</dict>
	</array>
	<key>policyCategoryPasswordContent</key>
	<array>
		<dict>
			<key>policyContent</key>
			<string>policyAttributePassword matches '^$|.{4,}+'</string>
			<key>policyIdentifier</key>
			<string>com.apple.defaultpasswordpolicy</string>
		</dict>
	</array>
</dict>
</plist>
"#;

fn ok(text: &str) -> Capture {
    Capture {
        status: Some(0),
        stdout: text.to_owned(),
    }
}

fn dict_of(text: &str) -> Dictionary {
    parse(&ok(text)).unwrap()
}

/// pwpolicy's stdout for these rules, in this module's own serialisation.
fn text_of(dict: &Dictionary) -> String {
    format!(
        "{PREAMBLE}\n{}",
        String::from_utf8(to_xml(dict).unwrap()).unwrap()
    )
}

fn stock() -> Dictionary {
    dict_of(STOCK)
}

/// A plan over the stock capture; the undo starts from the stock capture with the app's entry.
pub(super) fn stock_input(direction: Direction) -> PolicyInput {
    match direction {
        Direction::Add => plan(Direction::Add, &stock()).unwrap(),
        Direction::Remove => plan(Direction::Remove, &add(&stock()).unwrap()).unwrap(),
    }
}

/// Queues the reads the next calls make, and says the Mac is not enrolled.
fn stub(captures: &[&str]) {
    CAPTURES.with(|c| {
        let mut queue = c.borrow_mut();
        queue.clear();
        queue.extend(captures.iter().map(|t| ok(t)));
    });
    ENROLLMENT.with(|e| *e.borrow_mut() = Some(NOT_ENROLLED.to_owned()));
    READS.with(|n| n.set(0));
}

fn reads() -> usize {
    READS.with(|n| n.get())
}

fn the_entries(dict: &Dictionary, category: &str) -> Vec<Value> {
    dict.get(category)
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

/// The stock capture with one more entry in a category.
fn with_entry(category: &str, extra: Value) -> Dictionary {
    let mut dict = stock();
    match dict.get_mut(category).and_then(Value::as_array_mut) {
        Some(list) => list.push(extra),
        None => {
            dict.insert(category.into(), Value::Array(vec![extra]));
        }
    }
    dict
}

fn rule(identifier: &str, content: &str) -> Dictionary {
    let mut d = Dictionary::new();
    d.insert("policyContent".into(), content.into());
    d.insert("policyIdentifier".into(), identifier.into());
    d
}

/// Records each job the engine would hand to macOS, and answers with a fixed report.
struct FakeAdmin {
    report: AdminReport,
    seen: Mutex<Vec<Vec<AdminItem>>>,
}

impl FakeAdmin {
    fn done() -> Self {
        FakeAdmin {
            report: AdminReport {
                items: vec![AdminItemResult::Done],
                error: None,
            },
            seen: Mutex::new(Vec::new()),
        }
    }
}

impl AdminBackend for FakeAdmin {
    fn run(&self, job: &AdminJob<'_>, _running: &Arc<Running>) -> AdminReport {
        self.seen.lock().unwrap().push(job.items.to_vec());
        self.report.clone()
    }
}

fn apply(plan: &Plan, backend: &dyn AdminBackend) -> Result<FixOutcome, FixError> {
    apply_with(plan, &Arc::new(Running::default()), None, &|_| {}, backend)
}

#[test]
fn the_merge_refuses_unknown_shapes() {
    let refused = Err(FixError::PreconditionChanged);
    let parse_text = |t: &str| parse(&ok(t)).map(|_| ());
    let stock_body = STOCK
        .strip_prefix("Getting global account policies\n")
        .unwrap();

    // The read itself.
    assert_eq!(
        parse(&Capture {
            status: Some(1),
            stdout: STOCK.to_owned()
        })
        .map(|_| ()),
        refused,
        "a non-zero exit"
    );
    assert_eq!(
        parse(&Capture {
            status: None,
            stdout: STOCK.to_owned()
        })
        .map(|_| ()),
        refused,
        "a killed read"
    );
    let padded = format!("{STOCK}{}", " ".repeat(MAX_CAPTURE));
    assert_eq!(parse_text(&padded), refused, "stdout over 64 KiB");
    assert_eq!(
        parse_text(&format!("Getting account policies\n{stock_body}")),
        refused,
        "a wrong preamble"
    );
    assert_eq!(parse_text(stock_body), refused, "no preamble at all");
    assert_eq!(
        parse_text(&format!("{STOCK}trailing text")),
        refused,
        "text after the plist"
    );
    assert_eq!(
        parse_text(&format!("{STOCK}{stock_body}")),
        refused,
        "two plists"
    );
    assert_eq!(
        parse_text("Getting global account policies\nnot a plist"),
        refused,
        "text in place of the plist"
    );
    assert!(
        parse_text("Getting global account policies\n").is_ok(),
        "the preamble alone reads as no rules"
    );

    // The shape.
    let bad = |dict: Dictionary| parse_text(&text_of(&dict));
    assert_eq!(
        bad(with_entry(
            "policyCategoryOther",
            Value::Dictionary(rule("x", "y"))
        )),
        refused,
        "an unknown category"
    );
    let mut not_array = stock();
    not_array.insert("policyCategoryAuthentication".into(), "x".into());
    assert_eq!(bad(not_array), refused, "a category that is not an array");
    let mut extra_key = rule("com.example.x", "y");
    extra_key.insert("policyExtra".into(), "z".into());
    assert_eq!(
        bad(with_entry(CONTENT, Value::Dictionary(extra_key))),
        refused,
        "an unknown entry key"
    );
    let mut no_id = Dictionary::new();
    no_id.insert("policyContent".into(), "y".into());
    assert_eq!(
        bad(with_entry(CONTENT, Value::Dictionary(no_id))),
        refused,
        "no identifier"
    );
    let mut no_content = Dictionary::new();
    no_content.insert("policyIdentifier".into(), "com.example.x".into());
    assert_eq!(
        bad(with_entry(CONTENT, Value::Dictionary(no_content))),
        refused,
        "no content"
    );
    assert_eq!(
        bad(with_entry(CONTENT, "a string, not an entry".into())),
        refused,
        "an entry that is not a dictionary"
    );
    let mut data = rule("com.example.data", "y");
    let mut params = Dictionary::new();
    params.insert("blob".into(), Value::Data(vec![1, 2, 3]));
    data.insert("policyParameters".into(), Value::Dictionary(params));
    let data_text = text_of(&with_entry(CONTENT, Value::Dictionary(data)));
    assert!(data_text.contains("<data>"));
    assert_eq!(parse_text(&data_text), refused, "a <data> value");
    let mut nested = rule("com.example.nested", "y");
    let mut inner = Dictionary::new();
    inner.insert("deep".into(), Value::Dictionary(Dictionary::new()));
    nested.insert("policyParameters".into(), Value::Dictionary(inner));
    assert_eq!(
        bad(with_entry(CONTENT, Value::Dictionary(nested))),
        refused,
        "a dictionary inside the parameters"
    );
    let mut described = rule("com.example.described", "y");
    let mut description = Dictionary::new();
    description.insert("en".into(), Value::Integer(1.into()));
    described.insert(
        "policyContentDescription".into(),
        Value::Dictionary(description),
    );
    assert_eq!(
        bad(with_entry(CONTENT, Value::Dictionary(described))),
        refused,
        "a description that is not a string"
    );
    assert_eq!(
        bad(with_entry(
            CONTENT,
            Value::Dictionary(rule("com.example\tid", "y"))
        )),
        refused,
        "a control character in an identifier"
    );
    assert_eq!(
        bad(with_entry(
            CONTENT,
            Value::Dictionary(rule(&"a".repeat(129), "y"))
        )),
        refused,
        "an identifier over 128 bytes"
    );
    assert_eq!(
        bad(with_entry(
            CONTENT,
            Value::Dictionary(rule("ProfilePayload:1234", "y"))
        )),
        refused,
        "a profile's identifier"
    );
    assert_eq!(
        bad(with_entry(
            CONTENT,
            Value::Dictionary(rule("com.apple.mobiledevice.passwordpolicy", "y"))
        )),
        refused,
        "a mobiledevice identifier"
    );
    let mut many = stock();
    let list = many.get_mut(CONTENT).and_then(Value::as_array_mut).unwrap();
    for i in 0..32 {
        list.push(Value::Dictionary(rule(&format!("com.example.{i}"), "y")));
    }
    assert_eq!(bad(many), refused, "33 entries in a category");

    // The merge.
    let added = add(&stock()).unwrap();
    assert_eq!(add(&added).map(|_| ()), refused, "add: ours already there");
    assert_eq!(remove(&stock()).map(|_| ()), refused, "undo: ours absent");
    let mut twice = added.clone();
    twice
        .get_mut(CONTENT)
        .and_then(Value::as_array_mut)
        .unwrap()
        .push(entry(MIN_LENGTH));
    assert_eq!(remove(&twice).map(|_| ()), refused, "undo: ours twice");
    let mut edited = added.clone();
    let ours = edited
        .get_mut(CONTENT)
        .and_then(Value::as_array_mut)
        .and_then(|l| l.first_mut())
        .and_then(Value::as_dictionary_mut)
        .unwrap();
    ours.insert(
        "policyContent".into(),
        "policyAttributePassword matches '.{8,}+'".into(),
    );
    assert_eq!(remove(&edited).map(|_| ()), refused, "undo: ours edited");
    let elsewhere = with_entry("policyCategoryAuthentication", entry(MIN_LENGTH));
    assert_eq!(
        remove(&elsewhere).map(|_| ()),
        refused,
        "undo: ours outside the content category"
    );
    assert_eq!(
        add(&elsewhere).map(|_| ()),
        refused,
        "add: ours anywhere refuses"
    );

    // The merged document's size.
    let mut big = rule("com.example.big", "y");
    let mut long = Dictionary::new();
    long.insert("en".into(), "x".repeat(MAX_DOCUMENT).into());
    big.insert("policyContentDescription".into(), Value::Dictionary(long));
    let big = with_entry(CONTENT, Value::Dictionary(big));
    assert!(
        text_of(&big).len() < MAX_CAPTURE,
        "the capture itself reads"
    );
    assert_eq!(
        plan(Direction::Add, &big).map(|_| ()),
        refused,
        "a merged document over 32 KiB"
    );

    // The MDM check, through the preview.
    stub(&[STOCK]);
    ENROLLMENT
        .with(|e| *e.borrow_mut() = Some("Enrolled via DEP: No\nMDM enrollment: Yes\n".into()));
    assert_eq!(
        preview_in("TL-MAC-017", &FixChoice::None, None).map(|_| ()),
        refused,
        "an enrolled Mac"
    );
    stub(&[STOCK]);
    ENROLLMENT.with(|e| {
        *e.borrow_mut() = Some("Enrolled via DEP: No\nMDM enrollment: Yes (User Approved)\n".into())
    });
    assert_eq!(
        preview_in("TL-MAC-017", &FixChoice::None, None).map(|_| ()),
        refused
    );
    stub(&[STOCK]);
    ENROLLMENT.with(|e| *e.borrow_mut() = None);
    assert_eq!(
        preview_in("TL-MAC-017", &FixChoice::None, None).map(|_| ()),
        refused,
        "profiles could not be read"
    );
    stub(&[STOCK]);
    ENROLLMENT.with(|e| *e.borrow_mut() = Some("something else\n".into()));
    assert_eq!(
        preview_in("TL-MAC-017", &FixChoice::None, None).map(|_| ()),
        refused,
        "no enrollment line"
    );
    assert_eq!(reads(), 0, "the MDM check comes before the read");
    stub(&[]);
    assert_eq!(
        preview_in("TL-MAC-017", &FixChoice::None, None).map(|_| ()),
        refused,
        "pwpolicy could not be read"
    );
}

#[test]
fn the_merge_keeps_every_category() {
    let cis = dict_of(CIS);
    let added = add(&cis).unwrap();
    assert_eq!(
        added.get("policyCategoryAuthentication"),
        cis.get("policyCategoryAuthentication"),
        "the lockout comes back equal"
    );
    let content = the_entries(&added, CONTENT);
    assert_eq!(content.len(), 2);
    assert_eq!(content.first(), Some(&entry(MIN_LENGTH)));
    assert_eq!(content.get(1), the_entries(&cis, CONTENT).first());
    let keys: Vec<&String> = added.keys().collect();
    assert_eq!(
        keys,
        [
            "policyCategoryAuthentication",
            "policyCategoryPasswordContent"
        ]
    );
    let input = plan(Direction::Add, &cis).unwrap();
    assert_eq!(input.kept, 2, "the two lockout rules");
    assert_eq!(input.min_length, Some(15));
    assert_eq!(input.current_min_length, Some(4));
    let none = plan(Direction::Add, &Dictionary::new()).unwrap();
    assert_eq!(
        (none.min_length, none.current_min_length, none.kept),
        (Some(15), None, 0)
    );
    let stock = stock_input(Direction::Add);
    assert_eq!(stock.kept, 0, "Apple's default is not counted");
}

#[test]
fn the_entry_binds_only_a_number() {
    let mut shapes = Vec::new();
    for n in [1u8, 9, 15, 99, 255] {
        let mut wrap = Dictionary::new();
        wrap.insert("e".into(), entry(n));
        let xml = String::from_utf8(to_xml(&wrap).unwrap()).unwrap();
        let (_, body) = xml.split_once("<dict>").unwrap();
        shapes.push(body.replace(&n.to_string(), "{min}"));
        // quick-xml writes the quotes as entities; CoreFoundation reads them back as quotes.
        assert!(body.contains(&format!("&apos;.{{{n},}}+&apos;")), "{body}");
    }
    assert!(shapes.windows(2).all(|w| w[0] == w[1]), "{shapes:#?}");
    let first = &shapes[0];
    assert_eq!(
        first.matches("{min}").count(),
        3,
        "content, description, parameter"
    );
    assert!(first.contains(IDENTIFIER));
}

#[test]
fn undo_of_add_is_the_capture() {
    for (name, text) in [
        ("stock", STOCK),
        ("cis", CIS),
        ("history", HISTORY),
        ("expiry", EXPIRY),
        ("preamble only", "Getting global account policies\n"),
    ] {
        let x = dict_of(text);
        let added = add(&x).unwrap();
        let back = remove(&added).unwrap();
        assert_eq!(back, x, "{name}");
        let add_plan = plan(Direction::Add, &x).unwrap();
        let undo_plan = plan(Direction::Remove, &dict_of(&text_of(&added))).unwrap();
        assert_eq!(
            undo_plan.payload.as_ref(),
            to_xml(&x).unwrap().as_slice(),
            "{name}: the undo writes the capture back"
        );
        assert_eq!(undo_plan.previous_sha256, add_plan.payload_sha256, "{name}");
        assert_eq!(undo_plan.min_length, add_plan.current_min_length, "{name}");
        assert_eq!(undo_plan.current_min_length, Some(15), "{name}");
    }
}

#[cfg(target_os = "macos")]
#[test]
fn the_collector_reads_the_payload_as_15_and_set_by_app() {
    use crate::collect::macos::password_policy::parse_pwpolicy;
    let input = stock_input(Direction::Add);
    let text = format!(
        "{PREAMBLE}\n{}",
        String::from_utf8(input.payload.to_vec()).unwrap()
    );
    let policy = parse_pwpolicy(&text).unwrap();
    assert_eq!(policy.min_length, Some(15));
    assert!(policy.set_by_app);
    // Stock first, ours second: the largest still wins.
    let mut swapped = dict_of(&text);
    swapped
        .get_mut(CONTENT)
        .and_then(Value::as_array_mut)
        .unwrap()
        .reverse();
    let policy = parse_pwpolicy(&text_of(&swapped)).unwrap();
    assert_eq!(policy.min_length, Some(15));
    assert!(policy.set_by_app);
    assert_eq!(account_policy::min_length(&swapped), Some(15));
    let stock = parse_pwpolicy(STOCK).unwrap();
    assert_eq!(stock.min_length, Some(4));
    assert!(!stock.set_by_app);
    assert_eq!(account_policy::min_length(&self::stock()), stock.min_length);
}

#[cfg(target_os = "macos")]
mod cf {
    use std::ffi::c_void;

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFDataCreate(allocator: *const c_void, bytes: *const u8, length: isize)
        -> *const c_void;
        fn CFPropertyListCreateWithData(
            allocator: *const c_void,
            data: *const c_void,
            options: usize,
            format: *mut isize,
            error: *mut *const c_void,
        ) -> *const c_void;
        fn CFRelease(cf: *const c_void);
    }

    /// True when CoreFoundation, which pwpolicy uses, parses the bytes as a property list.
    pub fn parses(bytes: &[u8]) -> bool {
        // SAFETY: the buffer is valid for its length; every object created here is released.
        unsafe {
            let data = CFDataCreate(std::ptr::null(), bytes.as_ptr(), bytes.len() as isize);
            if data.is_null() {
                return false;
            }
            let list = CFPropertyListCreateWithData(
                std::ptr::null(),
                data,
                0,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            );
            CFRelease(data);
            if list.is_null() {
                return false;
            }
            CFRelease(list);
            true
        }
    }
}

#[cfg(target_os = "macos")]
#[test]
fn no_prefix_of_the_payload_parses() {
    let payload = stock_input(Direction::Add).payload;
    assert!(cf::parses(&payload), "the whole document parses");
    for cut in 0..payload.len() {
        let prefix = &payload[..cut];
        if cf::parses(prefix) {
            assert!(
                payload[cut..].iter().all(u8::is_ascii_whitespace),
                "a prefix of {cut} bytes parses"
            );
        }
    }
}

#[test]
fn the_plan_hash_changes_when_previous_changes() {
    let cis = dict_of(CIS);
    let other = dict_of(&CIS.replace("<integer>10</integer>", "<integer>11</integer>"));
    let a = plan(Direction::Add, &cis).unwrap();
    let b = plan(Direction::Add, &other).unwrap();
    assert_ne!(a.previous_sha256, b.previous_sha256);
    assert_ne!(a.payload_sha256, b.payload_sha256);
    let again = plan(Direction::Add, &dict_of(CIS)).unwrap();
    assert_eq!(
        a, again,
        "the same capture gives the same bytes and digests"
    );
    assert_eq!(a.payload_sha256, sha256_hex(&a.payload));
    // Whitespace in pwpolicy's own text does not move the digest of what was read.
    let respaced = dict_of(&CIS.replace("\t", "  "));
    assert_eq!(plan(Direction::Add, &respaced).unwrap(), a);
    assert!(a.payload.ends_with(b"</plist>\n"));
}

#[test]
fn the_preview_binds_the_document_and_the_wire_shows_it() {
    stub(&[STOCK]);
    let plan = preview_in("TL-MAC-017", &FixChoice::None, None).unwrap();
    assert_eq!(reads(), 1);
    assert_eq!(plan.spec.choice, Choice::AccountPolicy);
    let input = plan.bound.account_policy.clone().unwrap();
    assert_eq!(input, stock_input(Direction::Add));
    let wire = plan.wire();
    assert!(wire.needs_password && !wire.needs_passphrase);
    assert_eq!(
        wire.lines
            .iter()
            .map(|l| l.text.as_str())
            .collect::<Vec<_>>(),
        ["/usr/bin/pwpolicy -n /Local/Default -setaccountpolicies /dev/stdin"]
    );
    assert_eq!(wire.recheck, ["passwordPolicy"]);
    assert_eq!(wire.reversible, Some("Undo it on this check's page."));
    let json = serde_json::to_value(&wire).unwrap();
    let policy = &json["policy"];
    assert_eq!(policy["direction"], "add");
    assert_eq!(policy["minLength"], 15);
    assert_eq!(policy["currentMinLength"], 4);
    assert_eq!(policy["kept"], 0);
    assert_eq!(policy["sha256"], input.payload_sha256.as_str());
    assert!(
        policy["text"]
            .as_str()
            .unwrap()
            .contains("com.taloslabs.minimumlength")
    );
    let items = AdminItem::from_plan(&plan);
    assert_eq!(items.steps.len(), 1);
    assert_eq!(
        items.steps[0].stdin.as_deref(),
        Some(input.payload.as_ref())
    );
    let other = preview_in("TL-MAC-015", &FixChoice::None, None).unwrap();
    assert!(serde_json::to_value(other.wire()).unwrap()["policy"].is_null());
    assert!(
        AdminItem::from_plan(&other)
            .steps
            .iter()
            .all(|s| s.stdin.is_none())
    );
}

#[test]
fn the_undo_is_reached_only_by_the_revert_choice() {
    let with_ours = text_of(&add(&stock()).unwrap());
    stub(&[&with_ours]);
    let plan = preview_in("TL-MAC-017", &FixChoice::Revert, None).unwrap();
    assert_eq!(plan.spec.choice, Choice::AccountPolicyRevert);
    assert_eq!(plan.spec.rule, "TL-MAC-017");
    let wire = serde_json::to_value(plan.wire()).unwrap();
    assert_eq!(wire["policy"]["direction"], "remove");
    assert_eq!(wire["policy"]["minLength"], 4);
    assert_eq!(wire["policy"]["currentMinLength"], 15);
    assert_eq!(
        wire["reversible"],
        "Set the minimum again on this check's page."
    );
    assert_eq!(
        prompt_for(plan.spec),
        "Talos Labs wants to remove the password minimum it set."
    );
    stub(&[STOCK]);
    assert_eq!(
        preview_in("TL-MAC-017", &FixChoice::Revert, None).map(|_| ()),
        Err(FixError::PreconditionChanged),
        "nothing of ours to take out"
    );
    assert_eq!(
        preview_in("TL-MAC-002", &FixChoice::Revert, None).map(|_| ()),
        Err(FixError::InvalidChoice)
    );
    assert_eq!(
        preview_watch("watch.wifi_off", &FixChoice::Revert).map(|_| ()),
        Err(FixError::InvalidChoice)
    );
    assert_eq!(
        preview_in("TL-MAC-017", &FixChoice::Share { path: "/x".into() }, None).map(|_| ()),
        Err(FixError::InvalidChoice)
    );
    assert_eq!(
        batch::preview_batch(&["TL-MAC-017".to_owned()]).map(|_| ()),
        Err(FixError::InvalidChoice),
        "never in a batch"
    );
    stub(&[]);
    assert_eq!(
        batch::preview_batch(&["TL-MAC-002".to_owned(), "TL-MAC-017".to_owned()]).map(|_| ()),
        Err(FixError::InvalidChoice)
    );
    assert_eq!(reads(), 0, "a refused batch reads nothing");
}

#[test]
fn a_matching_read_back_is_done() {
    let sent = text_of(&add(&stock()).unwrap());
    stub(&[STOCK, STOCK, &sent]);
    let plan = preview_in("TL-MAC-017", &FixChoice::None, None).unwrap();
    let fake = FakeAdmin::done();
    assert_eq!(apply(&plan, &fake), Ok(FixOutcome::ok()));
    assert_eq!(reads(), 3, "preview, apply and the read back");
    let seen = fake.seen.lock().unwrap();
    assert_eq!(seen.len(), 1);
    assert_eq!(
        seen[0][0].steps[0].stdin.as_deref(),
        Some(plan.bound.account_policy.as_ref().unwrap().payload.as_ref())
    );
    // macOS may keep the entries in another order; the check ignores it.
    let mut reordered = add(&stock()).unwrap();
    reordered
        .get_mut(CONTENT)
        .and_then(Value::as_array_mut)
        .unwrap()
        .reverse();
    stub(&[STOCK, STOCK, &text_of(&reordered)]);
    let plan = preview_in("TL-MAC-017", &FixChoice::None, None).unwrap();
    assert_eq!(apply(&plan, &FakeAdmin::done()), Ok(FixOutcome::ok()));
}

#[test]
fn apply_refuses_when_the_rules_changed_since_preview() {
    stub(&[
        CIS,
        &CIS.replace("<integer>10</integer>", "<integer>5</integer>"),
    ]);
    let plan = preview_in("TL-MAC-017", &FixChoice::None, None).unwrap();
    let fake = FakeAdmin::done();
    assert_eq!(apply(&plan, &fake), Err(FixError::PreconditionChanged));
    assert!(
        fake.seen.lock().unwrap().is_empty(),
        "no dialog, nothing ran"
    );
    stub(&[CIS]);
    let plan = preview_in("TL-MAC-017", &FixChoice::None, None).unwrap();
    let fake = FakeAdmin::done();
    assert_eq!(
        apply(&plan, &fake),
        Err(FixError::PreconditionChanged),
        "a read that fails at apply refuses"
    );
    assert!(fake.seen.lock().unwrap().is_empty());
    stub(&[CIS, CIS]);
    let plan = preview_in("TL-MAC-017", &FixChoice::None, None).unwrap();
    ENROLLMENT.with(|e| *e.borrow_mut() = Some("MDM enrollment: Yes\n".into()));
    let fake = FakeAdmin::done();
    assert_eq!(
        apply(&plan, &fake),
        Err(FixError::PreconditionChanged),
        "enrolled since the preview"
    );
    assert!(fake.seen.lock().unwrap().is_empty());
    // A plan whose bytes no longer match their digest is refused as well.
    stub(&[CIS, CIS]);
    let mut plan = preview_in("TL-MAC-017", &FixChoice::None, None).unwrap();
    if let Some(input) = plan.bound.account_policy.as_mut() {
        input.payload = Arc::from(&b"<plist/>"[..]);
    }
    let fake = FakeAdmin::done();
    assert_eq!(apply(&plan, &fake), Err(FixError::PreconditionChanged));
    assert!(fake.seen.lock().unwrap().is_empty());
}

#[test]
fn a_read_back_that_differs_is_command_failed() {
    let mut dropped = add(&dict_of(CIS)).unwrap();
    dropped
        .get_mut("policyCategoryAuthentication")
        .and_then(Value::as_array_mut)
        .unwrap()
        .pop();
    stub(&[CIS, CIS, &text_of(&dropped)]);
    let plan = preview_in("TL-MAC-017", &FixChoice::None, None).unwrap();
    let fake = FakeAdmin::done();
    assert_eq!(
        apply(&plan, &fake),
        Ok(FixOutcome::failed(FixError::CommandFailed, Some(0)))
    );
    assert_eq!(fake.seen.lock().unwrap().len(), 1);
    stub(&[CIS, CIS]);
    let plan = preview_in("TL-MAC-017", &FixChoice::None, None).unwrap();
    assert_eq!(
        apply(&plan, &FakeAdmin::done()),
        Ok(FixOutcome::failed(FixError::CommandFailed, Some(0))),
        "a read back that does not read"
    );
    stub(&[CIS, CIS, CIS]);
    let plan = preview_in("TL-MAC-017", &FixChoice::None, None).unwrap();
    assert_eq!(
        apply(&plan, &FakeAdmin::done()),
        Ok(FixOutcome::failed(FixError::CommandFailed, Some(0))),
        "the rules did not change"
    );
    // A failed step needs no read back.
    stub(&[CIS, CIS]);
    let plan = preview_in("TL-MAC-017", &FixChoice::None, None).unwrap();
    let failed = FakeAdmin {
        report: AdminReport {
            items: vec![AdminItemResult::Failed(
                Some(0),
                super::admin_authorization::Exit::Code(1),
            )],
            error: None,
        },
        seen: Mutex::new(Vec::new()),
    };
    assert!(matches!(
        apply(&plan, &failed),
        Ok(FixOutcome::Failed {
            error: FixError::CommandFailed,
            step: Some(0),
            ..
        })
    ));
    assert_eq!(reads(), 2);
}

#[test]
fn same_rules_compares_values_and_ignores_order() {
    let cis = dict_of(CIS);
    assert!(same_rules(&cis, &cis));
    let mut reversed = cis.clone();
    reversed
        .get_mut("policyCategoryAuthentication")
        .and_then(Value::as_array_mut)
        .unwrap()
        .reverse();
    assert!(same_rules(&cis, &reversed));
    let mut empty_extra = cis.clone();
    empty_extra.insert(
        "policyCategoryPasswordChange".into(),
        Value::Array(Vec::new()),
    );
    assert!(
        same_rules(&cis, &empty_extra),
        "an empty category reads as none"
    );
    let mut changed = cis.clone();
    changed
        .get_mut(CONTENT)
        .and_then(Value::as_array_mut)
        .unwrap()
        .push(entry(MIN_LENGTH));
    assert!(!same_rules(&cis, &changed));
    assert!(!same_rules(&cis, &stock()));
}

#[test]
fn a_plan_without_its_document_runs_nothing() {
    let row = spec_for("TL-MAC-017").unwrap();
    let plan = Plan::new(row, Bound::default(), None);
    let fake = FakeAdmin::done();
    stub(&[STOCK, STOCK]);
    assert_eq!(apply(&plan, &fake), Err(FixError::InvalidChoice));
    assert!(fake.seen.lock().unwrap().is_empty());
    assert_eq!(reads(), 0);
}

#[test]
fn the_osascript_backend_refuses_pipe_bytes() {
    use super::admin::AdminStep;
    use super::admin_osascript::OsascriptBackend;
    let item = AdminItem {
        steps: vec![AdminStep {
            step: 0,
            tokens: vec!["/usr/bin/pwpolicy".into()],
            tolerate_exit: None,
            stdin: Some(Arc::from(&b"<plist/>"[..])),
        }],
    };
    let report = OsascriptBackend.run(
        &AdminJob {
            items: std::slice::from_ref(&item),
            prompt: "p",
            dialog_timeout: std::time::Duration::from_secs(1),
            step_timeout: std::time::Duration::from_secs(1),
        },
        &Arc::new(Running::default()),
    );
    assert_eq!(report, AdminReport::nothing_ran(1, FixError::CommandFailed));
}

#[test]
fn the_minimum_is_the_rules_own_number() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../packages/core/src/rules/macos/tl-mac-017.ts"
    );
    let text = std::fs::read_to_string(path).unwrap();
    assert!(
        text.contains(&format!(
            "export const CIS_MIN_PASSWORD_LENGTH = {MIN_LENGTH};"
        )),
        "tl-mac-017.ts and account_policy::MIN_LENGTH say the same number"
    );
}
