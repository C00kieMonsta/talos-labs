import { describe, expect, it, vi } from "vitest";
import { TauriAiConnect, toConnectOffered, toConnectPoll, toFoundServers, toLocalServerResult, toLocalServerStatus } from "./tauri-ai-connect";

describe("TauriAiConnect", () => {
  it("names only the provider on the wire for the six commands", async () => {
    const invoke = vi.fn(async (cmd: string): Promise<unknown> => {
      if (cmd === "ai_connect_offered") return { chatgpt: true, claude_plan: false, apple: true };
      if (cmd === "ai_connect_start") return { stage: "fetching" };
      if (cmd === "ai_connect_poll") return { stage: "signing_in" };
      return undefined;
    });
    const port = new TauriAiConnect(invoke);
    expect(await port.offered()).toEqual({ chatgpt: true, claude_plan: false, apple: true });
    // start() answers with the stage Rust seeded.
    expect(await port.start("chatgpt")).toEqual({ stage: "fetching" });
    expect(await port.poll("chatgpt")).toEqual({ stage: "signing_in" });
    await port.cancel("chatgpt");
    await port.disconnect("claude_plan");
    expect(invoke.mock.calls).toEqual([
      ["ai_connect_offered", {}],
      ["ai_connect_start", { provider: "chatgpt" }],
      ["ai_connect_poll", { provider: "chatgpt" }],
      ["ai_connect_cancel", { provider: "chatgpt" }],
      ["ai_disconnect", { provider: "claude_plan" }],
    ]);
    expect(JSON.stringify(invoke.mock.calls)).not.toMatch(/https?:|--/);
  });

  it("start rethrows the Rust code as an Error; a failed poll or offered falls back safely", async () => {
    const invoke = vi.fn(async (cmd: string): Promise<unknown> => {
      if (cmd === "ai_connect_start") throw "busy";
      throw "boom";
    });
    const port = new TauriAiConnect(invoke);
    await expect(port.start("claude_plan")).rejects.toThrow("busy");
    expect(await port.poll("claude_plan")).toEqual({ stage: "failed", outcome: "provider_unavailable" });
    expect(await port.offered()).toEqual({ chatgpt: false, claude_plan: false, apple: true });
    await expect(port.cancel("claude_plan")).resolves.toBeUndefined();
    await expect(port.disconnect("claude_plan")).rejects.toThrow("boom");
  });

  it("parses polls and offered flags, mapping anything unknown to a safe value", () => {
    expect(toConnectPoll({ stage: "idle" })).toEqual({ stage: "idle" });
    expect(toConnectPoll({ stage: "fetching" })).toEqual({ stage: "fetching" });
    expect(toConnectPoll({ stage: "done" })).toEqual({ stage: "done" });
    expect(toConnectPoll({ stage: "failed", outcome: "timeout" })).toEqual({ stage: "failed", outcome: "timeout" });
    expect(toConnectPoll({ stage: "failed", outcome: "weird" })).toEqual({ stage: "failed", outcome: "provider_unavailable" });
    expect(toConnectPoll({ stage: "weird" })).toEqual({ stage: "failed", outcome: "provider_unavailable" });
    expect(toConnectPoll(null)).toEqual({ stage: "failed", outcome: "provider_unavailable" });
    expect(toConnectOffered({ chatgpt: true, claude_plan: true, apple: false })).toEqual({ chatgpt: true, claude_plan: true, apple: false });
    expect(toConnectOffered({})).toEqual({ chatgpt: false, claude_plan: false, apple: true });
    expect(toConnectOffered("x")).toEqual({ chatgpt: false, claude_plan: false, apple: true });
  });

  it("sends the own-server address, a null key when none was typed, and the picked model", async () => {
    const invoke = vi.fn(async (cmd: string): Promise<unknown> => {
      if (cmd === "local_server_connect") return { state: "connected", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen3.5:9b" };
      if (cmd === "local_server_status") return { configured: true, baseUrl: "http://127.0.0.1:11434/v1", model: "qwen3.5:9b", hasKey: false };
      if (cmd === "local_server_detect") return [{ name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1" }];
      return undefined;
    });
    const port = new TauriAiConnect(invoke);
    expect(await port.connectLocalServer({ address: "127.0.0.1:11434", apiKey: "" })).toEqual({ state: "connected", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen3.5:9b" });
    await port.connectLocalServer({ address: "http://box.local:8080", apiKey: "secret", model: "qwen3.6" });
    expect(await port.localServerStatus()).toEqual({ configured: true, baseUrl: "http://127.0.0.1:11434/v1", model: "qwen3.5:9b", hasKey: false });
    expect(await port.detectLocalServers()).toEqual([{ name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1" }]);
    await port.forgetLocalServer();
    expect(invoke.mock.calls).toEqual([
      ["local_server_connect", { address: "127.0.0.1:11434", apiKey: null, model: null }],
      ["local_server_connect", { address: "http://box.local:8080", apiKey: "secret", model: "qwen3.6" }],
      ["local_server_status", {}],
      ["local_server_detect", {}],
      ["local_server_forget", {}],
    ]);
  });

  it("reads a refused or malformed own-server answer as a failure, never as connected", async () => {
    const port = new TauriAiConnect(vi.fn(async () => { throw "boom"; }));
    expect(await port.connectLocalServer({ address: "x" })).toEqual({ state: "failed", code: "failed" });
    expect(await port.localServerStatus()).toEqual({ configured: false, hasKey: false });
    expect(await port.detectLocalServers()).toEqual([]);
    await expect(port.forgetLocalServer()).rejects.toThrow("boom");
    expect(toLocalServerResult({ state: "failed", code: "unauthorized" })).toEqual({ state: "failed", code: "unauthorized" });
    expect(toLocalServerResult({ state: "failed", code: "storage_unavailable" })).toEqual({ state: "failed", code: "failed" });
    expect(toLocalServerResult({ state: "connected", baseUrl: "http://a/v1" })).toEqual({ state: "failed", code: "failed" });
    expect(toLocalServerResult({ state: "choose_model", baseUrl: "http://a/v1", models: ["a", 4, "", "b"] })).toEqual({ state: "choose_model", baseUrl: "http://a/v1", models: ["a", "b"] });
    expect(toLocalServerResult({ state: "choose_model", baseUrl: "http://a/v1", models: [] })).toEqual({ state: "failed", code: "failed" });
    expect(toLocalServerResult(null)).toEqual({ state: "failed", code: "failed" });
    expect(toLocalServerStatus({ configured: true, baseUrl: "http://a/v1", hasKey: true })).toEqual({ configured: false, hasKey: false });
    expect(toFoundServers([{ name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1" }, { name: 3 }, "x"])).toEqual([{ name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1" }]);
    expect(toConnectOffered({ chatgpt: false, claude_plan: false, apple: true, local_server: true })).toEqual({ chatgpt: false, claude_plan: false, apple: true, local_server: true });
  });
});
