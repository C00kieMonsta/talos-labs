import { useEffect, useMemo, useRef, useState } from "react";
import type { SecurityTimelineItem, WatchState } from "@talos/core";
import { buildSecurityTimeline } from "@talos/core";
import { Activity, ArrowLeft, ArrowRight, ChevronRight, Clock3, HardDriveDownload, History, Laptop, LockKeyhole, LogIn, Radio, ScanLine, Shield, ShieldAlert, ShieldCheck } from "lucide-react";
import { useApp } from "../app/context";
import { WATCH_PROBE_LABELS } from "../app/labels";
import { openWorkspace, PROTECTION, type Route } from "../app/router";
import { COVERAGE } from "../guided/copy";
import { WatchSection } from "../screens/WatchSection";
import { useWatchController } from "../watch/watch-controller";
import { useSecurityHistory } from "../workspace/useSecurityHistory";
import { FileProtectionSection } from "./FileProtectionSection";
import type { FileProtection } from "./port";
import { unretainedFileWarning } from "./scan-summary";
import { useProtectionStatus } from "./useProtectionStatus";
import { ProtectionSchedule } from "./ProtectionSchedule";
import { SystemActivityReview } from "./SystemActivityReview";
import { currentSignals, SIGNAL_AREAS, SIGNAL_CHANGES } from "./watch-activity";
import "./protection-dashboard.css";

const SOURCE_LABELS = { settings: "Checkup", watch: "Mac watch", files: "File checker", software: "Software", research: "Research" } as const;

const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function dateLine(at: string | null, empty: string) {
  if (at === null || !Number.isFinite(Date.parse(at))) return empty;
  return <time dateTime={at}>{shortDate.format(new Date(at))}</time>;
}

function watchCopy(state: WatchState | null, error: string | null) {
  if (error !== null) return { title: "Monitoring status unavailable", detail: error, badge: "Status unknown", tone: "warning" };
  if (state === null) return { title: "Checking protection", detail: "Waiting for the local monitoring service.", badge: "Status pending", tone: "neutral" };
  if (!state.enabled) return { title: "Turn on Mac monitoring", detail: "Talos checks for unusual changes to startup items, accounts, network settings, and system defenses.", badge: "Watch off", tone: "neutral" };
  if (state.pausedUntil !== null && Date.parse(state.pausedUntil) > Date.now()) return { title: "Mac monitoring paused", detail: "Scheduled system checks will resume when the pause ends.", badge: "Paused", tone: "warning" };
  if (state.lastCheckAt === null) return state.firstRun
    ? { title: "Building your baseline", detail: "Talos is taking its first look at this Mac. Later checks compare against this baseline.", badge: "Watch starting", tone: "neutral" }
    : { title: "Starting Mac monitoring", detail: "Talos is preparing a fresh check for this session.", badge: "Watch starting", tone: "neutral" };
  if (state.unavailable.length > 0) return { title: "Monitoring with limited coverage", detail: "Talos is checking the areas it can read. Some checks need permissions or a signed app build.", badge: "Coverage limited", tone: "warning" };
  return { title: "Mac monitoring is on", detail: "Talos checks for unusual changes in the background, including when you close this window.", badge: "Watch active", tone: "good" };
}

function fileCopy(files: FileProtection | null, error: string | null) {
  if (error !== null) return { label: "Status unavailable", detail: "Refresh to verify the local checker.", tone: "warning" };
  if (files === null) return { label: "Checking status", detail: "Reading the local file checker.", tone: "neutral" };
  if (!files.engine.installed) return { label: "Setup needed", detail: "Install ClamAV to enable signature checks in Downloads.", tone: "warning" };
  if (!files.engine.databasePresent || files.engine.stale) return { label: "Rules needed", detail: "Download current detection rules before scanning.", tone: "warning" };
  if (files.monitor.lastError !== null || files.monitor.coverageGap) return { label: "Coverage limited", detail: "Some changes may still need a file check.", tone: "warning" };
  if (files.monitor.running) return { label: "Watching", detail: "New and changed files are checked on this Mac.", tone: "good" };
  if (files.monitor.enabled) return { label: "Paused", detail: "File monitoring is enabled and waiting for the Mac watch.", tone: "warning" };
  return { label: "Watch off", detail: "The local file checker is ready to watch Downloads.", tone: "neutral" };
}

function loginCopy(state: WatchState | null) {
  if (state === null) return "Checking the login item.";
  if (!state.enabled) return "Starts after you enable monitoring.";
  if (state.loginItemConfigured === false) return "The login item is missing for this app.";
  if (state.loginItemConfigured !== true) return "Login item status unavailable.";
  switch (state.loginAuthorization) {
    case "allowed": return "macOS allows Talos to start at login.";
    case "requires_approval": return "Approval needed in System Settings under Login Items & Extensions.";
    case "unregistered": return "macOS has yet to register this login item.";
    default: return "Login item configured. macOS approval status is unavailable.";
  }
}

export function ProtectionDashboard({ route }: { route: Extract<Route, { name: "protection" }> }) {
  if (route.view === "activity") return <SystemActivityReview signalId={route.signalId} />;
  if (route.view === "files") return <FileReview incidentId={route.incidentId} />;
  return <DashboardOverview />;
}

function FileReview({ incidentId }: { incidentId?: string }) {
  const { router } = useApp();
  return <div className="protection-page protection-files-page">
    <button className="protection-text-button" type="button" onClick={() => {
      if (router.previous?.name === "protection") router.back();
      else if (incidentId !== undefined) router.replace({ name: "protection", view: "files" });
      else router.root(PROTECTION);
    }}><ArrowLeft size={16} aria-hidden="true" /> {incidentId !== undefined && (router.previous?.name !== "protection" || router.previous.view === "files") ? "All file detections" : "Back to Protection"}</button>
    <div className="protection-heading"><div>
      <h1>{incidentId === undefined ? "File protection" : "File detection"}</h1>
      <p>{incidentId === undefined ? "Check files and review saved detections." : "Review the local evidence and choose how to respond."}</p>
    </div></div>
    <div className="protection-card"><FileProtectionSection view="protection" incidentId={incidentId} /></div>
  </div>;
}

function DashboardOverview() {
  const { adapters, router } = useApp();
  const watch = useWatchController();
  const state = watch.state;
  const refreshWatchStatus = watch.refreshStatus;
  useEffect(() => {
    const refresh = () => { void refreshWatchStatus(); };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refreshWatchStatus]);
  const files = useProtectionStatus(adapters.protection);
  const history = useSecurityHistory(adapters.journal, adapters.protection, adapters.advisories, adapters.watch);
  const timeline = useMemo(() => history.page === null ? [] : buildSecurityTimeline(history.page.entries, { limit: 5 }), [history.page]);
  const [pending, setPending] = useState<"watch" | "downloads" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const changing = useRef(false);
  const regular = watchCopy(state, watch.statusError);
  const file = fileCopy(files.value, files.error);
  const paused = state?.pausedUntil != null && Date.parse(state.pausedUntil) > Date.now();
  const incidents = files.value?.incidents.filter(incident => incident.state !== "moved_aside" && incident.state !== "restored") ?? [];
  const unretained = unretainedFileWarning(files.value);
  const signals = currentSignals(state);
  const review = incidents.length > 0 || unretained !== null || signals.length > 0;
  const manageFiles = (incidentId?: string) => router.navigate({ name: "protection", view: "files", incidentId });
  const control = useRef<HTMLDetailsElement>(null);

  async function change(target: "watch" | "downloads") {
    if (changing.current) return;
    changing.current = true;
    setError(null);
    setPending(target);
    try {
      if (target === "downloads") {
        const monitor = await adapters.protection.watch(true);
        files.accept(previous => previous === null ? null : { ...previous, monitor });
        await files.refresh();
      } else {
        await adapters.watch.setEnabled(true);
        if (state?.enabled === false && state.notify && watch.memory.notifyAskedAt === null) await watch.requestNotifyPermission();
      }
    } catch {
      setError(target === "watch" ? "The monitoring change could not be verified. Try again." : "Downloads monitoring could not start. Open file protection to check its setup.");
    } finally {
      changing.current = false;
      setPending(null);
    }
  }

  return <div className="protection-page">
    <div className="protection-heading">
      <div><h1>Protection</h1><p>See what Talos is watching on this Mac.</p></div>
      <button className="protection-button protection-button-quiet" type="button" onClick={() => { if (control.current) { control.current.open = true; control.current.querySelector("summary")?.focus(); control.current.scrollIntoView({ block: "nearest" }); } }}><Radio size={16} aria-hidden="true" /> Monitoring settings</button>
    </div>

    <section className="protection-hero" aria-labelledby="protection-state">
      <div className="protection-hero-content">
        <span className="protection-live" data-tone={regular.tone}><span aria-hidden="true" /> {regular.badge}</span>
        <h2 id="protection-state">{regular.title}</h2>
        <p>{regular.detail}</p>
        <div className="protection-hero-actions">
          {watch.statusError === null ? <button type="button" className="protection-button protection-button-primary" disabled={state === null || pending !== null || state.checking} onClick={() => state?.enabled ? watch.checkNow() : void change("watch")}>
            <ScanLine size={17} aria-hidden="true" />{pending === "watch" ? "Saving…" : state?.checking ? "Checking…" : paused ? "Resume and check" : state?.enabled ? "Check now" : "Enable monitoring"}
          </button> : <button type="button" className="protection-button protection-button-primary" onClick={() => void watch.refreshStatus()}><Radio size={17} aria-hidden="true" /> Refresh status</button>}
          <span><Clock3 size={15} aria-hidden="true" />{state?.lastCheckAt ? <>Last checked {dateLine(state.lastCheckAt, "at an unknown time")}</> : "Waiting for first check"}</span>
        </div>
      </div>
      <div className="protection-orbit" aria-hidden="true">
        <span /><span /><span />
        <div className="protection-emblem">{regular.tone === "good" ? <ShieldCheck /> : regular.tone === "warning" ? <ShieldAlert /> : <Shield />}</div>
      </div>
    </section>

    {error !== null && <p className="protection-error" role="alert">{error}</p>}
    {review && <section className="protection-review" aria-labelledby="protection-review-heading">
      <ShieldAlert className="protection-review-icon" size={22} aria-hidden="true" />
      <div>
        <h2 id="protection-review-heading">Needs review</h2>
        {incidents.length > 0 && <p>{incidents.length === 1 ? "One file detection needs a decision." : `${incidents.length} file detections need a decision.`} {incidents.every(row => row.testFile) ? "Saved matches are scanner test files." : "Review the match before moving a file aside."}</p>}
        {unretained !== null && <p>{unretained}</p>}
        {signals.length > 0 && <details className="protection-signal-details">
          <summary>{state?.rating === "act_now" ? "Urgent system changes" : "System changes"} in {Array.from(new Set(signals.map(signal => SIGNAL_AREAS[signal.kind]))).join(", ")}.</summary>
          <ul>{signals.map(signal => <li key={signal.signalId}>
            <button type="button" className="protection-text-button" onClick={() => router.navigate({ name: "protection", view: "activity", signalId: signal.signalId })}>
              {SIGNAL_AREAS[signal.kind]} · {SIGNAL_CHANGES[signal.change]} · {dateLine(signal.changedAt, "Time unavailable")}
            </button>
          </li>)}</ul>
        </details>}
      </div>
      <div className="protection-review-actions">
        {(incidents.length > 0 || unretained !== null) && <button className="protection-button protection-button-outline" type="button" onClick={() => manageFiles(unretained === null && incidents.length === 1 ? incidents[0]?.id : undefined)}>Review files <ArrowRight size={15} aria-hidden="true" /></button>}
        {signals.length > 0 && <button className="protection-button protection-button-outline" type="button" onClick={() => router.navigate({ name: "protection", view: "activity" })}>Review activity <ArrowRight size={15} aria-hidden="true" /></button>}
      </div>
    </section>}

    <div className="protection-grid">
      <section className="protection-card protection-activity" aria-labelledby="protection-activity-heading">
        <header className="protection-card-head">
          <div className="protection-card-title"><Activity size={19} aria-hidden="true" /><h2 id="protection-activity-heading">Recent activity</h2></div>
          <button className="protection-text-button" type="button" onClick={() => openWorkspace(router, "history")}>View history <ArrowRight size={14} aria-hidden="true" /></button>
        </header>
        {history.error && <p className="protection-error" role="status">Some saved activity could not be loaded. <button className="protection-text-button" type="button" onClick={history.refresh}>Retry</button></p>}
        {timeline.length > 0 ? <ol className="protection-events">{timeline.map(item => {
          const incident = item.source === "files" ? files.value?.incidents.find(row => item.evidenceRefs.includes(`subject:${row.id}`)) : undefined;
          return <TimelineRow key={item.id} item={item} review={incident === undefined ? undefined : () => manageFiles(incident.id)} />;
        })}</ol> :
          <div className="protection-empty"><History size={22} aria-hidden="true" /><p>{history.page === null && history.loading ? "Reading activity…" : "No recorded activity yet"}</p><small>Check results, detections, and approved responses appear here.</small></div>}
      </section>

      <section className="protection-card protection-coverage" aria-labelledby="protection-coverage-heading">
        <header className="protection-card-head"><div className="protection-card-title"><ShieldCheck size={19} aria-hidden="true" /><h2 id="protection-coverage-heading">Coverage</h2></div></header>
        <div className="protection-coverage-row">
          <span className="protection-row-icon"><Laptop size={18} aria-hidden="true" /></span>
          <div className="protection-row-copy"><h3>System activity</h3><p>{state?.enabled ? `Scheduled every ${state.everyMinutes} minutes${state.startupWatchRoots ? " with extra checks after startup-folder changes" : ""}.` : "Periodic changes to security settings and startup items."}</p>
            {state?.enabled && state.unavailable.length > 0 && <details><summary>{state.unavailable.length} unavailable {state.unavailable.length === 1 ? "check" : "checks"}</summary><ul>{state.unavailable.map(probe => <li key={probe.probeId}>{WATCH_PROBE_LABELS[probe.probeId]} · {COVERAGE.reason[probe.reason]}</li>)}</ul></details>}
          </div>
          <button type="button" className="protection-icon-button" aria-label="Open system activity" onClick={() => router.navigate({ name: "protection", view: "activity" })}><ChevronRight size={18} aria-hidden="true" /></button>
        </div>
        <div className="protection-coverage-row">
          <span className="protection-row-icon"><HardDriveDownload size={18} aria-hidden="true" /></span>
          <div className="protection-row-copy"><h3>Downloads <span className="protection-tag" data-tone={file.tone}>{file.label}</span></h3><p>{file.detail}</p>
            {files.error !== null && <button className="protection-text-button" type="button" onClick={() => void files.refresh()}>Refresh status</button>}
            {!files.value?.monitor.enabled && files.value?.engine.databasePresent && !files.value.engine.stale && state?.enabled && files.error === null && <button className="protection-text-button" type="button" disabled={pending !== null || files.value.busy} onClick={() => void change("downloads")}>{pending === "downloads" ? "Starting…" : "Watch Downloads"} <ArrowRight size={14} aria-hidden="true" /></button>}
          </div>
          <button type="button" className="protection-icon-button" aria-label="Open file protection" onClick={() => manageFiles()}><ChevronRight size={18} aria-hidden="true" /></button>
        </div>
        <div className="protection-coverage-row">
          <span className="protection-row-icon"><LogIn size={18} aria-hidden="true" /></span>
          <div className="protection-row-copy"><h3>Start at login</h3><p>{watch.statusError === null ? loginCopy(state) : "Login item status needs a refresh."}</p>
            {state?.enabled && state.loginItemConfigured === false && watch.statusError === null && <button className="protection-text-button" type="button" disabled={pending !== null} onClick={() => void change("watch")}>Retry login setup</button>}
            {state?.enabled && state.loginAuthorization === "requires_approval" && watch.statusError === null && <button className="protection-text-button" type="button" onClick={() => {
              setError(null);
              void adapters.openSettingsPane("login_items").catch(() => setError("Talos could not open Login Items in System Settings."));
            }}>Open Login Items <ArrowRight size={14} aria-hidden="true" /></button>}
            {state?.enabled && state.loginItemConfigured === true && state.loginAuthorization !== "allowed" && watch.statusError === null && <button className="protection-text-button" type="button" onClick={() => void refreshWatchStatus()}>Check login permission</button>}
          </div>
        </div>
        <div className="protection-policy"><LockKeyhole size={15} aria-hidden="true" /><p>Background detection stays on this Mac. File moves and other response actions require your approval.</p></div>
      </section>
    </div>
    <details className="protection-card protection-controls" ref={control}>
      <summary>Monitoring settings</summary>
      <WatchSection includeFiles={false} showInterval={false} />
      <ProtectionSchedule />
      <p className="protection-control-note">Closing the window keeps the watch running. Quitting Talos stops it for this session.</p>
    </details>
  </div>;
}

function TimelineRow({ item, review }: { item: SecurityTimelineItem; review?: () => void }) {
  return <li className="protection-event">
    <span className="protection-event-mark" data-severity={item.severity} aria-hidden="true" />
    <div><h3>{item.title}</h3><p>{item.summary}</p>{review !== undefined && <button type="button" className="protection-text-button" onClick={review}>Open file detection <ArrowRight size={13} aria-hidden="true" /></button>}</div>
    <div className="protection-event-time">{dateLine(item.at, "Time unavailable")}<span>{SOURCE_LABELS[item.source]}</span></div>
  </li>;
}
