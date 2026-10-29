import type { ChatState } from "./state";
import { boundSecurityMemory, retireSecurityMemory } from "./memory-state";

/** The transcript kept across detours (Details, a finding, Settings, Step by step), keyed by the plan's reportId. */
export interface ChatStore {
  /** The state written for this report, or null when none or another report was written last. */
  read(reportId: string): ChatState | null;
  write(reportId: string, state: ChatState): void;
  /** Drops the entry: AI off, Disconnect and a fresh check-up start the next chat empty. */
  clear(): void;
  retireSecurityMemory(version: number): void;
}

/** One entry only: a new report replaces the old one, so a stale transcript is never restored and memory never grows. */
export function createChatStore(): ChatStore {
  let entry: { reportId: string; state: ChatState } | null = null;
  let memoryVersion: number | null = null;
  return {
    read: (reportId) => (entry !== null && entry.reportId === reportId ? entry.state : null),
    write: (reportId, state) => {
      const current = memoryVersion === null ? state : retireSecurityMemory(state, memoryVersion);
      entry = { reportId, state: boundSecurityMemory(current) };
    },
    clear: () => {
      entry = null;
    },
    retireSecurityMemory: version => {
      memoryVersion = version;
      if (entry !== null) entry = { ...entry, state: retireSecurityMemory(entry.state, version) };
    },
  };
}
