import { useEffect, useRef, useState } from "react";
import { useApp } from "../app/context";
import type { FileMonitor } from "./port";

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
  const [monitor, setMonitor] = useState<FileMonitor | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const sequence = useRef(0);
  useEffect(() => {
    if (gate.watchLocked) return;
    let gone = false;
    const refresh = () => {
      const request = ++sequence.current;
      void adapters.protection.status().then((status) => {
        if (gone || request !== sequence.current) return;
        setMonitor(status.monitor);
        setUnavailable(false);
      }, () => {
        if (gone || request !== sequence.current) return;
        setMonitor(null);
        setUnavailable(true);
      });
    };
    refresh();
    const stop = adapters.protection.subscribe(refresh);
    return () => { gone = true; ++sequence.current; stop(); };
  }, [adapters.protection, gate.watchLocked]);
  if (gate.watchLocked) return null;
  return <section className="home-file-coverage" aria-label="Downloads monitoring">
    <span className="setting-text"><strong>Downloads monitoring</strong><small>{monitorLine(monitor, unavailable)}</small></span>
    <button type="button" className="guided-link" onClick={() => router.navigate({ name: "settings", section: "file-protection" })}>Review settings</button>
  </section>;
}
