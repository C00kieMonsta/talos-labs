import { useApp } from "../app/context";
import type { FileMonitor } from "./port";
import { useProtectionStatus } from "./useProtectionStatus";

function monitorLine(monitor: FileMonitor | null, unavailable: boolean): string {
  if (unavailable) return "Status unavailable.";
  if (monitor === null) return "Reading status.";
  if (monitor.coverageGap) return "Missed some files.";
  if (monitor.lastError !== null) return "Needs attention.";
  if (!monitor.enabled) return "Off.";
  if (!monitor.running) return "Paused.";
  return "On.";
}

/** A monitoring state, never a malware verdict. Hidden while this paid watch feature is locked. */
export function FileCoverageStatus() {
  const { adapters, gate, router } = useApp();
  const { value, error } = useProtectionStatus(adapters.protection, !gate.watchLocked);
  const monitor: FileMonitor | null = value?.monitor ?? null;
  const unavailable = error !== null;
  if (gate.watchLocked) return null;
  return <section className="home-file-coverage" aria-label="Downloads monitoring">
    <span className="setting-text"><strong>Downloads monitoring</strong><small>{monitorLine(monitor, unavailable)}</small></span>
    <button type="button" className="guided-link" onClick={() => router.navigate({ name: "settings", section: "file-protection" })}>Review settings</button>
  </section>;
}
