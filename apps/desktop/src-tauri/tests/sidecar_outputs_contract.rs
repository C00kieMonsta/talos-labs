//! The `@Generable` structs in sidecar/talos-ai/Sources/Outputs.swift carry the keys the validators read:
//! the properties of `ai::schemas` for the same task, which tests/explainer_schemas_contract.rs pins to
//! packages/core/fixtures/explainer-schemas.json.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing
)]

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

use serde_json::Value;
use talos_desktop_lib::ai::Task;
use talos_desktop_lib::ai::schemas;

/// Schema keys the on-device struct leaves out on purpose. `validateCheckup` reads a missing
/// `stepLines` as empty (docs/design/DESIGN-AI-PRESENCE.md, moment 2).
const ON_DEVICE_OMITS: &[(&str, &[&str])] = &[("checkup", &["stepLines"])];

const ALL_TASKS: [Task; 10] = [
    Task::Explain,
    Task::Prioritise,
    Task::Ask,
    Task::Watch,
    Task::Chat,
    Task::Checkup,
    Task::Research,
    Task::EmailReview,
    Task::SecurityBriefing,
    Task::PasswordReview,
];

/// A new task fails to compile here until someone decides whether the helper answers it.
fn helper_answers(task: Task) -> bool {
    match task {
        Task::Explain
        | Task::Prioritise
        | Task::Ask
        | Task::Watch
        | Task::Checkup
        | Task::EmailReview
        | Task::SecurityBriefing => true,
        // protocol.rs: Claude Code only; the helper has no chat case.
        Task::Chat | Task::Research | Task::PasswordReview => false,
    }
}

#[derive(Debug)]
struct Field {
    name: String,
    ty: String,
    any_of: Option<Vec<String>>,
}

#[derive(Debug)]
struct SwiftStruct {
    generable: bool,
    fields: Vec<Field>,
}

fn source(file: &str) -> String {
    let path: PathBuf = [
        env!("CARGO_MANIFEST_DIR"),
        "..",
        "sidecar",
        "talos-ai",
        "Sources",
        file,
    ]
    .iter()
    .collect();
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

fn quoted(text: &str) -> Vec<String> {
    text.split('"')
        .skip(1)
        .step_by(2)
        .map(str::to_owned)
        .collect()
}

/// Every `struct` in the file with its `var` lines. Any other line inside a struct fails the
/// test, so a field this parser cannot read is never skipped.
fn parse_structs(text: &str) -> BTreeMap<String, SwiftStruct> {
    let mut out = BTreeMap::new();
    let mut generable = false;
    let mut current: Option<(String, SwiftStruct)> = None;
    let mut any_of: Option<Vec<String>> = None;
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with("//") {
            continue;
        }
        let Some((name, open)) = current.as_mut() else {
            if line == "@Generable" {
                generable = true;
                continue;
            }
            if let Some(rest) = line.strip_prefix("struct ") {
                let name = rest.trim_end_matches('{').trim().to_owned();
                current = Some((
                    name,
                    SwiftStruct {
                        generable,
                        fields: Vec::new(),
                    },
                ));
            }
            generable = false;
            continue;
        };
        if line == "}" {
            let (name, done) = current.take().unwrap();
            assert!(out.insert(name.clone(), done).is_none(), "{name} twice");
            continue;
        }
        if let Some(args) = line.strip_prefix("@Guide(") {
            if args.starts_with(".anyOf(") {
                any_of = Some(quoted(args));
            }
            continue;
        }
        if let Some(rest) = line.strip_prefix("var ") {
            let (field, ty) = rest
                .split_once(':')
                .unwrap_or_else(|| panic!("{name}: no type in {line:?}"));
            open.fields.push(Field {
                name: field.trim().to_owned(),
                ty: ty.trim().to_owned(),
                any_of: any_of.take(),
            });
            continue;
        }
        panic!("{name}: unexpected line {line:?}");
    }
    assert!(current.is_none(), "unclosed struct");
    out
}

/// `case .explain:` and the struct named on the next line, from `Generator.run`'s `switch task`.
fn task_structs(text: &str) -> BTreeMap<String, String> {
    let mut lines = text.lines().map(str::trim);
    lines
        .find(|l| *l == "switch task {")
        .expect("switch task in TalosAI.swift");
    let mut out = BTreeMap::new();
    let mut pending: Option<String> = None;
    for line in lines {
        if line == "}" {
            break;
        }
        if let Some(task) = line
            .strip_prefix("case .")
            .and_then(|r| r.strip_suffix(':'))
        {
            pending = Some(task.to_owned());
            continue;
        }
        let task = pending
            .take()
            .unwrap_or_else(|| panic!("no case before {line:?}"));
        let ty = line
            .split([' ', ','])
            .find_map(|part| part.strip_suffix(".self"))
            .unwrap_or_else(|| panic!("{task}: no output type in {line:?}"));
        out.insert(task, ty.to_owned());
    }
    out
}

fn keys(object: &Value) -> BTreeSet<String> {
    object["properties"]
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect()
}

/// Asserts the struct's fields equal the schema object's properties less `omits`, with matching
/// types and enums, and recurses into nested structs.
fn check(
    structs: &BTreeMap<String, SwiftStruct>,
    seen: &mut BTreeSet<String>,
    name: &str,
    schema: &Value,
    omits: &[&str],
    at: &str,
) {
    let swift = structs
        .get(name)
        .unwrap_or_else(|| panic!("{at}: no struct {name} in Outputs.swift"));
    assert!(swift.generable, "{at}: {name} is not @Generable");
    seen.insert(name.to_owned());
    assert_eq!(schema["type"], "object", "{at}");
    let schema_keys = keys(schema);
    for omitted in omits {
        assert!(
            schema_keys.contains(*omitted),
            "{at}: {omitted} is listed as omitted but the schema has no such key"
        );
    }
    let expected: BTreeSet<String> = schema_keys
        .iter()
        .filter(|k| !omits.contains(&k.as_str()))
        .cloned()
        .collect();
    let actual: BTreeSet<String> = swift.fields.iter().map(|f| f.name.clone()).collect();
    assert_eq!(
        actual, expected,
        "{at}: {name} fields against the schema keys"
    );
    for field in &swift.fields {
        let at = format!("{at}.{}", field.name);
        let prop = &schema["properties"][&field.name];
        if let Some(values) = &field.any_of {
            assert_eq!(prop["enum"], serde_json::json!(values), "{at}: enum");
        }
        let element = field.ty.strip_prefix('[').and_then(|t| t.strip_suffix(']'));
        let (prop, ty) = match element {
            Some(inner) => {
                assert_eq!(prop["type"], "array", "{at}");
                (&prop["items"], inner)
            }
            None => (prop, field.ty.as_str()),
        };
        match ty {
            "String" => assert_eq!(prop["type"], "string", "{at}"),
            "Bool" => assert_eq!(prop["type"], "boolean", "{at}"),
            "Int" => assert_eq!(prop["type"], "integer", "{at}"),
            nested if structs.contains_key(nested) => {
                check(structs, seen, nested, prop, &[], &at);
            }
            other => panic!("{at}: no mapping for Swift type {other}"),
        }
    }
}

fn fixture() -> Option<Value> {
    let path: PathBuf = [
        env!("CARGO_MANIFEST_DIR"),
        "..",
        "..",
        "..",
        "packages",
        "core",
        "fixtures",
        "explainer-schemas.json",
    ]
    .iter()
    .collect();
    let text = std::fs::read_to_string(&path).ok()?;
    serde_json::from_str(&text).ok()
}

#[test]
fn the_helper_answers_every_task_but_chat_with_the_validators_keys() {
    let structs = parse_structs(&source("Outputs.swift"));
    let by_task = task_structs(&source("TalosAI.swift"));
    let fixture = fixture();
    let mut seen = BTreeSet::new();
    let mut answered = BTreeSet::new();
    for task in ALL_TASKS {
        let wire = serde_json::to_value(task).unwrap();
        let wire = wire.as_str().unwrap();
        if !helper_answers(task) {
            assert!(!by_task.contains_key(wire), "the helper has a {wire} case");
            continue;
        }
        answered.insert(wire.to_owned());
        let name = by_task
            .get(wire)
            .unwrap_or_else(|| panic!("no {wire} case in Generator.run"));
        let omits = ON_DEVICE_OMITS
            .iter()
            .find(|(t, _)| *t == wire)
            .map_or(&[][..], |(_, o)| *o);
        let rust: Value = serde_json::from_str(schemas::for_task(task)).unwrap();
        check(&structs, &mut seen, name, &rust, omits, wire);
        if let Some(core) = &fixture {
            check(&structs, &mut seen, name, &core[wire], omits, wire);
        }
    }
    let swift_tasks: BTreeSet<String> = by_task.keys().cloned().collect();
    assert_eq!(swift_tasks, answered, "Generator.run cases");
    let all: BTreeSet<String> = structs.keys().cloned().collect();
    assert_eq!(seen, all, "a struct in Outputs.swift no task reaches");
}

#[test]
fn the_parser_reads_guides_nested_types_and_refuses_what_it_cannot_read() {
    let text = "@Generable\nstruct A {\n  @Guide(.anyOf([\"x\", \"y\"]))\n  var kind: String\n  @Guide(.maximumCount(2))\n  var items: [B]\n}\n\nstruct B {\n  var id: String\n}\n";
    let structs = parse_structs(text);
    assert!(structs["A"].generable);
    assert!(!structs["B"].generable);
    assert_eq!(
        structs["A"].fields[0].any_of,
        Some(vec!["x".to_owned(), "y".to_owned()])
    );
    assert_eq!(structs["A"].fields[1].ty, "[B]");
    assert_eq!(structs["A"].fields[1].any_of, None);
    let refused = std::panic::catch_unwind(|| parse_structs("struct C {\n  let id: String\n}\n"));
    assert!(refused.is_err(), "a let line is not skipped");
}

#[test]
fn a_renamed_field_or_enum_word_fails_the_check() {
    let schema: Value = serde_json::from_str(schemas::EXPLAIN).unwrap();
    let good = "@Generable\nstruct E {\n  var ruleId: String\n  var whyItMattersForYou: String\n  var whatCouldHappen: String\n  @Guide(.anyOf([\"today\", \"this_week\", \"when_convenient\"]))\n  var urgency: String\n}\n";
    check(
        &parse_structs(good),
        &mut BTreeSet::new(),
        "E",
        &schema,
        &[],
        "good",
    );
    for bad in [
        good.replace("var ruleId", "var ruleID"),
        good.replace("\"this_week\"", "\"thisWeek\""),
        good.replace("var urgency: String", "var urgency: Bool"),
    ] {
        let structs = parse_structs(&bad);
        let failed = std::panic::catch_unwind(|| {
            check(&structs, &mut BTreeSet::new(), "E", &schema, &[], "bad")
        });
        assert!(failed.is_err(), "{bad}");
    }
}
