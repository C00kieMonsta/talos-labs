import { LocalModelSection } from "../local-model/LocalModelSection";
import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { CHATGPT_MODEL_PATTERN, CORE_VERSION, acceptedFailing } from "@talos/core";
import type { AiAvailability, Capabilities, ExplainerProfile, LicenseState } from "@talos/core";
import { LicenceField } from "../components/LicenceField";
import { ProfileForm } from "../components/ProfileForm";
import { useApp } from "../app/context";
import { LICENSE_INVALID_LABELS, PERMISSION_STATUS_LABELS, PRIVACY_NEVER_READS, PRIVACY_READS, PRIVACY_SETTINGS, PROVIDER_NAMES, YOUR_AI, journalDevLine, privacySentence, summariseProfile } from "../app/labels";
import { CopyButton } from "../components/CopyButton";
import { Brand } from "../components/Brand";
import { FDA_APP_COPY, REOPEN_COPY } from "../components/PermissionCard";
import type { PermissionFlow } from "../scan/useCapabilityPoll";
import { ACCEPT, END } from "../guided/copy";
import { lockedNote } from "../guided/ConnectScreen";
import { GUIDED_STORAGE_KEY, loadGuidedMemory } from "../guided/memory";
import { useConnect } from "../scan/ai-connect";
import type { ConnectOffered } from "../scan/ai-connect";
import { lastReport } from "../scan/machine";
import { invalidateScope, readScope } from "../journal/scope";
import type { GuidedController } from "../guided/state";
import type { PermissionStatus } from "../app/labels";
import { APP_VERSION } from "../app/version";
import { MAX_MODEL_ID_LENGTH, PROVIDERS, isDeveloperProvider } from "../settings";
import type { DeveloperSettings, ExplainerProvider } from "../settings";
import { RemoveTalos } from "./RemoveTalos";
import { ThirdPartyNotices } from "./ThirdPartyNotices";
import { MOVED_ASIDE, MovedAsideSection } from "./MovedAsideSection";
import { Section, Switch } from "./YourAiSection";
import { openWorkspace } from "../app/router";

export type PermissionKind = "full_disk_access" | "automation";

export interface SettingsProps {
  /** null until the first probe has answered. */
  aiAvailability: AiAvailability | null;
  /** The one button of the current AI state (Open Apple Intelligence settings, Try again). */
  onAiAction(state: AiAvailability): void;
  /** null until check_capabilities has answered. */
  capabilities: Capabilities | null;
  /** Open or Allow on a permission row; starts the flow in section 6 of the design. */
  onPermission(kind: PermissionKind, status: PermissionStatus): void;
  /** The same grant watcher and restart action used by the check-up cards. */
  fullDiskAccessFlow?: Pick<PermissionFlow, "state" | "reopen">;
  onBuy(): void;
  /** The guided controller and its memory, for the Developer "Guided" block. */
  guided?: { controller: GuidedController; onResetMemory(): void; onSkipCooldown(): void };
  /** Change on the Your AI row: opens the Connect screen. */
  onChangeAi?(): void;
  /** False when the Connect screen would offer no row at all; Change is then hidden. */
  canChangeAi?: boolean;
  /** Disconnect on the Your AI row: clears the stored sign-in on this Mac. False when it could not be cleared. */
  onDisconnect?(): Promise<boolean>;
  /** The read-only Developer lines; null until fetched, and always null in demo mode. */
  providerInfo?: ProviderInfo;
}

/** What claude_code_info answers; the identity is a constant on the Rust side, never parsed output. */
export interface ClaudeCodeInfo {
  offered: boolean;
  version: string | null;
  path: string | null;
  signed: boolean;
  identity: string | null;
  source: "existing" | "fetched" | "none";
}

export interface ProviderInfo {
  claudeCode: ClaudeCodeInfo | null;
  chatgptClientId: string | null;
}

const NO_PROVIDER_INFO: ProviderInfo = { claudeCode: null, chatgptClientId: null };

/** "Claude Code: 2.1.287, Developer ID Application: Anthropic PBC (Q6L2SF6YDW), /path" or "Claude Code: not fetched". */
export function claudeCodeLine(info: ClaudeCodeInfo | null): string {
  if (info === null || info.version === null) return `${YOUR_AI.claudeCodeLine}: ${YOUR_AI.notFetched}`;
  const parts = [info.version, info.signed && info.identity !== null ? info.identity : "unsigned", info.path].filter((p): p is string => p !== null);
  return `${YOUR_AI.claudeCodeLine}: ${parts.join(", ")}`;
}

export function chatgptClientLine(clientId: string | null): string {
  return `${YOUR_AI.chatgptClientLine}: ${clientId ?? YOUR_AI.none}`;
}

export const FREE_LINE = "Free: the check-up, how to fix urgent things yourself, and AI on this Mac";
/** Under FREE_LINE while unlicensed, with ChatGPT or Claude offered in this build (DESIGN-TIERS 1.6). */
export const PAID_LINE = "A licence lets me fix things for you. It adds Check again, the menu bar watch and answers from your own AI plan.";
/** PAID_LINE for a build with both provider kill switches set, where the licence sells no AI. */
export const PAID_LINE_NO_AI = "A licence lets me fix things for you. It adds Check again and the menu bar watch.";

/** The paid line and the billing line under it, by the providers this build offers; not asked yet reads as the release build. */
export function paidLines(offered: ConnectOffered | null): { paid: string; billed: string | null } {
  if (offered === null) return { paid: PAID_LINE, billed: null };
  const note = lockedNote(offered);
  return note === null ? { paid: PAID_LINE_NO_AI, billed: null } : { paid: PAID_LINE, billed: note.billed };
}
export const PERMISSION_TITLES: Readonly<Record<PermissionKind, string>> = {
  full_disk_access: "Full Disk Access",
  automation: "Automation",
};
/** Under the Full Disk Access row when the binary runs outside an app bundle (pnpm tauri dev). */
export const DEV_BUILD_FDA_COPY = "This is a test build, so it is not listed.";
/** Expert-shell follow-up to the test-build line; the guided step never shows it. */
const DEV_BUILD_FDA_HOW = "Build the app (pnpm desktop:app) and switch Talos Labs on, or add the app that launched it with +.";

const CLAUDE_MODEL = /^claude-[a-z0-9-]+$/;
const OLLAMA_MODEL = /^[a-z0-9._:-]+$/;
function modelIdOk(id: string, pattern: RegExp, allowEmpty: boolean): boolean {
  if (id.length === 0) return allowEmpty;
  return pattern.test(id) && id.length <= MAX_MODEL_ID_LENGTH;
}

/** The pill word for each row, from the probe. */
export function permissionStatus(capabilities: Capabilities, kind: PermissionKind): PermissionStatus {
  if (kind === "full_disk_access") {
    if (capabilities.fullDiskAccess === null) return "unknown";
    return capabilities.fullDiskAccess ? "granted" : "not_granted";
  }
  switch (capabilities.automation) {
    case "granted":
      return "granted";
    case "denied":
      return "not_granted";
    case "not_determined":
      return "not_determined";
    default:
      return "unknown";
  }
}

/** The button label for a row, or null when there is nothing to do. */
export function permissionAction(kind: PermissionKind, status: PermissionStatus): string | null {
  if (status === "granted") return null;
  if (status === "not_determined") return "Allow";
  return kind === "full_disk_access" ? "Open Full Disk Access" : "Open Automation settings";
}

/**
 * The checks the person chose to leave, read-only rows inside Privacy: each opens the finding, where "Ask me again" lives.
 * No switch and no undo here, and nothing is drawn while no left-alone check still fails.
 */
function AcceptedRows() {
  const { scan, router, guidedMemory } = useApp();
  const report = lastReport(scan.scan);
  const accepted = report === null ? [] : acceptedFailing(guidedMemory, report);
  if (report === null || accepted.length === 0) return null;
  const headline = (id: string) => report.findings.find((f) => f.ruleId === id)?.headline ?? id;
  return (
    <>
      <div className="setting-row">
        <span className="setting-text">
          <strong id="chosen-heading">{END.chosen}</strong>
          <small>{ACCEPT.settingsSentence}</small>
        </span>
      </div>
      <ul className="setting-rows settings-accepted-list" aria-labelledby="chosen-heading">
        {accepted.map((id) => (
          <li key={id} className="setting-row">
            <span className="setting-text">
              <strong>{headline(id)}</strong>
            </span>
            <button type="button" className="toolbar-button" aria-label={`${headline(id)} ${END.details}`} onClick={() => router.navigate({ name: "finding", ruleId: id })}>
              {END.details}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function GuidedDevBlock({ controller, onResetMemory, onSkipCooldown }: NonNullable<SettingsProps["guided"]>) {
  const { settings } = useApp();
  const { phase } = controller;
  // The chat is the one phase with a plan; first_run, scanning, stopped and failed have none.
  const plan = phase.kind === "chat" ? phase.plan : null;
  const memory = loadGuidedMemory();
  return (
    <div className="subsection" data-testid="guided-dev">
      <h3>Guided</h3>
      <p className="muted small">Phase: {phase.kind}</p>
      {plan === null ? (
        <p className="muted small">No plan yet.</p>
      ) : (
        <ol className="plain-list mono small">
          {plan.steps.map((step) => {
            const snooze = "ruleId" in step ? memory.snoozed[step.ruleId] : undefined;
            const acceptedAt = "ruleId" in step ? memory.accepted[step.ruleId] : undefined;
            return (
              <li key={step.id}>
                {step.id} · {step.kind} · {phase.kind === "chat" && phase.active?.id === step.id ? "active" : "pending"}
                {snooze !== undefined && ` · snoozed until ${snooze}`}
                {acceptedAt !== undefined && ` · accepted ${acceptedAt}`}
              </li>
            );
          })}
          {plan.accepted.map((id) => (
            <li key={`accepted:${id}`}>
              {id} · accepted {memory.accepted[id]}
            </li>
          ))}
        </ol>
      )}
      <pre className="mono small">{JSON.stringify(memory, null, 2)}</pre>
      <div className="actions">
        <button type="button" className="button button-small" onClick={onResetMemory}>
          Reset
        </button>
        <button type="button" className="button button-small" onClick={() => controller.start()}>
          Run the check-up now
        </button>
        <button type="button" className="button button-small" onClick={onSkipCooldown}>
          Skip the cooldown
        </button>
        {plan !== null && <CopyButton text={JSON.stringify(plan, null, 2)} subject="plan JSON" />}
      </div>
      <p className="muted small">
        Stored under {GUIDED_STORAGE_KEY}. Profile: {summariseProfile(settings.profile)}
      </p>
    </div>
  );
}

/** "About you" inside Your AI: a disclosure holding the profile form, closed by default, with the one-line summary on its row. */
export function AboutYouDisclosure() {
  const { settings, updateSettings } = useApp();
  const profile: ExplainerProfile = settings.profile;
  return (
    <details className="settings-disclosure">
      <summary>
        <span className="setting-text">
          <strong>{YOUR_AI.aboutYou}</strong>
          <small>{summariseProfile(profile)}</small>
        </span>
      </summary>
      <ProfileForm value={profile} onChange={(next) => updateSettings({ profile: next })} idPrefix="settings" />
    </details>
  );
}

/** The two permission rows inside Privacy, each with its status word and its one button. */
function PermissionRows({ capabilities, onPermission, fullDiskAccessFlow }: Pick<SettingsProps, "capabilities" | "onPermission" | "fullDiskAccessFlow">) {
  const kinds: readonly PermissionKind[] = ["full_disk_access", "automation"];
  return (
      <ul className="setting-rows settings-permission-rows">
        {kinds.map((kind) => {
          const status = capabilities === null ? null : permissionStatus(capabilities, kind);
          const reopen = kind === "full_disk_access" && status !== "granted" && fullDiskAccessFlow?.state === "reopen_needed";
          const action = reopen ? "Quit and reopen" : status === null ? null : permissionAction(kind, status);
          return (
            <li key={kind} className="setting-row">
              <span className="setting-text">
                <strong>{PERMISSION_TITLES[kind]}</strong>
                <small data-status={status ?? "checking"}>{status === null ? "Checking" : PERMISSION_STATUS_LABELS[status]}</small>
                {kind === "full_disk_access" && capabilities?.bundled === false && status !== "granted" && (
                  <>
                    <small>{DEV_BUILD_FDA_COPY}</small>
                    <small>{DEV_BUILD_FDA_HOW}</small>
                  </>
                )}
                {kind === "full_disk_access" && capabilities?.bundled === true && status !== "granted" && <small>{FDA_APP_COPY}</small>}
                {reopen && <small role="status">{REOPEN_COPY}</small>}
              </span>
              {status !== null && action !== null && (
                <button type="button" className="toolbar-button" onClick={() => reopen ? fullDiskAccessFlow?.reopen() : onPermission(kind, status)}>
                  {action}
                </button>
              )}
            </li>
          );
        })}
      </ul>
  );
}

/** How long "Cleared." stays, as CopyButton's "Copied" does. */
const CLEARED_MS = 1500;

type ExportState = "idle" | "pending" | "saved" | "failed";

/**
 * The Privacy section: the two read lists (DESIGN-SIMPLE section 5), the provider sentence About
 * shows, the two permission rows, the rows the person chose to leave, then the JOURNAL region
 * (docs/design/DESIGN-JOURNAL.md section 7): what the log holds and never holds, "Export the log" through
 * macOS's own panel and "Clear the log" with no sheet; Developer mode adds the line count and size.
 * The last row is "Remove Talos from this Mac".
 */
function PrivacySection({ capabilities, onPermission, fullDiskAccessFlow }: Pick<SettingsProps, "capabilities" | "onPermission" | "fullDiskAccessFlow">) {
  const { adapters, settings, router } = useApp();
  const [exportState, setExportState] = useState<ExportState>("idle");
  const [cleared, setCleared] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearFailed, setClearFailed] = useState(false);
  const [counts, setCounts] = useState<{ lines: number; bytes: number } | null>(null);
  const [clears, setClears] = useState(0);
  const exportPending = useRef(false);
  const clearPending = useRef(false);
  const timer = useRef<number | null>(null);
  const developer = settings.developer.enabled;

  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  // The Developer line reads the file's counts, again after each clear.
  useEffect(() => {
    if (!developer) return;
    let stale = false;
    void adapters.journal
      .read()
      .then((page) => {
        if (!stale) setCounts({ lines: page.lines, bytes: page.bytes });
      })
      .catch(() => {
        if (!stale) setCounts(null);
      });
    return () => {
      stale = true;
    };
  }, [adapters, developer, clears]);

  async function exportLog() {
    if (exportPending.current) return;
    exportPending.current = true;
    setExportState("pending");
    try {
      const ack = await adapters.journal.export(await readScope());
      setExportState(ack.outcome === "saved" ? "saved" : "idle");
    } catch {
      setExportState("failed");
    } finally {
      exportPending.current = false;
    }
  }

  async function clearLog() {
    if (clearPending.current) return;
    clearPending.current = true;
    setClearing(true);
    setCleared(false);
    setClearFailed(false);
    if (timer.current !== null) window.clearTimeout(timer.current);
    try {
      await adapters.journal.clear();
      invalidateScope();
      setClears((n) => n + 1);
      setCleared(true);
      timer.current = window.setTimeout(() => setCleared(false), CLEARED_MS);
    } catch {
      setClearFailed(true);
    } finally {
      clearPending.current = false;
      setClearing(false);
    }
  }

  return (
    <Section id="privacy" title={PRIVACY_SETTINGS.title}>
      <details className="settings-disclosure"><summary>What Talos reads and keeps</summary>
      <div className="settings-reads">
        <strong id="privacy-reads">{PRIVACY_SETTINGS.reads}</strong>
        <ul className="plain-list" aria-labelledby="privacy-reads">
          {PRIVACY_READS.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
      <div className="settings-reads">
        <strong id="privacy-never-reads">{PRIVACY_SETTINGS.neverReads}</strong>
        <ul className="plain-list" aria-labelledby="privacy-never-reads">
          {PRIVACY_NEVER_READS.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
      <p className="muted">{privacySentence(settings.explainer.provider)}</p>
      <p className="muted">{PRIVACY_SETTINGS.holds} {PRIVACY_SETTINGS.neverHolds}</p>
      <p className="muted">{PRIVACY_SETTINGS.fileRecords}</p>
      </details>
      <PermissionRows capabilities={capabilities} onPermission={onPermission} fullDiskAccessFlow={fullDiskAccessFlow} />
      <AcceptedRows />
      <details className="settings-disclosure"><summary>Activity log</summary>
      <div className="setting-row"><span className="setting-text"><strong>Security history</strong><small>Review saved checks, changes and response outcomes.</small></span><button type="button" className="toolbar-button" onClick={() => openWorkspace(router, "history")}>View security history</button></div>
      <div className="setting-row">
        <span className="setting-text">
          <strong>{PRIVACY_SETTINGS.export}</strong>
          {exportState === "saved" && <small role="status">{PRIVACY_SETTINGS.exported}</small>}
          {exportState === "failed" && <small role="alert">{PRIVACY_SETTINGS.exportFailed}</small>}
        </span>
        <button type="button" className="toolbar-button" onClick={() => void exportLog()} aria-disabled={exportState === "pending"}>
          {PRIVACY_SETTINGS.exportButton}
        </button>
      </div>
      <div className="setting-row settings-privacy-clear">
        <button type="button" className="guided-link" onClick={() => void clearLog()} aria-disabled={clearing}>
          {PRIVACY_SETTINGS.clear}
        </button>
        <small role="status" className="muted">
          {clearing ? "Clearing…" : cleared ? PRIVACY_SETTINGS.cleared : ""}
        </small>
      </div>
      {clearFailed && <p className="muted small" role="alert">{PRIVACY_SETTINGS.clearFailed}</p>}
      {developer && counts !== null && <p className="muted small">{journalDevLine(counts.lines, counts.bytes)}</p>}
      </details>
      <RemoveTalos />
    </Section>
  );
}

function LicenceSection({ onBuy }: Pick<SettingsProps, "onBuy">) {
  const { adapters, license, setLicense } = useApp();
  const { offered } = useConnect();
  const [busy, setBusy] = useState(false);
  const licensedLine = useRef<HTMLParagraphElement>(null);
  const previous = useRef(license.status);

  // Installing or removing a licence swaps the field for the summary, or back; move focus with it.
  useEffect(() => {
    if (previous.current === license.status) return;
    previous.current = license.status;
    if (license.status === "valid") licensedLine.current?.focus();
  }, [license.status]);

  async function remove() {
    setBusy(true);
    try {
      await adapters.license.remove();
      setLicense({ status: "none" });
    } finally {
      setBusy(false);
    }
  }

  if (license.status === "valid") {
    const { plan, seats, updatesUntil } = license.payload;
    return (
      <Section id="licence" title="Licence">
        <div className="setting-row">
          <p ref={licensedLine} tabIndex={-1} className="setting-text">
            Licensed, {plan} plan, {seats} {seats === 1 ? "seat" : "seats"}, updates until {updatesUntil}
          </p>
          <button type="button" className="toolbar-button" onClick={() => void remove()} disabled={busy}>
            Remove
          </button>
        </div>
      </Section>
    );
  }
  const { paid, billed } = paidLines(offered);
  return (
    <Section id="licence" title="Licence">
      <div className="setting-row">
        <span className="setting-text">
          <strong>{FREE_LINE}</strong>
          <small>{paid}</small>
          <small>{MOVED_ASIDE.paid}</small>
          {billed !== null && <small>{billed}</small>}
          {license.status === "invalid" && <small>The stored key is not valid: {LICENSE_INVALID_LABELS[license.reason]}</small>}
        </span>
      </div>
      <LicenceField onBuy={onBuy} />
    </Section>
  );
}

type KeyStatus = "unknown" | "saved" | "not_set";

function KeychainKeyField() {
  const { adapters } = useApp();
  const [status, setStatus] = useState<KeyStatus>("unknown");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    void adapters.secrets
      .get("anthropic_api_key")
      .then((value) => {
        if (!cancelled) setStatus(value === null ? "not_set" : "saved");
      })
      .catch(() => {
        if (!cancelled) setStatus("not_set");
      });
    return () => {
      cancelled = true;
    };
  }, [adapters]);

  async function save(event: FormEvent) {
    event.preventDefault();
    const value = draft.trim();
    if (value.length === 0) return;
    try {
      await adapters.secrets.set("anthropic_api_key", value);
      setDraft("");
      setStatus("saved");
      setError(null);
    } catch {
      setError("The key could not be saved to the Keychain.");
    }
  }

  async function remove() {
    try {
      await adapters.secrets.delete("anthropic_api_key");
      setStatus("not_set");
      setError(null);
      // The Remove button unmounts with the status change; the key field is the next sensible place.
      input.current?.focus();
    } catch {
      setError("The key could not be removed from the Keychain.");
    }
  }

  return (
    <form onSubmit={save} className="inline-form">
      <label htmlFor="api-key">Anthropic API key</label>
      <p className="muted small">
        Stored in the macOS Keychain. Status: <strong>{status === "saved" ? "saved" : status === "not_set" ? "not set" : "checking"}</strong>
      </p>
      <div className="field-row">
        <input
          id="api-key"
          ref={input}
          type="password"
          autoComplete="off"
          value={draft}
          placeholder={status === "saved" ? "Enter a new key to replace it" : "sk-ant-..."}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className="button" disabled={draft.trim().length === 0}>
          Save
        </button>
        {status === "saved" && (
          <button type="button" className="button button-ghost" onClick={() => void remove()}>
            Remove
          </button>
        )}
      </div>
      {error !== null && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

function ModelIdField({
  id,
  label,
  value,
  pattern,
  hint,
  description,
  allowEmpty = false,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  pattern: RegExp;
  hint: string;
  /** Always shown under the label, e.g. what an empty value means. */
  description?: string;
  allowEmpty?: boolean;
  onChange(next: string): void;
}) {
  const ok = modelIdOk(value, pattern, allowEmpty);
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      {description !== undefined && (
        <p className="muted small" id={`${id}-description`}>
          {description}
        </p>
      )}
      <input
        id={id}
        type="text"
        value={value}
        maxLength={MAX_MODEL_ID_LENGTH}
        aria-invalid={!ok}
        aria-describedby={[description === undefined ? null : `${id}-description`, ok ? null : `${id}-error`].filter((d) => d !== null).join(" ") || undefined}
        onChange={(event) => onChange(event.target.value.trim())}
      />
      {!ok && (
        <p className="notice" id={`${id}-error`}>
          {hint}
        </p>
      )}
    </div>
  );
}

function DeveloperSection({ guided, providerInfo }: Pick<SettingsProps, "guided"> & { providerInfo: ProviderInfo }) {
  // The radios and model ids read and write the stored choice, kept while unlicensed (DESIGN-TIERS 2.7).
  const { settings, storedExplainer: explainer, updateSettings, updateExplainer } = useApp();
  const { developer } = settings;
  const setDeveloper = (patch: Partial<DeveloperSettings>) => updateSettings({ developer: { ...developer, ...patch } });
  const setEnabled = (enabled: boolean) => {
    updateSettings({ developer: { ...developer, enabled } });
    // Leaving Developer mode hides the API-key and Ollama providers, so go back to the on-device one.
    if (!enabled && isDeveloperProvider(explainer.provider)) updateExplainer({ provider: "apple" });
  };
  const setProvider = (provider: ExplainerProvider) => updateExplainer({ provider });
  const providers: readonly ExplainerProvider[] = PROVIDERS;
  return (
    <Section id="developer" title="Developer mode">
      <Switch label="Developer mode" checked={developer.enabled} onChange={setEnabled} />
      {developer.enabled && (
        <div className="subsection">
          <Switch label="Show the plan expanded in fix sheets" checked={developer.showPlanExpanded} onChange={(showPlanExpanded) => setDeveloper({ showPlanExpanded })} />
          <fieldset>
            <legend>Provider</legend>
            {providers.map((provider) => (
              <label key={provider}>
                <input type="radio" name="provider" checked={explainer.provider === provider} onChange={() => setProvider(provider)} />
                {PROVIDER_NAMES[provider]}
              </label>
            ))}
          </fieldset>
          {explainer.provider === "chatgpt" && (
            <ModelIdField
              id="chatgpt-model"
              label="Model id"
              value={explainer.chatgptModel}
              pattern={CHATGPT_MODEL_PATTERN}
              allowEmpty
              description="Empty uses your account's default"
              hint={`Model ids use lowercase letters, digits, dots and dashes, at most ${MAX_MODEL_ID_LENGTH} characters.`}
              onChange={(chatgptModel) => updateExplainer({ chatgptModel })}
            />
          )}
          {explainer.provider === "claude" && (
            <>
              <KeychainKeyField />
              <ModelIdField
                id="claude-model"
                label="Model id"
                value={explainer.claudeModel}
                pattern={CLAUDE_MODEL}
                hint={`Model ids look like claude-opus-5 and are at most ${MAX_MODEL_ID_LENGTH} characters.`}
                onChange={(claudeModel) => updateExplainer({ claudeModel })}
              />
            </>
          )}
          {explainer.provider === "ollama" && (
            <>
              <ModelIdField
                id="ollama-model"
                label="Model name"
                value={explainer.ollamaModel}
                pattern={OLLAMA_MODEL}
                hint={`Model names use lowercase letters, digits, dots, colons and dashes, at most ${MAX_MODEL_ID_LENGTH} characters.`}
                onChange={(ollamaModel) => updateExplainer({ ollamaModel })}
              />
              <p className="muted small">Ollama must be running on this Mac at 127.0.0.1:11434.</p>
            </>
          )}
          <p className="muted small dev-ai-info">{claudeCodeLine(providerInfo.claudeCode)}</p>
          <p className="muted small dev-ai-info">{chatgptClientLine(providerInfo.chatgptClientId)}</p>
          {guided !== undefined && <GuidedDevBlock {...guided} />}
        </div>
      )}
    </Section>
  );
}

function AboutSection() {
  const { catalog, license, settings } = useApp();
  const rows: readonly [string, ReactNode][] = [
    ["Version", APP_VERSION],
    ["Core", CORE_VERSION],
    ["Website", "taloslabs.si"],
    ["Catalogue", catalog.version],
    ["Benchmark", catalog.cisEdition],
    ["Build date", __BUILD_DATE__],
    ["Licence", licenceLine(license)],
  ];
  return (
    <Section id="about" title="About">
      <Brand />
      <p className="muted small">Version {APP_VERSION}</p>
      <details className="settings-disclosure"><summary>Version and build details</summary><dl className="meta">
        {rows.map(([term, detail]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{detail}</dd>
          </div>
        ))}
      </dl></details>
      <details className="settings-disclosure"><summary>Privacy summary</summary><p className="muted small">{privacySentence(settings.explainer.provider)}</p></details>
      <ThirdPartyNotices />
    </Section>
  );
}

function licenceLine(license: LicenseState): ReactNode {
  if (license.status === "valid") {
    return (
      <span className="mono small">
        id {license.payload.lid} · tag {license.payload.tag}
      </span>
    );
  }
  return license.status === "invalid" ? "Invalid" : "None";
}

export function Settings({ capabilities, onPermission, fullDiskAccessFlow, onBuy, guided, providerInfo = NO_PROVIDER_INFO }: SettingsProps) {
  const { router } = useApp();
  const section = router.route.name === "settings" ? router.route.section : undefined;
  const [advancedOpen, setAdvancedOpen] = useState(section === "local-model");
  useEffect(() => {
    if (section === "software-security") { router.replace({ name: "software" }); return; }
    if (section === undefined) return;
    if (section === "local-model") setAdvancedOpen(true);
    const timer = requestAnimationFrame(() => {
      const target = document.getElementById(section);
      let parent = target?.parentElement;
      while (parent) { if (parent instanceof HTMLDetailsElement) parent.open = true; parent = parent.parentElement; }
      if (target instanceof HTMLDetailsElement) target.open = true;
      target?.scrollIntoView?.({ block: "center" }); target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(timer);
  }, [section]);
  // The six sections of DESIGN-SIMPLE section 5; the Watch section exists only when licensed.
  return (
    <div className="screen settings">
      <Section id="workspace" title="Your security workspace">
        <div className="setting-row"><span className="setting-text"><strong>AI, monitoring and incident review</strong><small>Manage daily protection beside your conversation.</small></span><button type="button" className="toolbar-button" onClick={() => openWorkspace(router, "review")}>Open workspace</button></div>
      </Section>
      <MovedAsideSection />
      <LicenceSection onBuy={onBuy} />
      <PrivacySection capabilities={capabilities} onPermission={onPermission} fullDiskAccessFlow={fullDiskAccessFlow} />
      <AboutSection />
      <Section id="advanced" title="Advanced">
        <details id="advanced-settings" className="settings-disclosure" open={advancedOpen} onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}><summary>Local AI and developer tools</summary>
          {advancedOpen && <><LocalModelSection /><DeveloperSection guided={guided} providerInfo={providerInfo} /></>}
        </details>
      </Section>
    </div>
  );
}
