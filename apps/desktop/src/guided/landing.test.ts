import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup } from "@testing-library/react";
import { DEV_MACHINE, EMPTY_GUIDED_MEMORY, HARDENED, buildGuidedPlan, diffReports } from "@talos/core";
import type { ExplainerPort, GuidedPlan } from "@talos/core";
import { vi } from "vitest";
import { fakeAdapters, fakeBriefStore, fakeDailyPort, noExplainer } from "../app/testing";
import { DEFAULT_SETTINGS } from "../settings";
import { planKeyFor, stepRuleIdsOf } from "./landing";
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

/* P0 (DESIGN-SIMPLE section 1): the chat is the one home. */
describe("landed() always opens the chat", () => {
  it("lands chat with AI off, with AI on, with a diff and with nothing to fix; never since, plan or end", async () => {
    const cases = [
      { name: "AI off", options: { settings: { explainer: { ...DEFAULT_SETTINGS.explainer, aiEnabled: false } } } },
      { name: "AI on", options: { settings: { explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" as const } } } },
      { name: "a diff", options: { loadedReport: reportFor(HARDENED) } },
      { name: "nothing to fix", options: { adapters: fakeAdapters({}, HARDENED) } },
    ];
    for (const { name, options } of cases) {
      const { hook } = renderGuided(options);
      await scanToReady(hook);
      const { phase } = hook.result.current.guided;
      expect(phase.kind, name).toBe("chat");
      if (phase.kind === "chat") expect(phase.diff !== null, name).toBe(name === "a diff");
      cleanup();
    }
  });
});

/* AI presence region (DESIGN-AI-PRESENCE moment 1): the plan reading's key and its one request per landing. */
describe("landed() requests the plan reading", () => {
  const NOW = "2026-10-16T10:00:00.000Z";

  it("stepRuleIdsOf takes the step's rule or a batch's first, in order, at most ten; planKeyFor names what the model saw", () => {
    const report = reportFor(DEV_MACHINE);
    const plan = buildGuidedPlan(report, { freeFixes: [], licensed: true }, DEFAULT_SETTINGS.profile, EMPTY_GUIDED_MEMORY, NOW);
    const ids = stepRuleIdsOf(plan);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.length).toBeLessThanOrEqual(10);
    expect(new Set(ids).size).toBe(ids.length);
    const batch = plan.steps.find((s) => s.kind === "batch");
    if (batch !== undefined && batch.kind === "batch") expect(ids).toContain(batch.ruleIds[0]);
    const many: GuidedPlan = { ...plan, steps: Array.from({ length: 12 }, (_, i) => ({ id: `fix:R${i}`, kind: "fix" as const, ruleId: `TL-MAC-0${i}` as never, choice: { kind: "none" as const }, passphrase: false })) };
    expect(stepRuleIdsOf(many)).toHaveLength(10);
    const first = planKeyFor(report, DEFAULT_SETTINGS.profile, ["TL-MAC-001", "TL-MAC-002"], null);
    expect(first).toBe(`${report.catalogVersion}|individual|low|false|true|${report.score.value}|TL-MAC-001,TL-MAC-002|first`);
    const later = planKeyFor(report, DEFAULT_SETTINGS.profile, ["TL-MAC-001"], { score: 72, fixed: ["TL-MAC-002"], appeared: [], unreadable: ["TL-MAC-003"] });
    expect(later.endsWith("|TL-MAC-001|72|TL-MAC-002||TL-MAC-003")).toBe(true);
    expect(planKeyFor(report, { ...DEFAULT_SETTINGS.profile, technical: "high" }, ["TL-MAC-001"], null)).not.toBe(first);
  });

  it("reads the file on every landing and asks for the plan brief once with the step ids and the diff, through useScan", async () => {
    const checkup = vi.fn(async () => ({ ok: true as const, value: { summary: "Your Mac goes out with you.", stepLines: [] } }));
    const port: ExplainerPort = { ...noExplainer, id: "chatgpt", availability: async () => "available", checkup };
    const briefs = fakeBriefStore();
    const previous = reportFor(HARDENED);
    const { hook } = renderGuided({ adapters: fakeAdapters({ briefs }), loadedReport: previous, createExplainer: async () => port, briefDeps: { briefs, ai: { availability: "available", probe: vi.fn(async () => "available" as const), report: vi.fn() }, provider: () => "chatgpt" } });
    await scanToReady(hook);
    await flush();
    expect(briefs.load).toHaveBeenCalledTimes(1);
    expect(checkup).toHaveBeenCalledTimes(1);
    const input = (checkup.mock.calls as unknown as [unknown][])[0]![0] as { moment: string; stepRuleIds: readonly string[]; previous: { score: number | null; fixed: readonly string[]; appeared: readonly string[] } | null; fixedRuleIds: readonly string[] };
    const report = reportFor(DEV_MACHINE);
    const diff = diffReports(previous, report, []);
    expect(input.moment).toBe("plan");
    expect(input.stepRuleIds.length).toBeGreaterThan(0);
    expect(input.fixedRuleIds).toEqual([]);
    expect(input.previous).toEqual({ score: previous.score.value, fixed: diff.fixed, appeared: diff.appeared, unreadable: diff.unreadable });
    await flush();
    expect(hook.result.current.scan.scan.kind === "ready" && hook.result.current.scan.scan.brief.plan?.kind).toBe("ready");
  });

  it("makes no call with AI off, and none on a plan with no steps, but still reads the file", async () => {
    const checkup = vi.fn(async () => ({ ok: true as const, value: { summary: "s", stepLines: [] } }));
    const port: ExplainerPort = { ...noExplainer, id: "chatgpt", availability: async () => "available", checkup };
    const briefs = fakeBriefStore();
    const off = renderGuided({ adapters: fakeAdapters({ briefs }), createExplainer: async () => port, briefDeps: { briefs, provider: () => null } });
    await scanToReady(off.hook);
    await flush();
    expect(briefs.load).toHaveBeenCalledTimes(1);
    expect(checkup).not.toHaveBeenCalled();
    cleanup();
    const briefs2 = fakeBriefStore();
    const hardened = renderGuided({ adapters: fakeAdapters({ briefs: briefs2 }, HARDENED), createExplainer: async () => port, briefDeps: { briefs: briefs2, ai: { availability: "available", probe: vi.fn(async () => "available" as const), report: vi.fn() }, provider: () => "chatgpt" } });
    await scanToReady(hardened.hook);
    await flush();
    expect(briefs2.load).toHaveBeenCalledTimes(1);
    expect(checkup).not.toHaveBeenCalled();
  });
});
