import type { DailyReading, Grade, GuidedPlan, ReportDiff, RuleId, Severity, Tally } from "@talos/core";
import { drawnIds, hiddenCount, setAsideCount } from "@talos/core";
import { GRADE_LABELS } from "../app/labels";
import type { ChatMessage, ChatState, RecipeCardState } from "../chat/state";
import { BATCH, CHECKUP, END, FAILED, FIRST_RUN, FIX, PERMISSION, RESULT, STOPPED, WATCH_ON, failureCopy } from "../guided/copy";
import type { GuidedPhase } from "../guided/state";
import { guidedFor, paneFor, severityFor } from "../guided/plan";
import type { FixingState, ScanError, ScanState } from "../scan/machine";
import { lastReport } from "../scan/machine";
import type { PermissionCardState } from "../scan/useCapabilityPoll";
import { DEV_BUILD_FDA_COPY } from "../screens/Settings";
import type { AsideRow } from "./aside";
import { asideHiddenCount } from "./aside";
import { asideOf, asideUrgentOf, closingTitle, countOf, criticalAside, drawnCount, hiddenLineOf, needsPassword, orderRows, primaryLabel, resultRows, stillOpen, unreadableLineOf, urgentOf, withAddedRows } from "./rows";
import type { ResultRow, RowNote } from "./rows";

/** The check-up panel's view (DESIGN-HOME-V2 section 2), derived from the phase, the chat state and the scan machine. Pure; the components only draw it. */

type Card = Extract<ChatMessage, { kind: "card" }>;
type BatchFixing = Extract<FixingState, { kind: "batch" }>;

export interface BandEyebrow {
  /** "Since last time: 2 fixed, 1 new." or null. */
  readonly since: string | null;
  /** The daily reading drawn when there is no since line; the word is dropped on an urgent band. */
  readonly reading: DailyReading | null;
  readonly dropWord: boolean;
  /** The calm icon goes with the word over a Poor or At risk grade or a set-aside critical item. */
  readonly dropIcon: boolean;
}

export type BandRight = { readonly kind: "ring"; readonly grade: Grade; readonly value: number } | { readonly kind: "count"; readonly value: number; readonly of: number | null; readonly word: string; readonly critical: boolean };

export interface PanelBandView {
  readonly eyebrow: BandEyebrow;
  readonly title: string;
  readonly lead: string | null;
  /** The set-aside line under the title on the result and closing bands, a link to the Full check-up; null with nothing set aside. */
  readonly aside: string | null;
  readonly urgent: string | null;
  /** The password line as the band's lead (the working band). */
  readonly password: boolean;
  readonly right: BandRight | null;
  readonly bar: { readonly fraction: number; readonly shimmer: boolean } | null;
}

export type ReadyVariant = "first_run" | "stopped" | "failed";

/** A row's state word on the working, done and closing lists; pending draws the hollow dot and no word. */
export type RowWord = "done" | "working" | "pending" | "did_not_change" | "still_open";

export interface RecordRow {
  readonly ruleId: RuleId;
  readonly text: string;
  readonly severity: Severity;
  readonly word: RowWord;
  /** The noted rows under "Then, one at a time" keep their note; null elsewhere. */
  readonly note: RowNote;
}

export type PanelView =
  | { readonly kind: "ready"; readonly band: PanelBandView; readonly variant: ReadyVariant; readonly error: ScanError | null; readonly button: string; readonly quiet: boolean }
  | { readonly kind: "diagnosing"; readonly band: PanelBandView }
  | {
      readonly kind: "result";
      readonly band: PanelBandView;
      readonly cardId: string;
      readonly recipe: RecipeCardState;
      readonly rows: readonly ResultRow[];
      /** The band's count: tally.toFix, the locked rows included. */
      readonly count: number;
      /** BATCH.button, SHOW.button, the failure's Try again, or null with nothing ticked. */
      readonly primary: string | null;
      readonly quiet: boolean;
      readonly password: boolean;
      /** The free version's to-fix items drawn only as a count line (DESIGN-TIERS 2.6); 0 when licensed. */
      readonly lockedCount: number;
      /** The free version's set-aside items drawn only as a count line under the set-aside rows; 0 when licensed. */
      readonly asideLockedCount: number;
      readonly unlockOpen: boolean;
      readonly licensed: boolean;
      /** Something is for you to check or could not be checked: the free foot with no drawn row offers the Full check-up. */
      readonly checkMore: boolean;
      /** The failure line over the rows after a batch that did not run (the password box closed). */
      readonly failure: { readonly title: string; readonly body: string | null } | null;
      /** The accept card or the walk's live card in the panel slot. */
      readonly walk: Card | null;
      readonly nothing: boolean;
      /** Every set-aside item: the title and the folded bar count them once nothing is left to fix. */
      readonly asideCount: number;
      /** The set-aside rows drawn under an empty list; empty while anything is left to fix. */
      readonly asideRows: readonly AsideRow[];
      /** The line for set-aside items hidden at the person's technical level, a link to Settings; null with none. */
      readonly hiddenLine: string | null;
      /** The line for what could not be read, a link to the Full check-up's Couldn't check card; null with none. */
      readonly unreadableLine: string | null;
    }
  | {
      readonly kind: "working";
      readonly band: PanelBandView;
      readonly cardId: string;
      /** The ticked batch rows with their state words. */
      readonly rows: readonly RecordRow[];
      /** The ticked noted rows in plan order, waiting under "Then, one at a time". */
      readonly noted: readonly RecordRow[];
      /** True until the scan machine reports the batch: the first activity row runs. */
      readonly preparing: boolean;
      readonly quiet: boolean;
    }
  | {
      readonly kind: "done";
      readonly band: PanelBandView;
      /** The settled rows: the batch's first, then every settled walk card's. */
      readonly record: readonly RecordRow[];
      /** The walk's live, working or failed card in the slot under the record. */
      readonly walk: Card | null;
      /** "{i} of {n}" among the walk's steps; null once the walk has nothing. */
      readonly index: { readonly i: number; readonly n: number } | null;
      readonly quiet: boolean;
    }
  | {
      readonly kind: "closing";
      readonly band: PanelBandView;
      readonly fixed: number;
      readonly open: number;
      readonly rows: readonly RecordRow[];
      /** The free version's still-open items drawn only as a count line; 0 when licensed. */
      readonly lockedCount: number;
      /** The result card the count line's Unlock belongs to; null without one. */
      readonly cardId: string | null;
      readonly unlockOpen: boolean;
      readonly nothing: boolean;
      readonly quiet: boolean;
    };

/** What the panel needs beyond the chat state: the bridge's counts, the still-open ids, the plan's order and the watch switch. */
export interface PanelExtra {
  readonly fixed: number;
  /** The rules settled this check-up (rows.ts settledOf), taken off the tally's toFix at the closing. */
  readonly settledIds?: readonly RuleId[];
  readonly undone: number;
  /** The still-open rule ids: the undone steps' rules (the permission step aside) and the locked ids while unlicensed. */
  readonly openIds?: readonly RuleId[];
  /** The plan's rule ids in step order, for the noted rows. */
  readonly order?: readonly RuleId[];
  readonly watchOn: boolean;
  /** The live tally (checkup/tally.ts); every count and the closing's rows follow it; null falls back to the drawn rows and the steps. */
  readonly tally?: Tally | null;
  /** The set-aside rows the home draws (checkup/aside.ts asideRows); absent draws none. */
  readonly aside?: readonly AsideRow[];
  /** The unknown results to name (checkup/aside.ts unreadableCount); 0 or absent draws no line. */
  readonly unreadable?: number;
}

const NO_EXTRA: PanelExtra = { fixed: 0, undone: 0, watchOn: false };

/** The Full Disk Access line under the rows (DESIGN-SIMPLE section 2): one text, one way out at most, mirrored off the bridge's permission state. */
export interface PermissionLine {
  readonly kind: "ask" | "watching" | "reopen" | "granted";
  readonly text: string;
  readonly wayOut: { readonly label: string; readonly action: "permission" | "reopen" } | null;
}

/** True when the plan holds the Full Disk Access step. */
export function hasPermissionStep(plan: GuidedPlan | null): boolean {
  return plan !== null && plan.steps.some((s) => s.kind === "permission" && s.permission === "full_disk_access");
}

/** Null without the step; else the line for the permission state. A dev build reads DEV_BUILD_FDA_COPY in place of the where line. */
export function permissionLine(plan: GuidedPlan | null, permission: PermissionCardState, bundled = true): PermissionLine | null {
  if (!hasPermissionStep(plan)) return null;
  switch (permission) {
    case "not_granted":
    case "not_determined":
      return { kind: "ask", text: PERMISSION.line, wayOut: { label: PERMISSION.button, action: "permission" } };
    case "watching":
    case "prompting":
      return { kind: "watching", text: `${PERMISSION.opened} ${bundled ? PERMISSION.where : DEV_BUILD_FDA_COPY}`, wayOut: null };
    case "reopen_needed":
      return { kind: "reopen", text: `${PERMISSION.nearly} ${PERMISSION.reopenBody}`, wayOut: { label: PERMISSION.reopen, action: "reopen" } };
    case "granted":
      return { kind: "granted", text: PERMISSION.granted, wayOut: null };
  }
}

/** "Since last time: 2 fixed, 1 new." with the singular forms; a zero part is omitted; null with nothing to say. */
export function sinceLine(diff: ReportDiff | null): string | null {
  if (diff === null) return null;
  const parts: string[] = [];
  if (diff.fixed.length === 1) parts.push(CHECKUP.since.fixedOne);
  else if (diff.fixed.length > 1) parts.push(CHECKUP.since.fixed.replace("{n}", String(diff.fixed.length)));
  if (diff.appeared.length === 1) parts.push(CHECKUP.since.appearedOne);
  else if (diff.appeared.length > 1) parts.push(CHECKUP.since.appeared.replace("{n}", String(diff.appeared.length)));
  return parts.length === 0 ? null : `${CHECKUP.since.lead} ${parts.join(", ")}.`;
}

function opening(chat: ChatState): Extract<ChatMessage, { kind: "app" }> | null {
  const m = chat.messages.find((x) => x.kind === "app" && x.label === "opening");
  return m !== undefined && m.kind === "app" ? m : null;
}

function eyebrowOf(chat: ChatState, urgent: boolean, notCalm = false): BandEyebrow {
  const open = opening(chat);
  const since = sinceLine(open?.since ?? null);
  const reading = since === null ? (open?.reading ?? null) : null;
  // The daily line never reads Calm, word or icon, over a Poor or At risk grade or a set-aside critical item; the clause stays.
  const calmHidden = notCalm && reading?.kind === "calm";
  return { since, reading, dropWord: urgent || calmHidden, dropIcon: calmHidden };
}

const PLAIN_EYEBROW: BandEyebrow = { since: null, reading: null, dropWord: false, dropIcon: false };

function band(partial: Partial<PanelBandView> & { readonly title: string }): PanelBandView {
  return { eyebrow: PLAIN_EYEBROW, lead: null, aside: null, urgent: null, password: false, right: null, bar: null, ...partial };
}

export function resultCardOf(chat: ChatState): Card | null {
  for (let i = chat.messages.length - 1; i >= 0; i -= 1) {
    const m = chat.messages[i];
    if (m?.kind === "card" && m.card.kind === "result") return m;
  }
  return null;
}

/** The panel's one slot beside the result: the newest idle, working or failed panel card that is not the result card. */
export function walkCardOf(chat: ChatState): Card | null {
  for (let i = chat.messages.length - 1; i >= 0; i -= 1) {
    const m = chat.messages[i];
    if (m?.kind === "card" && m.slot === "panel" && m.card.kind !== "result" && (m.state === "idle" || m.state === "working" || m.state === "failed")) return m;
  }
  return null;
}

export function recordRow(ruleId: RuleId, word: RowWord, note: RowNote = null): RecordRow {
  return { ruleId, text: guidedFor(ruleId).headline, severity: severityFor(ruleId), word, note };
}

const isAdmin = (item: BatchFixing["plan"]["items"][number]): boolean => item.lines.some((line) => line.privilege === "admin");

/** One batch row's word from the scan machine: the outcome once reported, else the running position; the admin block runs first behind the one dialog. */
function batchWord(ruleId: RuleId, f: BatchFixing): RowWord {
  const verdict = f.byRule[ruleId];
  if (verdict === "still_failing" || verdict === "unreadable") return "did_not_change";
  const outcome = f.outcome?.items.find((o) => o.ruleId === ruleId) ?? null;
  if (outcome !== null) return outcome.status === "done" ? "done" : outcome.status === "failed" ? "did_not_change" : "pending";
  const index = f.plan.items.findIndex((item) => item.ruleId === ruleId);
  const item = f.plan.items[index];
  if (item === undefined) return "pending";
  const admin = isAdmin(item);
  switch (f.phase) {
    case "confirm":
    case "failed":
      return "pending";
    case "waiting_for_password":
      return admin ? "working" : "pending";
    case "running": {
      const current = f.item === null ? undefined : f.plan.items[f.item];
      if (f.item === null || current === undefined || isAdmin(current)) return admin ? "working" : "pending";
      if (admin) return "done";
      return index === f.item ? "working" : index < f.item ? "done" : "pending";
    }
    case "rechecking":
    case "done":
      return "done";
  }
}

/** The ticked batch rows with their words while the result card runs; every row pending until the machine reports the batch. */
export function batchRows(ids: readonly RuleId[], fixing: FixingState | null): RecordRow[] {
  const f = fixing?.kind === "batch" ? fixing : null;
  return ids.map((ruleId) => recordRow(ruleId, f === null ? "pending" : batchWord(ruleId, f)));
}

/** The settled panel cards' rows in order: the result card's batch rows first, then each walk card's; the accept card and the live slot are not rows. */
export function recordRowsOf(chat: ChatState): RecordRow[] {
  const out: RecordRow[] = [];
  for (const m of chat.messages) {
    if (m.kind !== "card" || m.slot !== "panel" || m.card.kind === "accept" || (m.state !== "resolved" && m.state !== "stale")) continue;
    if (m.rows.length > 0) {
      for (const row of m.rows) out.push(recordRow(row.ruleId, row.ok ? "done" : "did_not_change"));
      continue;
    }
    // The result card's rows are the batch's; resolved without any (the pane-only path) it is not a row.
    if (m.card.kind === "result") continue;
    const done = m.outcome === "fixed" || m.outcome === "watch_passed" || m.outcome === "checked";
    for (const ruleId of m.card.ruleIds) out.push(recordRow(ruleId, done ? "done" : "still_open"));
  }
  return out;
}

/** "{i} of {n}": n is the ticked noted rows plus the panes batch rows that did not change were routed to; i counts the walk cards settled since the batch. */
export function walkIndexOf(chat: ChatState, card: Card, recipe: RecipeCardState): { i: number; n: number } | null {
  const routed = card.rows.filter((r) => !r.ok && paneFor(r.ruleId) !== null).length;
  const n = recipe.tickedLater.length + routed;
  if (n === 0) return null;
  const after = chat.messages.indexOf(card);
  const settled = chat.messages.filter((m, i) => i > after && m.kind === "card" && m.slot === "panel" && m.card.kind !== "accept" && (m.state === "resolved" || m.state === "stale")).length;
  return { i: Math.min(n, settled + 1), n };
}

/** The ticked noted rows in plan order, with their notes, for the working body's "Then, one at a time". */
export function notedRows(rows: readonly ResultRow[], recipe: RecipeCardState, order: readonly RuleId[]): RecordRow[] {
  const rank = (id: RuleId) => {
    const k = order.indexOf(id);
    return k === -1 ? order.length : k;
  };
  return rows
    .filter((r) => recipe.tickedLater.includes(r.ruleId))
    .sort((a, b) => rank(a.ruleId) - rank(b.ruleId))
    .map((r) => recordRow(r.ruleId, "pending", r.note));
}

function titleOf(count: number, grade: Grade | null, scored: boolean, aside = 0): string {
  if (count === 0 && aside > 0) {
    const lead = aside === 1 ? RESULT.titleAsideOne : RESULT.titleAside.replace("{n}", String(aside));
    return !scored || grade === null ? lead : `${lead} ${RESULT.titleGrade.replace("{grade}", GRADE_LABELS[grade])}`;
  }
  if (!scored || grade === null) return RESULT.titleUnscored.replace("{n}", String(count));
  const word = GRADE_LABELS[grade];
  if (count === 0) return RESULT.titleNone.replace("{grade}", word);
  if (count === 1) return RESULT.titleOne.replace("{grade}", word);
  return RESULT.title.replace("{n}", String(count)).replace("{grade}", word);
}

function readyView(phase: GuidedPhase, chat: ChatState): PanelView {
  const quiet = chat.live !== null;
  const base = { kind: "ready" as const, quiet, error: null };
  switch (phase.kind) {
    case "stopped":
      return { ...base, variant: "stopped", band: band({ title: STOPPED.title }), button: STOPPED.button };
    case "failed":
      return { ...base, variant: "failed", error: phase.error, band: band({ title: FAILED.title, lead: FAILED.body }), button: FAILED.button };
    default:
      return { ...base, variant: "first_run", band: band({ title: FIRST_RUN.title, lead: FIRST_RUN.body }), button: FIRST_RUN.button };
  }
}

/** The still-open rows of the closing body: the undone steps' rules and, licensed, the locked ones, in severity order; a left-alone row is not among them. */
function openRows(ids: readonly RuleId[]): RecordRow[] {
  return orderRows([...new Set(ids)]).map((ruleId) => recordRow(ruleId, "still_open"));
}

/** The view for the phase, the chat state and the scan; the diagnosing band is filled by the pacer in the component. */
export function panelViewOf(phase: GuidedPhase, chat: ChatState, scan: ScanState, licensed: boolean, extra: PanelExtra = NO_EXTRA): PanelView {
  if (phase.kind === "first_run" || phase.kind === "stopped" || phase.kind === "failed") return readyView(phase, chat);
  if (phase.kind === "scanning") return { kind: "diagnosing", band: band({ title: CHECKUP.diagnosingTitle, bar: { fraction: 0, shimmer: true } }) };
  const report = lastReport(scan);
  const grade = report?.score.grade ?? null;
  const scored = report !== null && report.score.value !== null;
  const ring: BandRight | null = scored && grade !== null ? { kind: "ring", grade, value: report.score.value ?? 0 } : null;
  const card = resultCardOf(chat);
  const quiet = chat.live !== null && chat.live !== card?.id;
  const walk = walkCardOf(chat);
  const tally = extra.tally ?? null;
  const aside = asideOf(tally, grade);
  const notCalm = grade === "poor" || grade === "at_risk" || criticalAside(tally).length > 0;
  // The still-open items: the tally's toFix less what was fixed (a batch of four is four, the permission step never counts); the steps without a tally.
  const openIds = tally === null ? (extra.openIds ?? []) : stillOpen(tally, extra.settledIds ?? []);
  const open = tally === null ? extra.undone : openIds.length;
  // The same forms as the controller's close(), so the band and the chat's closing line agree.
  const asideCount = tally === null ? 0 : setAsideCount(tally);
  const endTitle = closingTitle({ fixed: extra.fixed, open, later: tally?.setAside.later.length ?? 0, aside: asideCount });
  const nextTime = extra.watchOn ? WATCH_ON.nextTime : END.nextTime;
  // The free version names the drawn items only; the rest are one count line (DESIGN-TIERS 1.1, the closing).
  const drawnOpen = tally === null ? openIds : drawnIds(openIds, tally);
  const closingLocked = tally === null ? 0 : hiddenCount(openIds, tally);
  const closing = (title: string, nothing: boolean): PanelView => ({
    kind: "closing",
    band: band({ eyebrow: eyebrowOf(chat, false, notCalm), title, lead: nextTime, aside, urgent: asideUrgentOf(tally), right: ring }),
    fixed: extra.fixed,
    open,
    rows: nothing ? [] : openRows(drawnOpen),
    lockedCount: nothing ? 0 : closingLocked,
    cardId: card?.id ?? null,
    unlockOpen: chat.unlockOpen,
    nothing,
    quiet,
  });
  if (card === null || card.recipe === null) return closing(titleOf(0, grade, scored, asideCount), true);
  const recipe = card.recipe;
  // The rows are the tally's toFix: a row set aside since the landing leaves, a rule failing since the landing joins.
  const rows = withAddedRows(resultRows(card.card.ruleIds, recipe), tally?.toFix ?? null, tally?.hidden ?? []);
  if (card.state === "idle" || card.state === "failed") {
    const count = countOf(tally, drawnCount(card.card.ruleIds, recipe));
    const lockedCount = tally === null ? recipe.document.locked.filter((id) => !card.card.ruleIds.includes(id)).length : hiddenCount(tally.toFix, tally);
    const urgent = urgentOf(rows) ?? asideUrgentOf(tally);
    const drawnAside = count === 0 ? (extra.aside ?? []) : [];
    const failure = card.state === "failed" && card.failure !== null ? failureCopy(card.failure.error, card.failure.batch, card.card.ruleId !== null && paneFor(card.card.ruleId) !== null, extra.watchOn) : null;
    const primary = failure !== null && failure.primary === "try_again" ? FIX.tryAgain : primaryLabel(rows);
    return {
      kind: "result",
      band: band({ eyebrow: eyebrowOf(chat, urgent !== null, notCalm), title: titleOf(count, grade, scored, asideCount), aside, urgent, right: ring }),
      cardId: card.id,
      recipe,
      rows,
      count,
      primary,
      quiet,
      // Every ticked row that runs something asks: the batch rows, a plain fix, a choice, a passphrase; a pane row never does.
      password: needsPassword(report, rows.filter((r) => r.ticked && r.note !== "show" && r.note !== "steps").map((r) => r.ruleId)),
      lockedCount,
      asideLockedCount: tally === null || count > 0 ? 0 : asideHiddenCount(tally),
      unlockOpen: chat.unlockOpen,
      licensed,
      checkMore: report !== null && report.results.some((r) => r.status === "review" || r.status === "unknown"),
      failure: failure === null ? null : { title: failure.title, body: failure.body },
      walk,
      nothing: count === 0,
      asideCount,
      asideRows: drawnAside,
      // With no row drawn above it the line drops "more". Free counts the items for tech users in the full-version line instead (DESIGN-TIERS 1.1).
      hiddenLine: licensed ? hiddenLineOf(tally?.setAside.technical.length ?? 0, rows.length === 0 && drawnAside.length === 0) : null,
      unreadableLine: unreadableLineOf(extra.unreadable ?? 0),
    };
  }
  if (card.state === "working") {
    const fixing = scan.kind === "ready" ? scan.fixing : null;
    const ticked = recipe.ticked.filter((id) => recipe.document.run.includes(id));
    const batch = batchRows(ticked, fixing);
    const done = batch.filter((r) => r.word === "done").length;
    const of = batch.length;
    return {
      kind: "working",
      band: band({ title: of === 1 ? BATCH.titleOne : BATCH.title.replace("{n}", String(of)), password: needsPassword(report, ticked), right: { kind: "count", value: done, of, word: CHECKUP.doneWord, critical: false }, bar: { fraction: of === 0 ? 0 : done / of, shimmer: true } }),
      cardId: card.id,
      rows: batch,
      noted: notedRows(rows, recipe, extra.order ?? []),
      preparing: fixing === null,
      quiet,
    };
  }
  // Resolved or stale: the walk goes on while a panel card is live or a step is left inside it; the closing line once the end message landed or nothing is left.
  const fixedRows = card.rows.filter((r) => r.ok).length;
  const index = walkIndexOf(chat, card, recipe);
  const ended = chat.messages.some((m, i) => m.kind === "app" && m.label === "end" && i > chat.messages.indexOf(card));
  if (ended || (walk === null && (extra.undone === 0 || index === null))) return closing(endTitle, false);
  const n = index?.n ?? 0;
  const i = index?.i ?? 1;
  const lead = n === 1 ? BATCH.walkLeadOne : BATCH.walkLead.replace("{n}", String(n));
  // With nothing fixed (only panes were ticked) the title is the short count form, so it stays on one line beside the count.
  const walkTitle = n === 1 ? BATCH.walkTitleOne : BATCH.walkTitle.replace("{n}", String(n));
  return {
    kind: "done",
    band: band({
      title: fixedRows === 0 ? walkTitle : fixedRows === 1 ? BATCH.doneOne : BATCH.done.replace("{n}", String(fixedRows)),
      lead,
      // Counts down: the rows still left with the person, this one included.
      right: { kind: "count", value: n - i + 1, of: null, word: CHECKUP.leftWithYou, critical: false },
      bar: { fraction: Math.min(1, (card.rows.length + i - 1) / Math.max(1, card.rows.length + n)), shimmer: false },
    }),
    record: recordRowsOf(chat),
    walk,
    index,
    quiet,
  };
}
