import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "../app/context";
import type { AdvisoryPort, ResearchSettings, ResearchStatus } from "./port";
import { ControlSwitch } from "../workspace/ControlSwitch";
import { openWorkspace } from "../app/router";
import { useResearchConnection } from "./useResearchConnection";
import { ChevronDown, Globe, ShieldAlert } from "lucide-react";

const ERRORS: Readonly<Record<string, string>> = {
  research_web_unavailable: "Web research is unavailable for this connection or model. Choose another connected research provider in Your AI.",
  research_no_sources: "The provider returned no usable web sources. The previous report is kept.",
  research_rejected: "The research could not be verified against this run's web sources and date limits. The previous report is kept.",
  research_provider_unavailable: "The research provider did not finish. The previous report is kept.",
  not_connected: "Connect the selected provider in Your AI before researching.",
  needs_sign_in: "Sign in to the selected provider again in Your AI.",
  not_offered: "This provider connection is not offered in this build.",
  no_model: "Choose a model for the selected provider in Your AI.",
  limit_reached: "The provider's usage limit was reached. The next scheduled attempt is in six hours.",
  busy: "Another software check or research run is in progress.",
  cancelled: "Research stopped. The previous report is kept.",
  research_disabled: "Enable threat watch before starting research.",
  status_timeout: "Saved threat research could not be read in time. Reopen Watch to check again.",
  research_settings_save_failed: "Could not confirm that threat watch settings were saved. Check the saved settings and try again.",
  invalid_input: "Use at most 20 public product names, one per line, with up to 100 characters each.",
};
function errorText(error: unknown) {
  const key = typeof error === "string" ? error : error instanceof Error ? error.message : "";
  return ERRORS[key] ?? "Threat research could not finish. Check the connection and try again. The previous report is kept.";
}
export function useResearch(port: AdvisoryPort) {
  const [value, setValue] = useState<ResearchStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++sequence.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => reject("status_timeout"), 5000); });
      const next = await Promise.race([port.researchStatus(), deadline]);
      if (id === sequence.current) { setValue(next); setError(null); }
    }
    catch (reason) { if (id === sequence.current) setError(errorText(reason)); }
    finally { clearTimeout(timer); }
  }, [port]);
  useEffect(() => { void refresh(); const stop = port.subscribe(() => { void refresh(); }); return () => { ++sequence.current; stop(); }; }, [port, refresh]);
  return { value, error, refresh };
}
const CATEGORY = { vulnerability: "Vulnerability", active_exploitation: "Active exploitation", supply_chain: "Supply-chain incident", certificate: "Certificate or trust incident", vendor_breach: "Vendor or cloud breach" };
const PROVIDER = { chatgpt: "ChatGPT", claude_plan: "Claude plan" };
function parseResearchTime(value: string | null): Date | null {
  if (value === null || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}
function normalizeFollowed(value: string): string[] {
  return [...new Set(value.split("\n").map((name) => name.trim()).filter(Boolean))];
}

export function ThreatWatch({ showIncidents = true }: { showIncidents?: boolean }) {
  const { adapters, router } = useApp(); const port = adapters.advisories;
  const { value, error, refresh } = useResearch(port);
  const [action, setAction] = useState(false); const [actionError, setActionError] = useState<string | null>(null);
  const [provider, setProvider] = useState<ResearchSettings["provider"]>("chatgpt"); const [followed, setFollowed] = useState("");
  const connection = useResearchConnection(provider);
  const initialized = useRef(false); const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (value !== null && !initialized.current) { setProvider(value.settings.provider); setFollowed(value.settings.followed.join("\n")); initialized.current = true; } }, [value]);
  const busy = action || value?.busy === true;
  async function run(work: () => Promise<void>, failureText?: string) {
    if (busy) return;
    setAction(true); setActionError(null);
    try { await work(); await refresh(); }
    catch (reason) { if (mounted.current) setActionError(failureText ?? errorText(reason)); }
    finally { if (mounted.current) setAction(false); }
  }
  function settings(enabled: boolean): ResearchSettings {
    return { enabled, provider, followed: normalizeFollowed(followed) };
  }
  const priorConnectionFailure = value?.lastError === "not_connected" || value?.lastError === "needs_sign_in";
  const problem = error ?? actionError ?? (value?.lastError ? priorConnectionFailure && connection.availability === "available" ? "The last research attempt could not connect. The provider is now ready. Try Research now." : errorText(value.lastError) : null);
  const needsSignIn = connection.availability === "not_connected" || connection.availability === "needs_sign_in";
  const dirty = value !== null && (provider !== value.settings.provider || normalizeFollowed(followed).join("\n") !== value.settings.followed.join("\n"));
  const savedProvider = value === null ? null : PROVIDER[value.settings.provider];
  return <section className="threat-watch workspace-card watch-control-card" id="threat-watch" tabIndex={-1} aria-labelledby="threat-watch-title">
    <header className="threat-watch-heading"><h3 id="threat-watch-title">Internet threat watch</h3><span className="muted small">{value === null ? error ? "Unavailable" : "Reading status" : value.settings.enabled ? "On · every six hours" : "Off"}</span></header>
    <p className="muted">Tracks new critical flaws, malicious packages, certificate incidents and vendor breaches.</p>
    <p className="muted small">When threat watch is on, product names go to {savedProvider ?? "your saved research provider"} every six hours while Talos runs. Versions and paths stay local. Uses your provider allowance.</p>
    {dirty && savedProvider && <p className="workspace-meta" role="status">Unsaved research settings. Save them to use this provider and product list for scheduled research.</p>}
    <ControlSwitch label="Internet threat watch" checked={value?.settings.enabled === true} disabled={busy || value === null || error !== null} onChange={next => void run(() => port.configureResearch(settings(next)), ERRORS.research_settings_save_failed)} />
    {problem !== null && <p role="alert">{problem}</p>}
    {value?.busy && <p role="status">Research is in progress. <button type="button" className="guided-link" onClick={() => { void port.cancel().catch((reason: unknown) => setActionError(errorText(reason))); }}>Stop research</button></p>}
    {action && !value?.busy && <p role="status">Saving threat watch settings…</p>}
    <div className="research-connection">
      <label className="settings-label" htmlFor="research-provider">Research provider</label>
      <select id="research-provider" value={provider} disabled={busy || value === null || error !== null} onChange={(e) => setProvider(e.target.value as ResearchSettings["provider"])}><option value="chatgpt">ChatGPT</option><option value="claude_plan">Claude plan</option></select>{" "}
      <p className="workspace-meta" data-connected={connection.availability === "available"}>{connection.checking ? "Checking research connection…" : connection.availability === "available" ? `${PROVIDER[provider]} connected` : needsSignIn ? `${PROVIDER[provider]} needs sign-in` : "Research connection not verified"}</p>
      {needsSignIn && <button className="toolbar-button" type="button" onClick={() => openWorkspace(router, "ai")}>Open AI controls</button>}
      {!needsSignIn && !connection.checking && connection.availability !== "available" && <button className="guided-link" type="button" onClick={() => openWorkspace(router, "ai")}>Review AI connection</button>}
      {dirty && <button className="toolbar-button" type="button" disabled={busy || value === null || error !== null} onClick={() => void run(() => port.configureResearch(settings(value?.settings.enabled === true)), ERRORS.research_settings_save_failed)}>Save research settings</button>}
    </div>
    <details className="research-setup"><summary>Research settings</summary>
      <details><summary>Follow a product or cloud service (optional)</summary><label htmlFor="research-followed">Public products or services, one per line (up to 20)</label><textarea id="research-followed" value={followed} maxLength={2019} rows={3} disabled={busy || value === null || error !== null} placeholder="Product or service name" onChange={(e) => setFollowed(e.target.value)} /></details>
      <p className="muted small">Background attempts run at most four times per day, including failures. Stop discards the result; a request already sent may finish at the provider.</p>
    </details>
    <div className="file-incident-actions">{value?.settings.enabled && <button className="toolbar-button" type="button" disabled={busy || error !== null} onClick={() => void run(async () => { try { await port.configureResearch(settings(true)); } catch { throw new Error("research_settings_save_failed"); } await port.research(); })}>Research now</button>}</div>
    {!showIncidents && value?.report && <button type="button" className="guided-link" onClick={() => openWorkspace(router, "research")}>Review research results</button>}
    {showIncidents && value?.report && <ResearchIncidents value={value} />}
  </section>;
}

/** AI research is kept distinct from verified detections. Sources open by native report indices. */
export function ResearchIncidents({ value }: { value: ResearchStatus }) {
  const { adapters } = useApp();
  const [actionError, setActionError] = useState<string | null>(null);
  const report = value.report;
  if (report === null) return null;
  const date = parseResearchTime(report.checkedAt);
  const validTime = date !== null && date.getTime() <= Date.now();
  return <section className="research-results" aria-label="Threat research results">
      <div className="workspace-section-heading"><h3><Globe size={16} aria-hidden="true" /> Threat research</h3><span className="workspace-meta">{report.assessment.incidents.length} reports</span></div>
      <p className="muted small">AI research by {PROVIDER[report.provider]} · {validTime ? <time dateTime={report.checkedAt}>{date.toLocaleString()}</time> : "Report time unavailable"}{value.stale || !validTime ? " · Needs refresh" : ""}</p>
      <p>{report.assessment.summary}</p>
      {actionError && <p role="alert">{actionError}</p>}
      {report.assessment.incidents.length === 0 && <p>No urgent incidents returned. This research does not establish that your software is safe.</p>}
      {report.assessment.incidents.map((incident, index) => {
        const local = report.localProducts[index] ?? []; const followedMatches = report.followedProducts[index] ?? [];
        return <details className="research-incident" key={`${report.checkedAt}:${index}:${incident.title}`}><summary>
          <span className="research-card-meta"><span className="workspace-eyebrow"><ShieldAlert size={13} aria-hidden="true" /> {local.length > 0 ? "Detected product" : followedMatches.length > 0 ? "Following" : "General awareness"}</span><span className="severity-badge" data-severity={incident.severity}>{incident.severity}</span></span>
          <span className="research-card-title">{incident.title}</span><span className="research-card-meta"><span>{local.length > 0 ? local.join(", ") : followedMatches.length > 0 ? followedMatches.join(", ") : CATEGORY[incident.category]} · Exposure unverified</span><ChevronDown size={14} aria-hidden="true" /></span></summary>
          <div className="research-incident-body">
          <p className="muted small">{CATEGORY[incident.category]} · {incident.publishedAt}</p>
          <p>{local.length > 0 ? `Detected product: ${local.join(", ")}. Version and exposure need verification.` : followedMatches.length > 0 ? `Followed product: ${followedMatches.join(", ")}. Your exposure needs verification.` : "General awareness. Local relevance is unknown."}</p><p>{incident.detail}</p><p>Next step to review: {incident.action}</p>
          <ul>{incident.sources.map((url, sourceIndex) => <li key={url}><button className="guided-link" type="button" onClick={() => { void adapters.advisories.openResearchSource(index, sourceIndex).catch((reason: unknown) => setActionError(errorText(reason))); }}>Read source {sourceIndex + 1}</button><span className="mono small">{url}</span></li>)}</ul>
          </div>
        </details>;
      })}
      <details><summary>Research coverage</summary><p>{report.assessment.coverage}</p><p>{report.inventory.products.length} product names detected. This run included {report.researchedProducts.length}. Larger inventories rotate across runs.</p>{report.inventory.gaps.length > 0 && <ul>{report.inventory.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>}<p className="muted small">{report.researchedProducts.join(", ")}</p><p>Research uses product names. It does not inspect cloud accounts, certificate stores, containers or remote hosts.</p></details>
  </section>;
}

export function ThreatNotice() {
  const { adapters, router } = useApp(); const { value, error } = useResearch(adapters.advisories);
  if (value === null && error === null) return null;
  const relevant = value?.report?.localProducts.filter((p, i) => p.length > 0 || (value.report?.followedProducts[i]?.length ?? 0) > 0).length ?? 0;
  const report = value?.report ?? null;
  const reportDate = report?.checkedAt ?? value?.lastAttempt ?? null;
  const date = parseResearchTime(reportDate);
  const timeUnavailable = reportDate !== null && (date === null || date.getTime() > Date.now());
  const timeExpired = date !== null && Date.now() - date.getTime() >= 24 * 60 * 60 * 1000;
  const reportNeedsRefresh = report !== null && (value?.stale === true || timeUnavailable || timeExpired);
  const hasProblem = error !== null || value?.lastError != null;
  const needsAttention = hasProblem || relevant > 0 || timeUnavailable || (value?.settings.enabled === true && reportNeedsRefresh);
  const status = error
    ? "Status unavailable."
    : value?.lastError
      ? report
        ? timeUnavailable ? "Latest research failed. Showing last report. Report time unavailable." : "Latest research failed. Showing last report:"
        : timeUnavailable ? "Latest research failed. No report is available. Attempt time unavailable." : "Latest research failed. No report is available. Last attempt:"
      : value?.busy
        ? report ? "Researching. Last report:" : "Researching."
        : report
          ? !value?.settings.enabled ? timeUnavailable ? "Off. Last report time unavailable." : "Off. Last report:"
            : timeUnavailable ? "Needs refresh. Last report time unavailable." : reportNeedsRefresh ? "Needs refresh. Last report:" : "Last research:"
          : value?.settings.enabled
            ? value?.lastAttempt ? timeUnavailable ? "On. No report yet. Attempt time unavailable." : "On. No report yet. Last attempt:" : "On. No report yet."
            : "Off.";
  function review() {
    router.navigate({ name: "software" });
    requestAnimationFrame(() => {
      const target = document.getElementById("threat-watch");
      target?.focus();
      if (target && typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "start" });
    });
  }
  return <section className="home-file-coverage home-threat-status" aria-label="Internet threat watch">
    <span className="setting-text"><strong>Internet threat watch</strong><small role={needsAttention ? "alert" : undefined}>
      {status}{date && !timeUnavailable && <> <time dateTime={date.toISOString()}>{date.toLocaleString()}</time>.</>}
      {relevant > 0 && <> {relevant} researched security {relevant === 1 ? "incident may concern" : "incidents may concern"} a detected or followed product.</>}
    </small></span>
    <button className="guided-link" type="button" onClick={review}>{value?.settings.enabled || report !== null || hasProblem ? "Review threat watch" : "Set up threat watch"}</button>
  </section>;
}
