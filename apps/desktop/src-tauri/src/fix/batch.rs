//! Fix-all batches: the user-level items one by one, in catalog order.

use std::sync::Arc;
use std::time::Instant;

use serde::Serialize;

use super::catalog::{FIX_CATALOG, batchable, spec_for};
use super::plan::{PLAN_TTL, Plan, PlanLine, Running};
use super::run::{self, FixPhase, FixStatus};
use super::{FixChoice, FixError, privileged};
use crate::state::SectionKey;

pub struct BatchPlan {
    pub id: String,
    /// In run order: catalog order.
    pub items: Vec<Plan>,
    pub created: Instant,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchItemWire {
    pub rule_id: String,
    pub lines: Vec<PlanLine>,
    pub recheck: Vec<&'static str>,
    pub previous: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchExcluded {
    pub rule_id: String,
    pub error: FixError,
}

/// The wire shape returned by `fix_preview_batch`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchPlanWire {
    pub plan_id: String,
    pub items: Vec<BatchItemWire>,
    /// Always empty: no batchable row has a precondition. The webview still reads the list.
    pub excluded: Vec<BatchExcluded>,
    /// Always false: no row asks for a password. The TypeScript side drops it in a later step.
    pub needs_password: bool,
    /// Union of every item's recheck, in SectionKey::ALL order.
    pub recheck: Vec<&'static str>,
    pub expires_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemStatus {
    Done,
    Failed,
    NotRun,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchItemOutcome {
    pub rule_id: String,
    pub status: ItemStatus,
    /// Failed only.
    pub error: Option<FixError>,
    /// Failed only: 0-based step within the item.
    pub step: Option<usize>,
}

impl BatchItemOutcome {
    fn done(rule: &str) -> Self {
        BatchItemOutcome {
            rule_id: rule.to_owned(),
            status: ItemStatus::Done,
            error: None,
            step: None,
        }
    }

    fn failed(rule: &str, error: FixError, step: Option<usize>) -> Self {
        BatchItemOutcome {
            rule_id: rule.to_owned(),
            status: ItemStatus::Failed,
            error: Some(error),
            step,
        }
    }

    fn not_run(rule: &str) -> Self {
        BatchItemOutcome {
            rule_id: rule.to_owned(),
            status: ItemStatus::NotRun,
            error: None,
            step: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchOutcome {
    /// Every item Done.
    pub ok: bool,
    pub items: Vec<BatchItemOutcome>,
    /// What stopped the batch early, if anything; the items not reached are NotRun.
    pub error: Option<FixError>,
}

impl BatchOutcome {
    fn from_items(items: Vec<BatchItemOutcome>, error: Option<FixError>) -> Self {
        let ok = error.is_none() && items.iter().all(|i| i.status == ItemStatus::Done);
        BatchOutcome { ok, items, error }
    }
}

impl BatchPlan {
    pub fn expired(&self) -> bool {
        self.created.elapsed() > PLAN_TTL
    }

    /// Union of every item's recheck, in `SectionKey::ALL` order.
    pub fn recheck(&self) -> Vec<&'static str> {
        SectionKey::ALL
            .iter()
            .filter(|key| self.items.iter().any(|p| p.spec.recheck.contains(key)))
            .map(|key| key.as_str())
            .collect()
    }

    pub fn wire(&self) -> BatchPlanWire {
        let remaining = PLAN_TTL.saturating_sub(self.created.elapsed());
        let expires =
            chrono::Utc::now() + chrono::Duration::from_std(remaining).unwrap_or_default();
        BatchPlanWire {
            plan_id: self.id.clone(),
            items: self
                .items
                .iter()
                .map(|p| BatchItemWire {
                    rule_id: p.spec.rule.to_owned(),
                    lines: p.lines(),
                    recheck: p.spec.recheck.iter().map(|k| k.as_str()).collect(),
                    previous: p.previous.clone(),
                })
                .collect(),
            excluded: Vec::new(),
            needs_password: false,
            recheck: self.recheck(),
            expires_at: expires.to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
        }
    }
}

fn catalog_index(rule: &str) -> usize {
    FIX_CATALOG
        .iter()
        .position(|s| s.rule == rule)
        .unwrap_or(usize::MAX)
}

/// Builds every item through `run::preview(rule, &FixChoice::None)`, then applies the batch rules.
pub fn preview_batch(rules: &[String]) -> Result<BatchPlan, FixError> {
    let mut seen: Vec<&str> = Vec::new();
    for rule in rules {
        let spec = spec_for(rule).ok_or(FixError::NotInCatalog)?;
        if !batchable(spec) || seen.contains(&spec.rule) {
            return Err(FixError::InvalidChoice);
        }
        seen.push(spec.rule);
    }
    if rules.is_empty() {
        return Err(FixError::InvalidChoice);
    }
    let mut items = rules
        .iter()
        .map(|rule| run::preview(rule, &FixChoice::None))
        .collect::<Result<Vec<_>, _>>()?;
    items.sort_by_key(|p| catalog_index(p.spec.rule));
    Ok(BatchPlan {
        id: super::plan::new_id(),
        items,
        created: Instant::now(),
    })
}

/// (step index, tokens, tolerated exit) per concrete command, as `run::apply` builds them.
pub(super) fn item_steps(plan: &Plan) -> Vec<(usize, Vec<String>, Option<i32>)> {
    plan.spec
        .steps
        .iter()
        .enumerate()
        .flat_map(|(i, step)| {
            plan.bound
                .commands(step)
                .into_iter()
                .map(move |tokens| (i, tokens, step.tolerate_exit))
        })
        .collect()
}

/// Runs a started batch, one user-level item after another. `Err` means nothing ran.
pub fn apply_batch(
    plan: &BatchPlan,
    running: &Arc<Running>,
    emit: &dyn Fn(FixStatus),
) -> Result<BatchOutcome, FixError> {
    let mut items = Vec::with_capacity(plan.items.len());
    for (i, item) in plan.items.iter().enumerate() {
        if running.cancelled() {
            items.push(BatchItemOutcome::not_run(item.spec.rule));
            continue;
        }
        let of = item.spec.steps.len();
        let mut outcome = BatchItemOutcome::done(item.spec.rule);
        for (j, tokens, tolerate) in item_steps(item) {
            emit(FixStatus {
                plan_id: plan.id.clone(),
                phase: FixPhase::Running,
                step: j + 1,
                of,
                item: Some(i),
            });
            if let Err(err) = run::exit_ok(privileged::run_user(&tokens, running), tolerate) {
                outcome = BatchItemOutcome::failed(item.spec.rule, err, Some(j));
                break;
            }
        }
        items.push(outcome);
    }
    Ok(BatchOutcome::from_items(items, None))
}
