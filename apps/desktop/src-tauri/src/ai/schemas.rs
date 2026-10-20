//! The six output schemas handed to Claude Code as `--json-schema`. Rust holds them so the
//! webview never names a schema; tests/explainer_schemas_contract.rs pins them to the core fixture.

use super::protocol::Task;

pub const EXPLAIN: &str = r#"{"type":"object","additionalProperties":false,"required":["ruleId","whyItMattersForYou","whatCouldHappen","urgency"],"properties":{"ruleId":{"type":"string","minLength":1,"maxLength":32},"whyItMattersForYou":{"type":"string"},"whatCouldHappen":{"type":"string"},"urgency":{"type":"string","enum":["today","this_week","when_convenient"]}}}"#;

pub const PRIORITISE: &str = r#"{"type":"object","additionalProperties":false,"required":["order","reasons","startWith"],"properties":{"order":{"type":"array","items":{"type":"string","minLength":1,"maxLength":32}},"reasons":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["ruleId","reason"],"properties":{"ruleId":{"type":"string","minLength":1,"maxLength":32},"reason":{"type":"string"}}}},"startWith":{"type":"array","items":{"type":"string","minLength":1,"maxLength":32}}}}"#;

pub const ASK: &str = r#"{"type":"object","additionalProperties":false,"required":["answer","relatedRuleIds","outsideScope"],"properties":{"answer":{"type":"string"},"relatedRuleIds":{"type":"array","items":{"type":"string","minLength":1,"maxLength":32}},"outsideScope":{"type":"boolean"}}}"#;

/// WATCH_JSON_SCHEMA in packages/core/src/explainer/schemas.ts.
pub const WATCH: &str = r#"{"type":"object","additionalProperties":false,"required":["rating","ratingReason","basedOn","probes","actions"],"properties":{"rating":{"type":"string","enum":["calm","keep_an_eye","act_now"]},"ratingReason":{"type":"string","maxLength":120},"basedOn":{"type":"array","maxItems":6,"items":{"type":"string","minLength":1,"maxLength":48}},"probes":{"type":"array","maxItems":3,"items":{"type":"object","additionalProperties":false,"required":["probeId","reason"],"properties":{"probeId":{"type":"string","minLength":1,"maxLength":48},"reason":{"type":"string","maxLength":300}}}},"actions":{"type":"array","maxItems":3,"items":{"type":"object","additionalProperties":false,"required":["actionId","sentence"],"properties":{"actionId":{"type":"string","minLength":1,"maxLength":48},"sentence":{"type":"string","maxLength":300}}}}}}"#;

/// CHAT_JSON_SCHEMA in packages/core/src/explainer/schemas.ts: the seventeen intent kinds, a nullable ruleId,
/// a nullable signalId, a nullable `when` (tomorrow or sunday) and the fix_recipe's nullable `ruleIds` (16 at most).
pub const CHAT: &str = r#"{"type":"object","additionalProperties":false,"required":["reply","relatedRuleIds","outsideScope","intents"],"properties":{"reply":{"type":"string"},"relatedRuleIds":{"type":"array","items":{"type":"string","minLength":1,"maxLength":32}},"outsideScope":{"type":"boolean"},"intents":{"type":"array","maxItems":3,"items":{"type":"object","additionalProperties":false,"required":["kind","ruleId","signalId","when","ruleIds"],"properties":{"kind":{"type":"string","enum":["fix_rule","fix_batch","fix_recipe","show_where","explain_rule","open_details","show_list","rescan","change_ai","snooze_rule","accept_rule","open_watch","investigate","close_watch","remind_rule","write_up","what_if"]},"ruleId":{"type":["string","null"],"minLength":1,"maxLength":32},"signalId":{"type":["string","null"],"minLength":1,"maxLength":48},"when":{"type":["string","null"],"enum":["tomorrow","sunday",null]},"ruleIds":{"type":["array","null"],"maxItems":16,"items":{"type":"string","minLength":1,"maxLength":32}}}}}}}"#;

/// CHECKUP_JSON_SCHEMA in packages/core/src/explainer/schemas.ts: a 300-character summary and at most ten 160-character step lines.
pub const CHECKUP: &str = r#"{"type":"object","additionalProperties":false,"required":["summary","stepLines"],"properties":{"summary":{"type":"string","maxLength":300},"stepLines":{"type":"array","maxItems":10,"items":{"type":"object","additionalProperties":false,"required":["ruleId","line"],"properties":{"ruleId":{"type":"string","minLength":1,"maxLength":32},"line":{"type":"string","maxLength":160}}}}}}"#;

/// The schema text for a task, as one line of JSON.
pub fn for_task(task: Task) -> &'static str {
    match task {
        Task::Explain => EXPLAIN,
        Task::Prioritise => PRIORITISE,
        Task::Ask => ASK,
        Task::Watch => WATCH,
        Task::Chat => CHAT,
        Task::Checkup => CHECKUP,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_schema_is_a_closed_object() {
        for task in [
            Task::Explain,
            Task::Prioritise,
            Task::Ask,
            Task::Watch,
            Task::Chat,
            Task::Checkup,
        ] {
            let schema: serde_json::Value = serde_json::from_str(for_task(task)).unwrap();
            assert_eq!(schema["type"], "object");
            assert_eq!(schema["additionalProperties"], false);
            assert!(schema["required"].as_array().is_some_and(|r| !r.is_empty()));
        }
    }

    #[test]
    fn the_checkup_schema_requires_both_keys_and_caps_the_summary_and_the_lines() {
        let schema: serde_json::Value = serde_json::from_str(CHECKUP).unwrap();
        assert_eq!(
            schema["required"],
            serde_json::json!(["summary", "stepLines"])
        );
        assert_eq!(schema["properties"]["summary"]["maxLength"], 300);
        let lines = &schema["properties"]["stepLines"];
        assert_eq!(lines["maxItems"], 10);
        assert_eq!(lines["items"]["additionalProperties"], false);
        assert_eq!(
            lines["items"]["required"],
            serde_json::json!(["ruleId", "line"])
        );
        assert_eq!(lines["items"]["properties"]["line"]["maxLength"], 160);
    }

    #[test]
    fn the_chat_schema_closes_the_intent_kinds_and_allows_null_ids_and_when() {
        let schema: serde_json::Value = serde_json::from_str(CHAT).unwrap();
        let intent = &schema["properties"]["intents"]["items"];
        assert_eq!(schema["properties"]["intents"]["maxItems"], 3);
        assert_eq!(intent["additionalProperties"], false);
        assert_eq!(
            intent["required"],
            serde_json::json!(["kind", "ruleId", "signalId", "when", "ruleIds"])
        );
        assert_eq!(
            intent["properties"]["kind"]["enum"]
                .as_array()
                .map(Vec::len),
            Some(17)
        );
        assert!(
            intent["properties"]["kind"]["enum"]
                .as_array()
                .is_some_and(|kinds| kinds.contains(&serde_json::json!("fix_recipe")))
        );
        let nullable = serde_json::json!(["string", "null"]);
        assert_eq!(intent["properties"]["ruleId"]["type"], nullable);
        assert_eq!(intent["properties"]["signalId"]["type"], nullable);
        assert_eq!(intent["properties"]["signalId"]["maxLength"], 48);
        assert_eq!(intent["properties"]["when"]["type"], nullable);
        assert_eq!(
            intent["properties"]["when"]["enum"],
            serde_json::json!(["tomorrow", "sunday", null])
        );
        let rule_ids = &intent["properties"]["ruleIds"];
        assert_eq!(rule_ids["type"], serde_json::json!(["array", "null"]));
        assert_eq!(rule_ids["maxItems"], 16);
        assert_eq!(
            rule_ids["items"],
            serde_json::json!({"type": "string", "minLength": 1, "maxLength": 32})
        );
    }
}
