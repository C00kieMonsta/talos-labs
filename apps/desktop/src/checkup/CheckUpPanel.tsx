import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Ref } from "react";
import type { RuleId } from "@talos/core";
import { useApp } from "../app/context";
import { motionOff } from "../app/motion";
import type { ChatHandlers } from "../chat/handlers";
import type { UseChat } from "../chat/useChat";
import { BATCH, CHECKUP, RESULT, SHOW } from "../guided/copy";
import type { GuidedController } from "../guided/state";
import { ClosingBody } from "./ClosingBody";
import { panelViewOf } from "./derive";
import type { PanelView, PermissionLine } from "./derive";
import { hasPermissionStep, permissionLine } from "./derive";
import { Diagnosing } from "./DiagnosingBody";
import { DoneBody } from "./DoneBody";
import { AsideRows } from "./AsideRows";
import { PanelBand, openOverviewAt, openSetAside } from "./PanelBand";
import { ClosingFoot, PanelFoot, PanelFootDisabled, PanelFootFullCheckUp } from "./PanelFoot";
import { ReadyBody } from "./ReadyBody";
import { ResultRows } from "./ResultRows";
import { WalkCard } from "./WalkCard";
import { usePanelExtra } from "./usePanelExtra";
import { WorkingBody } from "./WorkingBody";

/** What Home reaches into: the chat's "Show me in the list" scrolls a row into view and flashes it. */
export interface CheckUpPanelHandle {
  scrollToRow(ruleId: RuleId): void;
}

export interface CheckUpPanelProps {
  /** Home has its own measured progress live region. Standalone panels use the chat's status. */
  readonly announceProgress?: boolean;
  /** Keep one active manual fix visible without the full checklist or its duplicate footer. */
  readonly focusActiveStep?: boolean;
  readonly chat: UseChat;
  readonly controller: GuidedController;
  onStart(): void;
  /** At 900 the folded bar holds the window's one primary, so the foot's goes quiet. */
  readonly folded?: boolean;
  /** The band, for Home's IntersectionObserver. */
  readonly bandRef?: (el: HTMLDivElement | null) => void;
  readonly panelRef?: Ref<CheckUpPanelHandle>;
}

const FLASH_MS = 1500;

/** The check-up panel (DESIGN-HOME-V2 section 2): one card, the band that stays, the body that scrolls, the foot with the one primary. */
export function CheckUpPanel({ chat, controller, onStart, folded = false, bandRef, panelRef, focusActiveStep = false, announceProgress = true }: CheckUpPanelProps) {
  const { scan, gate, capabilities, guidedMemory } = useApp();
  const bridge = controller.chat;
  const { phase } = controller;
  const licensed = gate.licensed;
  const plan = bridge.plan;
  // The permission line draws when the step is in the plan and the grant was missing at landing; marked asked once per report, no recheck (useCapabilityPoll re-reads the browsers on a grant).
  const landed = phase.kind === "chat" && hasPermissionStep(plan);
  const asked = guidedMemory.permissionAskedAt.full_disk_access !== undefined;
  const markedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!landed || plan === null || asked || markedFor.current === plan.reportId || bridge.permission === "granted") return;
    markedFor.current = plan.reportId;
    bridge.markPermissionAsked();
  }, [landed, plan, asked, bridge]);
  const permission = landed && (asked || bridge.permission !== "granted") ? permissionLine(plan, bridge.permission, capabilities?.bundled !== false) : null;
  const extra = usePanelExtra(controller, chat);
  const view = useMemo(() => panelViewOf(phase, chat.state, scan.scan, licensed, extra), [phase, chat.state, scan.scan, licensed, extra]);
  const body = useRef<HTMLDivElement | null>(null);
  const title = useRef<HTMLHeadingElement | null>(null);
  // The pressed primary unmounts with its body (ready to diagnosing, result to working, done to closing): the band's title takes focus, so a keyboard user keeps a place.
  const previousKind = useRef(view.kind);
  useEffect(() => {
    const before = previousKind.current;
    previousKind.current = view.kind;
    if (before === view.kind) return;
    const pressed = (before === "ready" && view.kind === "diagnosing") || (before === "result" && view.kind === "working") || (before === "done" && view.kind === "closing");
    const walkFocused = document.activeElement instanceof HTMLElement && document.activeElement.classList.contains("walk-headline") && document.activeElement.isConnected;
    if (pressed && !walkFocused) title.current?.focus({ preventScroll: true });
  }, [view.kind]);
  const [scrolled, setScrolled] = useState(false);
  const [flash, setFlash] = useState<RuleId | null>(null);
  useImperativeHandle(
    panelRef,
    () => ({
      scrollToRow(ruleId) {
        const el = body.current?.querySelector(`[data-rule-id="${ruleId}"]`);
        if (el === null || el === undefined || typeof el.scrollIntoView !== "function") return;
        el.scrollIntoView({ block: "nearest", behavior: motionOff() ? "auto" : "smooth" });
        setFlash(ruleId);
      },
    }),
    [],
  );
  useEffect(() => {
    if (flash === null) return;
    const timer = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);
  const [more, setMore] = useState(false);
  const measure = useCallback(() => {
    const el = body.current;
    const below = el !== null && el.scrollHeight - el.scrollTop - el.clientHeight > 1;
    setMore((was) => (was === below ? was : below));
    const above = el !== null && el.scrollTop > 0;
    setScrolled((was) => (was === above ? was : above));
  }, []);
  // Rows grow, cards open and the window resizes, so the body is measured after every render and on resize.
  useLayoutEffect(measure);
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);
  const onScroll = measure;
  const handlers = chat.controller;
  const quiet = (view.kind !== "diagnosing" && view.quiet) || (folded && view.kind !== "diagnosing");
  const still = motionOff();
  const fixing = scan.scan.kind === "ready" ? scan.scan.fixing : null;
  // The body and the foot remount on a view change, so the kit's 200 ms crossfade plays once per state; never under reduced motion.
  const entrance = still ? "" : " guided-in";
  const bodyClass = `panel-body${scrolled ? " scrolled" : ""}${more ? " more" : ""}${entrance}`;
  const focused = focusActiveStep && (view.kind === "result" || view.kind === "done") ? view.walk : null;
  if (focused !== null) return <section className="panel panel-guidance" data-view={view.kind} aria-label="Current setting steps"><div ref={body} className="panel-guidance-body"><WalkCard card={focused} index={view.kind === "done" ? view.index : null} handlers={handlers} extra={chat.extras[focused.id] ?? []} /></div></section>;
  return (
    <section className="panel" data-view={view.kind} aria-label={CHECKUP.eyebrow}>
      {view.kind === "diagnosing" ? <Diagnosing pacer={chat.pacer} handlers={handlers} bandRef={bandRef} titleRef={title} announce={announceProgress} /> : <PanelBand band={view.band} busy={chat.busy} bandRef={bandRef} titleRef={title} onAside={() => openSetAside(handlers.navigate)} />}
      {view.kind === "ready" && <ReadyBody key="ready" variant={view.variant} error={view.error} button={view.button} quiet={quiet} onStart={view.variant === "first_run" ? onStart : controller.start} />}
      {view.kind === "result" && (
        <>
          <div key="result-body" ref={body} className={bodyClass} onScroll={onScroll}>
            {view.failure !== null && (
              <p className="panel-failure" role="alert">
                {view.failure.title}
                {view.failure.body !== null && ` ${view.failure.body}`}
              </p>
            )}
            <ResultRows cardId={view.cardId} rows={view.rows} idle={view.failure === null} unlockOpen={view.unlockOpen} lockedCount={view.lockedCount} flash={flash} handlers={handlers} />
            {(view.asideRows.length > 0 || view.asideLockedCount > 0) && (
              <AsideRows
                rows={view.asideRows}
                onDoNow={(ruleId) => {
                  if (handlers.doNow?.(ruleId) !== true) openSetAside(handlers.navigate);
                }}
                lockedCount={view.asideLockedCount}
                cardId={view.cardId}
                unlockOpen={view.unlockOpen}
                handlers={handlers}
              />
            )}
            {view.walk !== null && <WalkCard card={view.walk} index={null} extra={chat.extras[view.walk.id] ?? []} handlers={handlers} />}
          </div>
          {/* The notes sit outside the scrolling body, so a long list never hides them. */}
          {view.hiddenLine !== null && <PanelNote kind="hidden" text={view.hiddenLine} link={RESULT.hiddenLink} onClick={() => handlers.navigate({ name: "settings" })} />}
          {view.unreadableLine !== null && <PanelNote kind="unreadable" text={view.unreadableLine} link={RESULT.seeWhich} onClick={() => openOverviewAt(handlers.navigate, "couldnt-check")} />}
          {permission !== null && <PermissionNotice line={permission} handlers={handlers} />}
          <ResultFoot key="result-foot" view={view} quiet={quiet} handlers={handlers} />
        </>
      )}
      {view.kind === "working" && (
        <div key="working-body" ref={body} className={bodyClass} onScroll={onScroll}>
          <WorkingBody cardId={view.cardId} rows={view.rows} noted={view.noted} fixing={fixing} preparing={view.preparing} />
        </div>
      )}
      {view.kind === "done" && (
        <div key="done-body" ref={body} className={bodyClass} onScroll={onScroll}>
          <DoneBody record={view.record} walk={view.walk} index={view.index} extras={chat.extras} handlers={handlers} />
        </div>
      )}
      {view.kind === "closing" && (
        <>
          {(view.rows.length > 0 || view.lockedCount > 0) && (
            <div key="closing-body" ref={body} className={bodyClass} onScroll={onScroll}>
              <ClosingBody rows={view.rows} lockedCount={view.lockedCount} cardId={view.cardId} unlockOpen={view.unlockOpen} handlers={handlers} />
            </div>
          )}
          {permission !== null && <PermissionNotice line={permission} handlers={handlers} />}
          <ClosingFoot key="closing-foot" licensed={licensed && !view.nothing} quiet={quiet} handlers={handlers} />
        </>
      )}
    </section>
  );
}

function ResultFoot({ view, quiet, handlers }: { view: Extract<PanelView, { kind: "result" }>; quiet: boolean; handlers: UseChat["controller"] }) {
  // A brought-back row has no tick, so its walk card holds the one primary.
  if (view.nothing || (view.rows.length > 0 && view.rows.every((r) => r.added))) return <PanelFoot cardId={view.cardId} primary={null} quiet={false} handlers={handlers} />;
  // Free with no drawn row: the Full check-up is the one next step when something is there to check (DESIGN-TIERS 1.1).
  if (!view.licensed && view.rows.length === 0) return view.checkMore ? <PanelFootFullCheckUp quiet={quiet} handlers={handlers} /> : <PanelFoot cardId={view.cardId} primary={null} quiet={false} handlers={handlers} />;
  // A by-hand row has no tick, so a list of only those has no primary.
  if (view.rows.every((r) => r.note === "steps")) return <PanelFoot cardId={view.cardId} primary={null} quiet={false} handlers={handlers} />;
  if (view.primary === null) return <PanelFootDisabled label={view.licensed ? BATCH.button : SHOW.button} handlers={handlers} />;
  return <PanelFoot cardId={view.cardId} primary={view.primary} quiet={quiet || view.walk !== null} handlers={handlers} />;
}

/** The Full Disk Access line between the rows and the foot: one sentence and at most one way out, a link so the panel keeps its one primary. */
function PermissionNotice({ line, handlers }: { line: PermissionLine; handlers: Pick<ChatHandlers, "permission" | "reopen"> }) {
  const way = line.wayOut;
  return (
    <p className="panel-notice" data-permission={line.kind}>
      {line.text}
      {way !== null && " "}
      {way !== null && (
        <button type="button" className="guided-link" onClick={() => (way.action === "reopen" ? handlers.reopen() : handlers.permission())}>
          {way.label}
        </button>
      )}
    </p>
  );
}

/** One line between the rows and the foot with one link (the hidden items, the unread ones); never a primary. */
function PanelNote({ kind, text, link, onClick }: { kind: "hidden" | "unreadable"; text: string; link: string; onClick(): void }) {
  return (
    <p className="panel-note" data-note={kind}>
      {text}{" "}
      <button type="button" className="guided-link" onClick={onClick}>
        {link}
      </button>
    </p>
  );
}
