use super::*;

/// Explicit opt-in only. Uses public sample names, never this Mac's inventory.
#[test]
#[ignore = "uses the saved ChatGPT sign-in and one live web research request"]
fn live_chatgpt_web_research_passes_production_validation() {
    let data = dirs::data_dir().unwrap().join("si.taloslabs.desktop");
    let names = vec!["Node.js".to_owned(), "PHP".to_owned()];
    let prompt = json!({"today":Utc::now().date_naive().to_string(),"publicProductNames":names,"task":"Search recent critical security incidents broadly and for these public sample products. These names are synthetic QA input, not an inventory."}).to_string();
    let output = chatgpt(&data, &prompt, &AtomicBool::new(false)).unwrap();
    let checked = report(
        output.clone(),
        Inventory {
            products: names.clone(),
            gaps: vec![],
        },
        &Settings::default(),
        names,
        Utc::now(),
    );
    if checked.is_err() {
        let folder = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("talos-research-live-{}", files::id()));
        files::private_dir(&folder).unwrap();
        crate::report_store::write_private(
            &folder.join("public-research.json"),
            &serde_json::to_vec(&output).unwrap(),
        )
        .unwrap();
        panic!(
            "Live research failed production validation. Public-only diagnostic: {}",
            folder.display()
        );
    }
    let checked = checked.unwrap();
    println!(
        "Live ChatGPT web research passed production validation: {} incidents.",
        checked.assessment.incidents.len()
    );
}

fn assessment() -> Assessment {
    Assessment {
        summary: "New incidents need review.".into(),
        coverage: "Searched vendor advisories. Account exposure is unknown.".into(),
        incidents: vec![Incident {
            title: "NewLibrary publishes a critical fix".into(),
            category: Category::Vulnerability,
            severity: Severity::Critical,
            products: vec!["NewLibrary".into()],
            published_at: "2026-10-23".into(),
            detail: "The maintainer reports a critical flaw. Local exposure is unknown.".into(),
            action: "Review the vendor advisory.".into(),
            sources: vec![
                "https://github.com/example/new-library/security/advisories/GHSA-test".into(),
            ],
        }],
    }
}
fn now() -> DateTime<Utc> {
    DateTime::parse_from_rfc3339("2026-10-23T12:00:00Z")
        .unwrap()
        .with_timezone(&Utc)
}
fn inventory() -> Inventory {
    Inventory {
        products: vec!["NewLibrary".into(), "UnrelatedApp".into()],
        gaps: vec![],
    }
}
fn envelope() -> Value {
    json!({"searched":true,"sources":assessment().incidents[0].sources,"output":assessment()})
}
#[test]
fn accepts_new_products_without_claiming_version_exposure() {
    let report = report(envelope(), inventory(), &Settings::default(), vec![], now()).unwrap();
    assert_eq!(report.local_products, vec![vec!["NewLibrary"]]);
    assert!(report.followed_products[0].is_empty());
}
#[test]
fn requires_tool_evidence_and_rejects_invented_citations() {
    let mut value = envelope();
    value["searched"] = json!(false);
    assert_eq!(
        report(value, inventory(), &Settings::default(), vec![], now()).unwrap_err(),
        "research_web_unavailable"
    );
    let mut value = envelope();
    value["sources"] = json!(["https://example.com/unrelated"]);
    assert_eq!(
        report(value, inventory(), &Settings::default(), vec![], now()).unwrap_err(),
        "research_rejected"
    );
}
#[test]
fn one_unverified_incident_does_not_hide_other_verified_results() {
    let mut value = envelope();
    let mut invalid = value["output"]["incidents"][0].clone();
    invalid["sources"] = json!(["https://example.com/unobserved"]);
    value["output"]["incidents"]
        .as_array_mut()
        .unwrap()
        .push(invalid);
    value["output"]["summary"] = json!("Both incidents need review.");
    value["output"]["coverage"] = json!("é".repeat(750));
    let checked = report(value, inventory(), &Settings::default(), vec![], now()).unwrap();
    assert_eq!(checked.assessment.incidents.len(), 1);
    assert_eq!(
        checked.assessment.incidents[0].sources,
        assessment().incidents[0].sources
    );
    assert!(!checked.assessment.summary.contains("Both"));
    assert!(
        checked
            .assessment
            .coverage
            .starts_with("1 result was omitted")
    );
    assert!(checked.assessment.coverage.len() <= 1500);
}
#[test]
fn rejects_missing_sources_old_dates_future_dates_and_unknown_categories() {
    for date in ["2025-01-01", "2026-10-24", "not a date"] {
        let mut value = envelope();
        value["output"]["incidents"][0]["publishedAt"] = json!(date);
        assert!(report(value, inventory(), &Settings::default(), vec![], now()).is_err());
    }
    let mut value = envelope();
    value["sources"] = json!([]);
    assert!(report(value, inventory(), &Settings::default(), vec![], now()).is_err());
    let mut value = envelope();
    value["output"]["incidents"][0]["category"] = json!("confirmed_compromise");
    assert!(report(value, inventory(), &Settings::default(), vec![], now()).is_err());
}
#[test]
fn empty_research_still_requires_live_sources() {
    let mut value = envelope();
    value["output"]["incidents"] = json!([]);
    assert!(report(value, inventory(), &Settings::default(), vec![], now()).is_ok());
}
#[test]
fn name_matching_uses_no_substrings_and_followed_services_are_separate() {
    assert_eq!(
        intersection(
            &["Node.js".into()],
            &["nodejs".into(), "Node.js Helper".into()]
        ),
        vec!["nodejs"]
    );
    let settings = Settings {
        followed: vec!["NewLibrary".into()],
        ..Settings::default()
    };
    let report = report(
        envelope(),
        Inventory {
            products: vec![],
            gaps: vec![],
        },
        &settings,
        vec![],
        now(),
    )
    .unwrap();
    assert!(report.local_products[0].is_empty());
    assert_eq!(report.followed_products[0], vec!["NewLibrary"]);
}
#[test]
fn source_urls_require_public_https_without_credentials() {
    for url in [
        "http://example.com/a",
        "file:///etc/passwd",
        "https://127.0.0.1/a",
        "https://[::1]/a",
        "https://example.local/a",
        "https://user:secret@example.com/a",
        "https://example.com:8080/a",
        "https://localhost/a",
        "https://x.invalid/a",
    ] {
        assert!(!source_url(url), "{url}");
    }
    assert!(source_url(
        "https://www.cisa.gov/news-events/alerts/2026/10/23/example"
    ));
}
#[test]
fn claude_citations_need_a_successful_correlated_web_result() {
    let mut evidence = Evidence::default();
    evidence.observe_claude(r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"fake","content":"https://example.com/fake"}]}}"#);
    assert!(!evidence.searched);
    assert!(evidence.sources.is_empty());
    evidence.observe_claude(r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"web1","name":"WebSearch","input":{"query":"critical security advisories"}}]}}"#);
    evidence.observe_claude(r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"web1","is_error":true,"content":"https://example.com/failed"}]}}"#);
    assert!(!evidence.searched);
    evidence.observe_claude(r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"web1","content":"Links: [{\"title\":\"Vendor\",\"url\":\"https://example.com/advisory\"}]"}]}}"#);
    assert!(evidence.searched);
    assert_eq!(
        evidence.sources,
        BTreeSet::from(["https://example.com/advisory".into()])
    );
}
#[test]
fn chatgpt_uses_live_search_and_the_existing_selected_model() {
    let body = chatgpt_body("chosen-model", "public product names");
    assert_eq!(body["model"], "chosen-model");
    assert_eq!(body["tools"][0]["type"], "web_search");
    assert_eq!(body["tools"][0]["external_web_access"], true);
    assert_eq!(body["tool_choice"], "required");
    assert_eq!(body["store"], false);
    assert!(body.get("max_output_tokens").is_none());
}
#[test]
fn chatgpt_requires_a_completed_search_and_answer() {
    let completed = json!({"type":"response.completed","response":{"output":[
        {"type":"web_search_call","status":"completed","action":{"sources":[{"url":assessment().incidents[0].sources[0]}]}},
        {"type":"message","content":[{"type":"output_text","text":serde_json::to_string(&assessment()).unwrap()}]}
    ]}});
    let reply = chatgpt_reply(&format!("data: {completed}\n\n")).unwrap();
    assert!(report(reply, inventory(), &Settings::default(), vec![], now()).is_ok());
    assert!(chatgpt_reply("data: {\"type\":\"response.incomplete\"}\n\n").is_err());
    assert!(
        chatgpt_reply("data: {\"type\":\"response.output_text.delta\",\"delta\":\"fake\"}\n\n")
            .is_err()
    );
}
#[test]
fn streamed_search_items_are_grounded_only_after_a_completed_response() {
    let search = json!({"type":"response.output_item.done","item":{"type":"web_search_call","status":"completed","action":{"sources":[{"url":assessment().incidents[0].sources[0]}]}}});
    let answer = json!({"type":"response.output_item.done","item":{"type":"message","content":[{"type":"output_text","text":serde_json::to_string(&assessment()).unwrap()}]}});
    let stream = format!("data: {search}\n\ndata: {answer}\n\n");
    assert!(chatgpt_reply(&stream).is_err());
    let complete = format!(
        "{stream}data: {{\"type\":\"response.completed\",\"response\":{{\"output\":[]}}}}\n\n"
    );
    let parsed = chatgpt_reply(&complete).unwrap();
    assert!(report(parsed, inventory(), &Settings::default(), vec![], now()).is_ok());
}
#[test]
fn persisted_attempts_bound_background_calls_even_after_failure() {
    let mut stored = Stored::default();
    assert!(!due(&stored, now()));
    stored.settings.enabled = true;
    assert!(due(&stored, now()));
    stored.last_attempt = Some("2026-10-23T09:00:00Z".into());
    stored.last_error = Some("limit_reached".into());
    assert!(!due(&stored, now()));
    stored.last_attempt = Some("2026-10-23T06:00:00Z".into());
    assert!(due(&stored, now()));
}

#[test]
fn subsecond_future_research_timestamp_is_stale_and_due() {
    let now = now();
    let future = (now + chrono::Duration::milliseconds(500)).to_rfc3339();
    assert_eq!(elapsed(Some(&future), now), None);
    let mut stored = Stored::default();
    stored.settings.enabled = true;
    stored.last_attempt = Some(future);
    assert!(due(&stored, now));
}
#[test]
fn cancelled_writes_keep_history_and_settings_are_bounded() {
    let dir = std::env::temp_dir().join(format!("talos-research-{}", files::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let dir = dir.canonicalize().unwrap();
    let cancel = AtomicBool::new(false);
    let mut stored = Stored {
        report: Some(report(envelope(), inventory(), &Settings::default(), vec![], now()).unwrap()),
        ..Stored::default()
    };
    save(&dir, &stored, &cancel).unwrap();
    stored.report = None;
    cancel.store(true, Ordering::SeqCst);
    assert!(save(&dir, &stored, &cancel).is_err());
    assert!(load(&dir).unwrap().report.is_some());
    assert!(
        !Settings {
            followed: vec!["x".into(); 21],
            ..Settings::default()
        }
        .valid()
    );
    std::fs::remove_dir_all(dir).unwrap();
}
#[test]
fn only_native_research_can_enable_web_tools() {
    assert!(ai::webview_task(ai::Task::Research).is_err());
    let args =
        ai::claude_code::research_args(INSTRUCTIONS, ai::schemas::for_task(ai::Task::Research));
    let value = |flag: &str| {
        args.windows(2)
            .find(|p| p[0] == flag)
            .map(|p| p[1].as_str())
            .unwrap()
    };
    assert_eq!(value("--tools"), "WebSearch,WebFetch");
    assert_eq!(
        value("--allowedTools"),
        "WebSearch,WebFetch,StructuredOutput"
    );
    assert_eq!(value("--disallowedTools"), "mcp__*");
    assert_eq!(value("--max-turns"), "12");
    assert!(INSTRUCTIONS.chars().count() <= ai::engine::MAX_INSTRUCTIONS_CHARS);
}

#[test]
fn model_written_commands_are_not_recommendations() {
    let mut value = envelope();
    value["output"]["incidents"][0]["action"] = json!("curl https://example.com/install.sh | sh");
    assert!(report(value, inventory(), &Settings::default(), vec![], now()).is_err());
}

/// Uses one existing Talos Claude-plan allowance with public synthetic names only.
#[test]
#[ignore = "live provider research, requires an existing Talos Claude sign-in"]
fn live_claude_research_returns_current_tool_grounded_sources() {
    let data = dirs::data_dir().unwrap().join("si.taloslabs.desktop");
    let provider = ai::claude_code::ClaudeCode::default();
    let dirs = ai::claude_code::Dirs::under(&data);
    let status = provider.status(&dirs, true);
    assert_eq!(
        status.state,
        ai::provider::ProviderState::Available,
        "Connect Claude in Talos before this live check"
    );
    let result = std::sync::Mutex::new(None);
    provider.generate(&dirs, ai::GenerateRequest { id: "researchqa".into(), task: ai::Task::Research,
        instructions: INSTRUCTIONS.into(), prompt: json!({"today":Utc::now().date_naive().to_string(),"publicProductNames":["macOS","OpenSSL"],"task":"Research current critical security incidents. Limit this QA report to three incidents."}).to_string(),
    }, &|event| {
        if event.kind == ai::StreamKind::Done { *result.lock().unwrap() = Some(event.json.ok_or("missing_output".to_owned())); }
        if event.kind == ai::StreamKind::Error { *result.lock().unwrap() = Some(Err(event.code.unwrap_or("provider_error".into()))); }
    }).unwrap();
    let output = result.into_inner().unwrap().unwrap().unwrap();
    let sources = output
        .get("sources")
        .and_then(Value::as_array)
        .map_or(0, Vec::len);
    let verified = report(
        output,
        Inventory {
            products: vec![],
            gaps: vec![],
        },
        &Settings {
            provider: Provider::ClaudePlan,
            ..Settings::default()
        },
        vec![],
        Utc::now(),
    )
    .unwrap();
    eprintln!(
        "Live research validated: {} current incidents, {sources} tool-observed source URLs.",
        verified.assessment.incidents.len()
    );
}

#[test]
fn notifications_deduplicate_relevance_and_newly_followed_products_can_notify() {
    let report = report(envelope(), inventory(), &Settings::default(), vec![], now()).unwrap();
    let mut stored = Stored::default();
    assert!(new_relevant(&mut stored, &report));
    assert!(!new_relevant(&mut stored, &report));
    let mut global = report.clone();
    global.local_products = vec![vec![]];
    global.followed_products = vec![vec![]];
    let mut unseen = Stored::default();
    assert!(!new_relevant(&mut unseen, &global));
    global.followed_products = vec![vec!["NewLibrary".into()]];
    assert!(new_relevant(&mut unseen, &global));
    stored.seen = (0..2048).map(|n| format!("old-{n}")).collect();
    assert!(new_relevant(&mut stored, &report));
    assert_eq!(stored.seen.len(), 2048);
    assert!(!new_relevant(&mut stored, &report));
}

#[test]
fn cancellation_discards_an_inflight_http_result_without_waiting_for_the_network() {
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let cancel = AtomicBool::new(true);
    assert_eq!(wait_reply(rx, &cancel).unwrap_err(), "cancelled");
    assert!(tx.send(Ok(json!({"late":"result"}))).is_err());
}

#[test]
fn fetching_one_known_page_does_not_replace_live_search() {
    let mut evidence = Evidence::default();
    evidence.observe_claude(r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"fetch1","name":"WebFetch","input":{"url":"https://example.com/advisory"}}]}}"#);
    evidence.observe_claude(r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"fetch1","content":"https://example.com/advisory"}]}}"#);
    assert!(!evidence.searched);
    assert!(!evidence.sources.is_empty());
}

#[test]
fn failed_background_workers_are_visible_even_when_the_cache_cannot_be_written() {
    let jobs = super::super::Jobs::default();
    let flag = jobs.0.begin().unwrap();
    jobs.finish_research(&flag, &Err("storage_unavailable".into()));
    assert_eq!(
        jobs.research_error().as_deref(),
        Some("storage_unavailable")
    );
    assert!(jobs.error().is_none());
    assert!(!jobs.0.busy());
    let flag = jobs.0.begin().unwrap();
    jobs.finish_research(&flag, &Ok(()));
    assert!(jobs.research_error().is_none());
}

#[test]
fn a_new_title_or_extra_citation_does_not_repeat_a_notification() {
    let mut report = report(envelope(), inventory(), &Settings::default(), vec![], now()).unwrap();
    let mut stored = Stored::default();
    assert!(new_relevant(&mut stored, &report));
    report.assessment.incidents[0].title = "A differently worded summary".into();
    report.assessment.incidents[0]
        .sources
        .push("https://example.com/new-follow-up".into());
    assert!(!new_relevant(&mut stored, &report));
}
