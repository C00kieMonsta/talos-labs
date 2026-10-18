import { useEffect } from "react";
import type { CheckupInput, FishyKind, GuidedPlan, NextAction, RuleId } from "@talos/core";
import { MACOS_CATALOG, nextAction, toExplainerContext } from "@talos/core";
import { useApp } from "../app/context";
import { watchActive } from "../app/gate";
import { ICONS } from "../app/icons";
import type { IconComponent } from "../app/icons";
import { CountUp } from "../components/CountUp";
import { GuidedModelBlock } from "../components/GuidedModelBlock";
import { Icon } from "../components/Icon";
import { CONNECT_POLL_MS, notConnectedFor, useConnect } from "../scan/ai-connect";
import { lastReport } from "../scan/machine";
import { useBrief } from "../scan/useBrief";
import { useWatchController } from "../watch/watch-controller";
import { useGuidedHero } from "./GuidedShell";
import { StepFrame } from "./StepFrame";
import { END, FISHY, NEXT, WATCH, WATCH_ON } from "./copy";
import { useFishyController } from "./fishy/controller";
import { guidedFor } from "./plan";

/** The rules still failing that were steps the person moved past: snoozed, waiting, or converted and left. */
export function stillWaiting(plan: GuidedPlan): readonly RuleId[] {
  return plan.later;
}

/** The sentence under the headline: the biggest risk left, a high rule's headline, or the calm line. With the watch on, the calm line is the watch's. */
export function urgencyLine(next: NextAction | null, watchOn = false): string {
  const nextTime = watchOn ? WATCH_ON.nextTime : END.nextTime;
  if (next === null) return nextTime;
  const headline = guidedFor(next.ruleId).headline;
  if (next.severity === "critical") return `${headline}. ${END.biggestRisk}`;
  if (next.severity === "high") return `${headline}.`;
  return nextTime;
}

interface EndRow {
  readonly key: string;
  readonly text: string;
  onOpen(): void;
}

/** A label and its 44 px rows. Every row is one control that opens Details, and its name ends with that word. */
function EndGroup({ id, label, icon, rows }: { id: string; label: string; icon: IconComponent; rows: readonly EndRow[] }) {
  const labelId = `guided-end-${id}`;
  return (
    <section className="guided-end-group" aria-labelledby={labelId}>
      <h2 id={labelId} className="guided-end-label">
        {label}
      </h2>
      <ul className="guided-end-list" role="list">
        {rows.map((row) => (
          <li key={row.key}>
            <button type="button" className="guided-end-row" aria-label={`${row.text} ${END.details}`} onClick={row.onOpen}>
              <Icon icon={icon} size={20} className="guided-end-row-icon" />
              <span className="guided-end-row-text">{row.text}</span>
              <Icon icon={ICONS.chevronRight} size={16} className="guided-end-row-chevron" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The highlighted "Do this next" card: headline, why, and the screen's one primary button. */
function NextCard({ next, onClick }: { next: NextAction; onClick(): void }) {
  const strings = guidedFor(next.ruleId);
  const cue = next.severity === "critical" || next.severity === "high" ? ` guided-next-${next.severity}` : "";
  return (
    <section className="guided-end-group guided-next" aria-labelledby="guided-end-next">
      <h2 id="guided-end-next" className="guided-end-label">
        {END.next}
      </h2>
      <div className={`guided-next-card${cue}`}>
        <p className="guided-next-headline">{strings.headline}</p>
        <p className="guided-next-why">{strings.why}</p>
        <button type="button" className="button button-primary guided-primary" onClick={onClick}>
          {NEXT[next.kind]}
        </button>
      </div>
    </section>
  );
}

/** The watch's act-now card: the top item's headline, the evidence sentence and the screen's one primary, in place of "Do this next". */
function ActNowCard({ kind, onClick }: { kind: FishyKind; onClick(): void }) {
  return (
    <section className="guided-end-group guided-next" aria-labelledby="guided-end-next">
      <h2 id="guided-end-next" className="guided-end-label">
        {END.next}
      </h2>
      <div className="guided-next-card guided-next-critical guided-next-watch">
        <p className="guided-next-headline">{FISHY.noticed.headline[kind]}</p>
        <p className="guided-next-why">{FISHY.evidence}</p>
        <button type="button" className="button button-primary guided-primary" onClick={onClick}>
          {FISHY.noticed.primary}
        </button>
      </div>
    </section>
  );
}

/** "Get things explained": one row under the groups, never the "Do this next" card. */
function ConnectRow({ onOpen }: { onOpen(): void }) {
  return (
    <ul className="guided-end-list" role="list">
      <li>
        <button type="button" className="guided-end-row guided-end-row-connect" aria-label={`${END.explained}. ${END.explainedSub}`} onClick={onOpen}>
          <Icon icon={ICONS.extensions} size={20} className="guided-end-row-icon" />
          <span className="guided-end-row-text">
            {END.explained}{" "}
            <span className="guided-end-row-sub">{END.explainedSub}</span>
          </span>
          <Icon icon={ICONS.chevronRight} size={16} className="guided-end-row-chevron" />
        </button>
      </li>
    </ul>
  );
}

export interface EndScreenProps {
  readonly plan: GuidedPlan;
  readonly fixed: readonly RuleId[];
  onCheckAgain(): void;
  /** "Do this next" with a step to run; a "details" action opens the finding instead. */
  onNext(action: NextAction): void;
  /** Opens the Connect screen; defaults to the controller's open() returning here. */
  onConnect?(): void;
}

/** All done, partial with the grouped rows, nothing to do, or nothing read. The "Do this next" button is the one primary; "Check again" stays the link. */
export function EndScreen({ plan, fixed, onCheckAgain, onNext, onConnect }: EndScreenProps) {
  const { router, scan, ai, settings, gate, guidedMemory } = useApp();
  const connect = useConnect();
  const { ensureOffered } = connect;
  const watch = useWatchController();
  const fishy = useFishyController();
  // The watch's act-now item outranks the plan's next step: its card holds the one primary. An unlicensed state has no items.
  const actNow = watch.state !== null && watch.state.licensed && watch.state.rating === "act_now" ? (watch.state.items[0] ?? null) : null;
  const watchOn = watchActive(settings, gate);
  useGuidedHero(true, true);
  // The end screen is an AI surface: it asks once which providers are offered and whether one is connected.
  const aiEnabled = settings.explainer.aiEnabled;
  useEffect(() => {
    if (aiEnabled) ensureOffered();
  }, [aiEnabled, ensureOffered]);
  useEffect(() => {
    if (aiEnabled && ai.availability === null) void ai.probe();
  }, [aiEnabled, ai]);
  // A sign-in in progress, or one cancelled before the worker reported its end: re-read it until it settles.
  useEffect(() => {
    if (!aiEnabled || ai.availability !== "connecting") return;
    return ai.reprobe(CONNECT_POLL_MS);
  }, [aiEnabled, ai.availability, ai.reprobe]);
  // The same predicate as the Explain disclosure, so both surfaces agree on "nothing is connected".
  const showConnect = aiEnabled && notConnectedFor(settings.explainer.provider, ai.availability) && !connect.askedRecently && connect.connectable;
  const openConnect = onConnect ?? (() => connect.open({ name: "guided" }));
  const waiting = stillWaiting(plan);
  // Rules left alone or kept for a technical person are listed, but they never stop the Mac being "in good shape".
  const nothingOpen = waiting.length === 0 && plan.locked.length === 0;
  const allDone = fixed.length > 0 && nothingOpen;
  const nothing = fixed.length === 0 && nothingOpen;
  // Nothing to fix because nothing (or not everything) could be read is not "nothing needs fixing".
  const unread = nothing && plan.unreadable > 0;
  const allUnread = unread && plan.unreadable >= MACOS_CATALOG.rules.length;
  const unreadable = plan.unreadable > 0 ? `I couldn't check ${plan.unreadable === 1 ? "1 area" : `${plan.unreadable} areas`}.` : null;
  const report = lastReport(scan.scan);
  const next = report === null || unread ? null : nextAction(plan, report);
  // While the watch says act now, the screen never reads calm: the title is the watch's own
  // status word and the sentence under it is the item's headline, the way a high rule's is.
  // An accepted rule changes the two calm titles at every severity: the group under them says it was the person's choice.
  const chosen = plan.accepted.length > 0;
  const title = actNow !== null ? WATCH.act : allDone ? (chosen ? END.partial : END.allDone) : unread ? (allUnread ? END.unreadableAll : END.unreadableSome) : nothing ? (chosen ? END.nothingLeft : END.nothing) : fixed.length > 0 ? END.partial : END.nothingToday;
  const sentence = actNow !== null ? `${FISHY.noticed.headline[actNow.kind]}.` : urgencyLine(next, watchOn);
  // The line sits under the all-done title only while the calm line is the v0.3 one, not the watch's.
  const allDoneLine = allDone && !chosen && !watchOn && sentence === END.nextTime;
  const body = unread && actNow === null ? (
    <p>{watchOn ? WATCH_ON.tryAgain : END.tryAgain}</p>
  ) : (
    <>
      {fixed.length > 0 && (!allDone || chosen) && (
        <p>
          <CountUp value={fixed.length} /> {fixed.length === 1 ? "thing" : "things"} fixed today.
        </p>
      )}
      {allDoneLine && <p>{END.allDoneLine}</p>}
      <p>{sentence}</p>
    </>
  );
  const findings = () => router.navigate({ name: "findings" });
  const finding = (id: RuleId) => () => router.navigate({ name: "finding", ruleId: id });
  // The next rule leaves the rows only while its own card is shown.
  const without = (ids: readonly RuleId[]) => ids.filter((id) => actNow !== null || id !== next?.ruleId);
  const ruleRows = (ids: readonly RuleId[]): EndRow[] => without(ids).map((id) => ({ key: id, text: guidedFor(id).headline, onOpen: finding(id) }));
  const groups = [
    { id: "waiting", label: END.waiting, icon: ICONS.watch, rows: ruleRows(waiting) },
    { id: "locked", label: END.locked, icon: ICONS.licence, rows: ruleRows(plan.locked) },
    { id: "accepted", label: END.chosen, icon: ICONS.eyeOff, rows: ruleRows(plan.accepted) },
    { id: "left-alone", label: END.leftAlone, icon: ICONS.eyeOff, rows: ruleRows(plan.leftAlone) },
    { id: "technical", label: END.technical, icon: ICONS.developer, rows: ruleRows(plan.technical) },
    { id: "unreadable", label: END.unreadable, icon: ICONS.question, rows: unreadable === null ? [] : [{ key: "unreadable", text: unreadable, onOpen: findings }] },
  ].filter((group) => group.rows.length > 0);
  /* AI presence region (DESIGN-AI-PRESENCE moment 3): the close, requested once per fixed list and shown under the card. */
  const closable = fixed.length > 0 && (title === END.allDone || title === END.partial);
  const planSlotKey = scan.scan.kind === "ready" ? (scan.scan.brief.plan?.key ?? plan.reportId) : plan.reportId;
  const endKey = `${planSlotKey}|${fixed.join(",")}`;
  const nextRuleId = next !== null && next.kind !== "unlock" ? next.ruleId : null;
  const { brief: requestBrief } = scan;
  const fixedKey = fixed.join(",");
  useEffect(() => {
    if (!closable || !aiEnabled || report === null) return;
    const context = toExplainerContext(report, MACOS_CATALOG, settings.profile, Object.keys(guidedMemory.accepted) as RuleId[]);
    const input: CheckupInput = { moment: "end", context, stepRuleIds: [], fixedRuleIds: fixedKey.length === 0 ? [] : (fixedKey.split(",") as RuleId[]), nextRuleId, previous: null };
    void requestBrief("end", input, endKey);
  }, [closable, aiEnabled, report, settings.profile, guidedMemory, fixedKey, nextRuleId, endKey, requestBrief]);
  const endBrief = useBrief("end");
  const endBlock = closable && endBrief.kind === "ready" && endBrief.key === endKey && endBrief.value.summary !== null ? <GuidedModelBlock className="guided-end-brief" text={endBrief.value.summary} provider={endBrief.provider} /> : null;
  const summary = actNow !== null || next !== null || groups.length > 0 || showConnect || endBlock !== null;
  return (
    <StepFrame progress={null} title={title} body={body} mark={!nothing && actNow === null} className="guided-end" link={{ label: END.checkAgain, onClick: onCheckAgain }}>
      {summary && (
        <div className="guided-summary">
          {actNow !== null ? <ActNowCard kind={actNow.kind} onClick={() => fishy.open({ name: "guided" }, "noticed")} /> : next !== null && <NextCard next={next} onClick={next.kind === "details" ? finding(next.ruleId) : () => onNext(next)} />}
          {endBlock}
          {groups.map((group) => (
            <EndGroup key={group.id} id={group.id} label={group.label} icon={group.icon} rows={group.rows} />
          ))}
          {showConnect && <ConnectRow onOpen={openConnect} />}
        </div>
      )}
    </StepFrame>
  );
}
