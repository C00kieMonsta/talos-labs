import { afterEach, describe, expect, it, vi } from "vitest";
import { DEMO_REMOVAL_SUMMARY, DemoRemoval, REMOVAL_ITEMS, TauriRemoval, forgetLocalState, toRemovalSummary } from "./removal";

const SUMMARY = { removed: ["login_item", "keychain", "app_data"], failed: ["webview_data"], kept: "~/Library/Application Support/si.taloslabs.desktop/quarantine", keptFiles: 2 };

afterEach(() => {
  delete window.__talosDemoCalls;
  localStorage.clear();
});

describe("toRemovalSummary", () => {
  it("keeps a well-formed summary and refuses an unknown word, a bad count or a missing list", () => {
    expect(toRemovalSummary(SUMMARY)).toEqual(SUMMARY);
    expect(toRemovalSummary({ ...SUMMARY, kept: null, keptFiles: 0 })).toEqual({ ...SUMMARY, kept: null, keptFiles: 0 });
    for (const bad of [
      null,
      [],
      { ...SUMMARY, removed: ["login_item", "/Users/x"] },
      { ...SUMMARY, failed: "keychain" },
      { ...SUMMARY, kept: 3 },
      { ...SUMMARY, keptFiles: -1 },
      { ...SUMMARY, keptFiles: 1.5 },
      { removed: [], failed: [], kept: null },
    ]) {
      expect(toRemovalSummary(bad), JSON.stringify(bad)).toBeNull();
    }
    expect(REMOVAL_ITEMS).toEqual(["login_item", "claude_sign_in", "keychain", "app_data", "caches", "logs", "webview_data"]);
  });
});

describe("TauriRemoval", () => {
  it("sends remove_talos_data with no argument, then forgets the window's storage and answers the summary", async () => {
    const order: string[] = [];
    const invoke = vi.fn(async (cmd: string) => {
      order.push(cmd);
      return SUMMARY;
    });
    const forget = vi.fn(() => {
      order.push("forget");
    });
    const port = new TauriRemoval({ invoke, forget });
    expect(await port.remove()).toEqual(SUMMARY);
    expect(invoke.mock.calls).toEqual([["remove_talos_data"]]);
    expect(order).toEqual(["remove_talos_data", "forget"]);
    await port.quit();
    expect(invoke.mock.calls[1]).toEqual(["app_quit"]);
  });

  it("forgets nothing when Rust refuses, and still forgets when the answer is malformed", async () => {
    const forget = vi.fn();
    const busy = new TauriRemoval({ invoke: vi.fn(async () => Promise.reject("busy")), forget });
    await expect(busy.remove()).rejects.toBe("busy");
    expect(forget).not.toHaveBeenCalled();
    const odd = new TauriRemoval({ invoke: vi.fn(async () => ({ removed: "all" })), forget });
    await expect(odd.remove()).rejects.toThrow("command_failed");
    expect(forget).toHaveBeenCalledTimes(1);
  });
});

describe("forgetLocalState", () => {
  it("empties the storage and turns later writes into nothing", () => {
    const proto = Object.getPrototypeOf(localStorage) as Storage;
    const original = Object.getOwnPropertyDescriptor(proto, "setItem");
    localStorage.setItem("talos.settings", "{}");
    localStorage.setItem("talos.guided", "{}");
    try {
      forgetLocalState(localStorage);
      expect(localStorage.length).toBe(0);
      localStorage.setItem("talos.settings", "{}");
      expect(localStorage.getItem("talos.settings")).toBeNull();
      expect(localStorage.getItem("setItem")).toBeNull();
    } finally {
      if (original !== undefined) Object.defineProperty(proto, "setItem", original);
    }
    localStorage.setItem("talos.after", "1");
    expect(localStorage.getItem("talos.after")).toBe("1");
    expect(() => forgetLocalState(null)).not.toThrow();
  });
});

describe("DemoRemoval", () => {
  it("records the two calls and changes nothing", async () => {
    localStorage.setItem("talos.settings", "{}");
    const port = new DemoRemoval();
    expect(await port.remove()).toEqual(DEMO_REMOVAL_SUMMARY);
    await port.quit();
    expect(window.__talosDemoCalls).toEqual([{ kind: "remove_talos_data" }, { kind: "app_quit" }]);
    expect(localStorage.getItem("talos.settings")).toBe("{}");
    expect(DEMO_REMOVAL_SUMMARY.failed).toEqual([]);
    expect(DEMO_REMOVAL_SUMMARY.kept).toBeNull();
  });

  it("answers the summary it was given", async () => {
    const port = new DemoRemoval({ ...DEMO_REMOVAL_SUMMARY, kept: "~/x", keptFiles: 1 });
    expect((await port.remove()).kept).toBe("~/x");
  });
});
