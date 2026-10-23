import { useEffect, useRef, useState } from "react";
import { useApp } from "../app/context";
import type { LocalModelStatus } from "./port";
const ERRORS: Readonly<Record<string, string>> = { cancelled: "Download stopped. The incomplete file was discarded.", disk_full: "There isn't enough free space for this model and its download.", integrity_failed: "The model did not match its expected hash. It was not installed.", helper_unavailable: "The local runtime is missing from this app build.", download_failed: "I couldn't download the model. Check your connection and try again.", busy: "The local runtime is already working." };
export function LocalModelSection() {
  const { adapters, settings, updateExplainer, ai, gate } = useApp();
  const port = adapters.localModel;
  const [status, setStatus] = useState<LocalModelStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const selected = settings.explainer.provider === "local";
  useEffect(() => { mounted.current = true; void port.status().then((next) => { if (mounted.current) setStatus(next); }, () => { if (mounted.current) setError("I couldn't read the local model's status."); }); return () => { mounted.current = false; }; }, [port]);
  useEffect(() => {
    if (!busy && status?.busy !== true) return;
    let gone = false;
    const timer = setInterval(() => void port.status().then((next) => { if (!gone) setStatus(next); }).catch(() => undefined), 1000);
    return () => { gone = true; clearInterval(timer); };
  }, [busy, status?.busy, port]);
  useEffect(() => { if (selected && status?.ready === true) void ai.probe(true); }, [selected, status?.ready, ai.probe]);
  if (gate.watchLocked) return null;
  async function install() {
    if (busy || status?.busy === true) return;
    setConfirm(false); setBusy(true); setError(null);
    try { const next = await port.install(); if (mounted.current) setStatus(next); }
    catch (reason) { if (mounted.current) { const code = typeof reason === "string" ? reason : reason instanceof Error ? reason.message : ""; setError(ERRORS[code] ?? "I couldn't set up the local model."); } }
    finally { if (mounted.current) setBusy(false); }
  }
  const working = busy || status?.busy === true;
  return <details id="local-model"><summary>Downloaded local AI</summary>
    <p>Experimental: Qwen3.5 2B runs inside Talos on this Mac. It needs no Ollama installation or account. After the download, questions stay offline. The model cannot run commands or change detection results.</p>
    {status === null ? <p role="status">Reading the local model's status.</p> : !status.runtimePresent ? <p>The local runtime is missing from this app build.</p> : status.ready ? <div className="setting-row"><span className="setting-text"><strong>{status.modelName}</strong><small>{selected ? "Selected. The model process closes after each answer." : "Downloaded and verified."}</small></span><button type="button" className="toolbar-button" disabled={selected || working} onClick={() => updateExplainer({ provider: "local", aiEnabled: true })}>{selected ? "In use" : "Use local model"}</button></div> : working ? <p role="status">Downloading and verifying the model. {Math.min(100, Math.floor(status.downloadedBytes / status.modelBytes * 100))}%</p> : confirm ? <div role="group" aria-label="Confirm model download"><p>Download 1.28 GB from Hugging Face. Allow at least 1.8 GB of free space. The pinned file and its SHA-256 must match before Talos uses it.</p><button type="button" className="toolbar-button" onClick={() => void install()}>Download 1.28 GB</button>{" "}<button type="button" className="toolbar-button" onClick={() => setConfirm(false)}>Cancel</button></div> : <button type="button" className="toolbar-button" onClick={() => setConfirm(true)}>Set up local model</button>}
    {working && <button type="button" className="toolbar-button" onClick={() => void port.cancel().catch(() => setError("I couldn't stop the download."))}>Stop download</button>}
    {error !== null && <p role="alert">{error}</p>}
    {status !== null && <p className="muted">{status.modelSource} Model answers still pass Talos's output checks. This small model can repeat or misstate details. Check its explanations against the check-up results.</p>}
  </details>;
}
