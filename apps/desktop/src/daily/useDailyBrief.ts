import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CheckupInput, DailyHistory, DayInput, GuidedMemory, RuleId } from "@talos/core";
import { EMPTY_DAILY_HISTORY, MACOS_CATALOG, buildDayDocument, dayInputFor, hiddenRuleIds, localDayKey, toExplainerContext } from "@talos/core";
import type { Adapters } from "../adapters";
import { lastReport } from "../scan/machine";
import type { ScanController } from "../scan/useScan";
import type { AppSettings } from "../settings";
import { dailyNow } from "./clock";
import { dailyVersion, subscribeDaily } from "./record";

/** DESIGN-DAILY section 4, "When": the day has something to say about. */
export function dayIsEmpty(day: DayInput): boolean {
  return day.fixed + day.appeared + day.unreadable === 0 && day.changes === 0 && day.worst === "calm" && day.score === day.previousScore;
}

export interface DailyBriefDeps {
  readonly scan: Pick<ScanController, "scan" | "brief">;
  readonly adapters: Pick<Adapters, "daily" | "briefs">;
  readonly settings: Pick<AppSettings, "explainer" | "profile">;
  readonly memory: GuidedMemory;
  /** Unlicensed, the hidden items stay out of the model's context; absent reads as licensed until App passes it. */
  readonly licensed?: boolean;
}

/**
 * The daily call (docs/design/DESIGN-DAILY.md section 4), mounted once in App. It loads the history itself, keyed on the
 * report and the daily registry's version, so today's row exists only after the landing write settled; it then asks
 * useScan for the daily brief once per local day on a non-empty day. useScan queues it behind the plan brief (a
 * writing slot refuses it, and this effect runs again when that slot settles), refuses it while a person's request
 * runs, and never answers it busy. A store that cannot keep the file skips the call: the paragraph would be re-asked
 * on every launch otherwise.
 */
export function useDailyBrief({ scan, adapters, settings, memory, licensed = true }: DailyBriefDeps): void {
  const state = scan.scan;
  const report = lastReport(state);
  const reportId = report?.reportId ?? null;
  const version = useSyncExternalStore(subscribeDaily, dailyVersion, dailyVersion);
  const [history, setHistory] = useState<DailyHistory>(EMPTY_DAILY_HISTORY);
  const key = `${reportId ?? ""}|${version}`;
  const latest = useRef(key);
  useEffect(() => {
    latest.current = key;
    if (reportId === null) return;
    adapters.daily.load().then(
      (loaded) => {
        if (latest.current === key) setHistory(loaded);
      },
      () => {
        if (latest.current === key) setHistory(EMPTY_DAILY_HISTORY);
      },
    );
  }, [adapters.daily, key, reportId]);
  const ready = state.kind === "ready";
  const planKind = ready ? (state.brief.plan?.kind ?? null) : null;
  const dailyKey = ready ? (state.brief.daily?.key ?? null) : null;
  const { aiEnabled, provider } = settings.explainer;
  const persists = adapters.briefs.persists !== false;
  useEffect(() => {
    if (!ready || report === null || !aiEnabled || !persists || planKind === "writing") return;
    const doc = buildDayDocument(history, dailyNow());
    // The row exists only after recordDailyLanding settled; brief() queues the call behind a writing brief and refuses it on a store that cannot keep the file.
    if (doc.today === null || doc.today.checkups === 0) return;
    const dayKey = localDayKey(dailyNow());
    if (dailyKey === dayKey) return;
    const day = dayInputFor(doc);
    if (dayIsEmpty(day)) return;
    // The ids come from the report read here, so they always match it.
    const hidden = hiddenRuleIds(report, licensed);
    const input: CheckupInput = { moment: "daily", context: toExplainerContext(report, MACOS_CATALOG, settings.profile, Object.keys(memory.accepted) as RuleId[], undefined, hidden), stepRuleIds: [], fixedRuleIds: [], nextRuleId: null, previous: null, day };
    void scan.brief("daily", input, dayKey);
  }, [ready, report, history, aiEnabled, provider, persists, planKind, dailyKey, scan, settings.profile, memory, licensed]);
}
