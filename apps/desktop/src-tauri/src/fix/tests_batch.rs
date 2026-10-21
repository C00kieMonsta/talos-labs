use std::time::{Duration, Instant};

use super::FixError;
use super::batch::*;
use super::catalog::{Arg, Choice, FixBin, FixSpec, Reversible, Secret, Step, spec_for};
use super::plan::{Bound, PLAN_TTL, Plan, PlanStore, Running, Stored};
use super::run::FixPhase;
use crate::state::SectionKey;

fn tokens(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|s| (*s).to_owned()).collect()
}

fn plan(rule: &str) -> Plan {
    Plan::new(spec_for(rule).unwrap(), Bound::default(), None)
}

fn batch(items: Vec<Plan>) -> BatchPlan {
    BatchPlan {
        id: super::plan::new_id(),
        items,
        created: Instant::now(),
    }
}

fn temp_dir(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("talos-batch-{name}-{}", super::plan::new_id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn preview_batch_applies_the_batch_rules() {
    let err = |rules: &[&str]| preview_batch(&tokens(rules)).err();
    assert_eq!(
        err(&["TL-MAC-013", "TL-MAC-013"]),
        Some(FixError::InvalidChoice)
    );
    assert_eq!(
        err(&["TL-MAC-013", "TL-MAC-025"]),
        Some(FixError::InvalidChoice)
    );
    assert_eq!(err(&["TL-MAC-029"]), Some(FixError::InvalidChoice));
    assert_eq!(err(&[]), Some(FixError::InvalidChoice));
    assert_eq!(
        err(&["TL-MAC-013", "TL-MAC-001"]),
        Some(FixError::NotInCatalog)
    );
    assert_eq!(
        err(&["TL-MAC-002"]),
        Some(FixError::NotInCatalog),
        "a pane route never batches"
    );
    assert_eq!(
        err(&["watch.stop_user_agent"]),
        Some(FixError::NotInCatalog)
    );
}

#[test]
fn preview_batch_keeps_catalog_order_and_unions_recheck() {
    let plan = preview_batch(&tokens(&["TL-MAC-032", "TL-MAC-013"])).unwrap();
    let order: Vec<&str> = plan.items.iter().map(|p| p.spec.rule).collect();
    assert_eq!(order, ["TL-MAC-013", "TL-MAC-032"]);
    let json = serde_json::to_value(plan.wire()).unwrap();
    assert!(json.get("needsPassword").is_none());
    assert_eq!(
        json["recheck"],
        serde_json::json!(["screenLock", "remoteAccess"])
    );
    assert_eq!(json["items"][0]["ruleId"], "TL-MAC-013");
    assert_eq!(json["items"][1]["lines"][0]["privilege"], "user");
    assert_eq!(
        json["items"][1]["recheck"],
        serde_json::json!(["remoteAccess"])
    );
    assert_eq!(json["excluded"], serde_json::json!([]));
    assert_eq!(json["planId"].as_str().unwrap().len(), 32);
    assert!(json["expiresAt"].as_str().unwrap().ends_with('Z'));
}

#[test]
fn stored_kinds_reject_each_other_and_share_the_running_slot() {
    let store = PlanStore::default();
    let batch_id = store.insert_batch(batch(vec![plan("TL-MAC-013")])).plan_id;
    let single_id = store.insert(plan("TL-MAC-032")).plan_id;
    let (stored, _running) = store.start(&batch_id).unwrap();
    assert!(matches!(stored, Stored::Batch(_)));
    assert_eq!(
        store.start(&single_id).err(),
        Some(FixError::Busy),
        "single while a batch runs"
    );
    assert_eq!(
        stored.into_single().err(),
        Some(FixError::PlanExpired),
        "fix_apply on a batch id"
    );
    store.finish(&batch_id);
    assert_eq!(
        store.start(&batch_id).err(),
        Some(FixError::PlanExpired),
        "a batch id runs once"
    );
    let (stored, _running) = store.start(&single_id).unwrap();
    assert!(matches!(stored, Stored::Single(_)));
    let other_batch = store.insert_batch(batch(vec![plan("TL-MAC-013")])).plan_id;
    assert_eq!(
        store.start(&other_batch).err(),
        Some(FixError::Busy),
        "batch while a single runs"
    );
    assert_eq!(
        stored.into_batch().err(),
        Some(FixError::PlanExpired),
        "fix_apply_batch on a single id"
    );
    store.finish(&single_id);
    assert!(store.start(&other_batch).is_ok());
    store.finish(&other_batch);
}

#[test]
fn a_batch_id_expires() {
    let store = PlanStore::default();
    let mut stale = batch(vec![plan("TL-MAC-013")]);
    stale.created = Instant::now() - PLAN_TTL - Duration::from_secs(1);
    assert!(stale.expired());
    let id = store.insert_batch(stale).plan_id;
    assert_eq!(store.start(&id).err(), Some(FixError::PlanExpired));
    assert!(!store.is_running());
}

/// A user-level spec that only touches the temp dir bound as `SshDir`.
static CHMOD_DIR: FixSpec = FixSpec {
    rule: "TL-TEST-DIR",
    steps: &[Step {
        bin: FixBin::Chmod,
        args: &[Arg::Lit("700"), Arg::SshDir],
        tolerate_exit: None,
        per_key: false,
        stdin: None,
    }],
    choice: Choice::AllSshKeys,
    secret: Secret::None,
    reversible: Reversible::No,
    recheck: &[SectionKey::Ssh],
    previous: None,
    expect: "",
};

fn dir_item(dir: &std::path::Path) -> Plan {
    let bound = Bound {
        ssh_dir: Some(dir.to_path_buf()),
        ..Bound::default()
    };
    Plan::new(&CHMOD_DIR, bound, None)
}

#[test]
fn user_level_items_run_one_by_one_with_item_status() {
    let dir = temp_dir("apply");
    let missing = dir.join("missing");
    let plan = batch(vec![dir_item(&dir), dir_item(&missing), dir_item(&dir)]);
    let seen = std::sync::Mutex::new(Vec::new());
    let running = std::sync::Arc::new(Running::default());
    let outcome = apply_batch(&plan, &running, &|s| seen.lock().unwrap().push(s)).unwrap();
    assert!(!outcome.ok);
    assert_eq!(outcome.error, None);
    let statuses: Vec<ItemStatus> = outcome.items.iter().map(|i| i.status).collect();
    assert_eq!(
        statuses,
        [ItemStatus::Done, ItemStatus::Failed, ItemStatus::Done]
    );
    assert_eq!(outcome.items[1].error, Some(FixError::CommandFailed));
    assert_eq!(outcome.items[1].step, Some(0));
    let items: Vec<Option<usize>> = seen.lock().unwrap().iter().map(|s| s.item).collect();
    assert_eq!(items, [Some(0), Some(1), Some(2)]);
    assert!(
        seen.lock()
            .unwrap()
            .iter()
            .all(|s| s.phase == FixPhase::Running)
    );
    let json = serde_json::to_value(&seen.lock().unwrap()[0]).unwrap();
    assert_eq!(json["item"], 0);
    assert_eq!(json["phase"], "running");
    assert_eq!(
        serde_json::to_value(&outcome).unwrap(),
        serde_json::json!({
            "ok": false,
            "items": [
                { "ruleId": "TL-TEST-DIR", "status": "done", "error": null, "step": null },
                { "ruleId": "TL-TEST-DIR", "status": "failed", "error": "command_failed", "step": 0 },
                { "ruleId": "TL-TEST-DIR", "status": "done", "error": null, "step": null }
            ],
            "error": null
        })
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn cancel_before_the_run_leaves_every_item_not_run() {
    let dir = temp_dir("cancel");
    let plan = batch(vec![dir_item(&dir), dir_item(&dir)]);
    let running = std::sync::Arc::new(Running::default());
    running.cancel();
    let seen = std::sync::Mutex::new(0);
    let outcome = apply_batch(&plan, &running, &|_| *seen.lock().unwrap() += 1).unwrap();
    assert!(!outcome.ok);
    assert_eq!(outcome.error, None);
    assert!(outcome.items.iter().all(|i| i.status == ItemStatus::NotRun));
    assert_eq!(*seen.lock().unwrap(), 0, "no status for an item not run");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn item_steps_expand_per_key_steps_in_order() {
    let spec = spec_for("TL-MAC-030").unwrap();
    let bound = Bound {
        ssh_dir: Some("/Users/alice/.ssh".into()),
        key_paths: vec![
            "/Users/alice/.ssh/id_a".into(),
            "/Users/alice/.ssh/id_b".into(),
        ],
        ..Bound::default()
    };
    let steps = item_steps(&Plan::new(spec, bound, None));
    assert_eq!(
        steps,
        [
            (0, tokens(&["/bin/chmod", "700", "/Users/alice/.ssh"]), None),
            (
                1,
                tokens(&["/bin/chmod", "600", "/Users/alice/.ssh/id_a"]),
                None
            ),
            (
                1,
                tokens(&["/bin/chmod", "600", "/Users/alice/.ssh/id_b"]),
                None
            ),
        ]
    );
}
