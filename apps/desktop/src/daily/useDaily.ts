import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { DailyHistory, DailyReading, DayDocument, ScanReport, WatchState } from "@talos/core";
import { EMPTY_DAILY_HISTORY, buildDayDocument, localDayKey, readingFor } from "@talos/core";
import { useApp } from "../app/context";
import { DAILY } from "../guided/copy";
import { lastReport } from "../scan/machine";
import { useWatchController } from "../watch/watch-controller";
import { dailyNow, msUntilNextLocalMidnight } from "./clock";
import { dailyVersion, subscribeDaily } from "./record";

export interface Daily {
  readonly history: DailyHistory;
  readonly doc: DayDocument;
  /** null before the first row ever: the card is not drawn anywhere. */
  readonly reading: DailyReading | null;
  readonly watch: WatchState | null;
  readonly report: ScanReport | null;
}

/**
 * The day document and the reading for the screens (docs/design/DESIGN-DAILY.md section 3). The history
 * loads once per report, again after each daily write settles (the registry's version), and again
 * after each kept watch cycle (Rust writes the cycle row on its own), so the first day's card appears
 * once the landing write returns and "The watch didn't run." clears once it has. A rejected load is
 * the empty history. The document is rebuilt at local midnight and when the window becomes visible
 * again, so a window left open does not keep yesterday's row as today. No model call: section 4
 * queues the daily call here.
 */
export function useDaily(): Daily {
  const { adapters, scan, gate } = useApp();
  const watch = useWatchController().state;
  const report = lastReport(scan.scan);
  const reportId = report?.reportId ?? null;
  const version = useSyncExternalStore(subscribeDaily, dailyVersion, dailyVersion);
  const [history, setHistory] = useState<DailyHistory>(EMPTY_DAILY_HISTORY);
  const key = `${reportId ?? ""}|${version}|${watch?.cycleIndex ?? -1}`;
  const latest = useRef(key);
  const started = useRef<{ key: string; daily: typeof adapters.daily } | null>(null);
  useEffect(() => {
    latest.current = key;
    // StrictMode mounts the effect twice; the same key loads once.
    if (started.current !== null && started.current.key === key && started.current.daily === adapters.daily) return;
    started.current = { key, daily: adapters.daily };
    adapters.daily.load().then(
      (loaded) => {
        if (latest.current === key) setHistory(loaded);
      },
      () => {
        if (latest.current === key) setHistory(EMPTY_DAILY_HISTORY);
      },
    );
  }, [adapters.daily, key]);
  // The day key rolls over at local midnight while a screen stays mounted (section 2: today is localDayKey(now)).
  const [dayKey, setDayKey] = useState(() => localDayKey(dailyNow()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      setDayKey(localDayKey(dailyNow()));
      clearTimeout(timer);
      timer = setTimeout(refresh, msUntilNextLocalMidnight(dailyNow()));
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  const doc = useMemo(() => buildDayDocument(history, dailyNow()), [history, dayKey]);
  const licensed = gate.licensed;
  const reading = useMemo(() => readingFor(doc, watch, report, DAILY, licensed), [doc, watch, report, licensed]);
  return { history, doc, reading, watch, report };
}
