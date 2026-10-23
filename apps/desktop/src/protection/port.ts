import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
export type FileScope = "downloads" | "applications" | "startup";
export type IncidentState = "detected" | "move_pending" | "moved_aside" | "restore_pending" | "restored" | "partial";
export interface FileIncident {
  readonly id: string; readonly original: string; readonly name: string; readonly sha256: string;
  readonly signature: string; readonly detectedAt: string; readonly engineVersion: string; readonly databaseAt: string;
  readonly scope: FileScope; readonly state: IncidentState; readonly actionError: string | null; readonly testFile: boolean;
}
export interface FileScan {
  readonly id: string; readonly scope: FileScope; readonly startedAt: string; readonly finishedAt: string;
  readonly status: "completed" | "partial" | "cancelled" | "failed"; readonly filesSeen: number; readonly filesScanned: number;
  readonly skipped: number; readonly detections: number; readonly limited: boolean; readonly engineVersion: string; readonly databaseAt: string;
}
export interface FileEngine { readonly installed: boolean; readonly version: string | null; readonly databasePresent: boolean; readonly databaseAt: string | null; readonly stale: boolean }
export interface FileMonitor { readonly enabled: boolean; readonly running: boolean; readonly coverageGap: boolean; readonly lastError: string | null }
export interface FileProtection { readonly monitor: FileMonitor; readonly engine: FileEngine; readonly busy: boolean; readonly incidents: readonly FileIncident[]; readonly lastScan: FileScan | null }
export interface ProtectionPort {
  status(): Promise<FileProtection>;
  watch(enabled: boolean): Promise<FileMonitor>;
  subscribe(changed: () => void): () => void;
  scan(scope: FileScope): Promise<FileScan>;
  cancel(): Promise<void>;
  update(): Promise<FileEngine>;
  act(incident: string, restore: boolean): Promise<FileIncident>;
  reveal(incident: string): Promise<void>;
}
export const EMPTY_PROTECTION: FileProtection = { monitor: { enabled: false, running: false, coverageGap: false, lastError: null }, engine: { installed: false, version: null, databasePresent: false, databaseAt: null, stale: true }, busy: false, incidents: [], lastScan: null };
export class NativeProtection implements ProtectionPort {
  status() { return invoke<FileProtection>("protection_status"); }
  watch(enabled: boolean) { return this.changed(invoke<FileMonitor>("protection_watch", { enabled })); }
  private async changed<T>(result: Promise<T>): Promise<T> { try { return await result; } finally { window.dispatchEvent(new Event("talos:file-changed")); } }
  subscribe(changed: () => void) {
    let gone = false; let stop: (() => void) | undefined;
    void listen("protection:changed", () => { if (!gone) changed(); }).then((unlisten) => { if (gone) unlisten(); else stop = unlisten; }).catch(() => undefined);
    window.addEventListener("focus", changed); window.addEventListener("talos:file-changed", changed);
    return () => { gone = true; stop?.(); window.removeEventListener("focus", changed); window.removeEventListener("talos:file-changed", changed); };
  }
  scan(scope: FileScope) { return this.changed(invoke<FileScan>("protection_scan", { scope })); }
  cancel() { return invoke<void>("protection_cancel"); }
  update() { return this.changed(invoke<FileEngine>("protection_update")); }
  act(incident: string, restore: boolean) { return this.changed(invoke<FileIncident>("protection_action", { incident, restore })); }
  reveal(incident: string) { return invoke<void>("protection_reveal", { incident }); }
}
/** Fixture-backed file checks. No local file or installed scanner is read in the browser. */
export class DemoProtection implements ProtectionPort {
  private value: FileProtection;
  private cancelled = false;
  private readonly listeners = new Set<() => void>();
  subscribe(changed: () => void) { this.listeners.add(changed); return () => { this.listeners.delete(changed); }; }
  private changed() { for (const changed of this.listeners) changed(); }
  async watch(enabled: boolean) { this.value = { ...this.value, monitor: { enabled, running: enabled, coverageGap: false, lastError: null } }; this.changed(); return this.value.monitor; }
  constructor(fixture: string | null = null) {
    const stamp = new Date().toISOString();
    this.value = { ...EMPTY_PROTECTION, engine: { installed: fixture !== "missing", version: "1.5.4", databasePresent: fixture !== "missing", databaseAt: stamp, stale: fixture === "stale" }, incidents: fixture === "detected" ? [{ id: "a".repeat(32), name: "test-download.txt", original: "/Users/demo/Downloads/test-download.txt", sha256: "b".repeat(64), signature: "Win.Test.EICAR_HDB-1", detectedAt: stamp, engineVersion: "1.5.4", databaseAt: stamp, scope: "downloads", state: "detected", actionError: null, testFile: true }] : [] };
  }
  async status() { return this.value; }
  async scan(scope: FileScope): Promise<FileScan> {
    this.cancelled = false;
    await new Promise((resolve) => setTimeout(resolve, 500));
    const stamp = new Date().toISOString();
    const scan: FileScan = { id: "c".repeat(32), scope, startedAt: stamp, finishedAt: stamp, status: this.cancelled ? "cancelled" : "completed", filesSeen: 3, filesScanned: this.cancelled ? 0 : 3, skipped: this.cancelled ? 3 : 0, detections: this.cancelled ? 0 : this.value.incidents.length, limited: false, engineVersion: "1.5.4", databaseAt: stamp };
    this.value = { ...this.value, lastScan: scan }; this.changed();
    return scan;
  }
  async cancel() { this.cancelled = true; }
  async update() { this.value = { ...this.value, engine: { ...this.value.engine, databasePresent: true, stale: false } }; return this.value.engine; }
  async act(id: string, restore: boolean) {
    const old = this.value.incidents.find((row) => row.id === id);
    if (old === undefined) throw new Error("invalid_incident");
    const next: FileIncident = { ...old, state: restore ? "restored" : "moved_aside" };
    this.value = { ...this.value, incidents: this.value.incidents.map((row) => row.id === id ? next : row) };
    this.changed(); return next;
  }
  async reveal() { /* The browser has no Finder. */ }
}
