import type { SecurityTimelineSource } from "@talos/core";
import type { Route } from "../app/router";
import type { ChatMemory as Memory } from "./state";

const SOURCES: Record<SecurityTimelineSource, string> = { settings: "Mac settings", watch: "Mac watch", files: "Files", software: "Software", research: "Security news" };
const CURRENT: Record<SecurityTimelineSource, Route> = {
  settings: { name: "findings" }, watch: { name: "home", panel: "watch" }, files: { name: "home", panel: "files" },
  software: { name: "home", panel: "software" }, research: { name: "home", panel: "research" },
};

export function ChatMemory({ value, onNavigate }: { value: Memory; onNavigate?: (route: Route) => void }) {
  return <div className="chat-memory">
    <p className="msg-meta">{value.query.window === "today" ? "Today" : value.query.window === "yesterday" ? "Yesterday" : value.query.window === "week" ? "Last seven calendar days" : value.query.window === "this_week" ? "This week, from Monday" : "All retained dates"}. {value.query.source && value.query.source !== "all" ? SOURCES[value.query.source] : "All sources"}.</p>
    {value.items.length > 0 && <ol className="chat-memory-events" aria-label="Evidence from saved security activity">{value.items.map((item, index) => <li key={item.id}>
      <p className="msg-meta">[{index + 1}] {SOURCES[item.source]} · <time dateTime={item.at}>{new Date(item.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time></p>
      <h3>{item.title}</h3><p>{item.summary}</p>
      {item.coverage !== "complete" && <p className="msg-meta">{item.coverage === "partial" ? "Coverage was incomplete." : "Coverage was not established."}</p>}
      <div className="chat-memory-links"><button type="button" className="guided-link" onClick={() => onNavigate?.({ name: "home", panel: "history", history: { query: value.query, eventId: item.id } })}>View saved evidence {index + 1}</button>
        <button type="button" className="guided-link" onClick={() => onNavigate?.(CURRENT[item.source])}>Open current {SOURCES[item.source].toLowerCase()}</button></div>
    </li>)}</ol>}
    {value.gaps.length > 0 && <details className="chat-memory-gaps"><summary>Limits of this recall</summary><ul>{value.gaps.map(gap => <li key={gap}>{gap}</li>)}</ul></details>}
    <button type="button" className="guided-link" onClick={() => onNavigate?.({ name: "home", panel: "history", history: { query: value.query } })}>Search security history</button>
  </div>;
}
