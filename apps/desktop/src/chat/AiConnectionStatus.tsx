import { useEffect, useMemo, useRef, useState } from "react";
import type { ExplainerFailure } from "@talos/core";
import { useApp } from "../app/context";
import { MODEL_MARK_NAMES } from "../app/labels";
import { aiStatus } from "./ai-status";

const PROBE_TIMEOUT_MS = 10_000;
const PROBE_TIMEOUT_MESSAGE = "The AI connection check timed out. Change AI to choose another route.";

export function AiConnectionStatus({ failure = null, onRetry, management = false }: { failure?: ExplainerFailure | null; onRetry(): void; management?: boolean }) {
  const { ai, settings, adapters, router, updateExplainer, gate } = useApp();
  const { provider, aiEnabled } = settings.explainer;
  const status = aiStatus(provider, ai.availability, aiEnabled, failure);
  const cloudFailure = status.action === "retry" || ai.availability === "not_connected" || ai.availability === "needs_sign_in" || ai.availability === "limit_reached" || ai.availability === "plan_not_eligible" || ai.availability === "not_offered";
  const canUseLocalGuidance = gate.licensed && (provider === "chatgpt" || provider === "claude_plan") && cloudFailure;
  const probe = ai.probe;
  const owner = useMemo(() => ({ provider, aiEnabled, chatgptModel: settings.explainer.chatgptModel, claudeModel: settings.explainer.claudeModel, ollamaModel: settings.explainer.ollamaModel, licensed: gate.licensed, probe, failure }), [provider, aiEnabled, settings.explainer.chatgptModel, settings.explainer.claudeModel, settings.explainer.ollamaModel, gate.licensed, probe, failure]);
  const ownerRef = useRef(owner); ownerRef.current = owner;
  const mounted = useRef(false);
  const retryRef = useRef(onRetry); retryRef.current = onRetry;
  const [operation, setOperation] = useState<{ owner: typeof owner; checking: boolean; error: string | null } | null>(null);
  const currentOperation = operation?.owner === owner ? operation : null;
  const checking = currentOperation?.checking === true;
  const actionError = currentOperation?.error ?? null;
  const probeTimedOut = actionError === PROBE_TIMEOUT_MESSAGE;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!aiEnabled) return;
    void probe().catch(() => undefined);
    const focus = () => { void probe(true).catch(() => undefined); };
    window.addEventListener("focus", focus);
    const interval = ai.availability === "model_not_ready" || ai.availability === "apple_intelligence_not_enabled" ? setInterval(focus, 15_000) : null;
    return () => { window.removeEventListener("focus", focus); if (interval !== null) clearInterval(interval); };
  }, [probe, aiEnabled, ai.availability]);
  async function recover() {
    setOperation({ owner, checking: false, error: null });
    if (status.action === "connect") router.navigate({ name: "connect", returnTo: management ? { name: "home", panel: "ai" } : { name: "home" } });
    else if (status.action === "local") router.navigate({ name: "settings", section: "local-model" });
    else if (status.action === "enable") updateExplainer({ aiEnabled: true });
    else if (status.action === "apple") { try { await adapters.openSettingsPane("apple_intelligence"); } catch { if (mounted.current && ownerRef.current === owner) setOperation({ owner, checking: false, error: "Open System Settings, then Apple Intelligence." }); } }
    else if (status.action === "retry") {
      setOperation({ owner, checking: true, error: null });
      const isCurrent = () => mounted.current && ownerRef.current === owner;
      try {
        const result = await new Promise<{ timedOut: true } | { timedOut: false; availability: Awaited<ReturnType<typeof probe>> }>((resolve, reject) => {
          let settled = false;
          let timedOut = false;
          const recoverManualCheck = () => {
            if (timedOut && isCurrent()) setOperation((current) => current?.owner === owner ? { ...current, checking: false, error: null } : current);
          };
          const timer = setTimeout(() => { settled = true; timedOut = true; resolve({ timedOut: true }); }, PROBE_TIMEOUT_MS);
          void probe(true).then((availability) => {
            if (settled) { recoverManualCheck(); return; }
            settled = true; clearTimeout(timer); resolve({ timedOut: false, availability });
          }, (reason: unknown) => {
            if (settled) { recoverManualCheck(); return; }
            settled = true; clearTimeout(timer); reject(reason);
          });
        });
        if (isCurrent()) {
          if (result.timedOut) setOperation({ owner, checking: false, error: PROBE_TIMEOUT_MESSAGE });
          else if (result.availability === "available" && failure !== null) retryRef.current();
        }
      }
      catch { if (isCurrent()) setOperation({ owner, checking: false, error: "The AI connection could not be checked." }); }
      finally { if (isCurrent()) setOperation((current) => current?.owner === owner ? { ...current, checking: false } : current); }
    }
  }
  return <div className="ai-connection-status" data-ready={aiEnabled && ai.availability === "available" && failure === null}>
    <span className="ai-status-dot" aria-hidden="true" /><div>{!management && <strong>{MODEL_MARK_NAMES[provider]}</strong>}<span className="ai-status-text">{checking ? "Checking connection…" : status.text}</span>{actionError && <span role="alert">{actionError}</span>}</div>
    {status.action !== null && !(management && status.action === "enable") && <button type="button" className="toolbar-button" disabled={checking || probeTimedOut} onClick={() => void recover()}>{status.label}</button>}
    {canUseLocalGuidance && <div className="ai-local-recovery"><p className="muted small">Your check-up and Guide me still work. Review local AI in Settings.</p><button type="button" className="guided-link" onClick={() => router.navigate({ name: "settings", section: "local-model" })}>Review local AI</button></div>}
    {(management && status.action !== "connect" || gate.licensed && (status.action === "apple" || status.action === "local") || probeTimedOut) && <button type="button" className="guided-link" onClick={() => router.navigate({ name: "connect", returnTo: management ? { name: "home", panel: "ai" } : { name: "home" } })}>Change AI</button>}
  </div>;
}
