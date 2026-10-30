import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Command, Search, X } from "lucide-react";
import { useApp } from "../app/context";
import { openAssistantRoute, routeKey, type Route } from "../app/router";
import "../styles/quick-tasks.css";

interface Task {
  readonly title: string;
  readonly description: string;
  readonly keywords: string;
  readonly route: Route;
}

const TASKS: readonly Task[] = [
  { title: "Review passwords", description: "Compare Apple and Chrome exports and prepare a merged password file.", keywords: "passwords password apple chrome vault credentials duplicate conflict reused weak reconcile", route: { name: "passwords" } },
  { title: "Free up storage", description: "Review caches, developer files, agent history and large downloads.", keywords: "storage disk clean cleanup trash space large files caches docker snapshots memory", route: { name: "storage" } },
  { title: "Search security history", description: "Find saved checks, changes and response outcomes.", keywords: "history memory activity evidence", route: { name: "home", panel: "history" } },
  { title: "Check an email", description: "Choose a Gmail message or review recent inbox mail.", keywords: "email gmail inbox phishing message links", route: { name: "home", panel: "email" } },
  { title: "Review file checks", description: "Open saved matches or choose a supported folder.", keywords: "file malware attachment downloads", route: { name: "home", panel: "files" } },
  { title: "Review software checks", description: "Review advisory matches and update guidance.", keywords: "software vulnerability update advisory", route: { name: "home", panel: "software" } },
  { title: "Review app signatures", description: "Open saved signature and download-mark evidence.", keywords: "installed apps applications signature quarantine", route: { name: "finding", ruleId: "TL-MAC-035" } },
  { title: "Review Mac settings", description: "Open the settings check and its next steps.", keywords: "checkup check-up mac settings firewall filevault", route: { name: "home", panel: "review" } },
  { title: "Manage monitoring", description: "Inspect Mac watch, file monitoring and security news.", keywords: "watch monitor research news background", route: { name: "home", panel: "watch" } },
  { title: "Open AI controls", description: "Review the selected provider and connection state.", keywords: "ai model provider connection local cloud", route: { name: "home", panel: "ai" } },
  { title: "Open settings", description: "Manage privacy, the activity log and app preferences.", keywords: "preferences privacy log clear license", route: { name: "settings" } },
];

/** Fixed destinations. Storage starts its local inventory on first visit; cleanup needs review. */
export function QuickTasks({ disabled = false }: { disabled?: boolean }) {
  const { router } = useApp();
  const routerRef = useRef(router);
  routerRef.current = router;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLUListElement>(null);
  const restoreFocus = useRef(true);
  const opener = useRef<HTMLElement | null>(null);
  const focusOwner = useRef(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = TASKS.filter(task => words.every(word => `${task.title} ${task.description} ${task.keywords}`.toLowerCase().includes(word)));

  useEffect(() => {
    if (disabled) { ++focusOwner.current; restoreFocus.current = false; setOpen(false); }
  }, [disabled]);

  useEffect(() => {
    ++focusOwner.current;
    restoreFocus.current = false;
    setOpen(false);
  }, [router.route]);

  useEffect(() => {
    if (disabled) return;
    const key = (event: KeyboardEvent) => {
      if (event.isComposing || event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
      if (dialog.current === null && document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') !== null) return;
      event.preventDefault();
      ++focusOwner.current;
      restoreFocus.current = true;
      if (dialog.current === null) opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setQuery("");
      setOpen(value => !value);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [disabled]);

  useEffect(() => {
    if (!open) return;
    const element = dialog.current;
    if (element === null) return;
    element.showModal();
    input.current?.focus();
    return () => {
      element.close();
      if (restoreFocus.current) {
        const target = opener.current;
        const owner = focusOwner.current;
        // WebKit restores the native dialog's opener after close. Restore our invocation
        // target on the next frame, unless another modal has already opened.
        requestAnimationFrame(() => {
          if (owner !== focusOwner.current || dialog.current?.open || document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') !== null) return;
          (target?.isConnected ? target : trigger.current)?.focus({ preventScroll: true });
        });
      }
    };
  }, [open]);

  const choose = (task: Task) => {
    const owner = ++focusOwner.current;
    restoreFocus.current = false;
    setOpen(false);
    setQuery("");
    // Each explicit task selection is a new navigation intent, even when it
    // selects the same panel. Keep route identity observable to panel focus.
    const destination = { ...task.route };
    const destinationKey = routeKey(destination);
    const sameScreen = routeKey(router.route) === destinationKey;
    openAssistantRoute(router, destination);
    if (sameScreen && destination.name !== "home") {
      requestAnimationFrame(() => {
        if (owner !== focusOwner.current || dialog.current?.open || document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') !== null) return;
        if (routeKey(routerRef.current.route) !== destinationKey) return;
        const host = document.querySelector<HTMLElement>("main.screen-host");
        const focused = document.activeElement;
        // Keep a control that the user already had focused inside this screen.
        if (host && focused instanceof HTMLElement && host.contains(focused)) return;
        const heading = host?.querySelector<HTMLElement>("h1");
        if (heading) {
          heading.tabIndex = -1;
          heading.focus({ preventScroll: true });
        }
      });
    }
  };

  return <>
    <button ref={trigger} type="button" className="quick-tasks-trigger" disabled={disabled} aria-haspopup="dialog" aria-expanded={open} aria-keyshortcuts="Meta+K Control+K" title="Open tasks (⌘K or Ctrl+K)" onClick={() => { ++focusOwner.current; opener.current = trigger.current; restoreFocus.current = true; setQuery(""); setOpen(true); }}><Command size={14} aria-hidden="true" /> Tasks</button>
    {open && createPortal(<dialog ref={dialog} className="quick-tasks-dialog" aria-labelledby="quick-tasks-title" aria-describedby="quick-tasks-description" onCancel={event => { event.preventDefault(); setOpen(false); }} data-tauri-drag-region="false">
      <div className="quick-tasks-heading"><h2 id="quick-tasks-title">What would you like to do?</h2><button type="button" className="toolbar-button" aria-label="Close tasks" onClick={() => setOpen(false)}><X size={16} aria-hidden="true" /></button></div>
      <p id="quick-tasks-description">Choose a workflow. You control what runs next.</p>
      <label className="quick-tasks-search"><Search size={16} aria-hidden="true" /><span className="visually-hidden">Search tasks</span><input ref={input} type="search" value={query} maxLength={64} placeholder="Search tasks" onChange={event => setQuery(event.target.value.slice(0, 64))} onKeyDown={event => { if (event.key === "ArrowDown") { event.preventDefault(); results.current?.querySelector("button")?.focus(); } }} /></label>
      <p className="visually-hidden" role="status">{matches.length} {matches.length === 1 ? "task" : "tasks"} available.</p>
      {matches.length === 0 ? <p className="quick-tasks-empty">No matching task. Try “history”, “email” or “files”.</p>
        : <ul ref={results} className="quick-tasks-list" aria-label="Available tasks">{matches.map(task => <li key={task.title}><button type="button" onClick={() => choose(task)}><span>{task.title}</span><small>{task.description}</small></button></li>)}</ul>}
      <p className="quick-tasks-hint">Tab moves between tasks. Escape closes this menu.</p>
    </dialog>, document.body)}
  </>;
}
