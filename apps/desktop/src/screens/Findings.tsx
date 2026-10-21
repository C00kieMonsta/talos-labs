import { useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Category, Finding, Rule, RuleId, ScanReport, Severity } from "@talos/core";
import { AiCard, useAiCardFlow } from "../components/AiCard";
import { FindingCard } from "../components/FindingCard";
import { SeverityBadge } from "../components/SeverityBadge";
import { Icon } from "../components/Icon";
import { ICONS } from "../app/icons";
import { CATEGORY_LABELS, CATEGORY_ORDER, SEVERITY_LABELS, SEVERITY_ORDER, SOCKET_TABLE_LABEL } from "../app/labels";
import { useApp } from "../app/context";
import type { CategoryFilter, SeverityFilter } from "../app/router";
import { hiddenBySocketTable } from "../app/network-checks";
import { lastReport } from "../scan/machine";
import type { ExplainState } from "../scan/machine";
import { SuggestedOrderBody } from "./Overview";
import { CountTitle, LockedLine, TALLY_COPY, lockedText, screenTally, setAsideRows, toFixFindings } from "./SetAside";
import { ChatLiveContext } from "../chat/ChatLive";

/** The filter selects live in the toolbar when it offers a slot, else inline. */
function ToolbarSlot({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setSlot(document.getElementById("toolbar-slot"));
  }, []);
  return slot === null ? <div className="filters">{children}</div> : createPortal(children, slot);
}

function bySeverity(a: Finding, b: Finding): number {
  return SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity);
}

export function Findings() {
  const { scan, router, catalog, settings, guidedMemory, gate } = useApp();
  const chatLive = useContext(ChatLiveContext);
  const report = lastReport(scan.scan);
  // The filters live on the route, so Back from a finding restores them; local state keeps the selects responsive.
  const routed = router.route.name === "findings" ? router.route : null;
  const [severity, setSeverityState] = useState<SeverityFilter>(routed?.severity ?? "all");
  const [category, setCategoryState] = useState<CategoryFilter>(routed?.category ?? "all");
  const setSeverity = (next: SeverityFilter) => {
    setSeverityState(next);
    router.replace({ name: "findings", severity: next, category });
  };
  const setCategory = (next: CategoryFilter) => {
    setCategoryState(next);
    router.replace({ name: "findings", severity, category: next });
  };

  if (report === null) {
    return (
      <div className="screen findings">
        <p className="lead">Run a check-up to see all checks.</p>
        <button type="button" className="button button-primary" onClick={() => void scan.start()}>
          Run check-up
        </button>
      </div>
    );
  }

  const live = scan.scan.kind === "ready";
  const explain: ExplainState = scan.scan.kind === "ready" || scan.scan.kind === "rechecking" ? scan.scan.explain : { kind: "off" };
  const order = explain.kind === "ready" || explain.kind === "failed" ? explain.order : null;
  // The Overview's tally: To fix in plan order, every other failing item under Set aside with its reason, never an AI rank.
  const now = new Date().toISOString();
  const { tally, memory } = screenTally(report, { gate, settings, guidedMemory }, chatLive, now);
  const asideRows = setAsideRows(tally, report, memory, now);
  const aside = new Set<RuleId>(asideRows.map((row) => row.finding.ruleId));
  const hidden = new Set<RuleId>(tally.hidden);
  const inApp = gate.has("all_fixes");
  const rankOf = new Map<RuleId, number>();
  if (order !== null) {
    let rank = 0;
    for (const id of order) {
      if (aside.has(id) || hidden.has(id)) continue;
      rank += 1;
      rankOf.set(id, rank);
    }
  }

  const keep = (f: { severity: Severity; category: Category }) =>
    (severity === "all" || f.severity === severity) && (category === "all" || f.category === category);
  const filtered = severity !== "all" || category !== "all";
  const clearFilters = () => {
    setSeverityState("all");
    setCategoryState("all");
    router.replace({ name: "findings", severity: "all", category: "all" });
  };

  const findings = report.findings.filter(keep);
  // The count lines count the hidden items that match the filters (DESIGN-TIERS 1.4).
  const toFixAll = toFixFindings(tally, report).filter(keep);
  const toFix = toFixAll.filter((f) => !hidden.has(f.ruleId));
  const toFixLocked = toFixAll.length - toFix.length;
  const setAsideAll = asideRows.filter((row) => keep(row.finding));
  const setAside = setAsideAll.filter((row) => !hidden.has(row.finding.ruleId));
  const asideLocked = setAsideAll.length - setAside.length;
  const noteOf = new Map<RuleId, string>(setAside.map((row) => [row.finding.ruleId, row.note]));
  const forYou = findings.filter((f) => f.status === "review");
  const couldntCheck = findings.filter((f) => f.status === "unknown").sort(bySeverity);

  const rulesById = new Map<RuleId, Rule>(catalog.rules.map((rule) => [rule.id, rule]));
  const passed = report.results
    .filter((r) => r.status === "pass")
    .map((r) => rulesById.get(r.ruleId))
    .filter((r): r is Rule => r !== undefined && keep(r));
  const notApplicable = report.results.filter((r) => r.status === "not_applicable").length;
  // A filter that excludes every check gets one message with a way out, not four empty groups.
  const nothingMatches =
    filtered && toFixAll.length === 0 && setAsideAll.length === 0 && forYou.length === 0 && couldntCheck.length === 0 && passed.length === 0;

  const open = (ruleId: RuleId) => router.navigate({ name: "finding", ruleId });
  const reasonFor = (finding: Finding) => (hiddenBySocketTable(report, finding) ? SOCKET_TABLE_LABEL : undefined);
  // The aside shows for anyone with the AI on; the Overview card carries the not-connected states.
  const showAside = settings.explainer.aiEnabled && (live || order !== null) && report.findings.some((f) => f.status !== "unknown" && !hidden.has(f.ruleId));

  return (
    <div className="screen findings">
      <ToolbarSlot>
          <label>
            <span className="visually-hidden">Filter by severity</span>
            <select value={severity} onChange={(e) => setSeverity(e.target.value as SeverityFilter)} aria-label="Severity">
              <option value="all">All severities</option>
              {SEVERITY_ORDER.map((s) => (
                <option key={s} value={s}>
                  {SEVERITY_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="visually-hidden">Filter by category</span>
            <select value={category} onChange={(e) => setCategory(e.target.value as CategoryFilter)} aria-label="Category">
              <option value="all">All categories</option>
              {CATEGORY_ORDER.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </label>
      </ToolbarSlot>

      <div className={showAside ? "findings-layout with-aside" : "findings-layout"}>
        <div className="findings-main">
          {nothingMatches ? (
            <p className="muted">
              Nothing matches these filters.{" "}
              <button type="button" className="link-button" onClick={clearFilters}>
                Show everything
              </button>
            </p>
          ) : (
            <>
              <Group title={TALLY_COPY.toFix} empty={TALLY_COPY.toFixEmpty} findings={toFix} locked={{ group: "toFix", n: toFixLocked, unlock: true }} inApp={inApp} rankOf={rankOf} reasonFor={reasonFor} onOpen={open} />
              {setAsideAll.length > 0 && (
                <Group
                  title={TALLY_COPY.setAside}
                  empty=""
                  findings={setAside.map((row) => row.finding)}
                  locked={{ group: "aside", n: asideLocked, unlock: toFixLocked === 0 }}
                  inApp={inApp}
                  rankOf={rankOf}
                  reasonFor={reasonFor}
                  noteFor={(f) => noteOf.get(f.ruleId)}
                  onOpen={open}
                />
              )}
              <Group title={TALLY_COPY.review} empty={TALLY_COPY.reviewEmpty} findings={forYou} inApp={inApp} rankOf={rankOf} reasonFor={reasonFor} onOpen={open} />
              <Group title={TALLY_COPY.unknown} empty="Everything could be checked." findings={couldntCheck} inApp={inApp} rankOf={rankOf} reasonFor={reasonFor} onOpen={open} />

              <section className="card" aria-labelledby="group-passed">
                <h2 id="group-passed">Passed</h2>
                {passed.length === 0 ? (
                  <p className="muted">{filtered ? "No passing checks match the filters." : "No checks passed."}</p>
                ) : (
                  <ul className="passed-list">
                    {passed.map((rule) => (
                      <li key={rule.id}>
                        <button type="button" className="finding-row passed-row" data-rule-id={rule.id} onClick={() => open(rule.id)}>
                          <span className="finding-mark finding-mark-pass" aria-hidden="true">
                            <Icon icon={ICONS.check} />
                          </span>
                          <span className="finding-row-content">
                            <span className="passed-title">{rule.title}</span>
                          </span>
                          <span className="finding-row-trail">
                            <SeverityBadge severity={rule.severity} icon={false} />
                          </span>
                          <Icon icon={ICONS.chevronRight} className="finding-card-chevron" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
          {notApplicable > 0 && (
            <p className="muted small">
              {notApplicable} {notApplicable === 1 ? "check does" : "checks do"} not apply to this Mac.
            </p>
          )}
        </div>

        {showAside && <SuggestedOrder report={report} setAside={[...aside]} hidden={tally.hidden} onOpen={open} />}
      </div>
    </div>
  );
}

function SuggestedOrder({ report, setAside, hidden, onOpen }: { report: ScanReport; setAside: readonly RuleId[]; hidden: readonly RuleId[]; onOpen(ruleId: RuleId): void }) {
  const flow = useAiCardFlow("prioritise");
  const priority = flow.explain.kind === "ready" || flow.explain.kind === "failed" ? flow.explain.priority : null;
  const heading = useRef<HTMLHeadingElement>(null);
  const streaming = flow.state.kind === "streaming";
  const wasStreaming = useRef(false);
  // When the order the user asked for lands, read it next: focus the heading above it.
  useEffect(() => {
    if (wasStreaming.current && !streaming && priority !== null) heading.current?.focus();
    wasStreaming.current = streaming;
  }, [streaming, priority]);
  return (
    <aside className="findings-aside" aria-labelledby="suggested">
      <h2 id="suggested" ref={heading} tabIndex={-1}>
        Suggested order
      </h2>
      <AiCard kind="overview" title="Suggested order" state={flow.state} provider={flow.provider} {...flow.handlers}>
        {priority !== null && <SuggestedOrderBody report={report} priority={priority} setAside={setAside} hidden={hidden} onOpen={onOpen} />}
      </AiCard>
    </aside>
  );
}

function Group({
  title,
  empty,
  findings,
  locked,
  inApp,
  rankOf,
  reasonFor,
  noteFor,
  onOpen,
}: {
  title: string;
  empty: string;
  findings: readonly Finding[];
  /** The hidden items of this group that match the filters, drawn as one count line. */
  locked?: { readonly group: "toFix" | "aside"; readonly n: number; readonly unlock: boolean };
  inApp: boolean;
  rankOf: ReadonlyMap<RuleId, number>;
  reasonFor(finding: Finding): string | undefined;
  /** The reason line under a set-aside row. */
  noteFor?(finding: Finding): string | undefined;
  onOpen(ruleId: RuleId): void;
}) {
  const id = `group-${title.toLowerCase().replace(/[^a-z]+/g, "-")}`;
  const lockedCount = locked?.n ?? 0;
  const count = findings.length + lockedCount;
  return (
    <section className="card" aria-labelledby={id}>
      <h2 id={id}>
        <CountTitle title={title} count={count} />
      </h2>
      {count === 0 ? (
        <p className="muted">{empty}</p>
      ) : findings.length === 0 ? null : (
        <div className="finding-rows">
          {findings.map((finding) => {
            const rank = rankOf.get(finding.ruleId);
            const reasonLabel = reasonFor(finding);
            const note = noteFor?.(finding);
            return (
              <FindingCard
                key={finding.ruleId}
                finding={finding}
                {...(rank === undefined ? {} : { rank })}
                {...(reasonLabel === undefined ? {} : { reasonLabel })}
                {...(note === undefined ? {} : { note })}
                inApp={inApp}
                onOpen={onOpen}
              />
            );
          })}
        </div>
      )}
      {locked !== undefined && lockedCount > 0 && <LockedLine text={lockedText(locked.group, lockedCount, findings.length)} unlock={locked.unlock} />}
    </section>
  );
}
