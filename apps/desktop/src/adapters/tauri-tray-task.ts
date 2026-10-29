import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";

export type TrayTask = "search_security_history" | "check_email";

function parseTask(value: unknown): TrayTask | null {
  return value === "search_security_history" || value === "check_email" ? value : null;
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
