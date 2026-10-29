import { useMemo, useState } from "react";
import { ArrowUpRight, Check, ChevronDown, CircleHelp, Clock3, ShieldCheck, Sparkles } from "lucide-react";
import type { RuleId, WatchState } from "@talos/core";
import type { AdvisoryStatus } from "../advisories/port";
import type { FileProtection } from "../protection/port";
import { useProtectionStatus } from "../protection/useProtectionStatus";
import { useAdvisories } from "../advisories/useAdvisories";
import { useWatchController } from "../watch/watch-controller";
import { useApp } from "../app/context";
import { openAssistantRoute, openWorkspace } from "../app/router";
import { formatDateTime } from "../app/labels";
import { lastReport } from "../scan/machine";
import { buildAssistantBriefing, coverageLabel } from "./assistant-briefing";
import type { CoverageState } from "./assistant-briefing";
import { useAssistantBriefing } from "./useAssistantBriefing";
import { useMinuteClock } from "./useMinuteClock";
import "../styles/assistant-briefing.css";

const COVERAGE_ICONS = { current: Check, attention: CircleHelp, partial: CircleHelp, stale: Clock3, not_checked: CircleHelp, unavailable: CircleHelp, off: CircleHelp, checking: Clock3 } as const;

export function SecurityBriefing({ personBusy = false }: { personBusy?: boolean }) {
  const { adapters } = useApp();
  const files = useProtectionStatus(adapters.protection);
  const software = useAdvisories(adapters.advisories);
  const watch = useWatchController();
  return <AssistantBriefing files={files.value} filesUnavailable={files.error !== null} software={software.value} softwareUnavailable={software.error !== null} watch={watch.state} personBusy={personBusy} />;
}

/** One concise view of existing evidence. Background AI is an annotation, never action authority. */
export function AssistantBriefing({ files, filesUnavailable, software, softwareUnavailable, watch, personBusy = false }: {
  files: FileProtection | null; filesUnavailable: boolean; software: AdvisoryStatus | null; softwareUnavailable: boolean; watch: WatchState | null; personBusy?: boolean;
}) {
  const { scan, guidedMemory, settings, gate, router } = useApp();
  const [coverageOpen, setCoverageOpen] = useState(false);
  const report = lastReport(scan.scan);
  const checking = ["collecting", "evaluating", "presenting"].includes(scan.scan.kind);
  // Refresh at minute boundaries and when the app regains focus so saved evidence ages while the view is open.
  const now = useMinuteClock();
  const briefing = useMemo(() => buildAssistantBriefing({ report, checking, checkFailed: scan.scan.kind === "failed", accepted: Object.keys(guidedMemory.accepted) as RuleId[],
    files, filesUnavailable, software, softwareUnavailable, watch, watchLicensed: !gate.watchLocked, now }),
  [report, checking, scan.scan.kind, guidedMemory.accepted, files, filesUnavailable, software, softwareUnavailable, watch, gate.watchLocked, now]);
  const interpretation = useAssistantBriefing(briefing, report, personBusy);
  if (!settings.onboarded) return null;
  const needsCoverageReview = briefing.coverage.filter(c => !["current", "checking"].includes(c.state)).length;
  const primary = briefing.suggestions[0];
  return <section className="assistant-briefing" aria-labelledby="assistant-briefing-heading" data-checking={checking}>
    <div className="assistant-briefing-topline"><span><ShieldCheck size={15} aria-hidden="true" /> TALOS BRIEFING</span><span>Updates from your evidence</span></div>
    <h3 id="assistant-briefing-heading">{briefing.title}</h3>
    <p className="assistant-briefing-summary">{briefing.summary}</p>
    {primary && <div className="assistant-next-step">
      <span className="assistant-next-label">START HERE</span>
      <h4>{primary.title}</h4>
      <p>{primary.reason}</p>
      {primary.observedAt !== null && <time dateTime={primary.observedAt}>Observed {formatDateTime(primary.observedAt)}</time>}
      <button type="button" className="toolbar-button" onClick={() => openAssistantRoute(router, primary.route)}>{primary.action}<ArrowUpRight size={14} aria-hidden="true" /></button>
    </div>}
    {briefing.suggestions.length > 1 && <ul className="assistant-other-steps">{briefing.suggestions.slice(1).map(item => <li key={item.id}>
      <button type="button" onClick={() => openAssistantRoute(router, item.route)}><span>{item.title}</span><ArrowUpRight size={13} aria-hidden="true" /></button>
    </li>)}</ul>}
    {interpretation.kind === "ready" && <div className="assistant-interpretation"><span><Sparkles size={13} aria-hidden="true" /> AI perspective</span><p>{interpretation.text}</p><small>{interpretation.provider}. {interpretation.sources.length > 0 ? "Based on these observations:" : "Based on the coverage below."}</small>
      {interpretation.sources.length > 0 && <ul className="assistant-interpretation-sources" aria-label="AI perspective sources">{briefing.coverage.filter(item => interpretation.sources.includes(item.source)).map(item => <li key={item.source}><button type="button" onClick={() => item.panel === "overview" ? router.navigate({ name: "overview" }) : openWorkspace(router, item.panel)}>{item.label}<ArrowUpRight size={12} aria-hidden="true" /></button></li>)}</ul>}
    </div>}
    {interpretation.kind === "writing" && <p className="assistant-briefing-status" role="status"><Sparkles size={13} aria-hidden="true" /> Preparing an AI perspective…</p>}
    <details className="assistant-coverage" open={coverageOpen} onToggle={event => setCoverageOpen(event.currentTarget.open)}>
      <summary><span>Protection coverage</span><span>{needsCoverageReview > 0 ? `${needsCoverageReview} to review` : "View scope"}<ChevronDown size={13} aria-hidden="true" /></span></summary>
      <ul>{briefing.coverage.map(item => {
        const CoverageIcon = COVERAGE_ICONS[item.state as CoverageState];
        return <li key={item.source} data-state={item.state}>
          <button type="button" onClick={() => item.panel === "overview" ? router.navigate({ name: "overview" }) : openWorkspace(router, item.panel)}>
            <span className="assistant-coverage-title"><CoverageIcon size={14} aria-hidden="true" />{item.label}</span><span>{coverageLabel(item.state)}</span>
          </button><p>{item.detail}</p>{item.observedAt !== null && <time dateTime={item.observedAt}>{formatDateTime(item.observedAt)}</time>}
        </li>;
      })}</ul>
      <p className="assistant-coverage-note">Email review is separate. These observations do not establish that every app, file, account, or network connection is safe.</p>
    </details>
  </section>;
}
