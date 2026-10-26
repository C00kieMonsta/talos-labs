import { useEffect, useRef } from "react";
import type { ActivityEvent } from "@talos/core";
import { useFixActivity } from "../activity/useActivity";
import { useApp } from "../app/context";
import { watchActive } from "../app/gate";
import { motionOff } from "../app/motion";
import { cardContent } from "../chat/cards";
import type { ChatHandlers } from "../chat/handlers";
import type { ChatMessage } from "../chat/state";
import { PassphraseForm } from "../components/PassphraseSheet";
import { ACCEPT, ACTIVITY, CHAT, CHECKUP, FIX, RESULT, SHOW, failureCopy } from "../guided/copy";
import { guidedFor, paneFor } from "../guided/plan";
import { ActivityRows, activityRow } from "./RecordRows";

type Card = Extract<ChatMessage, { kind: "card" }>;

const PRIMARY_LABELS = { try_again: FIX.tryAgain, show_where: FIX.showWhere, next: FIX.next, check_again: FIX.checkAgain } as const;

/** The step's note word for the meta line: a pane, a passphrase, a choice; null on a plain fix. */
export function walkNote(card: Card): string | null {
  const step = card.step;
  if (step?.kind === "show") return RESULT.noteShow;
  if (step?.kind === "fix" && step.passphrase) return RESULT.notePassword;
  if (step?.kind === "fix" && step.choice.kind !== "none") return RESULT.noteChoice;
  return null;
}

/** "1 of 3 · needs a choice", or the bare count on a plain fix. */
export function walkMeta(index: { i: number; n: number }, note: string | null): string {
  const count = ACTIVITY.words.running.replace("{i}", String(index.i)).replace("{n}", String(index.n));
  return note === null ? count : CHECKUP.walkMeta.replace("{i}", String(index.i)).replace("{n}", String(index.n)).replace("{note}", note);
}

/** The working step's activity rows: the fix rows from the scan machine plus the chat's own (the watcher). */
function WalkActivity({ card, extra }: { card: Card; extra: readonly ActivityEvent[] }) {
  const { scan } = useApp();
  const fixing = scan.scan.kind === "ready" ? scan.scan.fixing : null;
  const runs = card.card.kind === "fix";
  const rows = useFixActivity(card.id, runs ? fixing : null, runs && fixing === null);
  const all = [...rows, ...extra].map((e) => activityRow(e));
  return all.length === 0 ? null : <ActivityRows rows={all} />;
}

export interface WalkCardProps {
  readonly card: Card;
  readonly index: { readonly i: number; readonly n: number } | null;
  /** The chat's own rows for this card (the watcher); none on the accept card. */
  readonly extra?: readonly ActivityEvent[];
  readonly handlers: Pick<ChatHandlers, "primary" | "link" | "checkAgain" | "cancelWatch">;
}

/**
 * The panel's one slot under the list (DESIGN-HOME-V2 section 2): the accept card after "Leave it alone" on a row, else the walk's live step card
 * with its meta line, its headline, one line of why, the passphrase form for a login key, its own primary and "Do this later". Each card is one macOS dialog at most.
 * The choices list draws only when a step offers two actions; the fix engine offers one today, so the step's verb is the primary.
 */
export function WalkCard({ card, index, extra = [], handlers }: WalkCardProps) {
  const { settings, gate, scan, catalog } = useApp();
  const headline = useRef<HTMLHeadingElement | null>(null);
  const focusedCard = useRef<string | null>(null);
  // A card landing in the slot scrolls into view and takes focus, as the chat's promoted card does.
  useEffect(() => {
    const box = headline.current?.closest(".walk") ?? null;
    const arrived = focusedCard.current !== card.id;
    focusedCard.current = card.id;
    if (arrived && box !== null && typeof box.scrollIntoView === "function") box.scrollIntoView({ block: "nearest", behavior: motionOff() ? "auto" : "smooth" });
    // A state change can remove the pressed control. Restore its place without
    // interrupting a question or another control the person moved to meanwhile.
    const focused = document.activeElement;
    const containerFocused = focused instanceof HTMLElement && box !== null && focused.contains(box);
    if (arrived || focused === document.body || containerFocused) headline.current?.focus({ preventScroll: true });
  }, [card.id, card.state]);
  const idle = card.state === "idle";
  const working = card.state === "working";
  if (card.card.kind === "accept" && card.card.ruleId !== null) {
    return (
      <div className="walk" data-cue="none" data-kind="accept" data-card-id={card.id}>
        <p className="meta">{guidedFor(card.card.ruleId).headline}</p>
        <h2 className="walk-headline" tabIndex={-1} ref={headline}>
          {CHECKUP.acceptTitle}
        </h2>
        <p className="walk-why">{CHAT.acceptBody}</p>
        {idle && (
          <div className="walk-actions">
            <button type="button" className="button button-primary" onClick={() => handlers.primary(card.id)}>
              {CHAT.chips.leaveAlone}
            </button>
            <button type="button" className="guided-link" onClick={() => handlers.link(card.id)}>
              {ACCEPT.primary}
            </button>
          </div>
        )}
      </div>
    );
  }
  const ruleId = card.card.ruleId ?? card.card.ruleIds[0] ?? null;
  const strings = ruleId === null ? null : guidedFor(ruleId);
  const content = cardContent({ card: card.card, step: card.step, item: card.item, noticedAt: card.noticedAt }, { noticedTime: null });
  const cue = card.card.severity === "critical" || card.card.severity === "high" ? card.card.severity : "none";
  const failure = card.state === "failed" && card.failure !== null ? failureCopy(card.failure.error, card.failure.batch, ruleId !== null && paneFor(ruleId) !== null, watchActive(settings, gate)) : null;
  const why = strings?.why ?? null;
  const steps = catalog.rules.find(rule => rule.id === ruleId)?.fix.steps;
  const manualSteps = card.card.kind === "show" ? idle && ruleId === "TL-MAC-001" ? steps?.slice(1) : card.failure?.error === "settings_unavailable" ? steps : undefined : undefined;
  return (
    <div className="walk" data-cue={cue} data-kind={card.card.kind} data-state={card.state} data-card-id={card.id}>
      {index !== null && <p className="meta">{walkMeta(index, walkNote(card))}</p>}
      <h2 className="walk-headline" tabIndex={-1} ref={headline}>
        {failure !== null ? failure.title : (strings?.headline ?? content.headline)}
      </h2>
      {failure !== null && failure.body !== null && <p className="walk-why">{failure.body}</p>}
      {failure === null && why !== null && <p className="walk-why">{why}</p>}
      {manualSteps && <ol className="walk-steps">{manualSteps.map(step => <li key={step}>{step}</li>)}</ol>}
      {working && card.card.kind === "show" && card.result === null && <p className="walk-result">Opening System Settings…</p>}
      {(working || failure !== null) && <WalkActivity card={card} extra={extra} />}
      {working && card.result !== null && (
        <p className="walk-result">
          {card.result} {strings?.where ?? ""} {SHOW.notice}
        </p>
      )}
      {working && card.card.kind === "show" && (
        <div className="walk-actions">
          {card.result !== null && <button type="button" className="guided-link" onClick={() => handlers.checkAgain(card.id)}>
            {FIX.seeIfItWorked}
          </button>}
          <button type="button" className="toolbar-button" onClick={() => {
            handlers.cancelWatch(card.id);
            headline.current?.focus({ preventScroll: true });
          }}>
            {card.result === null ? "Cancel" : SHOW.cancel}
          </button>
        </div>
      )}
      {idle && content.passphrase && <PassphraseForm keyPath={content.keyPath} submitLabel={FIX.passphrase} autoFocus={false} onSubmit={(passphrase) => handlers.primary(card.id, passphrase)} />}
      {idle && (content.primary !== null || content.link !== null) && (
        <div className="walk-actions">
          {content.primary !== null && !content.passphrase && (
            <button type="button" className="button button-primary" disabled={card.card.kind === "show" && scan.scan.kind === "rechecking"} onClick={() => handlers.primary(card.id)}>
              {content.primary}
            </button>
          )}
          {content.link !== null && (
            <button type="button" className="guided-link" onClick={() => handlers.link(card.id)}>
              {content.link === SHOW.later ? FIX.later : content.link}
            </button>
          )}
        </div>
      )}
      {failure !== null && (
        <div className="walk-actions">
          <button type="button" className="button button-primary" onClick={() => handlers.primary(card.id)}>
            {PRIMARY_LABELS[failure.primary]}
          </button>
          {failure.later && (
            <button type="button" className="guided-link" onClick={() => handlers.link(card.id)}>
              {FIX.later}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
