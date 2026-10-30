import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { localPasswordPlan, type PasswordAiInput, type PasswordAiPlan } from "@talos/core";
import { Sparkles, ArrowRight, KeyRound, Globe, Copy, Check, LoaderCircle, X } from "lucide-react";
import { AppContext } from "../app/context";
import { cancelPasswordBreaches, checkPasswordBreaches, copyPasswordReplacement, generatePasswordReplacement, openPasswordChange, openPasswordCompanionFolder, pairPasswordBrowser, passwordBrowserStatus, passwordReviewAvailable, passwordReviewPreview, preferPasswordSource, preparePasswordBrowser, setPasswordProgress } from "./bridge";
import { passwordPlanInput, passwordQueue } from "./plan";
import type { PasswordBrowserStatus, PasswordReviewReport, PasswordSource } from "./types";

type Run = (action: () => Promise<PasswordReviewReport>) => Promise<PasswordReviewReport | null>;
const failureCopy: Record<string, string> = { not_supported: "Choose Claude or ChatGPT in AI controls to use this review.", rejected_output: "The AI plan failed validation. You can use the local plan or retry.", needs_sign_in: "Sign in to your selected AI again.", not_configured: "Connect Claude or ChatGPT to prepare an AI plan.", limit_reached: "Your provider allowance is used up. The local plan remains available.", cancelled: "Review stopped.", timeout: "The AI did not finish in time. Retry or use the local plan." };

export function PasswordAssistant({ report, target, busy, onRun }: { report: PasswordReviewReport; target: PasswordSource; busy: boolean; onRun: Run }) {
  const context = useContext(AppContext);
  const [shareSites, setShareSites] = useState(false);
  const [checkExposure, setCheckExposure] = useState(false);
  const [plan, setPlan] = useState<{ value: PasswordAiPlan; input: PasswordAiInput; kind: "ai" | "local"; provider: string; milliseconds: number } | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [stage, setStage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const [usedReplacement, setUsedReplacement] = useState<boolean | null>(null);
  const [browser, setBrowser] = useState<PasswordBrowserStatus | null>(null);
  const [showTools, setShowTools] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const owner = useRef(0);
  const input = useMemo(() => passwordPlanInput(report), [report]);
  const sourceOwner = report.accounts.map(account => account.id).join(":");
  const providerOwner = JSON.stringify(context?.settings.explainer ?? null);
  useEffect(() => {
    ++owner.current; controller.current?.abort(); setPlan(null); setShareSites(false); setReviewing(false);
    return () => { ++owner.current; controller.current?.abort(); };
  }, [sourceOwner, providerOwner]);
  useEffect(() => {
    if (!browser?.running || !passwordReviewAvailable) return;
    let gone = false;
    const timer = setInterval(() => { void passwordBrowserStatus().then(status => { if (!gone) setBrowser(status); }).catch(() => {}); }, 2000);
    return () => { gone = true; clearInterval(timer); };
  }, [browser?.running]);

  const queue = useMemo(() => passwordQueue(report, plan?.input ?? input, plan?.value ?? null), [report, plan, input]);
  const active = queue.find(account => account.id === activeId) ?? queue.find(account => account.workflow !== "self_confirmed" && account.workflow !== "deferred") ?? queue[0];
  useEffect(() => { setChanged(false); setUsedReplacement(null); }, [active?.id]);
  const provider = context?.settings.explainer.provider;
  const supportsAI = context?.settings.explainer.aiEnabled === true && ["chatgpt", "claude_plan", "claude", "ollama"].includes(provider ?? "");
  const providerName = provider === "chatgpt" ? "ChatGPT" : provider === "claude_plan" || provider === "claude" ? "Claude" : "your AI";
  const unresolved = report.accounts.filter(account => account.selectedVariantId === null).length;
  const confirmed = report.accounts.filter(account => account.workflow === "self_confirmed").length;

  async function review(withAI: boolean) {
    if (reviewing || busy || (withAI && (!supportsAI || !shareSites))) return;
    const currentOwner = ++owner.current; const abort = new AbortController(); controller.current = abort;
    const started = performance.now(); setReviewing(true); setError(null); setNotice(null);
    try {
      let current = report;
      if (checkExposure) {
        setStage("Checking password exposure. Only partial hashes leave this Mac.");
        const next = await onRun(() => checkPasswordBreaches(report.revision));
        if (!next || abort.signal.aborted || owner.current !== currentOwner) return;
        current = next;
      }
      const facts = passwordPlanInput(current);
      if (!facts.sites.length) { setError("No supported site names are available for this plan."); return; }
      if (withAI && context) {
        setStage(`${providerName} is reviewing ${facts.totalAccounts} accounts across ${facts.sites.length} services.`);
        await context.scan.withPersonRequest(async () => {
          const port = await context.adapters.createExplainer(context.settings.explainer);
          if (abort.signal.aborted || owner.current !== currentOwner) return;
          if (!port.reviewPasswords) { setError(failureCopy.not_supported!); return; }
          const result = await port.reviewPasswords(facts, { signal: abort.signal, startedBy: "person" });
          if (abort.signal.aborted || owner.current !== currentOwner) return;
          if (!result.ok) { setError(failureCopy[result.reason] ?? "The AI could not prepare this plan. Use the local plan or retry."); return; }
          setPlan({ value: result.value, input: facts, kind: "ai", provider: providerName, milliseconds: performance.now() - started });
        });
      } else if (owner.current === currentOwner) setPlan({ value: localPasswordPlan(facts), input: facts, kind: "local", provider: "Local rules", milliseconds: performance.now() - started });
    } catch { if (owner.current === currentOwner && !abort.signal.aborted) setError("The review could not finish. Your imported credentials are unchanged."); }
    finally { if (owner.current === currentOwner) { setReviewing(false); setStage(""); } }
  }

  async function action(work: () => Promise<PasswordReviewReport>, message?: string) {
    setNotice(null); setError(null);
    const result = await onRun(work);
    if (result && message) setNotice(message);
    return result;
  }
  async function browserAction(work: () => Promise<void | PasswordBrowserStatus>, message: string) {
    await action(async () => { const result = await work(); if (result) setBrowser(result); return report; }, message);
  }
  async function startAssistedChange() {
    if (!active) return;
    const prepared = await action(() => preparePasswordBrowser(report.revision, active.id));
    if (!prepared) return;
    await action(() => openPasswordChange(prepared.revision, active.id), `Replacement prepared and filling approved for ${active.url}. Use the Chrome companion on the opened page.`);
  }
  const stop = () => { ++owner.current; controller.current?.abort(); setReviewing(false); setStage(""); void cancelPasswordBreaches(); setNotice("Review stopped. Previous findings remain available."); };
  const chooseNext = () => {
    const index = queue.findIndex(account => account.id === active?.id);
    const next = queue.slice(index + 1).find(account => account.workflow !== "self_confirmed" && account.workflow !== "deferred") ?? queue.find(account => account.workflow !== "self_confirmed" && account.workflow !== "deferred" && account.id !== active?.id);
    if (next) setActiveId(next.id);
  };

  return <section className="password-assistant" aria-labelledby="password-assistant-title">
    <div className="password-assistant-intro"><div><p className="password-eyebrow"><Sparkles size={14} aria-hidden="true"/> Your next five minutes</p><h2 id="password-assistant-title">Review everything. Start with what matters.</h2><p>One inventory review, bulk source choices, and a guided change queue. Each website controls its own password-change flow.</p></div><div className="password-assistant-count"><strong>{report.accounts.length}</strong><span>accounts ready for review</span></div></div>
    <div className="password-review-consent">
      <label><input type="checkbox" checked={checkExposure} disabled={reviewing || busy} onChange={event => setCheckExposure(event.target.checked)}/><span>Check Pwned Passwords using five hash characters per unique password. No password or username is sent.</span></label>
      <label><input type="checkbox" checked={shareSites} disabled={reviewing || busy || !supportsAI} onChange={event => setShareSites(event.target.checked)}/><span>Share site names and risk counts with {providerName}. Passwords, usernames, notes and full URLs stay local.</span></label>
    </div>
    <div className="password-assistant-actions"><button type="button" className="password-button password-primary" disabled={reviewing || busy || !shareSites || !supportsAI} onClick={() => void review(true)}><Sparkles size={15} aria-hidden="true"/> Review all with {providerName}</button><button type="button" className="password-button password-secondary" disabled={reviewing || busy} onClick={() => void review(false)}>Build plan without AI</button>{!supportsAI && context && <button type="button" className="password-link-button" onClick={() => context.router.navigate({ name: "home", panel: "ai" })}>Connect Claude or ChatGPT</button>}{reviewing && <button type="button" className="password-button password-secondary" onClick={stop}><X size={14} aria-hidden="true"/> Stop review</button>}</div>
    {reviewing && <p role="status" className="password-assistant-stage"><LoaderCircle size={15} className="password-spin" aria-hidden="true"/>{stage}</p>}
    {notice && <p className="password-assistant-feedback" role="status">{notice}</p>}
    {error && <p className="password-assistant-error" role="alert">{error}</p>}
    {unresolved > 0 && <div className="password-bulk-choice"><p><strong>{unresolved} conflicts need a source choice.</strong> Choose the saved versions to include in the merge. This does not establish which password works.</p>{bulkConfirm ? <><button type="button" className="password-button password-primary" disabled={busy || reviewing} onClick={() => { setBulkConfirm(false); void action(() => preferPasswordSource(report.revision, target), "Source choices applied. Ambiguous records within that manager remain unresolved."); }}>Use {target === "apple" ? "Apple Passwords" : "Chrome"} versions where unambiguous</button><button type="button" className="password-link-button" onClick={() => setBulkConfirm(false)}>Cancel</button></> : <button type="button" className="password-button password-secondary" disabled={busy || reviewing} onClick={() => setBulkConfirm(true)}>Resolve conflicts using {target === "apple" ? "Apple Passwords" : "Chrome"}</button>}</div>}
    {plan && <div className="password-ai-plan" aria-label="Password action plan"><div className="password-plan-caption"><strong>{plan.kind === "ai" ? `${plan.provider} recommendations` : "Local plan"}{passwordReviewPreview ? " · example data" : ""}</strong><span>{plan.input.totalAccounts} of {report.accounts.length} accounts · {Math.max(1, Math.round(plan.milliseconds / 1000))}s</span></div><p>{plan.value.summary}</p><ol>{plan.value.fiveMinutePlan.map((step, index) => <li key={index}>{step}</li>)}</ol><details><summary>Review service priorities ({plan.value.priorities.length})</summary><ul>{plan.value.priorities.map(priority => {
      const site = plan.input.sites.find(value => value.id === priority.siteId);
      const account = report.accounts.find(value => { try { return new URL(value.url).hostname === site?.host; } catch { return false; } });
      return <li key={`${priority.siteId}:${priority.action}`}><div><strong>{site?.host}</strong><span>{priority.reason}</span><small>{priority.action.replace(/_/g, " ")} · {priority.urgency}</small></div>{account && <button type="button" className="password-button password-secondary" onClick={() => setActiveId(account.id)}>Work on this service</button>}</li>;
    })}</ul></details></div>}

    <details className="password-browser-tools" open={showTools} onToggle={event => setShowTools(event.currentTarget.open)}><summary><Globe size={15} aria-hidden="true"/> Set up Chrome form filling</summary><p>Load the local companion once. Pair it for this Talos session. Approve an account below, then fill its login or change form from Chrome. Filling is separate from submission. The companion also offers a second, explicit approval to fill and submit a clearly labelled password-change form.</p><ol><li>Open <code>chrome://extensions</code>, enable Developer mode, and Load unpacked from the companion folder.</li><li>Copy the pairing code and paste it into the companion within 30 seconds.</li><li>Choose Start assisted change for the current account, then use Fill login or Fill password change in Chrome.</li></ol><div className="password-assistant-actions"><button type="button" className="password-button password-secondary" disabled={busy || !passwordReviewAvailable} onClick={() => void browserAction(openPasswordCompanionFolder, "Companion folder opened. Load it through Chrome’s extension settings.")}>Open companion folder</button><button type="button" className="password-button password-secondary" disabled={busy || !passwordReviewAvailable} onClick={() => void browserAction(pairPasswordBrowser, "Pairing code copied. Paste it in the companion within 30 seconds.")}><Copy size={14} aria-hidden="true"/> Copy pairing code</button></div><p>{browser?.connected ? "Chrome companion connected." : browser?.running ? "Waiting for Chrome to pair." : "The companion is not paired."}{browser?.preparedOrigin ? ` Approved: ${browser.preparedOrigin}` : ""}</p></details>

    {active && <section className="password-change-queue" aria-labelledby="password-queue-title"><div className="password-section-heading"><div><h3 id="password-queue-title">Change queue</h3><p>{confirmed} confirmed by you · {report.accounts.length - confirmed} remaining. Findings describe the imported passwords.</p></div><button type="button" className="password-link-button" onClick={chooseNext}>Next account <ArrowRight size={14} aria-hidden="true"/></button></div><label className="password-queue-select">Account<select value={active.id} disabled={busy || reviewing} onChange={event => setActiveId(event.target.value)}>{queue.map(account => <option key={account.id} value={account.id}>{account.workflow === "self_confirmed" ? "✓ " : ""}{account.title} · {account.username}</option>)}</select></label><div className="password-queue-account"><KeyRound size={19} aria-hidden="true"/><div><strong>{active.url}</strong><span>{active.username}</span><small>{active.workflow === "self_confirmed" ? "Change confirmed by you. Talos has not independently verified the site or manager." : active.hasReplacement ? "A unique replacement is ready in Talos memory." : "Prepare a unique replacement or use your manager’s password generator."}</small></div></div>
      {active.selectedVariantId === null ? <p className="password-conflict-hint">Resolve this account’s saved-password conflict before preparing a fill.</p> : active.workflow !== "self_confirmed" && <><div className="password-assistant-actions"><button type="button" className="password-button password-secondary" disabled={busy || reviewing} onClick={() => void action(() => openPasswordChange(report.revision, active.id))}>Open password change</button><button type="button" className="password-button password-secondary" disabled={busy || reviewing || active.hasReplacement} onClick={() => void action(() => generatePasswordReplacement(report.revision, active.id), "Replacement prepared. Its value stays out of Talos’s screen and AI.")}>Generate replacement</button><button type="button" className="password-button password-secondary" disabled={busy || reviewing || !active.hasReplacement || !passwordReviewAvailable} onClick={() => void action(async () => { await copyPasswordReplacement(report.revision, active.id); return report; }, "Replacement copied. The unchanged clipboard entry clears in 30 seconds.")}>Copy replacement</button><button type="button" className="password-button password-primary" disabled={busy || reviewing || !browser?.running || !passwordReviewAvailable} onClick={() => void startAssistedChange()}>Start assisted change</button></div><p className="password-queue-scope">Browser filling shares the selected current password and a generated replacement only with the paired companion for these reviewed HTTPS origins: {(active.fillOrigins ?? [active.url]).join(", ")}. You handle MFA and saving in your manager. Submission needs a separate approval in Chrome.</p><label className="password-change-confirm"><input type="checkbox" checked={changed} disabled={busy || reviewing} onChange={event => setChanged(event.target.checked)}/><span>The website accepted my change and I saved the new password in my chosen manager.</span></label><div>{active.hasReplacement && <fieldset className="password-password-used"><legend>Which new password did you save?</legend><label><input type="radio" name="password-used" checked={usedReplacement === true} onChange={() => setUsedReplacement(true)}/> The Talos replacement</label><label><input type="radio" name="password-used" checked={usedReplacement === false} onChange={() => setUsedReplacement(false)}/> A different password. Refresh the export after this change.</label></fieldset>}</div><div className="password-assistant-actions"><button type="button" className="password-button password-primary" disabled={busy || reviewing || !changed || (active.hasReplacement && usedReplacement === null)} onClick={async () => { const result = await action(() => setPasswordProgress(report.revision, active.id, "self_confirmed", true, usedReplacement === true)); if (result) { setChanged(false); chooseNext(); } }}><Check size={14} aria-hidden="true"/> Confirm my change</button><button type="button" className="password-link-button" disabled={busy || reviewing} onClick={async () => { const result = await action(() => setPasswordProgress(report.revision, active.id, "deferred")); if (result) chooseNext(); }}>Do this later</button></div></>}
      {active.workflow === "self_confirmed" && active.hasReplacement && <p className="password-queue-scope">The reviewed export uses your generated replacement for this account. Keep the review open until it is saved in your manager.</p>}
    </section>}
  </section>;
}
