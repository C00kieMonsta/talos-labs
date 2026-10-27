import { useMemo, useState } from "react";
import type { SecurityTimelineItem, SecurityTimelineSource } from "@talos/core";
import { buildSecurityTimeline, isJournalStamp, JOURNAL_LIMITS } from "@talos/core";
import { History, RefreshCw } from "lucide-react";
import { useApp } from "../app/context";
import { openWorkspace } from "../app/router";
import { dailyNow } from "../daily/clock";
import { useSecurityHistory } from "./useSecurityHistory";

const SOURCES: Readonly<Record<SecurityTimelineSource, string>> = {
  settings: "Settings", watch: "Mac watch", files: "Files", software: "Software", research: "Security news",
};
const PAGE_SIZE = 50;

export function SecurityHistory() {
  const { adapters, router } = useApp();
  const history = useSecurityHistory(adapters.journal, adapters.protection, adapters.advisories, adapters.watch);
  const [source, setSource] = useState<SecurityTimelineSource | "all">("all");
  const [related, setRelated] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE_SIZE);
  const { items, unreadable, undated } = useMemo(() => {
    const entries = history.page?.entries ?? [];
    const now = dailyNow();
    return {
      items: buildSecurityTimeline(entries, { now, limit: JOURNAL_LIMITS.maxLines }),
      unreadable: Math.max(0, (history.page?.lines ?? 0) - entries.length),
      undated: entries.filter(entry => !isJournalStamp(entry.at) || Date.parse(entry.at) > now.getTime()).length,
    };
  }, [history.page]);
  const filtered = items.filter(item => (source === "all" || item.source === source) && (related === null || item.evidenceRefs.includes(related)));

  const openCurrent = (item: SecurityTimelineItem) => {
    if (item.source === "settings") {
      router.navigate({ name: "findings" });
    } else {
      openWorkspace(router, item.source === "files" ? "files" : item.source === "software" ? "software" : item.source === "research" ? "research" : "watch");
    }
  };

  return <section className="security-history" aria-labelledby="security-history-title">
    <div className="workspace-section-heading"><h3 id="security-history-title"><History size={17} aria-hidden="true" /> Security history</h3>
      <button type="button" className="toolbar-button history-refresh" onClick={history.refresh} disabled={history.loading} aria-label="Refresh history"><RefreshCw size={14} aria-hidden="true" /> Refresh</button>
    </div>
    <p className="workspace-meta">Checks, changes and response outcomes saved on this Mac. Entries describe what Talos observed at the time.</p>
    <label className="history-filter">Show <select aria-label="History source" value={source} onChange={event => { setSource(event.target.value as SecurityTimelineSource | "all"); setRelated(null); setShown(PAGE_SIZE); }}>
      <option value="all">All activity</option>
      {Object.entries(SOURCES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>
    {related !== null && <div className="history-related"><p className="workspace-meta">These entries refer to the same file record.</p><button type="button" className="guided-link" onClick={() => { setRelated(null); setSource("all"); setShown(PAGE_SIZE); }}>Show all activity</button></div>}
    {history.error && <div className="workspace-card" role="alert"><p>Security history could not be read.</p><p className="workspace-meta">{history.page ? "The entries below are from the last successful read. Refresh to try again." : "Refresh to try again. This does not change your saved records."}</p></div>}
    {(unreadable > 0 || undated > 0) && <div className="workspace-card" role="status"><p>Some saved activity could not be shown.</p><p className="workspace-meta">{unreadable > 0 ? "Some log entries were omitted. " : ""}{undated > 0 ? "Entries with invalid or future dates are hidden. " : ""}The history below may have gaps.</p></div>}
    {history.loading && <p className="workspace-meta" role="status">Reading security history…</p>}
    {history.page !== null && <>
      {filtered.length === 0 ? <div className="workspace-empty"><History size={20} aria-hidden="true" /><p>{items.length === 0 ? unreadable > 0 || undated > 0 ? "No readable security history in this view." : "No security history yet." : "No saved activity matches this view."}</p><small>{items.length === 0 ? "New checks and responses will appear here. Older activity may have been cleared or rotated out." : "Choose another source to see more saved activity."}</small></div>
        : <>
          <p className="workspace-meta">{Math.min(shown, filtered.length)} of {filtered.length} saved {filtered.length === 1 ? "event" : "events"}. Newest first.</p>
          <ol className="security-history-list" aria-label="Saved security events">{filtered.slice(0, shown).map(item => {
            const subject = item.evidenceRefs.find(ref => ref.startsWith("subject:"));
            const relatedCount = subject === undefined ? 0 : items.filter(other => other.evidenceRefs.includes(subject)).length;
            return <li key={item.id} className="history-event" data-severity={item.severity}>
              <div className="history-event-meta"><span>{SOURCES[item.source]}</span><time dateTime={item.at}>{new Date(item.at).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short" })}</time></div>
              <h4>{item.title}</h4><p>{item.summary}</p>
              {item.coverage !== "complete" && <p className="history-coverage">{item.coverage === "partial" ? "Coverage was incomplete." : "Coverage was not established."}</p>}
              <div className="history-event-actions"><button type="button" className="guided-link" onClick={() => openCurrent(item)}>View current {item.source === "settings" ? "settings results" : SOURCES[item.source].toLowerCase()}</button>
                {subject !== undefined && relatedCount > 1 && related === null && <button type="button" className="guided-link" onClick={() => { setRelated(subject); setSource("all"); setShown(PAGE_SIZE); }}>Related activity ({relatedCount})</button>}
              </div>
              {item.evidenceRefs.length > 0 && <details className="history-evidence"><summary>Evidence references</summary><ul>{item.evidenceRefs.map(ref => <li key={ref}><code>{ref}</code></li>)}</ul></details>}
            </li>;
          })}</ol>
          {shown < filtered.length && <button type="button" className="toolbar-button" onClick={() => setShown(count => count + PAGE_SIZE)}>Show more activity</button>}
        </>}
    </>}
    <p className="workspace-meta history-retention">History has a storage limit and may have gaps. Clearing the activity log in Settings also clears this view.</p>
    <button type="button" className="guided-link" onClick={() => router.navigate({ name: "settings" })}>Manage activity log in Settings</button>
  </section>;
}
