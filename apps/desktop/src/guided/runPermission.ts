import type { Core } from "./core";
import { writeContinue } from "./continue";

/** "Show me where": the continue note goes first, because System Settings may relaunch the app on its own. */
export function startPermission(open: () => void): void {
  writeContinue({ kind: "home" });
  open();
}

/** "Quit and reopen": the chat opens on the relaunch and the line reads granted. */
export function reopenForPermission(core: Core): void {
  writeContinue({ kind: "home" });
  void core.deps.restart();
}
