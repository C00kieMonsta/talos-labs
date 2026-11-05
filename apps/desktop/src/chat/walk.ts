import type { GuidedStep, RuleId } from "@talos/core";
import { ACTIVITY, RECIPE } from "../guided/copy";
import { guidedFor, ruleIdsOf } from "../guided/plan";
import type { ChatMessage, WalkChecklist, WalkRow } from "./state";

/** The "Do it for me" checklist (docs/design/DESIGN-AGENT.md 2c): one row per undone step, a batch expanded to its rules, read off the card messages. */

type Card = Extract<ChatMessage, { kind: "card" }>;

/** The rows at the walk's start: every undone step, all pending, in plan order. */
export function walkChecklist(steps: readonly GuidedStep[]): WalkChecklist {
  const rows: WalkRow[] = [];
  for (const step of steps) {
    if (step.kind === "paywall") continue;
    for (const ruleId of ruleIdsOf(step)) rows.push({ stepId: step.id, ruleId, text: guidedFor(ruleId).headline, icon: "pending" });
  }
  return { done: 0, of: rows.length, rows };
}

/** The newest card drawn for the step and, for a batch, naming the rule: a recipe's run and the narrowed batch after it share the step id (section 8). */
function cardForStep(messages: readonly ChatMessage[], stepId: string, ruleId: RuleId): Card | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m?.kind === "card" && m.step?.id === stepId && (m.step.kind !== "batch" || m.step.ruleIds.includes(ruleId))) return m;
  }
  return null;
}

function rowFor(row: WalkRow, card: Card | null): WalkRow {
  const base: WalkRow = { stepId: row.stepId, ruleId: row.ruleId, text: row.text, icon: "pending" };
  if (card === null) return base;
  switch (card.state) {
    case "idle":
      // The live card waits for the person's tap, so its row says so; a recipe card draws its own rows, so the checklist folds them.
      return card.live ? { ...base, icon: "running", tag: ACTIVITY.rows.waitingForYou, ...(card.recipe === null ? {} : { folded: true as const }) } : base;
    case "working":
      // A show card whose pane is open waits for the person; the walk does not move on by itself.
      return card.card.kind === "show" && card.result !== null ? { ...base, icon: "running", tag: ACTIVITY.rows.waitingForYou } : { ...base, icon: "running", tag: ACTIVITY.words.working };
    case "resolved": {
      if (card.outcome === "snoozed") return { ...base, tag: ACTIVITY.rows.anotherDay };
      const done = card.rows.find((r) => r.ruleId === row.ruleId);
      if (done !== undefined) return { ...base, icon: done.ok ? "ok" : "failed", ...(done.tag === undefined ? {} : { tag: done.tag }) };
      return card.outcome === "fixed" || card.outcome === "watch_passed" || card.outcome === "checked" ? { ...base, icon: "ok" } : { ...base, icon: "failed" };
    }
    case "failed": {
      const done = card.rows.find((r) => r.ruleId === row.ruleId);
      return { ...base, icon: "failed", ...(done?.tag === undefined ? {} : { tag: done.tag }) };
    }
    case "stale":
      return base;
  }
}

/** The ids the live idle recipe card names under "Then I'll ask you about:", so the checklist does not name them a second time. */
function recipeLaterIds(messages: readonly ChatMessage[]): readonly RuleId[] {
  const card = messages.find((m): m is Card => m.kind === "card" && m.live && m.state === "idle" && m.recipe !== null);
  return card?.recipe?.document.later.filter((l) => l.reason === "needs_choice" || l.reason === "needs_passphrase").map((l) => l.ruleId) ?? [];
}

/** The checklist with every row's icon and tag read off the cards; `done` counts the ticked rows. */
export function syncWalk(checklist: WalkChecklist, messages: readonly ChatMessage[]): WalkChecklist {
  const later = recipeLaterIds(messages);
  const rows = checklist.rows.map((row) => {
    const synced = rowFor(row, cardForStep(messages, row.stepId, row.ruleId));
    return synced.icon === "pending" && later.includes(row.ruleId) ? { ...synced, folded: true as const } : synced;
  });
  return { done: rows.filter((r) => r.icon === "ok").length, of: checklist.of, rows };
}

/** A row the person can still act on in this walk: running, or pending with no "Another day" tag. */
export function openWalkRow(row: WalkRow): boolean {
  return row.icon === "running" || (row.icon === "pending" && row.tag === undefined);
}

/**
 * Settled and put-off rows fold into the progress line; the live step's rows (a batch is several) and the next two show, the rest is "and {n} more".
 * An idle recipe card lists its rows and its later items itself, so they show once: the card's rows as one row under its headline, the later ids counted, not named.
 */
export function visibleWalkRows(checklist: WalkChecklist): { rows: readonly WalkRow[]; more: number } {
  const open = checklist.rows.filter(openWalkRow);
  const running = open.filter((r) => r.icon === "running" && r.folded !== true);
  const recipe = open.find((r) => r.icon === "running" && r.folded === true);
  const pending = open.filter((r) => r.icon === "pending" && r.folded !== true);
  const rows = [...running, ...(recipe === undefined ? [] : [{ ...recipe, text: RECIPE.title }]), ...pending.slice(0, 2)];
  return { rows, more: open.length - rows.length };
}

export function sameChecklist(a: WalkChecklist, b: WalkChecklist): boolean {
  return a.done === b.done && a.of === b.of && a.rows.length === b.rows.length && a.rows.every((r, i) => r.icon === b.rows[i]?.icon && r.tag === b.rows[i]?.tag && r.stepId === b.rows[i]?.stepId && r.folded === b.rows[i]?.folded);
}

/* WALK region (DESIGN-HOME-V2 section 2, stage 3): the panel's walk over the ticked noted rows. */

/** A step the walk may land: every step with no filter; inside one, a step whose rules are all ticked, or the pane a batch row that did not change was routed to. The permission step is never a row. */
export function inWalk(step: GuidedStep, filter: readonly RuleId[] | null, routed: (step: GuidedStep) => boolean): boolean {
  if (filter === null) return true;
  return (step.kind !== "permission" && ruleIdsOf(step).every((id) => filter.includes(id))) || routed(step);
}

/** The walk's next step: the routed pane first, then the undone step after the cursor in plan order, wrapping to the first; null once nothing is left inside the filter. */
export function nextWalkStep(steps: readonly GuidedStep[], undone: readonly GuidedStep[], filter: readonly RuleId[] | null, cursor: string | null, routed: (step: GuidedStep) => boolean): GuidedStep | null {
  const inside = undone.filter((s) => inWalk(s, filter, routed));
  const at = cursor === null ? -1 : steps.findIndex((s) => s.id === cursor);
  return inside.find(routed) ?? inside.find((s) => steps.findIndex((p) => p.id === s.id) > at) ?? inside[0] ?? null;
}
