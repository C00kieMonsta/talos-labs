import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
export type FileScope = "downloads" | "applications" | "startup";
export type IncidentState = "detected" | "move_pending" | "moved_aside" | "restore_pending" | "restored" | "partial";
export interface FileIncident {
  readonly id: string; readonly original: string; readonly name: string; readonly sha256: string;
  readonly signature: string; readonly detectedAt: string; readonly engineVersion: string; readonly databaseAt: string;
  readonly scope: FileScope; readonly state: IncidentState; readonly actionError: string | null; readonly testFile: boolean;
  readonly processCheck?: ProcessReport | null;
}
export interface ProcessPreview { readonly planId: string; readonly matched: number; readonly unreadable: number; readonly limited: boolean }
export interface ProcessReport { readonly checkedAt: string; readonly matched: number; readonly noLongerRunning: number; readonly forced: number; readonly unverified: number; readonly remainingMatches: number; readonly unreadable: number; readonly limited: boolean; readonly complete: boolean }
export type FileScanTarget =
  | { readonly kind: "scope" }
  | { readonly kind: "monitored_folder" | "changed_files"; readonly relativeFolder: string | null };
export interface FileScan {
  readonly id: string; readonly scope: FileScope; readonly startedAt: string; readonly finishedAt: string;
  readonly status: "completed" | "partial" | "cancelled" | "failed"; readonly filesSeen: number; readonly filesScanned: number;
  readonly skipped: number; readonly detections: number; readonly limited: boolean; readonly engineVersion: string; readonly databaseAt: string;
  /** Absent on reports saved before incident-cap reporting was introduced. */
  readonly unretainedDetections?: number;
  /** Missing on legacy reports. A monitor folder is relative to Downloads, never a home path. */
  readonly target?: FileScanTarget | null;
}
export interface FileEngine { readonly installed: boolean; readonly version: string | null; readonly databasePresent: boolean; readonly databaseAt: string | null; readonly stale: boolean }
export interface FileMonitor { readonly enabled: boolean; readonly running: boolean; readonly coverageGap: boolean; readonly lastError: string | null; readonly folder?: string | null }
export interface FileProtection { readonly monitor: FileMonitor; readonly engine: FileEngine; readonly busy: boolean; readonly incidents: readonly FileIncident[]; readonly lastScan: FileScan | null; readonly lastUnretainedScan?: FileScan | null }
export interface ProtectionPort {
  status(): Promise<FileProtection>;
  watch(enabled: boolean): Promise<FileMonitor>;
  watchFolder(reset: boolean): Promise<FileMonitor>;
  subscribe(changed: () => void): () => void;
  scan(scope: FileScope): Promise<FileScan>;
  cancel(): Promise<void>;
  update(): Promise<FileEngine>;
  act(incident: string, restore: boolean): Promise<FileIncident>;
  reveal(incident: string): Promise<void>;
  processPreview(incident: string): Promise<ProcessPreview>;
  processStop(plan: string): Promise<ProcessReport>;
}
export const EMPTY_PROTECTION: FileProtection = { monitor: { enabled: false, running: false, coverageGap: false, lastError: null }, engine: { installed: false, version: null, databasePresent: false, databaseAt: null, stale: true }, busy: false, incidents: [], lastScan: null };
export class NativeProtection implements ProtectionPort {
  status() { return invoke<FileProtection>("protection_status"); }
  watch(enabled: boolean) { return this.changed(invoke<FileMonitor>("protection_watch", { enabled })); }
  watchFolder(reset: boolean) { return this.changed(invoke<FileMonitor>("protection_watch_folder", { reset })); }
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
  processPreview(incident: string) { return this.changed(invoke<ProcessPreview>("protection_process_preview", { incident })); }
  processStop(plan: string) { return this.changed(invoke<ProcessReport>("protection_process_stop", { plan })); }
}
/** Fixture-backed file checks. No local file or installed scanner is read in the browser. */
export class DemoProtection implements ProtectionPort {
  private value: FileProtection;
  private cancelled = false;
  private processPlan: string | null = null;
  private processPlanId: string | null = null;
  private processPreviewCount = 0;
  private readonly responseFailure: boolean;
  private readonly partialResponse: boolean;
  private readonly statusFailure: boolean;
  private unreadableReads = 0;
  private failedMove = false;
  private failedStop = false;
  private readonly listeners = new Set<() => void>();
  subscribe(changed: () => void) { this.listeners.add(changed); return () => { this.listeners.delete(changed); }; }
  private changed() { for (const changed of this.listeners) changed(); }
  async watch(enabled: boolean) { this.value = { ...this.value, monitor: { ...this.value.monitor, enabled, running: enabled, coverageGap: false, lastError: null } }; this.changed(); return this.value.monitor; }
  async watchFolder(reset: boolean) { if (this.value.monitor.enabled) throw new Error("monitor_enabled"); this.value = { ...this.value, monitor: { ...this.value.monitor, folder: reset ? null : "/Users/demo/Downloads/Selected folder" } }; this.changed(); return this.value.monitor; }
  constructor(fixture: string | null = null, monitorFixture: string | null = null) {
    this.partialResponse = fixture === "partial-response";
    this.statusFailure = fixture === "status-failure";
    this.responseFailure = fixture === "response-failure" || this.partialResponse;
    const stamp = new Date().toISOString();
    const enabled = monitorFixture === "running" || monitorFixture === "paused" || monitorFixture === "gap";
    this.value = { ...EMPTY_PROTECTION, monitor: { ...EMPTY_PROTECTION.monitor, enabled, running: monitorFixture === "running" || monitorFixture === "gap", coverageGap: monitorFixture === "gap" }, engine: { installed: fixture !== "missing", version: "1.5.4", databasePresent: fixture !== "missing", databaseAt: stamp, stale: fixture === "stale" }, incidents: fixture === "detected" || fixture === "saved-response" || this.responseFailure || this.statusFailure ? [{ id: "a".repeat(32), name: "test-download.txt", original: "/Users/demo/Downloads/test-download.txt", sha256: "b".repeat(64), signature: "Win.Test.EICAR_HDB-1", detectedAt: stamp, engineVersion: "1.5.4", databaseAt: stamp, scope: "downloads", state: "detected", actionError: null, testFile: true }] : [] };
    if (fixture === "saved-response") {
      const processCheck: ProcessReport = { checkedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(), matched: 2, noLongerRunning: 1, forced: 1, unverified: 1, remainingMatches: 1, unreadable: 0, limited: false, complete: false };
      this.value = { ...this.value, incidents: this.value.incidents.map(row => ({ ...row, processCheck })) };
    }
    if (fixture === "busy") {
      const savedAt = new Date(Date.now() - 86_400_000).toISOString();
      this.value = { ...this.value, busy: true, lastScan: { id: "c".repeat(32), scope: "downloads", target: { kind: "scope" }, startedAt: savedAt, finishedAt: savedAt, status: "completed", filesSeen: 3, filesScanned: 3, skipped: 0, detections: 0, limited: false, engineVersion: "1.5.4", databaseAt: savedAt } };
    }
    if (fixture === "incident-capacity" || fixture === "historical-capacity") {
      const overflow: FileScan = { id: "c".repeat(32), scope: "downloads", startedAt: stamp, finishedAt: stamp, status: "partial", filesSeen: 3, filesScanned: 3, skipped: 0, detections: 1, unretainedDetections: 1, limited: true, engineVersion: "1.5.4", databaseAt: stamp };
      this.value = { ...this.value, lastScan: overflow, lastUnretainedScan: overflow };
      if (fixture === "historical-capacity") this.value = { ...this.value, lastScan: { ...overflow, id: "e".repeat(32), scope: "startup", status: "completed", detections: 0, unretainedDetections: 0, limited: false } };
    }
    if (fixture === "monitor-folder" || fixture === "monitor-changes" || fixture === "monitor-long-folder" || fixture === "legacy-scan") {
      const focused = fixture === "monitor-changes";
      const target: FileScanTarget | undefined = fixture === "legacy-scan" ? undefined : {
        kind: focused ? "changed_files" : "monitored_folder",
        relativeFolder: fixture === "monitor-long-folder" ? `Selected folder/${"a".repeat(220)}` : "Selected folder",
      };
      this.value = { ...this.value, lastScan: {
        id: "f".repeat(32), scope: "downloads", startedAt: stamp, finishedAt: stamp,
        status: focused ? "partial" : "completed", filesSeen: 3, filesScanned: 3, skipped: 0,
        detections: 0, limited: focused, engineVersion: "1.5.4", databaseAt: stamp,
        ...(target === undefined ? {} : { target }),
      } };
    }
  }
  async status() { if (this.unreadableReads > 0) { this.unreadableReads--; throw new Error("storage_unavailable"); } return this.value; }
  async scan(scope: FileScope): Promise<FileScan> {
    this.cancelled = false;
    await new Promise((resolve) => setTimeout(resolve, 500));
    const stamp = new Date().toISOString();
    const scan: FileScan = { id: "c".repeat(32), scope, target: { kind: "scope" }, startedAt: stamp, finishedAt: stamp, status: this.cancelled ? "cancelled" : "completed", filesSeen: 3, filesScanned: this.cancelled ? 0 : 3, skipped: this.cancelled ? 3 : 0, detections: this.cancelled ? 0 : this.value.incidents.length, limited: false, engineVersion: "1.5.4", databaseAt: stamp };
    this.value = { ...this.value, lastScan: scan }; this.changed();
    return scan;
  }
  async cancel() { this.cancelled = true; }
  async update() { this.value = { ...this.value, engine: { ...this.value.engine, databasePresent: true, stale: false } }; return this.value.engine; }
  async act(id: string, restore: boolean) {
    const old = this.value.incidents.find((row) => row.id === id);
    if (old === undefined) throw new Error("invalid_incident");
    if (this.responseFailure && !restore && !this.failedMove) { this.failedMove = true; throw new Error("destination_exists"); }
    const next: FileIncident = { ...old, state: restore ? "restored" : "moved_aside" };
    this.value = { ...this.value, incidents: this.value.incidents.map((row) => row.id === id ? next : row) };
    if (this.statusFailure) this.unreadableReads = 1; else this.changed();
    return next;
  }
  async reveal() { /* The browser has no Finder. */ }
  async processPreview(incident: string) { this.processPlan = incident; this.processPlanId = this.responseFailure ? `${"d".repeat(31)}${++this.processPreviewCount}` : "d".repeat(32); return { planId: this.processPlanId, matched: 1, unreadable: 0, limited: false }; }
  async processStop(plan: string): Promise<ProcessReport> {
    if (plan !== (this.responseFailure ? this.processPlanId : "d".repeat(32)) || this.processPlan === null) throw new Error("process_plan_expired");
    if (this.responseFailure && !this.failedStop) {
      this.failedStop = true;
      if (this.partialResponse) {
        const partial: ProcessReport = { checkedAt: new Date().toISOString(), matched: 2, noLongerRunning: 1, forced: 1, unverified: 1, remainingMatches: 1, unreadable: 0, limited: false, complete: false };
        this.value = { ...this.value, incidents: this.value.incidents.map(row => row.id === this.processPlan ? { ...row, processCheck: partial } : row) };
      }
      this.processPlan = null; this.processPlanId = null; throw new Error("process_unavailable");
    }
    const report: ProcessReport = { checkedAt: new Date().toISOString(), matched: 1, noLongerRunning: 1, forced: 0, unverified: 0, remainingMatches: 0, unreadable: 0, limited: false, complete: true };
    this.value = { ...this.value, incidents: this.value.incidents.map((row) => row.id === this.processPlan ? { ...row, processCheck: report } : row) };
    this.processPlan = null; this.processPlanId = null; this.changed(); return report;
  }
}
