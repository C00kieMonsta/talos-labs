import { describe, expect, it } from "vitest";
import { initialChatState } from "./state";
import { createChatStore } from "./store";

describe("the chat transcript store", () => {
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
});
