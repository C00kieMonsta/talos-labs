import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { EMPTY_STORED_BRIEF, parseStoredBrief } from "./brief-store";
import type { StoredBrief } from "./brief-store";
import { FileBriefStore } from "./file-brief-store";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

const STORED: StoredBrief = {
  version: 1,
  plan: { planKey: "0.1.0|individual|low|false|true|38|TL-MAC-001,TL-MAC-002|first", provider: "chatgpt", summary: "Your Mac goes out with you.", stepLines: [{ ruleId: "TL-MAC-001", line: "This one matters most." }], writtenAt: "2026-10-18T09:00:00.000Z" },
  daily: { dayKey: "2026-10-18", provider: "chatgpt", summary: null, writtenAt: "2026-10-18T09:00:00.000Z" },
};

beforeEach(() => {
  invokeMock.mockReset();
});

describe("parseStoredBrief", () => {
  it("reads a whole file field by field, and a slot that fails its check reads as absent", () => {
    expect(parseStoredBrief(STORED)).toEqual(STORED);
    expect(parseStoredBrief(EMPTY_STORED_BRIEF)).toEqual(EMPTY_STORED_BRIEF);
    expect(parseStoredBrief({ version: 1, plan: { ...STORED.plan, provider: "none" }, daily: STORED.daily })).toEqual({ version: 1, plan: null, daily: STORED.daily });
    expect(parseStoredBrief({ version: 1, plan: { ...STORED.plan, stepLines: [{ ruleId: "/Users/alice", line: "x" }] }, daily: null })).toEqual({ version: 1, plan: null, daily: null });
    expect(parseStoredBrief({ version: 1, plan: null, daily: { ...STORED.daily, summary: "a".repeat(601) } })).toEqual({ version: 1, plan: null, daily: null });
    expect(parseStoredBrief({ version: 1, plan: null, daily: { ...STORED.daily, writtenAt: "yesterday" } })).toEqual({ version: 1, plan: null, daily: null });
  });

  it("answers null for the wrong version, a non-object or nothing", () => {
    expect(parseStoredBrief({ version: 2, plan: null, daily: null })).toBeNull();
    expect(parseStoredBrief("brief")).toBeNull();
    expect(parseStoredBrief(null)).toBeNull();
    expect(parseStoredBrief([])).toBeNull();
  });
});

describe("FileBriefStore", () => {
  it("loads through brief_load, saves through brief_save and clears through brief_clear", async () => {
    invokeMock.mockResolvedValueOnce(STORED).mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined);
    const store = new FileBriefStore();
    expect(await store.load()).toEqual(STORED);
    await store.save(STORED);
    await store.clear();
    expect(invokeMock.mock.calls).toEqual([
      ["brief_load", {}],
      ["brief_save", { brief: STORED }],
      ["brief_clear", {}],
    ]);
    expect(store.persists).toBe(true);
  });

  it("a rejected invoke reads as null, saved nothing and cleared nothing, and the store stops persisting", async () => {
    invokeMock.mockRejectedValue("command_not_found");
    const store = new FileBriefStore();
    expect(store.persists).toBe(true);
    expect(await store.load()).toBeNull();
    expect(store.persists).toBe(false);
    await expect(store.save(STORED)).resolves.toBeUndefined();
    await expect(store.clear()).resolves.toBeUndefined();
    const fresh = new FileBriefStore();
    await fresh.save(STORED);
    expect(fresh.persists).toBe(false);
  });

  it("an edited file that fails the type check reads as null", async () => {
    invokeMock.mockResolvedValueOnce({ version: 1, plan: "hello", daily: null });
    const store = new FileBriefStore();
    expect(await store.load()).toEqual({ version: 1, plan: null, daily: null });
    invokeMock.mockResolvedValueOnce({ version: 0 });
    expect(await store.load()).toBeNull();
    expect(store.persists).toBe(true);
  });
});
