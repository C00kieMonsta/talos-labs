import { expect, it } from "vitest";
import { aiStatus } from "./ai-status";
it("identifies model loading and offers the macOS recovery path", () => {
  expect(aiStatus("apple", "model_not_ready")).toEqual({ text: "Apple Intelligence’s model is not ready.", action: "apple", label: "Open Apple settings" });
});
it("distinguishes authentication, usage limits, missing helpers and provider outages", () => {
  expect(aiStatus("chatgpt", "needs_sign_in").action).toBe("connect");
  expect(aiStatus("chatgpt", "limit_reached").text).toContain("usage limit");
  expect(aiStatus("apple", "helper_unavailable").text).toContain("helper");
  expect(aiStatus("local", "helper_unavailable").action).toBe("local");
  expect(aiStatus("claude_plan", "provider_unavailable").text).toContain("could not be reached");
});
it("keeps the last failed request visible even when the connection probe is healthy", () => {
  expect(aiStatus("apple", "available", true, "timeout").text).toContain("too long");
  expect(aiStatus("apple", "available", true, "rejected_output").text).toContain("validation");
  expect(aiStatus("apple", "available").text).toBe("Ready to help");
});
it("sends the person's own server back to its form when it cannot be used", () => {
  expect(aiStatus("local_server", "not_connected")).toEqual({ text: "Talos cannot use your model. Check the server address, model and key.", action: "connect", label: "Connect your model" });
  expect(aiStatus("local_server", "provider_unavailable").action).toBe("retry");
});
