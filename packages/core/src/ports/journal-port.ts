import type { JournalPage, ScopeDocument, WebviewJournalEvent } from "../journal/types";

/**
 * The journal port (docs/design/DESIGN-JOURNAL.md sections 4, 6 and 7). Rust owns `journal.jsonl` and
 * stamps `v` and `at`, so no appended event carries either; the webview may append three kinds
 * only. `read` answers typed entries and never raw file text; `export` hands Rust the scope
 * document core built and gets back an outcome and a byte count, never the path.
 */

export interface JournalExportAck {
  readonly outcome: "saved" | "cancelled";
  readonly bytes: number;
}

export interface JournalPort {
  /** Rejects with `invalid_input` on any unknown field or Rust-only kind, `busy` past the rate window. */
  append(event: WebviewJournalEvent): Promise<void>;
  /** The whole file, at most 2 000 lines; the scope needs the oldest line for its window. */
  read(): Promise<JournalPage>;
  /** Opens macOS's own save panel; `cancelled` carries `bytes: 0`; a write error rejects with `command_failed`. */
  export(scope: ScopeDocument): Promise<JournalExportAck>;
  /** Leaves one `journal_cleared` line. */
  clear(): Promise<void>;
}
