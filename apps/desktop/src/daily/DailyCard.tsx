import { useId } from "react";
import type { ReactNode } from "react";
import type { DailyReading, DailyWord, DayDocument, DayRow, RuleId, ScanReport, Tally } from "@talos/core";
import { drawnIds, hiddenCount, shiftDayKey, trendLabel } from "@talos/core";
import { ICONS, SEVERITY_ICONS } from "../app/icons";
import type { IconComponent, LucideIcon } from "../app/icons";
import { formatDayRow } from "../app/labels";
import { Icon } from "../components/Icon";
import { DAILY } from "../guided/copy";
import { guidedFor } from "../guided/plan";
import { TrendBars } from "./TrendBars";
import type { TrendBarRow } from "./TrendBars";

/**
 * The reading card (docs/design/DESIGN-DAILY.md section 3), in three sizes: `line` is the word line alone
 * (the plan screen), `card` the Overview's, `full` the week screen's. The score never sits on the
 * word line. In `full` the day rows sit between the week bars and the month bars, as the section 3
 * mock-ups draw them. Every string is DAILY's; nothing here comes from a model.
 */

export type DailyCardSize = "line" | "card" | "full";

export interface DailyCardProps {
  readonly size: DailyCardSize;
  readonly reading: DailyReading;
  readonly doc: DayDocument;
  /** The open line needs the screen's tally; null omits it. */
  readonly tally: Tally | null;
  readonly report: ScanReport | null;
  /** "Your week", card size only. */
  onWeek?(): void;
  /** "Show me", full size only, on a live look or act. */
  onShowMe?(kind: "act" | "look"): void;
  /** Section 4's paragraph, rendered under everything authored; nothing passes it yet. */
  readonly model?: ReactNode;
}

/** The kit icon for each word; the act icon is the critical one. */
export function dailyIcon(kind: DailyWord): IconComponent | LucideIcon {
  switch (kind) {
    case "look":
      return ICONS.info;
    case "act":
      return SEVERITY_ICONS.critical;
    case "fog":
      return ICONS.question;
    case "calm":
    case "checked":
    case "none":
      return ICONS.checkup;
  }
}

/** The item's one name: the finding's headline, else the catalog's guided headline. */
function headlineOf(report: ScanReport, ruleId: RuleId): string {
  return report.findings.find((f) => f.ruleId === ruleId)?.headline ?? guidedFor(ruleId).headline;
}

/** "Still open: {first drawn to fix}.", "{n} things still open." when every one is hidden, "Put off: {first drawn put off}." when nothing else is open, "All checks held.", or null. */
export function openLine(tally: Tally | null, report: ScanReport | null): string | null {
  if (tally === null || report === null) return null;
  // An unscored check-up (nothing read) has nothing to say about what is open.
  if (report.score.value === null) return null;
  if (report.score.counts.fail === 0) return DAILY.allHeld;
  // A hidden item is never named; the count equals the band's (DESIGN-TIERS 3.1).
  const [open] = drawnIds(tally.toFix, tally);
  if (open !== undefined) return DAILY.stillOpen.replace("{headline}", headlineOf(report, open));
  const locked = hiddenCount(tally.toFix, tally);
  if (locked > 0) return locked === 1 ? DAILY.stillOpenCountOne : DAILY.stillOpenCount.replace("{n}", String(locked));
  const [later] = drawnIds(tally.setAside.later, tally);
  if (later !== undefined) return DAILY.putOff.replace("{headline}", headlineOf(report, later));
  return null;
}

/** The slots as bar rows, with the date of a missing day filled in from today's key. */
export function barRows(slots: readonly (DayRow | null)[], todayKey: string): TrendBarRow[] {
  const n = slots.length;
  return slots.map((row, index) => (row === null ? { date: shiftDayKey(todayKey, index - (n - 1)), score: null, grade: null } : { date: row.date, score: row.score, grade: row.grade }));
}

/** The plan screen and the chat opening draw the line: not before the first row, not without a word today, not on an act-now day (the fishy flow is the path). */
export function drawsDailyLine(reading: DailyReading | null): reading is DailyReading {
  return reading !== null && reading.kind !== "act" && reading.kind !== "none";
}

/** The `line` size alone: one p.guided-daily with the kit icon, the word and the clause, never a control. */
export function DailyLine({ reading }: { reading: DailyReading }) {
  const act = reading.kind === "act";
  return (
    <p className="guided-daily">
      <Icon icon={dailyIcon(reading.kind)} size={16} className={act ? "daily-word-icon daily-act" : "daily-word-icon"} />
      <span className={act ? "daily-word daily-act" : "daily-word"}>{reading.word}</span>
      <span className="daily-clause">{reading.clause}</span>
    </p>
  );
}

export function DailyCard({ size, reading, doc, tally, report, onWeek, onShowMe, model }: DailyCardProps) {
  const labelId = useId();
  const act = reading.kind === "act";
  // Rows exist but none today: no word, so the line is nothing and the card opens on the held line.
  const wordless = reading.kind === "none";
  const icon = dailyIcon(reading.kind);
  if (size === "line") return wordless ? null : <DailyLine reading={reading} />;
  const open = openLine(tally, report);
  const score = reading.scoreLine === null ? null : reading.moveLine === null ? reading.scoreLine : `${reading.scoreLine} ${reading.moveLine}`;
  const weekRows = barRows(doc.week, doc.todayKey);
  return (
    <section className="card daily-card" data-daily={reading.kind} aria-labelledby={labelId}>
      {!wordless && (
        <p id={labelId} className="daily-word-line">
          <Icon icon={icon} size={20} className={act ? "daily-word-icon daily-act" : "daily-word-icon"} />
          <span className={act ? "daily-word daily-act" : "daily-word"}>{reading.word}</span>
          <span className="daily-clause">{reading.clause}</span>
        </p>
      )}
      {size === "full" && reading.showMe !== null && (
        <button type="button" className="guided-link" onClick={() => onShowMe?.(reading.showMe ?? "look")}>
          {DAILY.showMe}
        </button>
      )}
      {reading.held !== null && (
        <p id={wordless ? labelId : undefined} className="daily-held">
          {reading.held}
        </p>
      )}
      {open !== null && <p className="daily-open">{open}</p>}
      {score !== null && <p className="daily-score">{score}</p>}
      {reading.fogLine !== null && <p className="daily-fog">{reading.fogLine}</p>}
      <div className="daily-week">
        {size === "full" && <p className="daily-week-label">{DAILY.thisWeek}</p>}
        <TrendBars rows={weekRows} label={trendLabel(doc, DAILY, 7)} height={56} today={doc.today !== null} />
      </div>
      {size === "full" && (
        <>
          <ul className="daily-day-rows">
            {reading.dayRows.map((row) => (
              <li key={row.date} className="daily-day-row">
                <span className="daily-day-date">{formatDayRow(row.date)}</span>
                {" · "}
                <span className="daily-day-word">{row.word}</span>
                {" · "}
                <span className="daily-day-score">{row.score}</span>
                {row.note !== null && (
                  <>
                    {" · "}
                    <span className="daily-day-note">{row.note}</span>
                  </>
                )}
              </li>
            ))}
          </ul>
          <p className="daily-month-label">{DAILY.thisMonth}</p>
          <TrendBars rows={barRows(doc.month, doc.todayKey)} label={trendLabel(doc, DAILY, 30)} height={72} today={doc.today !== null} />
        </>
      )}
      {/* DESIGN-DAILY section 4: the model paragraph lands here, under everything authored; no badge since 2026-10-18. */}
      {model !== undefined && model !== null && <div className="daily-model">{model}</div>}
      {size === "card" && (
        <button type="button" className="link-button" onClick={onWeek}>
          {DAILY.week}
        </button>
      )}
    </section>
  );
}
