import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import type { Evidence, Explanation, Finding, Rule, RuleId, RuleStatus, SettingsPane } from "@talos/core";
import { headlineFor, isAccepted } from "@talos/core";
import { AiCard, useAiCardFlow } from "../components/AiCard";
import type { AiCardState } from "../components/AiCard";
import { EvidenceTable } from "../components/EvidenceTable";
import { FixCard } from "../components/FixCard";
import { FixFlow } from "../components/FixSheet";
import { LicenceField } from "../components/LicenceField";
import { Lock } from "../components/Lock";
import { ModelText } from "../components/ModelText";
import { PermissionCard } from "../components/PermissionCard";
import { SeverityBadge } from "../components/SeverityBadge";
import { Icon } from "../components/Icon";
import { useApp } from "../app/context";
import { openWorkspace } from "../app/router";
import { ICONS } from "../app/icons";
import {
  CATEGORY_LABELS,
  SOCKET_TABLE_COPY,
  SOCKET_TABLE_LABEL,
  UNKNOWN_REASON_LABELS,
  URGENCY_LABELS,
  formatDate,
  formatTime,
  paneForReason,
} from "../app/labels";
import { hiddenBySocketTable } from "../app/network-checks";
import { ACCEPT } from "../guided/copy";
import { explainCache, lastReport } from "../scan/machine";
import { WATCH_EVERY_MS } from "../scan/useFix";
import type { WatchSpec } from "../scan/useFix";
import { appCheckObservedAt, deriveAppCheckSummary } from "../workspace/AppCheckSummary";

const STATUS_LABELS: Readonly<Record<RuleStatus, string>> = {
  fail: "Needs fixing",
  review: "Worth a look",
  unknown: "Couldn't check",
  pass: "Passed",
  not_applicable: "Doesn't apply to this Mac",
};

/** The offer under the fix card of a non-critical in-app rule while unlicensed (DESIGN-TIERS 1.5). */
export const LOCKED_FIX_TITLE = "I can do this for you in the full version";
export const LOCKED_FIX_BODY = "A licence lets me make this change for you. It also adds Check again and the menu bar watch.";
/** The recheck card while unlicensed. */
export const LOCKED_RECHECK_NOTE = "Checking one item again is in the full version. I check everything each time you open me.";
/** The whole page of an item the free version shows only as a count. */
export const HIDDEN_FINDING_TITLE = "This item is in the full version";
export const HIDDEN_FINDING_BODY = "The free version shows urgent items in full. A licence shows every item and fixes what I can for you.";

/** The authored explanation is written for a failing check; other statuses get a lead line saying so. */
export const EXPLANATION_LEAD: Readonly<Record<RuleStatus, string | null>> = {
  fail: null,
  review: null,
  unknown: "This check could not run. The text below says what it looks for.",
  pass: "This check passed. The text below describes what it guards against.",
  not_applicable: "This check does not apply to this Mac. The text below describes what it guards against.",
};

const RECHECK_RESULT: Readonly<Record<RuleStatus, string>> = {
  fail: "Still needs fixing.",
  review: "Still worth a look.",
  unknown: "Still could not be checked.",
  pass: "Now passes.",
  not_applicable: "Does not apply to this Mac.",
};

/** A saved finding/result, or an unknown rule when no observation was saved. */
interface DetailView {
  readonly ruleId: RuleId;
  /** The check as a positive statement, e.g. "Your disk is encrypted". */
  readonly title: string;
  /** Status-aware heading. Equals title for a passing rule. */
  readonly headline: string;
  readonly severity: Finding["severity"];
  readonly category: Finding["category"];
  readonly cis: string | null;
  readonly requires: Finding["requires"];
  readonly status: RuleStatus;
  readonly evidence: readonly Evidence[];
  readonly unknownReason: Finding["unknownReason"];
  readonly points: number;
  readonly explanation: string;
  readonly fix: Finding["fix"];
  readonly guided: Finding["guided"];
}

function fromRule(rule: Rule, status: RuleStatus, evidence: readonly Evidence[]): DetailView {
  return {
    ruleId: rule.id,
    title: rule.title,
    headline: status === "pass" || status === "not_applicable" ? rule.title : headlineFor(rule, status),
    severity: rule.severity,
    category: rule.category,
    cis: rule.cis,
    requires: rule.requires,
    status,
    evidence,
    unknownReason: null,
    points: 0,
    explanation: rule.explanation,
    fix: rule.fix,
    guided: rule.guided,
  };
}

export function FindingDetail({ ruleId }: { ruleId: RuleId }) {
  const { scan, catalog, gate, settings, adapters, capabilities, guidedMemory, acceptRule, unacceptRule, router } = useApp();
  const report = lastReport(scan.scan);
  const finding = report?.findings.find((f) => f.ruleId === ruleId);
  const result = report?.results.find((r) => r.ruleId === ruleId);
  const rule = catalog.rules.find((r) => r.id === ruleId);
  const missingResult = finding === undefined && result === undefined;

  let view: DetailView | null =
    finding !== undefined ? finding : rule !== undefined ? {
      ...fromRule(rule, result?.status ?? "unknown", result?.evidence ?? []),
      unknownReason: result?.unknownReason ?? null,
      ...(missingResult ? { headline: "No saved result for this check", unknownReason: "indeterminate" as const } : {}),
    } : null;
  const appSummary = ruleId === "TL-MAC-035" ? deriveAppCheckSummary(report) : null;
  const appCoverageUncertain = result?.status === "pass" && appSummary?.kind === "active" && appSummary.status === "unknown";
  // Stored results retain their evidence. The current app rule describes what that
  // evidence can establish, including older reports without inventory or quarantine coverage.
  const appObservation = result ?? finding;
  if (ruleId === "TL-MAC-035" && rule !== undefined && appObservation !== undefined) {
    const status = appCoverageUncertain ? "unknown" : appObservation.status;
    view = { ...fromRule(rule, status, appObservation.evidence), unknownReason: status === "unknown" ? appObservation.unknownReason ?? "indeterminate" : null, points: appObservation.points };
  }

  // "Left alone" only while the check fails: a rule in the map that passed since the last landing shows nothing.
  const accepted = view !== null && view.status === "fail" && isAccepted(guidedMemory, ruleId);
  // Each of the two buttons unmounts itself, so focus moves to the block that takes its place; opening the screen moves nothing.
  const offer = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const wasAccepted = useRef({ ruleId, accepted });
  useEffect(() => {
    const was = wasAccepted.current;
    wasAccepted.current = { ruleId, accepted };
    if (was.ruleId !== ruleId || was.accepted === accepted) return;
    (accepted ? strip : offer).current?.focus();
  }, [ruleId, accepted]);

  if (view === null) {
    return (
      <div className="screen detail">
        <h1>Check not found</h1>
        <p className="muted">This check is not in the current report.</p>
      </div>
    );
  }

  // A stale link or Back after a licence removal: the lock card only, until a valid key draws the page.
  if (gate.isHidden(view.ruleId)) return <HiddenFinding onBuy={() => void adapters.fixes.openBuyPage()} />;

  const live = scan.scan.kind === "ready";
  const rechecking = scan.scan.kind === "rechecking";
  // The kernel withheld the socket table from this build; no permission or fix changes that.
  const unsignedBuild = report !== null && hiddenBySocketTable(report, view);
  // A fix is only shown for a confirmed problem; an unknown check has nothing confirmed to fix yet.
  const fixable = !unsignedBuild && (view.status === "fail" || view.status === "review");
  const actionable = !missingResult && !appCoverageUncertain && (fixable || (!unsignedBuild && view.status === "unknown"));
  const inApp = gate.has("all_fixes");
  const apply = view.fix.apply;
  // Never on a critical item: its route is always free (DESIGN-TIERS F2).
  const fullOffer = fixable && !accepted && !inApp && apply.kind === "in_app" && view.severity !== "critical";
  // startWatch watches no in-app rule by itself, so the by-hand route names the sections.
  const byHandWatch: WatchSpec | undefined = !inApp && apply.kind === "in_app" ? { sections: apply.recheck, everyMs: WATCH_EVERY_MS } : undefined;
  const acceptedAt = accepted ? (guidedMemory.accepted[view.ruleId] ?? null) : null;
  const offered = fixable && view.status === "fail" && !accepted;
  const permissionPane = paneForReason(view.unknownReason);
  const openPane = (pane: SettingsPane) => void adapters.openSettingsPane(pane);
  const lastRecheck = scan.scan.kind === "ready" ? scan.scan.lastRecheck : null;
  const checkedAgain = lastRecheck !== null && view.requires.includes(lastRecheck.key) ? lastRecheck : null;
  const lead = ruleId === "TL-MAC-035" && view.status === "unknown" && !missingResult
    ? "This saved check has incomplete coverage. The text below says what it looks for."
    : EXPLANATION_LEAD[view.status];
  const fixing = scan.scan.kind === "ready" && scan.scan.fixing?.kind === "single" && scan.scan.fixing.plan.ruleId === view.ruleId ? scan.scan.fixing : null;
  const watching = scan.scan.kind === "ready" || scan.scan.kind === "rechecking" ? scan.scan.watching : null;
  const busy = scan.scan.kind === "ready" && scan.scan.fixing !== null && fixing === null;
  // The rule has left the report once it passes; the strip still says so, with the time of the read.
  const passedAt =
    watching?.ruleId === view.ruleId && watching.passedAt !== null
      ? watching.passedAt
      : fixing?.phase === "done" && fixing.result === "pass"
        ? report?.scannedAt ?? null
        : null;

  return (
    <div className="screen detail">
      <header className="detail-head">
        <h1>{view.headline}</h1>
        {/* A failing headline already reads as the problem, so the status word is for the other outcomes. */}
        <div className="detail-meta">
          <SeverityBadge severity={view.severity} />
          {view.status !== "fail" && <span className={`status status-${view.status}`}>{STATUS_LABELS[view.status]}</span>}
          {accepted && <span className="status status-left-alone">{ACCEPT.pill}</span>}
          <span className="muted small">
            {CATEGORY_LABELS[view.category]}
            {view.cis !== null ? ` · CIS ${view.cis}` : ""}
          </span>
        </div>
        {view.status === "unknown" && view.unknownReason !== null && (
          <p className="muted">{unsignedBuild ? SOCKET_TABLE_LABEL : UNKNOWN_REASON_LABELS[view.unknownReason]}</p>
        )}
        {ruleId === "TL-MAC-035" && report !== null && !missingResult && <p className="muted small">{appCheckObservedAt(report.collectedAt)}. This is a saved app check.</p>}
      </header>

      {missingResult && <section className="card" aria-labelledby="missing-result-heading"><h2 id="missing-result-heading">Run a Mac check first</h2><p>Check: {view.title}.</p><p>Talos has no saved observation for this check. Open the Mac check to collect a result.</p><button type="button" className="toolbar-button" onClick={() => openWorkspace(router, "review")}>Open Mac check</button></section>}

      {(permissionPane === "full_disk_access" || permissionPane === "automation") && view.status === "unknown" && (
        <PermissionCard kind={permissionPane} affected={[]} capabilities={capabilities} />
      )}

      {unsignedBuild && (
        <section className="card card-muted" aria-labelledby="unsigned-heading">
          <h2 id="unsigned-heading">Why this check could not run</h2>
          <p>{SOCKET_TABLE_COPY}</p>
        </section>
      )}

      {!fixable && passedAt !== null && <PassedStrip at={passedAt} />}

      {accepted && acceptedAt !== null && <AcceptStrip at={acceptedAt} onUndo={() => unacceptRule(view.ruleId)} focusRef={strip} />}

      {fixable && !accepted && (
        <FixCard
          finding={ruleId === "TL-MAC-035" ? { ...view, status: view.status === "review" ? "review" : "fail" } : finding ?? { ...view, status: view.status === "review" ? "review" : "fail" }}
          fixing={fixing}
          watching={watching}
          busy={busy || !live}
          inApp={inApp}
          onApply={(choice) => void scan.previewFix(view.ruleId, choice)}
          onOpenPane={(pane) => {
            openPane(pane);
            if (!live) return;
            if (byHandWatch === undefined) scan.startWatch(view.ruleId);
            else scan.startWatch(view.ruleId, byHandWatch);
          }}
          onReveal={(choice) => void scan.reveal(view.ruleId, choice)}
          onWatch={() => scan.startWatch(view.ruleId)}
        />
      )}

      {fullOffer && <Lock title={LOCKED_FIX_TITLE} body={LOCKED_FIX_BODY} action={<LicenceField onBuy={() => void adapters.fixes.openBuyPage()} />} />}

      {offered && <AcceptOffer onAccept={() => acceptRule(view.ruleId)} focusRef={offer} />}

      <section className="card" aria-labelledby="evidence-heading">
        <h2 id="evidence-heading">What was found</h2>
        {appSummary?.kind === "active" && appSummary.counts.inventoryComplete === false && <p className="muted small">The app inventory was incomplete. The listed app count is a lower bound, so this result does not cover every app.</p>}
        {appSummary?.kind === "active" && appSummary.counts.inventoryComplete === null && <p className="muted small">This saved result does not establish that the app inventory was complete. Run a full Mac check to collect current coverage.</p>}
        <EvidenceTable evidence={view.evidence} />
      </section>

      <section className="card" aria-labelledby="why-heading">
        <h2 id="why-heading">Why it matters</h2>
        {lead !== null && <p className="muted">{lead}</p>}
        <p>{view.explanation}</p>
      </section>

      {settings.explainer.aiEnabled && actionable && (live || rechecking) && <FindingAiCard ruleId={view.ruleId} />}

      {ruleId === "TL-MAC-035" && !missingResult && <section className="card" aria-labelledby="app-refresh-heading"><h2 id="app-refresh-heading">Refresh the app check</h2><p>Run a full Mac check to read app signatures and download marks again.</p><button type="button" className="toolbar-button" onClick={() => openWorkspace(router, "review")}>Open Mac check</button></section>}

      {ruleId !== "TL-MAC-035" && (actionable || checkedAgain !== null) && (
        <RecheckCard
          status={view.status}
          actionable={actionable}
          allowed={gate.has("recheck")}
          live={live}
          rechecking={rechecking}
          checkedAgain={checkedAgain}
          onRecheck={() => void scan.recheck(view.requires)}
        />
      )}
      <FixFlow />
    </div>
  );
}

/** The page of a hidden item: what the free version shows, why, and the licence field; nothing about the item itself. */
function HiddenFinding({ onBuy }: { onBuy(): void }) {
  return (
    <div className="screen detail detail-hidden">
      <section className="card lock" aria-labelledby="hidden-heading">
        <div className="lock-panel">
          <Icon icon={ICONS.lock} size={20} />
          <h1 id="hidden-heading" className="lock-title">
            {HIDDEN_FINDING_TITLE}
          </h1>
          <p className="lock-body-text lock-lines">{HIDDEN_FINDING_BODY}</p>
          <LicenceField onBuy={onBuy} />
        </div>
      </section>
    </div>
  );
}

/** Under the fix card and the offer: the one place that offers "Leave it alone" in the expert shell (DESIGN-ACCEPT.md section 2). */
function AcceptOffer({ onAccept, focusRef }: { onAccept(): void; focusRef: RefObject<HTMLDivElement | null> }) {
  return (
    <div ref={focusRef} tabIndex={-1} className="accept-offer">
      <p>{ACCEPT.offer}</p>
      <button type="button" className="button" onClick={onAccept}>
        {ACCEPT.link}
      </button>
    </div>
  );
}

/** In place of the fix card while the check is left alone: the date and the one undo. */
function AcceptStrip({ at, onUndo, focusRef }: { at: string; onUndo(): void; focusRef: RefObject<HTMLDivElement | null> }) {
  return (
    <div ref={focusRef} tabIndex={-1} role="status" className="status-strip accept-strip">
      <Icon icon={ICONS.eyeOff} />
      <span>{ACCEPT.strip.replace("{date}", formatDate(at))}</span>
      <button type="button" className="toolbar-button" onClick={onUndo}>
        {ACCEPT.undo}
      </button>
    </div>
  );
}

/** "Now passes, checked at 20:41" for a rule the watcher or a fix saw through; focus moves to it. */
function PassedStrip({ at }: { at: string }) {
  const strip = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    strip.current?.focus();
  }, []);
  return (
    <p ref={strip} tabIndex={-1} role="status" className="status-strip status-strip-passed">
      <Icon icon={ICONS.check} /> Now passes, checked at {formatTime(at)}
    </p>
  );
}

function RecheckCard({
  status,
  actionable,
  allowed,
  live,
  rechecking,
  checkedAgain,
  onRecheck,
}: {
  status: RuleStatus;
  actionable: boolean;
  allowed: boolean;
  live: boolean;
  rechecking: boolean;
  checkedAgain: { readonly at: string } | null;
  onRecheck(): void;
}) {
  const unknown = status === "unknown";
  const result = useRef<HTMLParagraphElement>(null);
  const resultAt = checkedAgain?.at ?? null;
  const previousAt = useRef(resultAt);

  // A fresh result that unmounted the button, or left focus on the document, is read next.
  useEffect(() => {
    if (resultAt === previousAt.current) return;
    previousAt.current = resultAt;
    if (resultAt === null) return;
    const active = document.activeElement;
    if (active === null || active === document.body || !active.isConnected) result.current?.focus();
  }, [resultAt]);

  return (
    <section className="card recheck" aria-labelledby="recheck-heading">
      <h2 id="recheck-heading">{!actionable ? "Checked again" : unknown ? "Check again" : "Done it?"}</h2>
      {actionable && unknown && <p className="muted">Once the reason above has been dealt with, check this item again on its own.</p>}
      <p className="recheck-result progress-note" role="status" ref={result} tabIndex={-1}>
        {checkedAgain === null ? "" : `Checked again at ${formatTime(checkedAgain.at)}. ${RECHECK_RESULT[status]}`}
      </p>
      {!actionable ? null : !allowed ? (
        <p className="muted">{LOCKED_RECHECK_NOTE}</p>
      ) : !live && !rechecking ? (
        <p className="muted">Run a fresh check-up first, then you can check this item again on its own.</p>
      ) : (
        <button
          type="button"
          className="button"
          onClick={() => {
            if (!rechecking) onRecheck();
          }}
          aria-disabled={rechecking}
          aria-busy={rechecking}
        >
          {rechecking ? "Checking again" : unknown ? "Check this item again" : "I've done this, check again"}
        </button>
      )}
    </section>
  );
}

/** The explanation lands field by field; a partial is shown with a caret until the whole answer is validated. */
export function ExplanationFields({ explanation, streaming }: { explanation: Partial<Explanation>; streaming: boolean }) {
  const why = explanation.whyItMattersForYou;
  const what = explanation.whatCouldHappen;
  const urgency = explanation.urgency;
  const caretOn = (field: "why" | "what") =>
    streaming && (field === "why" ? what === undefined && urgency === undefined : urgency === undefined);
  return (
    <div className="ai-body">
      {why !== undefined && (
        <>
          <p className="label">Why it matters for you</p>
          <ModelText text={why} caret={caretOn("why")} />
        </>
      )}
      {what !== undefined && (
        <>
          <p className="label">What could happen</p>
          <ModelText text={what} caret={caretOn("what")} />
        </>
      )}
      {urgency !== undefined && URGENCY_LABELS[urgency] !== undefined && (
        <>
          <p className="label">Urgency</p>
          <p>
            <span className={`pill urgency-${urgency}`}>{URGENCY_LABELS[urgency]}</span>
          </p>
        </>
      )}
    </div>
  );
}

function FindingAiCard({ ruleId }: { ruleId: RuleId }) {
  const flow = useAiCardFlow(ruleId);
  const { explain } = flow;
  const heading = useRef<HTMLDivElement>(null);
  const streaming = explain.kind === "running" && explain.target === ruleId;
  // The cache is read whatever the slot's kind, so an explanation from the check-up stays while another one runs.
  const cached = explainCache(explain).byRule[ruleId] ?? null;
  const explanation: Partial<Explanation> | null = streaming ? explain.partial : cached;
  const ready = !streaming && explanation !== null;
  // A cached explanation opens the card ready in place of the button; the availability states still come first.
  const state: AiCardState = ready && flow.state.kind === "available_idle" ? { kind: "ready" } : flow.state;
  const wasStreaming = useRef(false);
  // When the explanation the user asked for lands, read it next.
  useEffect(() => {
    if (wasStreaming.current && ready) heading.current?.focus();
    wasStreaming.current = streaming;
  }, [streaming, ready]);
  return (
    <div ref={heading} tabIndex={-1} className="ai-card-host">
      <AiCard kind="finding" state={state} provider={flow.provider} {...flow.handlers}>
        {explanation !== null && <ExplanationFields explanation={explanation} streaming={streaming} />}
      </AiCard>
    </div>
  );
}
