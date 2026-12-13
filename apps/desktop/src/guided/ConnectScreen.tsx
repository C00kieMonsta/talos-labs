import { useEffect, useId, useState } from "react";
import { useApp } from "../app/context";
import { ICONS } from "../app/icons";
import { Icon } from "../components/Icon";
import { LicenceField } from "../components/LicenceField";
import type { ConnectOffered, ConnectProvider, ConnectStage } from "../scan/ai-connect";
import { useConnect } from "../scan/ai-connect";
import { useGuidedHero } from "./GuidedShell";
import { StepFrame } from "./StepFrame";
import { CONNECT, CONNECTING, CONNECT_FAILED, RESULT } from "./copy";

/** A row of the radiogroup: the two subscription providers and the no-account option. */
export type ConnectRow = ConnectProvider | "apple" | "local_admin";

const ROW_ORDER: readonly ConnectRow[] = ["local_admin", "chatgpt", "claude_plan", "apple"];
const ROW_ICONS = { chatgpt: ICONS.extensions, claude_plan: ICONS.extensions, apple: ICONS.mac, local_admin: ICONS.mac } as const;

interface RowState {
  readonly key: ConnectRow;
  readonly enabled: boolean;
  /** Offered in this build but in the full version the person does not hold (DESIGN-TIERS 1.7). */
  readonly locked: boolean;
}

/** ChatGPT and Claude are always listed (disabled when the build cannot offer them or, unlicensed, locked); On this Mac only when the Mac can run it. */
export function connectRows(offered: ConnectOffered, locked = false): readonly RowState[] {
  return ROW_ORDER.filter((key) => (key !== "apple" || offered.apple) && (key !== "local_admin" || offered.local_admin === true)).map((key) => {
    const held = (key === "chatgpt" || key === "claude_plan") && offered[key] && locked;
    return { key, enabled: offered[key] === true && !held, locked: held };
  });
}

/** The locked rows' note and billing line, naming only the providers this build offers; null with neither offered. */
export function lockedNote(offered: ConnectOffered): { note: string; billed: string } | null {
  if (offered.chatgpt && offered.claude_plan) return { note: CONNECT.freeNote.both, billed: CONNECT.billed.replace("{names}", "ChatGPT or Claude") };
  if (offered.chatgpt) return { note: CONNECT.freeNote.chatgpt, billed: CONNECT.billed.replace("{names}", "ChatGPT") };
  if (offered.claude_plan) return { note: CONNECT.freeNote.claude_plan, billed: CONNECT.billed.replace("{names}", "Claude") };
  return null;
}

/** The note under the locked rows, then "Unlock", which opens the licence field in place; a valid key makes the rows selectable at once. */
function LockedNote({ note, billed }: { note: string; billed: string }) {
  const { adapters } = useApp();
  const [open, setOpen] = useState(false);
  return (
    <div className="guided-connect-locked">
      <p className="guided-meta">{note}</p>
      <p className="guided-meta">{billed}</p>
      {open ? (
        <div className="licence">
          <LicenceField autoFocus onUnlocked={() => setOpen(false)} onBuy={() => void adapters.fixes.openBuyPage()} />
        </div>
      ) : (
        <button type="button" className="guided-link" onClick={() => setOpen(true)}>
          {RESULT.unlock}
        </button>
      )}
    </div>
  );
}

/** The spinner line under a connecting headline. */
function ConnectStatus({ text }: { text: string }) {
  return (
    <p className="guided-connect-status" role="status">
      <Icon icon={ICONS.spinner} className="spin" />
      <span>{text}</span>
    </p>
  );
}

function failedCopy(stage: Extract<ConnectStage, { kind: "failed" }>): { title: string; body: string } {
  switch (stage.outcome) {
    case "closed":
      return CONNECT_FAILED.closed;
    case "timeout":
      return CONNECT_FAILED.timeout;
    case "plan_not_eligible":
      return { title: CONNECT_FAILED.plan_not_eligible.title, body: CONNECT_FAILED.plan_not_eligible.body[stage.provider] };
    case "provider_unavailable":
      return { title: CONNECT_FAILED.provider_unavailable.title[stage.provider], body: CONNECT_FAILED.provider_unavailable.body };
    case "fetch_failed":
      return { title: CONNECTING.fetchFailedTitle, body: CONNECTING.fetchFailedBody };
  }
}

/**
 * The Connect screen (DESIGN-AI section 4): a radiogroup of the AIs the person may use, then the
 * connecting, done and failed screens. It lives in the guided shell without a progress line and
 * never counts as a step; the controller takes the person back where they came from.
 */
export function ConnectScreen() {
  const connect = useConnect();
  const { ensureOffered } = connect;
  useGuidedHero(false, true);
  useEffect(() => {
    ensureOffered();
  }, [ensureOffered]);
  const titleId = useId();
  const [localBusy, setLocalBusy] = useState(false);
  const [localFailed, setLocalFailed] = useState(false);
  async function connectLocal() {
    if (localBusy) return;
    setLocalBusy(true);
    setLocalFailed(false);
    try { setLocalFailed(!await connect.useLocalAdmin()); }
    catch { setLocalFailed(true); }
    finally { setLocalBusy(false); }
  }
  const [picked, setPicked] = useState<ConnectRow | null>(null);
  const { stage, offered } = connect;

  if (stage.kind === "fetching") {
    // Headline, sentence and the status line only (DESIGN-AI section 4): Cancel comes with the browser screen.
    return (
      <StepFrame progress={null} title={CONNECTING.fetchTitle} body={<p>{CONNECTING.fetchBody}</p>} className="guided-connect">
        <ConnectStatus text={CONNECTING.fetchStatus} />
      </StepFrame>
    );
  }
  if (stage.kind === "waiting") {
    return (
      <StepFrame progress={null} title={CONNECTING.opened[stage.provider]} body={<p>{CONNECTING.body}</p>} className="guided-connect" link={{ label: CONNECT.cancel, onClick: connect.cancel }}>
        <ConnectStatus text={CONNECTING.status} />
      </StepFrame>
    );
  }
  if (stage.kind === "done") {
    return <StepFrame progress={null} title={CONNECT.done[stage.provider]} done className="guided-connect" />;
  }
  if (stage.kind === "failed") {
    const copy = failedCopy(stage);
    const primary = stage.outcome === "plan_not_eligible" ? { label: CONNECT.chooseAnother, onClick: connect.chooseAnother } : { label: CONNECT.tryAgain, onClick: connect.tryAgain };
    return <StepFrame progress={null} title={copy.title} body={<p>{copy.body}</p>} className="guided-connect" primary={primary} link={{ label: CONNECT.notNow, onClick: connect.notNow }} />;
  }

  const rows = offered === null ? [] : connectRows(offered, connect.locked);
  const locked = offered !== null && connect.locked ? lockedNote(offered) : null;
  const firstEnabled = rows.find((row) => row.enabled)?.key ?? null;
  // Until start() answers the chosen row stays selected and the primary is disabled.
  const starting = stage.kind === "starting" ? stage.provider : null;
  // The default is the first row that can be connected; a pick survives only while that row stays enabled.
  const selected = starting ?? (picked !== null && rows.some((row) => row.key === picked && row.enabled) ? picked : firstEnabled);
  const primary =
    selected === null
      ? null
      : {
          label: CONNECT.primary[selected],
          disabled: starting !== null || localBusy,
          onClick: () => (selected === "apple" ? connect.useThisMac() : selected === "local_admin" ? void connectLocal() : connect.start(selected)),
        };
  return (
    <StepFrame progress={null} title={CONNECT.title} titleId={titleId} body={<p>{CONNECT.body}</p>} className="guided-connect" primary={primary} link={{ label: CONNECT.notNow, onClick: connect.notNow, disabled: starting !== null || localBusy }}>
      {offered === null ? (
        <ConnectStatus text={CONNECT.loading} />
      ) : (
        <>
          <div className="guided-choice" role="radiogroup" aria-labelledby={titleId}>
            {rows.map((row) => (
              <label key={row.key} className="guided-choice-row" aria-disabled={row.enabled ? undefined : "true"}>
                <input type="radio" name="ai-provider" value={row.key} checked={selected === row.key} disabled={!row.enabled || starting !== null || localBusy} onChange={() => setPicked(row.key)} />
                <Icon icon={ROW_ICONS[row.key]} size={20} className="guided-choice-icon" />
                <span className="guided-choice-text">{CONNECT.rows[row.key]}</span>
                <span className="guided-choice-plan">{row.locked && (row.key === "chatgpt" || row.key === "claude_plan") ? CONNECT.fullVersion[row.key] : row.enabled ? CONNECT.plans[row.key] : CONNECT.notAvailable}</span>
              </label>
            ))}
          </div>
          {locked !== null && <LockedNote note={locked.note} billed={locked.billed} />}
          <p className="guided-meta guided-connect-note">{CONNECT.disclaimer}</p>
          {(starting !== null || localBusy) && <ConnectStatus text={CONNECT.loading} />}
          {localFailed && <p className="guided-meta" role="alert">Open Local Admin and turn on its endpoint with a local model, then try again.</p>}
        </>
      )}
    </StepFrame>
  );
}
