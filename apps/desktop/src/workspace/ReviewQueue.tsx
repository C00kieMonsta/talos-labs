import { useEffect, useState } from "react";
import { FileWarning, Inbox, Package } from "lucide-react";
import { useApp } from "../app/context";
import { openWorkspace } from "../app/router";
import { groupFindings, PRODUCT_NAMES } from "../advisories/groups";
import { ResearchIncidents, useResearch } from "../advisories/ThreatWatch";
import { useAdvisories } from "../advisories/useAdvisories";
import type { FileProtection, ProtectionPort } from "../protection/port";

export function useFileEvidence(port: ProtectionPort) {
  const [value, setValue] = useState<FileProtection | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let gone = false; let sequence = 0;
    const pending = new Set<ReturnType<typeof setTimeout>>();
    setValue(null); setUnavailable(false);
    const refresh = () => {
      const request = ++sequence;
      const current = () => !gone && request === sequence;
      let settled = false;
      const timer = setTimeout(() => { pending.delete(timer); settled = true; if (current()) setUnavailable(true); }, 5000);
      pending.add(timer);
      void Promise.resolve().then(() => port.status()).then(next => {
        if (!settled && current()) { setValue(next); setUnavailable(false); }
      }, () => { if (!settled && current()) setUnavailable(true); }).finally(() => { clearTimeout(timer); pending.delete(timer); });
    };
    refresh(); const stop = port.subscribe(refresh);
    return () => { gone = true; ++sequence; pending.forEach(clearTimeout); stop(); };
  }, [port]);
  return { value, unavailable };
}

export function ReviewQueue() {
  const { adapters, router } = useApp();
  const files = useFileEvidence(adapters.protection);
  const software = useAdvisories(adapters.advisories);
  const research = useResearch(adapters.advisories);
  const detections = files.value?.incidents.filter(item => item.state !== "restored" && item.state !== "moved_aside") ?? [];
  const groups = groupFindings(software.value?.report?.findings ?? []);
  const names = [...new Set(groups.map(group => PRODUCT_NAMES[group.product]))];
  const missingChecks = files.value?.lastScan == null || software.value?.report == null;
  return <div className="review-queue">
    <div className="workspace-section-heading"><h3>On this Mac</h3><span className="workspace-meta">Local evidence</span></div>
    {files.unavailable || detections.length > 0 ? <article className="workspace-card" data-kind="file">
      <div className="workspace-card-heading"><FileWarning size={18} aria-hidden="true" /><h3>{files.unavailable ? "File status needs review" : `${detections.length} file ${detections.length === 1 ? "detection" : "detections"}`}</h3></div>
      <p className="muted small">{files.unavailable ? "Saved file status could not be read. Earlier evidence may be out of date." : detections.every(item => item.testFile) ? "Test-file detections. Review the saved result and response options." : "Review the saved detection before moving a file or stopping a program."}</p>
      <button type="button" className="toolbar-button" onClick={() => openWorkspace(router, "files")}>Review file detections</button>
    </article> : null}
    {software.error || software.value?.lastError || groups.length > 0 ? <article className="workspace-card" data-kind="software">
      <div className="workspace-card-heading"><Package size={18} aria-hidden="true" /><h3>{groups.length > 0 ? `${names.join(", ")} ${names.length === 1 ? "needs" : "need"} attention` : "Software status needs review"}</h3></div>
      <p className="muted small">{software.error || software.value?.lastError ? "The latest check did not finish. Review saved evidence before acting." : "Published security matches. Review affected copies and available updates."}</p>
      <button type="button" className="toolbar-button" onClick={() => openWorkspace(router, "software")}>Review software</button>
    </article> : null}
    {files.value !== null && software.value !== null && !files.unavailable && !software.error && !software.value.lastError && detections.length === 0 && groups.length === 0 && <div className="workspace-empty"><Inbox size={20} aria-hidden="true" /><p>{missingChecks ? "Some checks have no saved result." : "No saved file or software alerts to review."}</p><small>{missingChecks ? "Run the missing checks to build this review." : "This reflects the saved checks and their scope."}</small></div>}
    {(files.value === null && !files.unavailable || software.value === null && !software.error) && <p role="status" className="workspace-meta">Reading saved file and software evidence…</p>}
    <div className="file-incident-actions"><button type="button" className="guided-link" onClick={() => openWorkspace(router, "files")}>File checks</button><button type="button" className="guided-link" onClick={() => openWorkspace(router, "software")}>Software checks and updates</button></div>
    {research.error && <p role="alert">{research.error}</p>}
    {research.value?.report && <ResearchIncidents value={research.value} />}
    {!research.value?.report && <div className="workspace-empty"><p>{research.value === null && !research.error ? "Reading saved threat research…" : research.error ? "Threat research status is unavailable." : "No saved threat research yet."}</p><button type="button" className="toolbar-button" onClick={() => openWorkspace(router, "watch")}>Set up threat research</button></div>}
  </div>;
}
