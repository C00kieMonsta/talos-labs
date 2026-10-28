export const STATUS_READ_TIMEOUT_MS = 5000;
export const MAX_STATUS_READS_PER_CHANNEL = 2;

interface ReadPool {
  readonly pending: Set<Promise<unknown>>;
  readonly listeners: Set<() => void>;
  cursor: number;
}

const pools = new WeakMap<object, Map<string, ReadPool>>();

export function statusReadPool(port: object, channel: string): ReadPool {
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

export function notifyStatusReaders(pool: ReadPool): void {
  const listeners = [...pool.listeners];
  if (listeners.length === 0) return;
  const start = pool.cursor % listeners.length;
  pool.cursor = (start + 1) % listeners.length;
  for (let index = 0; index < listeners.length; index += 1) listeners[(start + index) % listeners.length]!();
}

/** The deadline includes waiting for a slot. Timed-out IPC keeps its slot until it settles. */
export function readPooledStatus<T>(port: object, channel: string, read: () => Promise<T>): Promise<T | null> {
  const pool = statusReadPool(port, channel);
  return new Promise(resolve => {
    let settled = false;
    let scheduled = false;
    const finish = (value: T | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      pool.listeners.delete(available);
      resolve(value);
    };
    const start = () => {
      if (settled || pool.pending.size >= MAX_STATUS_READS_PER_CHANNEL) return;
      pool.listeners.delete(available);
      const request = Promise.resolve().then(read);
      pool.pending.add(request);
      const released = () => {
        pool.pending.delete(request);
        notifyStatusReaders(pool);
      };
      void request.then(released, released);
      void request.then(finish, () => finish(null));
    };
    // Hook waiters resume in a microtask. Use the same turn so notification order
    // decides which waiting reader claims the slot.
    const available = () => {
      if (settled || scheduled) return;
      scheduled = true;
      void Promise.resolve().then(() => {
        scheduled = false;
        start();
      });
    };
    const timer = setTimeout(() => finish(null), STATUS_READ_TIMEOUT_MS);
    pool.listeners.add(available);
    start();
  });
}
