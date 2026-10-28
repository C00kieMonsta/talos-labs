import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useApp } from "../app/context";
import type { FileIncident, FileProtection, FileScope, ProtectionPort } from "./port";
import type { ProcessPreview, ProcessReport } from "./port";
import { ControlSwitch } from "../workspace/ControlSwitch";
import { openWorkspace } from "../app/router";
import { unretainedDetectionWarning } from "./scan-summary";

const ERRORS: Readonly<Record<string, string>> = {
  engine_unavailable: "ClamAV is not installed. This version uses a local ClamAV installation.",
  signatures_missing: "Download the detection rules before checking files.",
  signatures_stale: "The detection rules are too old. Update them before checking files.",
  signature_update_failed: "I couldn't update the detection rules. Check your connection and try again.",
  file_changed: "The file changed since it was checked. Check it again before moving it.",
  destination_exists: "A file is already there. I left both files where they were.",
  storage_invalid: "I couldn't read the saved detection records. They need review before another check.",
  storage_limit: "The saved file records reached their size limit. The previous records were kept.",
  incident_limit: "The detection record limit was reached. The existing records need review.",
  busy: "A file check or action is already running.",
  cancelled: "Stopped.",
  status_timeout: "The file status request timed out.",
  process_unavailable: "The running-program check could not be verified. Some programs may already have stopped. Check running programs again to review the latest result.",
  process_plan_expired: "That program check expired. Check running programs again before stopping them.",
  invalid_monitor_folder: "Choose a folder inside Downloads. Linked folders cannot be monitored.",
  monitor_enabled: "Turn off file monitoring before changing its folder.",
};
function errorLine(error: unknown) { const key = typeof error === "string" ? error : error instanceof Error ? error.message : ""; return ERRORS[key] ?? "I couldn't finish that. The result is unverified."; }
const SCOPES: Readonly<Record<FileScope, string>> = { downloads: "Downloads", applications: "Applications in your home folder", startup: "Your start-up files" };

/** Status is read-only. A lost IPC reply must not leave the screen waiting forever. */
function readStatus(port: ProtectionPort, signal: AbortSignal): Promise<FileProtection> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (value: FileProtection | null, error?: unknown) => {
      if (settled) return;
      settled = true; clearTimeout(timer); signal.removeEventListener("abort", cancel);
      if (value !== null) resolve(value); else reject(error);
    };
    const cancel = () => finish(null, "cancelled");
    const timer = setTimeout(() => finish(null, "status_timeout"), 5000);
    if (signal.aborted) { cancel(); return; }
    signal.addEventListener("abort", cancel, { once: true });
    void Promise.resolve().then(() => { if (signal.aborted) throw "cancelled"; return port.status(); }).then(value => finish(value), error => finish(null, error));
  });
}

export function FileProtectionSection({ view = "all" }: { view?: "all" | "files" | "monitor" }) {
  const { adapters, gate, settings, router } = useApp();
  const port = adapters.protection;
  const [status, setStatus] = useState<FileProtection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [monitorBusy, setMonitorBusy] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [scope, setScope] = useState<FileScope>("downloads");
  const mounted = useRef(true);
  const lifetime = useRef(new AbortController());
  const pendingRead = useRef<{ owner: AbortController; again: boolean; promise: Promise<boolean> } | null>(null);
  const optionsRef = useRef<HTMLDetailsElement>(null);
  const scopeId = useId();
  const optionsId = useId();
  const refresh = useCallback((): Promise<boolean> => {
    const owner = lifetime.current;
    const current = () => mounted.current && lifetime.current === owner && !owner.signal.aborted;
    if (!current()) return Promise.resolve(false);
    const pending = pendingRead.current;
    if (pending !== null && pending.owner === owner) { pending.again = true; return pending.promise; }
    const request = { owner, again: false, promise: Promise.resolve(false) };
    pendingRead.current = request;
    request.promise = (async () => {
      let applied = false;
      do {
        request.again = false;
        try {
          const next = await readStatus(port, owner.signal);
          if (current() && !request.again) { setStatus(next); setStatusError(null); applied = true; }
        } catch (reason) {
          if (current() && !request.again) { setStatusError(errorLine(reason)); applied = false; }
        }
      } while (current() && request.again);
      return current() && applied;
    })().finally(() => { if (pendingRead.current === request) pendingRead.current = null; });
    return request.promise;
  }, [port]);
  useEffect(() => {
    mounted.current = true; const owner = new AbortController(); lifetime.current = owner;
    setStatus(null); setStatusError(null); setError(null); setBusy(null); setMonitorBusy(false);
    void refresh(); const stop = port.subscribe(() => { void refresh(); });
    return () => { mounted.current = false; owner.abort(); stop(); };
  }, [port, refresh]);
  async function run<T,>(kind: string, action: () => Promise<T>, priority = false, observed?: (value: T) => void): Promise<T | undefined> {
    if (busy !== null || (!priority && status?.busy === true)) return;
    const owner = lifetime.current;
    const current = () => mounted.current && lifetime.current === owner;
    setBusy(kind); setError(null);
    try {
      const value = await action();
      if (!current()) return;
      observed?.(value);
      await refresh();
      if (current()) return value;
    }
    catch (reason) {
      if (current()) setError(errorLine(reason));
      // A native action may persist partial progress before returning an error.
      if (current()) await refresh();
    }
    finally { if (current()) setBusy(null); }
  }
  async function setMonitor(enabled: boolean) {
    if (monitorBusy) return;
    const owner = lifetime.current;
    const current = () => mounted.current && lifetime.current === owner;
    setMonitorBusy(true); setError(null);
    try { await port.watch(enabled); if (current()) await refresh(); }
    catch(reason) { if(current()) { setError(errorLine(reason)); await refresh(); } }
    finally { if(current()) setMonitorBusy(false); }
  }
  useEffect(() => {
    if (busy === null && status?.busy !== true) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = () => { void refresh().then(() => { if (!gone) timer = setTimeout(poll, 1000); }); };
    timer = setTimeout(poll, 1000);
    return () => { gone = true; clearTimeout(timer); };
  }, [busy, status?.busy, refresh]);
  const report = status?.lastScan;
  const unretained = unretainedDetectionWarning(report);
  // Saved alerts and undo stay available without a licence.
  if (gate.watchLocked && ((status === null && error === null && statusError === null) || status?.incidents.length === 0 && unretained === null)) return null;
  const engine = status?.engine;
  const ready = engine?.installed === true && engine.databasePresent && !engine.stale;
  const checkerStatus = statusError !== null ? "Status unavailable" : engine === undefined ? "Reading file checker status"
    : !engine.installed ? "Setup needed"
    : !engine.databasePresent ? "Detection rules needed"
    : engine.stale ? "Detection rules need an update"
    : "Ready to check selected files";
  const running = busy !== null || status?.busy === true;
  const unverified = status === null || statusError !== null;
  const rememberIncident = (next: FileIncident) => setStatus(current => current === null ? null : { ...current, incidents: current.incidents.map(item => item.id === next.id ? next : item) });
  const rememberProcess = (id: string, next: ProcessReport) => setStatus(current => current === null ? null : { ...current, incidents: current.incidents.map(item => item.id === id ? { ...item, processCheck: next } : item) });
  if (view === "monitor") return <section className="workspace-card watch-control-card" aria-labelledby="downloads-watch-heading">
    <div className="workspace-card-heading"><h3 id="downloads-watch-heading">Downloads monitoring</h3><span className="workspace-meta">{unverified ? "Status unavailable" : status?.monitor.coverageGap ? "Coverage incomplete" : status?.monitor.lastError ? "Needs attention" : status?.monitor.enabled ? status.monitor.running && ready ? "Watching" : "Paused" : "Off"}</span></div>
    <p className="muted small">Check new files with the local file checker. This is separate from web threat research.</p>
    <ControlSwitch label="Watch Downloads for file changes" description={status?.monitor.folder ?? "All of Downloads"} checked={status?.monitor.enabled === true} disabled={gate.watchLocked || monitorBusy || (status?.monitor.enabled !== true && (unverified || running || !ready || !settings.watch.enabled))} onChange={next => void setMonitor(next)} />
    {!settings.watch.enabled && <p className="muted small">Turn on the Mac watch above to run Downloads monitoring.</p>}
    {!ready && !unverified && <p className="muted small">The file checker needs setup or fresh rules before monitoring can start.</p>}
    {status?.monitor.coverageGap && <p role="status">Some files could not be checked. Coverage is incomplete.</p>}
    {unretained !== null && <p role="alert">{unretained}</p>}
    {(error || statusError || status?.monitor.lastError) && <p role="alert">{error ?? statusError ?? errorLine(status?.monitor.lastError)}</p>}
    {unverified && <button type="button" className="toolbar-button" onClick={() => void refresh()}>Reload file status</button>}
    <button type="button" className="guided-link" onClick={() => openWorkspace(router, "files")}>File checker and monitored folder</button>
  </section>;
  return (
    <div id="file-protection" tabIndex={-1} className="file-protection"><h3>Check files</h3><p className="muted small" role="status">File checker status: {checkerStatus}.</p>
      <p>Look for known malware in {SCOPES[scope]}. Files stay on this Mac.</p>
      {engine === undefined ? <p role="status">Reading the file checker.</p> : !engine.installed ? <p>Optional file checking needs setup. <button type="button" className="guided-link" aria-expanded={optionsOpen} aria-controls={optionsId} onClick={() => { setOptionsOpen(true); requestAnimationFrame(() => optionsRef.current?.querySelector("summary")?.focus()); }}>Review setup requirements</button></p> : !ready ? <div className="setting-row"><span className="setting-text">The file checker needs up-to-date detection rules.</span><button type="button" className="toolbar-button" disabled={running || unverified} onClick={() => void run("update", () => port.update())}>{busy === "update" ? "Updating…" : "Update detection rules"}</button></div> : null}
      {!gate.watchLocked && <div className="file-incident-actions">
        <button type="button" className="button button-primary" disabled={!ready || running || unverified} onClick={() => void run("scan", () => port.scan(scope))}>Check files</button>
        {running && <button type="button" className="toolbar-button" onClick={() => void port.cancel().catch((reason: unknown) => setError(errorLine(reason)))}>Stop</button>}
      </div>}
      {!gate.watchLocked && view !== "files" && <label className="toggle setting-row"><span className="setting-text"><strong>Watch Downloads for file changes</strong><small>Check new downloads while the menu bar watch runs.</small></span><input type="checkbox" role="switch" aria-label="Watch Downloads for file changes" checked={status?.monitor.enabled === true} disabled={monitorBusy || (unverified && status?.monitor.enabled !== true) || (status?.monitor.enabled !== true && (running || !ready || !settings.watch.enabled))} onChange={(event) => void setMonitor(event.target.checked)} /></label>}
      {view !== "files" && status?.monitor.enabled === true && <p role="status">{status.monitor.running && ready ? "Downloads monitoring is running." : ready ? "Downloads monitoring is paused. Turn on the menu bar watch to resume." : "Downloads monitoring is paused. Set up the file checker or update its detection rules to resume."}{status.monitor.coverageGap ? " Some files could not be checked." : ""}{status.monitor.lastError !== null ? ` ${errorLine(status.monitor.lastError)}` : ""}</p>}
      {view === "files" && <button type="button" className="guided-link" onClick={() => openWorkspace(router, "watch")}>Manage Downloads monitoring</button>}
      {running && <p role="status">{busy === "scan" ? "Checking file contents. You can leave this screen while I work." : busy === "update" ? "Updating detection rules." : "Checking the requested action."}</p>}
      {unretained !== null && <p role="alert">{unretained}</p>}
      {unretained === null && report != null && (report.status !== "completed" || report.skipped > 0 || report.limited) && <p role="status">Some files could not be checked. Open Last file check for details.</p>}
      {report !== null && report !== undefined && <details className="file-check-report"><summary>Last file check</summary><p role="status">{report.status === "completed" ? "File check finished." : report.status === "cancelled" ? "File check stopped." : "File check is incomplete."} {report.filesScanned} files checked. {report.detections} matches. {report.skipped} skipped.</p>{(report.skipped > 0 || report.limited) && <p className="muted">Unreadable files, links, large files and scan limits leave gaps. A file check cannot establish that the Mac is free of malware.</p>}</details>}
      {error !== null && <p role="alert">{error}</p>}
      {statusError !== null && <div className="file-status-recovery"><p role="alert">{statusError} The displayed file status may be out of date.</p><button type="button" className="toolbar-button" onClick={() => void refresh()}>Reload file status</button></div>}
      {status?.incidents.map((incident) => <IncidentRow key={incident.id} incident={incident} disabled={busy !== null || unverified} canMove={!gate.watchLocked} onAction={(restore) => run("action", () => port.act(incident.id, restore), true, rememberIncident)} onReveal={() => void run("reveal", () => port.reveal(incident.id), true)} onNetwork={() => void run("network", () => adapters.openSettingsPane("network"), true)} onPreview={() => run("process", () => port.processPreview(incident.id), true)} onStop={(plan) => run("process", () => port.processStop(plan), true, next => rememberProcess(incident.id, next))} />)}
      <details id={optionsId} ref={optionsRef} className="file-check-options" open={optionsOpen} onToggle={(event) => setOptionsOpen(event.currentTarget.open)}><summary>File check options</summary>
        {engine?.installed === true ? <p className="muted">ClamAV {engine.version}. {engine.databaseAt === null ? "No detection rules downloaded." : `${engine.stale ? "Rules need an update" : "Rules dated"}: ${new Date(engine.databaseAt).toLocaleDateString()}.`}</p> : <p>{ERRORS.engine_unavailable} Your other malware-protection software is separate from this optional checker.</p>}
        {!gate.watchLocked && <>
          {ready && <button type="button" className="toolbar-button" disabled={running || unverified} onClick={() => void run("update", () => port.update())}>Update detection rules</button>}
          <div className="setting-row"><label className="setting-text" htmlFor={scopeId}>Folder to check</label><select id={scopeId} value={scope} disabled={running} onChange={(event) => setScope(event.target.value as FileScope)}>{Object.entries(SCOPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
          <div className="setting-row"><span className="setting-text"><strong>Folder to monitor</strong><small>{status?.monitor.folder ?? "All of Downloads"}</small></span><button type="button" className="toolbar-button" disabled={running || unverified || status?.monitor.enabled === true} onClick={() => void run("folder", () => port.watchFolder(false))}>Choose folder inside Downloads</button>{status?.monitor.folder != null && <button type="button" className="toolbar-button" disabled={running || unverified || status.monitor.enabled} onClick={() => void run("folder", () => port.watchFolder(true))}>Use all Downloads</button>}</div>
        </>}
        <p className="muted">Detection rules are downloaded during setup and updates. File checks then work offline. A file may run before a background check finishes.</p>
        <p className="muted">Moving a file does not stop a running program or isolate this Mac. If an attack is active, disconnect Wi-Fi, Ethernet and other network links until the cause is addressed.</p>
      </details>
    </div>
  );
}

function IncidentRow({ incident, disabled, canMove, onAction, onReveal, onNetwork, onPreview, onStop }: { incident: FileIncident; disabled: boolean; canMove: boolean; onAction(restore: boolean): Promise<FileIncident | undefined>; onReveal(): void; onNetwork(): void; onPreview(): Promise<ProcessPreview | undefined>; onStop(plan: string): Promise<ProcessReport | undefined> }) {
  const [confirm, setConfirm] = useState<"move" | "restore" | null>(null);
  const moved = incident.state === "moved_aside";
  const actionButtonRef = useRef<HTMLButtonElement>(null);
  const outcomeRef = useRef<HTMLParagraphElement>(null);
  function cancelAction() { setConfirm(null); requestAnimationFrame(() => actionButtonRef.current?.focus()); }
  async function confirmAction() {
    if (confirm === null) return;
    const result = await onAction(confirm === "restore");
    if (result !== undefined) {
      setConfirm(null);
      requestAnimationFrame(() => outcomeRef.current?.focus());
    }
  }
  return <article className="card file-incident">
    <h3>{incident.testFile ? "Scanner test file detected" : "Known malware signature matched"}</h3>
    <p ref={outcomeRef} tabIndex={-1} role="status">{incident.state === "partial" ? "The file action is incomplete. Its location needs review." : moved ? "Moved aside. The file is no longer at its original location." : incident.state === "restored" ? "The file was put back. Its detection record is kept." : "The file has not been moved."}</p>
    <details><summary>File details</summary><p className="mono small">{incident.name}</p><p className="mono small">{incident.original}</p><p>Detection: {incident.signature}</p><p>Checked: {new Date(incident.detectedAt).toLocaleString()}</p><p className="mono small">SHA-256: {incident.sha256}</p></details>
    {confirm === null ? <div className="file-incident-actions">
      {moved ? <button ref={actionButtonRef} type="button" className="toolbar-button" disabled={disabled} onClick={() => setConfirm("restore")}>Put it back</button> : canMove && (incident.state === "detected" || incident.state === "restored") ? <button ref={actionButtonRef} type="button" className="toolbar-button" disabled={disabled} onClick={() => setConfirm("move")}>Move file aside</button> : null}
      <button type="button" className="toolbar-button" disabled={disabled} onClick={onReveal}>Show in Finder</button>
      {!moved && incident.state !== "restored" && <button type="button" className="toolbar-button" disabled={disabled} onClick={onNetwork}>Open Network settings</button>}
    </div> : <div className="file-action-confirm" role="group" aria-label={confirm === "restore" ? "Confirm restore" : "Confirm file move"}>
      <p>{confirm === "restore" ? "This puts the detected file back. It may run if opened. Restore only after you have reviewed the detection." : "This moves this file into Talos's private folder. Running programs and other copies are unaffected. Software using this account can still access it."}</p>
      <button type="button" className="toolbar-button" disabled={disabled} onClick={() => void confirmAction()}>{confirm === "restore" ? "Confirm put back" : "Confirm move"}</button>{" "}
      <button type="button" className="toolbar-button" disabled={disabled} onClick={cancelAction}>Cancel</button>
    </div>}
    {canMove && <ProcessAction incident={incident} disabled={disabled} onPreview={onPreview} onStop={onStop} />}
  </article>;
}
function ProcessAction({ incident, disabled, onPreview, onStop }: { incident: FileIncident; disabled: boolean; onPreview(): Promise<ProcessPreview | undefined>; onStop(plan: string): Promise<ProcessReport | undefined> }) {
  const [preview, setPreview] = useState<ProcessPreview | null>(null);
  const outcomeRef = useRef<HTMLParagraphElement>(null);
  const checkRef = useRef<HTMLButtonElement>(null);
  const reviewRef = useRef<HTMLParagraphElement>(null);
  const report = incident.processCheck;
  const focusAfterStop = useRef<"success" | "failure" | null>(null);
  useLayoutEffect(() => {
    const target = focusAfterStop.current;
    if (target === null || preview !== null) return;
    focusAfterStop.current = null;
    if (target === "success" || report?.complete === false) outcomeRef.current?.focus();
    else checkRef.current?.focus();
  }, [preview, report]);
  async function check() { const value = await onPreview(); if (value !== undefined) { setPreview(value); requestAnimationFrame(() => reviewRef.current?.focus()); } }
  function cancelPreview() { setPreview(null); requestAnimationFrame(() => checkRef.current?.focus()); }
  async function stop() {
    if (preview === null) return;
    const result = await onStop(preview.planId);
    // Native plans are single-use even if stopping fails. Require a fresh preview before another attempt.
    focusAfterStop.current = result === undefined ? "failure" : "success";
    setPreview(null);
  }
  const checkedAt = report ? new Date(report.checkedAt) : null;
  const hasReportTime = checkedAt !== null && Number.isFinite(checkedAt.getTime());
  const reportTime = hasReportTime && checkedAt !== null && report !== null && report !== undefined
    ? <time dateTime={report.checkedAt}>{checkedAt.toLocaleString()}</time>
    : "time unavailable";
  return <div className="file-process-action">
    {report !== null && report !== undefined && <p ref={outcomeRef} tabIndex={-1} role="status">{report.complete ? <>Saved stop result from {reportTime}: </> : <>Saved stop result is incomplete. Last saved result {hasReportTime ? <>from {reportTime}</> : reportTime}: </>}{report.noLongerRunning} of {report.matched} matched programs no longer running. {report.remainingMatches > 0 ? `${report.remainingMatches} matches remain. ` : ""}{report.unverified > 0 ? `${report.unverified} program results are unverified. ` : ""}{report.unreadable > 0 ? `${report.unreadable} programs could not be checked. ` : ""}{report.limited ? "The program check reached its limit. " : ""}{!report.complete ? "Some results could not be verified. " : ""}Check running programs for a current result. {!report.complete ? "Get a current result before another stop. " : ""}Programs can start again.</p>}
    {preview === null ? <button ref={checkRef} type="button" className="toolbar-button" disabled={disabled} onClick={() => void check()}>Check running programs</button> : <div role="group" aria-label="Review matched programs">
      <p ref={reviewRef} tabIndex={-1}>{preview.matched} running {preview.matched === 1 ? "program matches" : "programs match"} this file in your account. {preview.unreadable > 0 || preview.limited ? "Some programs could not be checked. " : ""}Scripts, other accounts and changed executables may not be matched.</p>
      {preview.matched > 0 && <><p>Stop these programs, using force if needed. Unsaved work may be lost. This does not block network access or prevent a restart.</p><button type="button" className="toolbar-button" disabled={disabled} onClick={() => void stop()}>Confirm stop matched programs</button>{" "}</>}
      <button type="button" className="toolbar-button" disabled={disabled} onClick={cancelPreview}>{preview.matched > 0 ? "Cancel" : "Close program check"}</button>
    </div>}
  </div>;
}
