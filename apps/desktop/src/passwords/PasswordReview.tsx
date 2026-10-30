import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, Check, CircleHelp, ExternalLink, KeyRound, RefreshCw, Search, ShieldAlert, Trash2 } from "lucide-react";
import {
  choosePasswordVariant,
  clearPasswordReview,
  exportPasswordReview,
  importPasswordSource,
  openPasswordAccount,
  openPasswordHelp,
  passwordReviewAvailable,
  passwordReviewPreview,
  passwordReviewStatus,
} from "./bridge";
import type { PasswordAccount, PasswordExportTarget, PasswordHelpTopic, PasswordReviewReport, PasswordSource } from "./types";
import { PasswordAssistant } from "./PasswordAssistant";
import "./password-review.css";

type Filter = "all" | "conflicts" | "weak" | "reused" | "exposed" | "exposure_unknown" | "unselected" | "missing";
type Operation = "assistant" | "import-apple" | "import-chrome" | "clear" | "export" | "account" | `choose:${string}` | `help:${PasswordHelpTopic}`;

const SOURCE_LABEL: Record<PasswordSource, string> = { apple: "Apple Passwords", chrome: "Chrome" };
function issues(account: PasswordAccount): { conflict: boolean; weak: boolean; reused: boolean; exposed: boolean; exposureUnknown: boolean; selected: PasswordAccount["variants"][number] | null } {
  const conflict = account.variants.length > 1;
  const selected = account.variants.find(variant => variant.id === account.selectedVariantId) ?? null;
  return {
    conflict,
    weak: account.variants.some(variant => variant.weak),
    reused: account.variants.some(variant => variant.reuseCount > 0),
    exposed: account.variants.some(variant => variant.exposure?.status === "exposed"),
    exposureUnknown: account.variants.some(variant => !variant.exposure || ["not_checked", "unavailable"].includes(variant.exposure.status)),
    selected,
  };
}

function accountUrgency(account: PasswordAccount): number {
  const state = issues(account);
  return (state.exposed ? -20 : 0) + (state.conflict && !state.selected ? -10 : 0) + (state.conflict ? 0 : 4) + (state.weak ? 0 : 2) + (state.reused ? 0 : 1);
}

function messageFrom(error: unknown): string {
  const code = (error instanceof Error ? error.message : typeof error === "string" ? error : "").trim();
  const copy: Record<string, string> = {
    breach_consent_required: "Choose whether to check partial password hashes against Pwned Passwords.",
    breach_unavailable: "The breach service could not be reached. Unchecked passwords remain unknown.",
    breach_busy: "A breach check is already running.",
    cancelled: "The review was stopped.",
    pending_changes: "Finish or clear the current change session before changing source choices.",
    already_confirmed: "This change was already confirmed. Import fresh credentials before changing it again.",
    replacement_required: "Generate a replacement first.",
    credentials_need_refresh: "A confirmed change used a password Talos does not hold. Import a fresh export before merging.",
    browser_unavailable: "The Chrome companion could not be reached. Pair it again.",
    pair_browser_first: "Pair the Chrome companion before approving a fill.",
    companion_not_bundled: "Build the current Talos app to include the Chrome companion folder.",
    clipboard_unavailable: "Talos could not write to the clipboard.",
    invalid_csv: "Choose an Apple Passwords or Chrome password export CSV.",
    csv_limit: "This CSV is too large. Export fewer entries and try again.",
    too_many_rows: "This export has too many rows for one review.",
    missing_url_column: "This CSV needs a URL column.",
    missing_username_column: "This CSV needs a username column.",
    missing_password_column: "This CSV needs a password column.",
    no_usable_rows: "No supported website logins were found in this CSV.",
    file_unavailable: "Talos could not read the selected CSV. Export it again and retry.",
    stale_review: "This review changed while the action was open. Reload and try again.",
    plaintext_acknowledgement_required: "Confirm that the export is readable before saving it.",
    unresolved_conflicts: "Choose one saved version for each conflicting account first.",
    unsupported_credential_fields: "Some entries have fields this CSV cannot preserve. Review them in the original manager.",
    unsafe_export_target: "Choose a different location for the merged CSV.",
    file_write_failed: "Talos could not save the CSV. Choose another location and retry.",
    unknown_account: "This account is no longer in the review. Reload the inventory.",
    unknown_variant: "That saved version is no longer in the review. Reload the inventory.",
    https_required: "Only secure HTTPS account websites can be opened.",
    site_unavailable: "The account website could not be opened on this Mac.",
    source_unavailable: "That password source is not available in this Talos version.",
    invalid_topic: "That export guide is not available.",
  };
  return copy[code] ?? "The password review action failed. Try again.";
}

function jumpToSection(id: string): void {
  const heading = document.getElementById(id);
  if (!heading) return;
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  heading.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  heading.focus({ preventScroll: true });
}

/** A local password inventory. Password contents remain in the native process. */
export default function PasswordReview({ active = true }: { active?: boolean }) {
  const [report, setReport] = useState<PasswordReviewReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [operation, setOperation] = useState<Operation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [target, setTarget] = useState<PasswordExportTarget>("apple");
  const [acknowledgedPlaintext, setAcknowledgedPlaintext] = useState(false);
  const [replaceSource, setReplaceSource] = useState<PasswordSource | null>(null);
  const [clearConfirm, setClearConfirm] = useState(false);
  const clearDialog = useRef<HTMLDialogElement>(null);
  const keepReviewButton = useRef<HTMLButtonElement>(null);
  const clearOpener = useRef<HTMLElement | null>(null);
  const requestId = useRef(0);
  const busy = operation !== null;

  useEffect(() => {
    if (!clearConfirm) return;
    const element = clearDialog.current;
    if (!element) return;
    element.showModal();
    requestAnimationFrame(() => keepReviewButton.current?.focus());
    return () => {
      if (element.open) element.close();
      const opener = clearOpener.current;
      requestAnimationFrame(() => opener?.isConnected && opener.focus({ preventScroll: true }));
    };
  }, [clearConfirm]);

  useEffect(() => {
    if (!active) return;
    const owner = ++requestId.current;
    setLoading(true);
    setError(null);
    void passwordReviewStatus().then(next => {
      if (requestId.current === owner) setReport(next);
    }).catch(reason => {
      if (requestId.current === owner) setError(messageFrom(reason));
    }).finally(() => {
      if (requestId.current === owner) setLoading(false);
    });
    return () => { ++requestId.current; };
  }, [active]);

  const update = async (kind: Operation, action: () => Promise<PasswordReviewReport>) => {
    if (busy) return null;
    const owner = ++requestId.current;
    setOperation(kind);
    setError(null);
    setNotice(null);
    try {
      const next = await action();
      if (requestId.current === owner) {
        setReport(next);
        setAcknowledgedPlaintext(false);
        return next;
      }
      return null;
    } catch (reason) {
      if (requestId.current === owner) setError(messageFrom(reason));
      return null;
    } finally {
      if (requestId.current === owner) setOperation(null);
    }
  };

  const importSource = async (source: PasswordSource) => {
    if (busy) return;
    const owner = ++requestId.current;
    setOperation(`import-${source}`);
    setError(null);
    setNotice(null);
    setReplaceSource(null);
    try {
      const next = await importPasswordSource(source);
      if (requestId.current === owner && next !== null) {
        setReport(next);
        setAcknowledgedPlaintext(false);
        setNotice(passwordReviewPreview ? `${SOURCE_LABEL[source]} example loaded. No password values were used.` : `${SOURCE_LABEL[source]} inventory imported. Password values stay in Talos memory on this Mac while it is open.`);
      }
    } catch (reason) {
      if (requestId.current === owner) setError(messageFrom(reason));
    } finally {
      if (requestId.current === owner) setOperation(null);
    }
  };

  const doExport = async () => {
    if (!report || busy || unresolved || !acknowledgedPlaintext) return;
    const owner = ++requestId.current;
    setOperation("export");
    setError(null);
    setNotice(null);
    try {
      const result = await exportPasswordReview(report.revision, target, true);
      if (requestId.current === owner && result.saved) {
        setNotice(`${result.count} selected ${result.count === 1 ? "login was" : "logins were"} saved as an unencrypted CSV. Import the file into ${SOURCE_LABEL[target]}, then delete it. This does not change a website password.`);
        setAcknowledgedPlaintext(false);
      }
    } catch (reason) {
      if (requestId.current === owner) setError(messageFrom(reason));
    } finally {
      if (requestId.current === owner) setOperation(null);
    }
  };

  const doClear = async () => {
    if (busy && operation !== "import-apple" && operation !== "import-chrome") return;
    // Invalidate any picker or response already in flight before asking native to clear.
    const owner = ++requestId.current;
    setReport(null);
    setError(null);
    setNotice(null);
    setAcknowledgedPlaintext(false);
    setReplaceSource(null);
    setClearConfirm(false);
    setOperation("clear");
    try {
      const next = await clearPasswordReview();
      if (requestId.current === owner) setReport(next);
    } catch (reason) {
      if (requestId.current === owner) setError(messageFrom(reason));
    } finally {
      if (requestId.current === owner) setOperation(null);
    }
  };

  const imported = useMemo(() => new Set(report?.sources.map(item => item.source) ?? []), [report]);
  const orderedAccounts = useMemo(() => {
    if (!report) return [];
    const needle = query.trim().toLowerCase();
    return report.accounts.filter(account => {
      const state = issues(account);
      if (filter === "conflicts" && !state.conflict) return false;
      if (filter === "weak" && !state.weak) return false;
      if (filter === "reused" && !state.reused) return false;
      if (filter === "exposed" && !state.exposed) return false;
      if (filter === "exposure_unknown" && !state.exposureUnknown) return false;
      if (filter === "unselected" && state.selected) return false;
      if (filter === "missing" && account.variants.some(variant => variant.sources.includes(target))) return false;
      if (needle && !`${account.title} ${account.url} ${account.username}`.toLowerCase().includes(needle)) return false;
      return true;
    }).sort((a, b) => accountUrgency(a) - accountUrgency(b) || a.title.localeCompare(b.title));
  }, [filter, query, report, target]);

  const unresolved = report !== null && report.accounts.some(account => account.selectedVariantId === null);
  const unresolvedCount = report?.accounts.filter(account => account.selectedVariantId === null).length ?? 0;
  const skippedCount = report?.sources.reduce((sum, source) => sum + source.skipped, 0) ?? 0;
  const changeSelection = (account: PasswordAccount, variantId: string) => update(`choose:${account.id}`, () => choosePasswordVariant(report!.revision, account.id, variantId));

  return <section className={`password-review${passwordReviewPreview ? " preview-mode" : ""}`} role="region" aria-labelledby="password-review-title" aria-busy={loading || busy}>
    <header className="password-review-heading">
      <div>
        <p className="password-eyebrow">Credential review</p>
        <h1 id="password-review-title">Password review</h1>
        <p>Compare Apple Passwords and Chrome, choose one source of truth, and work through account changes.</p>
      </div>
      <div className="password-heading-actions">
        {report && report.accounts.length > 0 && <div className="password-jump-actions"><button type="button" className="password-button password-secondary" onClick={() => jumpToSection("password-accounts-title")}>Review accounts</button><button type="button" className="password-button password-secondary" onClick={() => jumpToSection("password-reconcile-title")}>Prepare merged export</button></div>}
        <button type="button" className="password-button password-secondary" disabled={(busy && !operation?.startsWith("import-")) || loading || !report?.sources.length} onClick={event => { clearOpener.current = event.currentTarget; setClearConfirm(true); }}><Trash2 size={15} aria-hidden="true"/> Clear review</button>
      </div>
    </header>

    {report && report.accounts.length > 0 && <PasswordAssistant report={report} target={target} busy={busy} onRun={action => update("assistant", action)} />}

    {!passwordReviewAvailable && !passwordReviewPreview && <section className="password-notice" role="status"><CircleHelp size={18} aria-hidden="true"/><p>Open Password Review in the Talos Mac app to import a real password export.</p></section>}
    {error && <div className="password-notice error" role="alert"><AlertTriangle size={18} aria-hidden="true"/><p>{error}</p><button type="button" className="password-link-button" onClick={() => { setError(null); setLoading(true); const owner = ++requestId.current; void passwordReviewStatus().then(next => { if (requestId.current === owner) setReport(next); }).catch(reason => { if (requestId.current === owner) setError(messageFrom(reason)); }).finally(() => { if (requestId.current === owner) setLoading(false); }); }}>Try again</button></div>}
    {notice && <div className="password-notice success" role="status"><Check size={18} aria-hidden="true"/><p>{notice}</p></div>}

    {passwordReviewPreview && <section className="password-notice preview" role="note"><CircleHelp size={18} aria-hidden="true"/><p><strong>Example data only.</strong> This preview uses made-up sites and usernames. It contains no passwords and cannot import a file or save an export.</p></section>}
    <section className="password-source-card" aria-labelledby="password-source-title">
      <div className="password-section-heading">
        <div><h2 id="password-source-title">Import your saved logins</h2><p>CSV exports contain readable passwords. Talos reviews them on this Mac and does not delete the source file. Delete it after use.</p></div>
        <span className="password-local-pill"><ShieldAlert size={14} aria-hidden="true"/> Local review</span>
      </div>
      <div className="password-source-grid">
        {(["apple", "chrome"] as const).map(source => {
          const row = report?.sources.find(item => item.source === source);
          const replacing = replaceSource === source;
          const importing = operation === `import-${source}`;
          return <article className="password-source" key={source}>
            <div className="password-source-top"><div className="password-source-icon"><KeyRound size={17} aria-hidden="true"/></div><div><h3>{SOURCE_LABEL[source]}</h3><p>{row ? `${row.count} logins imported${row.skipped ? ` · ${row.skipped} skipped` : ""}${row.unsupportedRows ? ` · ${row.unsupportedRows} with extra fields` : ""}` : "No export imported"}</p></div></div>
            {replacing ? <div className="password-confirm-inline"><p>This replaces the current {SOURCE_LABEL[source]} inventory in this review.</p><button type="button" className="password-button password-primary" disabled={busy} onClick={() => void importSource(source)}>{passwordReviewPreview ? "Show example" : "Choose new export"}</button><button type="button" className="password-link-button" disabled={busy} onClick={() => setReplaceSource(null)}>Cancel</button></div>
              : <div className="password-source-actions"><button type="button" className="password-button password-secondary" disabled={busy || loading} onClick={() => { if (imported.has(source)) setReplaceSource(source); else void importSource(source); }}>{importing ? (passwordReviewPreview ? "Loading example…" : "Choose CSV in the Mac app…") : passwordReviewPreview ? (row ? "Replace example" : "View example") : row ? "Replace import" : "Import CSV"}</button><button type="button" className="password-link-button" disabled={busy || !passwordReviewAvailable} onClick={async () => { setError(null); try { await openPasswordHelp(source === "apple" ? "apple_export" : "chrome_export"); } catch (reason) { setError(messageFrom(reason)); } }}>Export steps</button></div>}
          </article>;
        })}
      </div>
      {report && report.sources.length > 0 && <p className="password-memory-note">This review lives in memory until you clear it or quit Talos. Imports never save the CSV.</p>}
    </section>

    {loading && <p className="password-loading" role="status"><RefreshCw size={16} className="password-spin" aria-hidden="true"/> Loading the local review…</p>}

    {report && report.sources.length > 0 && <>
      {skippedCount > 0 && <section className="password-notice" role="status"><AlertTriangle size={18} aria-hidden="true"/><p>{skippedCount} {skippedCount === 1 ? "row was" : "rows were"} skipped because a login was incomplete or unsupported. The merged export will be incomplete. Keep the original managers until you have reviewed the missing entries.</p></section>}
      <section className="password-summary" aria-label="Password review results">
        <div><span>Accounts</span><strong>{report.summary.accounts}</strong></div>
        <div><span>Unresolved conflicts</span><strong>{unresolvedCount}</strong></div>
        <div><span>Weak passwords</span><strong>{report.summary.weak}</strong></div>
        <div><span>Reused</span><strong>{report.summary.reused}</strong></div>
        <div><span>Duplicate entries</span><strong>{report.summary.duplicates}</strong></div>
      </section>

      <section className="password-privacy-note"><ShieldAlert size={17} aria-hidden="true"/><div><strong>{report.accounts.some(account => account.variants.some(variant => variant.exposure && variant.exposure.status !== "not_checked")) ? `${report.summary.exposed ?? 0} accounts contain exposed password values. Full exposure results for ${report.summary.breachChecked ?? 0} of ${report.accounts.length} accounts.` : "Passwords have not been checked against breach data."}</strong><span> No corpus match does not prove safety. Unavailable results remain unknown. Weakness and reuse counts include every imported version. A weak-password result uses a conservative rule and can miss unsafe choices.</span></div></section>
      {(report.summary.unsupported ?? 0) > 0 && <section className="password-notice error" role="status"><AlertTriangle size={18} aria-hidden="true"/><p><strong>Export paused.</strong> {report.summary.unsupported} {report.summary.unsupported === 1 ? "entry has" : "entries have"} extra fields that this export cannot preserve. Talos will not omit them silently. Review those entries in the original manager.</p></section>}

      <section className="password-reconcile" aria-labelledby="password-reconcile-title">
        <div className="password-section-heading"><div><h2 id="password-reconcile-title" tabIndex={-1}>Choose the source of truth</h2><p>Resolve conflicts, then save one merged export and import it into your chosen manager.</p></div></div>
        <div className="password-targets" role="radiogroup" aria-label="Source of truth for merged export">
          {(["apple", "chrome"] as const).map(value => <label key={value} className={target === value ? "selected" : ""}><input type="radio" name="password-export-target" value={value} checked={target === value} disabled={busy} onChange={() => { setTarget(value); setAcknowledgedPlaintext(false); }}/><span><strong>{SOURCE_LABEL[value]}</strong><small>{value === "apple" ? "Works in Chrome with Apple’s iCloud Passwords extension." : "Works in Chrome and Google Password Manager."}</small></span></label>)}
        </div>
        {target === "apple" && <button type="button" className="password-link-button password-extension-link" disabled={busy || !passwordReviewAvailable} onClick={async () => { try { await openPasswordHelp("icloud_extension"); } catch (reason) { setError(messageFrom(reason)); } }}><ExternalLink size={14} aria-hidden="true"/> Open iCloud Passwords extension</button>}
        <p className="password-import-steps">After saving, import the merged file in {target === "apple" ? "Passwords with File → Import Passwords from File. Apple does not replace existing logins, so review conflicts in Passwords after import." : "Chrome in Google Password Manager → Settings → Import passwords, then review the imported entries."} Delete both CSV files after checking the result.</p>
        {report.sources.length === 1 && <p className="password-merge-hint">Import the other manager too to compare and merge both inventories.</p>}
        <p className="password-merge-hint">{report.accounts.filter(account => account.variants.every(variant => !variant.sources.includes(target))).length} accounts are missing from {SOURCE_LABEL[target]}.</p>
        {unresolved && <p className="password-conflict-hint"><AlertTriangle size={15} aria-hidden="true"/> Select a saved version for each conflict before exporting.</p>}
        <label className="password-plaintext-check"><input type="checkbox" checked={acknowledgedPlaintext} disabled={busy || !report.accounts.length || unresolved || (report.summary.unsupported ?? 0) > 0} onChange={event => setAcknowledgedPlaintext(event.target.checked)}/><span>I understand the export will contain readable passwords. I will import it and delete the file.</span></label>
        <button type="button" className="password-button password-primary password-export" disabled={busy || loading || !passwordReviewAvailable || !report.accounts.length || unresolved || (report.summary.unsupported ?? 0) > 0 || !acknowledgedPlaintext} onClick={() => void doExport()}>{operation === "export" ? "Choose save location…" : `Save merged export for ${SOURCE_LABEL[target]}`} <ArrowRight size={15} aria-hidden="true"/></button>
        <p className="password-merge-hint">Exporting does not update either manager or change any website password. No ongoing sync is created.</p>
      </section>

      <section className="password-accounts" aria-labelledby="password-accounts-title">
        <div className="password-section-heading"><div><h2 id="password-accounts-title" tabIndex={-1}>Work through accounts</h2><p>Start with exposed values, conflicts, weak passwords and reuse. Opening a site does not mark a change as complete.</p></div><span className="password-list-count">{orderedAccounts.length} of {report.accounts.length}</span></div>
        <div className="password-list-toolbar"><label className="password-search"><Search size={15} aria-hidden="true"/><span className="visually-hidden">Search accounts</span><input type="search" value={query} maxLength={100} onChange={event => setQuery(event.target.value.slice(0, 100))} placeholder="Search site or username"/></label><label className="password-filter"><span className="visually-hidden">Filter accounts</span><select value={filter} onChange={event => setFilter(event.target.value as Filter)}><option value="all">All accounts</option><option value="conflicts">Conflicting passwords</option><option value="weak">Weak password</option><option value="reused">Reused password</option><option value="exposed">Exposed password</option><option value="exposure_unknown">Exposure not fully checked</option><option value="unselected">No export selection</option><option value="missing">Missing from source of truth</option></select></label></div>
        {report.summary.accounts === 0 ? <div className="password-empty"><KeyRound size={23} aria-hidden="true"/><h3>No login entries to compare</h3><p>The imported file did not contain supported website logins.</p></div> : orderedAccounts.length === 0 ? <p className="password-empty-filter">No accounts match these filters.</p> : <ol className="password-account-list">{orderedAccounts.map(account => {
          const state = issues(account);
          return <li key={account.id} className="password-account-row">
            <div className="password-account-main"><div className="password-account-title"><h3>{account.title || account.url}</h3><span className="password-account-host">{account.url}</span></div><p className="password-username">{account.username || "Username not saved"}</p>
              <div className="password-tags">{state.exposed && <span className="password-tag conflict">Exposed password</span>}{state.conflict && <span className="password-tag conflict">Conflict</span>}{state.weak && <span className="password-tag weak">Weak</span>}{state.reused && <span className="password-tag reused">Reused</span>}{!state.selected && <span className="password-tag unselected">Needs selection</span>}{state.selected && <span className="password-tag selected"><Check size={12} aria-hidden="true"/> Included in merged export</span>}</div>
              <div className="password-variants" role="group" aria-label={`Saved versions for ${account.title || account.url}`}>
                {account.variants.map(variant => <label className={account.selectedVariantId === variant.id ? "selected" : ""} key={variant.id}><input type="radio" name={`variant-${account.id}`} value={variant.id} checked={account.selectedVariantId === variant.id} disabled={!state.conflict || busy} onChange={() => void changeSelection(account, variant.id)}/><span>{variant.sources.map(source => SOURCE_LABEL[source]).join(" + ")}{variant.weak ? " · weak" : ""}{variant.reuseCount ? ` · reused on ${variant.reuseCount} other ${variant.reuseCount === 1 ? "account" : "accounts"}` : ""}{variant.exposure?.status === "exposed" ? " · exposed in Pwned Passwords" : variant.exposure?.status === "not_found" ? " · no corpus match" : variant.exposure?.status === "unavailable" ? " · exposure check unavailable" : ""}{variant.unsupportedFields?.length ? ` · ${variant.unsupportedFields.length} extra field${variant.unsupportedFields.length === 1 ? "" : "s"}` : ""}</span>{account.selectedVariantId === variant.id && <small>Use for merged export</small>}</label>)}
              </div>
            </div>
            <button type="button" className="password-button password-secondary password-open-site" disabled={busy || !passwordReviewAvailable} onClick={() => update("account", () => openPasswordAccount(report.revision, account.id).then(() => report))}>Open account</button>
          </li>;
        })}</ol>}
      </section>

      <footer className="password-review-footer"><p>Talos does not store the CSV or mark a password change as verified. Confirm the change on the website and save its new password in your chosen manager.</p><button type="button" className="password-link-button" disabled={busy && !operation?.startsWith("import-")} onClick={event => { clearOpener.current = event.currentTarget; setClearConfirm(true); }}>Clear this review</button></footer>
    </>}

    {report && report.sources.length === 0 && !loading && <section className="password-empty password-first-run"><KeyRound size={26} aria-hidden="true"/><h2>Start with a password export</h2><p>Import Apple Passwords, Chrome, or both. Talos compares the inventories locally. {passwordReviewPreview ? "The example mode contains no passwords." : "Password values stay in Talos memory on this Mac while it is open."}</p><div className="password-guide-actions"><button type="button" className="password-link-button" disabled={!passwordReviewAvailable} onClick={async () => { try { await openPasswordHelp("apple_export"); } catch (reason) { setError(messageFrom(reason)); } }}>How to export from Apple Passwords</button><button type="button" className="password-link-button" disabled={!passwordReviewAvailable} onClick={async () => { try { await openPasswordHelp("chrome_export"); } catch (reason) { setError(messageFrom(reason)); } }}>How to export from Chrome</button></div></section>}

    {clearConfirm && <dialog ref={clearDialog} className="password-modal" aria-labelledby="password-clear-title" aria-describedby="password-clear-description" onCancel={event => { event.preventDefault(); setClearConfirm(false); }}><h2 id="password-clear-title">{passwordReviewPreview ? "Clear this example review?" : "Clear imported passwords?"}</h2><p id="password-clear-description">This removes the imported password values from Talos memory on this Mac. It does not change either password manager.</p><div><button ref={keepReviewButton} type="button" className="password-button password-secondary" onClick={() => setClearConfirm(false)}>Keep review</button><button type="button" className="password-button password-primary" disabled={busy && !operation?.startsWith("import-")} onClick={() => void doClear()}>Clear review</button></div></dialog>}
  </section>;
}
