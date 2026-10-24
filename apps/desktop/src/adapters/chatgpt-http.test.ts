// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
const host = vi.hoisted(() => ({ channels: [] as { onmessage: (value: unknown) => void }[], invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => host.invoke(...args),
  Channel: class { onmessage = (_: unknown) => undefined; constructor() { host.channels.push(this); } },
}));
import { nativeChatGptFetch } from "./chatgpt-http";
beforeEach(() => { host.channels.length = 0; host.invoke.mockReset().mockImplementation(async () => undefined); });
const send = (value: unknown) => host.channels[0]!.onmessage(value);
it("streams native response chunks and status without forwarding bearer credentials", async () => {
  const response = nativeChatGptFetch("https://api.openai.com/v1/responses", { method: "POST", body: "{}", headers: { Authorization: "Bearer synthetic-secret" } });
  send({ kind: "headers", status: 200, request_id: "req_test" });
  const result = await response;
  const text = result.text();
  const bytes = new TextEncoder().encode("a café");
  send({ kind: "data", bytes: [...bytes.slice(0, 5)] }); send({ kind: "data", bytes: [...bytes.slice(5)] }); send({ kind: "done" });
  expect(await text).toBe("a café"); expect(result.headers.get("x-request-id")).toBe("req_test");
  expect(JSON.stringify(host.invoke.mock.calls)).not.toContain("synthetic-secret");
});
it("refuses other origins and cancels an aborted native request", async () => {
  await expect(nativeChatGptFetch("https://example.com", {})).rejects.toThrow("invalid_input");
  expect(host.invoke).not.toHaveBeenCalled();
  const controller = new AbortController();
  const promise = nativeChatGptFetch("https://api.openai.com/v1/models", { signal: controller.signal });
  const rejected = expect(promise).rejects.toThrow("cancelled"); controller.abort(); await rejected;
  expect(host.invoke).toHaveBeenCalledWith("chatgpt_http_cancel", expect.objectContaining({ id: expect.any(String) }));
});
it("propagates a native failure after headers as a failed body stream", async () => {
  let fail: ((reason: unknown) => void) | undefined;
  host.invoke.mockImplementation(() => new Promise((_, reject) => { fail = reject; }));
  const promise = nativeChatGptFetch("https://api.openai.com/v1/models");
  send({ kind: "headers", status: 200, request_id: null }); const response = await promise;
  const rejected = expect(response.text()).rejects.toThrow("network"); fail?.("network"); await rejected;
});
it("keeps the server retry delay available to the request policy", async () => {
  const pending=nativeChatGptFetch("https://api.openai.com/v1/models");
  send({kind:"headers",status:503,request_id:"req_retry",retry_after:"30"});
  const response=await pending;send({kind:"done"});
  expect(response.headers.get("retry-after")).toBe("30");
});
