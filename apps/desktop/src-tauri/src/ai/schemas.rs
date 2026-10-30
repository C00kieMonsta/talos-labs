//! Native output schemas for explanation and research. The webview never supplies a schema.
//! tests/explainer_schemas_contract.rs pins the explanation schemas to the core fixture.

use super::protocol::Task;

pub const EXPLAIN: &str = r#"{"type":"object","additionalProperties":false,"required":["ruleId","whyItMattersForYou","whatCouldHappen","urgency"],"properties":{"ruleId":{"type":"string","minLength":1,"maxLength":32},"whyItMattersForYou":{"type":"string"},"whatCouldHappen":{"type":"string"},"urgency":{"type":"string","enum":["today","this_week","when_convenient"]}}}"#;

pub const PRIORITISE: &str = r#"{"type":"object","additionalProperties":false,"required":["order","reasons","startWith"],"properties":{"order":{"type":"array","items":{"type":"string","minLength":1,"maxLength":32}},"reasons":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["ruleId","reason"],"properties":{"ruleId":{"type":"string","minLength":1,"maxLength":32},"reason":{"type":"string"}}}},"startWith":{"type":"array","items":{"type":"string","minLength":1,"maxLength":32}}}}"#;

pub const ASK: &str = r#"{"type":"object","additionalProperties":false,"required":["answer","relatedRuleIds","outsideScope"],"properties":{"answer":{"type":"string"},"relatedRuleIds":{"type":"array","items":{"type":"string","minLength":1,"maxLength":32}},"outsideScope":{"type":"boolean"}}}"#;

/// WATCH_JSON_SCHEMA in packages/core/src/explainer/schemas.ts: every id list is a closed enum
/// (SIGNAL_IDS for basedOn, the model-choosable probes, ACTION_IDS), so a rule id cannot pass.
pub const WATCH: &str = r#"{"type":"object","additionalProperties":false,"required":["rating","ratingReason","basedOn","probes","actions"],"properties":{"rating":{"type":"string","enum":["calm","keep_an_eye","act_now"]},"ratingReason":{"type":"string","maxLength":120},"basedOn":{"type":"array","maxItems":6,"items":{"type":"string","enum":["sig.persistence_set","sig.persistence_new","sig.persistence_unsigned","sig.persistence_in_temp_or_hidden","sig.helper_tools_count","sig.login_items_count","sig.listener_set","sig.listener_new_ports","sig.established_count","sig.remote_access_on","sig.guest_share","sig.share_count","sig.firewall","sig.gatekeeper","sig.sip","sig.boot_args_set","sig.xprotect_present","sig.xprotect_version","sig.xprotect_remediator_version","sig.xprotect_scans_enabled","sig.admin_count","sig.user_count","sig.hidden_user_count","sig.autologin","sig.profiles_count","sig.mdm_enrolled","sig.managed_prefs_count","sig.sysext_count","sig.kext_count","sig.dns_manual","sig.proxy_on","sig.pac_url_set","sig.resolvers","sig.hosts_changed","sig.authorized_keys_changed","sig.sshd_config_changed","sig.backup_auto","sig.backup_destinations","sig.backup_age_days","sig.cron_lines","sig.at_jobs","sig.legacy_startup_count","sig.lockdown_mode","sig.sudoers_d_count","sig.pam_sudo_changed","sig.remote_logins","sig.load_avg","sig.disk_free_pct","sig.on_battery","sig.pending_updates","sig.broad_extension_count","sig.shell_startup_changed","sig.system_shell_files_count","sig.paths_d_changed","sig.path_dir_writable_count","sig.app_set","sig.app_new_unquarantined","sig.app_new_unsigned","sig.library_apps_count","sig.airdrop_everyone","sig.internet_sharing_on","sig.launch_label_masquerade","sig.launch_label_masquerade_unsigned","sig.login_hook_set","sig.dyld_insert_set","sig.authenticated_root","sig.pam_auth_changed"]}},"probes":{"type":"array","maxItems":3,"items":{"type":"object","additionalProperties":false,"required":["probeId","reason"],"properties":{"probeId":{"type":"string","enum":["probe.platform_integrity","probe.firewall","probe.malware_protection","probe.remote_access","probe.file_sharing","probe.listeners","probe.accounts","probe.persistence","probe.network_config","probe.hosts","probe.profiles","probe.system_extensions","probe.backup","probe.lockdown_mode","probe.sudo_config","probe.host_metrics","probe.updates","probe.scheduled_jobs","probe.logins","probe.shell_startup","probe.apps","probe.library_apps","probe.exposure","probe.hooks"]},"reason":{"type":"string","maxLength":300}}}},"actions":{"type":"array","maxItems":3,"items":{"type":"object","additionalProperties":false,"required":["actionId","sentence"],"properties":{"actionId":{"type":"string","enum":["act.disconnect_network","act.block_incoming","act.do_not_power_off","act.note_what_you_saw","act.do_not_wait","act.stop_background_program","act.review_background_programs","act.turn_off_remote_access","act.stop_guest_sharing","act.turn_on_firewall","act.turn_on_builtin_protection","act.report","act.change_passwords","act.review_apple_account_devices","act.turn_on_2fa","act.scan_or_reinstall","act.check_backup_before_restore","act.update_now","act.do_not_pay","act.lockdown_mode","act.reconnect_and_watch","act.lessons_learned","act.run_full_checkup","act.get_help","act.limit_airdrop","act.stop_internet_sharing"]},"sentence":{"type":"string","maxLength":300}}}}}}"#;

/// CHAT_JSON_SCHEMA in packages/core/src/explainer/schemas.ts: the seventeen intent kinds, a nullable ruleId,
/// a nullable signalId, a nullable `when` (tomorrow or sunday) and the fix_recipe's nullable `ruleIds` (16 at most).
pub const CHAT: &str = r#"{"type":"object","additionalProperties":false,"required":["reply","relatedRuleIds","outsideScope","intents"],"properties":{"reply":{"type":"string"},"relatedRuleIds":{"type":"array","items":{"type":"string","minLength":1,"maxLength":32}},"outsideScope":{"type":"boolean"},"intents":{"type":"array","maxItems":3,"items":{"type":"object","additionalProperties":false,"required":["kind","ruleId","signalId","when","ruleIds"],"properties":{"kind":{"type":"string","enum":["fix_rule","fix_batch","fix_recipe","show_where","explain_rule","open_details","show_list","rescan","change_ai","snooze_rule","accept_rule","open_watch","investigate","close_watch","remind_rule","write_up","what_if"]},"ruleId":{"type":["string","null"],"minLength":1,"maxLength":32},"signalId":{"type":["string","null"],"minLength":1,"maxLength":48},"when":{"type":["string","null"],"enum":["tomorrow","sunday",null]},"ruleIds":{"type":["array","null"],"maxItems":16,"items":{"type":"string","minLength":1,"maxLength":32}}}}}}}"#;

/// CHECKUP_JSON_SCHEMA in packages/core/src/explainer/schemas.ts: a 300-character summary and at most ten 160-character step lines.
pub const CHECKUP: &str = r#"{"type":"object","additionalProperties":false,"required":["summary","stepLines"],"properties":{"summary":{"type":"string","maxLength":300},"stepLines":{"type":"array","maxItems":10,"items":{"type":"object","additionalProperties":false,"required":["ruleId","line"],"properties":{"ruleId":{"type":"string","minLength":1,"maxLength":32},"line":{"type":"string","maxLength":160}}}}}}"#;

pub const EMAIL_REVIEW: &str = r#"{"type":"object","additionalProperties":false,"required":["status","summary","evidence"],"properties":{"status":{"type":"string","enum":["needs_review","no_specific_concern","insufficient_evidence"]},"summary":{"type":"string","maxLength":240},"evidence":{"type":"array","maxItems":3,"items":{"type":"object","additionalProperties":false,"required":["field","quote"],"properties":{"field":{"type":"string","enum":["subject","sender","dateReceived","body"]},"quote":{"type":"string","minLength":1,"maxLength":180}}}}}}"#;

pub const SECURITY_BRIEFING: &str = r#"{"type":"object","additionalProperties":false,"required":["summary","sources"],"properties":{"summary":{"type":"string","maxLength":320},"sources":{"type":"array","maxItems":4,"items":{"type":"string","enum":["settings","files","software","watch"]}}}}"#;

pub const PASSWORD_REVIEW: &str = include_str!("../password_review/ai-schema.json");

/// The schema text for a task, as one line of JSON.
pub fn for_task(task: Task) -> &'static str {
    match task {
        Task::Explain => EXPLAIN,
        Task::Prioritise => PRIORITISE,
        Task::Ask => ASK,
        Task::Watch => WATCH,
        Task::Chat => CHAT,
        Task::Checkup => CHECKUP,
        Task::EmailReview => EMAIL_REVIEW,
        Task::SecurityBriefing => SECURITY_BRIEFING,
        Task::PasswordReview => PASSWORD_REVIEW,
        Task::Research => include_str!("../advisories/research-schema.json"),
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
            Task::EmailReview,
            Task::SecurityBriefing,
            Task::PasswordReview,
            Task::Research,
        ] {
            let schema: serde_json::Value = serde_json::from_str(for_task(task)).unwrap();
            assert_eq!(schema["type"], "object");
            assert_eq!(schema["additionalProperties"], false);
            assert!(schema["required"].as_array().is_some_and(|r| !r.is_empty()));
        }
    }

    #[test]
    fn the_watch_schema_closes_every_id_list_to_the_ids_the_validator_accepts() {
        use crate::watch::{ActionId, ProbeId, SignalId};
        let schema: serde_json::Value = serde_json::from_str(WATCH).unwrap();
        let words = |value: &serde_json::Value| -> Vec<String> {
            value
                .as_array()
                .unwrap()
                .iter()
                .map(|w| w.as_str().unwrap().to_owned())
                .collect()
        };
        let props = &schema["properties"];
        let based_on = words(&props["basedOn"]["items"]["enum"]);
        let signals: Vec<String> = SignalId::ALL.iter().map(|s| s.as_str().into()).collect();
        assert_eq!(based_on, signals);
        assert!(!based_on.iter().any(|w| w.starts_with("TL-")), "no rule id");
        let probes = words(&props["probes"]["items"]["properties"]["probeId"]["enum"]);
        let model: Vec<String> = crate::watch::context::model_probes()
            .iter()
            .map(|p| p.as_str().into())
            .collect();
        assert_eq!(probes, model);
        assert!(!probes.contains(&ProbeId::SshKeys.as_str().to_owned()));
        let actions = words(&props["actions"]["items"]["properties"]["actionId"]["enum"]);
        let all: Vec<String> = ActionId::ALL.iter().map(|a| a.as_str().into()).collect();
        assert_eq!(actions, all);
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
