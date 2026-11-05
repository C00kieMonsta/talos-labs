import { invoke } from "@tauri-apps/api/core";
import { recordDemoCall } from "./demo-shared";
import { wait } from "./demo-shared";

/**
 * "Save as a file…" on the write-up card (docs/design/DESIGN-AGENT.md 2g). The text is the card's own authored
 * text; Rust opens macOS's save panel and answers a word. The webview never sees a path.
 */

export type WriteUpSaveOutcome = "saved" | "cancelled";
export const WRITEUP_SAVE_OUTCOMES: readonly WriteUpSaveOutcome[] = ["saved", "cancelled"];

export interface WriteUpPort {
  /** Resolves "saved" or "cancelled"; rejects on a write error or a refused text. */
  save(text: string): Promise<WriteUpSaveOutcome>;
}

export class TauriWriteUp implements WriteUpPort {
  async save(text: string): Promise<WriteUpSaveOutcome> {
    const word = await invoke<unknown>("writeup_save", { text });
    if (word !== "saved" && word !== "cancelled") throw new Error("command_failed");
    return word;
  }
}

/** The demo's dialog: scripted by writeup_save=saved|cancelled; the record carries the text's length only. */
export class DemoWriteUp implements WriteUpPort {
  constructor(private readonly outcome: WriteUpSaveOutcome = "saved") {}

  async save(text: string): Promise<WriteUpSaveOutcome> {
    recordDemoCall({ kind: "writeup_save", arg: text.length });
    await wait(0);
    return this.outcome;
  }
}
