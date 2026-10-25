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
  previewUpdates(product: Product): Promise<SoftwareUpdatePreview>;
  applyUpdates(plan: string, automatic: boolean): Promise<void>;
  updateSettings(disable?: boolean): Promise<SoftwareUpdateSettings>;
  researchStatus(): Promise<ResearchStatus>;
  configureResearch(settings: ResearchSettings): Promise<void>;
  research(): Promise<void>;
  openResearchSource(incident: number, index: number): Promise<void>;
  status(): Promise<AdvisoryStatus>;
  scan(choose?: boolean, forget?: boolean): Promise<void>;
  update(): Promise<void>;
  cancel(): Promise<void>;
  openSource(id: string): Promise<void>;
  subscribe(changed: () => void): () => void;
}
export class NativeAdvisories implements AdvisoryPort {
  previewUpdates(product: Product) { return invoke<SoftwareUpdatePreview>("software_update_preview", { product }); }
  applyUpdates(plan: string, automatic: boolean) { return this.changed(invoke<void>("software_update_apply", { plan, automatic })); }
  updateSettings(disable = false) { return invoke<SoftwareUpdateSettings>("software_updates_settings", { disable }); }
  researchStatus() { return invoke<ResearchStatus>("threat_watch_status"); }
  configureResearch(settings: ResearchSettings) { return this.changed(invoke<void>("threat_watch_configure", { settings })); }
  research() { return this.changed(invoke<void>("threat_watch_refresh")); }
  openResearchSource(incident: number, index: number) { return invoke<void>("threat_watch_source", { incident, index }); }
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
  private readonly manualNode: boolean;
  private failRevocation: boolean;
  private automaticUpdates: SoftwareUpdateSettings = { grants: [], lastAttempt: null, lastFinished: null, lastError: null };
  async updateSettings(disable = false) {
    if (disable) {
      if (this.failRevocation) { this.failRevocation = false; throw new Error("storage_unavailable"); }
      this.automaticUpdates = { ...this.automaticUpdates, grants: [] };
    }
    return this.automaticUpdates;
  }
  async previewUpdates(product: Product): Promise<SoftwareUpdatePreview> {
    const assets = [...new Map((this.value.report?.findings ?? []).filter((f) => f.asset.product === product).map((f) => [f.asset.path, f.asset])).values()];
    return { id: "demo-update-plan", product, items: assets.map((a, i) => ({ version: a.version, path: a.path, manager: this.manualNode ? "nvm" : product === "node" && i === 0 ? "Homebrew" : "App or project", target: !this.manualNode && product === "node" && i === 0 ? "22.99.0" : null, reason: !this.manualNode && product === "node" && i === 0 ? null : "update_not_supported" })) };
  }
  async applyUpdates(_plan: string, automatic: boolean) {
    if (automatic) this.automaticUpdates = { ...this.automaticUpdates, grants: [{ formula: { name: "node", prefix: "/demo/homebrew" }, major: 22, expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() }] };
    this.automaticUpdates = { ...this.automaticUpdates, lastFinished: new Date().toISOString() }; this.changed();
  }
  private researchValue: ResearchStatus = { settings: { enabled: false, provider: "chatgpt", followed: [] }, busy: false, lastAttempt: null, lastError: null, stale: true, report: null };
  async researchStatus() { return this.researchValue; }
  async configureResearch(settings: ResearchSettings) { this.researchValue = { ...this.researchValue, settings }; this.changed(); }
  async research() { const checkedAt = new Date().toISOString(); this.researchValue = { ...this.researchValue, stale: false, lastAttempt: checkedAt, lastError: null, report: demoResearchReport(checkedAt, this.researchValue.settings.provider) }; this.changed(); }
  async openResearchSource() { /* Preview never opens external sites. */ }
  private readonly listeners = new Set<() => void>();
  private value: AdvisoryStatus = { lastError: null, busy: false, reviewedAt: "2026-10-23T00:00:00Z", downloadedAt: null, stale: true, roots: [], report: null };
  constructor(fixture: string | null = null, researchFixture: string | null = null) {
    this.manualNode = fixture === "node-manual";
    this.failRevocation = fixture === "approval-failure";
    if (this.failRevocation) this.automaticUpdates = { ...this.automaticUpdates, grants: [{ formula: { name: "node", prefix: "/demo/homebrew" }, major: 22, expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() }] };
    if (researchFixture !== null && researchFixture !== "off") {
      const old = researchFixture === "stale" || researchFixture === "failed";
      const checkedAt = new Date(Date.now() - (old ? 7 : 0) * 86_400_000).toISOString();
      const noReport = researchFixture === "never-run" || researchFixture === "failed-empty";
      this.researchValue = { settings: { enabled: true, provider: "chatgpt", followed: [] }, busy: false, lastAttempt: researchFixture === "never-run" ? null : checkedAt, lastError: researchFixture === "failed" || researchFixture === "failed-empty" ? "research_provider_unavailable" : null, stale: old, report: noReport ? null : demoResearchReport(checkedAt, "chatgpt") };
      if (researchFixture === "invalid-time" || researchFixture === "future-time") {
        const invalidTime = researchFixture === "invalid-time" ? "saved-time-invalid" : new Date(Date.now() + 86_400_000).toISOString();
        this.researchValue = { ...this.researchValue, report: { ...demoResearchReport(checkedAt, "chatgpt"), checkedAt: invalidTime } };
      }
    }
    if (fixture === "node" || this.manualNode) {
      const stamp = new Date().toISOString();
      const versions = this.manualNode ? ["20.16.0", "20.19.2", "20.5.1", "22.11.0", "22.18.0", "22.19.0", "22.20.0", "22.21.0"] : ["22.11.0", "22.18.0"];
      const assets: SoftwareAsset[] = versions.map((version) => ({ product: "node", version, path: `/Users/demo/.nvm/versions/node/v${version}/include/node/node_version.h`, evidence: "Installed runtime metadata." }));
      const findings: SoftwareFinding[] = Array.from({ length: 13 }, (_, i) => ({ asset: assets[i % assets.length]!, observedAt: stamp, current: true, sha256: null, advisory: { id: `DEMO-NODE-${i}`, product: "node", title: `Node.js security advisory ${i + 1}`, severity: "high", affected: "<22.23.4", patched: ">=22.23.4", fixed: "", source: "https://nodejs.org/en/blog/vulnerability/", kind: "vulnerable_version" } }));
      this.value = { ...this.value, report: { checkedAt: stamp, assets, findings, gaps: [], unevaluated: 0 } };
    }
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

export interface SoftwareUpdatePreview {
  readonly id: string; readonly product: Product;
  readonly items: readonly { readonly version: string; readonly path: string; readonly manager: string; readonly target: string | null; readonly reason: string | null }[];
}
export interface SoftwareUpdateSettings {
  readonly grants: readonly { readonly formula: { readonly name: string; readonly prefix: string }; readonly major: number; readonly expiresAt: string }[];
  readonly lastAttempt: string | null; readonly lastFinished: string | null; readonly lastError: string | null;
}

export interface ResearchSettings { readonly enabled: boolean; readonly provider: "chatgpt" | "claude_plan"; readonly followed: readonly string[] }
export interface ResearchIncident {
  readonly title: string; readonly category: "vulnerability" | "active_exploitation" | "supply_chain" | "certificate" | "vendor_breach";
  readonly severity: "critical" | "high"; readonly products: readonly string[]; readonly publishedAt: string;
  readonly detail: string; readonly action: string; readonly sources: readonly string[];
}
export interface ResearchReport {
  readonly checkedAt: string; readonly provider: ResearchSettings["provider"];
  readonly inventory: { readonly products: readonly string[]; readonly gaps: readonly string[] };
  readonly researchedProducts: readonly string[];
  readonly localProducts: readonly (readonly string[])[]; readonly followedProducts: readonly (readonly string[])[];
  readonly assessment: { readonly summary: string; readonly coverage: string; readonly incidents: readonly ResearchIncident[] };
}
export interface ResearchStatus {
  readonly settings: ResearchSettings; readonly busy: boolean; readonly lastAttempt: string | null;
  readonly lastError: string | null; readonly stale: boolean; readonly report: ResearchReport | null;
}

function demoResearchReport(checkedAt: string, provider: ResearchSettings["provider"]): ResearchReport {
  return { checkedAt, provider, inventory: { products: ["ExamplePackage"], gaps: [] }, researchedProducts: ["ExamplePackage"], localProducts: [["ExamplePackage"]], followedProducts: [[]], assessment: { summary: "A recent package incident needs review.", coverage: "Browser preview data. No live research was performed.", incidents: [{ title: "ExamplePackage maintainer reports a malicious release", category: "supply_chain", severity: "critical", products: ["ExamplePackage"], publishedAt: checkedAt.slice(0, 10), detail: "The maintainer reports a malicious package release. This is preview data.", action: "Review the maintainer guidance before using the package.", sources: ["https://github.com/example/package/security/advisories"] }] } };
}
