import type { WatchState } from "@talos/core";

/**
 * The window's height as Rust sizes it (tray.rs window_height; docs/design/DESIGN-WATCH-WINDOW.md
 * contract F over the four rows of docs/archive/DESIGN-SIMPLE.md section 6): 16 px padding above and
 * below, the rows present, 8 px between every two rows, capped at 240. Pinned to the shared
 * fixture in height.test.ts. The rows are the state word, the one line, the button and the
 * footer; the first run has the sentence, the button and the footer.
 */

export const WATCH_WINDOW_MAX_HEIGHT = 240;
const PADDING = 32;
const GAP = 8;

const STATUS = 24;
const LINE = 20;
const HEADLINE = 40;
const JUDGE = 72;
const BUTTON = 44;
const FOOTER = 32;
const FIRST_RUN_TEXT = 58;

/** The judge row: 72 when the judge rated the shown rating, never On this Mac on calm, else 0. A paused or checking window draws its own line. */
export function judgeRow(state: WatchState): number {
  if (state.pausedUntil !== null || state.checking) return 0;
  const judge = state.judge;
  if (judge === null || judge.rating !== state.rating) return 0;
  if (state.rating === "calm" && judge.provider === "apple") return 0;
  return JUDGE;
}

/** The row budgets of the state, in order. */
export function watchWindowRows(state: WatchState): readonly number[] {
  if (state.firstRun) return [FIRST_RUN_TEXT, BUTTON, FOOTER];
  const judge = judgeRow(state);
  const headline = state.pausedUntil === null && !state.checking && state.rating !== "calm" && state.items.length > 0;
  const line = judge > 0 ? judge : headline ? HEADLINE : LINE;
  return [STATUS, line, BUTTON, FOOTER];
}

/** The sum rule over the rows. */
export function watchWindowHeight(state: WatchState): number {
  const rows = watchWindowRows(state);
  const sum = rows.reduce((total, row) => total + row, 0);
  return Math.min(WATCH_WINDOW_MAX_HEIGHT, PADDING + sum + GAP * (rows.length - 1));
}
