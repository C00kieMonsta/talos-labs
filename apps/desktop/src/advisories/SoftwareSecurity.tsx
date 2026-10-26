import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../app/context";
import { showTechnicalDetails } from "../app/presentation";
import { advisoryError, useAdvisories } from "./useAdvisories";
import { ThreatWatch } from "./ThreatWatch";
import { AutomaticSoftwareUpdates, SoftwareUpdateReview } from "./SoftwareUpdates";
import { groupFindings, PRODUCT_NAMES, type SoftwareGroup } from "./groups";

export function SoftwareSecurity({ includeResearch = false }: { includeResearch?: boolean }) {
  const { adapters, settings } = useApp(); const port = adapters.advisories;
  const technical = showTechnicalDetails(settings);
  const { value, error, refresh } = useAdvisories(port);
  const [actionError, setActionError] = useState<string | null>(null); const [action, setAction] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const busy = action !== null || value?.busy === true;
  async function run(name: string, work: () => Promise<void>) {
    if (busy) return;
    setAction(name); setActionError(null);
    try { await work(); await refresh(); }
    catch (reason) { if (mounted.current) setActionError(advisoryError(reason)); }
    finally { if (mounted.current) setAction(null); }
  }
  const report = value?.report;
  const groups = useMemo(() => groupFindings(report?.findings ?? []), [report]);
  const problem = error ?? actionError ?? (value?.lastError ? advisoryError(value.lastError) : null);
  const gaps = report?.gaps ?? [];
  return <section id="software-security" tabIndex={-1} className="software-security" aria-labelledby="software-security-title">
    <div className="software-heading"><div><h2 id="software-security-title">Software security</h2><p className="muted">{report == null ? "Check your installed software for published security issues." : groups.length > 0 ? `${groups.length} ${groups.length === 1 ? "software item needs" : "software items need"} attention.` : "No published matches in the checked software."}</p></div>
      <button type="button" className="button button-primary" disabled={busy || value === null || error !== null} onClick={() => void run("update", () => port.update())}>{action === "update" ? "Checking…" : "Refresh alerts"}</button>
    </div>
    {problem !== null && <p role="alert">{problem}</p>}
    {busy && <p role="status">Checking software security. <button type="button" className="guided-link" onClick={() => { void port.cancel().catch((reason: unknown) => setActionError(advisoryError(reason))); }}>Stop check</button></p>}
    {value?.stale && <p className="software-data-status" role="status">Security data needs refreshing. Use Refresh alerts.</p>}
    {(gaps.length > 0 || (report?.unevaluated ?? 0) > 0) && <p role="status">Some software could not be checked. Review the coverage below.</p>}
    {groups.length > 0 && <p className="muted small">An installed version needs attention. This does not mean the Mac has been attacked.</p>}
    <div className="software-groups">{groups.map((group) => <SoftwareGroupRow key={group.key} group={group} technical={technical} disabled={busy} statusUnavailable={error !== null || value?.lastError != null} onSource={(id) => { void port.openSource(id).catch((reason: unknown) => setActionError(advisoryError(reason))); }} />)}</div>
    <AutomaticSoftwareUpdates />
    <details className="software-coverage" open={technical}><summary>Technical details: coverage and checked software{report ? ` (${report.assets.length})` : ""}</summary>
      <p className="muted">Local checks cover Node.js, PHP and LiteLLM metadata. Runtimes and package code are not started. Versions and paths stay on this Mac.</p>
      <div className="file-incident-actions"><button type="button" className="toolbar-button" disabled={busy || value === null || error !== null} onClick={() => void run("scan", () => port.scan())}>Recheck local software</button><button type="button" className="toolbar-button" disabled={busy || value === null || error !== null} onClick={() => void run("choose", () => port.scan(true))}>Add project folder</button></div>
      <p>Project folders include Python environments. Containers, remote hosts, cloud accounts and certificate trust stores need separate checks.</p>
      {value && <p className="muted">{value.downloadedAt ? `Advisories downloaded ${new Date(value.downloadedAt).toLocaleString()}.` : "Upstream advisories have not been downloaded."} Bundled incident list reviewed {new Date(value.reviewedAt).toLocaleDateString()}. Refresh alerts downloads public GitHub data without uploading your inventory.</p>}
      {report && <><p>Checked {new Date(report.checkedAt).toLocaleString()}. {report.unevaluated} version comparisons could not be evaluated.</p>{gaps.length > 0 && <ul>{gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>}<ul>{report.assets.map((asset) => <li key={asset.path}>{PRODUCT_NAMES[asset.product]} {asset.version}<p className="mono small">{asset.path}</p></li>)}</ul></>}
      {(value?.roots.length ?? 0) > 0 && <><ul>{value?.roots.map((root) => <li className="mono small" key={root}>{root}</li>)}</ul><button type="button" className="toolbar-button" disabled={busy} onClick={() => void run("forget", () => port.scan(false, true))}>Forget project folders</button></>}
    </details>
    {includeResearch && <ThreatWatch />}
  </section>;
}

function SoftwareGroupRow({ group, onSource, disabled, technical, statusUnavailable }: { group: SoftwareGroup; disabled: boolean; technical: boolean; statusUnavailable: boolean; onSource(id: string): void }) {
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const name = PRODUCT_NAMES[group.product];
  const advisories = [...new Map(group.findings.map((f) => [f.advisory.id, f.advisory])).values()];
  const installations = [...new Map(group.findings.map((f) => [f.asset.path, f])).values()];
  const retained = group.findings.some((f) => !f.current);
  const maliciousArtifact = group.kind === "malicious_artifact";
  const currentArtifact = maliciousArtifact && group.findings.some((f) => f.current);
  const savedArtifact = maliciousArtifact && (statusUnavailable || !currentArtifact);
  const title = maliciousArtifact ? savedArtifact ? `${statusUnavailable ? "Saved" : "Earlier"} malware alert for ${name}` : `Malicious code found in ${name}` : group.kind === "malicious_release" ? `Review ${name} before using it` : `Update ${name}`;
  return <article className="software-group" data-kind={group.kind}>
    <header><h3>{title}</h3><span className="software-severity">{group.severity}</span></header>
    <p>{maliciousArtifact ? savedArtifact ? "If you still have this copy, do not run it until it has been checked again." : "Do not run this copy. If it has already run, use a trusted device to change credentials it could access, then replace it with a trusted release." : group.kind === "malicious_release" ? "This version matches a reported incident. The installed copy has not been verified as malicious. Review the recovery steps before using it." : `The next step will show whether Talos can update ${name} for you.`}</p>
    {retained && <p role="status">Some matches are from an earlier check. Recheck to confirm them.</p>}
    {group.kind === "malicious_release" && <p className="muted small">The release matches an incident report. Installed files have not been verified as malicious.</p>}
    {maliciousArtifact && <><button type="button" className="toolbar-button" aria-expanded={recoveryOpen} onClick={() => setRecoveryOpen((open) => !open)}>{recoveryOpen ? "Hide recovery steps" : "Review recovery steps"}</button>{recoveryOpen && <ol className="software-recovery-steps"><li>{savedArtifact ? "If you still have this copy, do not run it until it has been checked again." : "Keep this copy closed."}</li><li>If this copy ran and could access your accounts, use a trusted device to change those passwords and tokens.</li><li>{savedArtifact ? "If you still have this copy, ask the app or project owner to remove it and install a trusted release." : "Ask the app or project owner to remove this copy and install a trusted release."}</li></ol>}</>}
    {!maliciousArtifact && <SoftwareUpdateReview product={group.product} disabled={disabled} />}
    <details open={technical}><summary>Technical details and sources</summary>
      <ul className="software-installations">{installations.map((finding) => <li key={finding.asset.path}><strong>{name} {finding.asset.version}</strong>{!finding.current && <span> · Previously observed {new Date(finding.observedAt).toLocaleString()}</span>}<p className="mono small">{finding.asset.path}</p><p className="muted small">{finding.asset.evidence}</p>{finding.sha256 && <p className="mono small">SHA-256: {finding.sha256}</p>}</li>)}</ul>
      <ul className="software-source-list">{advisories.map((advisory) => <li key={advisory.id}><strong>{advisory.title}</strong><p className="muted small">{advisory.id}. Affected: {advisory.affected}.{advisory.fixed && ` Fixed releases: ${advisory.fixed}.`}</p><button type="button" className="guided-link" onClick={() => onSource(advisory.id)}>Read source advisory</button></li>)}</ul>
      <p className="muted small">Metadata does not verify executable contents, custom builds or backported fixes. Vendor guidance determines the fixed release.</p>
    </details>
  </article>;
}

export function SoftwareNotice() {
  const { adapters, router } = useApp(); const { value, error } = useAdvisories(adapters.advisories);
  const groups = groupFindings(value?.report?.findings ?? []);
  const names = [...new Set(groups.map((g) => PRODUCT_NAMES[g.product]))];
  const failed = value?.lastError != null;
  if (!error && !failed && groups.length === 0) return null;
  return <aside className="file-detection-notice software-notice" role={error || failed ? "alert" : "status"}>
    <p>{error || failed ? "Software security needs a fresh check." : `${names.join(", ")} ${names.length === 1 ? "needs" : "need"} attention.`}</p>
    <button type="button" className="toolbar-button" onClick={() => router.navigate({ name: "software" })}>Review software</button>
  </aside>;
}
