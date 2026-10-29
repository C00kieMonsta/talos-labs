import { beforeEach, describe, expect, it, vi } from "vitest";

const { invoke, isTauri } = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri }));

import { openEmailGuidance } from "./guidance";

describe("openEmailGuidance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("open", vi.fn());
  });

  it.each([
    ["apple", "https://support.apple.com/en-us/102568"],
    ["ftc", "https://consumer.ftc.gov/consumer-alerts/2025/04/protect-yourself-phishing-scams"],
  ] as const)("opens the fixed %s browser page on a user action", async (source, url) => {
    isTauri.mockReturnValue(false);
    await openEmailGuidance(source);
    expect(window.open).toHaveBeenCalledWith(url, "_blank", "noopener,noreferrer");
    expect(invoke).not.toHaveBeenCalled();
  });

  it.each(["apple", "ftc"] as const)("routes %s through the native allowlist", async (source) => {
    isTauri.mockReturnValue(true);
    await openEmailGuidance(source);
    expect(invoke).toHaveBeenCalledWith("email_review_open_guidance", { source });
    expect(window.open).not.toHaveBeenCalled();
  });

  it.each(["toString", "constructor", "https://example.com"])("rejects unsupported runtime input %s", async (source) => {
    isTauri.mockReturnValue(false);
    await expect(openEmailGuidance(source as "apple" | "ftc")).rejects.toThrow("invalid_input");
    expect(window.open).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });
});
