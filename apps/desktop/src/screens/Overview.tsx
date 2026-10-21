import { useContext } from "react";
import type { Finding, Prioritisation, RuleId, ScanReport, UnknownReason } from "@talos/core";
import { drawnIds, hiddenCount, setAsideCount } from "@talos/core";
import { AiCard, useAiCardFlow } from "../components/AiCard";
import { DailyCard } from "../daily/DailyCard";
import { useDaily } from "../daily/useDaily";
import { GuidedModelBlock } from "../components/GuidedModelBlock";
import { useBrief } from "../scan/useBrief";
import { FindingCard } from "../components/FindingCard";
import { FixFlow } from "../components/FixSheet";
import { PermissionCard } from "../components/PermissionCard";
import { ScoreMeter } from "../components/ScoreMeter";
import { Icon } from "../components/Icon";
import { ICONS } from "../app/icons";
import { GRADE_SUMMARY, SOCKET_TABLE_COPY, UNKNOWN_REASON_LABELS, paneForReason } from "../app/labels";
import { useApp } from "../app/context";
import { hiddenBySocketTable } from "../app/network-checks";
import { chosenLine } from "../guided/copy";
import { lastReport } from "../scan/machine";
import type { PermissionKind } from "../scan/useCapabilityPoll";
import { CountTitle, LockedLine, TALLY_COPY, lockedText, screenTally, setAsideRows, toFixFindings } from "./SetAside";
import { ChatLiveContext } from "../chat/ChatLive";

function groupByPermission(findings: readonly Finding[]): Map<PermissionKind, Finding[]> {
  const groups = new Map<PermissionKind, Finding[]>();
  for (const finding of findings) {
    const pane = paneForReason(finding.unknownReason);
    if (pane === "full_disk_access" || pane === "automation") {
      const list = groups.get(pane) ?? [];
      list.push(finding);
      groups.set(pane, list);
    }
  }
  return groups;
}

/** One entry per reason, in first-seen order, so the Overview stays a summary however many checks failed to run. */
function groupByReason(findings: readonly Finding[]): { reason: UnknownReason | null; findings: Finding[] }[] {
  const groups: { reason: UnknownReason | null; findings: Finding[] }[] = [];
  for (const finding of findings) {
    const group = groups.find((g) => g.reason === finding.unknownReason);
    if (group === undefined) groups.push({ reason: finding.unknownReason, findings: [finding] });
    else group.findings.push(finding);
  }
  return groups;
}

const NO_REASON_LABEL = "Could not be checked";

/** The Overview's one link into the list, under the score card. */
export const ALL_CHECKS_LINK = "All checks";

export const INCOMPLETE_SCORE_NOTE = "Some areas could not be checked, so the real score may be lower.";
/** The score card when every area was out of reach. */
export const NO_SCORE_BODY = "Nothing could be checked, so there is no score yet. Grant the permissions below, then check again.";
export const CAPPED_SCORE_NOTE = "A critical issue caps the score at 59 until it is fixed.";

/** The explanation behind the one-line status, as the line's title. */
export function scoreStatusTitle(complete: boolean, cappedByCritical: boolean): string {
  return [complete ? null : INCOMPLETE_SCORE_NOTE, cappedByCritical ? CAPPED_SCORE_NOTE : null].filter((s) => s !== null).join(" ");
}

/** "Affects 7 checks", or the one title when a single check is affected. */
export function affectsLine(titles: readonly string[]): string {
  if (titles.length === 1) return `Affects 1 check: ${titles[0]}`;
  return `Affects ${titles.length} checks`;
}

export function Overview() {
  const { scan, router, settings, capabilities } = useApp();
  const report = lastReport(scan.scan);

  if (report === null) {
    return (
      <div className="screen overview">
        <p className="lead">Run a check-up to see how your Mac is doing.</p>
        <button type="button" className="button button-primary" onClick={() => void scan.start()}>
          Run check-up
        </button>
      </div>
    );
  }

  return (
    <>
      <OverviewBody
        report={report}
        aiEnabled={settings.explainer.aiEnabled}
        capabilities={capabilities}
        onOpenFinding={(ruleId) => router.navigate({ name: "finding", ruleId })}
        onAll={() => router.navigate({ name: "findings" })}
      />
      <FixFlow />
    </>
  );
}

/** "Start with" from the model, then the rest of its order, then what it did not see, by score impact. A set-aside or hidden rule is under no heading, even from an order cached before the choice. */
export function SuggestedOrderBody({ report, priority, setAside, hidden, onOpen }: { report: ScanReport; priority: Prioritisation; setAside: readonly RuleId[]; hidden: readonly RuleId[]; onOpen(ruleId: RuleId): void }) {
  const headline = (id: RuleId) => report.findings.find((f) => f.ruleId === id)?.headline ?? id;
  const reason = (id: RuleId) => priority.reasons.find((r) => r.ruleId === id)?.reason ?? null;
  const left = new Set<string>([...setAside, ...hidden]);
  const startWith = priority.startWith.filter((id) => !left.has(id)).slice(0, 3);
  const then = priority.order.filter((id) => !startWith.includes(id) && !left.has(id));
  const seen = new Set<string>([...startWith, ...then]);
  const omitted = report.findings.filter((f) => f.status !== "unknown" && !seen.has(f.ruleId) && !left.has(f.ruleId)).map((f) => f.ruleId);
  // Each entry is one row: the rank in the mark, the headline, the model's reason under it when it gave one, a chevron.
  const item = (id: RuleId, position: number) => (
    <li key={id}>
      <button type="button" className="finding-row suggested-row" data-rule-id={id} onClick={() => onOpen(id)}>
        <span className="finding-mark" aria-hidden="true">
          {position}
        </span>
        <span className="finding-row-content">
          <span className="finding-row-title">{headline(id)}</span>
          {reason(id) !== null && <span className="finding-row-meta">{reason(id)}</span>}
        </span>
        <Icon icon={ICONS.chevronRight} className="finding-card-chevron" />
      </button>
    </li>
  );
  return (
    <div className="ai-body suggested-order">
      {startWith.length > 0 && (
        <>
          <p className="label-overline">Start with</p>
          <ol>{startWith.map((id, index) => item(id, index + 1))}</ol>
        </>
      )}
      {then.length > 0 && (
        <>
          <p className="label-overline">Then</p>
          <ol start={startWith.length + 1}>{then.map((id, index) => item(id, startWith.length + index + 1))}</ol>
        </>
      )}
      {omitted.length > 0 && (
        <>
          <p className="label-overline">Then, the rest</p>
          <ol start={startWith.length + then.length + 1}>
            {omitted.map((id, index) => item(id, startWith.length + then.length + index + 1))}
          </ol>
        </>
      )}
    </div>
  );
}

function OverviewAiCard({ report, setAside, hidden, onOpen }: { report: ScanReport; setAside: readonly RuleId[]; hidden: readonly RuleId[]; onOpen(ruleId: RuleId): void }) {
  const flow = useAiCardFlow("prioritise");
  const priority = flow.explain.kind === "ready" || flow.explain.kind === "failed" ? flow.explain.priority : null;
  return (
    <AiCard kind="overview" state={flow.state} provider={flow.provider} {...flow.handlers}>
      {priority !== null && <SuggestedOrderBody report={report} priority={priority} setAside={setAside} hidden={hidden} onOpen={onOpen} />}
    </AiCard>
  );
}

function OverviewBody({
  report,
  aiEnabled,
  capabilities,
  onOpenFinding,
  onAll,
}: {
  report: ScanReport;
  aiEnabled: boolean;
  capabilities: Parameters<typeof PermissionCard>[0]["capabilities"];
  onOpenFinding(ruleId: RuleId): void;
  onAll(): void;
}) {
  const failing = report.findings.filter((f) => f.status === "fail");
  const unknown = report.findings.filter((f) => f.status === "unknown");
  const permissions = groupByPermission(unknown);
  const networkHidden = unknown.filter((f) => hiddenBySocketTable(report, f));
  const otherUnknown = groupByReason(unknown.filter((f) => paneForReason(f.unknownReason) === null && !hiddenBySocketTable(report, f)));
  const review = report.findings.filter((f) => f.status === "review");
  const { score } = report;
  // The daily card (DESIGN-DAILY section 3): before the score card, spanning the row, drawn from the first row ever.
  const { router, gate, settings, guidedMemory } = useApp();
  const live = useContext(ChatLiveContext);
  const daily = useDaily();
  const now = new Date().toISOString();
  // One count everywhere: the panel's rows are To fix, every other failing item is Set aside with its reason.
  const { tally, memory } = screenTally(report, { gate, settings, guidedMemory }, live, now);
  // Free draws the shown items by name and counts the rest under each group (DESIGN-TIERS 1.4).
  const shown = new Set<RuleId>(drawnIds(tally.toFix, tally));
  const toFix = toFixFindings(tally, report).filter((f) => shown.has(f.ruleId));
  const toFixLocked = hiddenCount(tally.toFix, tally);
  const asideRows = setAsideRows(tally, report, memory, now);
  const setAside = asideRows.filter((row) => !tally.hidden.includes(row.finding.ruleId));
  const asideLocked = asideRows.length - setAside.length;
  const setAsideIds = asideRows.map((row) => row.finding.ruleId);
  const inApp = gate.has("all_fixes");
  const visibleFailing = failing.some((f) => !tally.hidden.includes(f.ruleId));
  const accepted = tally.setAside.accepted;
  const tiles = [
    { label: TALLY_COPY.toFix, count: tally.toFix.length },
    { label: TALLY_COPY.setAside, count: setAsideCount(tally) },
    { label: TALLY_COPY.review, count: review.length },
    { label: TALLY_COPY.unknown, count: unknown.length },
  ];
  // DESIGN-DAILY section 4: the paragraph only when the daily slot holds today's key.
  const dailyBrief = useBrief("daily");
  const dailyModel = dailyBrief.kind === "ready" && dailyBrief.key === daily.doc.todayKey && dailyBrief.value.summary !== null ? <GuidedModelBlock className="daily-brief" text={dailyBrief.value.summary} provider={dailyBrief.provider} /> : undefined;

  return (
    <div className="screen overview">
      <div className="expert-grid">
        {daily.reading !== null && <DailyCard size="card" reading={daily.reading} doc={daily.doc} tally={tally} report={report} onWeek={() => router.navigate({ name: "week", returnTo: { name: "overview" } })} model={dailyModel} />}
        <section className="card score-card" aria-labelledby={score.value === null || score.grade === null ? "no-score" : "score-heading"}>
          {score.value === null || score.grade === null ? (
            <>
              <h2 id="no-score">Nothing could be checked</h2>
              <p>{NO_SCORE_BODY}</p>
            </>
          ) : (
            <>
              <ScoreMeter value={score.value} grade={score.grade} cappedByCritical={score.cappedByCritical} />
              <h2 id="score-heading" className="score-description">
                {GRADE_SUMMARY[score.grade]}
              </h2>
              {(!score.complete || score.cappedByCritical) && (
                <p className="fine-print score-fine-print score-status" title={scoreStatusTitle(score.complete, score.cappedByCritical)}>
                  {!score.complete && <span>Incomplete</span>}
                  {!score.complete && score.cappedByCritical && <span aria-hidden="true"> · </span>}
                  {score.cappedByCritical && <span>{score.complete ? "Capped by a critical issue" : "capped by a critical issue"}</span>}
                </p>
              )}
              {accepted.length > 0 && <p className="fine-print score-fine-print score-chosen">{chosenLine(accepted.length)}</p>}
              <ul className="grid-stats" aria-label="Checks by status">
                {tiles.map(({ label, count }) => (
                  <li key={label}>
                    <b>{count}</b>
                    <small>{label}</small>
                  </li>
                ))}
              </ul>
            </>
          )}
          {/* The one way into the list (DESIGN-SIMPLE section 5), drawn whatever the report holds. */}
          <button type="button" className="guided-link overview-all-link" onClick={onAll}>
            {ALL_CHECKS_LINK}
          </button>
        </section>

        <div className="expert-column">
          {tally.toFix.length > 0 && (
            <section className="card" aria-labelledby="to-fix">
              <h2 id="to-fix">
                <CountTitle title={TALLY_COPY.toFix} count={tally.toFix.length} />
              </h2>
              {toFix.length > 0 && (
                <div className="finding-rows">
                  {toFix.map((finding) => (
                    <FindingCard key={finding.ruleId} finding={finding} inApp={inApp} onOpen={onOpenFinding} />
                  ))}
                </div>
              )}
              {toFixLocked > 0 && <LockedLine text={lockedText("toFix", toFixLocked, toFix.length)} unlock />}
            </section>
          )}

          {asideRows.length > 0 && (
            <section id="set-aside" className="card" aria-labelledby="set-aside-heading">
              <h2 id="set-aside-heading">
                <CountTitle title={TALLY_COPY.setAside} count={setAsideCount(tally)} />
              </h2>
              {tally.capHeldBy.length > 0 && <p className="muted small set-aside-cap">{TALLY_COPY.capHeld}</p>}
              {setAside.length > 0 && (
                <div className="finding-rows">
                  {setAside.map(({ finding, note }) => (
                    <FindingCard key={finding.ruleId} finding={finding} note={note} inApp={inApp} onOpen={onOpenFinding} />
                  ))}
                </div>
              )}
              {/* The first count line on the screen holds the one Unlock. */}
              {asideLocked > 0 && <LockedLine text={lockedText("aside", asideLocked, setAside.length)} unlock={toFixLocked === 0} />}
            </section>
          )}

          {aiEnabled && score.value !== null && visibleFailing && <OverviewAiCard report={report} setAside={setAsideIds} hidden={tally.hidden} onOpen={onOpenFinding} />}

          {failing.length === 0 && score.value !== null && (
            <section className="card card-good" aria-labelledby="all-good">
              <h2 id="all-good">Nothing needs fixing</h2>
              <p>Every check that could run passed. Rescan now and then to keep it that way.</p>
            </section>
          )}

          {(permissions.size > 0 || networkHidden.length > 0 || otherUnknown.length > 0) && (
            <section className="card couldnt-check" aria-labelledby="couldnt-check">
              <h2 id="couldnt-check">Couldn't check</h2>
              <div className="card-grid">
                {[...permissions.entries()].map(([kind, findings]) => (
                  <PermissionCard key={kind} kind={kind} affected={findings.map((f) => f.title)} capabilities={capabilities} />
                ))}
                {networkHidden.length > 0 && (
                  <section className="card card-muted" aria-labelledby="unsigned-build">
                    <h3 id="unsigned-build">Network checks are unavailable in this build</h3>
                    <p>{SOCKET_TABLE_COPY}</p>
                    <p className="muted">{affectsLine(networkHidden.map((f) => f.title))}</p>
                  </section>
                )}
                {otherUnknown.map((group) => {
                  const label = group.reason === null ? NO_REASON_LABEL : UNKNOWN_REASON_LABELS[group.reason];
                  const id = `reason-${group.reason ?? "none"}`;
                  return (
                    <section key={id} className="card card-muted" aria-labelledby={id}>
                      <h3 id={id}>{label}</h3>
                      <p className="muted">{affectsLine(group.findings.map((f) => f.title))}</p>
                    </section>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
