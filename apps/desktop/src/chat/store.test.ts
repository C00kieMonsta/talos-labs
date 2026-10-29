import { describe, expect, it } from "vitest";
import { initialChatState } from "./state";
import { reduce } from "./reduce";
import { createChatStore } from "./store";

describe("the chat transcript store", () => {
  it("retires recalled evidence from the cached transcript without dropping other messages", () => {
    const store = createChatStore();
    const base = reduce(initialChatState("chatgpt"), { type: "chip_pressed", at: 1, text: "What changed today?" });
    const state = reduce(base, { type: "app_answered", at: 2, answer: { headline: "Saved activity", body: "Old saved evidence", label: "memory", memory: { version: 1, query: {}, items: [], total: 0, gaps: [] } } });
    store.write("r1", state);
    store.retireSecurityMemory(2);
    expect(store.read("r1")?.messages).toEqual(base.messages);
    store.write("r1", state);
    expect(store.read("r1")?.messages).toEqual(base.messages);
  });
  it("reads back the state written for the same report, and nothing for another or after a clear", () => {
    const store = createChatStore();
    const a = { ...initialChatState("chatgpt"), calls: 1 };
    expect(store.read("r1")).toBeNull();
    store.write("r1", a);
    expect(store.read("r1")).toBe(a);
    expect(store.read("r2")).toBeNull();
    const b = { ...initialChatState("chatgpt"), calls: 2 };
    store.write("r2", b);
    expect(store.read("r1")).toBeNull();
    expect(store.read("r2")).toBe(b);
    store.clear();
    expect(store.read("r2")).toBeNull();
  });

  it("bounds legacy orphaned recall echoes when writing a cached transcript", () => {
    const store = createChatStore();
    const base = initialChatState("chatgpt");
    const orphaned = Array.from({ length: 5 }, (_, index) => ({
      id: `person-${index}`,
      kind: "person" as const,
      at: index,
      text: `Retired question ${index}`,
      source: "chip" as const,
      stopped: false,
      resend: false,
      memoryRequestId: `request-${index}`,
      memoryVersion: 1,
    }));
    store.write("r1", { ...base, messages: [...base.messages, ...orphaned] });
    const saved = store.read("r1");
    expect(saved?.messages.filter(message => message.kind === "person" && "memoryRequestId" in message)).toHaveLength(1);
    expect(saved?.messages.at(-1)).toMatchObject({ text: "Retired question 4", memoryRequestId: "request-4" });
  });
});
