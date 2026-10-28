import type { AdvisoryPort } from "./port";
import { MAX_STATUS_READS_PER_CHANNEL, STATUS_READ_TIMEOUT_MS, usePooledStatus } from "./usePooledStatus";

export const ADVISORY_STATUS_READ_TIMEOUT_MS = STATUS_READ_TIMEOUT_MS;
export const MAX_ADVISORY_STATUS_READS = MAX_STATUS_READS_PER_CHANNEL;

/** Read saved advisory state with the shared per-port/channel request pool. */
export function useSavedStatus<T>(
  port: AdvisoryPort,
  channel: "software" | "research",
  readStatus: () => Promise<T>,
  formatError: (reason: unknown) => string,
) {
  return usePooledStatus(port, channel, readStatus, formatError);
}
