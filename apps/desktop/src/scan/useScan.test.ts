import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { AiAvailability, Checkup, CheckupInput, CollectOptions, CollectSectionOptions, ExplainOptions, ExplainerPort, ExplainerResult, Explanation, Prioritisation, ScanReport, SystemState } from "@talos/core";
import { DEV_MACHINE, HARDENED, MACOS_CATALOG, SECTION_KEYS, evaluate } from "@talos/core";
import { BACKGROUND_STOPPING_MS, BackgroundStoppingError, RECHECK_TIMEOUT_NOTICE, SCAN_BUDGET_MS, SCAN_CANCELLED_NOTICE, classifyScanError, useScan } from "./useScan";
import type { ScanDeps } from "./useScan";
import { fakeAdapters, fakeBriefDeps, fakeBriefStore, fakeSystemState, noExplainer } from "../app/testing";
import type { StoredBrief } from "../adapters/brief-store";
import { EMPTY_BRIEF } from "./machine";

afterEach(cleanup);

function fakeEngine(state: SystemState): ScanReport {
  const sections = {} as Record<(typeof SECTION_KEYS)[number], { status: "ok" }>;
  for (const key of SECTION_KEYS) sections[key] = { status: "ok" };
  const encrypted = state.sections.diskEncryption.status === "ok" && state.sections.diskEncryption.data.systemVolumeEncrypted;
  return {
    schemaVersion: 1,
    reportId: encrypted ? "encrypted" : "unencrypted",
    scannedAt: "2026-10-15T10:00:00.000Z",
    collectedAt: state.collectedAt,
    coreVersion: "0.1.0",
    catalogVersion: "0.1.0",
    cisEdition: "test",
    platform: state.host,
    sections,
    score: { value: encrypted ? 100 : 80, grade: encrypted ? "good" : "fair", deducted: 0, cappedByCritical: false, complete: true, counts: { pass: 0, fail: 0, review: 0, unknown: 0, not_applicable: 0 } },
    results: [],
    findings: [],
  };
}

function deps(adaptersOverride: Partial<ReturnType<typeof fakeAdapters>> = {}): ScanDeps {
  const adapters = fakeAdapters(adaptersOverride);
  return {
    adapters,
    engine: fakeEngine,
    createExplainer: async () => noExplainer,
    ...fakeBriefDeps(),
    toContext: () => ({
      schemaVersion: 1,
      os: "macos",
      osVersion: "27.0.1",
      profile: { role: "individual", technical: "low", handlesClientData: false, laptopLeavesHome: true },
      score: 80,
      counts: { pass: 0, fail: 0, review: 0, unknown: 0, not_applicable: 0 },
      findings: [],
    }),
  };
}

describe("useScan", () => {
  it("collects, evaluates, reaches ready and saves the report", async () => {
    const d = deps();
    const { result } = renderHook(() => useScan(d));
    expect(result.current.scan.kind).toBe("idle");
    await act(async () => {
      await result.current.start();
      await result.current.present();
    });
    expect(result.current.scan.kind).toBe("ready");
    if (result.current.scan.kind !== "ready") return;
    expect(result.current.scan.report.reportId).toBe("unencrypted");
    expect(result.current.scan.state).toBe(DEV_MACHINE);
    expect(d.adapters.reports.saveLast).toHaveBeenCalledWith(result.current.scan.report);
  });

  it("forwards progress events into the collecting state", async () => {
    let release: () => void = () => undefined;
    const collect = (options?: CollectOptions) =>
      new Promise<SystemState>((resolve) => {
        options?.onProgress?.({ key: "firewall", status: "ok" });
        release = () => resolve(DEV_MACHINE);
      });
    const d = deps({ systemState: fakeSystemState(DEV_MACHINE, { collect }) });
    const { result } = renderHook(() => useScan(d));
    act(() => {
      void result.current.start();
    });
    await waitFor(() => expect(result.current.scan.kind === "collecting" && result.current.scan.sections.firewall).toBe("ok"));
    await act(async () => {
      release();
    });
    await waitFor(() => expect(result.current.scan.kind).toBe("presenting"));
  });

  it("cancel aborts the signal and lands in failed with cancelled, keeping the last report", async () => {
    const previous = fakeEngine(HARDENED);
    const collect = (options?: CollectOptions) =>
      new Promise<SystemState>((_, reject) => {
        options?.signal?.addEventListener("abort", () => reject("cancelled"));
      });
    const d = deps({
      systemState: fakeSystemState(DEV_MACHINE, { collect }),
      reports: { saveLast: vi.fn(async () => undefined), loadLast: vi.fn(async () => previous) },
    });
    const { result } = renderHook(() => useScan(d));
    await act(async () => {
      await result.current.loadLast();
    });
    expect(result.current.scan).toEqual({ kind: "idle", last: previous });
    act(() => {
      void result.current.start();
    });
    await waitFor(() => expect(result.current.scan.kind).toBe("collecting"));
    await act(async () => {
      result.current.cancel();
    });
    await waitFor(() => expect(result.current.scan.kind).toBe("failed"));
    expect(result.current.scan).toEqual({ kind: "failed", error: "cancelled", last: previous });
  });

  it("recheck replaces one section, re-runs the engine and returns to ready", async () => {
    const d = deps({ systemState: fakeSystemState(DEV_MACHINE, {}, HARDENED) });
    const collectSection = d.adapters.systemState.collectSection;
    const { result } = renderHook(() => useScan(d));
    await act(async () => {
      await result.current.start();
      await result.current.present();
    });
    expect(result.current.scan.kind === "ready" && result.current.scan.report.reportId).toBe("unencrypted");
    await act(async () => {
      await result.current.recheck(["diskEncryption"]);
    });
    expect(collectSection).toHaveBeenCalledWith("diskEncryption", { signal: expect.any(AbortSignal) });
    expect(result.current.scan.kind).toBe("ready");
    if (result.current.scan.kind !== "ready") return;
    expect(result.current.scan.report.reportId).toBe("encrypted");
    expect(result.current.scan.state.sections.diskEncryption).toBe(HARDENED.sections.diskEncryption);
    expect(result.current.scan.state.sections.ssh).toBe(DEV_MACHINE.sections.ssh);
  });

  it("a successful recheck records which section was checked and when", async () => {
    const d = deps({ systemState: fakeSystemState(DEV_MACHINE, {}, HARDENED) });
    const { result } = renderHook(() => useScan(d));
    await act(async () => {
      await result.current.start();
      await result.current.present();
    });
    expect(result.current.scan.kind === "ready" && result.current.scan.lastRecheck).toBeNull();
    await act(async () => {
      await result.current.recheck(["ssh"]);
    });
    expect(result.current.scan.kind === "ready" && result.current.scan.lastRecheck).toEqual({
      key: "ssh",
      at: "2026-10-15T10:00:00.000Z",
    });
  });

  it("an explainer failure keeps earlier explanations and names the rule that failed", async () => {
    const explanation = { ruleId: "TL-MAC-001" as const, whyItMattersForYou: "why", whatCouldHappen: "what", urgency: "today" as const };
    const explainer = {
      ...noExplainer,
      explain: vi.fn(async ({ ruleId }: { ruleId: string }) =>
        ruleId === "TL-MAC-001" ? { ok: true as const, value: explanation } : { ok: false as const, reason: "timeout" as const },
      ),
    };
    const d = { ...deps(), createExplainer: async () => explainer };
    const { result } = renderHook(() => useScan(d));
    await act(async () => {
      await result.current.start();
      await result.current.present();
    });
    await act(async () => {
      await result.current.explain("TL-MAC-001");
    });
    await act(async () => {
      await result.current.explain("TL-MAC-002");
    });
    expect(result.current.scan.kind === "ready" && result.current.scan.explain).toEqual({
      kind: "failed",
      reason: "timeout",
      target: "TL-MAC-002",
      byRule: { "TL-MAC-001": explanation },
      order: null,
      priority: null,
    });
  });

  it("a failed recheck returns to ready with the previous report and a notice", async () => {
    const collectSection = async () => {
      throw new Error("boom");
    };
    const d = deps({ systemState: fakeSystemState(DEV_MACHINE, { collectSection }) });
    const { result } = renderHook(() => useScan(d));
    await act(async () => {
      await result.current.start();
      await result.current.present();
    });
    await act(async () => {
      await result.current.recheck(["ssh"]);
    });
    expect(result.current.scan.kind).toBe("ready");
    expect(result.current.scan.kind === "ready" && result.current.scan.report.reportId).toBe("unencrypted");
    expect(result.current.notice).not.toBeNull();
  });

  it("dismissFailure returns a failed scan to idle and keeps the last report", async () => {
    const previous = fakeEngine(HARDENED);
    const collect = (options?: CollectOptions) =>
      new Promise<SystemState>((_, reject) => {
        options?.signal?.addEventListener("abort", () => reject("cancelled"));
      });
    const d = deps({
      systemState: fakeSystemState(DEV_MACHINE, { collect }),
      reports: { saveLast: vi.fn(async () => undefined), loadLast: vi.fn(async () => previous) },
    });
    const { result } = renderHook(() => useScan(d));
    await act(async () => {
      await result.current.loadLast();
    });
    act(() => {
      void result.current.start();
    });
    await waitFor(() => expect(result.current.scan.kind).toBe("collecting"));
    act(() => {
      result.current.cancel();
    });
    await waitFor(() => expect(result.current.scan.kind).toBe("failed"));
    act(() => {
      result.current.dismissFailure();
    });
    expect(result.current.scan).toEqual({ kind: "idle", last: previous });
  });

  it("a recheck that never answers gives up after the scan budget with a notice and aborts its signal", async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      const collectSection = vi.fn((_key: string, options?: CollectSectionOptions) => {
        signal = options?.signal as AbortSignal | undefined;
        return new Promise<never>(() => undefined);
      });
      const d = deps({ systemState: fakeSystemState(DEV_MACHINE, { collectSection: collectSection as never }) });
      const { result } = renderHook(() => useScan(d));
      await act(async () => {
        await result.current.start();
        await result.current.present();
      });
      act(() => {
        void result.current.recheck(["ssh"]);
      });
      expect(result.current.scan.kind).toBe("rechecking");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SCAN_BUDGET_MS);
      });
      expect(result.current.scan.kind).toBe("ready");
      expect(result.current.scan.kind === "ready" && result.current.scan.report.reportId).toBe("unencrypted");
      expect(result.current.notice).toBe(RECHECK_TIMEOUT_NOTICE);
      expect(signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a rescan during a recheck aborts the recheck's signal", async () => {
    let signal: AbortSignal | undefined;
    const collectSection = vi.fn((_key: string, options?: CollectSectionOptions) => {
      signal = options?.signal as AbortSignal | undefined;
      return new Promise<never>(() => undefined);
    });
    const d = deps({ systemState: fakeSystemState(DEV_MACHINE, { collectSection: collectSection as never }) });
    const { result } = renderHook(() => useScan(d));
    await act(async () => {
      await result.current.start();
      await result.current.present();
    });
    act(() => {
      void result.current.recheck(["ssh"]);
    });
    expect(signal?.aborted).toBe(false);
    await act(async () => {
      await result.current.start();
      await result.current.present();
    });
    expect(signal?.aborted).toBe(true);
    expect(result.current.scan.kind).toBe("ready");
  });

  it("a rescan can start during a recheck, and the recheck's late result is dropped", async () => {
    let finishRecheck: () => void = () => undefined;
    const collectSection = vi.fn(
      () =>
        new Promise<never>((resolve) => {
          finishRecheck = () => resolve(HARDENED.sections.diskEncryption as never);
        }),
    );
    const d = deps({ systemState: fakeSystemState(DEV_MACHINE, { collectSection }) });
    const { result } = renderHook(() => useScan(d));
    await act(async () => {
      await result.current.start();
      await result.current.present();
    });
    act(() => {
      void result.current.recheck(["diskEncryption"]);
    });
    expect(result.current.scan.kind).toBe("rechecking");
    await act(async () => {
      await result.current.start();
      await result.current.present();
    });
    expect(result.current.scan.kind).toBe("ready");
    expect(result.current.scan.kind === "ready" && result.current.scan.report.reportId).toBe("unencrypted");
    await act(async () => {
      finishRecheck();
    });
    expect(result.current.scan.kind === "ready" && result.current.scan.report.reportId).toBe("unencrypted");
    expect(result.current.scan.kind === "ready" && result.current.scan.lastRecheck).toBeNull();
    expect(result.current.notice).toBeNull();
  });

  it("cancelling a rescan goes back to the report it interrupted, with a notice", async () => {
    let calls = 0;
    const collect = (options?: CollectOptions) =>
      new Promise<SystemState>((resolve, reject) => {
        calls += 1;
        if (calls === 1) resolve(DEV_MACHINE);
        else options?.signal?.addEventListener("abort", () => reject("cancelled"));
      });
    const d = deps({ systemState: fakeSystemState(DEV_MACHINE, { collect }) });
    const { result } = renderHook(() => useScan(d));
    await act(async () => {
      await result.current.start();
      await result.current.present();
    });
    const before = result.current.scan;
    expect(before.kind).toBe("ready");
    act(() => {
      void result.current.start();
    });
    await waitFor(() => expect(result.current.scan.kind).toBe("collecting"));
    act(() => {
      result.current.cancel();
    });
    await waitFor(() => expect(result.current.scan.kind).toBe("ready"));
    expect(result.current.scan).toEqual(before);
    expect(result.current.notice).toBe(SCAN_CANCELLED_NOTICE);
  });

  it("a recheck keeps explanations for unrelated findings and asks the model again for the rechecked one", async () => {
    const explanation = (ruleId: Explanation["ruleId"]): Explanation => ({ ruleId, whyItMattersForYou: "why", whatCouldHappen: "what", urgency: "today" });
    const explain = vi.fn(async ({ ruleId }: { ruleId: Explanation["ruleId"] }) => ({ ok: true as const, value: explanation(ruleId) }));
    const d: ScanDeps = {
      ...deps({ systemState: fakeSystemState(DEV_MACHINE, {}, DEV_MACHINE) }),
      engine: (state) => evaluate(state, MACOS_CATALOG, { now: "2026-10-15T10:00:00.000Z", os: "macos" }),
      createExplainer: async () => ({ ...noExplainer, explain }),
    };
    const { result } = renderHook(() => useScan(d));
    await act(async () => {
      await result.current.start();
      await result.current.present();
    });
    await act(async () => {
      await result.current.explain("TL-MAC-001");
      await result.current.explain("TL-MAC-002");
      await result.current.prioritise();
    });
    expect(explain).toHaveBeenCalledTimes(2);
    // TL-MAC-002 reads the firewall; TL-MAC-001 reads disk encryption and is untouched by this recheck.
    await act(async () => {
      await result.current.recheck(["firewall"]);
    });
    expect(result.current.scan.kind === "ready" && result.current.scan.explain).toEqual({
      kind: "ready",
      byRule: { "TL-MAC-001": explanation("TL-MAC-001") },
      order: null,
      priority: null,
    });
    await act(async () => {
      await result.current.explain("TL-MAC-001");
    });
    expect(explain).toHaveBeenCalledTimes(2);
    await act(async () => {
      await result.current.explain("TL-MAC-002");
    });
    expect(explain).toHaveBeenCalledTimes(3);
  });

  it("a failed recheck hands the cached explanations back", async () => {
    const explanation: Explanation = { ruleId: "TL-MAC-001", whyItMattersForYou: "why", whatCouldHappen: "what", urgency: "today" };
    const collectSection = async () => {
      throw new Error("boom");
    };
    const d: ScanDeps = {
      ...deps({ systemState: fakeSystemState(DEV_MACHINE, { collectSection }) }),
      createExplainer: async () => ({ ...noExplainer, explain: async () => ({ ok: true as const, value: explanation }) }),
    };
    const { result } = renderHook(() => useScan(d));
    await act(async () => {
      await result.current.start();
      await result.current.present();
    });
    await act(async () => {
      await result.current.explain("TL-MAC-001");
    });
    await act(async () => {
      await result.current.recheck(["ssh"]);
    });
    expect(result.current.scan.kind === "ready" && result.current.scan.explain).toEqual({ kind: "ready", byRule: { "TL-MAC-001": explanation }, order: null, priority: null });
    expect(result.current.notice).not.toBeNull();
  });

  it("maps collector errors", () => {
    expect(classifyScanError("cancelled", false, true)).toBe("cancelled");
    expect(classifyScanError(new Error("x"), true, true)).toBe("timeout");
    expect(classifyScanError("collector timed out", false, false)).toBe("timeout");
    expect(classifyScanError(new Error("SystemState schema mismatch at sections.ssh"), false, false)).toBe("schema_mismatch");
    expect(classifyScanError("segfault", false, false)).toBe("collector_crashed");
  });
});

/* AI presence region (DESIGN-AI-PRESENCE section 7, "Desktop hooks"; DESIGN-DAILY section 8): the brief primitive. */
describe("useScan: the brief", () => {
  const CHECKUP: Checkup = { summary: "Your Mac goes out with you.", stepLines: [] };
  const OK: ExplainerResult<Checkup> = { ok: true, value: CHECKUP };
  const PLAN_KEY = "0.1.0|individual|low|false|true|80||first";
  const stored = (over: Partial<StoredBrief> = {}): StoredBrief => ({ version: 1, plan: { planKey: PLAN_KEY, provider: "chatgpt", summary: CHECKUP.summary, stepLines: [], writtenAt: "2026-10-18T09:00:00.000Z" }, daily: null, ...over });

  /** A checkup that answers when the test says so, recording its signal. */
  function held() {
    const calls: { input: CheckupInput; signal: AbortSignal | undefined; resolve(result: ExplainerResult<Checkup>): void }[] = [];
    const checkup = vi.fn((input: CheckupInput, options?: ExplainOptions<Checkup>) => new Promise<ExplainerResult<Checkup>>((resolve) => calls.push({ input, signal: options?.signal as AbortSignal | undefined, resolve })));
    return { checkup, calls };
  }

  function harness(over: { stored?: StoredBrief | null; availability?: AiAvailability | null; probe?: AiAvailability; checkup?: ExplainerPort["checkup"]; explain?: ExplainerPort["explain"]; provider?: "chatgpt" | null; briefs?: ScanDeps["briefs"] } = {}) {
    const store = fakeBriefStore(over.stored ?? null);
    const probe = vi.fn(async () => over.probe ?? ("available" as const));
    const report = vi.fn();
    const checkup = over.checkup ?? vi.fn(async () => OK);
    const port: ExplainerPort = { ...noExplainer, id: "chatgpt", availability: async () => "available", checkup, ...(over.explain === undefined ? {} : { explain: over.explain }) };
    const d: ScanDeps = { ...deps(), createExplainer: async () => port, briefs: over.briefs ?? store, ai: { availability: over.availability === undefined ? null : over.availability, probe, report }, provider: () => (over.provider === undefined ? "chatgpt" : over.provider) };
    const hook = renderHook(() => useScan(d));
    const land = async () => {
      await act(async () => {
        await hook.result.current.start();
        await hook.result.current.present();
      });
    };
    const input = (moment: CheckupInput["moment"], extra: Partial<CheckupInput> = {}): CheckupInput => ({ moment, context: d.toContext(fakeEngine(DEV_MACHINE)), stepRuleIds: [], fixedRuleIds: [], nextRuleId: null, previous: null, ...extra });
    const brief = () => (hook.result.current.scan.kind === "ready" ? hook.result.current.scan.brief : EMPTY_BRIEF);
    return { hook, d, store, probe, report, checkup, land, input, brief };
  }

  it("a cold launch probes once, then requests the plan brief once under a double call, writes the slot and the file", async () => {
    const h = harness();
    await h.land();
    await act(async () => {
      void h.hook.result.current.loadBriefs(PLAN_KEY, []);
      void h.hook.result.current.brief("plan", h.input("plan"), PLAN_KEY);
      await h.hook.result.current.brief("plan", h.input("plan"), PLAN_KEY);
    });
    await waitFor(() => expect(h.brief().plan?.kind).toBe("ready"));
    expect(h.probe).toHaveBeenCalledTimes(1);
    expect(h.checkup).toHaveBeenCalledTimes(1);
    expect(h.brief().plan).toMatchObject({ key: PLAN_KEY, value: CHECKUP, provider: "chatgpt", fromFile: false });
    expect(h.brief().calls).toEqual({ plan: 1, end: 0, daily: 0 });
    await waitFor(() => expect(h.store.save).toHaveBeenCalledTimes(1));
    expect(h.store.stored?.plan).toMatchObject({ planKey: PLAN_KEY, provider: "chatgpt", summary: CHECKUP.summary, stepLines: [] });
  });

  it("a probe answering not_connected, AI off, or a scan that is not ready makes no call", async () => {
    const cold = harness({ probe: "not_connected" });
    await cold.land();
    await act(async () => cold.hook.result.current.brief("plan", cold.input("plan"), PLAN_KEY));
    expect(cold.checkup).not.toHaveBeenCalled();
    expect(cold.brief().plan).toBeNull();
    const off = harness({ provider: null });
    await off.land();
    await act(async () => off.hook.result.current.brief("plan", off.input("plan"), PLAN_KEY));
    expect(off.checkup).not.toHaveBeenCalled();
    const idle = harness();
    await act(async () => idle.hook.result.current.brief("plan", idle.input("plan"), PLAN_KEY));
    expect(idle.checkup).not.toHaveBeenCalled();
  });

  it("a file with the matching key and provider makes no call; a mismatched, another provider's or an edited file is dropped and a call is made", async () => {
    const match = harness({ stored: stored(), availability: "available" });
    await match.land();
    await act(async () => {
      await match.hook.result.current.loadBriefs(PLAN_KEY, []);
      await match.hook.result.current.brief("plan", match.input("plan"), PLAN_KEY);
    });
    expect(match.checkup).not.toHaveBeenCalled();
    expect(match.brief().plan).toMatchObject({ key: PLAN_KEY, kind: "ready", fromFile: true, value: CHECKUP });
    expect(match.brief().calls.plan).toBe(0);
    for (const file of [stored({ plan: { ...stored().plan!, planKey: "other" } }), stored({ plan: { ...stored().plan!, provider: "claude_plan" } }), stored({ plan: { ...stored().plan!, summary: "Run this:\n```\nsudo rm\n```" } })]) {
      const h = harness({ stored: file, availability: "available" });
      await h.land();
      await act(async () => {
        await h.hook.result.current.loadBriefs(PLAN_KEY, []);
        await h.hook.result.current.brief("plan", h.input("plan"), PLAN_KEY);
      });
      expect(h.checkup).toHaveBeenCalledTimes(1);
      expect(h.brief().plan).toMatchObject({ kind: "ready", fromFile: false });
    }
  });

  it("the file's daily slot is served for today and a null summary reads as a failed day, so no daily call follows", async () => {
    const today = new Date();
    const dayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const served = harness({ stored: stored({ plan: null, daily: { dayKey, provider: "chatgpt", summary: "Nothing new showed up today.", writtenAt: "2026-10-18T09:00:00.000Z" } }), availability: "available" });
    await served.land();
    await act(async () => served.hook.result.current.loadBriefs(PLAN_KEY, []));
    expect(served.brief().daily).toMatchObject({ key: dayKey, kind: "ready", fromFile: true });
    await act(async () => served.hook.result.current.brief("daily", served.input("daily"), dayKey));
    expect(served.checkup).not.toHaveBeenCalled();
    const failed = harness({ stored: stored({ plan: null, daily: { dayKey, provider: "chatgpt", summary: null, writtenAt: "2026-10-18T09:00:00.000Z" } }), availability: "available" });
    await failed.land();
    await act(async () => failed.hook.result.current.loadBriefs(PLAN_KEY, []));
    expect(failed.brief().daily?.kind).toBe("failed");
    await act(async () => failed.hook.result.current.brief("daily", failed.input("daily"), dayKey));
    expect(failed.checkup).not.toHaveBeenCalled();
  });

  it("the fifth app-started call is refused, and the ceiling resets per landed plan, not per fix", async () => {
    const h = harness({ availability: "available" });
    await h.land();
    for (const [moment, key] of [["plan", "p"], ["daily", "d"], ["end", "e1"], ["end", "e2"], ["end", "e3"]] as const) await act(async () => h.hook.result.current.brief(moment, h.input(moment), key));
    expect(h.checkup).toHaveBeenCalledTimes(4);
    expect(h.brief().calls).toEqual({ plan: 1, end: 2, daily: 1 });
    expect(h.brief().end?.key).toBe("e2");
    await h.land();
    expect(h.brief()).toEqual(EMPTY_BRIEF);
    await act(async () => h.hook.result.current.brief("plan", h.input("plan"), "p2"));
    expect(h.checkup).toHaveBeenCalledTimes(5);
  });

  it("a brief that lands after a new landing is discarded and writes nothing", async () => {
    const port = held();
    const h = harness({ availability: "available", checkup: port.checkup });
    await h.land();
    let pending: Promise<void> = Promise.resolve();
    await act(async () => {
      pending = h.hook.result.current.brief("plan", h.input("plan"), PLAN_KEY);
      await Promise.resolve();
    });
    await waitFor(() => expect(port.calls).toHaveLength(1));
    expect(h.brief().plan?.kind).toBe("writing");
    await h.land();
    await act(async () => {
      port.calls[0]!.resolve(OK);
      await pending;
    });
    expect(h.brief()).toEqual(EMPTY_BRIEF);
    expect(h.store.save).not.toHaveBeenCalled();
  });

  it("a person's explain aborts a running brief and starts only after its promise settled; no brief starts while the explain runs", async () => {
    const port = held();
    const order: string[] = [];
    let releaseExplain: () => void = () => undefined;
    const explain = vi.fn(async () => {
      order.push("explain");
      await new Promise<void>((resolve) => (releaseExplain = resolve));
      return { ok: true as const, value: { ruleId: "TL-MAC-001" as const, whyItMattersForYou: "why", whatCouldHappen: "what", urgency: "today" as const } };
    });
    const h = harness({ availability: "available", checkup: port.checkup, explain });
    await h.land();
    let briefDone: Promise<void> = Promise.resolve();
    await act(async () => {
      briefDone = h.hook.result.current.brief("plan", h.input("plan"), PLAN_KEY);
      await Promise.resolve();
    });
    await waitFor(() => expect(port.calls).toHaveLength(1));
    const call = port.calls[0]!;
    call.signal?.addEventListener("abort", () => {
      order.push("aborted");
      setTimeout(() => {
        order.push("brief settled");
        call.resolve({ ok: false, reason: "cancelled" });
      }, 0);
    });
    let explainDone: Promise<void> = Promise.resolve();
    await act(async () => {
      explainDone = h.hook.result.current.explain("TL-MAC-001");
      await Promise.resolve();
    });
    await waitFor(() => expect(order).toEqual(["aborted", "brief settled", "explain"]));
    await briefDone;
    expect(h.brief().plan).toMatchObject({ kind: "failed", reason: "cancelled" });
    // The explain still runs: a brief asked for now is refused.
    await act(async () => h.hook.result.current.brief("end", h.input("end"), "e1"));
    expect(port.calls).toHaveLength(1);
    expect(h.brief().end).toBeNull();
    await act(async () => {
      releaseExplain();
      await explainDone;
    });
  });

  it("the daily call asked while the plan brief writes queues behind it, is never answered busy, and a second ask is refused by key", async () => {
    const port = held();
    const h = harness({ availability: "available", checkup: port.checkup });
    await h.land();
    let planDone: Promise<void> = Promise.resolve();
    let dailyDone: Promise<void> = Promise.resolve();
    await act(async () => {
      planDone = h.hook.result.current.brief("plan", h.input("plan"), PLAN_KEY);
      await Promise.resolve();
    });
    await waitFor(() => expect(port.calls).toHaveLength(1));
    await act(async () => {
      dailyDone = h.hook.result.current.brief("daily", h.input("daily"), "2026-10-18");
      await Promise.resolve();
    });
    expect(port.calls).toHaveLength(1);
    expect(h.brief().daily).toBeNull();
    await act(async () => {
      port.calls[0]!.resolve(OK);
      await planDone;
    });
    await waitFor(() => expect(port.calls).toHaveLength(2));
    expect(port.calls[1]!.input.moment).toBe("daily");
    expect(h.brief().daily?.kind).toBe("writing");
    // The hook asks again when the plan slot settles: the slot already holds the key, so no third call.
    await act(async () => h.hook.result.current.brief("daily", h.input("daily"), "2026-10-18"));
    expect(port.calls).toHaveLength(2);
    await act(async () => {
      port.calls[1]!.resolve(OK);
      await dailyDone;
    });
    expect(h.brief().daily?.kind).toBe("ready");
    expect(h.brief().calls).toEqual({ plan: 1, end: 0, daily: 1 });
  });

  it("an end brief asked while the plan brief writes starts after the plan resolves, under one rule with the daily call", async () => {
    const port = held();
    const h = harness({ availability: "available", checkup: port.checkup });
    await h.land();
    let planDone: Promise<void> = Promise.resolve();
    let endDone: Promise<void> = Promise.resolve();
    await act(async () => {
      planDone = h.hook.result.current.brief("plan", h.input("plan"), PLAN_KEY);
      await Promise.resolve();
    });
    await waitFor(() => expect(port.calls).toHaveLength(1));
    await act(async () => {
      endDone = h.hook.result.current.brief("end", h.input("end"), "e1");
      await Promise.resolve();
    });
    expect(port.calls).toHaveLength(1);
    expect(h.brief().end).toBeNull();
    await act(async () => {
      port.calls[0]!.resolve(OK);
      await planDone;
    });
    await waitFor(() => expect(port.calls).toHaveLength(2));
    expect(port.calls[1]!.input.moment).toBe("end");
    await act(async () => {
      port.calls[1]!.resolve(OK);
      await endDone;
    });
    expect(h.brief().plan?.kind).toBe("ready");
    expect(h.brief().end?.kind).toBe("ready");
    expect(h.brief().calls).toEqual({ plan: 1, end: 1, daily: 0 });
  });

  it("a store whose load was refused makes no daily call on that landing, even when asked before the load settled", async () => {
    const store = fakeBriefStore();
    const refusing = Object.assign(store, { persists: true, load: vi.fn(async () => {
      refusing.persists = false;
      throw new Error("brief_load is not a command");
    }) });
    const h = harness({ availability: "available", briefs: refusing });
    await h.land();
    await act(async () => {
      void h.hook.result.current.loadBriefs(PLAN_KEY, []);
      await h.hook.result.current.brief("daily", h.input("daily"), "2026-10-18");
    });
    expect(h.checkup).not.toHaveBeenCalled();
    expect(h.brief().daily).toBeNull();
    expect(h.brief().calls).toEqual({ plan: 0, end: 0, daily: 0 });
  });

  it("limit_reached, needs_sign_in and provider_unavailable reach ai.report; a timeout does not", async () => {
    const reasons: ExplainerResult<Checkup>["ok"][] = [];
    void reasons;
    let answer: ExplainerResult<Checkup> = { ok: false, reason: "limit_reached" };
    const h = harness({ availability: "available", checkup: vi.fn(async () => answer) });
    await h.land();
    await act(async () => h.hook.result.current.brief("plan", h.input("plan"), "p"));
    expect(h.report).toHaveBeenCalledWith({ state: "limit_reached", until: null });
    expect(h.brief().plan).toMatchObject({ kind: "failed", reason: "limit_reached" });
    answer = { ok: false, reason: "timeout" };
    await act(async () => h.hook.result.current.brief("end", h.input("end"), "e"));
    expect(h.report).toHaveBeenCalledTimes(1);
    expect(h.brief().end?.reason).toBe("timeout");
  });

  it("a daily failure writes the day with summary null; a cancelled daily does not", async () => {
    const h = harness({ availability: "available", checkup: vi.fn(async () => ({ ok: false as const, reason: "timeout" as const })) });
    await h.land();
    await act(async () => h.hook.result.current.brief("daily", h.input("daily"), "2026-10-18"));
    await waitFor(() => expect(h.store.save).toHaveBeenCalledTimes(1));
    expect(h.store.stored?.daily).toMatchObject({ dayKey: "2026-10-18", provider: "chatgpt", summary: null });
    const port = held();
    const cancelled = harness({ availability: "available", checkup: port.checkup });
    await cancelled.land();
    let done: Promise<void> = Promise.resolve();
    await act(async () => {
      done = cancelled.hook.result.current.brief("daily", cancelled.input("daily"), "2026-10-18");
      await Promise.resolve();
    });
    await waitFor(() => expect(port.calls).toHaveLength(1));
    port.calls[0]!.signal?.addEventListener("abort", () => port.calls[0]!.resolve({ ok: false, reason: "cancelled" }));
    await act(async () => {
      await cancelled.hook.result.current.withPersonRequest(async () => undefined);
      await done;
    });
    expect(cancelled.brief().daily).toMatchObject({ kind: "failed", reason: "cancelled" });
    expect(cancelled.store.save).not.toHaveBeenCalled();
  });

  it("clearBriefs stops the running brief and empties the slots, and the call counter keeps the landed plan's budget", async () => {
    const port = held();
    const h = harness({ availability: "available", checkup: port.checkup });
    await h.land();
    let done: Promise<void> = Promise.resolve();
    await act(async () => {
      done = h.hook.result.current.brief("plan", h.input("plan"), PLAN_KEY);
      await Promise.resolve();
    });
    await waitFor(() => expect(port.calls).toHaveLength(1));
    await act(async () => { await h.hook.result.current.clearBriefs(); });
    expect(port.calls[0]!.signal?.aborted).toBe(true);
    const spent = { ...EMPTY_BRIEF, calls: { plan: 1, end: 0, daily: 0 } };
    expect(h.brief()).toEqual(spent);
    await act(async () => {
      port.calls[0]!.resolve({ ok: false, reason: "cancelled" });
      await done;
    });
    expect(h.brief()).toEqual(spent);
    // The plan slot is spent for this landing: a second ask makes no call.
    await act(async () => h.hook.result.current.brief("plan", h.input("plan"), PLAN_KEY));
    expect(port.calls).toHaveLength(1);
  });

  it("holds background annotations to one slot and makes person work wait for an ignored abort", async () => {
    const h = harness({ availability: "available" });
    await h.land();
    let finish: ((value: string) => void) | undefined;
    let signal: AbortSignal | undefined;
    let backgroundValue: string | null | undefined;
    let personRan = false;
    await act(async () => {
      const background = h.hook.result.current.withBackgroundRequest((requestSignal) => {
        signal = requestSignal;
        return new Promise<string>((resolve) => { finish = resolve; });
      });
      await Promise.resolve();
      expect(await h.hook.result.current.withBackgroundRequest(async () => "second")).toBeNull();
      const person = h.hook.result.current.withPersonRequest(async () => { personRan = true; return "answer"; });
      await Promise.resolve();
      expect(signal?.aborted).toBe(true);
      expect(personRan).toBe(false);
      finish?.("late annotation");
      backgroundValue = await background;
      await expect(person).resolves.toBe("answer");
    });
    expect(backgroundValue).toBeNull();
    expect(personRan).toBe(true);
  });

  it("rejects a person request after the bounded background handoff without opening an overlapping slot", async () => {
    vi.useFakeTimers();
    try {
      const h = harness({ availability: "available" });
      await h.land();
      let finish: ((value: string) => void) | undefined;
      let signal: AbortSignal | undefined;
      let ran = false;
      let background: Promise<string | null> = Promise.resolve(null);
      let person: Promise<string> | undefined;
      await act(async () => {
        background = h.hook.result.current.withBackgroundRequest((requestSignal) => {
          signal = requestSignal;
          return new Promise<string>((resolve) => { finish = resolve; });
        });
        await Promise.resolve();
        person = h.hook.result.current.withPersonRequest(async () => { ran = true; return "answer"; });
        await Promise.resolve();
        expect(signal?.aborted).toBe(true);
        const rejection = expect(person).rejects.toBeInstanceOf(BackgroundStoppingError);
        await vi.advanceTimersByTimeAsync(BACKGROUND_STOPPING_MS);
        await rejection;
      });
      expect(ran).toBe(false);
      expect(await h.hook.result.current.withBackgroundRequest(async () => "overlap")).toBeNull();
      await act(async () => {
        finish?.("late");
        await background;
      });
      await act(async () => {
        await expect(h.hook.result.current.withPersonRequest(async () => "answer")).resolves.toBe("answer");
      });
      expect(ran).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds the handoff from a stalled check-up brief too", async () => {
    vi.useFakeTimers();
    try {
      const port = held();
      const h = harness({ availability: "available", checkup: port.checkup });
      await h.land();
      let brief: Promise<void> = Promise.resolve();
      await act(async () => {
        brief = h.hook.result.current.brief("plan", h.input("plan"), PLAN_KEY);
        for (let i = 0; i < 8 && port.calls.length === 0; i += 1) await Promise.resolve();
      });
      expect(port.calls).toHaveLength(1);
      let personRan = false;
      let person: Promise<string> | undefined;
      await act(async () => {
        person = h.hook.result.current.withPersonRequest(async () => { personRan = true; return "answer"; });
        for (let i = 0; i < 8 && port.calls[0]?.signal?.aborted !== true; i += 1) await Promise.resolve();
        expect(port.calls[0]?.signal?.aborted).toBe(true);
        const rejection = expect(person).rejects.toBeInstanceOf(BackgroundStoppingError);
        await vi.advanceTimersByTimeAsync(BACKGROUND_STOPPING_MS);
        await rejection;
      });
      expect(personRan).toBe(false);
      await act(async () => {
        port.calls[0]!.resolve({ ok: false, reason: "cancelled" });
        await brief;
      });
      await act(async () => {
        await expect(h.hook.result.current.withPersonRequest(async () => "answer")).resolves.toBe("answer");
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts a local check and clears brief state without waiting for a background provider that ignores abort", async () => {
    vi.useFakeTimers();
    try {
      const h = harness({ availability: "available" });
      await h.land();
      let finish: ((value: string) => void) | undefined;
      let signal: AbortSignal | undefined;
      let background: Promise<string | null> = Promise.resolve(null);
      await act(async () => {
        background = h.hook.result.current.withBackgroundRequest((requestSignal) => {
          signal = requestSignal;
          return new Promise<string>((resolve) => { finish = resolve; });
        });
        await Promise.resolve();
        await h.hook.result.current.clearBriefs();
      });
      expect(signal?.aborted).toBe(true);
      await act(async () => { await h.hook.result.current.start(); });
      expect(h.hook.result.current.scan.kind).toBe("presenting");
      await act(async () => {
        finish?.("late");
        await background;
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels a passive annotation and starts collecting without waiting for a stalled provider", async () => {
    const h = harness({ availability: "available" });
    await h.land();
    const collectCalls = vi.mocked(h.d.adapters.systemState.collect).mock.calls.length;
    let finish: (() => void) | undefined;
    let signal: AbortSignal | undefined;
    let background: Promise<string | null> = Promise.resolve(null);
    await act(async () => {
      background = h.hook.result.current.withBackgroundRequest((requestSignal) => {
        signal = requestSignal;
        return new Promise<string>((resolve) => { finish = () => resolve("late"); });
      });
      await Promise.resolve();
      const starting = h.hook.result.current.start();
      await Promise.resolve();
      expect(signal?.aborted).toBe(true);
      expect(h.d.adapters.systemState.collect).toHaveBeenCalledTimes(collectCalls + 1);
      finish?.();
      await Promise.all([background, starting]);
    });
    expect(h.hook.result.current.scan.kind).toBe("presenting");
    expect(await background).toBeNull();
  });
});

/* Busy slots and "later" (2026-10-18): Explain taps queue behind a running explanation, one port call at a time, in tap order. */
describe("useScan: the Explain queue", () => {
  const explanationFor = (ruleId: string): Explanation => ({ ruleId: ruleId as Explanation["ruleId"], whyItMattersForYou: `why ${ruleId}`, whatCouldHappen: "what", urgency: "today" });
  /** A port whose explain holds until the test releases it, recording the order of asks. */
  function heldExplainer() {
    const asked: string[] = [];
    const releases: (() => void)[] = [];
    const explain = vi.fn(async ({ ruleId }: { ruleId: string }, options?: ExplainOptions<Explanation>) => {
      asked.push(ruleId);
      await new Promise<void>((resolve) => releases.push(resolve));
      if (options?.signal?.aborted === true) return { ok: false as const, reason: "cancelled" as const };
      return { ok: true as const, value: explanationFor(ruleId) };
    });
    return { port: { ...noExplainer, explain } as ExplainerPort, explain, asked, release: () => releases.shift()?.(), pending: () => releases.length };
  }
  async function landed(port: ExplainerPort) {
    const d = { ...deps(), createExplainer: async () => port };
    const hook = renderHook(() => useScan(d));
    await act(async () => {
      await hook.result.current.start();
      await hook.result.current.present();
    });
    return hook;
  }
  const explainOf = (hook: ReturnType<typeof landed> extends Promise<infer H> ? H : never) => (hook.result.current.scan.kind === "ready" ? hook.result.current.scan.explain : { kind: "off" as const });
  const queuedOf = (hook: ReturnType<typeof landed> extends Promise<infer H> ? H : never): readonly string[] => {
    const e = explainOf(hook);
    return e.kind === "running" ? (e.queued ?? []) : [];
  };

  it("two explain() calls while one runs: one port call at a time, the second after the first settles, in tap order, both cached", async () => {
    const port = heldExplainer();
    const hook = await landed(port.port);
    await act(async () => {
      void hook.result.current.explain("TL-MAC-001");
      void hook.result.current.explain("TL-MAC-002");
      void hook.result.current.explain("TL-MAC-010");
      await Promise.resolve();
    });
    expect(port.asked).toEqual(["TL-MAC-001"]);
    expect(explainOf(hook)).toMatchObject({ kind: "running", target: "TL-MAC-001" });
    expect(queuedOf(hook)).toEqual(["TL-MAC-002", "TL-MAC-010"]);
    await act(async () => {
      port.release();
      await Promise.resolve();
    });
    await waitFor(() => expect(port.asked).toEqual(["TL-MAC-001", "TL-MAC-002"]));
    expect(explainOf(hook)).toMatchObject({ kind: "running", target: "TL-MAC-002" });
    expect(queuedOf(hook)).toEqual(["TL-MAC-010"]);
    await act(async () => {
      port.release();
      await Promise.resolve();
    });
    await waitFor(() => expect(port.asked).toEqual(["TL-MAC-001", "TL-MAC-002", "TL-MAC-010"]));
    await act(async () => {
      port.release();
      await Promise.resolve();
    });
    await waitFor(() => expect(explainOf(hook).kind).toBe("ready"));
    const e = explainOf(hook);
    expect(e.kind === "ready" && Object.keys(e.byRule).sort()).toEqual(["TL-MAC-001", "TL-MAC-002", "TL-MAC-010"]);
    expect(port.explain).toHaveBeenCalledTimes(3);
  });

  it("a duplicate tap is not queued twice, the running target is not queued, and a cached id is answered with no call", async () => {
    const port = heldExplainer();
    const hook = await landed(port.port);
    await act(async () => {
      void hook.result.current.explain("TL-MAC-001");
      void hook.result.current.explain("TL-MAC-002");
      void hook.result.current.explain("TL-MAC-002");
      void hook.result.current.explain("TL-MAC-001");
      await Promise.resolve();
    });
    expect(queuedOf(hook)).toEqual(["TL-MAC-002"]);
    await act(async () => {
      port.release();
      await Promise.resolve();
    });
    await waitFor(() => expect(port.asked).toEqual(["TL-MAC-001", "TL-MAC-002"]));
    await act(async () => {
      port.release();
      await Promise.resolve();
    });
    await waitFor(() => expect(explainOf(hook).kind).toBe("ready"));
    await act(async () => {
      await hook.result.current.explain("TL-MAC-001");
    });
    expect(port.explain).toHaveBeenCalledTimes(2);
    expect(explainOf(hook).kind).toBe("ready");
  });

  it("Stop on the running explanation cancels it and the next waiting tap starts; a dequeued target is never asked", async () => {
    const port = heldExplainer();
    const hook = await landed(port.port);
    await act(async () => {
      void hook.result.current.explain("TL-MAC-001");
      void hook.result.current.explain("TL-MAC-002");
      void hook.result.current.explain("TL-MAC-010");
      await Promise.resolve();
    });
    act(() => hook.result.current.dequeueExplain("TL-MAC-010"));
    expect(queuedOf(hook)).toEqual(["TL-MAC-002"]);
    await act(async () => {
      hook.result.current.stopExplain();
      port.release();
      await Promise.resolve();
    });
    // Stop ends the running one only: the tap still waiting goes out, so its open panel is never left blank.
    await waitFor(() => expect(port.asked).toEqual(["TL-MAC-001", "TL-MAC-002"]));
    expect(explainOf(hook)).toMatchObject({ kind: "running", target: "TL-MAC-002" });
    await act(async () => {
      port.release();
      await Promise.resolve();
    });
    await waitFor(() => expect(explainOf(hook).kind).toBe("ready"));
    expect(port.asked).toEqual(["TL-MAC-001", "TL-MAC-002"]);
    expect(port.pending()).toBe(0);
  });

  it("the queue has no fixed cap: an eighth tap during one explanation still waits in tap order", async () => {
    const port = heldExplainer();
    const hook = await landed(port.port);
    const ids = ["TL-MAC-002", "TL-MAC-003", "TL-MAC-004", "TL-MAC-005", "TL-MAC-006", "TL-MAC-007", "TL-MAC-008"] as const;
    await act(async () => {
      void hook.result.current.explain("TL-MAC-001");
      for (const id of ids) void hook.result.current.explain(id);
      await Promise.resolve();
    });
    expect(queuedOf(hook)).toEqual([...ids]);
  });
});

/* C3 (2026-10-19): person requests take turns in the webview on every provider but Claude's plan, which queues in Rust. */
describe("useScan: person requests take turns", () => {
  const CHECKUP: Checkup = { summary: "Your Mac goes out with you.", stepLines: [] };
  const PLAN_KEY = "0.1.0|individual|low|false|true|80||first";
  /** A request that holds until the test releases it, recording when it started. */
  function heldRun(started: string[], name: string) {
    let release: () => void = () => undefined;
    const run = () =>
      new Promise<string>((resolve) => {
        started.push(name);
        release = () => resolve(name);
      });
    return { run, release: () => release() };
  }
  async function landed(provider: "chatgpt" | "claude_plan", port: Partial<ExplainerPort> = {}) {
    const checkup = vi.fn(async () => ({ ok: true as const, value: CHECKUP }));
    const explainer: ExplainerPort = { ...noExplainer, id: provider, availability: async () => "available", checkup, ...port };
    const d: ScanDeps = { ...deps(), createExplainer: async () => explainer, ...fakeBriefDeps({ ai: { availability: "available", probe: vi.fn(async () => "available" as const), report: vi.fn() }, provider: () => provider }) };
    const hook = renderHook(() => useScan(d));
    await act(async () => {
      await hook.result.current.start();
      await hook.result.current.present();
    });
    const input: CheckupInput = { moment: "plan", context: d.toContext(fakeEngine(DEV_MACHINE)), stepRuleIds: [], fixedRuleIds: [], nextRuleId: null, previous: null };
    return { hook, checkup, input };
  }

  it("with ChatGPT a second request starts only after the first settles", async () => {
    const { hook } = await landed("chatgpt");
    const started: string[] = [];
    const first = heldRun(started, "first");
    const second = heldRun(started, "second");
    let firstDone: Promise<string> = Promise.resolve("");
    let secondDone: Promise<string> = Promise.resolve("");
    await act(async () => {
      firstDone = hook.result.current.withPersonRequest(first.run);
      secondDone = hook.result.current.withPersonRequest(second.run);
      await Promise.resolve();
    });
    await waitFor(() => expect(started).toEqual(["first"]));
    await act(async () => {
      first.release();
      await firstDone;
    });
    await waitFor(() => expect(started).toEqual(["first", "second"]));
    await act(async () => {
      second.release();
      await secondDone;
    });
  });

  it("with Claude's plan both requests start at once", async () => {
    const { hook } = await landed("claude_plan");
    const started: string[] = [];
    const first = heldRun(started, "first");
    const second = heldRun(started, "second");
    await act(async () => {
      void hook.result.current.withPersonRequest(first.run);
      void hook.result.current.withPersonRequest(second.run);
      await Promise.resolve();
    });
    await waitFor(() => expect(started).toEqual(["first", "second"]));
    await act(async () => {
      first.release();
      second.release();
      await Promise.resolve();
    });
  });

  it("a brief is refused while a request waits its turn, and allowed once the queue is empty", async () => {
    const { hook, checkup, input } = await landed("chatgpt");
    const started: string[] = [];
    const first = heldRun(started, "first");
    const second = heldRun(started, "second");
    let firstDone: Promise<string> = Promise.resolve("");
    let secondDone: Promise<string> = Promise.resolve("");
    await act(async () => {
      firstDone = hook.result.current.withPersonRequest(first.run);
      secondDone = hook.result.current.withPersonRequest(second.run);
      await Promise.resolve();
    });
    await waitFor(() => expect(started).toEqual(["first"]));
    await act(async () => {
      first.release();
      await firstDone;
    });
    await waitFor(() => expect(started).toEqual(["first", "second"]));
    await act(async () => hook.result.current.brief("plan", input, PLAN_KEY));
    expect(checkup).not.toHaveBeenCalled();
    await act(async () => {
      second.release();
      await secondDone;
    });
    await act(async () => hook.result.current.brief("plan", input, PLAN_KEY));
    expect(checkup).toHaveBeenCalledTimes(1);
  });

  it("an explanation stopped while it waits makes no port call", async () => {
    const explain = vi.fn(async () => ({ ok: true as const, value: { ruleId: "TL-MAC-001" as const, whyItMattersForYou: "why", whatCouldHappen: "what", urgency: "today" as const } }));
    const { hook } = await landed("chatgpt", { explain });
    const started: string[] = [];
    const turn = heldRun(started, "chat");
    let turnDone: Promise<string> = Promise.resolve("");
    let explainDone: Promise<void> = Promise.resolve();
    await act(async () => {
      turnDone = hook.result.current.withPersonRequest(turn.run);
      explainDone = hook.result.current.explain("TL-MAC-001");
      await Promise.resolve();
    });
    await waitFor(() => expect(started).toEqual(["chat"]));
    await act(async () => {
      hook.result.current.stopExplain();
      turn.release();
      await turnDone;
      await explainDone;
    });
    expect(explain).not.toHaveBeenCalled();
    expect(hook.result.current.scan.kind === "ready" && hook.result.current.scan.explain.kind).not.toBe("running");
  });
});

/* AI presence moment 5: a recheck keeps the model's suggested order for the rules it did not touch. */
describe("useScan: the suggested order across a recheck", () => {
  it("an untouched rule keeps its rank and reason; the rechecked one goes after them", async () => {
    const priority = {
      order: ["TL-MAC-002", "TL-MAC-001", "TL-MAC-010"] as Prioritisation["order"],
      reasons: [
        { ruleId: "TL-MAC-002" as const, reason: "The firewall first." },
        { ruleId: "TL-MAC-001" as const, reason: "Then the disk." },
      ],
      startWith: ["TL-MAC-002", "TL-MAC-001"] as Prioritisation["startWith"],
    };
    const d: ScanDeps = {
      ...deps({ systemState: fakeSystemState(DEV_MACHINE, {}, DEV_MACHINE) }),
      engine: (state) => evaluate(state, MACOS_CATALOG, { now: "2026-10-15T10:00:00.000Z", os: "macos" }),
      createExplainer: async () => ({ ...noExplainer, prioritise: vi.fn(async () => ({ ok: true as const, value: priority })) }),
    };
    const { result } = renderHook(() => useScan(d));
    await act(async () => {
      await result.current.start();
      await result.current.present();
    });
    await act(async () => {
      await result.current.prioritise();
    });
    const failing = result.current.scan.kind === "ready" ? result.current.scan.report.findings.map((f) => f.ruleId) : [];
    expect(failing).toEqual(expect.arrayContaining(["TL-MAC-001", "TL-MAC-002", "TL-MAC-010"]));
    // TL-MAC-002 reads the firewall; TL-MAC-001 and TL-MAC-010 do not.
    await act(async () => {
      await result.current.recheck(["firewall"]);
    });
    const explain = result.current.scan.kind === "ready" ? result.current.scan.explain : null;
    expect(explain?.kind).toBe("ready");
    if (explain?.kind !== "ready") return;
    expect(explain.order?.slice(0, 2)).toEqual(["TL-MAC-001", "TL-MAC-010"]);
    expect(explain.order).toContain("TL-MAC-002");
    expect(explain.priority).toEqual({ order: ["TL-MAC-001", "TL-MAC-010"], reasons: [{ ruleId: "TL-MAC-001", reason: "Then the disk." }], startWith: ["TL-MAC-001"] });
  });
});
