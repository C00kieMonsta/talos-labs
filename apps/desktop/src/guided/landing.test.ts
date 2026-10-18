import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup } from "@testing-library/react";
import { DEV_MACHINE, HARDENED, diffReports } from "@talos/core";
import { fakeAdapters, fakeDailyPort } from "../app/testing";
import { bindDailyPort } from "../daily/record";
import { renderGuided, reportFor } from "./testing";
import { resetLaunchGuard } from "./timing";

afterEach(() => {
  cleanup();
  bindDailyPort(null);
  resetLaunchGuard();
});

/** Runs the paced scan to the ready report: collect, then the pacer's present(), which lands the plan. */
async function scanToReady(hook: ReturnType<typeof renderGuided>["hook"]) {
  await act(async () => {
    await hook.result.current.scan.start();
  });
  await act(async () => {
    await hook.result.current.scan.present();
  });
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("landed() records one daily landing", () => {
  it("sends the score, the grade and the three diff lengths once per landing", async () => {
    const daily = fakeDailyPort();
    bindDailyPort(daily);
    const previous = reportFor(HARDENED);
    const { hook } = renderGuided({ adapters: fakeAdapters({ daily }), loadedReport: previous });
    await scanToReady(hook);
    await flush();
    const report = reportFor(DEV_MACHINE);
    const diff = diffReports(previous, report, []);
    expect(daily.recordLanding).toHaveBeenCalledTimes(1);
    expect(daily.recordLanding).toHaveBeenCalledWith({
      score: report.score.value,
      grade: report.score.grade,
      fixed: diff.fixed.length,
      appeared: diff.appeared.length,
      unreadable: diff.unreadable.length,
    });
    expect(diff.appeared.length).toBeGreaterThan(0);
  });

  it("never records a landing from a saveLast alone", async () => {
    const daily = fakeDailyPort();
    bindDailyPort(daily);
    const adapters = fakeAdapters({ daily });
    await adapters.reports.saveLast(reportFor(DEV_MACHINE));
    await flush();
    expect(daily.recordLanding).not.toHaveBeenCalled();
  });
});
