import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "../app/context";
import type { AdvisoryPort, ResearchSettings, ResearchStatus } from "./port";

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
  invalid_input: "Use at most 20 public product names, one per line, with up to 100 characters each.",
};
function errorText(error: unknown) {
  const key = typeof error === "string" ? error : error instanceof Error ? error.message : "";
  return ERRORS[key] ?? "Threat research could not finish. Check the connection and try again. The previous report is kept.";
}
function useResearch(port: AdvisoryPort) {
  const [value, setValue] = useState<ResearchStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++sequence.current;
    try { const next = await port.researchStatus(); if (id === sequence.current) { setValue(next); setError(null); } }
    catch (reason) { if (id === sequence.current) setError(errorText(reason)); }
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

export function ThreatWatch() {
  const { adapters, router } = useApp(); const port = adapters.advisories;
  const { value, error, refresh } = useResearch(port);
  const [action, setAction] = useState(false); const [actionError, setActionError] = useState<string | null>(null);
  const [provider, setProvider] = useState<ResearchSettings["provider"]>("chatgpt"); const [followed, setFollowed] = useState("");
  const initialized = useRef(false); const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (value !== null && !initialized.current) { setProvider(value.settings.provider); setFollowed(value.settings.followed.join("\n")); initialized.current = true; } }, [value]);
  const busy = action || value?.busy === true;
  const report = value?.report;
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setAction(true); setActionError(null);
    try { await work(); await refresh(); }
    catch (reason) { if (mounted.current) setActionError(errorText(reason)); }
    finally { if (mounted.current) setAction(false); }
  }
  function settings(enabled: boolean): ResearchSettings {
    return { enabled, provider, followed: [...new Set(followed.split("\n").map((s) => s.trim()).filter(Boolean))] };
  }
  const problem = error ?? actionError ?? (value?.lastError ? errorText(value.lastError) : null);
  return <section className="threat-watch" id="threat-watch" tabIndex={-1} aria-labelledby="threat-watch-title">
    <header className="threat-watch-heading"><h3 id="threat-watch-title">Internet threat watch</h3><span className="muted small">{value?.settings.enabled ? "On · every six hours" : "Off"}</span></header>
    <p className="muted">Tracks new critical flaws, malicious packages, certificate incidents and vendor breaches.</p>
    {problem !== null && <p role="alert">{problem}</p>}
    {busy && <p role="status">Research is in progress. <button type="button" className="guided-link" onClick={() => { void port.cancel().catch((reason: unknown) => setActionError(errorText(reason))); }}>Stop research</button></p>}
    <details className="research-setup"><summary>{value?.settings.enabled ? "Research settings" : "Set up threat watch"}</summary>
      <p>Searches the web while Talos is running. Product names go to your chosen AI provider. Versions and paths stay local. Uses your provider allowance.</p>
      <label className="settings-label" htmlFor="research-provider">Research provider</label>
      <select id="research-provider" value={provider} disabled={busy || value === null || error !== null} onChange={(e) => setProvider(e.target.value as ResearchSettings["provider"])}><option value="chatgpt">ChatGPT</option><option value="claude_plan">Claude plan</option></select>{" "}
      <button className="guided-link" type="button" onClick={() => router.navigate({ name: "connect", returnTo: { name: "software" } })}>Connect AI</button>
      <details><summary>Follow a product or cloud service (optional)</summary><label htmlFor="research-followed">Public products or services, one per line (up to 20)</label><textarea id="research-followed" value={followed} maxLength={2019} rows={3} disabled={busy || value === null || error !== null} placeholder="Product or service name" onChange={(e) => setFollowed(e.target.value)} /></details>
      <div className="file-incident-actions"><button className="toolbar-button" type="button" disabled={busy || value === null || error !== null} onClick={() => void run(() => port.configureResearch(settings(!value?.settings.enabled)))}>{value?.settings.enabled ? "Turn off threat watch" : "Enable threat watch"}</button>{value?.settings.enabled && <button className="toolbar-button" type="button" disabled={busy} onClick={() => void run(() => port.configureResearch(settings(true)))}>Save settings</button>}</div>
      <p className="muted small">Background attempts run at most four times per day, including failures. Stop discards the result; a request already sent may finish at the provider.</p>
    </details>
    {value?.settings.enabled && <button className="toolbar-button" type="button" disabled={busy} onClick={() => void run(async () => { await port.configureResearch(settings(true)); await port.research(); })}>Research now</button>}
    {report != null && <>
      <p className="muted small">AI research by {PROVIDER[report.provider]} · {new Date(report.checkedAt).toLocaleString()}{value?.stale ? " · Needs refresh" : ""}</p>
      <p>{report.assessment.summary}</p>
      {report.assessment.incidents.length === 0 && <p>No urgent incidents returned. This research does not establish that your software is safe.</p>}
      {report.assessment.incidents.map((incident, index) => {
        const local = report.localProducts[index] ?? []; const followedMatches = report.followedProducts[index] ?? [];
        return <details className="research-incident" key={`${index}:${incident.title}`}><summary><span>{incident.title}</span><span className="muted small">{incident.severity}</span></summary>
          <p className="muted small">{CATEGORY[incident.category]} · {incident.publishedAt}</p>
          <p>{local.length > 0 ? `Detected product: ${local.join(", ")}. Version and exposure need verification.` : followedMatches.length > 0 ? `Followed product: ${followedMatches.join(", ")}. Your exposure needs verification.` : "General awareness. Local relevance is unknown."}</p><p>{incident.detail}</p><p>Next step to review: {incident.action}</p>
          <ul>{incident.sources.map((url, sourceIndex) => <li key={url}><button className="guided-link" type="button" onClick={() => { void port.openResearchSource(index, sourceIndex).catch((reason: unknown) => setActionError(errorText(reason))); }}>Read source {sourceIndex + 1}</button><span className="mono small">{url}</span></li>)}</ul>
        </details>;
      })}
      <details><summary>Research coverage</summary><p>{report.assessment.coverage}</p><p>{report.inventory.products.length} product names detected. This run included {report.researchedProducts.length}. Larger inventories rotate across runs.</p>{report.inventory.gaps.length > 0 && <ul>{report.inventory.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>}<p className="muted small">{report.researchedProducts.join(", ")}</p><p>Research uses product names. It does not inspect cloud accounts, certificate stores, containers or remote hosts.</p></details>
    </>}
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
