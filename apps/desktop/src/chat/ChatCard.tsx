import { useCallback } from "react";
import type { ActivityEvent } from "@talos/core";
import { ICONS, SEVERITY_ICONS } from "../app/icons";
import type { IconComponent, LucideIcon } from "../app/icons";
import { useApp } from "../app/context";
import { formatTime } from "../app/labels";
import { watchActive } from "../app/gate";
import { GuidedModelBlock } from "../components/GuidedModelBlock";
import { Icon } from "../components/Icon";
import { LicenceField } from "../components/LicenceField";
import { PassphraseForm } from "../components/PassphraseSheet";
import { ExplainPanel } from "../guided/ExplainPanel";
import { GuidedList } from "../guided/GuidedList";
import { CHAT, FIX, RECIPE, SHOW, failureCopy } from "../guided/copy";
import { findingFor, guidedFor, paneFor } from "../guided/plan";
import { stepLineFor, useBrief } from "../scan/useBrief";
import { ChatActivity } from "./ChatActivity";
import { ChatWriteUp } from "./ChatWriteUp";
import { cardContent } from "./cards";
import type { ChatHandlers } from "./handlers";
import type { ChatMessage } from "./state";

type Card = Extract<ChatMessage, { kind: "card" }>;

const PRIMARY_LABELS = { try_again: FIX.tryAgain, show_where: FIX.showWhere, next: FIX.next, check_again: FIX.checkAgain } as const;

/** The icon beside a resolved card's line: a tick for done, the pending glyph for a deferral, eye-off for an accept, none otherwise. */
function resultIcon(message: Card): { icon: IconComponent | LucideIcon; tick: boolean } | null {
  if (message.rows.some((r) => !r.ok)) return { icon: ICONS.close, tick: false };
  switch (message.outcome) {
    case "fixed":
    case "watch_passed":
    case "checked":
    case "unlocked":
    case "pane_opened":
    case "rescanned":
      return { icon: ICONS.check, tick: true };
    case "snoozed":
    case "watch_expired":
      return { icon: ICONS.watch, tick: false };
    case "accepted":
      return { icon: ICONS.eyeOff, tick: false };
    default:
      return null;
  }
}

export interface ChatCardProps {
  readonly message: Card;
  readonly handlers: ChatHandlers;
  /** The chat's own rows for this card (the watcher, the watch check). */
  readonly extraRows: readonly ActivityEvent[];
  readonly headlineRef?: (el: HTMLHeadingElement | null) => void;
}

/** A paper card from the catalogue: one primary at most, one link at most, the Explain disclosure where the step has one. */
export function ChatCard({ message, handlers, extraRows, headlineRef }: ChatCardProps) {
  const { settings, scan, gate } = useApp();
  const { card, step, state } = message;
  const report = scan.scan.kind === "ready" || scan.scan.kind === "rechecking" ? scan.scan.report : null;
  const finding = report !== null && card.ruleId !== null ? findingFor(report, card.ruleId) : null;
  // Contract 5: a batch asks for the password when any id that will run (the recipe's ticked rows) needs it per fix-catalog.json; unknown reads as asking.
  const batchIds = message.recipe === null ? card.ruleIds : message.recipe.ticked;
  const batchPassword = report === null || batchIds.some((id) => findingFor(report, id)?.fix.apply.kind !== "in_app") || batchIds.some((id) => { const f = findingFor(report, id); return f?.fix.apply.kind === "in_app" && f.fix.apply.needsPassword; });
  const needsPassword = card.kind === "batch" ? batchPassword : finding?.fix.apply.kind === "in_app" ? finding.fix.apply.needsPassword : true;
  const noticedTime = message.noticedAt === null ? null : formatTime(message.noticedAt);
  const content = cardContent({ card, step, item: message.item, noticedAt: message.noticedAt, ...(message.recipe === null ? {} : { recipe: message.recipe }) }, { needsPassword, noticedTime });
  const fixing = scan.scan.kind === "ready" ? scan.scan.fixing : null;
  const runs = card.kind === "fix" || card.kind === "batch";
  const working = state === "working";
  const preparing = working && runs && fixing === null;
  const cue = card.severity === "critical" || card.severity === "high" ? ` chat-card-${card.severity}` : "";
  const wantsExplain = content.explainRuleId !== null && settings.explainer.aiEnabled && (card.kind === "fix" || card.kind === "batch" || card.kind === "show" || card.kind === "explain");
  const failure = state === "failed" && message.failure !== null ? failureCopy(message.failure.error, message.failure.batch, card.ruleId !== null && paneFor(card.ruleId) !== null, watchActive(settings, gate)) : null;
  const doneRows = message.rows.map((r) => ({ key: r.ruleId, text: r.text, icon: r.ok ? ("ok" as const) : ("failed" as const), tag: r.tag }));
  // A recipe with every row unticked has nothing to run, so its primary waits.
  const noTicks = content.checklist.length > 0 && !content.checklist.some((r) => r.ticked);
  // The batch's disclosure lists the other rows as its own picker, so "this" is never a guess.
  const explainOthers = card.kind === "batch" ? card.ruleIds.filter((id) => id !== content.explainRuleId) : [];
  const icon = state === "resolved" ? resultIcon(message) : null;
  // The disclosure's state is spoken by the chat's one status element, never by a live region inside the log.
  const onExplainState = useCallback((text: string | null) => text !== null && handlers.explainState(text), [handlers]);
  // The cached step line (DESIGN-AI-PRESENCE moment 2): a batch reads its first rule's; under the link, never between the body and the primary. A show card keeps it while its watcher runs (busy slots and "later", 2026-10-18).
  const planBrief = useBrief("plan");
  const stepLine = state === "idle" || (working && card.kind === "show") ? stepLineFor(planBrief, step?.kind === "batch" ? (step.ruleIds[0] ?? null) : card.ruleId) : null;
  return (
    <div className={`chat-card${cue}`} data-kind={card.kind} data-state={state} data-live={message.live ? "true" : undefined} data-recipe={message.recipe === null ? undefined : "true"}>
      <h2 ref={headlineRef} className="chat-headline chat-card-headline" tabIndex={-1}>
        {content.urgent && <Icon icon={SEVERITY_ICONS.critical} size={16} className="chat-card-urgent-icon" />}
        {failure !== null ? failure.title : content.headline}
      </h2>
      {state === "idle" || state === "working" ? (
        <>
          {content.body !== null && <p className="chat-card-body">{content.body}</p>}
          {state === "idle" && content.checklist.length > 0 && (
            <ul className="guided-list recipe-list" role="list">
              {content.checklist.map((row) => (
                <li key={row.ruleId} className="guided-row guided-row-none">
                  <label>
                    <input type="checkbox" checked={row.ticked} onChange={() => handlers.toggleRecipe(message.id, row.ruleId)} />
                    <span className="guided-row-text">{row.text}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {state === "working" && content.checklist.length > 0 && <GuidedList rows={content.checklist.filter((r) => r.ticked).map((r) => ({ key: r.ruleId, text: r.text, icon: "none" as const }))} />}
          {content.meta !== null && <p className="guided-meta-line chat-card-meta">{content.meta}</p>}
          {content.folder !== null && <p className="chat-card-folder">{CHAT.folder.replace("{name}", content.folder)}</p>}
          {content.list.length > 0 && <GuidedList rows={content.list.map((text) => ({ key: text, text, icon: "none" as const }))} />}
          {state === "idle" && content.later.length > 0 && (
            <>
              <p className="chat-card-meta chat-recipe-then">{RECIPE.then}</p>
              <GuidedList rows={content.later.map((text) => ({ key: text, text, icon: "none" as const }))} />
            </>
          )}
        </>
      ) : null}
      {failure !== null && failure.body !== null && <p className="chat-card-body">{failure.body}</p>}
      {(working || state === "resolved" || state === "failed") && <ChatActivity cardId={message.id} fixing={working || state === "failed" ? fixing : null} preparing={preparing} extra={extraRows} />}
      {working && message.result !== null && (
        <p className="chat-result">
          {message.result} {card.ruleId !== null ? guidedFor(card.ruleId).where : ""} {SHOW.notice}
        </p>
      )}
      {working && card.kind === "show" && message.result !== null && (
        <button type="button" className="guided-link" onClick={() => handlers.checkAgain(message.id)}>
          {FIX.checkAgain}
        </button>
      )}
      {(state === "resolved" || state === "stale") && message.result !== null && (
        <p className="chat-result" data-outcome={state}>
          {icon !== null && <Icon icon={icon.icon} size={20} className={icon.tick ? "chat-result-icon guided-tick" : "chat-result-icon"} />}
          <span>{message.result}</span>
        </p>
      )}
      {state === "resolved" && doneRows.length > 0 && <GuidedList rows={doneRows} />}
      {state === "idle" && card.kind === "write_up" && message.writeUpText !== null && <ChatWriteUp text={message.writeUpText} copiedAt={message.copiedAt} savedAt={message.savedAt} onCopy={() => handlers.primary(message.id)} onSave={() => handlers.save(message.id)} />}
      {state === "idle" && content.passphrase && <PassphraseForm keyPath={content.keyPath} submitLabel={FIX.passphrase} autoFocus={false} onSubmit={(passphrase) => handlers.primary(message.id, passphrase)} />}
      {state === "idle" && content.primary !== null && !content.passphrase && card.kind !== "write_up" && (
        <button type="button" className="button button-primary chat-card-primary" disabled={noTicks} onClick={() => handlers.primary(message.id)}>
          {content.primary}
        </button>
      )}
      {state === "failed" && failure !== null && (
        <button type="button" className="button button-primary chat-card-primary" onClick={() => handlers.primary(message.id)}>
          {PRIMARY_LABELS[failure.primary]}
        </button>
      )}
      {state === "idle" && content.licence && <LicenceFieldSlot cardId={message.id} handlers={handlers} />}
      {state === "idle" && content.link !== null && (
        <button type="button" className="guided-link" onClick={() => handlers.link(message.id)}>
          {content.link}
        </button>
      )}
      {state === "failed" && failure !== null && failure.later && (
        <button type="button" className="guided-link" onClick={() => handlers.link(message.id)}>
          {FIX.later}
        </button>
      )}
      {state === "idle" && content.foot !== null && <p className="chat-card-meta chat-recipe-rest">{content.foot}</p>}
      {stepLine !== null && planBrief.kind === "ready" && <GuidedModelBlock className="chat-step-line" text={stepLine.line} provider={planBrief.provider} />}
      {wantsExplain && (state === "idle" || state === "working") && content.explainRuleId !== null && <ExplainPanel ruleId={content.explainRuleId} others={explainOthers} announce={false} onState={onExplainState} authored={card.kind === "batch"} />}
    </div>
  );
}

function LicenceFieldSlot({ cardId, handlers }: { cardId: string; handlers: ChatHandlers }) {
  const { adapters } = useApp();
  return (
    <div className="guided-licence">
      <LicenceField onBuy={() => void adapters.fixes.openBuyPage()} onUnlocked={() => handlers.licenceAccepted(cardId)} />
    </div>
  );
}
