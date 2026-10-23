import { useEffect, useId, useRef, useState } from "react";
import { useApp } from "../app/context";
import type { FileIncident, FileProtection, FileScope } from "./port";

const ERRORS: Readonly<Record<string, string>> = {
  engine_unavailable: "ClamAV is not installed. This version uses a local ClamAV installation.",
  signatures_missing: "Download the detection rules before checking files.",
  signatures_stale: "The detection rules are too old. Update them before checking files.",
  signature_update_failed: "I couldn't update the detection rules. Check your connection and try again.",
  file_changed: "The file changed since it was checked. Check it again before moving it.",
  destination_exists: "A file is already there. I left both files where they were.",
  storage_invalid: "I couldn't read the saved detection records. They need review before another check.",
  incident_limit: "The detection record limit was reached. The existing records need review.",
  busy: "A file check or action is already running.",
  cancelled: "Stopped.",
};
function errorLine(error: unknown) { const key = typeof error === "string" ? error : error instanceof Error ? error.message : ""; return ERRORS[key] ?? "I couldn't finish that. The result is unverified."; }
const SCOPES: Readonly<Record<FileScope, string>> = { downloads: "Downloads", applications: "Applications in your home folder", startup: "Your start-up files" };

export function FileProtectionSection() {
  const { adapters, gate, settings } = useApp();
  const port = adapters.protection;
  const [status, setStatus] = useState<FileProtection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [monitorBusy, setMonitorBusy] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [scope, setScope] = useState<FileScope>("downloads");
  const mounted = useRef(true);
  const scopeId = useId();
  useEffect(() => { mounted.current = true; void port.status().then((next) => { if (mounted.current) setStatus(next); }, (reason: unknown) => { if (mounted.current) setError(errorLine(reason)); }); const stop = port.subscribe(() => { void port.status().then((next) => { if (mounted.current) setStatus(next); }).catch(() => undefined); }); return () => { mounted.current = false; stop(); }; }, [port]);
  async function run(kind: string, action: () => Promise<unknown>) {
    if (busy !== null || status?.busy === true) return;
    setBusy(kind); setError(null);
    try { await action(); const next = await port.status(); if (mounted.current) setStatus(next); }
    catch (reason) { if (mounted.current) setError(errorLine(reason)); }
    finally { if (mounted.current) setBusy(null); }
  }
  async function setMonitor(enabled: boolean) {
    if (monitorBusy) return;
    setMonitorBusy(true); setError(null);
    try { await port.watch(enabled); const next=await port.status(); if(mounted.current) setStatus(next); }
    catch(reason) { if(mounted.current) setError(errorLine(reason)); }
    finally { if(mounted.current) setMonitorBusy(false); }
  }
  useEffect(() => {
    if (busy === null && status?.busy !== true) return;
    let gone = false;
    const timer = setInterval(() => void port.status().then((next) => { if (!gone) setStatus(next); }).catch(() => undefined), 1000);
    return () => { gone = true; clearInterval(timer); };
  }, [busy, status?.busy, port]);
  // Undo stays available without a licence, as it does for start-up items.
  if (gate.watchLocked && ((status === null && error === null) || status?.incidents.length === 0)) return null;
  const engine = status?.engine;
  const ready = engine?.installed === true && engine.databasePresent && !engine.stale;
  const running = busy !== null || status?.busy === true;
  const report = status?.lastScan;
  return (
    <div id="file-protection" tabIndex={-1} className="file-protection"><h3>Check files</h3>
      <p>Look for known malware in the folder you choose. Files are read on this Mac and are not uploaded. This is separate from your settings grade.</p>
      {engine === undefined ? <p role="status">Reading the file checker.</p> : !engine.installed ? <p>{ERRORS.engine_unavailable}</p> : <>
        <p className="muted">ClamAV {engine.version}. {engine.databaseAt === null ? "No detection rules downloaded." : `${engine.stale ? "Rules need an update" : "Rules dated"}: ${new Date(engine.databaseAt).toLocaleDateString()}.`}</p>
        {!gate.watchLocked && <div className="setting-row"><span className="setting-text"><strong>Detection rules</strong><small>Updating downloads rules. Checking files works offline after setup.</small></span><button type="button" className="toolbar-button" disabled={running} onClick={() => void run("update", () => port.update())}>{busy === "update" ? "Updating…" : "Update detection rules"}</button></div>}
      </>}
      {!gate.watchLocked && <div className="setting-row file-scan-controls">
        <label className="setting-text" htmlFor={scopeId}>Folder to check</label>
        <select id={scopeId} value={scope} disabled={running} onChange={(event) => setScope(event.target.value as FileScope)}>{Object.entries(SCOPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        <button type="button" className="button button-primary" disabled={!ready || running} onClick={() => void run("scan", () => port.scan(scope))}>Check files</button>
        {running && <button type="button" className="toolbar-button" onClick={() => void port.cancel().catch((reason: unknown) => setError(errorLine(reason)))}>Stop</button>}
      </div>}
      {!gate.watchLocked && <label className="toggle setting-row"><span className="setting-text"><strong>Watch Downloads for file changes</strong><small>Checks changed folders while the menu bar watch runs. Files may run before a check finishes.</small></span><input type="checkbox" role="switch" aria-label="Watch Downloads for file changes" checked={status?.monitor.enabled === true} disabled={monitorBusy || (status?.monitor.enabled !== true && (running || !ready || !settings.watch.enabled))} onChange={(event) => void setMonitor(event.target.checked)} /></label>}
      {status?.monitor.enabled === true && <p role="status">{status.monitor.running ? "Downloads monitoring is running." : "Downloads monitoring is paused. Turn on the menu bar watch to resume."}{status.monitor.coverageGap ? " Some files could not be checked. Review the last result." : ""}{status.monitor.lastError !== null ? ` ${errorLine(status.monitor.lastError)}` : ""}</p>}
      {running && <p role="status">{busy === "scan" ? "Checking file contents. You can leave this screen while I work." : busy === "update" ? "Updating detection rules." : busy === "monitor" ? "Updating Downloads monitoring." : "Verifying the file action."}</p>}
      {report !== null && report !== undefined && <div role="status"><p>{report.status === "completed" ? "File check finished." : report.status === "cancelled" ? "File check stopped." : "File check is incomplete."} {report.filesScanned} files checked. {report.detections} matches. {report.skipped} skipped.</p>{(report.skipped > 0 || report.limited) && <p className="muted">Unreadable files, links, large files and scan limits leave gaps. A file check does not establish that the Mac is free of malware.</p>}</div>}
      {error !== null && <p role="alert">{error}</p>}
      {status?.incidents.map((incident) => <IncidentRow key={incident.id} incident={incident} disabled={running} canMove={!gate.watchLocked} onAction={(restore) => void run("action", () => port.act(incident.id, restore))} onReveal={() => void run("reveal", () => port.reveal(incident.id))} onNetwork={() => void run("network", () => adapters.openSettingsPane("network"))} />)}
      <p className="muted">A file move does not stop a running program or isolate this Mac. If an attack is active, disconnect Wi-Fi, Ethernet and other network links. Keep them disconnected until the cause is addressed.</p>
    </div>
  );
}
function IncidentRow({ incident, disabled, canMove, onAction, onReveal, onNetwork }: { incident: FileIncident; disabled: boolean; canMove: boolean; onAction(restore: boolean): void; onReveal(): void; onNetwork(): void }) {
  const [confirm, setConfirm] = useState<"move" | "restore" | null>(null);
  const moved = incident.state === "moved_aside";
  return <article className="card file-incident">
    <h3>{incident.testFile ? "Scanner test file detected" : "Known malware signature matched"}</h3>
    <p>{incident.state === "partial" ? "The file action is incomplete. Its location needs review." : moved ? "Moved aside. The file is no longer at its original location." : incident.state === "restored" ? "The file was put back. Its detection record is kept." : "The file has not been moved."}</p>
    <details><summary>File details</summary><p className="mono small">{incident.name}</p><p className="mono small">{incident.original}</p><p>Detection: {incident.signature}</p><p>Checked: {new Date(incident.detectedAt).toLocaleString()}</p><p className="mono small">SHA-256: {incident.sha256}</p></details>
    {confirm === null ? <div className="file-incident-actions">
      {moved ? <button type="button" className="toolbar-button" disabled={disabled} onClick={() => setConfirm("restore")}>Put it back</button> : canMove && (incident.state === "detected" || incident.state === "restored") ? <button type="button" className="toolbar-button" disabled={disabled} onClick={() => setConfirm("move")}>Move file aside</button> : null}
      <button type="button" className="toolbar-button" disabled={disabled} onClick={onReveal}>Show in Finder</button>
      {!moved && incident.state !== "restored" && <button type="button" className="toolbar-button" disabled={disabled} onClick={onNetwork}>Open Network settings</button>}
    </div> : <div className="file-action-confirm" role="group" aria-label={confirm === "restore" ? "Confirm restore" : "Confirm file move"}>
      <p>{confirm === "restore" ? "This puts the detected file back. It may run if opened. Restore only after you have reviewed the detection." : "This moves this file into Talos's private folder. Running programs and other copies are unaffected. Software using this account can still access it."}</p>
      <button type="button" className="toolbar-button" disabled={disabled} onClick={() => { onAction(confirm === "restore"); setConfirm(null); }}>{confirm === "restore" ? "Confirm put back" : "Confirm move"}</button>{" "}
      <button type="button" className="toolbar-button" disabled={disabled} onClick={() => setConfirm(null)}>Cancel</button>
    </div>}
  </article>;
}
