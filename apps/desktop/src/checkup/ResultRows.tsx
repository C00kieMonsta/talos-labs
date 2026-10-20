import { useEffect, useId, useRef } from "react";
import type { RuleId } from "@talos/core";
import { useApp } from "../app/context";
import { ICONS, SEVERITY_ICONS } from "../app/icons";
import { Icon } from "../components/Icon";
import { LicenceField } from "../components/LicenceField";
import type { ChatHandlers } from "../chat/handlers";
import { CHAT, RESULT } from "../guided/copy";
import type { ResultRow } from "./rows";

const NOTES = { show: RESULT.noteShow, password: RESULT.notePassword, choice: RESULT.noteChoice } as const;

function Row({ row, cardId, idle, flash, handlers }: { row: ResultRow; cardId: string; idle: boolean; flash: boolean; handlers: Pick<ChatHandlers, "toggleRecipe" | "leaveAloneRow">; }) {
  const textId = useId();
  const mark = row.severity === "critical" || row.severity === "high";
  if (row.locked) {
    return (
      <li className="row row-locked" data-sev={row.severity} data-rule-id={row.ruleId} data-flash={flash ? "true" : undefined}>
        <Icon icon={ICONS.lock} size={16} />
        <span className="row-text" id={textId}>
          {row.text}
        </span>
      </li>
    );
  }
  if (row.added) {
    return (
      <li className="row row-unticked row-added" data-sev={row.severity} data-rule-id={row.ruleId} data-flash={flash ? "true" : undefined}>
        {mark && <Icon icon={row.severity === "critical" ? SEVERITY_ICONS.critical : SEVERITY_ICONS.high} size={16} className="sev" />}
        <span className="row-text" id={textId}>
          {row.text}
        </span>
      </li>
    );
  }
  return (
    <li className={row.ticked ? "row" : "row row-unticked"} data-sev={row.severity} data-rule-id={row.ruleId} data-flash={flash ? "true" : undefined}>
      <input type="checkbox" className="cb" checked={row.ticked} disabled={!idle} aria-labelledby={textId} onChange={() => handlers.toggleRecipe(cardId, row.ruleId)} />
      {mark && <Icon icon={row.severity === "critical" ? SEVERITY_ICONS.critical : SEVERITY_ICONS.high} size={16} className="sev" />}
      <span className="row-text" id={textId}>
        {row.text}
      </span>
      {row.ticked && row.note !== null && <span className="row-note">{NOTES[row.note]}</span>}
      {!row.ticked && idle && (
        <button type="button" className="row-link" onClick={() => handlers.leaveAloneRow(cardId, row.ruleId)}>
          {CHAT.chips.leaveAlone}
        </button>
      )}
    </li>
  );
}

export interface ResultRowsProps {
  readonly cardId: string;
  readonly rows: readonly ResultRow[];
  /** False while the card failed: the ticks stay but cannot change. */
  readonly idle: boolean;
  readonly unlockOpen: boolean;
  /** The row the chat's "Show me in the list" pointed at; drawn flashed. */
  readonly flash: RuleId | null;
  readonly handlers: Pick<ChatHandlers, "toggleRecipe" | "leaveAloneRow" | "unlockToggle" | "licenceAccepted">;
}

/** The one list of the result card (DESIGN-SIMPLE section 3): the rows with their ticks and notes, the locked rows, the unlock row with the licence field in place. */
export function ResultRows({ cardId, rows, idle, unlockOpen, flash, handlers }: ResultRowsProps) {
  const { adapters } = useApp();
  const locked = rows.filter((r) => r.locked).length;
  const list = useRef<HTMLUListElement | null>(null);
  const unlock = useRef<HTMLDivElement | null>(null);
  const wasOpen = useRef(unlockOpen);
  // The field held focus; when it closes, a valid key sends focus to the first row's tick, a closed toggle back to Unlock.
  useEffect(() => {
    if (wasOpen.current && !unlockOpen) {
      const target = locked === 0 ? list.current?.querySelector<HTMLElement>(".row .cb") : unlock.current?.querySelector<HTMLElement>(".row-link");
      target?.focus({ preventScroll: true });
    }
    wasOpen.current = unlockOpen;
  }, [unlockOpen, locked]);
  return (
    <>
      <ul className="rows recipe-list" data-result="true" ref={list}>
        {rows.map((row) => (
          <Row key={row.ruleId} row={row} cardId={cardId} idle={idle} flash={flash === row.ruleId} handlers={handlers} />
        ))}
      </ul>
      {locked > 0 && (
        <div className="unlock" ref={unlock}>
          <span>{locked === 1 ? CHAT.moreLockedOne : CHAT.moreLocked.replace("{n}", String(locked))}</span>
          {!unlockOpen && (
            <button type="button" className="row-link" onClick={() => handlers.unlockToggle(cardId)}>
              {RESULT.unlock}
            </button>
          )}
          {unlockOpen && (
            <div className="licence">
              <LicenceField autoFocus onUnlocked={() => handlers.licenceAccepted(cardId)} onBuy={() => void adapters.fixes.openBuyPage()} />
            </div>
          )}
        </div>
      )}
    </>
  );
}
