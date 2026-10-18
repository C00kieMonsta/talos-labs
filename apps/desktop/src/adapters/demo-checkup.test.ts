import { afterEach, describe, expect, it, vi } from "vitest";
import { DEV_MACHINE, MACOS_CATALOG, containsDayNumbers, containsReassurance, evaluate, toExplainerContext, validateCheckup, validateExplanation } from "@talos/core";
import type { Checkup, CheckupInput, DayInput, ExplainerResult } from "@talos/core";
import { DEFAULT_SETTINGS } from "../settings";
import { DemoAiConnect } from "./demo-ai-connect";
import { DemoBriefStore, DEMO_DAILY_READING } from "./demo-brief-store";
import { CannedAnswers, DEMO_BRIEF_DELAY_MS, DEMO_BRIEF_SLOW_MS, DemoAppleExplainer, DemoExplainer } from "./demo-explainer";
import type { DemoBriefOptions } from "./demo-explainer";
import { DemoProviderExplainer } from "./demo-provider-explainer";

const NOW = "2026-10-15T10:00:00.000Z";
const report = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" });
const context = toExplainerContext(report, MACOS_CATALOG, DEFAULT_SETTINGS.profile);
const known = { results: report.results };

const DAY: DayInput = { score: 72, previousScore: 68, fixed: 1, appeared: 0, unreadable: 0, cycles: 24, changes: 0, worst: "calm", calmStreak: 3, trend7: [68, 68, 68, 72, 72, 72, 72] };

function input(over: Partial<CheckupInput> = {}): CheckupInput {
  return { moment: "plan", context, stepRuleIds: ["TL-MAC-001", "TL-MAC-002", "TL-MAC-026"], fixedRuleIds: [], nextRuleId: null, previous: null, ...over };
}

function provider(brief: DemoBriefOptions = {}): DemoProviderExplainer {
  const connect = new DemoAiConnect({ provider: "chatgpt", ai: "available" });
  return new DemoProviderExplainer("chatgpt", { catalog: MACOS_CATALOG, connect, brief, chunkMs: 10 });
}

async function run(pending: Promise<ExplainerResult<Checkup>>, ms = 60_000): Promise<ExplainerResult<Checkup>> {
  await vi.advanceTimersByTimeAsync(ms);
  return pending;
}

afterEach(() => {
  vi.useRealTimers();
  window.__talosDemoCalls = [];
  delete window.__talosDemoPace;
  delete window.__talosDemoToday;
});

describe("CannedAnswers.checkup", () => {
  const canned = new CannedAnswers(MACOS_CATALOG);

  it("every moment passes validateCheckup on the dev machine, with one line per step id on the plan moment", () => {
    const plan = validateCheckup(canned.checkup(input()), known, input());
    expect(plan.ok && plan.value.summary).toMatch(/^Because this Mac leaves the house with you, /);
    expect(plan.ok && plan.value.stepLines.map((l) => l.ruleId)).toEqual(["TL-MAC-001", "TL-MAC-002", "TL-MAC-026"]);
    const end = input({ moment: "end", stepRuleIds: [], fixedRuleIds: ["TL-MAC-002", "TL-MAC-003"], nextRuleId: "TL-MAC-001" });
    const closed = validateCheckup(canned.checkup(end), known, end);
    expect(closed.ok && closed.value.summary).toContain('"Your disk is not locked" is still open');
    expect(closed.ok && closed.value.summary).toMatch(/^Fixing "The firewall is off" closed the door that mattered most\. /);
    expect(plan.ok && plan.value.stepLines[0]?.line).toMatch(/^"Your disk is not locked" matters most for you because /);
    expect(closed.ok && closed.value.stepLines).toEqual([]);
    const nothingNext = input({ moment: "end", stepRuleIds: [], fixedRuleIds: ["TL-MAC-002"] });
    expect(canned.checkup(nothingNext).summary).toContain("Nothing else on the list needs you today.");
  });

  it("every explanation field and every checkup summary stays at or under 240 characters for the longest profile, across the catalogue", () => {
    const worst = { ...DEFAULT_SETTINGS.profile, role: "small_business" as const, laptopLeavesHome: true, handlesClientData: true };
    const context = toExplainerContext(report, MACOS_CATALOG, worst);
    for (const rule of MACOS_CATALOG.rules) {
      const explained = canned.explanation({ context, ruleId: rule.id });
      expect(explained.whyItMattersForYou.length, rule.id).toBeLessThanOrEqual(240);
      expect(explained.whatCouldHappen.length, rule.id).toBeLessThanOrEqual(240);
      expect(explained.whatCouldHappen, rule.id).toMatch(/\.$/);
      expect(validateExplanation(explained, report).ok, rule.id).toBe(true);
      const end = canned.checkup({ moment: "end", context, stepRuleIds: [], fixedRuleIds: [rule.id, "TL-MAC-003"], nextRuleId: "TL-MAC-001", previous: null });
      expect(end.summary.length, rule.id).toBeLessThanOrEqual(240);
      const plan = canned.checkup({ moment: "plan", context, stepRuleIds: [rule.id], fixedRuleIds: [], nextRuleId: null, previous: null });
      expect(plan.summary.length, rule.id).toBeLessThanOrEqual(240);
    }
    // The consequence is the catalogue's second sentence, and the first field never repeats the finding's title.
    const disk = canned.explanation({ context, ruleId: "TL-MAC-001" });
    expect(disk.whatCouldHappen).toMatch(/^Without it, anyone who takes the Mac/);
    expect(disk.whyItMattersForYou).toMatch(/^Because /);
    expect(disk.whyItMattersForYou).not.toContain("Your disk is not encrypted");
    for (const moment of ["plan", "end", "daily"] as const) {
      const text = canned.checkup({ moment, context, stepRuleIds: moment === "plan" ? ["TL-MAC-001", "TL-MAC-002"] : [], fixedRuleIds: moment === "end" ? ["TL-MAC-002", "TL-MAC-003", "TL-MAC-004", "TL-MAC-005"] : [], nextRuleId: moment === "end" ? "TL-MAC-001" : null, previous: null, day: moment === "daily" ? { score: 72, previousScore: 70, fixed: 1, appeared: 0, unreadable: 0, cycles: 3, changes: 1, worst: "calm", calmStreak: 2, trend7: [null, 70, 70, 70, 71, 71, 72] } : undefined }).summary;
      expect(text.length, moment).toBeLessThanOrEqual(240);
    }
  });

  it("the daily summary follows day.worst and day.fixed and carries no digit, weekday, number word or reassurance word", () => {
    const cases: readonly DayInput[] = [DAY, { ...DAY, fixed: 0 }, { ...DAY, fixed: 0, worst: "act_now", changes: 3 }, { ...DAY, fixed: 0, worst: "keep_an_eye", changes: 1 }];
    const texts = cases.map((day) => canned.checkup(input({ moment: "daily", stepRuleIds: [], day })).summary);
    expect(texts[0]).toMatch(/^The thing you fixed /);
    expect(texts[1]).toMatch(/^Nothing new showed up today and the one thing still open is /);
    expect(texts[2]).toContain("attack in progress");
    expect(texts[3]).toMatch(/^Something moved on this Mac today/);
    for (const text of texts) {
      expect(containsDayNumbers(text), text).toBe(false);
      expect(containsReassurance(text), text).toBe(false);
      const daily = input({ moment: "daily", stepRuleIds: [], day: DAY });
      expect(validateCheckup({ summary: text, stepLines: [] }, known, daily).ok, text).toBe(true);
    }
    expect(containsDayNumbers(DEMO_DAILY_READING)).toBe(false);
    expect(containsReassurance(DEMO_DAILY_READING)).toBe(false);
  });
});

describe("the demo checkup on the three fakes", () => {
  it("brief=none answers not_configured and records the moment; canned lands after 1200 ms, 0 under pace=0; slow after 8000 ms", async () => {
    vi.useFakeTimers();
    expect(await provider().checkup(input())).toEqual({ ok: false, reason: "not_configured" });
    expect(window.__talosDemoCalls).toEqual([{ kind: "checkup", arg: "plan" }]);
    const canned = provider({ mode: "canned" });
    const pending = canned.checkup(input());
    await vi.advanceTimersByTimeAsync(DEMO_BRIEF_DELAY_MS - 1);
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    const result = await run(pending, 1);
    expect(result.ok && result.value.stepLines.length).toBe(3);
    window.__talosDemoPace = 0;
    const fast = await run(provider({ mode: "canned" }).checkup(input()), 0);
    expect(fast.ok).toBe(true);
    delete window.__talosDemoPace;
    const slow = provider({ mode: "slow" }).checkup(input());
    await vi.advanceTimersByTimeAsync(DEMO_BRIEF_SLOW_MS - 1);
    settled = false;
    void slow.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    expect((await run(slow, 1)).ok).toBe(true);
  });

  it("brief=rejected is rejected_output, daily_fail fails the daily moment only, and an abort is cancelled", async () => {
    vi.useFakeTimers();
    expect(await run(provider({ mode: "rejected" }).checkup(input()))).toEqual({ ok: false, reason: "rejected_output" });
    const failing = provider({ mode: "canned", dailyFail: "limit_reached" });
    expect(await run(failing.checkup(input({ moment: "daily", stepRuleIds: [], day: DAY })))).toEqual({ ok: false, reason: "limit_reached" });
    expect((await run(failing.checkup(input()))).ok).toBe(true);
    const controller = new AbortController();
    const pending = provider({ mode: "canned" }).checkup(input(), { signal: controller.signal });
    controller.abort();
    expect(await run(pending)).toEqual({ ok: false, reason: "cancelled" });
  });

  it("the Apple fake answers the Swift shape, { summary } alone, and the Developer fake the full shape; the validator reads a missing stepLines as empty", async () => {
    vi.useFakeTimers();
    const apple = new DemoAppleExplainer({ catalog: MACOS_CATALOG, availability: "available", brief: { mode: "canned" } });
    const partials: Partial<Checkup>[] = [];
    const result = await run(apple.checkup(input(), { onPartial: (p) => partials.push(p) }));
    expect(result.ok && result.value.stepLines).toEqual([]);
    expect(result.ok && result.value.summary).toMatch(/^Because /);
    expect(partials).toEqual([{ summary: expect.stringMatching(/^Because /) }]);
    const claude = new DemoExplainer("claude", MACOS_CATALOG, null, 0, {}, { mode: "canned" });
    const full = await run(claude.checkup(input()));
    expect(full.ok && full.value.stepLines.length).toBe(3);
    expect(window.__talosDemoCalls).toEqual([{ kind: "checkup", arg: "plan" }, { kind: "checkup", arg: "plan" }]);
  });
});

describe("DemoBriefStore", () => {
  it("seeds the daily slot for today with daily_reading, saves and clears in memory, recording both", async () => {
    window.__talosDemoToday = "2026-10-17";
    const seeded = new DemoBriefStore({ dailyReading: true, provider: "claude_plan" });
    const stored = await seeded.load();
    expect(stored?.daily).toEqual({ dayKey: "2026-10-17", provider: "claude_plan", summary: DEMO_DAILY_READING, writtenAt: expect.any(String) });
    expect(stored?.plan).toBeNull();
    const empty = new DemoBriefStore();
    expect(await empty.load()).toEqual({ version: 1, plan: null, daily: null });
    const next = { version: 1 as const, plan: null, daily: { dayKey: "2026-10-17", provider: "chatgpt" as const, summary: null, writtenAt: NOW } };
    await empty.save(next);
    expect(await empty.load()).toBe(next);
    await empty.clear();
    expect(await empty.load()).toEqual({ version: 1, plan: null, daily: null });
    expect(window.__talosDemoCalls).toEqual([{ kind: "briefSave" }, { kind: "briefClear" }]);
  });
});
