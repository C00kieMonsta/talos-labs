import { useCallback, useEffect, useRef, useState } from "react";

export const STATUS_READ_TIMEOUT_MS = 5000;
export const MAX_STATUS_READS_PER_CHANNEL = 2;

interface SubscribablePort {
  subscribe(listener: () => void): () => void;
}

interface ReadPool {
  readonly pending: Set<Promise<unknown>>;
  readonly listeners: Set<() => void>;
  cursor: number;
}

const pools = new WeakMap<object, Map<string, ReadPool>>();

function poolFor(port: object, channel: string): ReadPool {
  let channels = pools.get(port);
  if (channels === undefined) {
    channels = new Map();
    pools.set(port, channels);
  }
  let pool = channels.get(channel);
  if (pool === undefined) {
    pool = { pending: new Set(), listeners: new Set(), cursor: 0 };
    channels.set(channel, pool);
  }
  return pool;
}

interface SavedState<T> {
  readonly port: object;
  readonly channel: string;
  readonly value: T | null;
  readonly error: string | null;
}

/** Read saved state with a per-port/channel cap and one coalesced refresh per view. */
export function usePooledStatus<T>(
  port: SubscribablePort,
  channel: string,
  readStatus: () => Promise<T>,
  formatError: (reason: unknown) => string,
  active = true,
) {
  const [saved, setSaved] = useState<SavedState<T>>({ port, channel, value: null, error: null });
  const readRef = useRef(readStatus);
  readRef.current = readStatus;
  const errorRef = useRef(formatError);
  errorRef.current = formatError;
  const refreshRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const acceptRef = useRef<(value: T | null | ((previous: T | null) => T | null)) => void>(() => {});
  const refresh = useCallback(() => refreshRef.current(), []);
  const accept = useCallback((value: T | null | ((previous: T | null) => T | null)) => acceptRef.current(value), []);

  useEffect(() => {
    if (!active) {
      refreshRef.current = () => Promise.resolve();
      acceptRef.current = () => {};
      return;
    }
    let gone = false;
    let queued = false;
    let revision = 0;
    let running: Promise<void> | null = null;
    let waitTimer: ReturnType<typeof setTimeout> | undefined;
    let wakeWaiting: (() => void) | undefined;
    let cancelRequestWait: (() => void) | undefined;
    let waitExpired = false;
    const pool = poolFor(port, channel);
    const read = readRef.current;
    const remember = (next: T | null | ((previous: T | null) => T | null)) => {
      ++revision;
      setSaved(previous => {
        const current = previous.port === port && previous.channel === channel ? previous.value : null;
        return { port, channel, value: typeof next === "function" ? (next as (previous: T | null) => T | null)(current) : next, error: null };
      });
    };
    acceptRef.current = remember;

    const notifyAvailable = () => {
      const listeners = [...pool.listeners];
      if (listeners.length === 0) return;
      const start = pool.cursor % listeners.length;
      pool.cursor = (start + 1) % listeners.length;
      for (let index = 0; index < listeners.length; index += 1) listeners[(start + index) % listeners.length]!();
    };

    const drain = async () => {
      while (queued && !gone) {
        if (pool.pending.size >= MAX_STATUS_READS_PER_CHANNEL) {
          await new Promise<void>(resolve => {
            wakeWaiting = () => {
              clearTimeout(waitTimer);
              waitTimer = undefined;
              wakeWaiting = undefined;
              resolve();
            };
            if (waitTimer === undefined) {
              waitTimer = setTimeout(() => {
                waitTimer = undefined;
                wakeWaiting = undefined;
              if (!gone && queued) {
                waitExpired = true;
                setSaved(previous => ({ port, channel, value: previous.port === port && previous.channel === channel ? previous.value : null, error: errorRef.current("status_timeout") }));
              }
                resolve();
              }, STATUS_READ_TIMEOUT_MS);
            }
          });
          if (gone) return;
          if (waitExpired) return;
          if (pool.pending.size >= MAX_STATUS_READS_PER_CHANNEL) continue;
        }

        clearTimeout(waitTimer);
        waitTimer = undefined;
        wakeWaiting = undefined;
        queued = false;
        const started = revision;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const request = Promise.resolve().then(() => {
          if (gone) throw "cancelled";
          return read();
        });
        pool.pending.add(request);
        const released = () => {
          pool.pending.delete(request);
          notifyAvailable();
        };
        void request.then(released, released);
        const deadline = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject("status_timeout"), STATUS_READ_TIMEOUT_MS);
        });
        const abandoned = new Promise<never>((_, reject) => { cancelRequestWait = () => reject("cancelled"); });
        try {
          const next = await Promise.race([request, deadline, abandoned]);
          if (gone) return;
          if (!gone && started === revision && !queued) setSaved({ port, channel, value: next, error: null });
        } catch (reason) {
          if (!gone && started === revision && !queued) {
            setSaved(previous => ({ port, channel, value: previous.port === port && previous.channel === channel ? previous.value : null, error: errorRef.current(reason) }));
          }
        } finally {
          clearTimeout(timer);
          cancelRequestWait = undefined;
        }
      }
    };

    const schedule = (): Promise<void> => {
      if (gone) return Promise.resolve();
      waitExpired = false;
      ++revision;
      queued = true;
      if (running === null) {
        running = drain().finally(() => {
          running = null;
          if (queued && !gone && pool.pending.size < MAX_STATUS_READS_PER_CHANNEL) void schedule();
        });
      }
      const current = running;
      const settle = async (observed: Promise<void>): Promise<void> => {
        await observed;
        if (gone || waitExpired) return;
        if (running !== null && running !== observed) return settle(running);
        if (queued && pool.pending.size < MAX_STATUS_READS_PER_CHANNEL) await schedule();
      };
      return settle(current);
    };

    const available = () => {
      if (wakeWaiting !== undefined) wakeWaiting();
      else if (queued && !gone && running === null && pool.pending.size < MAX_STATUS_READS_PER_CHANNEL) void schedule();
    };
    pool.listeners.add(available);
    refreshRef.current = schedule;
    const stop = port.subscribe(() => { void schedule(); });
    void schedule();
    return () => {
      gone = true;
      ++revision;
      clearTimeout(waitTimer);
      waitTimer = undefined;
      wakeWaiting?.();
      cancelRequestWait?.();
      pool.listeners.delete(available);
      stop();
      if (refreshRef.current === schedule) refreshRef.current = () => Promise.resolve();
      if (acceptRef.current === remember) acceptRef.current = () => {};
    };
  }, [port, channel, active]);

  return {
    value: active && saved.port === port && saved.channel === channel ? saved.value : null,
    error: active && saved.port === port && saved.channel === channel ? saved.error : null,
    refresh,
    accept,
  };
}
