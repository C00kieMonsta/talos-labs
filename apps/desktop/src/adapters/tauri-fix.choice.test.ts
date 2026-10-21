import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TauriFixAdapter } from "./tauri-fix";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const invokeMock = vi.mocked(invoke);
const listenMock = vi.mocked(listen);

const PLAN = {
  planId: "p1",
  ruleId: "TL-MAC-025",
  lines: [{ text: "/usr/bin/osascript -e 'tell application \"System Events\" to delete login item \"Slack\"'", privilege: "user" }],
  needsPassword: false,
  needsPassphrase: false,
  recheck: ["loginItems"],
  reversible: null,
  previous: null,
  expiresAt: "2026-10-19T10:05:00.000Z",
};

const PLIST = "/Library/LaunchDaemons/com.gone.plist";

beforeEach(() => {
  invokeMock.mockReset();
  listenMock.mockReset();
  listenMock.mockImplementation(async () => () => undefined);
});

describe("the 024 and 025 choices on the wire", () => {
  it("sends 024's plist path to fix_reveal and 025's login item name as fix_preview's choice, and refuses a name Rust would refuse", async () => {
    invokeMock.mockResolvedValue(undefined);
    const port = new TauriFixAdapter();
    await port.reveal("TL-MAC-024", { kind: "plist", path: PLIST });
    expect(invokeMock).toHaveBeenLastCalledWith("fix_reveal", { rule: "TL-MAC-024", choice: { kind: "plist", path: PLIST } });
    invokeMock.mockResolvedValue({ ...PLAN });
    await port.preview("TL-MAC-025", { kind: "login_item", name: "Slack" });
    expect(invokeMock).toHaveBeenLastCalledWith("fix_preview", { rule: "TL-MAC-025", choice: { kind: "login_item", name: "Slack" } });
    invokeMock.mockClear();
    for (const name of ["", "Say \"hi\"", "two\nlines", "Café", "a".repeat(65)]) {
      await expect(port.preview("TL-MAC-025", { kind: "login_item", name })).rejects.toBe("invalid_choice");
    }
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

describe("no quarantine on the port", () => {
  it("has no list or put-back methods, since 024 is by hand", () => {
    const port = new TauriFixAdapter() as unknown as Record<string, unknown>;
    for (const name of ["listQuarantined", "previewPutBack", "applyPutBack"]) expect(port[name], name).toBeUndefined();
  });
});
