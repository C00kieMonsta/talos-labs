import { useCallback, useEffect, useRef, useState } from "react";
import type { AdvisoryPort, AdvisoryStatus } from "./port";

const ERRORS: Readonly<Record<string, string>> = {
  update_failed: "The advisory download failed. The previous data and findings are kept.",
  source_invalid: "An advisory source returned invalid data. The previous data and findings are kept.",
  source_limit: "An advisory source exceeded the supported limit. The previous data and findings are kept.",
  source_rate_limited: "The advisory service is limiting or refusing requests. Try later. The previous data and findings are kept.",
  storage_invalid: "The saved software security records could not be read. Check coverage before relying on this result.",
  storage_unavailable: "The software security records could not be read or saved.",
  scope_unavailable: "That folder is unavailable. Choose a project or Python environment folder.",
  scope_limit: "Eight project folders are already selected. Forget them before choosing more.",
  busy: "A software check or advisory update is already running.",
  cancelled: "Stopped. The previous software check is kept.",
  status_timeout: "Saved software status could not be read in time. Reopen the software review to check again.",
};
export function advisoryError(reason: unknown) {
  const key = typeof reason === "string" ? reason : reason instanceof Error ? reason.message : "";
  for (const [prefix, label] of [["node_", "Node.js"], ["php_", "PHP"], ["litellm_", "LiteLLM"]]) {
    if (key.startsWith(prefix)) return `${ERRORS[key.slice(prefix.length)] ?? "The advisory source could not be checked. The previous data is kept."} Source: ${label}.`;
  }
  return ERRORS[key] ?? "The software security check could not finish. Its result is unverified.";
}
export function useAdvisories(port: AdvisoryPort) {
  const [value, setValue] = useState<AdvisoryStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => reject("status_timeout"), 5000); });
      const next = await Promise.race([port.status(), deadline]);
      if (request === sequence.current) { setValue(next); setError(null); }
    }
    catch (reason) { if (request === sequence.current) setError(advisoryError(reason)); }
    finally { clearTimeout(timer); }
  }, [port]);
  useEffect(() => { void refresh(); const stop = port.subscribe(() => { void refresh(); }); return () => { ++sequence.current; stop(); }; }, [port, refresh]);
  return { value, error, refresh };
}
