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
const CATEGORY = { vulnerability: "Critical vulnerability", active_exploitation: "Active exploitation", supply_chain: "Supply-chain incident", certificate: "Certificate or trust incident", vendor_breach: "Vendor or cloud breach" };
const PROVIDER = { chatgpt: "ChatGPT", claude_plan: "Claude plan" };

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
  return <div className="threat-watch" aria-labelledby="threat-watch-title">
    <h4 id="threat-watch-title">Internet threat watch</h4>
    <p>Use an LLM with live web search to track critical vulnerabilities, active exploitation, compromised packages, certificate incidents and vendor breaches across products.</p>
    <p className="muted">When enabled, Talos researches every six hours while the app or menu bar app is running. It shares detected product names and your followed products with the selected provider and its web services. Versions and file paths stay on this Mac. Research uses your provider allowance.</p>
    <label className="settings-label" htmlFor="research-provider">Research provider</label>{" "}
    <select id="research-provider" value={provider} disabled={busy || value === null || error !== null} onChange={(e) => setProvider(e.target.value as ResearchSettings["provider"])}><option value="chatgpt">ChatGPT</option><option value="claude_plan">Claude plan</option></select>
    <p><button className="toolbar-button" type="button" onClick={() => router.navigate({ name: "connect", returnTo: { name: "settings", section: "software-security" } })}>Manage AI connection</button></p>
    <label className="settings-label" htmlFor="research-followed">Public products or services to follow, one per line (up to 20)</label>
    <textarea id="research-followed" value={followed} maxLength={2019} rows={3} disabled={busy || value === null || error !== null} placeholder="A database service, certificate authority or software package" onChange={(e) => setFollowed(e.target.value)} />
    <div className="file-incident-actions">
      <button className="toolbar-button" type="button" disabled={busy || value === null || error !== null} onClick={() => void run(() => port.configureResearch(settings(!value?.settings.enabled)))}>{value?.settings.enabled ? "Turn off threat watch" : "Enable threat watch"}</button>
      {value?.settings.enabled && <><button className="toolbar-button" type="button" disabled={busy} onClick={() => void run(() => port.configureResearch(settings(true)))}>Save research settings</button><button className="toolbar-button" type="button" disabled={busy} onClick={() => void run(async () => { await port.configureResearch(settings(true)); await port.research(); })}>Research now</button></>}
      {busy && <button className="toolbar-button" type="button" onClick={() => { void port.cancel().catch((reason: unknown) => setActionError(errorText(reason))); }}>Stop research</button>}
    </div>
    <p role="status">{busy ? "A software check or research run is in progress. The previous report stays visible." : value?.settings.enabled ? "Threat watch is enabled. Background attempts run at most four times per day. Missed runs resume when Talos opens." : "Threat watch is off. Enable it to allow internet research."}</p>
    {busy && <p className="muted">Stop discards the result. A request already sent may finish at the provider.</p>}
    {problem !== null && <p role="alert">{problem}</p>}
    {value?.lastAttempt && <p className="muted">Last attempt: {new Date(value.lastAttempt).toLocaleString()}.</p>}
    {report != null && <>
      <p>{report.assessment.summary}</p>
      <p className="muted">AI research by {PROVIDER[report.provider]}, {new Date(report.checkedAt).toLocaleString()}. Review the linked sources before acting. {value?.stale && "This report is over 24 hours old or has an invalid timestamp. Coverage is stale."}</p>
      <p>{report.assessment.coverage}</p>
      {report.inventory.gaps.length > 0 && <div role="status"><p>Product discovery has gaps.</p><ul>{report.inventory.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul></div>}
      {report.assessment.incidents.length === 0 && <p>No urgent incidents were returned by this research run. Coverage is incomplete. This does not establish that your software is safe.</p>}
      {report.assessment.incidents.map((incident, index) => {
        const local = report.localProducts[index] ?? []; const followedMatches = report.followedProducts[index] ?? [];
        return <article className="card file-incident" key={`${index}:${incident.title}`}>
          <h5>{incident.title}</h5><p>{CATEGORY[incident.category]}. {incident.severity}. Source date: {incident.publishedAt}.</p>
          <p>{local.length > 0 ? `Detected product name: ${local.join(", ")}. Installed version and exposure need verification.` : followedMatches.length > 0 ? `Followed product: ${followedMatches.join(", ")}. Your use and exposure need verification.` : "General awareness. Local relevance is unknown."}</p>
          <p>{incident.detail}</p><p>Suggested next step, for review: {incident.action}</p>
          <ul>{incident.sources.map((url, sourceIndex) => <li key={url}><button className="toolbar-button" type="button" onClick={() => { void port.openResearchSource(index, sourceIndex).catch((reason: unknown) => setActionError(errorText(reason))); }}>Read source {sourceIndex + 1}</button><span className="mono small">{url}</span></li>)}</ul>
        </article>;
      })}
      <details><summary>Discovery scope</summary><p>{report.inventory.products.length} public product names detected. This run included {report.researchedProducts.length} names. Larger inventories rotate across runs. Broad searches also cover products outside this inventory.</p><p>Product names come from Applications, Homebrew, user Python package metadata, and Python environments and npm lockfiles in selected folders. Containers, remote hosts and cloud accounts need separate checks. A name match does not establish a vulnerable version, active use or compromise.</p><p>{report.researchedProducts.join(", ") || "No product-specific names were sent."}</p></details>
    </>}
  </div>;
}

export function ThreatNotice() {
  const { adapters, router } = useApp(); const { value, error } = useResearch(adapters.advisories);
  if (value === null && error === null) return null;
  const relevant = value?.report?.localProducts.filter((p, i) => p.length > 0 || (value.report?.followedProducts[i]?.length ?? 0) > 0).length ?? 0;
  if (!error && !value?.lastError && relevant === 0 && !(value?.settings.enabled && value.stale && value.report !== null)) return null;
  return <aside className="file-detection-notice" role="status"><p>{error ? "Threat research status could not be read." : value?.lastError ? "Threat research did not finish. Review its status and last report." : relevant > 0 ? `${relevant} researched security ${relevant === 1 ? "incident may concern" : "incidents may concern"} a detected or followed product.` : "Threat research needs a fresh report."}</p><button className="toolbar-button" type="button" onClick={() => router.navigate({ name: "settings", section: "software-security" })}>Review threat watch</button></aside>;
}
