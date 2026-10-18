import { invoke } from "@tauri-apps/api/core";
import { parseStoredBrief } from "./brief-store";
import type { BriefStore, StoredBrief } from "./brief-store";

/**
 * last-brief.json over the Rust commands brief_load, brief_save and brief_clear. The trio is deferred
 * (docs/DESIGN-AI-PRESENCE.md "As built"): until it lands every invoke rejects, which reads as no file,
 * nothing saved and nothing cleared, and `persists` turns false so the daily paragraph is not asked for
 * a slot that cannot be kept.
 */
export class FileBriefStore implements BriefStore {
  private writable = true;

  /** False once a load or save was refused: the file cannot be kept on this build. */
  get persists(): boolean {
    return this.writable;
  }

  async load(): Promise<StoredBrief | null> {
    try {
      return parseStoredBrief(await invoke<unknown>("brief_load", {}));
    } catch {
      this.writable = false;
      return null;
    }
  }

  async save(brief: StoredBrief): Promise<void> {
    try {
      await invoke("brief_save", { brief });
    } catch {
      this.writable = false;
    }
  }

  async clear(): Promise<void> {
    try {
      await invoke("brief_clear", {});
    } catch {
      // Nothing to clear when the command is missing: the file was never written.
    }
  }
}
