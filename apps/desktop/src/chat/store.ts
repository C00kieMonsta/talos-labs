import type { ChatState } from "./state";

/** The transcript kept across detours (Details, a finding, Settings, Step by step), keyed by the plan's reportId. */
export interface ChatStore {
  /** The state written for this report, or null when none or another report was written last. */
  read(reportId: string): ChatState | null;
  write(reportId: string, state: ChatState): void;
  /** Drops the entry: AI off, Disconnect and a fresh check-up start the next chat empty. */
  clear(): void;
}

/** One entry only: a new report replaces the old one, so a stale transcript is never restored and memory never grows. */
export function createChatStore(): ChatStore {
  let entry: { reportId: string; state: ChatState } | null = null;
  return {
    read: (reportId) => (entry !== null && entry.reportId === reportId ? entry.state : null),
    write: (reportId, state) => {
      entry = { reportId, state };
    },
    clear: () => {
      entry = null;
    },
  };
}
