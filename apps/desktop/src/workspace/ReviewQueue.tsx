import { FileWarning, Inbox, Package } from "lucide-react";
import { useApp } from "../app/context";
import { openWorkspace } from "../app/router";
import { showTechnicalDetails } from "../app/presentation";
import { groupFindings, PRODUCT_NAMES } from "../advisories/groups";
import { ResearchIncidents, useResearch } from "../advisories/ThreatWatch";
import { useAdvisories } from "../advisories/useAdvisories";
import type { ProtectionPort } from "../protection/port";
import { useProtectionStatus } from "../protection/useProtectionStatus";
import { unretainedFileWarning } from "../protection/scan-summary";
import { lastReport } from "../scan/machine";
import { AppCheckSummary } from "./AppCheckSummary";

export function useFileEvidence(port: ProtectionPort) {
  const { value, error } = useProtectionStatus(port);
  return { value, unavailable: error !== null };
}

export function ReviewQueue() {
  const { adapters, router, settings, scan } = useApp();
  const detailed = showTechnicalDetails(settings);
  const files = useFileEvidence(adapters.protection);
  const software = useAdvisories(adapters.advisories);
  const appReport = lastReport(scan.scan);
  const appSummaryVisible = scan.scan.kind === "idle" || scan.scan.kind === "failed" || scan.scan.kind === "ready" || scan.scan.kind === "rechecking";
  const detections = files.value?.incidents.filter(item => item.state !== "restored" && item.state !== "moved_aside") ?? [];
  const fileReport = files.value?.lastScan;
  const unretained = unretainedFileWarning(files.value);
  const fileIncomplete = unretained !== null || fileReport != null && (fileReport.status !== "completed" || fileReport.skipped > 0 || fileReport.limited);
  const groups = groupFindings(software.value?.report?.findings ?? []);
  const names = [...new Set(groups.map(group => PRODUCT_NAMES[group.product]))];
  const missingChecks = files.value?.lastScan == null || software.value?.report == null;
  const softwareUrgent = groups.some(group => group.kind !== "vulnerable_version");
  const maliciousArtifact = groups.some(group => group.kind === "malicious_artifact");
  const currentArtifact = groups.some(group => group.kind === "malicious_artifact" && group.findings.some(finding => finding.current));
  const softwareProblem = software.error || software.value?.lastError;
  const softwareIncomplete = (software.value?.report?.gaps.length ?? 0) > 0 || (software.value?.report?.unevaluated ?? 0) > 0;
  const softwareTitle = maliciousArtifact && softwareProblem ? "A saved malware alert needs review"
    : currentArtifact ? "Malicious software was found"
      : maliciousArtifact ? "An earlier malware alert needs review"
        : softwareProblem ? "Software status needs review"
          : softwareIncomplete && groups.length === 0 ? "Some software could not be checked"
          : detailed ? `${names.join(", ")} ${names.length === 1 ? "needs" : "need"} attention`
            : softwareUrgent ? "Review software before using it" : "A software update needs review";
  const softwareDescription = maliciousArtifact && softwareProblem ? "Do not run the affected copy. The latest check did not finish. Review the saved alert with Talos."
    : currentArtifact ? "Do not run this copy. Open the review for the next steps."
      : maliciousArtifact ? "If you still have that copy, do not run it until it has been checked again."
        : softwareProblem ? "The latest check did not finish. Review saved results before acting."
          : softwareIncomplete && groups.length === 0 ? "The software check is incomplete. Open the review for the next steps."
          : softwareUrgent ? "An installed version matches a reported malicious release. Review it before using it."
            : "Talos found a known security issue. Review the update options with guidance.";
  const hasFileAlert = detections.length > 0 || unretained !== null;
  const fileTitle = files.unavailable ? unretained !== null ? "A saved file check needs review"
    : hasFileAlert ? "A saved file alert needs review" : "File status needs review"
    : unretained !== null ? "File matches could not be saved"
      : detections.length === 0 ? "Some files could not be checked"
        : detailed ? `${detections.length} file ${detections.length === 1 ? "detection" : "detections"}`
          : detections.length === 1 ? "A file needs your attention" : `${detections.length} files need your attention`;
  const fileDescription = files.unavailable ? unretained !== null
    ? `${unretained} Saved file status could not be read. This earlier result may be out of date.`
    : hasFileAlert ? "Do not open the affected file until it has been checked again. Saved file status could not be read."
      : "Saved file status could not be read. Earlier results may be out of date."
    : unretained ?? (detections.length === 0 ? "The last file check is incomplete. Open the review for the next steps."
      : detections.every(item => item.testFile) ? "A test file was detected. Talos can guide you through the saved result."
        : "Review the file with Talos before opening it. You can choose what to do next.");
  const checkingMac = scan.scan.kind === "collecting" || scan.scan.kind === "evaluating" || scan.scan.kind === "presenting";
  // During the first check, keep the guide focused while still showing saved alerts.
  if (!detailed && checkingMac && !files.unavailable && !fileIncomplete && !softwareProblem && !softwareIncomplete && detections.length === 0 && groups.length === 0) return null;
  return <div className="review-queue">
    <div className="workspace-section-heading"><h3>{detailed ? "On this Mac" : "What needs your attention"}</h3>{detailed && <span className="workspace-meta">Local evidence</span>}</div>
    {files.unavailable || fileIncomplete || detections.length > 0 ? <article className="workspace-card" data-kind="file">
      <div className="workspace-card-heading"><FileWarning size={18} aria-hidden="true" /><h3>{fileTitle}</h3></div>
      <p className="muted small">{fileDescription}</p>
      {fileIncomplete && detections.length > 0 && unretained === null && <p role="status" className="workspace-meta">Some files could not be checked. The review explains the next steps.</p>}
      <button type="button" className="toolbar-button" onClick={() => openWorkspace(router, "files")}>{detections.length === 0 ? "Review file check" : "Review file detections"}</button>
      {unretained !== null && <button type="button" className="guided-link" onClick={() => openWorkspace(router, "history")}>View file check history</button>}
    </article> : null}
    {softwareProblem || softwareIncomplete || groups.length > 0 ? <article className="workspace-card" data-kind="software">
      <div className="workspace-card-heading"><Package size={18} aria-hidden="true" /><h3>{softwareTitle}</h3></div>
      <p className="muted small">{softwareDescription}</p>
      {softwareIncomplete && groups.length > 0 && <p role="status" className="workspace-meta">Some software could not be checked. The review explains the next steps.</p>}
      {groups.some(group => group.findings.some(finding => !finding.current)) && <p className="workspace-meta">Some results are from an earlier check. Open the review to check them again.</p>}
      <button type="button" className="toolbar-button" onClick={() => openWorkspace(router, "software")}>Review software</button>
    </article> : null}
    {appSummaryVisible && <AppCheckSummary report={appReport} placement="active" />}
    {files.value !== null && software.value !== null && !files.unavailable && !fileIncomplete && !software.error && !software.value.lastError && !softwareIncomplete && detections.length === 0 && groups.length === 0 && <div className="workspace-empty"><Inbox size={20} aria-hidden="true" /><p>{missingChecks ? "Some checks have no saved result." : "No saved file or software alerts to review."}</p><small>{missingChecks ? "Choose a file or software check when you’re ready." : "This reflects the saved checks and their scope."}</small>{missingChecks && !detailed && <ReviewLinks />}</div>}
    {(files.value === null && !files.unavailable || software.value === null && !software.error) && <p role="status" className="workspace-meta">Reading saved file and software evidence…</p>}
    <div className="workspace-card"><h3>Your inbox, with another pair of eyes</h3><p className="muted small">Connect Gmail to choose a message or review recent inbox mail for phishing indicators.</p><button type="button" className="toolbar-button" onClick={() => openWorkspace(router, "email")}>Review Gmail</button></div>
    {detailed ? <><ReviewLinks />{appSummaryVisible && <AppCheckSummary report={appReport} placement="complete" />}<ResearchQueue /></> : <details className="workspace-more-checks"><summary>More checks and security news</summary><p className="muted small">Run optional checks or read security news. News alone does not mean your Mac is affected.</p>{appSummaryVisible && <AppCheckSummary report={appReport} placement="complete" />}<ReviewLinks /><button type="button" className="guided-link" onClick={() => openWorkspace(router, "research")}>Security news</button></details>}
  </div>;
}

function ReviewLinks() {
  const { router } = useApp();
  return <div className="file-incident-actions"><button type="button" className="guided-link" onClick={() => openWorkspace(router, "files")}>File checks</button><button type="button" className="guided-link" onClick={() => openWorkspace(router, "software")}>Software checks and updates</button></div>;
}

function ResearchQueue() {
  const { adapters, router } = useApp();
  const research = useResearch(adapters.advisories);
  return <>
    {research.error && <p role="alert">{research.error}</p>}
    {research.value?.report && <ResearchIncidents value={research.value} />}
    {!research.value?.report && <div className="workspace-empty"><p>{research.value === null && !research.error ? "Reading saved threat research…" : research.error ? "Threat research status is unavailable." : "No saved threat research yet."}</p><button type="button" className="toolbar-button" onClick={() => openWorkspace(router, "watch")}>Set up threat research</button></div>}
  </>;
}
