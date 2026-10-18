import { describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { EMPTY_DAILY_HISTORY } from "@talos/core";
import { TauriDailyAdapter } from "./tauri-daily";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

describe("TauriDailyAdapter", () => {
  it("calls the five commands with the contract's argument names and no date", async () => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(undefined);
    const port = new TauriDailyAdapter();
    await port.recordLanding({ score: 72, grade: "fair", fixed: 1, appeared: 0, unreadable: 2 });
    await port.recordScore({ score: 80, grade: "good" });
    await port.recordScore({ score: null, grade: null });
    await port.recordFix({ count: 3 });
    await port.clear();
    expect(invokeMock.mock.calls).toEqual([
      ["daily_record_landing", { score: 72, grade: "fair", fixed: 1, appeared: 0, unreadable: 2 }],
      ["daily_record_score", { score: 80, grade: "good" }],
      ["daily_record_score", { score: null, grade: null }],
      ["daily_record_fix", { count: 3 }],
      ["daily_clear"],
    ]);
    for (const call of invokeMock.mock.calls) expect(JSON.stringify(call)).not.toContain("date");
  });

  it("parses daily_load through core: a bad row is dropped, a bad file is empty", async () => {
    invokeMock.mockReset();
    const good = { date: "2026-10-17", score: 72, grade: "fair", checkups: 1, fixed: 0, fixedByApp: 0, appeared: 0, unreadable: 0, cycles: 24, changes: 0, worst: "calm", unavailableMax: 0 };
    invokeMock.mockResolvedValueOnce({ version: 1, days: [good, { ...good, date: "2026-02-30" }, { ...good, date: "2026-10-16", score: 101 }] });
    const port = new TauriDailyAdapter();
    const history = await port.load();
    expect(invokeMock).toHaveBeenCalledWith("daily_load");
    expect(history.days.map((d) => d.date)).toEqual(["2026-10-17"]);
    invokeMock.mockResolvedValueOnce("not a file");
    expect(await port.load()).toEqual(EMPTY_DAILY_HISTORY);
  });

  it("refuses a score outside 0..100, a non-integer count and a count above 64 before any invoke", async () => {
    invokeMock.mockReset();
    const port = new TauriDailyAdapter();
    await expect(port.recordLanding({ score: 101, grade: "fair", fixed: 0, appeared: 0, unreadable: 0 })).rejects.toThrow("invalid_input");
    await expect(port.recordLanding({ score: -1, grade: "fair", fixed: 0, appeared: 0, unreadable: 0 })).rejects.toThrow("invalid_input");
    await expect(port.recordLanding({ score: 72.5, grade: "fair", fixed: 0, appeared: 0, unreadable: 0 })).rejects.toThrow("invalid_input");
    await expect(port.recordLanding({ score: 72, grade: "fair", fixed: 1.5, appeared: 0, unreadable: 0 })).rejects.toThrow("invalid_input");
    await expect(port.recordLanding({ score: 72, grade: "fair", fixed: 0, appeared: 65, unreadable: 0 })).rejects.toThrow("invalid_input");
    await expect(port.recordScore({ score: 200, grade: "good" })).rejects.toThrow("invalid_input");
    await expect(port.recordFix({ count: -1 })).rejects.toThrow("invalid_input");
    await expect(port.recordFix({ count: 65 })).rejects.toThrow("invalid_input");
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
