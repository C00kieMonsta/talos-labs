import type { RuleId, ScanReport, WatchState } from "@talos/core";
import type { AdvisoryStatus } from "../advisories/port";
import type { FileProtection } from "../protection/port";
import { fileScanCoverage, unretainedFileWarning } from "../protection/scan-summary";
import type { Route, WorkspacePanel } from "../app/router";
import type { SecurityBriefingInput } from "@talos/core";

export type CoverageState = "current" | "attention" | "partial" | "stale" | "not_checked" | "unavailable" | "off" | "checking";
export interface BriefingCoverage {
  readonly source: "settings" | "files" | "software" | "watch";
  readonly label: string;
  readonly state: CoverageState;
  readonly detail: string;
  readonly observedAt: string | null;
  readonly panel: WorkspacePanel | "overview";
}
export interface BriefingSuggestion {
  readonly id: string;
  readonly priority: number;
  readonly title: string;
  readonly reason: string;
  readonly action: string;
  readonly route: Route;
  readonly observedAt: string | null;
}
export interface AssistantBriefing {
  readonly title: string;
  readonly summary: string;
  readonly suggestions: readonly BriefingSuggestion[];
  readonly coverage: readonly BriefingCoverage[];
  /** Closed source states and counts only. Null means the source has no readable saved count. */
  readonly modelInput: SecurityBriefingInput;
  readonly key: string;
}
export interface BriefingEvidence {
  readonly report: ScanReport | null;
  readonly checking: boolean;
  readonly checkFailed: boolean;
  readonly accepted: readonly RuleId[];
  readonly files: FileProtection | null;
  readonly filesUnavailable: boolean;
  readonly software: AdvisoryStatus | null;
  readonly softwareUnavailable: boolean;
  readonly watch: WatchState | null;
  readonly watchLicensed: boolean;
  readonly now: number;
}

const DAY_MS = 86_400_000;
const STATE_LABELS: Record<CoverageState, string> = {
  current: "Current evidence", attention: "Review needed", partial: "Partial coverage", stale: "Refresh needed",
  not_checked: "Not checked", unavailable: "Unavailable", off: "Off", checking: "Checking",
};
export function coverageLabel(state: CoverageState): string { return STATE_LABELS[state]; }

/** Future or malformed timestamps never establish fresh evidence. */
export function evidenceTime(value: string | null | undefined, now: number): string | null {
  if (typeof value !== "string" || !Number.isFinite(now)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= now + 60_000 ? new Date(parsed).toISOString() : null;
}
function ageState(at: string | null, now: number, maximumAge = DAY_MS): "current" | "stale" | "unavailable" {
  return at === null ? "unavailable" : now - Date.parse(at) > maximumAge ? "stale" : "current";
}
function count(value: number): number { return Number.isSafeInteger(value) && value > 0 ? Math.min(value, 1_000_000) : 0; }
function plural(n: number, singular: string, multiple = `${singular}s`): string { return `${n} ${n === 1 ? singular : multiple}`; }

/** Combines saved observations. It does not start collectors, change ratings or authorize actions. */
export function buildAssistantBriefing(input: BriefingEvidence): AssistantBriefing {
  const { report, files, software, watch, now } = input;
  const suggestions: BriefingSuggestion[] = [];
  const coverage: BriefingCoverage[] = [];
  const settingsAt = evidenceTime(report?.collectedAt, now);
  const fileAt = evidenceTime(files?.lastScan?.finishedAt, now);
  const softwareAt = evidenceTime(software?.report?.checkedAt, now);
  const watchAt = evidenceTime(watch?.lastCheckAt, now);
  const accepted = new Set(input.accepted);
  const settingsFindings = report?.findings.filter(f => f.status === "fail" && !accepted.has(f.ruleId)) ?? [];
  const unknownSettings = count(report?.score.counts.unknown ?? 0);
  const pendingFiles = files?.incidents.filter(i => i.state !== "restored" && i.state !== "moved_aside") ?? [];
  const unretained = unretainedFileWarning(files);
  const softwareFindings = software?.report?.findings ?? [];
  const knownSoftware = [...new Set(softwareFindings.map(f => f.advisory.id))].length;
  const incompleteFiles = files?.lastScan != null && (files.lastScan.status !== "completed" || files.lastScan.skipped > 0 || files.lastScan.limited) || unretained !== null;
  const incompleteSoftware = (software?.report?.gaps.length ?? 0) > 0 || (software?.report?.unevaluated ?? 0) > 0;
  const activeWatch = input.watchLicensed && watch?.licensed === true && watch.enabled;
  const watchPaused = activeWatch && watch.pausedUntil !== null && Date.parse(watch.pausedUntil) > now;

  const settingsState: CoverageState = input.checking ? "checking" : input.checkFailed ? "unavailable" : report === null ? "not_checked"
    : unknownSettings > 0 ? "partial" : ageState(settingsAt, now) !== "current" ? ageState(settingsAt, now) : settingsFindings.length > 0 ? "attention" : "current";
  coverage.push({ source: "settings", label: "Mac settings", state: settingsState, observedAt: settingsAt, panel: "overview",
    detail: input.checking ? "A settings check is running. Earlier evidence stays available." : input.checkFailed ? "The latest settings check did not finish. Earlier evidence may be out of date."
      : report === null ? "No saved Mac settings check." : unknownSettings > 0 ? `${plural(unknownSettings, "check")} could not decide.` : `${plural(settingsFindings.length, "setting")} to review. This covers selected settings.` });
  const fileState: CoverageState = input.filesUnavailable ? "unavailable" : files === null ? "checking" : files.busy ? "checking"
    : pendingFiles.length > 0 || unretained !== null ? "attention" : incompleteFiles || files.monitor.coverageGap ? "partial"
      : files.lastScan === null ? "not_checked" : ageState(fileAt, now);
  coverage.push({ source: "files", label: "Files", state: fileState, observedAt: fileAt, panel: "files",
    detail: input.filesUnavailable ? "Saved file evidence could not be read." : files === null ? "Reading saved file evidence."
      : files.busy ? "A file operation is running." : pendingFiles.length > 0 ? `${plural(pendingFiles.length, "saved detection")} to review.`
        : unretained !== null ? "Some signature matches could not be saved." : incompleteFiles || files.monitor.coverageGap ? "Some files or monitoring events were not checked."
          : files.lastScan === null ? "No saved file check. Monitoring and folder scans have separate scope." : `${fileScanCoverage(files.lastScan)} Other folders and later changes may not be covered.` });
  const softwareState: CoverageState = input.softwareUnavailable || software?.lastError ? "unavailable" : software === null || software.busy ? "checking"
    : knownSoftware > 0 ? "attention" : incompleteSoftware ? "partial" : software.report === null ? "not_checked" : software.stale ? "stale" : ageState(softwareAt, now);
  coverage.push({ source: "software", label: "Software", state: softwareState, observedAt: softwareAt, panel: "software",
    detail: input.softwareUnavailable || software?.lastError ? "The latest software status is unavailable. Saved findings still need review." : software === null ? "Reading saved software evidence."
      : software.busy ? "A software check is running." : knownSoftware > 0 ? `${plural(knownSoftware, "known advisory", "known advisories")} in saved results. Matches need local review.`
        : incompleteSoftware ? "Some selected software could not be assessed." : software.report === null ? "No saved software assessment." : "Supported software and selected folders only." });
  const watchState: CoverageState = !input.watchLicensed ? "unavailable" : watch === null ? "checking" : !activeWatch || watchPaused ? "off"
    : watch.checking ? "checking" : watch.unavailable.length > 0 ? "partial" : watch.rating !== "calm" ? "attention"
      : watch.lastCheckAt === null ? "not_checked" : ageState(watchAt, now, Math.max(5, watch.everyMinutes * 2) * 60_000);
  coverage.push({ source: "watch", label: "Mac watch", state: watchState, observedAt: watchAt, panel: "watch",
    detail: !input.watchLicensed ? "Scheduled Mac watch needs a licence. Manual checks remain available." : watch === null ? "Reading watch status."
      : !activeWatch ? "Scheduled Mac watch is off." : watchPaused ? "Scheduled Mac watch is paused." : watch.unavailable.length > 0 ? `${plural(watch.unavailable.length, "probe")} unavailable in the last watch cycle.`
        : watch.checking ? "A watch cycle is running." : "Periodic system observations. This is separate from file scanning." });

  if (pendingFiles.length > 0 || unretained !== null) suggestions.push({ id: "files", priority: 0,
    title: pendingFiles.length > 0 && pendingFiles.every(f => f.testFile) && unretained === null ? "Review your test detection" : "Review saved file alerts",
    reason: input.filesUnavailable ? "The current file status is unavailable. Earlier alerts still need review."
      : unretained !== null ? "Some signature matches could not be retained. Open the file review for coverage and next steps."
        : `${plural(pendingFiles.length, "file alert")} needs review before opening the affected file.`, action: "Open file review", route: { name: "home", panel: "files" }, observedAt: fileAt });
  if (knownSoftware > 0) {
    const malicious = softwareFindings.some(f => f.advisory.kind !== "vulnerable_version");
    suggestions.push({ id: "software", priority: malicious ? 1 : 3, title: malicious ? "Review a software security alert" : "Review available security updates",
      reason: `${plural(knownSoftware, "advisory match", "advisory matches")} in saved software evidence. ${input.softwareUnavailable || software?.lastError ? "The latest check did not finish." : "A version match needs review before deciding what to change."}`,
      action: "Open software review", route: { name: "home", panel: "software" }, observedAt: softwareAt });
  }
  if (activeWatch && watch.items.length > 0 && watch.rating !== "calm") suggestions.push({ id: "watch", priority: watch.rating === "act_now" ? 2 : 7,
    title: "Review changes noticed by Mac watch", reason: `${plural(watch.items.length, "observed change")} in the current watch review. Changes alone do not establish a compromise.`,
    action: "Open Mac watch", route: { name: "home", panel: "watch" }, observedAt: watchAt });
  const setting = [...settingsFindings].sort((a, b) => b.points - a.points || a.ruleId.localeCompare(b.ruleId))[0];
  if (setting !== undefined) suggestions.push({ id: setting.ruleId, priority: setting.severity === "critical" ? 4 : 6,
    title: setting.guided.headline, reason: input.checking ? "Earlier settings evidence. A fresh check is running." : input.checkFailed ? "Earlier settings evidence. The latest check did not finish."
      : ageState(settingsAt, now) !== "current" ? "Saved settings evidence needs a fresh check before acting." : setting.guided.why,
    action: "Review this setting", route: { name: "finding", ruleId: setting.ruleId }, observedAt: settingsAt });
  const firstGap = coverage.find(c => c.state === "partial" || c.state === "unavailable" || c.state === "stale");
  if (firstGap && !input.checking) suggestions.push({ id: `coverage-${firstGap.source}`, priority: 10,
    title: `Review ${firstGap.label.toLowerCase()} coverage`, reason: firstGap.detail, action: "Review coverage",
    route: firstGap.panel === "overview" ? { name: "overview" } : { name: "home", panel: firstGap.panel }, observedAt: firstGap.observedAt });
  suggestions.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  const gaps = coverage.filter(c => ["partial", "stale", "not_checked", "unavailable", "off"].includes(c.state)).length;
  const title = input.checking ? "Building your security picture" : suggestions.length > 0 ? "Your next steps" : "Your security at a glance";
  const summary = input.checking ? "Your Mac check is running in the background. You can keep using Talos."
    : suggestions.length > 0 ? "I’ve brought the useful next steps together from your saved evidence."
      : gaps > 0 ? "No saved alerts are queued here. Some areas still need a check or fresh evidence." : "No saved alerts are queued here. Each check covers the scope shown below.";
  const modelInput: SecurityBriefingInput = { observations: [
    { source: "settings", state: settingsState, counts: { needsReview: report === null ? null : count(settingsFindings.length), unknownChecks: report === null ? null : unknownSettings } },
    { source: "files", state: fileState, counts: { pendingAlerts: files === null ? null : count(pendingFiles.length), unretainedMatches: files === null ? null : unretained === null ? 0 : 1 } },
    { source: "software", state: softwareState, counts: { advisoryMatches: software?.report === null || software === null ? null : count(knownSoftware) } },
    { source: "watch", state: watchState, counts: { observedChanges: !activeWatch || watch === null ? null : count(watch.items.length), unavailableProbes: !activeWatch || watch === null ? null : count(watch.unavailable.length) } },
  ] };
  // Timestamps key the input but are never sent as free text to the provider.
  const key = JSON.stringify([report?.reportId ?? null, settingsAt, fileAt, softwareAt, watchAt, [...input.accepted].sort(), modelInput]);
  return { title, summary, suggestions: suggestions.slice(0, 3), coverage, modelInput, key };
}
