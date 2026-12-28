import { beforeEach, describe, expect, it, vi } from "vitest";

const { invoke, isTauri, listen, calls, listeners } = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(),
  listen: vi.fn(),
  calls: [] as string[],
  listeners: new Map<string, (event: unknown) => void>(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

import { TauriTrayTaskAdapter, type TrayTask } from "./tauri-tray-task";

describe("TauriTrayTaskAdapter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    calls.length = 0;
    listeners.clear();
    isTauri.mockReturnValue(true);
    listen.mockImplementation(async (event: string, callback: (event: unknown) => void) => {
      calls.push("listen");
      listeners.set(event, callback);
      return () => listeners.delete(event);
    });
  });

  it("installs the wake listener before pulling and recovers a task queued before readiness", async () => {
    const pending: unknown[] = ["search_security_history", null];
    invoke.mockImplementation(async (command: string) => {
      calls.push(command);
      return pending.shift();
    });
    const received: TrayTask[] = [];
    const stop = new TauriTrayTaskAdapter().onTask((task) => received.push(task));
    await vi.waitFor(() => expect(received).toEqual(["search_security_history"]));
    expect(calls.slice(0, 2)).toEqual(["listen", "tray_task_take"]);
    stop();
  });

  it("serializes repeated wake signals and consumes the latest pending task once", async () => {
    let pending: unknown = "search_security_history";
    let active = 0;
    let maxActive = 0;
    invoke.mockImplementation(async (command: string) => {
      calls.push(command);
      active += 1;
      maxActive = Math.max(maxActive, active);
      await Promise.resolve();
      const result = pending;
      pending = null;
      active -= 1;
      return result;
    });
    const received: TrayTask[] = [];
    const stop = new TauriTrayTaskAdapter().onTask((task) => received.push(task));
    await vi.waitFor(() => expect(received).toEqual(["search_security_history"]));
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    pending = "check_email";
    const wake = listeners.get("tray:task");
    wake?.({});
    wake?.({});
    await vi.waitFor(() => expect(received).toEqual(["search_security_history", "check_email"]));
    expect(maxActive).toBe(1);
    expect(invoke).toHaveBeenCalledTimes(5);
    stop();
  });

  it("coalesces a burst of wake signals while a pull is pending", async () => {
    let resolvePull!: (value: unknown) => void;
    invoke.mockImplementationOnce(() => new Promise((resolve) => { resolvePull = resolve; }))
      .mockResolvedValue(null);
    const received: TrayTask[] = [];
    const stop = new TauriTrayTaskAdapter().onTask((task) => received.push(task));
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    const wake = listeners.get("tray:task");
    for (let i = 0; i < 1000; i += 1) wake?.({});
    resolvePull("check_email");
    await vi.waitFor(() => expect(received).toEqual(["check_email"]));
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(3));
    expect(received).toEqual(["check_email"]);
    stop();
  });

  it("opens only validated incident ids and falls back to the file list", async () => {
    const incidentId = "8".repeat(32);
    invoke.mockResolvedValueOnce({ kind: "review_files", incidentId })
      .mockResolvedValueOnce({ kind: "review_files", incidentId: "/Users/local/Downloads/file" })
      .mockResolvedValue(null);
    const received: TrayTask[] = [];
    const stop = new TauriTrayTaskAdapter().onTask(task => received.push(task));
    await vi.waitFor(() => expect(received).toEqual([
      { kind: "review_files", incidentId },
      { kind: "review_files", incidentId: null },
    ]));
    stop();
  });

  it("routes a system alert to its known signal and rejects an unknown id", async () => {
    invoke.mockResolvedValueOnce({ kind: "review_signal", signalId: "sig.persistence_new" })
      .mockResolvedValueOnce({ kind: "review_signal", signalId: "sig.invalid" });
    const received: TrayTask[] = [];
    const stop = new TauriTrayTaskAdapter().onTask(task => received.push(task));
    await vi.waitFor(() => expect(received).toEqual([{ kind: "review_signal", signalId: "sig.persistence_new" }]));
    expect(invoke).toHaveBeenCalledTimes(2);
    stop();
  });

  it("does not route a task returned after cleanup", async () => {
    let resolvePull!: (value: unknown) => void;
    invoke.mockImplementationOnce(() => new Promise((resolve) => { resolvePull = resolve; }));
    const received: TrayTask[] = [];
    const stop = new TauriTrayTaskAdapter().onTask((task) => received.push(task));
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    stop();
    resolvePull("search_security_history");
    await Promise.resolve();
    expect(received).toEqual([]);
  });

  it("unlistens when cleanup happens before listener registration resolves", async () => {
    let resolveListen!: (stop: () => void) => void;
    const stopListener = vi.fn();
    listen.mockImplementationOnce(() => new Promise((resolve) => { resolveListen = resolve; }));
    const adapterStop = new TauriTrayTaskAdapter().onTask(() => undefined);
    adapterStop();
    resolveListen(stopListener);
    await Promise.resolve();
    expect(stopListener).toHaveBeenCalledOnce();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("ignores an unknown native reply and is inert outside Tauri", async () => {
    invoke.mockResolvedValueOnce("https://example.com");
    const received: TrayTask[] = [];
    new TauriTrayTaskAdapter().onTask((task) => received.push(task));
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    expect(received).toEqual([]);

    vi.clearAllMocks();
    isTauri.mockReturnValue(false);
    new TauriTrayTaskAdapter().onTask((task) => received.push(task));
    expect(listen).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });
});
