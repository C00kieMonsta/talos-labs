import { SIGNAL_IDS, type SignalId } from "@talos/core";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";

export type TrayTask = "search_security_history" | "check_email"
  | { readonly kind: "review_files"; readonly incidentId: string | null }
  | { readonly kind: "review_signal"; readonly signalId: SignalId };

function parseTask(value: unknown): TrayTask | null {
  if (value === "search_security_history" || value === "check_email") return value;
  if (typeof value !== "object" || value === null || !("kind" in value)) return null;
  if (value.kind === "review_files") {
    const id = "incidentId" in value ? value.incidentId : null;
    return { kind: "review_files", incidentId: typeof id === "string" && /^[a-f0-9]{32}$/.test(id) ? id : null };
  }
  if (value.kind === "review_signal" && "signalId" in value && typeof value.signalId === "string" && (SIGNAL_IDS as readonly string[]).includes(value.signalId)) {
    return { kind: "review_signal", signalId: value.signalId as SignalId };
  }
  return null;
}

/** Pulls the native one-shot task after listening, so an early tray event remains recoverable. */
export class TauriTrayTaskAdapter {
  onTask(listener: (task: TrayTask) => void): () => void {
    if (!isTauri()) return () => undefined;

    let disposed = false;
    let unlisten: (() => void) | null = null;
    let draining = false;
    let wakeQueued = false;
    const drain = () => {
      if (disposed) return;
      if (draining) {
        wakeQueued = true;
        return;
      }
      draining = true;
      void (async () => {
        do {
          wakeQueued = false;
          while (!disposed) {
            let value: unknown;
            try {
              value = await invoke<unknown>("tray_task_take", {});
            } catch {
              break;
            }
            if (disposed) break;
            const task = parseTask(value);
            if (task === null) break;
            listener(task);
          }
        } while (!disposed && wakeQueued);
        draining = false;
        // A wake can arrive between the loop condition and clearing draining.
        if (!disposed && wakeQueued) drain();
      })().catch(() => {
        draining = false;
      });
    };

    void tauriListen("tray:task", drain)
      .then((stop) => {
        if (disposed) stop();
        else {
          unlisten = stop;
          drain();
        }
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      unlisten?.();
    };
  }
}
