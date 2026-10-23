import { useEffect, useRef, useState } from "react";
import { useApp } from "../app/context";
import type { SoftwareFinding } from "./port";
import { advisoryError, useAdvisories } from "./useAdvisories";
import { ThreatWatch } from "./ThreatWatch";

const PRODUCTS = { node: "Node.js", php: "PHP", litellm: "LiteLLM" };

export function SoftwareSecurity() {
  const { adapters } = useApp();
  const port = adapters.advisories;
  const { value, error, refresh } = useAdvisories(port);
  const [actionError, setActionError] = useState<string | null>(null);
  const [action, setAction] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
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
  const problem = error ?? actionError ?? (value?.lastError ? advisoryError(value.lastError) : null);
  return <section id="software-security" tabIndex={-1} className="software-security" aria-labelledby="software-security-title">
    <h3 id="software-security-title">Software security</h3>
    <ThreatWatch />
    <h4>Local version and payload checks</h4>
    <p>Check installed PHP, Node.js and LiteLLM against published security advisories. Versions and file paths stay on this Mac.</p>
    <p className="muted">The check runs with your Mac check-up and menu bar watch. It reads installation metadata without starting these programs. Choose a project folder to include its Python environment.</p>
    <div className="file-incident-actions">
      <button type="button" className="toolbar-button" disabled={busy || value === null || error !== null} onClick={() => void run("scan", () => port.scan())}>Check software</button>
      <button type="button" className="toolbar-button" disabled={busy || value === null || error !== null} onClick={() => void run("choose", () => port.scan(true))}>Choose project folder</button>
      <button type="button" className="toolbar-button" disabled={busy || value === null || error !== null} onClick={() => void run("update", () => port.update())}>Update advisories</button>
      {busy && <button type="button" className="toolbar-button" onClick={() => { void port.cancel().catch((reason: unknown) => { if (mounted.current) setActionError(advisoryError(reason)); }); }}>Stop software check</button>}
    </div>
    <p className="muted">Update advisories downloads structured data from GitHub for these local version checks. No software inventory is uploaded by that download. These updates are manual. Internet threat watch above researches incidents across products.</p>
    {value !== null && <p className="muted">Known incident list reviewed {new Date(value.reviewedAt).toLocaleDateString()}. {value.downloadedAt === null ? "Upstream advisories have not been downloaded." : `Upstream data downloaded ${new Date(value.downloadedAt).toLocaleString()}.`} {value.stale && "Update the advisory data. Coverage is limited until it is refreshed."}</p>}
    {busy && <p role="status">{action === "update" ? "Downloading and checking advisory data. The previous results stay visible." : "A software check or research run is in progress."}</p>}
    {problem !== null && <p role="alert">{problem}</p>}
    {report === null && !busy && <p>No software check has been saved yet.</p>}
    {report != null && <>
      <p role="status">{report.assets.length} {report.assets.length === 1 ? "installation" : "installations"} read. {report.findings.length} {report.findings.length === 1 ? "match needs" : "matches need"} review. Checked {new Date(report.checkedAt).toLocaleString()}.</p>
      {report.findings.length === 0 && <p>No matches in the checked installations. This result covers the supported locations and advisory data only.</p>}
      {report.gaps.length > 0 && <div role="status"><p>The software check is incomplete.</p><ul>{report.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul></div>}
      {report.unevaluated > 0 && <p role="status">{report.unevaluated} version comparisons could not be evaluated. Those advisories remain unchecked.</p>}
      {(showAll ? report.findings : report.findings.slice(0, 25)).map((finding) => <AdvisoryRow key={`${finding.asset.path}:${finding.advisory.id}`} finding={finding} onSource={() => { void port.openSource(finding.advisory.id).catch((reason: unknown) => { if (mounted.current) setActionError(advisoryError(reason)); }); }} />)}
      {!showAll && report.findings.length > 25 && <button type="button" className="toolbar-button" onClick={() => setShowAll(true)}>Show {report.findings.length - 25} more matches</button>}
      <details><summary>Checked installations</summary>{report.assets.length === 0 ? <p>No supported installation metadata was found in this scope.</p> : <ul>{report.assets.map((asset) => <li key={asset.path}>{PRODUCTS[asset.product]} {asset.version}<p className="mono small">{asset.path}</p><p className="muted">{asset.evidence}</p></li>)}</ul>}</details>
    </>}
    {value !== null && value.roots.length > 0 && <details><summary>Selected project folders ({value.roots.length})</summary><ul>{value.roots.map((root) => <li className="mono small" key={root}>{root}</li>)}</ul><button type="button" className="toolbar-button" disabled={busy} onClick={() => void run("forget", () => port.scan(false, true))}>Forget project folders</button></details>}
    <details><summary>What this covers</summary><p>Homebrew and standard installation headers for Node.js and PHP, common Node.js version managers, user Python package folders, and selected project environments. Python checks include the three published LiteLLM payload hashes.</p><p>PHP coverage includes core records labelled PHP or php-src. Extension-specific records need separate review. Other packages, dependency lockfiles, containers, embedded runtimes, certificate trust stores, cloud services and remote servers are outside this check. Older unsupported runtimes and custom builds need vendor review. An installed version does not establish that an attacker can reach it or that it was exploited.</p><p>Known malicious release and payload checks use the reviewed incident list shipped with Talos. New incidents in that list require a Talos update. Downloaded upstream advisories may lag a disclosure. Metadata can be altered and does not verify the executable.</p></details>
  </section>;
}

function AdvisoryRow({ finding, onSource }: { finding: SoftwareFinding; onSource(): void }) {
  const { advisory, asset } = finding;
  const malicious = advisory.kind !== "vulnerable_version";
  return <article className="card file-incident software-advisory">
    <h4>{advisory.title}</h4>
    <p>{advisory.kind === "malicious_artifact" ? "Known malicious artifact found." : advisory.kind === "malicious_release" ? "A release associated with malicious artifacts is installed. This version match does not prove the installed files are malicious." : "An installed version matches a published vulnerability. Exploitation has not been established."}</p>
    {!finding.current && <p role="status">Last observed {new Date(finding.observedAt).toLocaleString()}. The incomplete recheck could not resolve this record.</p>}
    <p>{PRODUCTS[asset.product]} {asset.version === "unknown" ? "payload" : asset.version}. {advisory.severity}.</p>
    <p>{malicious ? "Do not start Python in this environment. Follow the incident guidance and rebuild it from a trusted release. If it ran, rotate exposed credentials from a clean device." : "Update to a vendor-fixed release, restart programs using this installation, then check software again. Custom builds and backported fixes need vendor confirmation."}</p>
    {advisory.fixed !== "" && <p>Vendor fixed releases: {advisory.fixed}</p>}
    <details><summary>Evidence</summary><p>{advisory.id}</p><p className="mono small">{asset.path}</p><p>{asset.evidence}</p><p>Affected versions: {advisory.affected}</p>{finding.sha256 !== null && <p className="mono small">SHA-256: {finding.sha256}</p>}<p className="mono small">{advisory.source}</p></details>
    <button type="button" className="toolbar-button" onClick={onSource}>Read source advisory</button>
  </article>;
}

export function SoftwareNotice() {
  const { adapters, router } = useApp();
  const { value, error } = useAdvisories(adapters.advisories);
  const count = value?.report?.findings.length ?? 0;
  const stale = value?.report != null && value.stale;
  const incomplete = value?.report != null && (value.report.gaps.length > 0 || value.report.unevaluated > 0);
  const failed = value?.lastError != null;
  if (error === null && count === 0 && !stale && !incomplete && !failed && value?.busy !== true) return null;
  return <aside className="file-detection-notice software-notice" role={count > 0 || error !== null || failed ? "alert" : "status"}>
    <p>{error !== null ? "The saved software security results could not be read." : failed ? "The last software security check did not finish." : count > 0 ? `${count} software security ${count === 1 ? "match needs" : "matches need"} review.` : value?.busy === true ? "Checking software security." : incomplete ? "The software security check has coverage gaps." : "Software advisory data needs an update."}</p>
    <button type="button" className="toolbar-button" onClick={() => router.navigate({ name: "settings", section: "software-security" })}>Review software security</button>
  </aside>;
}
