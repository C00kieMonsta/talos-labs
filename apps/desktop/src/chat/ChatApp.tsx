import type { ActivityEvent } from "@talos/core";
import { ICONS, SEVERITY_ICONS } from "../app/icons";
import { ActivityList } from "../activity/ActivityList";
import { Icon } from "../components/Icon";
import { DailyLine, drawsDailyLine } from "../daily/DailyCard";
import type { Route } from "../app/router";
import { GuidedList, RowIcon } from "../guided/GuidedList";
import { ACTIVITY, END, SINCE } from "../guided/copy";
import type { ChatMessage, WalkChecklist } from "./state";
import { openWalkRow, visibleWalkRows } from "./walk";

type App = Extract<ChatMessage, { kind: "app" }>;

/** The "Do them all" checklist (DESIGN-AGENT 2c): the progress line, the live row with its word, the next two as tappable rows with a chevron, then "and {n} more". */
function WalkList({ checklist, onPromoteStep }: { checklist: WalkChecklist; onPromoteStep?: (stepId: string) => void }) {
  const { rows, more } = visibleWalkRows(checklist);
  return (
    <>
      <p className="chat-meta chat-walk-progress">{ACTIVITY.plan.progress.replace("{done}", String(checklist.done)).replace("{of}", String(checklist.of))}</p>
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
      {more > 0 && <p className="chat-meta chat-walk-more">{ACTIVITY.rows.more.replace("{n}", String(more))}</p>}
    </>
  );
}

/**
 * The app's own voice: the daily line, headline, the urgent line, sentences, the since rows and the end groups. Authored copy only.
 * A round message (DESIGN-AGENT 2b) draws the lead, its probe rows from `activity` with the judge's reason on a grey line when `modelLines` is true, then the state line.
 */
export function ChatApp({ message, headlineRef, onPromoteStep, onNavigate, activity = [], modelLines = false }: { message: App; headlineRef?: (el: HTMLHeadingElement | null) => void; onPromoteStep?: (stepId: string) => void; /** The opening's one "Details" link, the way into the Overview (DESIGN-SIMPLE P0; P1 moves it onto the result card). */ onNavigate?: (route: Route) => void; activity?: readonly ActivityEvent[]; modelLines?: boolean }) {
  const { headline, body, urgent, rows, groups, since, reading, lead, checklist, round } = message;
  // The wait line stands until the first row; the lead once a row is on screen or the round was rated.
  const roundLead = round === null ? null : round.waiting && activity.length === 0 && round.state === null ? ACTIVITY.investigate.wait : ACTIVITY.investigate.lead;
  return (
    <div className="chat-app" data-label={message.label}>
      {drawsDailyLine(reading) && <DailyLine reading={reading} />}
      {since !== null && rows.length > 0 && <p className="chat-meta">{SINCE.title}</p>}
      {since !== null && rows.length > 0 && <GuidedList rows={rows} />}
      {lead !== null && <p className="chat-app-lead">{lead}</p>}
      {headline !== null && (
        <h2 ref={headlineRef} className="chat-headline" tabIndex={-1}>
          {headline}
        </h2>
      )}
      {urgent !== null && (
        <p className="guided-urgent">
          <Icon icon={SEVERITY_ICONS.critical} size={16} className="guided-urgent-icon" />
          <span>{urgent}</span>
        </p>
      )}
      {body !== null && <p className="chat-app-body">{body}</p>}
      {roundLead !== null && <p className="chat-app-body chat-round-lead">{roundLead}</p>}
      {round !== null && activity.length > 0 && <ActivityList rows={activity} listClass="chat-activity" modelLines={modelLines} />}
      {round !== null && round.refusal !== null && <p className="chat-app-body chat-round-refusal">{round.refusal}</p>}
      {round !== null && round.state !== null && <p className="chat-app-body chat-round-state">{round.state}</p>}
      {checklist !== null && <WalkList checklist={checklist} onPromoteStep={onPromoteStep} />}
      {since === null && rows.length > 0 && <GuidedList rows={rows} />}
      {groups.map((group) => (
        <section key={group.label} className="chat-app-group" aria-label={group.label}>
          <p className="chat-meta">{group.label}</p>
          <GuidedList rows={group.rows} />
        </section>
      ))}
      {message.sourceLine !== null && <p className="chat-meta">{message.sourceLine}</p>}
      {message.label === "opening" && onNavigate !== undefined && (
        <button type="button" className="guided-link chat-details" onClick={() => onNavigate({ name: "overview" })}>
          {END.details}
        </button>
      )}
    </div>
  );
}
