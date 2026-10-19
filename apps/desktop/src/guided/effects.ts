import { useEffect, useRef } from "react";
import type { ScanController } from "../scan/useScan";
import type { Core } from "./core";
import { landed, rebuilt } from "./landing";
import type { GuidedDeps } from "./state";
import { lastReport } from "../scan/machine";

/** Phase transitions driven by the scan machine; the chat reads its cards off the machine and the permission flow through the bridge. */
export function useGuidedEffects(core: Core, scan: ScanController, deps: GuidedDeps): void {
  const state = scan.scan;
  const lastSeen = useRef(lastReport(state));
  if (state.kind !== "collecting" && state.kind !== "evaluating" && state.kind !== "presenting") lastSeen.current = lastReport(state);

  // Scan-driven transitions.
  useEffect(() => {
    const phase = core.phase;
    if (!deps.settings.onboarded) {
      if (phase.kind !== "first_run") core.setPhase({ kind: "first_run" });
      return;
    }
    if (state.kind === "collecting" || state.kind === "evaluating" || state.kind === "presenting") {
      if (!core.inScan) {
        core.inScan = true;
        core.previousReport = lastSeen.current ?? deps.loadedReport?.() ?? null;
      }
      if (phase.kind !== "scanning") core.setPhase({ kind: "scanning" });
      return;
    }
    const wasScanning = core.inScan;
    core.inScan = false;
    if (state.kind === "failed") {
      if (state.error === "cancelled") {
        if (phase.kind !== "stopped" || phase.cancelled !== true) core.setPhase({ kind: "stopped", cancelled: true });
      } else if (phase.kind !== "failed" || phase.error !== state.error) core.setPhase({ kind: "failed", error: state.error });
      return;
    }
    if (state.kind === "idle") {
      // A first check-up cancelled during its reveal leaves the machine idle with nothing held.
      if (wasScanning && phase.kind === "scanning") core.setPhase({ kind: "stopped", cancelled: true });
      else if (phase.kind === "first_run") core.setPhase({ kind: "scanning" });
      return;
    }
    const report = state.report;
    const fresh = phase.kind === "scanning" || phase.kind === "first_run" || phase.kind === "stopped" || phase.kind === "failed" || core.plannedReport === null;
    if (fresh) landed(core, report);
    else if (report !== core.plannedReport) rebuilt(core, report);
  }, [core, state, deps.settings.onboarded]);
}
