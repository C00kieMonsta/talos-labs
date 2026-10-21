import type { ActivityEvent } from "@talos/core";
import { activityLabel } from "@talos/core";
import { ACTIVITY_STRINGS } from "../activity/ActivityList";
import { activityWord } from "../activity/activityWord";
import { ICONS, SEVERITY_ICONS } from "../app/icons";
import { motionOff } from "../app/motion";
import { Icon } from "../components/Icon";
import { ACTIVITY, CHECKUP, RESULT } from "../guided/copy";
import type { RecordRow, RowWord } from "./derive";

const NOTES = { show: RESULT.noteShow, password: RESULT.notePassword, choice: RESULT.noteChoice, steps: RESULT.showHow } as const;

/** The state word of a record row; a pending row draws none. */
export const ROW_WORDS: Readonly<Record<RowWord, string | null>> = { done: ACTIVITY.words.done, working: ACTIVITY.words.working, pending: null, did_not_change: ACTIVITY.words.didNotChange, still_open: CHECKUP.stillOpen };

/** The icon slot: the tick, the spinner, the info mark, the hollow dot; a still-open row has only its severity mark. */
function RowMark({ word, still }: { word: RowWord; still: boolean }) {
  switch (word) {
    case "done":
      return <Icon icon={ICONS.check} size={16} className="mark" />;
    case "working":
      return <Icon icon={ICONS.spinner} size={16} className={still ? "mark" : "mark spin"} />;
    case "did_not_change":
      return <Icon icon={ICONS.info} size={16} className="mark" />;
    case "pending":
      return <span className="dot" />;
    case "still_open":
      return null;
  }
}

export interface RecordRowsProps {
  readonly rows: readonly RecordRow[];
  /** The noted rows waiting under "Then, one at a time": dimmed, the watch icon, their notes. */
  readonly noted?: boolean;
}

/** The plain rows of the working, done and closing bodies (DESIGN-HOME-V2 section 2): the icon slot, the headline, the state word or the note; the severity mark on the noted and still-open rows only, as the mocks draw them. */
export function RecordRows({ rows, noted = false }: RecordRowsProps) {
  const still = motionOff();
  return (
    <ul className="rows" data-record="true">
      {rows.map((row) => {
        const mark = (noted || row.word === "still_open") && (row.severity === "critical" || row.severity === "high");
        const word = ROW_WORDS[row.word];
        return (
          <li key={row.ruleId} className={noted ? "row dim" : "row"} data-s={row.word} data-sev={row.severity} data-rule-id={row.ruleId}>
            {noted ? <Icon icon={ICONS.watch} size={16} className="mark" /> : <RowMark word={row.word} still={still} />}
            {mark && <Icon icon={row.severity === "critical" ? SEVERITY_ICONS.critical : SEVERITY_ICONS.high} size={16} className="sev" />}
            <span className="row-text">{row.text}</span>
            {noted && row.note !== null && <span className="row-note">{NOTES[row.note]}</span>}
            {!noted && word !== null && <span className={`word word-${row.word}`}>{word}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/** One activity row's drawn state. */
export interface ActivityRowView {
  readonly key: string;
  readonly label: string;
  readonly state: "done" | "working" | "pending" | "failed";
  readonly word: string | null;
}

/** An activity event as a row; the admin block's label counts every ticked row, not only the admin ones. */
export function activityRow(event: ActivityEvent, label = activityLabel(event, ACTIVITY_STRINGS)): ActivityRowView {
  return { key: event.id, label, state: event.status === "running" ? "working" : event.status, word: activityWord(event) };
}

/** The activity rows under a working card (ACTIVITY.rows): the icon slot and the state word; no live region, the panel's status speaks. */
export function ActivityRows({ rows }: { rows: readonly ActivityRowView[] }) {
  const still = motionOff();
  return (
    <ul className="activity">
      {rows.map((row) => (
        <li key={row.key} data-s={row.state}>
          {row.state === "done" && <Icon icon={ICONS.check} size={16} className="mark" />}
          {/* No motion while macOS's own dialog is up: the key is static. */}
          {row.state === "working" && (row.word === ACTIVITY.words.password ? <Icon icon={ICONS.password} size={16} className="mark" /> : <Icon icon={ICONS.spinner} size={16} className={still ? "mark" : "mark spin"} />)}
          {row.state === "failed" && <Icon icon={ICONS.close} size={16} className="mark" />}
          {row.state === "pending" && <span className="dot" />}
          <span className="activity-label">{row.label}</span>
          {/* The mock draws the tick alone on a done row; the word stays on a working or failed one. */}
          {row.word !== null && row.state !== "pending" && row.state !== "done" && <span className="word">{row.word}</span>}
        </li>
      ))}
    </ul>
  );
}
