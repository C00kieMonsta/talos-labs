import { useEffect, useState } from "react";
import type { FixPlan, QuarantinedItem } from "@talos/core";
import { useApp } from "../app/context";
import { formatDateTime } from "../app/labels";
import { CodeBlock } from "../components/CodeBlock";

export const MOVED_ASIDE = {
  title: "Moved aside",
  empty: "Nothing is moved aside.",
  putBack: "Put it back",
  cancel: "Cancel",
  password: "macOS may ask for your password.",
  done: "Put back. It runs again at the next login or restart.",
  failed: "It could not be put back. It is still in the folder.",
  refused: "That item is no longer in the folder.",
} as const;

export const SCOPE_LABELS: Readonly<Record<QuarantinedItem["scope"], string>> = {
  user_agent: "your start-up items",
  system_agent: "start-up items for everyone",
  system_daemon: "background items for everyone",
};

/** The newest copy of each plist; an older copy stays on disk and is never drawn twice. */
export function newestPerPath(items: readonly QuarantinedItem[]): readonly QuarantinedItem[] {
  const seen = new Set<string>();
  return items.filter((item) => (seen.has(item.path) ? false : (seen.add(item.path), true)));
}

type Status = "idle" | "previewing" | "running" | "done" | "failed" | "refused";

/**
 * Developer mode only: the plists the 024 fix moved into the app's quarantine folder, and Put it
 * back. File names are machine text: drawn here for the person, never sent to a model or journaled.
 * The first tap shows the plan; nothing moves until the second.
 */
export function MovedAside() {
  const { adapters } = useApp();
  const fixes = adapters.fixes;
  const [items, setItems] = useState<readonly QuarantinedItem[] | null>(null);
  const [plan, setPlan] = useState<FixPlan | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [loads, setLoads] = useState(0);
  useEffect(() => {
    if (fixes.listQuarantined === undefined) return;
    let live = true;
    fixes
      .listQuarantined()
      .then((rows) => live && setItems(newestPerPath(rows)))
      .catch(() => live && setItems([]));
    return () => {
      live = false;
    };
  }, [fixes, loads]);
  const { previewPutBack, applyPutBack } = fixes;
  if (fixes.listQuarantined === undefined || previewPutBack === undefined || applyPutBack === undefined) return null;
  const busy = status === "previewing" || status === "running";
  const preview = (item: QuarantinedItem) => {
    setStatus("previewing");
    previewPutBack
      .call(fixes, item.path)
      .then((next) => {
        setPlan(next);
        setStatus("idle");
      })
      .catch(() => {
        setPlan(null);
        setStatus("refused");
      });
  };
  const confirm = (current: FixPlan) => {
    setStatus("running");
    applyPutBack
      .call(fixes, current.planId)
      .then((outcome) => setStatus(outcome.ok ? "done" : "failed"))
      .catch(() => setStatus("failed"))
      .finally(() => {
        setPlan(null);
        setLoads((n) => n + 1);
      });
  };
  return (
    <div className="subsection" data-testid="moved-aside">
      <h3>{MOVED_ASIDE.title}</h3>
      {items !== null && items.length === 0 && <p className="muted small">{MOVED_ASIDE.empty}</p>}
      {items !== null && items.length > 0 && (
        <ul className="setting-rows">
          {items.map((item) => (
            <li key={item.path} className="setting-row">
              <span className="setting-text">
                <span className="mono small">{item.name}</span>
                <small>
                  {SCOPE_LABELS[item.scope]} · {formatDateTime(item.movedAt)}
                </small>
              </span>
              <button type="button" className="button button-small" disabled={busy || plan !== null} onClick={() => preview(item)}>
                {MOVED_ASIDE.putBack}
              </button>
            </li>
          ))}
        </ul>
      )}
      {plan !== null && (
        <div className="moved-aside-confirm">
          <CodeBlock lines={plan.lines} copy={false} />
          {plan.needsPassword && <p className="muted small">{MOVED_ASIDE.password}</p>}
          <div className="actions">
            <button type="button" className="button button-small" disabled={busy} onClick={() => setPlan(null)}>
              {MOVED_ASIDE.cancel}
            </button>
            <button type="button" className="button button-small button-primary" disabled={busy} onClick={() => confirm(plan)}>
              {plan.needsPassword ? `${MOVED_ASIDE.putBack}…` : MOVED_ASIDE.putBack}
            </button>
          </div>
        </div>
      )}
      {(status === "done" || status === "failed" || status === "refused") && (
        <p className="muted small" role="status">
          {MOVED_ASIDE[status]}
        </p>
      )}
    </div>
  );
}
