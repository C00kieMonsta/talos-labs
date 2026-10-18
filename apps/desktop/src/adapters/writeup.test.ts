import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { DemoWriteUp, TauriWriteUp } from "./writeup";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

afterEach(() => {
  invokeMock.mockReset();
  delete window.__talosDemoCalls;
});

describe("TauriWriteUp", () => {
  it("invokes writeup_save with the text under the contract's argument name and passes the word through", async () => {
    invokeMock.mockResolvedValueOnce("saved").mockResolvedValueOnce("cancelled");
    const port = new TauriWriteUp();
    await expect(port.save("Talos Labs check-up, 18 October 2026")).resolves.toBe("saved");
    await expect(port.save("x")).resolves.toBe("cancelled");
    expect(invokeMock.mock.calls).toEqual([
      ["writeup_save", { text: "Talos Labs check-up, 18 October 2026" }],
      ["writeup_save", { text: "x" }],
    ]);
  });

  it("maps a non-string answer to a rejection and lets a command error through", async () => {
    invokeMock.mockResolvedValueOnce({ path: "/Users/alice/x.txt" });
    await expect(new TauriWriteUp().save("x")).rejects.toThrow("command_failed");
    invokeMock.mockRejectedValueOnce("invalid_input");
    await expect(new TauriWriteUp().save("x")).rejects.toBe("invalid_input");
  });
});

describe("DemoWriteUp", () => {
  it("records the length only, never the text, and resolves the scripted word", async () => {
    const text = "Talos Labs check-up, 18 October 2026\nScore 72 out of 100, Fair.";
    await expect(new DemoWriteUp("saved").save(text)).resolves.toBe("saved");
    await expect(new DemoWriteUp("cancelled").save(text)).resolves.toBe("cancelled");
    await expect(new DemoWriteUp().save(text)).resolves.toBe("saved");
    expect(window.__talosDemoCalls).toEqual([
      { kind: "writeup_save", arg: text.length },
      { kind: "writeup_save", arg: text.length },
      { kind: "writeup_save", arg: text.length },
    ]);
    expect(JSON.stringify(window.__talosDemoCalls)).not.toContain("Talos Labs");
  });
});
