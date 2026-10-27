import { useCallback, useEffect, useRef, useState } from "react";
import type { JournalPage, JournalPort, WatchPort } from "@talos/core";
import type { AdvisoryPort } from "../advisories/port";
import type { ProtectionPort } from "../protection/port";
import { subscribeJournal } from "../journal/record";

export const HISTORY_READ_TIMEOUT_MS = 5000;
export const MAX_HISTORY_PENDING_READS = 2;
const HISTORY_REFRESH_MS = 30_000;

interface ReadPool {
  readonly pending: Set<Promise<JournalPage>>;
  readonly listeners: Set<() => void>;
}

// A timed-out IPC read cannot be cancelled. Keep a bounded pool across unmounts as well as retries.
const readPools = new WeakMap<JournalPort, ReadPool>();

function poolFor(journal: JournalPort): ReadPool {
  let pool = readPools.get(journal);
  if (pool === undefined) {
    pool = { pending: new Set(), listeners: new Set() };
    readPools.set(journal, pool);
  }
  return pool;
}

interface HistoryState {
  readonly page: JournalPage | null;
  readonly loading: boolean;
  readonly error: boolean;
}

/** One active read and one queued refresh per view. At most two unresolved history reads per port. */
export function useSecurityHistory(journal: JournalPort, protection: ProtectionPort, advisories: AdvisoryPort, watch: WatchPort) {
  const [state, setState] = useState<HistoryState>({ page: null, loading: true, error: false });
  const refreshRef = useRef<() => void>(() => {});
  const refresh = useCallback(() => refreshRef.current(), []);

  useEffect(() => {
    let gone = false;
    let reading = false;
    let queued = false;
    let epoch = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pool = poolFor(journal);
    setState({ page: null, loading: true, error: false });

    const read = () => {
      if (gone) return;
      if (reading) { queued = true; return; }
      if (pool.pending.size >= MAX_HISTORY_PENDING_READS) {
        queued = true;
        setState(previous => ({ ...previous, loading: false, error: true }));
        return;
      }
      reading = true;
      const started = epoch;
      setState(previous => ({ ...previous, loading: true }));
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("history_timeout")), HISTORY_READ_TIMEOUT_MS);
      });
      const request = Promise.resolve().then(() => journal.read());
      pool.pending.add(request);
      const released = () => {
        pool.pending.delete(request);
        for (const listener of pool.listeners) listener();
      };
      void request.then(released, released);
      void Promise.race([request, deadline]).then(page => {
        if (!gone && started === epoch) setState({ page, loading: false, error: false });
      }, () => {
        if (!gone && started === epoch) setState(previous => ({ ...previous, loading: false, error: true }));
      }).finally(() => {
        clearTimeout(timer);
        reading = false;
        if (queued && !gone) { queued = false; read(); }
      });
    };
    const available = () => { if (!gone && !reading && queued) { queued = false; read(); } };
    pool.listeners.add(available);
    refreshRef.current = read;
    const stopJournal = subscribeJournal(change => {
      if (change.journal !== journal) return;
      // Do not let an earlier read put erased entries back on screen.
      ++epoch;
      if (change.cleared) setState({ page: null, loading: true, error: false });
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
      clearTimeout(timer);
      clearInterval(interval);
      stopJournal(); stopFiles(); stopSoftware(); stopWatch();
      pool.listeners.delete(available);
      window.removeEventListener("focus", focused);
      document.removeEventListener("visibilitychange", focused);
      refreshRef.current = () => {};
    };
  }, [journal, protection, advisories, watch]);

  return { ...state, refresh };
}
