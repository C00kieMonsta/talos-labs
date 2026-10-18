import { afterEach, describe, expect, it, vi } from "vitest";
import type { DailyPort, ReportDiff, ReportStorePort, ScanReport } from "@talos/core";
import { DEV_MACHINE, MACOS_CATALOG, evaluate } from "@talos/core";
import { fakeDailyPort } from "../app/testing";
import { bindDailyPort, boundDailyPort, dailyVersion, recordDailyFix, recordDailyLanding, subscribeDaily, withDailyScore } from "./record";

const REPORT = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: "2026-10-17T10:00:00.000Z", os: "macos" });
const DIFF: ReportDiff = { fixed: ["TL-MAC-002", "TL-MAC-003"], appeared: ["TL-MAC-001"], unreadable: [] };

/** A store with private state behind current(), like FileReportStore. */
class PrivateStore implements ReportStorePort {
  private last: ScanReport | null = null;
  readonly fail: boolean;
  constructor(fail = false) {
    this.fail = fail;
  }
  async saveLast(report: ScanReport): Promise<void> {
    if (this.fail) throw new Error("disk");
    this.last = report;
  }
  async loadLast(): Promise<ScanReport | null> {
    return this.last;
  }
  async current(): Promise<ScanReport | null> {
    return this.last;
  }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  bindDailyPort(null);
});

describe("withDailyScore", () => {
  it("records the score once per successful saveLast and keeps current() working through the Proxy", async () => {
    const daily = fakeDailyPort();
    const store = withDailyScore(new PrivateStore(), daily);
    await store.saveLast(REPORT);
    await flush();
    expect(daily.recordScore).toHaveBeenCalledTimes(1);
    expect(daily.recordScore).toHaveBeenCalledWith({ score: REPORT.score.value, grade: REPORT.score.grade });
    expect(await store.current()).toBe(REPORT);
    expect(await store.loadLast()).toBe(REPORT);
    await store.saveLast(REPORT);
    await flush();
    expect(daily.recordScore).toHaveBeenCalledTimes(2);
  });

  it("records nothing on a rejected save, and a rejected recordScore never surfaces", async () => {
    const daily = fakeDailyPort();
    const failing = withDailyScore(new PrivateStore(true), daily);
    await expect(failing.saveLast(REPORT)).rejects.toThrow("disk");
    await flush();
    expect(daily.recordScore).not.toHaveBeenCalled();
    const rejecting = fakeDailyPort({ recordScore: vi.fn(async () => Promise.reject(new Error("no"))) });
    const store = withDailyScore(new PrivateStore(), rejecting);
    await expect(store.saveLast(REPORT)).resolves.toBeUndefined();
    await flush();
    expect(await store.current()).toBe(REPORT);
  });
});

describe("the registry", () => {
  it("no-ops unbound and never bumps the version", async () => {
    bindDailyPort(null);
    expect(boundDailyPort()).toBeNull();
    const before = dailyVersion();
    const listener = vi.fn();
    const off = subscribeDaily(listener);
    await recordDailyLanding(REPORT, DIFF);
    await recordDailyFix(2);
    expect(dailyVersion()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
    off();
  });

  it("recordDailyLanding sends the score, the grade and the three diff lengths once", async () => {
    const daily = fakeDailyPort();
    bindDailyPort(daily);
    expect(boundDailyPort()).toBe(daily);
    await recordDailyLanding(REPORT, DIFF);
    expect(daily.recordLanding).toHaveBeenCalledTimes(1);
    expect(daily.recordLanding).toHaveBeenCalledWith({ score: REPORT.score.value, grade: REPORT.score.grade, fixed: 2, appeared: 1, unreadable: 0 });
    await recordDailyFix(3);
    expect(daily.recordFix).toHaveBeenCalledWith({ count: 3 });
  });

  it("a rejected port changes nothing and is never logged", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    bindDailyPort(fakeDailyPort({ recordLanding: vi.fn(async () => Promise.reject(new Error("no"))), recordFix: vi.fn(async () => Promise.reject(new Error("no"))) }));
    await expect(recordDailyLanding(REPORT, DIFF)).resolves.toBeUndefined();
    await expect(recordDailyFix(1)).resolves.toBeUndefined();
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    error.mockRestore();
    warn.mockRestore();
  });

  it("the version bumps and every listener fires after landing, fix and score settle, fulfilled or rejected", async () => {
    const daily = fakeDailyPort({ recordFix: vi.fn(async () => Promise.reject(new Error("no"))) });
    bindDailyPort(daily);
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = subscribeDaily(first);
    const offSecond = subscribeDaily(second);
    const start = dailyVersion();
    await recordDailyLanding(REPORT, DIFF);
    expect(dailyVersion()).toBe(start + 1);
    await recordDailyFix(1);
    expect(dailyVersion()).toBe(start + 2);
    const store = withDailyScore(new PrivateStore(), daily);
    await store.saveLast(REPORT);
    await flush();
    expect(dailyVersion()).toBe(start + 3);
    const rejecting = withDailyScore(new PrivateStore(), fakeDailyPort({ recordScore: vi.fn(async () => Promise.reject(new Error("no"))) }));
    await rejecting.saveLast(REPORT);
    await flush();
    expect(dailyVersion()).toBe(start + 4);
    expect(first).toHaveBeenCalledTimes(4);
    expect(second).toHaveBeenCalledTimes(4);
    offFirst();
    await recordDailyLanding(REPORT, DIFF);
    expect(first).toHaveBeenCalledTimes(4);
    expect(second).toHaveBeenCalledTimes(5);
    offSecond();
  });

  it("only the port that is bound receives the calls", async () => {
    const a = fakeDailyPort();
    const b = fakeDailyPort();
    bindDailyPort(a);
    bindDailyPort(b);
    await recordDailyFix(1);
    expect(a.recordFix).not.toHaveBeenCalled();
    expect(b.recordFix).toHaveBeenCalledTimes(1);
    const port: DailyPort = b;
    expect(boundDailyPort()).toBe(port);
  });
});
