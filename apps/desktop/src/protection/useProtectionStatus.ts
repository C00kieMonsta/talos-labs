import { useCallback } from "react";
import type { ProtectionPort } from "./port";
import { usePooledStatus } from "../advisories/usePooledStatus";

function statusError(reason: unknown): string {
  const key = typeof reason === "string" ? reason : reason instanceof Error ? reason.message : "";
  if (key === "status_timeout") return "The file status request timed out.";
  if (key === "storage_invalid") return "I couldn't read the saved detection records. They need review before another check.";
  if (key === "storage_limit") return "The saved file records reached their size limit. The previous records were kept.";
  if (key === "incident_limit") return "The detection record limit was reached. The existing records need review.";
  return "I couldn't finish that. The result is unverified.";
}

/** Shared saved file state for all views of the same protection adapter. */
export function useProtectionStatus(port: ProtectionPort, active = true) {
  const readStatus = useCallback(() => port.status(), [port]);
  return usePooledStatus(port, "file-protection", readStatus, statusError, active);
}
