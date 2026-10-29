import { useEffect, useMemo, useRef, useState } from "react";
import type { SecurityMemoryQuery, SecurityTimelineItem, SecurityTimelineSource } from "@talos/core";
import { createSecurityMemoryIndex, isJournalStamp, JOURNAL_LIMITS } from "@talos/core";
import { History, RefreshCw, X } from "lucide-react";
import { useApp } from "../app/context";
import { openWorkspace } from "../app/router";
import { dailyNow } from "../daily/clock";
import { useSecurityHistory } from "./useSecurityHistory";

const SOURCES: Readonly<Record<SecurityTimelineSource, string>> = {
  settings: "Settings", watch: "Mac watch", files: "Files", software: "Software", research: "Security news",
};
const PAGE_SIZE = 50;
type HistoryWindow = NonNullable<SecurityMemoryQuery["window"]>;
type Citation = { readonly id: string; readonly owner: object; readonly status: "checking" | "found" | "outside" | "missing" | "unavailable" };

function routeQuery(query: SecurityMemoryQuery | undefined) {
  return { text: query?.text ?? "", source: query?.source ?? "all", window: query?.window ?? "all", evidenceRef: query?.evidenceRef };
}

export function SecurityHistory() {
  const { adapters, router } = useApp();
  const history = useSecurityHistory(adapters.journal, adapters.protection, adapters.advisories, adapters.watch);
  const routeHistory = router.route.name === "home" ? router.route.history : undefined;
  const routeQueryKey = JSON.stringify(routeHistory?.query ?? null);
  const [text, setText] = useState(() => routeQuery(routeHistory?.query).text);
  const [source, setSource] = useState<SecurityTimelineSource | "all">(() => routeQuery(routeHistory?.query).source);
  const [timeWindow, setTimeWindow] = useState<HistoryWindow>(() => routeQuery(routeHistory?.query).window);
  const [related, setRelated] = useState<string | null>(() => routeQuery(routeHistory?.query).evidenceRef ?? null);
  const [citation, setCitation] = useState<Citation | null>(
    () => routeHistory?.eventId === undefined ? null : { id: routeHistory.eventId, owner: routeHistory, status: "checking" },
  );
  const [shown, setShown] = useState(PAGE_SIZE);
  const [pageOffset, setPageOffset] = useState(0);
  const listRef = useRef<HTMLOListElement>(null);
  const focusedCitationOwner = useRef<object | null>(null);
  const eventId = routeHistory?.eventId;
  const index = useMemo(() => history.page === null ? null : createSecurityMemoryIndex(history.page.entries, { now: dailyNow() }), [history.page]);
  const query = useMemo(() => related === null ? { text, source, window: timeWindow } : { text, source, window: timeWindow, evidenceRef: related }, [text, source, timeWindow, related]);
  const { items, total, queryError, unreadable, undated } = useMemo(() => {
    const entries = history.page?.entries ?? [];
    const now = dailyNow();
    const first = index?.query(query, { limit: PAGE_SIZE, offset: pageOffset }) ?? null;
    const requested = Math.min(shown, Math.max(0, (first?.total ?? 0) - pageOffset));
    const items = [...(first?.items ?? [])];
    if (first?.error === null) {
      for (let offset = pageOffset + PAGE_SIZE; offset < pageOffset + requested; offset += PAGE_SIZE) {
        const page = index?.query(query, { limit: PAGE_SIZE, offset });
        if (page === undefined || page.error !== null) break;
        items.push(...page.items);
      }
    }
    return {
      items,
      total: first?.total ?? 0,
      queryError: first?.error ?? null,
      unreadable: Math.max(0, (history.page?.lines ?? 0) - entries.length),
      undated: entries.filter(entry => !isJournalStamp(entry.at) || Date.parse(entry.at) > now.getTime()).length,
    };
  }, [history.page, index, query, shown, pageOffset]);
  const filtered = items;
  const relatedCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (index === null || queryError !== null) return counts;
    for (let offset = 0; offset < total; offset += PAGE_SIZE) {
      const page = index.query(query, { limit: PAGE_SIZE, offset });
      if (page.error !== null) break;
      for (const item of page.items) {
        for (const ref of item.evidenceRefs) {
          if (ref.startsWith("subject:")) counts.set(ref, (counts.get(ref) ?? 0) + 1);
        }
      }
    }
    return counts;
  }, [index, query, queryError, total]);

  useEffect(() => {
    const route = routeQuery(routeHistory?.query);
    setText(route.text);
    setSource(route.source);
    setTimeWindow(route.window);
    setRelated(route.evidenceRef ?? null);
    setCitation(eventId === undefined || routeHistory === undefined ? null : { id: eventId, owner: routeHistory, status: "checking" });
    setShown(PAGE_SIZE);
    setPageOffset(0);
  }, [routeQueryKey, eventId, routeHistory]);

  useEffect(() => {
    if (citation === null) return;
    if (routeHistory !== citation.owner || citation.status !== "checking") return;
    if (history.error && history.page === null) {
      setCitation(previous => previous?.owner === citation.owner ? { ...previous, status: "unavailable" } : previous);
      return;
    }
    if (index === null || queryError !== null) return;
    const eventIndex = index.locate(query, citation.id);
    if (eventIndex === null) {
      const retainedIndex = index.locate({ source: "all", window: "all" }, citation.id);
      setCitation(previous => previous?.owner === citation.owner ? { ...previous, status: retainedIndex === null ? "missing" : "outside" } : previous);
      return;
    }
    const start = Math.floor(eventIndex / PAGE_SIZE) * PAGE_SIZE;
    setCitation(previous => previous?.owner === citation.owner ? { ...previous, status: "found" } : previous);
    setPageOffset(start);
    setShown(PAGE_SIZE);
  }, [citation, query, index, queryError, history.error, history.page, routeHistory]);

  useEffect(() => {
    if (citation?.status !== "found" || citation.owner !== routeHistory || focusedCitationOwner.current === citation.owner) return;
    const target = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-event-id]") ?? [])]
      .find(element => element.dataset.eventId === citation.id);
    if (target !== undefined) {
      target.focus();
      target.scrollIntoView?.({ block: "nearest" });
      focusedCitationOwner.current = citation.owner;
    }
  }, [citation, items, pageOffset, routeHistory]);

  const openCurrent = (item: SecurityTimelineItem) => {
    if (item.source === "settings") {
      router.navigate({ name: "findings" });
    } else {
      openWorkspace(router, item.source === "files" ? "files" : item.source === "software" ? "software" : item.source === "research" ? "research" : "watch");
    }
  };
  const clearCitation = () => setCitation(null);
  const clearSearch = () => { clearCitation(); setText(""); setShown(PAGE_SIZE); setPageOffset(0); };
  const showCitedEvent = () => {
    if (citation === null || index === null) return;
    const targetIndex = index.locate({ source: "all", window: "all" }, citation.id);
    if (targetIndex === null) return;
    setCitation(previous => previous?.owner === citation.owner ? { ...previous, status: "checking" } : previous);
    setText(""); setSource("all"); setTimeWindow("all"); setRelated(null);
    setPageOffset(Math.floor(targetIndex / PAGE_SIZE) * PAGE_SIZE); setShown(PAGE_SIZE);
  };

  return <section className="security-history" aria-labelledby="security-history-title">
    <div className="workspace-section-heading"><h3 id="security-history-title"><History size={17} aria-hidden="true" /> Security history</h3>
      <button type="button" className="toolbar-button history-refresh" onClick={history.refresh} disabled={history.loading} aria-label="Refresh history"><RefreshCw size={14} aria-hidden="true" /> Refresh</button>
    </div>
    <p className="workspace-meta">Checks, changes and response outcomes saved on this Mac. Entries describe what Talos observed at the time.</p>
    <div className="history-controls">
      <label className="history-search">Search saved activity
        <span className="history-search-input"><input aria-label="Search security history" type="search" value={text} maxLength={200} onChange={event => { clearCitation(); setText(event.target.value); setShown(PAGE_SIZE); setPageOffset(0); }} onKeyDown={event => { if (event.key === "Escape" && text !== "") { event.preventDefault(); clearSearch(); } }} placeholder="Try “FileVault” or “file scan”" />
          {text !== "" && <button type="button" aria-label="Clear history search" onClick={clearSearch}><X size={14} aria-hidden="true" /></button>}
        </span>
      </label>
      <label className="history-filter">Source <select aria-label="History source" value={source} onChange={event => { clearCitation(); setSource(event.target.value as SecurityTimelineSource | "all"); setRelated(null); setShown(PAGE_SIZE); setPageOffset(0); }}>
        <option value="all">All activity</option>
        {Object.entries(SOURCES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label className="history-filter">When <select aria-label="History time window" value={timeWindow} onChange={event => { clearCitation(); setTimeWindow(event.target.value as HistoryWindow); setRelated(null); setShown(PAGE_SIZE); setPageOffset(0); }}>
        <option value="all">Any time</option><option value="today">Today</option><option value="yesterday">Yesterday</option><option value="this_week">This week, from Monday</option><option value="week">Past 7 days</option>
      </select></label>
    </div>
    {related !== null && <div className="history-related"><p className="workspace-meta">Showing events linked to the same file record, within the search and source filters.</p><button type="button" className="guided-link" onClick={() => { clearCitation(); setRelated(null); setShown(PAGE_SIZE); setPageOffset(0); }}>Clear related filter</button></div>}
    {citation !== null && <div className="workspace-meta" role="status">{citation.status === "checking" ? history.error && history.page === null ? "Could not check this citation because saved history could not be read." : "Looking for the cited saved event…" : citation.status === "unavailable" ? "Could not check this citation because saved history could not be read." : citation.status === "missing" ? "This event is not in the current history view. It may have been cleared or rotated out." : citation.status === "outside" ? <>This saved event is outside the current filters. <button type="button" className="guided-link" onClick={showCitedEvent}>Show cited event</button></> : "Opened a saved event from a citation."}</div>}
    {history.error && <div className="workspace-card" role="alert"><p>Security history could not be read.</p><p className="workspace-meta">{history.page ? "The entries below are from the last successful read. Refresh to try again." : "Refresh to try again. This does not change your saved records."}</p></div>}
    {(unreadable > 0 || undated > 0) && <div className="workspace-card" role="status"><p>Some saved activity could not be shown.</p><p className="workspace-meta">{unreadable > 0 ? "Some log entries were omitted. " : ""}{undated > 0 ? "Entries with invalid or future dates are hidden. " : ""}The history below may have gaps.</p></div>}
    {queryError !== null && <div className="workspace-card" role="alert"><p>{queryError === "query_too_long" ? "Search is too long. Use 200 characters or fewer." : queryError === "too_many_terms" ? "Use eight search terms or fewer." : queryError === "empty_query" ? "Enter a searchable word or clear the search." : "This search could not be applied."}</p></div>}
    {history.loading && <p className="workspace-meta" role="status">Reading security history…</p>}
    {history.page !== null && queryError === null && <>
      {filtered.length === 0 ? <div className="workspace-empty"><History size={20} aria-hidden="true" /><p>{items.length === 0 ? unreadable > 0 || undated > 0 ? "No readable saved activity matches these filters." : text !== "" || source !== "all" || timeWindow !== "all" ? "No saved activity matches these filters." : "No security history yet." : "No saved activity matches these filters."}</p><small>{unreadable > 0 || undated > 0 ? "The available history may have gaps. Refresh to check for newer records." : "New checks and responses will appear here. Older activity may have been cleared or rotated out."}</small></div>
        : <>
          <p className="workspace-meta" aria-live="polite">Showing {pageOffset + 1}–{pageOffset + Math.min(shown, filtered.length)} of {total} matching {total === 1 ? "event" : "events"}. Newest first.{total > JOURNAL_LIMITS.maxLines ? ` History search is limited to the newest ${JOURNAL_LIMITS.maxLines} events.` : ""}</p>
          {pageOffset > 0 && <div className="history-page-controls"><button type="button" className="toolbar-button" onClick={() => { setPageOffset(0); setShown(PAGE_SIZE); }}>Show first 50 events</button><button type="button" className="toolbar-button" onClick={() => { setPageOffset(Math.max(0, pageOffset - PAGE_SIZE)); setShown(PAGE_SIZE); }}>Previous 50 events</button></div>}
          <ol ref={listRef} className="security-history-list" aria-label="Saved security events">{filtered.slice(0, shown).map(item => {
            const subject = item.evidenceRefs.find(ref => ref.startsWith("subject:"));
            const relatedCount = subject === undefined ? 0 : relatedCounts.get(subject) ?? 0;
            return <li key={item.id} className="history-event" data-severity={item.severity} data-event-id={item.id} tabIndex={citation?.status === "found" && citation.id === item.id ? -1 : undefined}>
              <div className="history-event-meta"><span>{SOURCES[item.source]}</span><time dateTime={item.at}>{new Date(item.at).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short" })}</time></div>
              <h4>{item.title}</h4><p>{item.summary}</p>
              {item.coverage !== "complete" && <p className="history-coverage">{item.coverage === "partial" ? "Coverage was incomplete." : "Coverage was not established."}</p>}
              <div className="history-event-actions"><button type="button" className="guided-link" onClick={() => openCurrent(item)}>View current {item.source === "settings" ? "settings results" : SOURCES[item.source].toLowerCase()}</button>
                {subject !== undefined && relatedCount > 1 && related === null && <button type="button" className="guided-link" onClick={() => { clearCitation(); setRelated(subject); setShown(PAGE_SIZE); setPageOffset(0); }}>Related activity</button>}
              </div>
              {item.evidenceRefs.length > 0 && <details className="history-evidence"><summary>Evidence references</summary><ul>{item.evidenceRefs.map(ref => <li key={ref}><code>{ref}</code></li>)}</ul></details>}
            </li>;
          })}</ol>
          {pageOffset + shown < total && <button type="button" className="toolbar-button" onClick={() => setShown(count => count + PAGE_SIZE)}>Show more activity</button>}
        </>}
    </>}
    <p className="workspace-meta history-retention">History has a storage limit and may have gaps. Clearing the activity log in Settings also clears this view.</p>
    <button type="button" className="guided-link" onClick={() => router.navigate({ name: "settings" })}>Manage activity log in Settings</button>
  </section>;
}
