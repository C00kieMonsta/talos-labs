import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export type Product = "node" | "php" | "litellm";
export interface SoftwareAsset { readonly product: Product; readonly version: string; readonly path: string; readonly evidence: string }
export interface SoftwareAdvisory {
  readonly id: string; readonly product: Product; readonly title: string; readonly severity: string;
  readonly affected: string; readonly patched: string; readonly fixed: string; readonly source: string;
  readonly kind: "vulnerable_version" | "malicious_release" | "malicious_artifact";
}
export interface SoftwareFinding {
  readonly advisory: SoftwareAdvisory; readonly asset: SoftwareAsset; readonly observedAt: string;
  readonly current: boolean; readonly sha256: string | null;
}
export interface SoftwareReport {
  readonly checkedAt: string; readonly assets: readonly SoftwareAsset[]; readonly findings: readonly SoftwareFinding[];
  readonly gaps: readonly string[]; readonly unevaluated: number;
}
export interface AdvisoryStatus {
  readonly lastError: string | null;
  readonly busy: boolean; readonly reviewedAt: string; readonly downloadedAt: string | null; readonly stale: boolean;
  readonly roots: readonly string[]; readonly report: SoftwareReport | null;
}
export interface AdvisoryPort {
  status(): Promise<AdvisoryStatus>;
  scan(choose?: boolean, forget?: boolean): Promise<void>;
  update(): Promise<void>;
  cancel(): Promise<void>;
  openSource(id: string): Promise<void>;
  subscribe(changed: () => void): () => void;
}
export class NativeAdvisories implements AdvisoryPort {
  status() { return invoke<AdvisoryStatus>("advisory_status"); }
  private async changed(action: Promise<void>) { try { await action; } finally { window.dispatchEvent(new Event("talos:advisories-changed")); } }
  scan(choose = false, forget = false) { return this.changed(invoke<void>("advisory_scan", { choose, forget })); }
  update() { return this.changed(invoke<void>("advisory_update")); }
  cancel() { return invoke<void>("advisory_cancel"); }
  openSource(id: string) { return invoke<void>("advisory_open_source", { id }); }
  subscribe(changed: () => void) {
    let gone = false; let stop: (() => void) | undefined;
    void listen("advisories:changed", () => { if (!gone) changed(); }).then((unlisten) => { if (gone) unlisten(); else stop = unlisten; }).catch(() => undefined);
    window.addEventListener("focus", changed); window.addEventListener("talos:advisories-changed", changed);
    return () => { gone = true; stop?.(); window.removeEventListener("focus", changed); window.removeEventListener("talos:advisories-changed", changed); };
  }
}

export class DemoAdvisories implements AdvisoryPort {
  private readonly listeners = new Set<() => void>();
  private value: AdvisoryStatus = { lastError: null, busy: false, reviewedAt: "2026-10-23T00:00:00Z", downloadedAt: null, stale: true, roots: [], report: null };
  constructor(fixture: string | null = null) {
    if (fixture === "affected" || fixture === "partial") {
      const stamp = new Date().toISOString();
      const asset: SoftwareAsset = { product: "litellm", version: "1.107.0", path: "/Users/demo/project/.venv/lib/python3.14/site-packages/litellm-1.107.0.dist-info/METADATA", evidence: "Installed Python distribution metadata. Python was not started." };
      this.value = { ...this.value, roots: ["/Users/demo/project"], report: { checkedAt: stamp, assets: [asset], gaps: fixture === "partial" ? ["A selected project or environment folder is no longer available."] : [], unevaluated: 0, findings: [{ asset, observedAt: stamp, current: fixture !== "partial", sha256: null, advisory: { id: "TALOS-LITELLM-2026-10-21", product: "litellm", title: "LiteLLM release associated with malicious wheels", severity: "critical", affected: "=1.107.0", patched: "", fixed: "", source: "https://github.com/BerriAI/litellm/issues/47826", kind: "malicious_release" } }] } };
    }
  }
  private changed() { for (const listener of this.listeners) listener(); }
  async status() { return this.value; }
  async scan(choose = false, forget = false) {
    this.value = { ...this.value, roots: forget ? [] : choose ? ["/Users/demo/project"] : this.value.roots,
      report: (forget ? null : this.value.report) ?? { checkedAt: new Date().toISOString(), assets: [], findings: [], gaps: [], unevaluated: 0 } };
    this.changed();
  }
  async update() { await this.scan(); this.value = { ...this.value, stale: false, downloadedAt: new Date().toISOString() }; this.changed(); }
  async cancel() { /* Browser fixture has no native worker. */ }
  async openSource() { /* Browser fixture never opens an external site. */ }
  subscribe(changed: () => void) { this.listeners.add(changed); return () => { this.listeners.delete(changed); }; }
}
