import { invoke } from "@tauri-apps/api/core";
export interface LocalModelStatus { readonly runtimePresent: boolean; readonly modelPresent: boolean; readonly ready: boolean; readonly busy: boolean; readonly downloadedBytes: number; readonly modelBytes: number; readonly modelName: string; readonly modelSource: string }
export interface LocalModelPort { status(): Promise<LocalModelStatus>; install(): Promise<LocalModelStatus>; cancel(): Promise<void> }
export class NativeLocalModel implements LocalModelPort {
  status() { return invoke<LocalModelStatus>("local_status"); }
  install() { return invoke<LocalModelStatus>("local_install"); }
  cancel() { return invoke<void>("local_cancel", { id: "install" }); }
}
export class DemoLocalModel implements LocalModelPort {
  private value: LocalModelStatus = { runtimePresent: true, modelPresent: false, ready: false, busy: false, downloadedBytes: 0, modelBytes: 1_280_835_840, modelName: "Qwen3.5 2B · Q4_K_M", modelSource: "Qwen weights, quantized by Unsloth. Apache 2.0." };
  async status() { return this.value; }
  async install() { this.value = { ...this.value, modelPresent: true, ready: true, downloadedBytes: this.value.modelBytes }; return this.value; }
  async cancel() { /* No model is fetched in the demo. */ }
}
