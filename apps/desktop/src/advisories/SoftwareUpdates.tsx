import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "../app/context";
import { showTechnicalDetails } from "../app/presentation";
import { Sheet } from "../components/Sheet";
import { PRODUCT_NAMES } from "./groups";
import type { Product, SoftwareUpdatePreview, SoftwareUpdateSettings } from "./port";
import { CopyButton } from "../components/CopyButton";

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
  const { adapters, settings } = useApp(); const port = adapters.advisories;
  const technical = showTechnicalDetails(settings);
  const [plan, setPlan] = useState<SoftwareUpdatePreview | null>(null);
  const [preparing, setPreparing] = useState(false); const [running, setRunning] = useState(false);
  const [automatic, setAutomatic] = useState(false); const [error, setError] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);
  const name = PRODUCT_NAMES[product];
  const supported = plan?.items.filter((i) => i.target !== null) ?? [];
  const manual = plan?.items.filter((i) => i.target === null) ?? [];
  const majorChange = supported.some((i) => i.version.split(".")[0] !== i.target?.split(".")[0]);
  const projectCopies = manual.some((i) => ["nvm", "fnm", "Volta"].includes(i.manager));
  const needsRecovery = manual.some((i) => i.reason === "update_incident_review");
  const instructions = [`Please help me update ${name} on this Mac.`,
    needsRecovery ? "A release matches a reported software incident. Review the maintainer's recovery guidance before running it." : "Talos found installed versions with published security issues. This does not mean the Mac was compromised.",
    projectCopies ? "These copies are managed separately for development projects. Update the versions those projects use, test the projects, and remove older copies only after confirming they are no longer needed." : "Update through the app or tool that installed each copy. Test the apps or projects that use it.",
    "Please use a release that fixes the reported advisories, then refresh the software check in Talos.",
    ...manual.map((i) => `${i.manager}: ${i.version}\n${i.path}`)].join("\n\n");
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
      <button type="button" className="button" data-autofocus disabled={running} onClick={() => setPlan(null)}>{supported.length > 0 ? "Cancel" : "Done"}</button>
      {supported.length > 0 && <button type="button" className="button button-primary" disabled={running} onClick={() => void apply()}>{running ? "Updating…" : `Update ${name}`}</button>}
    </>}>
      {supported.length > 0 ? <>
        <p>Talos can update {supported.length === 1 ? "this copy" : `${supported.length} copies`} of {name} for you and check that the update worked.</p>
        <p>Save your work first. After the update, close and reopen apps that use {name}.</p>
        {majorChange && <p>This is a larger version change. If you use it for projects, ask the person who set them up to check that they work with the new version.</p>}
        <details open={technical}><summary>Technical update details</summary><p>The update uses Homebrew, the tool that installed this copy. It may also update supporting software.</p><ul>{supported.map((i) => <li key={i.path}>{i.version} → {i.target}<p className="mono small">{i.path}</p></li>)}</ul></details>
        <details><summary>Automatic updates</summary><label className="software-auto-choice"><input type="checkbox" checked={automatic} disabled={running} onChange={(e) => setAutomatic(e.target.checked)} />Keep these installations updated for 30 days</label>
        {automatic && <p className="muted small">Checks daily while Talos is running. Major-version changes need another review. No Mac password is stored.</p>}
        </details>
      </> : manual.length === 0 ? <p>No affected copies remain in the latest check. Refresh alerts if you still see an update recommendation.</p> : null}
      {manual.length > 0 && <div className="software-manual-guidance">
        <h3>{supported.length > 0 ? "Other copies need help" : needsRecovery ? "Get help reviewing this software" : "Get help updating this software"}</h3>
        <p>{needsRecovery ? "A release matches a reported software incident. Follow the maintainer's recovery guidance before running it." : projectCopies ? `Talos cannot update these ${name} copies directly. They are used by development projects, so update the versions those projects use.` : `Talos cannot update these ${name} copies directly. They belong to another app or project. Ask the person who set it up to help.`}</p>
        <ol><li>{needsRecovery ? "Ask a trusted technical person to review the reported incident and the affected copy." : "Ask the person who set up your apps or projects to update these copies."}</li><li>{needsRecovery ? "Follow the maintainer's recovery steps before opening the affected software." : "They should check that the apps or projects still work before removing old copies."}</li><li>When they finish, choose Refresh alerts in Talos to check again.</li></ol>
        <p>You can copy a ready-made note with the details they need.</p>
        <CopyButton text={instructions} subject="update instructions" label="Copy update instructions" />
        <details open={technical}><summary>Technical details ({manual.length} {manual.length === 1 ? "copy" : "copies"})</summary><ul>{manual.map((i) => <li key={i.path}><strong>{i.manager} · {i.version}</strong>{i.reason !== "update_not_supported" && <p>{errorText(i.reason)}</p>}<p className="mono small">{i.path}</p></li>)}</ul></details>
      </div>}
      {running && <p role="status">Updating through Homebrew. <button className="guided-link" type="button" onClick={() => void port.cancel().catch((e) => setError(errorText(e)))}>Stop update</button></p>}
    </Sheet>}
  </div>;
}

export function AutomaticSoftwareUpdates() {
  const { adapters } = useApp(); const port = adapters.advisories;
  const [settings, setSettings] = useState<SoftwareUpdateSettings | null>(null); const [error, setError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState(false);
  const mounted = useRef(false); const generation = useRef(0); const revokingRef = useRef(false);
  const refresh = useCallback(() => {
    if (revokingRef.current) return;
    const request = ++generation.current;
    void port.updateSettings().then((next) => {
      if (mounted.current && generation.current === request && !revokingRef.current) { setSettings(next); setError(null); }
    }).catch(() => {
      if (mounted.current && generation.current === request && !revokingRef.current) setError("Automatic update settings could not be read.");
    });
  }, [port]);
  useEffect(() => {
    mounted.current = true; revokingRef.current = false; setRevoking(false); ++generation.current;
    refresh(); const stop = port.subscribe(refresh);
    return () => { mounted.current = false; revokingRef.current = false; ++generation.current; stop(); };
  }, [port, refresh]);
  async function revoke() {
    if (revokingRef.current) return;
    revokingRef.current = true; setRevoking(true); setError(null);
    const request = ++generation.current;
    try {
      const next = await port.updateSettings(true);
      if (mounted.current && generation.current === request) { setSettings(next); setError(null); }
    } catch {
      if (mounted.current && generation.current === request) setError("Automatic updates could not be turned off. Check the approval status again.");
    } finally {
      if (mounted.current && generation.current === request) { revokingRef.current = false; setRevoking(false); }
    }
  }
  const active = settings?.grants.filter((g) => Date.parse(g.expiresAt) > Date.now()) ?? [];
  return <div className="software-auto-status">
    {error && <p role="alert">{error}</p>}
    {revoking && <p role="status">Turning off automatic update approval…</p>}
    {active.length > 0 && <><p>Automatic updates approved for {active.length} Homebrew {active.length === 1 ? "package" : "packages"}. Approval expires {new Date(Math.min(...active.map((g) => Date.parse(g.expiresAt)))).toLocaleDateString()}.</p><button type="button" className="guided-link" disabled={revoking} onClick={() => void revoke()}>{revoking ? "Turning off automatic updates…" : "Turn off automatic updates"}</button></>}
    {settings?.lastError && <p role="alert">Automatic update: {errorText(settings.lastError)}</p>}
  </div>;
}
