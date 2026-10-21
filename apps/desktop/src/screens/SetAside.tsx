import { useState } from "react";
import type { Finding, GuidedMemory, GuidedPlan, RuleId, ScanReport, SetAsideReason, Tally } from "@talos/core";
import { buildGuidedPlan, tallyOf } from "@talos/core";
import type { AppContextValue } from "../app/context";
import { useApp } from "../app/context";
import { formatDate } from "../app/labels";
import type { ChatLive } from "../chat/ChatLive";
import { chatTally } from "../checkup/tally";
import { LicenceField } from "../components/LicenceField";
import { RESULT } from "../guided/copy";

/** The expert screens' words for the one count (docs/TASKS.md, the owner's report of 2026-10-19). */
export const TALLY_COPY = {
  toFix: "To fix",
  toFixEmpty: "Nothing to fix.",
  setAside: "Set aside",
  review: "For you to check",
  reviewEmpty: "Nothing for you to check.",
  unknown: "Couldn't check",
  /** The reason line under a set-aside row; "{date}" is rendered through formatDate. */
  reason: {
    later: "Put off until {date}",
    accepted: "You chose to leave it",
    leftAlone: "I leave this one to you",
    technical: "For tech users",
  },
  /** A put-off row whose date could not be read. */
  laterNoDate: "Put off for now",
  /** Under the Set aside heading while a set-aside critical item holds the score cap. */
  capHeld: "A critical item here keeps the grade capped.",
  /** The count lines of the free version (DESIGN-TIERS 1.4); the alone forms when no row is drawn above. */
  locked: {
    toFix: "{n} more things to fix in the full version.",
    toFixOne: "1 more thing to fix in the full version.",
    aside: "{n} more in the full version.",
    asideOne: "1 more in the full version.",
    alone: "All {n} are in the full version.",
    aloneOne: "It is in the full version.",
  },
} as const;

/** Reason groups in the order the Set aside rows are drawn. */
const REASONS: readonly SetAsideReason[] = ["later", "accepted", "leftAlone", "technical"];

/** The plan and tally the expert screens draw from, built from the same inputs as the guided plan. */
export function expertTally(report: ScanReport, app: Pick<AppContextValue, "gate" | "settings" | "guidedMemory">, now: string): { plan: GuidedPlan; tally: Tally } {
  const plan = buildGuidedPlan(report, { licensed: app.gate.licensed }, app.settings.profile, app.guidedMemory, now);
  return { plan, tally: tallyOf(plan, report) };
}

/** The expert screens' count: the panel's own tally while a check-up is on the home, else expertTally's rebuild. */
export function screenTally(report: ScanReport, app: Pick<AppContextValue, "gate" | "settings" | "guidedMemory">, live: ChatLive | null, now: string): { tally: Tally; memory: GuidedMemory } {
  const guided = live?.guided;
  if (live !== null && guided !== undefined && guided.phase.kind === "chat") {
    const panel = chatTally(guided.chat, report, app.gate.licensed, app.settings.profile, live.chat.state, now);
    if (panel !== null) return { tally: panel, memory: guided.chat.memory() };
  }
  return { tally: expertTally(report, app, now).tally, memory: app.guidedMemory };
}

/** When a put-off rule comes back: the later of its snooze and its watch wait still ahead of now. */
export function laterUntil(memory: GuidedMemory, ruleId: RuleId, now: string): string | null {
  const at = Date.parse(now);
  const ahead = [memory.snoozed[ruleId], memory.waiting[ruleId]].filter((d): d is string => d !== undefined && Date.parse(d) > at);
  return ahead.sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
}

export interface SetAsideRow {
  readonly finding: Finding;
  readonly reason: SetAsideReason;
  /** The reason line drawn under the row. */
  readonly note: string;
}

/** The findings of tally.toFix in plan order. */
export function toFixFindings(tally: Tally, report: ScanReport): Finding[] {
  return tally.toFix.map((id) => report.findings.find((f) => f.ruleId === id)).filter((f): f is Finding => f !== undefined);
}

/** Every set-aside finding with its reason line, put off first, then chosen, left alone and for tech users. */
export function setAsideRows(tally: Tally, report: ScanReport, memory: GuidedMemory, now: string): SetAsideRow[] {
  const rows: SetAsideRow[] = [];
  for (const reason of REASONS) {
    for (const id of tally.setAside[reason]) {
      const finding = report.findings.find((f) => f.ruleId === id);
      if (finding === undefined) continue;
      const until = reason === "later" ? laterUntil(memory, id, now) : null;
      const note = reason !== "later" ? TALLY_COPY.reason[reason] : until === null ? TALLY_COPY.laterNoDate : TALLY_COPY.reason.later.replace("{date}", formatDate(until));
      rows.push({ finding, reason, note });
    }
  }
  return rows;
}

/** A heading read as "To fix, 3 items"; the visible number alone would be heard as part of the title. */
export function CountTitle({ title, count }: { title: string; count: number }) {
  return (
    <>
      <span className="visually-hidden">
        {title}, {count} {count === 1 ? "item" : "items"}
      </span>
      <span aria-hidden="true">
        {title} <span className="muted count-inline">{count}</span>
      </span>
    </>
  );
}

/** A count line's words: the "more" form under drawn rows, the "all" form with no row above it. */
export function lockedText(group: "toFix" | "aside", n: number, drawn: number): string {
  const { locked } = TALLY_COPY;
  if (drawn === 0) return n === 1 ? locked.aloneOne : locked.alone.replace("{n}", String(n));
  if (group === "toFix") return n === 1 ? locked.toFixOne : locked.toFix.replace("{n}", String(n));
  return n === 1 ? locked.asideOne : locked.aside.replace("{n}", String(n));
}

/** The count line under a group; the first one on a screen holds Unlock, which opens the licence field in place. */
export function LockedLine({ text, unlock }: { text: string; unlock: boolean }) {
  const { adapters } = useApp();
  const [open, setOpen] = useState(false);
  return (
    <div className="locked-line">
      <p className="locked-line-text">
        {text}
        {unlock && !open && (
          <>
            {" "}
            <button type="button" className="link-button" onClick={() => setOpen(true)}>
              {RESULT.unlock}
            </button>
          </>
        )}
      </p>
      {unlock && open && <LicenceField autoFocus onBuy={() => void adapters.fixes.openBuyPage()} />}
    </div>
  );
}
