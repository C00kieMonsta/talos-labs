import { invoke } from "@tauri-apps/api/core";
import { recordDemoCall, wait } from "./demo-shared";

/**
 * "Remove Talos from this Mac" (Settings, Privacy). Rust takes nothing from the webview: it stops
 * the watch, removes the login item, the Claude sign-in, the Keychain items and the app's own
 * folders, keeps a quarantine folder that holds anything, and answers a summary of closed words.
 */

export type RemovalItem = "login_item" | "claude_sign_in" | "keychain" | "app_data" | "caches" | "logs" | "webview_data";
export const REMOVAL_ITEMS: readonly RemovalItem[] = ["login_item", "claude_sign_in", "keychain", "app_data", "caches", "logs", "webview_data"];

export interface RemovalSummary {
  readonly removed: readonly RemovalItem[];
  readonly failed: readonly RemovalItem[];
  /** The folder of moved-aside files left in place, home shown as ~; null when nothing was moved aside. */
  readonly kept: string | null;
  readonly keptFiles: number;
}

export interface RemovalPort {
  /** Rejects "busy" while a fix runs; nothing is removed then. */
  remove(): Promise<RemovalSummary>;
  /** Ends the app, as the menu's Quit does. */
  quit(): Promise<void>;
}

function isItem(value: unknown): value is RemovalItem {
  return typeof value === "string" && (REMOVAL_ITEMS as readonly string[]).includes(value);
}

function items(value: unknown): readonly RemovalItem[] | null {
  return Array.isArray(value) && value.every(isItem) ? value : null;
}

/** The summary with every field checked, or null. */
export function toRemovalSummary(raw: unknown): RemovalSummary | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const removed = items(record.removed);
  const failed = items(record.failed);
  const kept = record.kept;
  const keptFiles = record.keptFiles;
  if (removed === null || failed === null) return null;
  if (kept !== null && typeof kept !== "string") return null;
  if (typeof keptFiles !== "number" || !Number.isInteger(keptFiles) || keptFiles < 0) return null;
  return { removed, failed, kept, keptFiles };
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Empties the window's own storage and makes later writes do nothing, so no setting comes back before Quit. */
export function forgetLocalState(store: Storage | null = storage()): void {
  if (store === null) return;
  try {
    store.clear();
    Object.defineProperty(Object.getPrototypeOf(store), "setItem", { value: () => undefined, configurable: true, writable: true });
  } catch {
    // Storage the page cannot reach holds nothing to forget.
  }
}

export interface TauriRemovalOptions {
  readonly invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  readonly forget?: () => void;
}

export class TauriRemoval implements RemovalPort {
  private readonly call: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  private readonly forget: () => void;

  constructor(options: TauriRemovalOptions = {}) {
    this.call = options.invoke ?? ((cmd, args) => invoke<unknown>(cmd, args));
    this.forget = options.forget ?? (() => forgetLocalState());
  }

  async remove(): Promise<RemovalSummary> {
    const raw = await this.call("remove_talos_data");
    // Rust has removed what it could by now, so the window's storage goes whatever the answer reads.
    this.forget();
    const summary = toRemovalSummary(raw);
    if (summary === null) throw new Error("command_failed");
    return summary;
  }

  async quit(): Promise<void> {
    await this.call("app_quit");
  }
}

/** The demo changes nothing: it records the two calls and answers the summary it was given. */
export class DemoRemoval implements RemovalPort {
  constructor(private readonly summary: RemovalSummary = DEMO_REMOVAL_SUMMARY) {}

  async remove(): Promise<RemovalSummary> {
    recordDemoCall({ kind: "remove_talos_data" });
    await wait(0);
    return this.summary;
  }

  async quit(): Promise<void> {
    recordDemoCall({ kind: "app_quit" });
  }
}

export const DEMO_REMOVAL_SUMMARY: RemovalSummary = {
  removed: ["login_item", "keychain", "app_data", "caches", "webview_data"],
  failed: [],
  kept: null,
  keptFiles: 0,
};
