import { useCallback, useEffect, useRef, useState } from "react";
import type { JournalPage, JournalPort, WatchPort } from "@talos/core";
import type { AdvisoryPort } from "../advisories/port";
import type { ProtectionPort } from "../protection/port";
import { subscribeJournal } from "../journal/record";
import { MAX_STATUS_READS_PER_CHANNEL, STATUS_READ_TIMEOUT_MS, readPooledStatus, statusReadPool } from "../advisories/status-read-pool";

export const HISTORY_READ_TIMEOUT_MS = STATUS_READ_TIMEOUT_MS;
export const MAX_HISTORY_PENDING_READS = MAX_STATUS_READS_PER_CHANNEL;
const HISTORY_REFRESH_MS = 30_000;

interface HistoryState {
  readonly journal: JournalPort;
  readonly page: JournalPage | null;
  readonly loading: boolean;
  readonly error: boolean;
}

/** One active read and one queued refresh per view. At most two unresolved history reads per port. */
export function useSecurityHistory(journal: JournalPort, protection: ProtectionPort, advisories: AdvisoryPort, watch: WatchPort) {
  const [state, setState] = useState<HistoryState>({ journal, page: null, loading: true, error: false });
  const refreshRef = useRef<() => void>(() => {});
  const refresh = useCallback(() => refreshRef.current(), []);

  useEffect(() => {
    let gone = false;
    let reading = false;
    let queued = false;
    let retryWhenAvailable = false;
    let epoch = 0;
    const pool = statusReadPool(journal, "security-history");
    setState({ journal, page: null, loading: true, error: false });

    const read = () => {
      if (gone) return;
      if (reading) { queued = true; return; }
      retryWhenAvailable = false;
      reading = true;
      const started = epoch;
      setState(previous => ({ journal, page: previous.journal === journal ? previous.page : null, loading: true, error: previous.journal === journal ? previous.error : false }));
      void readPooledStatus(journal, "security-history", () => {
        if (gone) throw new Error("history_view_closed");
        return journal.read();
      }).then(page => {
        if (!gone && started === epoch) {
          if (page === null && pool.pending.size >= MAX_HISTORY_PENDING_READS) retryWhenAvailable = true;
          setState(previous => ({ journal, page: page ?? (previous.journal === journal ? previous.page : null), loading: false, error: page === null }));
        }
      }).finally(() => {
        reading = false;
        if (queued && !gone) { queued = false; read(); }
      });
    };
    const available = () => {
      if (!gone && !reading && retryWhenAvailable && pool.pending.size < MAX_HISTORY_PENDING_READS) read();
    };
    pool.listeners.add(available);
    refreshRef.current = read;
    const stopJournal = subscribeJournal(change => {
      if (change.journal !== journal) return;
      // Do not let an earlier read put erased entries back on screen.
      ++epoch;
      if (change.cleared) setState({ journal, page: null, loading: true, error: false });
      read();
    });
    const changed = () => { ++epoch; read(); };
    const stopFiles = protection.subscribe(changed);
    const stopSoftware = advisories.subscribe(changed);
    const stopWatch = watch.onState(changed);
    const focused = () => { if (!document.hidden) read(); };
    window.addEventListener("focus", focused);
    document.addEventListener("visibilitychange", focused);
    const interval = setInterval(focused, HISTORY_REFRESH_MS);
    read();
    return () => {
      gone = true;
      ++epoch;
      clearInterval(interval);
      stopJournal(); stopFiles(); stopSoftware(); stopWatch();
      pool.listeners.delete(available);
      window.removeEventListener("focus", focused);
      document.removeEventListener("visibilitychange", focused);
      if (refreshRef.current === read) refreshRef.current = () => {};
    };
  }, [journal, protection, advisories, watch]);

  const current = state.journal === journal ? state : { journal, page: null, loading: true, error: false };
  return { page: current.page, loading: current.loading, error: current.error, refresh };
}
