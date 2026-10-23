import { useEffect, useId, useRef, useState } from "react";
import { useApp } from "../app/context";
import type { LocalModelId, LocalModelStatus } from "./port";
const ERRORS: Readonly<Record<string, string>> = { cancelled: "Download stopped. The incomplete file was discarded.", disk_full: "There isn't enough free space for this model and its download.", integrity_failed: "The model did not match its expected hash. It was not installed.", helper_unavailable: "The local runtime is missing from this app build.", download_failed: "I couldn't download the model. Check your connection and try again.", busy: "The local runtime is already working." };
export function LocalModelSection() {
  const { adapters, settings, updateExplainer, ai, gate } = useApp();
  const port = adapters.localModel;
  const [status, setStatus] = useState<LocalModelStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState<LocalModelId>("qwen_2b");
  const choiceId = useId();
  const mounted = useRef(true);
  const selected = settings.explainer.provider === "local" && status?.selectedModel === choice;
  useEffect(() => { mounted.current = true; void port.status().then((next) => { if (mounted.current) { setStatus(next); setChoice(next.selectedModel); } }, () => { if (mounted.current) setError("I couldn't read the local model's status."); }); return () => { mounted.current = false; }; }, [port]);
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
    try { const next = await port.install(choice); if (mounted.current) setStatus(next); }
    catch (reason) { if (mounted.current) { const code = typeof reason === "string" ? reason : reason instanceof Error ? reason.message : ""; setError(ERRORS[code] ?? "I couldn't set up the local model."); } }
    finally { if (mounted.current) setBusy(false); }
  }
  async function useModel() {
    if (busy || status?.busy === true) return;
    setBusy(true); setError(null);
    try { const next = await port.select(choice); if (mounted.current) { setStatus(next); updateExplainer({ provider: "local", aiEnabled: true }); void ai.probe(true); } }
    catch { if (mounted.current) setError("I couldn't select that model. Check that it is downloaded and verified."); }
    finally { if (mounted.current) setBusy(false); }
  }
  const working = busy || status?.busy === true;
  const model = status?.models.find((row) => row.id === choice);
  const downloadSize = choice === "qwen_4b" ? "2.74 GB" : "1.28 GB";
  const downloading = status?.activity === "download" || (busy && model?.ready !== true);
  return <details id="local-model"><summary>Downloaded local AI</summary>
    <p>Experimental: Qwen3.5 runs inside Talos on this Mac. It needs no Ollama installation or account. After the download, questions stay offline. The model cannot run commands or change detection results.</p>
    {status !== null && <div className="setting-row"><label className="setting-text" htmlFor={choiceId}>Local model size<small>2B uses less memory. 4B gave better answers in a small test and uses more memory. Both can misstate details.</small></label><select id={choiceId} value={choice} disabled={working} onChange={(event) => { setChoice(event.target.value as LocalModelId); setConfirm(false); setError(null); }}>{status.models.map((row) => <option key={row.id} value={row.id}>{row.name} ({(row.bytes / 1e9).toFixed(2)} GB)</option>)}</select></div>}
    {status === null ? <p role="status">Reading the local model's status.</p> : !status.runtimePresent ? <p>The local runtime is missing from this app build.</p> : model?.ready === true ? <div className="setting-row"><span className="setting-text"><strong>{model.name}</strong><small>{selected ? "Selected. The model process closes after each answer." : "Downloaded and verified."}</small></span><button type="button" className="toolbar-button" disabled={selected || working} onClick={() => void useModel()}>{selected ? "In use" : "Use local model"}</button></div> : working ? <p role="status">{downloading ? `Downloading and verifying the model. ${Math.min(100, Math.floor(status.downloadedBytes / (status.models.find((row) => row.id === status.installingModel)?.bytes ?? model?.bytes ?? status.modelBytes) * 100))}%` : "The local model is answering a question."}</p> : confirm ? <div role="group" aria-label="Confirm model download"><p>Download {downloadSize} from Hugging Face. Allow at least {choice === "qwen_4b" ? "3.3" : "1.8"} GB of free space. The pinned file and its SHA-256 must match before Talos uses it.</p><button type="button" className="toolbar-button" onClick={() => void install()}>Download {downloadSize}</button>{" "}<button type="button" className="toolbar-button" onClick={() => setConfirm(false)}>Cancel</button></div> : <button type="button" className="toolbar-button" onClick={() => setConfirm(true)}>Set up local model</button>}
    {working && downloading && <button type="button" className="toolbar-button" onClick={() => void port.cancel().catch(() => setError("I couldn't stop the download."))}>Stop download</button>}
    {error !== null && <p role="alert">{error}</p>}
    {status !== null && <p className="muted">{status.modelSource} Model answers still pass Talos's output checks. This small model can repeat or misstate details. Check its explanations against the check-up results.</p>}
  </details>;
}
