// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { evaluate, HARDENED, MACOS_CATALOG } from "@talos/core";
import type { ExplainerPort, ExplainerResult, ScanReport, SecurityBriefingAI, SecurityBriefingInput } from "@talos/core";
import type { ReactNode } from "react";
import { AppContext } from "../app/context";
import type { AppContextValue } from "../app/context";
import { fakeAdapters, fakeContextValue, noExplainer } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { EMPTY_BRIEF } from "../scan/machine";
import { DEFAULT_SETTINGS } from "../settings";
import { notifyJournalChanged } from "../journal/record";
import type { AssistantBriefing } from "./assistant-briefing";
import { ASSISTANT_BRIEFING_LIMITS, useAssistantBriefing } from "./useAssistantBriefing";

const NOW = Date.parse("2026-10-29T10:00:00Z");
const INPUT: SecurityBriefingInput = { observations: [
  { source: "settings", state: "current", counts: { needsReview: 0, unknownChecks: 0 } },
  { source: "files", state: "current", counts: { pendingAlerts: 0, unretainedMatches: 0 } },
  { source: "software", state: "current", counts: { advisoryMatches: 0 } },
  { source: "watch", state: "current", counts: { observedChanges: 0, unavailableProbes: 0 } },
] };
const BRIEFING: AssistantBriefing = { title: "Your next steps", summary: "Selected observations.", suggestions: [], coverage: [], modelInput: INPUT, key: "snapshot-one" };
const ANSWER: ExplainerResult<SecurityBriefingAI> = { ok: true, value: { summary: "Saved observations have limited scope.", sources: [] } };

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

function createContext(briefSecurity = vi.fn<NonNullable<ExplainerPort["briefSecurity"]>>(async () => ANSWER)) {
  const report: ScanReport = { ...evaluate(HARDENED, MACOS_CATALOG, { now: new Date(NOW).toISOString(), os: "macos" }), collectedAt: new Date(NOW).toISOString() };
  const adapters = fakeAdapters({ createExplainer: vi.fn(async () => ({ ...noExplainer, id: "apple" as const, briefSecurity })) });
  const base = fakeContextValue({ adapters, gate: stubGate(true), license: { status: "none" }, scanState: { kind: "ready", report, state: HARDENED, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF }, settings: { ...DEFAULT_SETTINGS, onboarded: true } });
  const background = vi.fn(async <T,>(run: (signal: AbortSignal) => Promise<T>): Promise<T | null> => run(new AbortController().signal));
  const value: AppContextValue = { ...base, ai: { ...base.ai, availability: "available" }, scan: { ...base.scan, withBackgroundRequest: background as typeof base.scan.withBackgroundRequest } };
  return { value, report, briefSecurity, background };
}

function draw(initial: AppContextValue, briefing = BRIEFING, report: ScanReport | null = initial.scan.scan.kind === "ready" ? initial.scan.scan.report : null) {
  let current = initial;
  const wrapper = ({ children }: { children: ReactNode }) => <AppContext.Provider value={current}>{children}</AppContext.Provider>;
  const hook = renderHook(({ snapshot, saved, busy }) => useAssistantBriefing(snapshot, saved, busy), { wrapper, initialProps: { snapshot: briefing, saved: report, busy: false } });
  return { ...hook, context(next: AppContextValue) { current = next; hook.rerender({ snapshot: briefing, saved: report, busy: false }); } };
}
async function fire() { await act(async () => { await vi.advanceTimersByTimeAsync(ASSISTANT_BRIEFING_LIMITS.delayMs); }); }

it("prepares one dedicated aggregate briefing task without a user prompt or machine report", async () => {
  const { value, briefSecurity, background } = createContext();
  const hook = draw(value);
  expect(hook.result.current.kind).toBe("hidden");
  expect(briefSecurity).not.toHaveBeenCalled();
  await fire();
  expect(background).toHaveBeenCalledOnce();
  expect(briefSecurity).toHaveBeenCalledOnce();
  expect(briefSecurity.mock.calls[0]?.[0]).toEqual(INPUT);
  expect(briefSecurity.mock.calls[0]?.[1]).toMatchObject({ startedBy: "app" });
  expect(hook.result.current).toMatchObject({ kind: "ready", text: ANSWER.ok ? ANSWER.value.summary : "", sources: [] });
});

it("returns to hidden when the selected provider does not support briefSecurity", async () => {
  const { value } = createContext();
  const { briefSecurity: _unsupported, ...legacyPort } = noExplainer;
  const adapters = { ...value.adapters, createExplainer: vi.fn(async () => ({ ...legacyPort, id: "apple" as const })) };
  const hook = draw({ ...value, adapters });
  await fire();
  expect(adapters.createExplainer).toHaveBeenCalledOnce();
  expect(hook.result.current).toEqual({ kind: "hidden" });
});

it.each(["disabled", "off", "disconnected", "no-report", "first-run"])("does not make a background call when %s", async reason => {
  const { value, briefSecurity } = createContext();
  const context = reason === "disabled" ? { ...value, settings: { ...value.settings, assistant: { ...value.settings.assistant, automaticBriefings: false } } }
    : reason === "off" ? { ...value, settings: { ...value.settings, explainer: { ...value.settings.explainer, aiEnabled: false } } }
      : reason === "disconnected" ? { ...value, ai: { ...value.ai, availability: "not_connected" as const } }
        : reason === "first-run" ? { ...value, settings: { ...value.settings, onboarded: false } } : value;
  draw(context, BRIEFING, reason === "no-report" ? null : undefined);
  await fire();
  expect(briefSecurity).not.toHaveBeenCalled();
});

it("waits for a person's active request and pending evidence to settle", async () => {
  const { value, report, briefSecurity } = createContext();
  const hook = draw(value);
  hook.rerender({ snapshot: { ...BRIEFING, coverage: [{ source: "files", label: "Files", state: "checking", detail: "Reading", observedAt: null, panel: "files" }] }, saved: report, busy: false });
  await fire();
  expect(briefSecurity).not.toHaveBeenCalled();
  hook.rerender({ snapshot: BRIEFING, saved: report, busy: true });
  await fire();
  expect(briefSecurity).not.toHaveBeenCalled();
  hook.rerender({ snapshot: BRIEFING, saved: report, busy: false });
  await fire();
  expect(briefSecurity).toHaveBeenCalledOnce();
});

it("allows a short bounded wait, then sends explicit unknown states when a source remains pending", async () => {
  const checking = { ...BRIEFING, coverage: [{ source: "watch" as const, label: "Watch", state: "checking" as const, detail: "Reading", observedAt: null, panel: "watch" as const }],
    modelInput: { observations: INPUT.observations.map(row => row.source === "watch" ? { ...row, state: "checking" as const, counts: { observedChanges: null, unavailableProbes: null } } : row) } };
  const { value, report, briefSecurity } = createContext();
  draw(value, checking, report);
  await act(async () => { await vi.advanceTimersByTimeAsync(ASSISTANT_BRIEFING_LIMITS.sourceWaitMs - 1); });
  expect(briefSecurity).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(briefSecurity).toHaveBeenCalledOnce();
  expect(briefSecurity.mock.calls[0]?.[0].observations.find(row => row.source === "watch")).toMatchObject({ state: "checking", counts: { observedChanges: null, unavailableProbes: null } });
});

it("does not spin retries when the shared scheduler refuses the slot", async () => {
  const { value, briefSecurity } = createContext();
  const refused = vi.fn(async () => null);
  draw({ ...value, scan: { ...value.scan, withBackgroundRequest: refused } });
  await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
  expect(refused).toHaveBeenCalledOnce();
  expect(briefSecurity).not.toHaveBeenCalled();
});

it("retires a late answer when the provider changes", async () => {
  let resolve!: (result: ExplainerResult<SecurityBriefingAI>) => void;
  const briefSecurity = vi.fn<NonNullable<ExplainerPort["briefSecurity"]>>(() => new Promise<ExplainerResult<SecurityBriefingAI>>(done => { resolve = done; }));
  const { value } = createContext(briefSecurity);
  const hook = draw(value);
  await fire();
  expect(hook.result.current.kind).toBe("writing");
  const signal = briefSecurity.mock.calls[0]?.[1]?.signal;
  hook.context({ ...value, settings: { ...value.settings, explainer: { ...value.settings.explainer, provider: "chatgpt" } }, ai: { ...value.ai, availability: "not_connected" } });
  expect(signal?.aborted).toBe(true);
  await act(async () => { resolve(ANSWER); });
  expect(hook.result.current.kind).toBe("hidden");
});

it("bounds automatic calls per hour even when evidence changes repeatedly", async () => {
  const { value, report, briefSecurity } = createContext();
  const hook = draw(value);
  for (let i = 0; i < 12; i++) {
    hook.rerender({ snapshot: { ...BRIEFING, key: `changed-${i}` }, saved: report, busy: false });
    await fire();
  }
  expect(briefSecurity).toHaveBeenCalledTimes(ASSISTANT_BRIEFING_LIMITS.callsPerHour);
  await act(async () => { await vi.advanceTimersByTimeAsync(3_600_000); });
  hook.rerender({ snapshot: { ...BRIEFING, key: "next-hour" }, saved: report, busy: false });
  await fire();
  expect(briefSecurity).toHaveBeenCalledTimes(ASSISTANT_BRIEFING_LIMITS.callsPerHour + 1);
});

it("reuses a completed annotation when the same view is reopened", async () => {
  const { value, briefSecurity } = createContext();
  const first = draw(value);
  await fire();
  expect(first.result.current.kind).toBe("ready");
  first.unmount();
  const second = draw(value);
  await fire();
  expect(second.result.current.kind).toBe("ready");
  expect(briefSecurity).toHaveBeenCalledOnce();
});

it("discards pending and cached annotation content when the activity journal is cleared", async () => {
  const { value, briefSecurity } = createContext();
  const hook = draw(value);
  await fire();
  expect(hook.result.current.kind).toBe("ready");
  act(() => notifyJournalChanged(value.adapters.journal, true));
  expect(hook.result.current.kind).toBe("hidden");
  await fire();
  expect(briefSecurity).toHaveBeenCalledTimes(2);
});

it("aborts a slow request at the view deadline and discards its late result", async () => {
  let resolve!: (result: ExplainerResult<SecurityBriefingAI>) => void;
  const briefSecurity = vi.fn<NonNullable<ExplainerPort["briefSecurity"]>>(() => new Promise<ExplainerResult<SecurityBriefingAI>>(done => { resolve = done; }));
  const { value } = createContext(briefSecurity);
  const hook = draw(value);
  await fire();
  await act(async () => { await vi.advanceTimersByTimeAsync(ASSISTANT_BRIEFING_LIMITS.timeoutMs); });
  expect(briefSecurity.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(hook.result.current.kind).toBe("hidden");
  await act(async () => { resolve(ANSWER); });
  expect(hook.result.current.kind).toBe("hidden");
});
