import { formatTime } from "../app/labels";
import { CHAT } from "../guided/copy";

/** "Today" on the same day, else the weekday; with `time` the clock follows ("Friday, 14:02"). */
export function dayLabel(at: number, now: number, time: boolean): string {
  const date = new Date(at);
  const today = new Date(now);
  const same = date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate();
  const day = same ? CHAT.today : new Intl.DateTimeFormat("en-GB", { weekday: "long" }).format(date);
  return time ? `${day}, ${formatTime(date.toISOString())}` : day;
}

/** The day divider (DESIGN-HOME-V2 section 3): one word between two hairlines before the opening and, with the time, before a watch card. */
export function ChatDay({ at, time = false, now }: { at: number; time?: boolean; now?: number }) {
  return (
    <div className="chat-day">
      <span>{dayLabel(at, now ?? Date.now(), time)}</span>
    </div>
  );
}
