import type { ActivityEvent, ActivityKind, ActivityOutcome, ActivityStatus, FixError, RuleId } from "@talos/core";
import type { FixingState } from "../scan/machine";

type Single = Extract<FixingState, { kind: "single" }>;
type Batch = Extract<FixingState, { kind: "batch" }>;

/** Errors raised before anything ran: the preparing row is the one that fails. */
const PRE_RUN: readonly FixError[] = ["plan_expired", "precondition_changed", "not_in_catalog", "invalid_choice", "invalid_input", "busy"];

interface Extras {
  readonly ruleId?: RuleId | null;
  readonly count?: number | null;
  readonly step?: number | null;
  readonly of?: number | null;
  readonly outcome?: ActivityOutcome;
}

function row(cardId: string, now: number, id: string, kind: ActivityKind, status: ActivityStatus, extras: Extras = {}): ActivityEvent {
  return {
    id: `${cardId}:${id}`,
    cardId,
    kind,
    status,
    at: now,
    endedAt: status === "running" ? null : now,
    ruleId: extras.ruleId ?? null,
    count: extras.count ?? null,
    step: extras.step ?? null,
    of: extras.of ?? null,
    probeId: null,
    sectionKey: null,
    outcome: extras.outcome ?? null,
    modelLine: null,
  };
}

function single(cardId: string, f: Single, now: number): ActivityEvent[] {
  const prep = (status: ActivityStatus, outcome: ActivityOutcome = null) => row(cardId, now, "preparing", "preparing", status, { outcome });
  const fix = (status: ActivityStatus, outcome: ActivityOutcome) => row(cardId, now, "fixing", "fixing", status, { ruleId: f.plan.ruleId, step: f.step, of: f.of, outcome });
  const check = (status: ActivityStatus, outcome: ActivityOutcome = null) => row(cardId, now, "rechecking", "rechecking", status, { count: f.plan.recheck.length, outcome });
  switch (f.phase) {
    case "confirm":
      return [prep("running")];
    case "running":
      return [prep("done"), fix("running", null)];
    case "rechecking":
      return [prep("done"), fix("done", null), check("running")];
    case "done":
      return [prep("done"), fix("done", null), f.result === "pass" || f.result === null ? check("done", f.result) : check("failed", f.result)];
    case "failed": {
      const error = f.error ?? "command_failed";
      return PRE_RUN.includes(error) ? [prep("failed", error)] : [prep("done"), fix("failed", error)];
    }
  }
}

function batch(cardId: string, f: Batch, now: number): ActivityEvent[] {
  const items = f.plan.items;
  const prep = (status: ActivityStatus, outcome: ActivityOutcome = null) => row(cardId, now, "preparing", "preparing", status, { outcome });
  const check = (status: ActivityStatus, outcome: ActivityOutcome = null) => row(cardId, now, "rechecking", "rechecking", status, { count: f.plan.recheck.length, outcome });
  const itemRow = (index: number, status: ActivityStatus, outcome: ActivityOutcome, step: number | null = null, of: number | null = null) => {
    const item = items[index];
    if (item === undefined) return null;
    return row(cardId, now, `fixing:${item.ruleId}`, "fixing", status, { ruleId: item.ruleId, step, of, outcome });
  };
  // The recheck row fails only when no item passed; the verdicts land with batch_done.
  const verdicts = Object.values(f.byRule);
  const checkOutcome: ActivityOutcome = verdicts.length === 0 || verdicts.some((v) => v === "pass") ? null : verdicts.every((v) => v === "unreadable") ? "unreadable" : "still_failing";
  const checked = () => check(checkOutcome === null ? "done" : "failed", checkOutcome);
  // Rows the batch has reported so far: the items up to `f.item`.
  const reported = (last: number | null): ActivityEvent[] => {
    const out: ActivityEvent[] = [prep("done")];
    if (last === null) return out;
    for (let i = 0; i <= last; i += 1) {
      const item = items[i];
      if (item === undefined) continue;
      const result = f.outcome?.items.find((o) => o.ruleId === item.ruleId) ?? null;
      const failed = result !== null && result.status === "failed";
      const r = itemRow(i, failed ? "failed" : "done", failed ? (result.error ?? "command_failed") : null);
      if (r !== null) out.push(r);
    }
    return out;
  };
  const current = f.item !== null ? items[f.item] : undefined;
  switch (f.phase) {
    case "confirm":
      return [prep("running")];
    case "running": {
      if (f.item === null || current === undefined) return [prep("running")];
      // Rust counts steps inside the item (batch.rs emits j + 1 of the item's steps).
      const running = itemRow(f.item, "running", null, Math.max(1, f.step), f.of);
      return [...reported(f.item - 1), ...(running === null ? [] : [running])];
    }
    case "rechecking":
      return [...reported(f.item), check("running")];
    case "done":
      return [...reported(f.item), checked()];
    case "failed": {
      if (f.error === null) return [...reported(f.item), checked()];
      if (PRE_RUN.includes(f.error)) return [prep("failed", f.error)];
      if (current !== undefined && f.item !== null) {
        const failedRow = itemRow(f.item, "failed", f.error);
        return [...reported(f.item - 1), ...(failedRow === null ? [] : [failedRow])];
      }
      return [prep("failed", f.error)];
    }
  }
}

/**
 * The upserts for the fix's current phase; the reducer keeps `at` from first sight.
 * Never emits a row for a phase that has not been reported.
 */
export function fixEvents(input: { cardId: string; fixing: FixingState | null; preparing: boolean; now: number }): readonly ActivityEvent[] {
  const { cardId, fixing, preparing, now } = input;
  if (fixing === null) return preparing ? [row(cardId, now, "preparing", "preparing", "running")] : [];
  return fixing.kind === "single" ? single(cardId, fixing, now) : batch(cardId, fixing, now);
}
