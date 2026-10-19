import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TauriFixAdapter, toQuarantinedItem } from "./tauri-fix";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const invokeMock = vi.mocked(invoke);
const listenMock = vi.mocked(listen);

const PLAN = {
  planId: "p1",
  ruleId: "TL-MAC-024",
  lines: [{ text: "/bin/mv -n /q/x.plist /Library/LaunchDaemons", privilege: "admin" }],
  needsPassword: true,
  needsPassphrase: false,
  recheck: ["persistence"],
  reversible: null,
  previous: null,
  expiresAt: "2026-10-19T10:05:00.000Z",
};

const ROW = { path: "/Library/LaunchDaemons/com.gone.plist", name: "com.gone.plist", scope: "system_daemon", movedAt: "2026-10-19T09:00:00.000Z" };

beforeEach(() => {
  invokeMock.mockReset();
  listenMock.mockReset();
  listenMock.mockImplementation(async () => () => undefined);
});

describe("the 024 and 025 choices on the wire", () => {
  it("sends a plist path and a login item name as fix_preview's choice, and refuses a name Rust would refuse", async () => {
    invokeMock.mockResolvedValue({ ...PLAN });
    const port = new TauriFixAdapter();
    await port.preview("TL-MAC-024", { kind: "plist", path: ROW.path });
    expect(invokeMock).toHaveBeenLastCalledWith("fix_preview", { rule: "TL-MAC-024", choice: { kind: "plist", path: ROW.path } });
    await port.preview("TL-MAC-025", { kind: "login_item", name: "Slack" });
    expect(invokeMock).toHaveBeenLastCalledWith("fix_preview", { rule: "TL-MAC-025", choice: { kind: "login_item", name: "Slack" } });
    invokeMock.mockClear();
    for (const name of ["", "Say \"hi\"", "two\nlines", "Café", "a".repeat(65)]) {
      await expect(port.preview("TL-MAC-025", { kind: "login_item", name })).rejects.toBe("invalid_choice");
    }
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

describe("the quarantine commands", () => {
  it("parses each row and drops a malformed one, not the list", async () => {
    expect(toQuarantinedItem(ROW)).toEqual(ROW);
    for (const bad of [
      { ...ROW, path: "relative/com.gone.plist" },
      { ...ROW, name: "other.plist" },
      { ...ROW, scope: "daemons" },
      { ...ROW, movedAt: "yesterday" },
      null,
    ]) {
      expect(toQuarantinedItem(bad)).toBeNull();
    }
    invokeMock.mockResolvedValue([ROW, { ...ROW, scope: "x" }]);
    await expect(new TauriFixAdapter().listQuarantined()).resolves.toEqual([ROW]);
    expect(invokeMock).toHaveBeenLastCalledWith("quarantine_list");
  });

  it("previews a put-back by the old path and applies it through its own command", async () => {
    const port = new TauriFixAdapter();
    invokeMock.mockResolvedValueOnce({ ...PLAN });
    const plan = await port.previewPutBack(ROW.path);
    expect(plan.planId).toBe("p1");
    expect(invokeMock).toHaveBeenLastCalledWith("quarantine_restore_preview", { choice: { kind: "plist", path: ROW.path } });
    invokeMock.mockResolvedValueOnce({ ok: true });
    await expect(port.applyPutBack("p1")).resolves.toEqual({ ok: true });
    expect(invokeMock).toHaveBeenLastCalledWith("quarantine_restore_apply", { plan: "p1" });
    invokeMock.mockRejectedValueOnce("plan_expired");
    await expect(port.applyPutBack("p1")).resolves.toEqual({ ok: false, error: "plan_expired", step: null });
  });
});
