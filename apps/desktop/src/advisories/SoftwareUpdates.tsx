import { useEffect, useState } from "react";
import { useApp } from "../app/context";
import { Sheet } from "../components/Sheet";
import { PRODUCT_NAMES } from "./groups";
import type { Product, SoftwareUpdatePreview, SoftwareUpdateSettings } from "./port";

const ERRORS: Readonly<Record<string, string>> = {
  update_not_supported: "This installation needs its package manager or owning app.",
  update_incident_review: "This release needs incident recovery. Review the maintainer’s guidance before running it.",
  update_pinned: "This Homebrew package is pinned. Talos will keep the pin.",
  update_current: "Homebrew already has its latest version. Review the advisory for the required fixed release.",
  update_manager_missing: "Homebrew could not be found at its expected location.",
  update_metadata_invalid: "Homebrew’s update information could not be verified.",
  update_plan_changed: "The installation or available version changed. Review the update again.",
  update_plan_expired: "The update review expired. Review it again.",
  update_approval_expired: "Automatic approval ended. Review the update again to approve it.",
  update_verify_failed: "The update ran, but Talos could not verify the new version. Check the installation before retrying.",
  update_timeout: "The update took too long and was stopped. Check the installation before retrying.",
  software_update_failed: "Homebrew could not finish the update. The software check still shows what needs attention.",
  busy: "Another software check or update is running.",
  cancelled: "The update stopped. Changes already made by Homebrew may remain. Recheck software.",
};
function errorText(reason: unknown): string {
  return ERRORS[typeof reason === "string" ? reason : ""] ?? "The software update could not finish. Review it and try again.";
}

export function SoftwareUpdateReview({ product, disabled = false }: { product: Product; disabled?: boolean }) {
  const { adapters } = useApp(); const port = adapters.advisories;
  const [plan, setPlan] = useState<SoftwareUpdatePreview | null>(null);
  const [preparing, setPreparing] = useState(false); const [running, setRunning] = useState(false);
  const [automatic, setAutomatic] = useState(false); const [error, setError] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);
  const name = PRODUCT_NAMES[product];
  const supported = plan?.items.filter((i) => i.target !== null) ?? [];
  const manual = plan?.items.filter((i) => i.target === null) ?? [];
  async function review() {
    setPreparing(true); setError(null); setFinished(false); setAutomatic(false);
    try { setPlan(await port.previewUpdates(product)); }
    catch (e) { setError(errorText(e)); }
    finally { setPreparing(false); }
  }
  async function apply() {
    if (!plan || running) return;
    setRunning(true); setError(null);
    try { await port.applyUpdates(plan.id, automatic); setFinished(true); }
    catch (e) { setError(errorText(e)); }
    finally { setRunning(false); setPlan(null); }
  }
  return <div className="software-update-action">
    <button className="toolbar-button" type="button" disabled={disabled || preparing || running} onClick={() => void review()}>{preparing ? "Preparing update…" : "Review update"}</button>
    {error && <p role="alert">{error}</p>}
    {finished && <p role="status">Update verified. Restart apps that use {name}.</p>}
    {plan && <Sheet title={`Update ${name}`} locked={running} onClose={() => setPlan(null)} actions={<>
      <button type="button" className="button" data-autofocus disabled={running} onClick={() => setPlan(null)}>Cancel</button>
      {supported.length > 0 && <button type="button" className="button button-primary" disabled={running} onClick={() => void apply()}>{running ? "Updating…" : "Update with Homebrew"}</button>}
    </>}>
      {supported.length > 0 ? <>
        <p>Talos will update {supported.length} {supported.length === 1 ? "installation" : "installations"} through Homebrew and verify the result.</p>
        <ul>{supported.map((i) => <li key={i.path}>{i.manager}: {i.version} → {i.target}{i.version.split(".")[0] !== i.target?.split(".")[0] && <p className="muted small">This changes the major version. Check that your projects support it.</p>}</li>)}</ul>
        <p className="muted small">Homebrew may also update dependencies. Apps may need restarting.</p>
        <label className="software-auto-choice"><input type="checkbox" checked={automatic} disabled={running} onChange={(e) => setAutomatic(e.target.checked)} />Keep these installations updated for 30 days</label>
        {automatic && <p className="muted small">Checks daily while Talos is running. Major-version changes need another review. No Mac password is stored.</p>}
      </> : <p>These installations need their package manager or owning app. Talos will not replace them directly.</p>}
      {manual.length > 0 && <details open={supported.length === 0}><summary>{manual.length} {manual.length === 1 ? "installation needs" : "installations need"} a different action</summary>
        <ul>{manual.map((i) => <li key={i.path}><strong>{i.manager} · {i.version}</strong><p>{errorText(i.reason)}</p>{i.manager === "nvm" && <p className="muted small">nvm keeps each version separately. Select a fixed version for your projects, then remove old versions when they are no longer needed.</p>}<p className="mono small">{i.path}</p></li>)}</ul>
      </details>}
      {running && <p role="status">Updating through Homebrew. <button className="guided-link" type="button" onClick={() => void port.cancel().catch((e) => setError(errorText(e)))}>Stop update</button></p>}
    </Sheet>}
  </div>;
}

export function AutomaticSoftwareUpdates() {
  const { adapters } = useApp(); const port = adapters.advisories;
  const [settings, setSettings] = useState<SoftwareUpdateSettings | null>(null); const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let mounted = true;
    const refresh = () => { void port.updateSettings().then((v) => { if (mounted) setSettings(v); }).catch(() => { if (mounted) setError("Automatic update settings could not be read."); }); };
    refresh(); const stop = port.subscribe(refresh); return () => { mounted = false; stop(); };
  }, [port]);
  const active = settings?.grants.filter((g) => Date.parse(g.expiresAt) > Date.now()) ?? [];
  return <div className="software-auto-status">
    {error && <p role="alert">{error}</p>}
    {active.length > 0 && <><p>Automatic updates approved for {active.length} Homebrew {active.length === 1 ? "package" : "packages"}. Approval expires {new Date(Math.min(...active.map((g) => Date.parse(g.expiresAt)))).toLocaleDateString()}.</p><button type="button" className="guided-link" onClick={() => { void port.updateSettings(true).then(setSettings).catch((e) => setError(errorText(e))); }}>Turn off automatic updates</button></>}
    {settings?.lastError && <p role="alert">Automatic update: {errorText(settings.lastError)}</p>}
  </div>;
}
