import { useCallback, useReducer, useRef, useState } from "react";
import type { Dispatch, MutableRefObject } from "react";
import type {
  AiAvailability,
  Checkup,
  CheckupInput,
  ExplainerContext,
  ExplainerFailure,
  ExplainerPort,
  ExplainerResult,
  Explanation,
  FixChoice,
  Prioritisation,
  RuleId,
  ScanReport,
  SectionKey,
  SystemState,
} from "@talos/core";
import { localDayKey, validateCheckup } from "@talos/core";
import type { Adapters } from "../adapters";
import type { BriefStore, StoredBrief } from "../adapters/brief-store";
import { dailyNow } from "../daily/clock";
import { runCheckup } from "./checkup";
import { briefCallAllowed, initialScanState, lastReport, reduce, replaceSection, survivingExplanations, survivingPriority } from "./machine";
import type { BriefMoment, BriefProvider, ExplainCache, ExplainTarget, ScanAction, ScanError, ScanState } from "./machine";
import type { AiController } from "./useAiAvailability";
import { useFixActions } from "./useFix";
import { noteReportWhy } from "../journal/record";
import type { WatchSpec } from "./useFix";

/** The collector has its own 60 s budget; this guards against a hung invoke. */
export const SCAN_BUDGET_MS = 60_000;

export const RECHECK_FAILED_NOTICE = "That section could not be read again. The earlier result still stands.";
export const RECHECK_TIMEOUT_NOTICE = "That section took too long to read again. The earlier result still stands.";
/** Shown when a cancelled rescan returns to the report it interrupted. */
export const SCAN_CANCELLED_NOTICE = "You cancelled the check-up. Your earlier results are still here.";
export const SAVE_FAILED_NOTICE = "The report could not be saved for next time.";
export const BACKGROUND_STOPPING_NOTICE = "The previous AI request is still stopping. Wait a moment, then try again.";
export const BACKGROUND_STOPPING_MS = 3_000;

/** A cancelled background provider did not release its shared AI slot in time. */
export class BackgroundStoppingError extends Error {
  readonly code = "background_stopping";

  constructor() {
    super(BACKGROUND_STOPPING_NOTICE);
    this.name = "BackgroundStoppingError";
  }
}

export interface ScanDeps {
  readonly adapters: Pick<Adapters, "systemState" | "reports" | "fixes">;
  engine(state: SystemState): ScanReport;
  createExplainer(): Promise<ExplainerPort>;
  toContext(report: ScanReport): ExplainerContext;
  /** last-brief.json: the plan reading and the day's paragraph (DESIGN-AI-PRESENCE section 3). */
  readonly briefs: BriefStore;
  /** The availability gate a brief waits on, and where a provider failure is reported. */
  readonly ai: Pick<AiController, "report" | "probe" | "availability">;
  /** The chosen provider while the AI switch is on; null with AI off. */
  provider(): BriefProvider | null;
}

/** The failures that changed the provider's state; the AI controller hears them without a probe. */
const STATE_FAILURES: readonly ExplainerFailure[] = ["needs_sign_in", "limit_reached", "provider_unavailable"];
/** A daily failure for these reasons is the landing's, not the day's: the file keeps no null for it. */
const DAILY_RETRY_REASONS: readonly ExplainerFailure[] = ["cancelled", "busy"];

export interface FixActions {
  previewFix(ruleId: RuleId, choice: FixChoice): Promise<void>;
  applyFix(passphrase?: string): Promise<void>;
  /** A fix-all plan for the guided batch step; a refusal lands in a failed single sheet on the first id. */
  previewBatch(ruleIds: readonly RuleId[]): Promise<void>;
  /** Runs the previewed batch, rechecks its union of sections once, and records a verdict per item. */
  applyBatch(): Promise<void>;
  /** Aborts a running apply; in the confirm or a settled phase it closes the sheet. */
  cancelFix(): void;
  dismissFix(): void;
  /** With `watch`, the sections and interval come from the caller and an in_app rule is watched too. */
  startWatch(ruleId: RuleId, watch?: WatchSpec): void;
  stopWatch(): void;
  /** Finder reveal, then the watcher for that rule. */
  reveal(ruleId: RuleId, choice: FixChoice): Promise<void>;
}

export interface ScanController extends FixActions {
  readonly scan: ScanState;
  /** A short notice for things that failed without changing the report. */
  readonly notice: string | null;
  dismissNotice(): void;
  /** Clears a failed scan back to idle, keeping the last report. */
  dismissFailure(): void;
  loadLast(): Promise<void>;
  start(): Promise<void>;
  /** Stops the collect, or discards an unpresented report; either way the earlier results come back. */
  cancel(): void;
  /** Presentation steps the pacer drives. */
  revealRow(): void;
  markPreparing(): void;
  /** presenting -> ready; the explain cache resets here. */
  present(): Promise<void>;
  recheck(keys: readonly SectionKey[]): Promise<void>;
  /** One explanation at a time: a tap while another runs waits its turn, in tap order (busy slots and "later", 2026-10-18). */
  explain(ruleId: RuleId): Promise<void>;
  prioritise(): Promise<void>;
  /** Stops the in-flight explain or prioritise and drops what waited behind it. Never lands in failed. */
  stopExplain(): void;
  /** Stop on a waiting explanation: it leaves the queue; the running one goes on. */
  dequeueExplain(ruleId: RuleId): void;
  /**
   * Reads last-brief.json once per landed plan: the plan slot is re-validated and served when its key and provider
   * match, the daily slot when its day is today. landed() calls it before the plan brief, whatever the plan holds.
   */
  loadBriefs(planKey: string, stepRuleIds: readonly RuleId[]): Promise<void>;
  /**
   * One app-started checkup call (DESIGN-AI-PRESENCE section 3). Refused silently when the scan is not ready,
   * the slot already holds this key, another brief writes, a person request runs, AI is off or not available,
   * or the cap is reached. Never retried.
   */
  brief(moment: BriefMoment, input: CheckupInput, key: string): Promise<void>;
  /** The person's request wins: a running brief is aborted and awaited, then `run` starts; no brief starts meanwhile. */
  withPersonRequest<T>(run: () => Promise<T>): Promise<T>;
  /** A passive annotation gets one slot and yields to check-up briefs and person requests. */
  withBackgroundRequest<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T | null>;
  /** AI off, a provider change, Disconnect, Reset: the slots go and a running brief is stopped. */
  clearBriefs(): Promise<void>;
}

/** What the fix and watch actions share with the scan hook. */
export interface ScanInternals {
  readonly deps: ScanDeps;
  readonly dispatch: Dispatch<ScanAction>;
  readonly scanRef: MutableRefObject<ScanState>;
  readonly cacheRef: MutableRefObject<ExplainCache>;
  /** Bumped by every scan start; a recheck that began under an older value drops its result. */
  readonly generation: MutableRefObject<number>;
  setNotice(text: string | null): void;
  saveLast(report: ScanReport): Promise<void>;
}

const SCAN_ERRORS: readonly ScanError[] = ["cancelled", "timeout", "collector_crashed", "schema_mismatch"];

/** The Tauri adapter throws a ScanError with a kind; anything else falls back to message matching. */
function scanErrorKind(error: unknown): ScanError | null {
  if (typeof error !== "object" || error === null || !("kind" in error)) return null;
  const kind = (error as { kind: unknown }).kind;
  return typeof kind === "string" && (SCAN_ERRORS as readonly string[]).includes(kind) ? (kind as ScanError) : null;
}

export function classifyScanError(error: unknown, timedOut: boolean, aborted: boolean): ScanError {
  if (timedOut) return "timeout";
  if (aborted) return "cancelled";
  const kind = scanErrorKind(error);
  if (kind !== null) return kind;
  const text = (error instanceof Error ? error.message : String(error)).toLowerCase();
  if (text.includes("cancel")) return "cancelled";
  if (text.includes("timeout") || text.includes("timed out")) return "timeout";
  if (text.includes("schema") || text.includes("systemstate") || text.includes("invalid") || text.includes("expected")) {
    return "schema_mismatch";
  }
  return "collector_crashed";
}

export class DeadlineError extends Error {}

/** Rejects with DeadlineError when `promise` has not settled within `ms`. */
export function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new DeadlineError("deadline")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

const EMPTY_CACHE: ExplainCache = { byRule: {}, order: null, priority: null };

export function useScan(deps: ScanDeps): ScanController {
  const [scan, rawDispatch] = useReducer(reduce, initialScanState);
  const scanRef = useRef<ScanState>(scan);
  // The ref follows every dispatch at once, so a second call in the same tick sees the new state.
  const dispatch = useCallback((action: ScanAction) => {
    scanRef.current = reduce(scanRef.current, action);
    rawDispatch(action);
  }, []);
  const abortRef = useRef<AbortController | null>(null);
  const recheckAbortRef = useRef<AbortController | null>(null);
  const explainAbortRef = useRef<AbortController | null>(null);
  const cacheRef = useRef<ExplainCache>(EMPTY_CACHE);
  const generation = useRef(0);
  const [notice, setNotice] = useState<string | null>(null);
  // The brief in flight, the file read for this landed plan, what the file holds, and the person requests running.
  const briefRunRef = useRef<{ controller: AbortController; promise: Promise<void> } | null>(null);
  const briefLoadRef = useRef<{ report: ScanReport; promise: Promise<void> } | null>(null);
  const storedRef = useRef<StoredBrief | null>(null);
  const personBusyRef = useRef(0);
  const personChainRef = useRef<Promise<void>>(Promise.resolve());
  const probeRef = useRef<Promise<AiAvailability> | null>(null);
  const backgroundRunRef = useRef<{ controller: AbortController; promise: Promise<void>; provider: BriefProvider } | null>(null);

  const abortBackgroundRequest = useCallback(() => {
    const running = backgroundRunRef.current;
    running?.controller.abort();
  }, []);

  const stopBackgroundRequest = useCallback(async () => {
    const running = backgroundRunRef.current;
    if (running === null) return;
    running.controller.abort();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<"deadline">((resolve) => {
      timer = setTimeout(() => resolve("deadline"), BACKGROUND_STOPPING_MS);
    });
    const settled = await Promise.race([running.promise.then(() => "settled" as const), deadline]);
    if (timer !== undefined) clearTimeout(timer);
    if (settled === "deadline") throw new BackgroundStoppingError();
  }, []);

  const stopBriefRequest = useCallback(async () => {
    const running = briefRunRef.current;
    if (running === null) return;
    running.controller.abort();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<"deadline">((resolve) => {
      timer = setTimeout(() => resolve("deadline"), BACKGROUND_STOPPING_MS);
    });
    const settled = await Promise.race([running.promise.then(() => "settled" as const), deadline]);
    if (timer !== undefined) clearTimeout(timer);
    if (settled === "deadline") throw new BackgroundStoppingError();
  }, []);

  const dismissNotice = useCallback(() => setNotice(null), []);
  const dismissFailure = useCallback(() => dispatch({ type: "failure_dismissed" }), [dispatch]);

  const saveLast = useCallback(
    async (report: ScanReport) => {
      try {
        await deps.adapters.reports.saveLast(report);
      } catch {
        setNotice(SAVE_FAILED_NOTICE);
      }
    },
    [deps],
  );

  const loadLast = useCallback(async () => {
    try {
      const report = await deps.adapters.reports.loadLast();
      dispatch({ type: "last_loaded", report });
    } catch {
      dispatch({ type: "last_loaded", report: null });
    }
  }, [deps, dispatch]);

  const start = useCallback(async () => {
    const current = scanRef.current;
    if (current.kind === "collecting" || current.kind === "evaluating" || current.kind === "presenting") return;
    const last = lastReport(current);
    const controller = new AbortController();
    abortRef.current = controller;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, SCAN_BUDGET_MS);
    generation.current += 1;
    recheckAbortRef.current?.abort();
    explainAbortRef.current?.abort();
    dispatch({ type: "scan_started", startedAt: new Date().toISOString() });
    try {
      // Local collection must not wait for a provider that ignores its abort signal.
      // The provider keeps the AI slot until it settles, so no overlapping model call starts.
      abortBackgroundRequest();
      if (controller.signal.aborted) throw new Error("cancelled");
      const state = await deps.adapters.systemState.collect({
        signal: controller.signal,
        onProgress: (progress) => dispatch({ type: "section_progress", key: progress.key, status: progress.status }),
      });
      clearTimeout(timer);
      dispatch({ type: "collected", state });
      // The pacer reveals the report row by row; nothing is saved or reset until it is presented.
      dispatch({ type: "evaluated", report: deps.engine(state) });
    } catch (error) {
      clearTimeout(timer);
      const kind = classifyScanError(error, timedOut, controller.signal.aborted);
      dispatch({ type: "collect_failed", error: kind, last });
      // The machine goes back to the interrupted report; the banner for a failed scan does not show, so say it here.
      if (kind === "cancelled" && (current.kind === "ready" || current.kind === "rechecking")) setNotice(SCAN_CANCELLED_NOTICE);
    } finally {
      abortRef.current = null;
    }
  }, [deps, dispatch, abortBackgroundRequest]);

  const cancel = useCallback(() => {
    const current = scanRef.current;
    if (current.kind === "presenting") {
      dispatch({ type: "presentation_cancelled" });
      if (current.previous !== null) setNotice(SCAN_CANCELLED_NOTICE);
      return;
    }
    abortRef.current?.abort();
  }, [dispatch]);

  const revealRow = useCallback(() => dispatch({ type: "row_revealed" }), [dispatch]);
  const markPreparing = useCallback(() => dispatch({ type: "preparing" }), [dispatch]);

  const present = useCallback(async () => {
    const current = scanRef.current;
    if (current.kind !== "presenting") return;
    cacheRef.current = EMPTY_CACHE;
    dispatch({ type: "presented" });
    noteReportWhy("landing");
    await saveLast(current.report);
  }, [saveLast, dispatch]);

  const recheck = useCallback(
    async (keys: readonly SectionKey[]) => {
      for (const key of keys) {
        const current = scanRef.current;
        if (current.kind !== "ready") return;
        const gen = generation.current;
        const controller = new AbortController();
        recheckAbortRef.current = controller;
        dispatch({ type: "recheck_started", key });
        try {
          // The deadline hands control back if the collector hangs; the signal tells it to stop.
          const section = await withDeadline(
            deps.adapters.systemState.collectSection(key, { signal: controller.signal }),
            SCAN_BUDGET_MS,
          );
          if (generation.current !== gen) return;
          const state = replaceSection(current.state, key, section);
          const report = deps.engine(state);
          // Explanations and the suggested order for rules that do not depend on this section still hold.
          const byRule = survivingExplanations(cacheRef.current.byRule, report, key);
          const kept = survivingPriority(cacheRef.current.order, cacheRef.current.priority, report, [key]);
          cacheRef.current = { byRule, ...kept };
          dispatch({ type: "recheck_done", state, report, byRule, ...kept });
          noteReportWhy("recheck");
          await saveLast(report);
        } catch (error) {
          if (error instanceof DeadlineError) controller.abort();
          if (generation.current !== gen) return;
          dispatch({ type: "recheck_failed", ...cacheRef.current });
          setNotice(error instanceof DeadlineError ? RECHECK_TIMEOUT_NOTICE : RECHECK_FAILED_NOTICE);
          return;
        } finally {
          if (recheckAbortRef.current === controller) recheckAbortRef.current = null;
        }
      }
    },
    [deps, saveLast, dispatch],
  );

  const stopExplain = useCallback(() => {
    explainAbortRef.current?.abort();
  }, []);

  const withPersonRequest = useCallback(
    async <T,>(run: () => Promise<T>): Promise<T> => {
      // Counted before any wait, so no brief starts while a request is queued.
      personBusyRef.current += 1;
      let release: () => void = () => undefined;
      try {
        await stopBackgroundRequest();
        // Claude's plan has a queue in Rust; every other provider takes one person request at a time here.
        if (deps.provider() !== "claude_plan") {
          const prev = personChainRef.current;
          const gate = new Promise<void>((resolve) => {
            release = resolve;
          });
          personChainRef.current = prev.then(() => gate);
          await prev;
        }
        await stopBriefRequest();
        return await run();
      } finally {
        release();
        personBusyRef.current -= 1;
      }
    },
    [deps, stopBackgroundRequest, stopBriefRequest],
  );

  const withBackgroundRequest = useCallback(async <T,>(run: (signal: AbortSignal) => Promise<T>): Promise<T | null> => {
    const current = scanRef.current;
    const provider = deps.provider();
    if (current.kind !== "ready" || provider === null || deps.ai.availability !== "available"
      || personBusyRef.current > 0 || current.explain.kind === "running" || briefRunRef.current !== null
      || backgroundRunRef.current !== null || current.brief.plan?.kind === "writing"
      || current.brief.end?.kind === "writing" || current.brief.daily?.kind === "writing") return null;
    const controller = new AbortController();
    const work = Promise.resolve().then(() => run(controller.signal));
    const settled = work.then(() => undefined, () => undefined);
    backgroundRunRef.current = { controller, promise: settled, provider };
    try {
      const result = await work;
      const after = scanRef.current;
      if (controller.signal.aborted || deps.provider() !== provider || after.kind !== "ready" || after.report !== current.report) return null;
      return result;
    } catch {
      return null;
    } finally {
      if (backgroundRunRef.current?.promise === settled) backgroundRunRef.current = null;
    }
  }, [deps]);

  // The next waiting explanation is started by runExplain after a settle; the function is set once explain() exists.
  const drainRef = useRef<(target: RuleId, rest: readonly ExplainTarget[]) => void>(() => undefined);

  /** Runs one explainer call against the held report and settles the explain state; `queued` carries the taps still waiting. */
  const runExplain = useCallback(
    async <T,>(
      target: RuleId | "prioritise",
      call: (explainer: ExplainerPort, signal: AbortSignal, onPartial: (partial: Partial<T>) => void) => Promise<ExplainerResult<T>>,
      onValue: (value: T, report: ScanReport) => void,
      queued: readonly ExplainTarget[] = [],
    ): Promise<ExplainerResult<T>> => {
      const current = scanRef.current;
      if (current.kind !== "ready") {
        // A stored report with no live scan can still be asked about; nothing streams into the machine.
        if (lastReport(current) === null) return { ok: false, reason: "not_configured" };
        const controller = new AbortController();
        explainAbortRef.current = controller;
        try {
          return await withPersonRequest(async () =>
            controller.signal.aborted ? { ok: false, reason: "cancelled" } : call(await deps.createExplainer(), controller.signal, () => undefined),
          );
        } catch {
          return { ok: false, reason: "unknown" };
        } finally {
          if (explainAbortRef.current === controller) explainAbortRef.current = null;
        }
      }
      if (current.explain.kind === "running") return { ok: false, reason: "busy" };
      const controller = new AbortController();
      explainAbortRef.current = controller;
      dispatch({ type: "explain_started", target, queued });
      const onPartial = (partial: Partial<T>) => {
        if (controller.signal.aborted) return;
        dispatch({ type: "explain_partial", target, partial: partial as Partial<Explanation> });
      };
      let result: ExplainerResult<T>;
      try {
        // A Stop while queued settles here without a port call.
        result = await withPersonRequest(async () =>
          controller.signal.aborted ? { ok: false, reason: "cancelled" } : call(await deps.createExplainer(), controller.signal, onPartial),
        );
      } catch {
        result = { ok: false, reason: "unknown" };
      } finally {
        if (explainAbortRef.current === controller) explainAbortRef.current = null;
      }
      const after = scanRef.current;
      if (after.kind !== "ready" || after.report !== current.report) return result;
      // The queue lives on the running state, so it is read before the settle replaces it; Stop ends the running one and the next waiting tap starts.
      const waiting = after.explain.kind === "running" ? (after.explain.queued ?? []) : [];
      const drain = () => {
        const pending = waiting.filter((t): t is RuleId => t !== "prioritise" && cacheRef.current.byRule[t] === undefined);
        const [next, ...rest] = pending;
        if (next !== undefined) drainRef.current(next, rest);
      };
      if (controller.signal.aborted) {
        dispatch({ type: "explain_cancelled" });
        drain();
        return { ok: false, reason: "cancelled" };
      }
      if (result.ok) {
        onValue(result.value, current.report);
        dispatch({ type: "explain_ready", ...cacheRef.current });
      } else {
        dispatch({ type: "explain_failed", reason: result.reason, target, ...cacheRef.current });
      }
      drain();
      return result;
    },
    [deps, dispatch, withPersonRequest],
  );

  const explainWith = useCallback(
    async (ruleId: RuleId, rest: readonly ExplainTarget[]) => {
      const current = scanRef.current;
      if (current.kind !== "ready") return;
      // A cached id is shown at once, unless a run is on: then it is already readable from the running state's `from`.
      if (cacheRef.current.byRule[ruleId] !== undefined) {
        if (current.explain.kind !== "running") dispatch({ type: "explain_ready", ...cacheRef.current });
        return;
      }
      // The reducer refuses a duplicate and the running target, so the queue is bounded by the rules on screen.
      if (current.explain.kind === "running") {
        dispatch({ type: "explain_queued", target: ruleId });
        return;
      }
      await runExplain<Explanation>(
        ruleId,
        (explainer, signal, onPartial) => explainer.explain({ context: deps.toContext(current.report), ruleId }, { signal, onPartial }),
        (value) => {
          cacheRef.current = { ...cacheRef.current, byRule: { ...cacheRef.current.byRule, [ruleId]: value } };
        },
        rest,
      );
    },
    [deps, runExplain, dispatch],
  );
  drainRef.current = (target, rest) => void explainWith(target, rest);
  const explain = useCallback(async (ruleId: RuleId) => explainWith(ruleId, []), [explainWith]);
  const dequeueExplain = useCallback((ruleId: RuleId) => dispatch({ type: "explain_dequeued", target: ruleId }), [dispatch]);

  const prioritise = useCallback(async () => {
    const current = scanRef.current;
    if (current.kind !== "ready") return;
    await runExplain<Prioritisation>(
      "prioritise",
      (explainer, signal, onPartial) => explainer.prioritise({ context: deps.toContext(current.report) }, { signal, onPartial }),
      (value, report) => {
        // Findings the model did not see follow its order, in points order.
        const named = new Set<string>(value.order);
        const omitted = report.findings.filter((f) => f.status !== "unknown" && !named.has(f.ruleId)).map((f) => f.ruleId);
        cacheRef.current = { ...cacheRef.current, order: [...value.order, ...omitted], priority: value };
      },
    );
  }, [deps, runExplain]);

  /** Writes the file with one slot replaced; the other slot is what the last load or save held. */
  const saveStored = useCallback(
    async (patch: Partial<Pick<StoredBrief, "plan" | "daily">>) => {
      const next: StoredBrief = { version: 1, plan: storedRef.current?.plan ?? null, daily: storedRef.current?.daily ?? null, ...patch };
      storedRef.current = next;
      try {
        await deps.briefs.save(next);
      } catch {
        // The file is a convenience; the slot on screen stands.
      }
    },
    [deps],
  );

  const loadBriefs = useCallback(
    async (planKey: string, stepRuleIds: readonly RuleId[]) => {
      const current = scanRef.current;
      if (current.kind !== "ready") return;
      // StrictMode runs landed() once, but a rebuild on the same report must not read the file twice.
      if (briefLoadRef.current !== null && briefLoadRef.current.report === current.report) return briefLoadRef.current.promise;
      const promise = (async () => {
        let stored: StoredBrief | null = null;
        try {
          stored = await deps.briefs.load();
        } catch {
          stored = null;
        }
        storedRef.current = stored;
        const after = scanRef.current;
        if (stored === null || after.kind !== "ready" || after.report !== current.report) return;
        const provider = deps.provider();
        const plan = stored.plan;
        if (plan !== null && plan.planKey === planKey && plan.provider === provider && after.brief.plan === null) {
          // Re-validated on load, so an edited file is dropped, not shown.
          const checked = validateCheckup({ summary: plan.summary ?? "", stepLines: plan.stepLines }, after.report, { moment: "plan", stepRuleIds });
          if (checked.ok) dispatch({ type: "brief_ready", moment: "plan", key: planKey, value: checked.value, provider: plan.provider, fromFile: true });
        }
        const daily = stored.daily;
        const dayKey = localDayKey(dailyNow());
        if (daily !== null && daily.dayKey === dayKey && daily.provider === provider && after.brief.daily === null) {
          const checked = daily.summary === null ? null : validateCheckup({ summary: daily.summary, stepLines: [] }, after.report, { moment: "daily", stepRuleIds: [] });
          // A null summary is the day's failed call: the slot reads failed and no call follows today.
          if (checked !== null && checked.ok) dispatch({ type: "brief_ready", moment: "daily", key: dayKey, value: checked.value, provider: daily.provider, fromFile: true });
          else dispatch({ type: "brief_failed", moment: "daily", key: dayKey, reason: "rejected_output" });
        }
      })();
      briefLoadRef.current = { report: current.report, promise };
      return promise;
    },
    [deps, dispatch],
  );

  /** The hard refusals, checked before and after every await: a new landing, a slot with this key, a person's request, an explanation running, the cap. */
  const briefRefused = (moment: BriefMoment, key: string, report: ScanReport): boolean => {
    const current = scanRef.current;
    if (current.kind !== "ready" || current.report !== report) return true;
    const slot = current.brief[moment];
    if (slot !== null && slot.key === key) return true;
    if (personBusyRef.current > 0 || current.explain.kind === "running" || backgroundRunRef.current !== null) return true;
    return !briefCallAllowed(current.brief, moment);
  };

  const briefWriting = (): boolean => {
    const current = scanRef.current;
    return current.kind === "ready" && (current.brief.plan?.kind === "writing" || current.brief.end?.kind === "writing" || current.brief.daily?.kind === "writing");
  };


  const brief = useCallback(
    async (moment: BriefMoment, input: CheckupInput, key: string) => {
      const current = scanRef.current;
      if (current.kind !== "ready") return;
      const report = current.report;
      if (briefRefused(moment, key, report)) return;
      const provider = deps.provider();
      if (provider === null) return;
      // The file first: a slot it serves makes no call.
      const load = briefLoadRef.current;
      if (load !== null && load.report === report) await load.promise;
      // The load has settled, so a store that cannot keep the file is known: no daily call for a slot that would be lost.
      if (moment === "daily" && deps.briefs.persists === false) return;
      // An app brief in flight: this one queues behind it, one rule for the end and the daily call; no await when nothing runs.
      for (let run = briefRunRef.current; run !== null; run = briefRunRef.current) await run.promise;
      if (briefRefused(moment, key, report) || briefWriting()) return;
      // The gate is asynchronous: on a cold launch nothing has probed yet, and two briefs share the one probe.
      const state = deps.ai.availability ?? (await (probeRef.current ??= deps.ai.probe().finally(() => {
        probeRef.current = null;
      })));
      for (let run = briefRunRef.current; run !== null; run = briefRunRef.current) await run.promise;
      if (state !== "available" || briefRefused(moment, key, report) || briefWriting() || deps.provider() !== provider) return;
      const controller = new AbortController();
      dispatch({ type: "brief_started", moment, key, provider });
      const call = (async (): Promise<ExplainerResult<Checkup>> => {
        try {
          return await runCheckup(await deps.createExplainer(), input, { signal: controller.signal, onPartial: () => undefined });
        } catch {
          return { ok: false, reason: "unknown" };
        }
      })();
      const promise = call.then(() => undefined);
      briefRunRef.current = { controller, promise };
      let result = await call;
      if (briefRunRef.current?.promise === promise) briefRunRef.current = null;
      // A new landing or a stale key: the result is discarded.
      const after = scanRef.current;
      if (after.kind !== "ready") return;
      const slot = after.brief[moment];
      if (slot === null || slot.key !== key || slot.kind !== "writing") return;
      if (controller.signal.aborted) result = { ok: false, reason: "cancelled" };
      if (result.ok) {
        dispatch({ type: "brief_ready", moment, key, value: result.value, provider, fromFile: false });
        const writtenAt = new Date().toISOString();
        if (moment === "plan") void saveStored({ plan: { planKey: key, provider, summary: result.value.summary, stepLines: result.value.stepLines, writtenAt } });
        if (moment === "daily") void saveStored({ daily: { dayKey: key, provider, summary: result.value.summary, writtenAt } });
        return;
      }
      dispatch({ type: "brief_failed", moment, key, reason: result.reason });
      if (STATE_FAILURES.includes(result.reason)) deps.ai.report({ state: result.reason as AiAvailability, until: null });
      // A failed day is written as null so a relaunch does not ask again; a cancelled or busy landing is not the day's.
      if (moment === "daily" && !DAILY_RETRY_REASONS.includes(result.reason)) void saveStored({ daily: { dayKey: key, provider, summary: null, writtenAt: new Date().toISOString() } });
    },
    [deps, dispatch, saveStored],
  );

  const clearBriefs = useCallback(async () => {
    briefRunRef.current?.controller.abort();
    abortBackgroundRequest();
    storedRef.current = null;
    dispatch({ type: "brief_cleared" });
  }, [dispatch, abortBackgroundRequest]);

  const fixActions = useFixActions({ deps, dispatch, scanRef, cacheRef, generation, setNotice, saveLast });

  return {
    scan,
    notice,
    dismissNotice,
    dismissFailure,
    loadLast,
    start,
    cancel,
    revealRow,
    markPreparing,
    present,
    recheck,
    explain,
    prioritise,
    stopExplain,
    dequeueExplain,
    loadBriefs,
    brief,
    withPersonRequest,
    withBackgroundRequest,
    clearBriefs,
    ...fixActions,
  };
}
