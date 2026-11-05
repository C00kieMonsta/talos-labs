import { useId } from "react";
import type { Grade } from "@talos/core";
import { GRADE_LABELS, formatDayRow } from "../app/labels";
import { DAILY } from "../guided/copy";

/**
 * The score bars (docs/design/DESIGN-DAILY.md section 3, "The bars"). An inline SVG on a fixed 0 to 100
 * scale, one slot per day, each bar a rect drawn at its final height so the title and the label
 * are true from the first frame. The svg is the column wide and exactly `height` px tall: no
 * viewBox, so the bars, the baseline and the value stay in px whatever the column. Each slot is
 * placed by a percentage x and shifted left by half the bar through a `<g>` (the rect's own
 * transform is owned by the bar-grow animation). Motion is CSS only (daily.css); no timer here.
 */

export interface TrendBarRow {
  readonly date: string;
  readonly score: number | null;
  readonly grade: Grade | null;
}

export interface TrendBarsProps {
  readonly rows: readonly TrendBarRow[];
  /** The aria-label, from trendLabel(). */
  readonly label: string;
  /** 56 for 7 bars, 72 for 30. */
  readonly height: 56 | 72;
  /** The last slot is today: it takes the ring colour and the one value label. */
  readonly today: boolean;
}

/** The reference column for the bar width: 30 bars at 528 px are 12 px wide with 6 px of air. */
export const BARS_WIDTH = 528;
const MIN_BAR = 6;
const MAX_BAR = 24;
const CORNER = 4;
/** Room above the bars for the value text on today's bar. */
const VALUE_ROOM = 16;
const DASH_WIDTH = 6;
const DASH_HEIGHT = 2;

/** The bar width for n slots against the reference column: at most 24, at least 6, with air on both sides. */
export function barWidth(n: number): number {
  const slot = BARS_WIDTH / Math.max(1, n);
  return Math.min(MAX_BAR, Math.max(MIN_BAR, Math.round(slot - 6)));
}

/** The centre of slot `index` of `n` as a percentage of the column. */
export function slotCentre(index: number, n: number): string {
  return `${((index + 0.5) * 100) / Math.max(1, n)}%`;
}

/** The title of one bar: "Thu 15 Oct: 70, Fair" or "Thu 15 Oct: no check-up". */
export function barTitle(row: TrendBarRow): string {
  const day = formatDayRow(row.date);
  if (row.score === null || row.grade === null) return `${day}: ${DAILY.trendNull}`;
  return `${day}: ${row.score}, ${GRADE_LABELS[row.grade]}`;
}

export function TrendBars({ rows, label, height, today }: TrendBarsProps) {
  const clipId = useId();
  const n = rows.length;
  const width = barWidth(n);
  const baseline = height - 1;
  const top = today ? VALUE_ROOM : 2;
  const scale = baseline - top;
  const last = rows[n - 1];
  const value = today && last !== undefined && last.score !== null ? last.score : null;
  return (
    <svg role="img" aria-label={label} className="daily-bars" width="100%" height={height}>
      <defs>
        <clipPath id={clipId}>
          <rect x={0} y={0} width="100%" height={baseline} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        {rows.map((row, index) => {
          const centre = slotCentre(index, n);
          const isToday = today && index === n - 1;
          if (row.score === null) {
            return (
              <g key={row.date} transform={`translate(${-DASH_WIDTH / 2} 0)`}>
                <rect className="daily-bar daily-bar-null" x={centre} y={baseline - DASH_HEIGHT} width={DASH_WIDTH} height={DASH_HEIGHT} fill="var(--ring-track)">
                  <title>{barTitle(row)}</title>
                </rect>
              </g>
            );
          }
          // The rect runs 4 px past the baseline and is clipped there, so the top is rounded and the foot is square.
          const h = (Math.min(100, Math.max(0, row.score)) / 100) * scale;
          return (
            <g key={row.date} transform={`translate(${-width / 2} 0)`}>
              <rect className={isToday ? "daily-bar daily-bar-today" : "daily-bar"} x={centre} y={baseline - h} width={width} height={h + CORNER} rx={CORNER} ry={CORNER} fill={isToday ? "var(--gradient-ring-mid)" : "var(--fg-tertiary)"}>
                <title>{barTitle(row)}</title>
              </rect>
            </g>
          );
        })}
      </g>
      <line className="daily-baseline" x1={0} y1={baseline + 0.5} x2="100%" y2={baseline + 0.5} stroke="var(--border)" strokeWidth={1} />
      {value !== null && (
        <text className="daily-bar-value" x={slotCentre(n - 1, n)} y={VALUE_ROOM - 4} textAnchor="middle" fill="var(--fg-secondary)">
          {value}
        </text>
      )}
    </svg>
  );
}
