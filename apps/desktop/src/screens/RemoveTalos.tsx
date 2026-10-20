import { useRef, useState } from "react";
import type { RemovalItem, RemovalSummary } from "../adapters/removal";
import { useApp } from "../app/context";
import { Sheet } from "../components/Sheet";

export const REMOVE_TALOS = {
  row: "Remove Talos from this Mac",
  rowHint: "Deletes what Talos keeps on this Mac. Then you drag the app to the Bin.",
  open: "Remove Talos…",
  title: "Remove Talos from this Mac?",
  doneTitle: "Removed from this Mac",
  body: "This deletes the log, your settings, the licence, your AI sign-ins and the watch's login item.",
  cancel: "Cancel",
  remove: "Remove",
  removing: "Removing…",
  removed: "Talos is removed.",
  drag: "Drag Talos Labs from Applications to the Bin.",
  quit: "Quit",
  busy: "A fix is still running. Try again when it ends.",
  failed: "The removal did not finish. Try again.",
} as const;

export const REMOVAL_LABELS: Readonly<Record<RemovalItem, string>> = {
  login_item: "the watch's login item",
  claude_sign_in: "the Claude sign-in",
  keychain: "the saved keys and sign-ins",
  app_data: "its folder in Application Support",
  caches: "its caches",
  logs: "its logs",
  webview_data: "the window's stored data",
};

/** "a", "a and b", "a, b and c". */
function listOf(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1] ?? ""}`;
}

/** The confirm sheet's note when the 024 fix moved files aside. */
export function movedAsideNote(count: number): string {
  return count === 1
    ? "Talos moved one start-up file aside. Removing Talos keeps it. The next screen shows where."
    : `Talos moved ${count} start-up files aside. Removing Talos keeps them. The next screen shows where.`;
}

/** The final line before the kept folder's path. */
export function keptLine(count: number): string {
  return count === 1 ? "The start-up file Talos moved aside is still in this folder:" : `The ${count} start-up files Talos moved aside are still in this folder:`;
}

/** "Talos is removed." or the same with the items that could not go. */
export function removedLine(failed: readonly RemovalItem[]): string {
  if (failed.length === 0) return REMOVE_TALOS.removed;
  return `Talos is removed, except for ${listOf(failed.map((item) => REMOVAL_LABELS[item]))}.`;
}

type Phase =
  | { readonly kind: "closed" }
  | { readonly kind: "confirm"; readonly movedAside: number; readonly error: string | null }
  | { readonly kind: "running"; readonly movedAside: number }
  | { readonly kind: "done"; readonly summary: RemovalSummary };

/**
 * The last row of Privacy: one confirm sheet with Cancel focused first, then a final sheet that
 * cannot be closed, only quit. The moved-aside count comes from the quarantine list, never a path.
 */
export function RemoveTalos() {
  const { adapters } = useApp();
  const [phase, setPhase] = useState<Phase>({ kind: "closed" });
  const opening = useRef(false);

  async function open() {
    if (opening.current) return;
    opening.current = true;
    let movedAside = 0;
    try {
      movedAside = (await adapters.fixes.listQuarantined?.())?.length ?? 0;
    } catch {
      movedAside = 0;
    } finally {
      opening.current = false;
    }
    setPhase({ kind: "confirm", movedAside, error: null });
  }

  async function remove(movedAside: number) {
    setPhase({ kind: "running", movedAside });
    try {
      const summary = await adapters.removal.remove();
      setPhase({ kind: "done", summary });
    } catch (error) {
      setPhase({ kind: "confirm", movedAside, error: error === "busy" ? REMOVE_TALOS.busy : REMOVE_TALOS.failed });
    }
  }

  const close = () => setPhase({ kind: "closed" });

  return (
    <>
      <div className="setting-row settings-remove">
        <span className="setting-text">
          <strong>{REMOVE_TALOS.row}</strong>
          <small>{REMOVE_TALOS.rowHint}</small>
        </span>
        <button type="button" className="toolbar-button" onClick={() => void open()}>
          {REMOVE_TALOS.open}
        </button>
      </div>
      {(phase.kind === "confirm" || phase.kind === "running") && (
        <Sheet
          title={REMOVE_TALOS.title}
          onClose={close}
          locked={phase.kind === "running"}
          className="settings-sheet remove-sheet"
          actions={
            <>
              <button type="button" className="button" onClick={close} disabled={phase.kind === "running"} data-autofocus="">
                {REMOVE_TALOS.cancel}
              </button>
              <button
                type="button"
                className="button button-danger"
                aria-disabled={phase.kind === "running"}
                onClick={() => {
                  if (phase.kind === "confirm") void remove(phase.movedAside);
                }}
              >
                {phase.kind === "running" ? REMOVE_TALOS.removing : REMOVE_TALOS.remove}
              </button>
            </>
          }
        >
          <p>{REMOVE_TALOS.body}</p>
          {phase.movedAside > 0 && <p>{movedAsideNote(phase.movedAside)}</p>}
          {phase.kind === "confirm" && phase.error !== null && <p role="alert">{phase.error}</p>}
        </Sheet>
      )}
      {phase.kind === "done" && (
        <Sheet
          title={REMOVE_TALOS.doneTitle}
          onClose={() => undefined}
          locked
          className="settings-sheet remove-sheet"
          actions={
            <button type="button" className="button button-primary" onClick={() => void adapters.removal.quit()} data-autofocus="">
              {REMOVE_TALOS.quit}
            </button>
          }
        >
          <p role="status">
            {removedLine(phase.summary.failed)} {REMOVE_TALOS.drag}
          </p>
          {phase.summary.kept !== null && (
            <>
              <p>{keptLine(phase.summary.keptFiles)}</p>
              <p>
                <code className="mono">{phase.summary.kept}</code>
              </p>
            </>
          )}
        </Sheet>
      )}
    </>
  );
}
