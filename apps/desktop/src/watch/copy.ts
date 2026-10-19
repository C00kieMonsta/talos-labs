import type { WatchUnavailableReason } from "@talos/core";
import { SOCKET_TABLE_LABEL, UNKNOWN_REASON_LABELS } from "../app/labels";

/**
 * The watch window's strings (docs/DESIGN-WATCH-WINDOW.md section 6, cut to the four rows of
 * docs/DESIGN-SIMPLE.md section 6), held here until the WATCH block in guided/copy.ts is free,
 * the same precedent as src/activity/copy.ts. Every string is under the banned-word test and
 * the 1.6 counter in copy.test.ts. British English, no em-dashes.
 */
export const WATCH_WINDOW = {
  /** The visually hidden h1: the window's name, the one heading every state has. */
  heading: "Talos Labs",
  nextCheckMinutes: "Next check in {n} minutes",
  nextCheckHour: "Next check in about an hour",
  nextCheckHours: "Next check in {n} hours",
  nextCheckSoon: "Next check soon",
  closerWatch: "Checking every 15 minutes until {time}",
  lookEmptyNew: "At your last check-up, {n} new thing to fix.",
  lookEmptyNewMany: "At your last check-up, {n} new things to fix.",
  lookEmptyChange: "{n} change in the last day.",
  lookEmptyChanges: "{n} changes in the last day.",
  paused: "Paused until {time}",
  /** Rust's notify::LOOK_BODY, the one quiet banner; pinned to the core fixture Rust reads. */
  lookNotification: "Something to look at on your Mac. Open me when you have a minute.",
} as const;

/** The one reason the window never names: the tool exists, indexing is off, and a standing line would nag (DESIGN-THREATS-V2 section 3). */
export const SPOTLIGHT_OFF_LABEL = "Spotlight is off";

/** The plain label for a probe the sweep could not read; the socket table of an unsigned build and Spotlight have their own words. */
export function reasonLabel(reason: WatchUnavailableReason): string {
  if (reason === "unsigned_build") return SOCKET_TABLE_LABEL;
  if (reason === "spotlight_off") return SPOTLIGHT_OFF_LABEL;
  return UNKNOWN_REASON_LABELS[reason];
}

/** The unavailable rows that count as unreadable: everything but Spotlight off. */
export function shownUnavailable<T extends { readonly reason: WatchUnavailableReason }>(rows: readonly T[]): readonly T[] {
  return rows.filter((row) => row.reason !== "spotlight_off");
}
