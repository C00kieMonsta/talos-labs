import { afterEach, expect, it, vi } from "vitest";
import { readPooledStatus } from "./status-read-pool";

afterEach(() => vi.useRealTimers());

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}

it("includes queue time in the deadline and holds the slot until the raw read settles", async () => {
  vi.useFakeTimers();
  const port = {};
  const first = deferred<number>();
  const second = deferred<number>();
  const third = deferred<number>();
  const readThird = vi.fn(() => third.promise);
  const replies = [readPooledStatus(port, "software", () => first.promise), readPooledStatus(port, "software", () => second.promise)];
  const queued = readPooledStatus(port, "software", readThird);
  await vi.advanceTimersByTimeAsync(4000);
  expect(readThird).not.toHaveBeenCalled();
  first.resolve(1);
  await vi.advanceTimersByTimeAsync(0);
  expect(readThird).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(await queued).toBeNull();
  expect(await Promise.all(replies)).toEqual([1, null]);

  const blocked = vi.fn(async () => 4);
  const timeout = readPooledStatus(port, "software", blocked);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await timeout).toBeNull();
  expect(blocked).not.toHaveBeenCalled();
  third.resolve(3);
  second.resolve(2);
  await vi.advanceTimersByTimeAsync(0);
  expect(blocked).not.toHaveBeenCalled();
  expect(await readPooledStatus(port, "software", blocked)).toBe(4);
  expect(vi.getTimerCount()).toBe(0);
});

it("keeps ports and channels independent and releases slots after synchronous failures", async () => {
  vi.useFakeTimers();
  const port = {};
  const never = () => new Promise<number>(() => undefined);
  const pending = [readPooledStatus(port, "software", never), readPooledStatus(port, "software", never)];
  expect(await readPooledStatus(port, "research", async () => 7)).toBe(7);
  expect(await readPooledStatus({}, "software", async () => 8)).toBe(8);
  for (let index = 0; index < 3; index += 1) {
    expect(await readPooledStatus(port, "research", () => { throw new Error("unavailable"); })).toBeNull();
  }
  expect(await readPooledStatus(port, "research", async () => 9)).toBe(9);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await Promise.all(pending)).toEqual([null, null]);
  expect(vi.getTimerCount()).toBe(0);
});
