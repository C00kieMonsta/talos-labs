import type { Allowed, Grade, GuidedPlan, RecipeDocument, RuleId, ScanReport, Severity, Tally } from "@talos/core";
import { MACOS_CATALOG, buildRecipe, setAsideCount } from "@talos/core";
import { GRADE_LABELS } from "../app/labels";
import { lowerFirst, narrowedBatch, severityOf } from "../chat/cards";
import type { CardSeed, RecipeCardState } from "../chat/state";
import { BATCH, END, RESULT, SHOW } from "../guided/copy";
import { findingFor, guidedFor, ruleIdsOf, severityFor } from "../guided/plan";
import type { ChatBridge } from "../guided/state";

/** The result card's rows (DESIGN-SIMPLE section 3): one list, built from the recipe document and the card's ids, never from the model. */

export type RowNote = "show" | "password" | "choice" | null;

export interface ResultRow {
  readonly ruleId: RuleId;
  readonly text: string;
  readonly severity: Severity;
  /** The trailing note: a pane, a passphrase, a choice; null on a batch row, a plain fix row and a locked row. */
  readonly note: RowNote;
  readonly locked: boolean;
  readonly ticked: boolean;
  /** A rule that started failing after the card landed: drawn and counted, with no tick, since the card's recipe does not hold it. */
  readonly added: boolean;
}

const SEVERITY_RANK: Readonly<Record<Severity, number>> = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };
const CATALOGUE_INDEX = new Map<RuleId, number>(MACOS_CATALOG.rules.map((rule, index) => [rule.id, index]));

/** Severity first, the catalogue's order inside a severity. */
export function orderRows(ids: readonly RuleId[]): RuleId[] {
  return [...ids].sort((a, b) => SEVERITY_RANK[severityFor(b)] - SEVERITY_RANK[severityFor(a)] || (CATALOGUE_INDEX.get(a) ?? 0) - (CATALOGUE_INDEX.get(b) ?? 0));
}

function noteFor(reason: RecipeDocument["later"][number]["reason"] | undefined): RowNote {
  switch (reason) {
    case "settings_link":
      return "show";
    case "needs_passphrase":
      return "password";
    case "needs_choice":
      return "choice";
    default:
      return null;
  }
}

/** The document's later ids that are rows: a choice, a passphrase or a pane; the permission step's ids are never a row. */
export function laterRowIds(document: RecipeDocument): RuleId[] {
  return [...new Set(document.later.filter((l) => l.reason !== "permission").map((l) => l.ruleId))].filter((id) => !document.run.includes(id));
}

/** The plain free fixes outside the batch (one lone in-app fix unlicensed): rows with no note that run as their own step. */
export function plainFixIds(plan: GuidedPlan, allowed: Allowed, document: RecipeDocument): RuleId[] {
  const out: RuleId[] = [];
  for (const s of plan.steps) {
    if (s.kind === "fix" && !s.passphrase && s.choice.kind === "none" && allowed.fix.includes(s.ruleId) && !document.run.includes(s.ruleId)) out.push(s.ruleId);
  }
  return out;
}

/** The one list: the card's rows in severity order (a later row's tick is in tickedLater), then the locked rows while unlicensed. */
export function resultRows(ruleIds: readonly RuleId[], recipe: RecipeCardState, licensed: boolean): ResultRow[] {
  const { document, ticked, tickedLater } = recipe;
  const reasons = new Map<RuleId, RecipeDocument["later"][number]["reason"]>();
  for (const entry of document.later) if (!reasons.has(entry.ruleId)) reasons.set(entry.ruleId, entry.reason);
  const open = orderRows(ruleIds).map((ruleId): ResultRow => {
    const run = document.run.includes(ruleId);
    return { ruleId, text: guidedFor(ruleId).headline, severity: severityFor(ruleId), note: run ? null : noteFor(reasons.get(ruleId)), locked: false, ticked: run ? ticked.includes(ruleId) : tickedLater.includes(ruleId), added: false };
  });
  const locked = licensed ? [] : orderRows(document.locked.filter((id) => !ruleIds.includes(id))).map((ruleId): ResultRow => ({ ruleId, text: guidedFor(ruleId).headline, severity: severityFor(ruleId), note: null, locked: true, ticked: false, added: false }));
  return [...open, ...locked];
}

/** The drawn rows the tally still counts, then its toFix ids the card does not hold, before the locked rows, so the rows equal toFix. */
export function withAddedRows(rows: readonly ResultRow[], toFix: readonly RuleId[] | null): ResultRow[] {
  if (toFix === null) return [...rows];
  const keep = new Set(toFix);
  const kept = rows.filter((r) => keep.has(r.ruleId));
  const drawn = new Set(kept.map((r) => r.ruleId));
  const added = toFix.filter((id) => !drawn.has(id)).map((ruleId): ResultRow => ({ ruleId, text: guidedFor(ruleId).headline, severity: severityFor(ruleId), note: null, locked: false, ticked: false, added: true }));
  return [...kept.filter((r) => !r.locked), ...added, ...kept.filter((r) => r.locked)];
}

/** The result card for the panel: the app's own recipe over every batchable row, the later rows and the locks, every row ticked. */
export function resultSeed(plan: GuidedPlan, allowed: Allowed, report: ScanReport, licensed: boolean): CardSeed {
  const built = buildRecipe(plan, allowed, { reportId: report.reportId }, null);
  const document: RecipeDocument = licensed ? { ...built, locked: [] } : built;
  const later = [...new Set([...laterRowIds(document), ...plainFixIds(plan, allowed, document)])];
  const ruleIds = [...document.run, ...later];
  return {
    card: { kind: "result", ruleId: null, ruleIds, severity: severityOf(ruleIds) },
    step: narrowedBatch(plan, document.run),
    item: null,
    slot: "panel",
    recipe: { document, ticked: document.run, tickedLater: later },
  };
}

/** Contract 5 of DESIGN-ITERATION-5: macOS asks when any ticked run row is not an in-app fix without a password; nothing ticked asks nothing. */
export function needsPassword(report: ScanReport | null, ticked: readonly RuleId[]): boolean {
  if (ticked.length === 0) return false;
  if (report === null) return true;
  return ticked.some((id) => {
    const finding = findingFor(report, id);
    return finding === null || finding.fix.apply.kind !== "in_app" || finding.fix.apply.needsPassword;
  });
}

/** BATCH.button when a ticked row runs or needs a choice or a password; SHOW.button when only pane rows are ticked; null with nothing ticked. */
export function primaryLabel(rows: readonly ResultRow[]): string | null {
  const ticked = rows.filter((r) => r.ticked && !r.locked);
  if (ticked.length === 0) return null;
  return ticked.every((r) => r.note === "show") ? SHOW.button : BATCH.button;
}

/** Every row resultRows draws, the locked ones included while unlicensed. */
export function drawnCount(ruleIds: readonly RuleId[], recipe: RecipeCardState, licensed: boolean): number {
  return ruleIds.length + (licensed ? 0 : recipe.document.locked.filter((id) => !ruleIds.includes(id)).length);
}

/** The number beside "to fix" everywhere: tally.toFix in items, never steps; the fallback before a tally exists. */
export function countOf(tally: Tally | null, fallback: number): number {
  return tally === null ? fallback : tally.toFix.length;
}

/** The still-open items at the closing: toFix not settled this check-up, the locked ones included, a batch of four counted as four. */
export function stillOpen(tally: Tally, settled: readonly RuleId[]): RuleId[] {
  return tally.toFix.filter((id) => !settled.includes(id));
}

/** The rules settled this check-up: fixed, or only in settled steps; a rule routed on to an open step stays open. Covers a report or memory not yet caught up. */
export function settledOf(bridge: Pick<ChatBridge, "plan" | "fixed" | "undone">): RuleId[] {
  const undone = bridge.undone();
  const open = new Set(undone.flatMap(ruleIdsOf));
  const undoneIds = new Set(undone.map((s) => s.id));
  const done = (bridge.plan?.steps ?? []).filter((s) => s.kind !== "paywall" && !undoneIds.has(s.id)).flatMap(ruleIdsOf);
  return [...new Set([...bridge.fixed, ...done.filter((id) => !open.has(id))])];
}

/** The closing title the band and the chat's end line share: fixed and open items, and what was put off when nothing is open. */
export function closingTitle({ fixed, open, later }: { readonly fixed: number; readonly open: number; readonly later: number }): string {
  if (open === 0) {
    if (later === 1) return RESULT.closingLaterOne;
    if (later > 1) return RESULT.closingLater.replace("{n}", String(later));
    return fixed === 0 ? END.nothing : RESULT.closingAll;
  }
  return fixed === 0 ? RESULT.closingNone.replace("{o}", String(open)) : RESULT.closing.replace("{f}", String(fixed)).replace("{o}", String(open));
}

/** The band's aside under the title: how many set-aside items still count, then the critical item holding the grade; null with neither. */
export function asideOf(tally: Tally | null, grade: Grade | null): string | null {
  if (tally === null) return null;
  const n = setAsideCount(tally);
  const count = n === 0 ? null : n === 1 ? RESULT.setAsideOne : RESULT.setAside.replace("{n}", String(n));
  const held = tally.capHeldBy[0];
  const cap = held !== undefined && grade !== null ? RESULT.heldBy.replace("{grade}", GRADE_LABELS[grade]).replace("{headline}", lowerFirst(guidedFor(held).headline)) : null;
  const parts = [count, cap].filter((p): p is string => p !== null);
  return parts.length === 0 ? null : parts.join(" ");
}

/** The urgent line when any row is critical; singular for a one-row list; null otherwise. */
export function urgentOf(rows: readonly ResultRow[]): string | null {
  if (!rows.some((r) => r.severity === "critical")) return null;
  return rows.length === 1 ? RESULT.urgentOne : RESULT.urgent;
}

/** The set-aside items that are critical, every reason together, in catalogue order. */
export function criticalAside(tally: Tally | null): RuleId[] {
  if (tally === null) return [];
  return orderRows(Object.values(tally.setAside).flat()).filter((id) => severityFor(id) === "critical");
}

/** The urgent line for a set-aside critical item; null with none, or when heldBy already names it under a capped score. */
export function asideUrgentOf(tally: Tally | null): string | null {
  const first = criticalAside(tally)[0];
  if (first === undefined || (tally?.capHeldBy.length ?? 0) > 0) return null;
  return RESULT.asideUrgent.replace("{headline}", lowerFirst(guidedFor(first).headline));
}

/** The line for set-aside items hidden at the person's technical level; the Alone form when no row is drawn above it; null with none. */
export function hiddenLineOf(n: number, alone = false): string | null {
  if (n === 0) return null;
  if (alone) return n === 1 ? RESULT.hiddenAloneOne : RESULT.hiddenAlone.replace("{n}", String(n));
  return n === 1 ? RESULT.hiddenOne : RESULT.hidden.replace("{n}", String(n));
}

/** The line for unknown results; null with none to name. */
export function unreadableLineOf(n: number): string | null {
  if (n === 0) return null;
  return n === 1 ? RESULT.unreadableOne : RESULT.unreadable.replace("{n}", String(n));
}
