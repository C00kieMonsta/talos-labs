import { useEffect, useState } from "react";
import type { ExplainerFailure } from "@talos/core";
import { useApp } from "../app/context";
import { MODEL_MARK_NAMES } from "../app/labels";
import { aiStatus } from "./ai-status";

export function AiConnectionStatus({ failure = null, onRetry }: { failure?: ExplainerFailure | null; onRetry(): void }) {
  const { ai, settings, adapters, router, updateExplainer, gate } = useApp();
  const { provider, aiEnabled } = settings.explainer;
  const status = aiStatus(provider, ai.availability, aiEnabled, failure);
  const [checking, setChecking] = useState(false); const [actionError, setActionError] = useState<string | null>(null);
  const probe = ai.probe;
  useEffect(() => {
    if (!aiEnabled) return;
    void probe().catch(() => undefined);
    const focus = () => { void probe(true).catch(() => undefined); };
    window.addEventListener("focus", focus);
    const interval = ai.availability === "model_not_ready" || ai.availability === "apple_intelligence_not_enabled" ? setInterval(focus, 15_000) : null;
    return () => { window.removeEventListener("focus", focus); if (interval !== null) clearInterval(interval); };
  }, [probe, aiEnabled, ai.availability]);
  async function recover() {
    setActionError(null);
    if (status.action === "connect") router.navigate({ name: "connect", returnTo: { name: "home" } });
    else if (status.action === "local") router.navigate({ name: "settings", section: "local-model" });
    else if (status.action === "enable") updateExplainer({ aiEnabled: true });
    else if (status.action === "apple") { try { await adapters.openSettingsPane("apple_intelligence"); } catch { setActionError("Open System Settings, then Apple Intelligence."); } }
    else if (status.action === "retry") {
      setChecking(true);
      try { if (await probe(true) === "available" && failure !== null) onRetry(); }
      catch { setActionError("The AI connection could not be checked."); }
      finally { setChecking(false); }
    }
  }
  return <div className="ai-connection-status" data-ready={aiEnabled && ai.availability === "available" && failure === null}>
    <span className="ai-status-dot" aria-hidden="true" /><div><strong>{MODEL_MARK_NAMES[provider]}</strong><span className="ai-status-text">{checking ? "Checking connection…" : status.text}</span>{actionError && <span role="alert">{actionError}</span>}</div>
    {status.action !== null && <button type="button" className="toolbar-button" disabled={checking} onClick={() => void recover()}>{status.label}</button>}
    {gate.licensed && (status.action === "apple" || status.action === "local") && <button type="button" className="guided-link" onClick={() => router.navigate({ name: "connect", returnTo: { name: "home" } })}>Change AI</button>}
  </div>;
}
