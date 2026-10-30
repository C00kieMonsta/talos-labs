import { beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => native);

beforeEach(() => {
  vi.resetModules();
  native.invoke.mockReset().mockResolvedValue(null);
  native.isTauri.mockReset();
});

describe("storage bridge", () => {
  it("uses the dedicated native command surface and passes IDs for destructive actions", async () => {
    native.isTauri.mockReturnValue(true);
    const bridge = await import("./bridge");
    await bridge.scanSystem(true);
    await bridge.storageCapacity();
    await bridge.systemInsights();
    await bridge.openSystemSettings("storage");
    await bridge.pickCleanupFolder("scan-1");
    await bridge.trashItems("scan-1", ["item-1"], true);
    await bridge.revealItem("scan-1", "item-1");
    expect(native.invoke.mock.calls).toEqual([
      ["storage_scan", { deep: true }],
      ["storage_capacity"],
      ["storage_insights"],
      ["storage_open_settings", { section: "storage" }],
      ["storage_pick_folder", { scanId: "scan-1" }],
      ["storage_trash", { scanId: "scan-1", itemIds: ["item-1"], acknowledgeRisk: true }],
      ["storage_reveal", { scanId: "scan-1", itemId: "item-1" }],
    ]);
  });

  it("keeps browser previews isolated from the filesystem and native openers", async () => {
    native.isTauri.mockReturnValue(false);
    const bridge = await import("./bridge");
    expect((await bridge.scanSystem(false)).coverage?.mode).toBe("quick");
    expect((await bridge.scanSystem(true)).coverage?.mode).toBe("deep");
    await bridge.storageCapacity();
    await bridge.systemInsights();
    await expect(bridge.trashItems("preview", ["item-1"])).rejects.toThrow("Mac app");
    await expect(bridge.pickCleanupFolder("preview")).rejects.toThrow("Mac app");
    await expect(bridge.revealItem("preview", "item-1")).rejects.toThrow("Mac app");
    await expect(bridge.openSystemSettings("trash")).rejects.toThrow("Mac app");
    expect(native.invoke).not.toHaveBeenCalled();
  });
});
