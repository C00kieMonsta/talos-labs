import type { ActivityEvent } from "@talos/core";
import { ICONS } from "../app/icons";
import { ActivityList } from "../activity/ActivityList";
import { Icon } from "../components/Icon";
import { GuidedList, RowIcon } from "../guided/GuidedList";
import { ACTIVITY, CHAT } from "../guided/copy";
import type { ChatMessage, WalkChecklist } from "./state";
import { openWalkRow, visibleWalkRows } from "./walk";
import type { Route } from "../app/router";
import { ChatMemory } from "./ChatMemory";

type App = Extract<ChatMessage, { kind: "app" }>;

export interface ResultAction {
  readonly messageId: string;
  readonly label: string;
  readonly description: string;
  readonly disabled: boolean;
  onClick(): void;
}

/** The "Do them all" checklist (DESIGN-AGENT 2c): the progress line, the live row with its word, the next two as tappable rows with a chevron, then "and {n} more". */
function WalkList({ checklist, onPromoteStep }: { checklist: WalkChecklist; onPromoteStep?: (stepId: string) => void }) {
  const { rows, more } = visibleWalkRows(checklist);
  return (
    <>
      <p className="msg-meta chat-walk-progress">{ACTIVITY.plan.progress.replace("{done}", String(checklist.done)).replace("{of}", String(checklist.of))}</p>
      <ul className="guided-list chat-walk" role="list">
        {rows.map((row) => (
          <li key={`${row.stepId}:${row.ruleId}`} className={`guided-row guided-row-${row.icon}`}>
            {row.icon === "pending" && openWalkRow(row) ? (
              <button type="button" className="guided-end-row chat-walk-row" onClick={() => onPromoteStep?.(row.stepId)}>
                <RowIcon icon="none" />
                <span className="guided-row-text">
                  {row.text}
                  {row.tag !== undefined && <span className="guided-tag">{row.tag}</span>}
                </span>
                <Icon icon={ICONS.chevronRight} size={16} className="guided-end-row-chevron" />
              </button>
            ) : (
              <>
                <RowIcon icon={row.icon} />
                <span className="guided-row-text">
                  {row.text}
                  {row.tag !== undefined && <span className="guided-tag">{row.tag}</span>}
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
      {more > 0 && <p className="msg-meta chat-walk-more">{ACTIVITY.rows.more.replace("{n}", String(more))}</p>}
    </>
  );
}

/**
 * The app's own voice (DESIGN-HOME-V2 section 3): the lead, the headline, the body as paragraphs split on newlines, the rows and the end groups. Authored copy only.
 * A round message (DESIGN-AGENT 2b) draws the lead, its probe rows from `activity` with the judge's reason on a grey line when `modelLines` is true, then the state line.
 * The since rows and the daily line ride on the opening for the panel's eyebrow and are not drawn here.
 */
export function ChatApp({ message, headlineRef, onPromoteStep, onNavigate, activity = [], modelLines = false, resultAction, hideGuideHint = false }: { message: App; headlineRef?: (el: HTMLHeadingElement | null) => void; onPromoteStep?: (stepId: string) => void; onNavigate?: (route: Route) => void; activity?: readonly ActivityEvent[]; modelLines?: boolean; resultAction?: ResultAction; hideGuideHint?: boolean }) {
  const { headline, body, rows, groups, lead, checklist, round } = message;
  // The wait line stands until the first row; the lead once a row is on screen or the round was rated.
  const roundLead = round === null ? null : round.waiting && activity.length === 0 && round.state === null ? ACTIVITY.investigate.wait : ACTIVITY.investigate.lead;
  const paragraphs = body === null ? [] : body.split("\n").filter((p) => p.length > 0 && !((resultAction || hideGuideHint) && p === CHAT.lines.tick));
  return (
    <div className="msg-body chat-app" data-label={message.label}>
      {lead !== null && <p className="chat-app-lead">{lead}</p>}
      {headline !== null && (
        <h2 ref={headlineRef} className="chat-headline" tabIndex={-1}>
          {headline}
        </h2>
      )}
      {paragraphs.map((text, index) => (
        <p key={index} className="chat-app-body">
          {text}
        </p>
      ))}
      {message.memory != null && <ChatMemory value={message.memory} onNavigate={onNavigate} />}
      {resultAction && <div className="chat-result-action"><button type="button" className="button button-primary" disabled={resultAction.disabled} onClick={resultAction.onClick}>{resultAction.label}</button><p className="muted small">{resultAction.description}</p></div>}
      {roundLead !== null && <p className="chat-app-body chat-round-lead">{roundLead}</p>}
      {round !== null && activity.length > 0 && <ActivityList rows={activity} listClass="chat-activity" modelLines={modelLines} />}
      {round !== null && round.refusal !== null && <p className="chat-app-body chat-round-refusal">{round.refusal}</p>}
      {round !== null && round.state !== null && <p className="chat-app-body chat-round-state">{round.state}</p>}
      {checklist !== null && <WalkList checklist={checklist} onPromoteStep={onPromoteStep} />}
      {rows.length > 0 && <GuidedList rows={rows} />}
      {groups.map((group) => (
        <section key={group.label} className="chat-app-group" aria-label={group.label}>
          <p className="msg-meta">{group.label}</p>
          <GuidedList rows={group.rows} />
        </section>
      ))}
      {message.sourceLine !== null && <p className="msg-meta">{message.sourceLine}</p>}
    </div>
  );
}
