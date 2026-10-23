import { invoke } from "@tauri-apps/api/core";
export type LocalModelId = "qwen_2b" | "qwen_4b";
export interface ModelChoice { readonly id: LocalModelId; readonly name: string; readonly bytes: number; readonly present: boolean; readonly ready: boolean }
export interface LocalModelStatus { readonly runtimePresent: boolean; readonly modelPresent: boolean; readonly ready: boolean; readonly busy: boolean; readonly downloadedBytes: number; readonly modelBytes: number; readonly modelName: string; readonly modelSource: string; readonly selectedModel: LocalModelId; readonly models: readonly ModelChoice[]; readonly activity: "download" | "answer" | "select" | null; readonly installingModel: LocalModelId | null }
export interface LocalModelPort { status(): Promise<LocalModelStatus>; install(model?: LocalModelId): Promise<LocalModelStatus>; select(model: LocalModelId): Promise<LocalModelStatus>; cancel(): Promise<void> }
export class NativeLocalModel implements LocalModelPort {
  status() { return invoke<LocalModelStatus>("local_status"); }
  install(model: LocalModelId = "qwen_2b") { return invoke<LocalModelStatus>("local_install", { model }); }
  select(model: LocalModelId) { return invoke<LocalModelStatus>("local_select", { model }); }
  cancel() { return invoke<void>("local_cancel", { id: "install" }); }
}
export class DemoLocalModel implements LocalModelPort {
  private value: LocalModelStatus = { runtimePresent: true, modelPresent: false, ready: false, busy: false, downloadedBytes: 0, modelBytes: 1_280_835_840, modelName: "Qwen3.5 2B · Q4_K_M", modelSource: "Qwen weights, quantized by Unsloth. Apache 2.0.", selectedModel: "qwen_2b", activity: null, installingModel: null, models: [{ id: "qwen_2b", name: "Qwen3.5 2B · Q4_K_M", bytes: 1_280_835_840, present: false, ready: false }, { id: "qwen_4b", name: "Qwen3.5 4B · Q4_K_M", bytes: 2_740_937_888, present: false, ready: false }] };
  async status() { return this.value; }
  async install(model: LocalModelId = "qwen_2b") { this.value = { ...this.value, models: this.value.models.map((row) => row.id === model ? { ...row, present: true, ready: true } : row), ...(model === this.value.selectedModel ? { modelPresent: true, ready: true } : {}) }; return this.value; }
  async select(model: LocalModelId) { const choice = this.value.models.find((row) => row.id === model && row.ready); if (choice === undefined) throw new Error("assets_unavailable"); this.value = { ...this.value, selectedModel: model, modelName: choice.name, modelBytes: choice.bytes, ready: true, modelPresent: true }; return this.value; }
  async cancel() { /* No model is fetched in the demo. */ }
}
