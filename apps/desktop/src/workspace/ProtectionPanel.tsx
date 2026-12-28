import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { ArrowLeft, Bot, History, Inbox, Radio } from "lucide-react";
import { useApp } from "../app/context";
import { openWorkspace, type WorkspacePanel } from "../app/router";
import { useChatLive } from "../chat/ChatLive";
import { SoftwareSecurity } from "../advisories/SoftwareSecurity";
import { ResearchIncidents, ThreatWatch, useResearch } from "../advisories/ThreatWatch";
import { FileProtectionSection } from "../protection/FileProtectionSection";
import { WatchSection } from "../screens/WatchSection";
import { useWatchController } from "../watch/watch-controller";
import { AiPreferences } from "./AiPreferences";
import { ReviewQueue } from "./ReviewQueue";
import { watchIndicator } from "./StatusBadges";
import { SecurityHistory } from "./SecurityHistory";
import { GmailReview } from "./GmailReview";
import { EmailAiReview } from "./EmailAiReview";
import { GmailBackgroundReviewControl } from "../email/GmailBackgroundReviewControl";
import { useGmailAssistant } from "../email/GmailAssistantProvider";
import { GmailInboxNotice } from "./GmailInboxNotice";
import { SecurityBriefing } from "./AssistantBriefing";
import { openEmailGuidance } from "./email-review/guidance";

export function ProtectionPanel({ overview, checklist, focusedReview }: { overview: ReactNode; checklist: ReactNode; focusedReview?: ReactNode }) {
  const { router, gate } = useApp();
  const { chat } = useChatLive();
  const watch = useWatchController();
  const gmail = useGmailAssistant();
  const panel = router.route.name === "home" ? router.route.panel ?? "review" : "review";
  const tab = panel === "files" || panel === "software" || panel === "research" || panel === "email" ? "review" : panel;
  const body = useRef<HTMLDivElement>(null);
  const previous = useRef<WorkspacePanel | null>(null);
  const previousRoute = useRef(router.route);
  const tabNavigation = useRef(false);
  useEffect(() => {
    if (previous.current === panel && previousRoute.current === router.route) return;
    const initial = previous.current === null;
    previous.current = panel;
    previousRoute.current = router.route;
    const preserveFocus = tabNavigation.current || initial && router.route.name === "home" && router.route.panel === undefined;
    tabNavigation.current = false;
    const frame = requestAnimationFrame(() => {
      const current = body.current;
      if (current) {
        current.scrollTop = 0;
        // A new view may already focus its specific guidance or recovery target.
        const focused = document.activeElement;
        const contentFocused = focused instanceof HTMLElement && focused !== current && current.contains(focused);
        if (!preserveFocus && !contentFocused) {
          const activeContent = current.querySelector<HTMLElement>('.workspace-tab-content[data-state="active"]');
          const heading = activeContent?.querySelector<HTMLElement>("h1, h2, h3, h4, h5, h6");
          if (heading) {
            if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
            heading.focus({ preventScroll: true });
          } else {
            current.focus({ preventScroll: true });
          }
        }
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [panel, router.route]);
  const monitoring = watchIndicator(watch.state);
  return <aside className="pane-panel workspace-panel" aria-label="Security workspace">
    <Tabs.Root value={tab} onValueChange={value => { tabNavigation.current = true; openWorkspace(router, value as WorkspacePanel); }} className="workspace-panel">
      <header className="workspace-header"><h2>Your security workspace</h2><p>Review evidence. Control what runs.</p>
        <Tabs.List className="workspace-tabs" aria-label="Security workspace views">
          <Tabs.Trigger value="review" className="workspace-tab" onClick={() => { if (tab === "review" && panel !== "review") { tabNavigation.current = true; openWorkspace(router, "review"); } }}><Inbox size={14} aria-hidden="true" /> Review</Tabs.Trigger>
          <Tabs.Trigger value="watch" className="workspace-tab"><Radio size={14} aria-hidden="true" /> Watch</Tabs.Trigger>
          <Tabs.Trigger value="history" className="workspace-tab"><History size={14} aria-hidden="true" /> History</Tabs.Trigger>
          <Tabs.Trigger value="ai" className="workspace-tab"><Bot size={14} aria-hidden="true" /> AI</Tabs.Trigger>
        </Tabs.List>
      </header>
      <div className="workspace-body" ref={body} tabIndex={-1}>
        <Tabs.Content value="review" className="workspace-tab-content">
          {panel === "files" ? <><Back label="Back to review" /><FileProtectionSection view="files" /></>
            : panel === "email" ? <><Back label="Back to review" /><GmailReview coordinator={gmail.coordinator} onConnectionStatus={gmail.observeConnection} onDisconnected={gmail.clearForDisconnect} onOpenGuidance={openEmailGuidance} renderAiReview={messages => <EmailAiReview messages={messages} />} backgroundControl={actions => <GmailBackgroundReviewControl {...actions} />} /></>
            : panel === "software" ? <><Back label="Back to review" /><SoftwareSecurity includeResearch={false} /></>
            : panel === "research" ? <><Back label="Back to review" /><ResearchReview /></>
            : focusedReview ?? <><GmailInboxNotice /><SecurityBriefing personBusy={chat.busy} />{overview}<ReviewQueue />{checklist}</>}
        </Tabs.Content>
        <Tabs.Content value="watch" className="workspace-tab-content">
          <div className="workspace-card watch-control-card"><div className="workspace-card-heading"><Radio size={18} aria-hidden="true" /><h3>Mac watch</h3><span className="workspace-meta">{monitoring.label}</span></div>
            {monitoring.label === "Mac watch paused" && <p className="workspace-meta">Scheduled checks are paused. <button type="button" className="toolbar-button" onClick={() => watch.checkNow()}>Resume Mac watch</button></p>}
            {gate.watchLocked ? <button className="guided-link" type="button" onClick={() => router.navigate({ name: "protection" })}>Open Protection settings</button> : <WatchSection includeFiles={false} />}
          </div>
          {!gate.watchLocked && <FileProtectionSection view="monitor" />}
          <ThreatWatch showIncidents={false} />
        </Tabs.Content>
        <Tabs.Content value="history" className="workspace-tab-content"><SecurityHistory /></Tabs.Content>
        <Tabs.Content value="ai" className="workspace-tab-content"><AiPreferences failure={chat.state.lastFailure ?? null} onRetry={() => chat.controller.chip("try_again")} /></Tabs.Content>
      </div>
    </Tabs.Root>
  </aside>;
}

function ResearchReview() {
  const { adapters, router } = useApp();
  const research = useResearch(adapters.advisories);
  return <>
    {research.error && <p role="alert">{research.error}</p>}
    {research.value?.report ? <ResearchIncidents value={research.value} /> : <p role="status">{research.value === null && !research.error ? "Reading saved threat research…" : "No saved threat research is available."}</p>}
    <button type="button" className="toolbar-button" onClick={() => openWorkspace(router, "watch")}>Manage threat watch</button>
  </>;
}

function Back({ label }: { label: string }) {
  const { router } = useApp();
  return <button type="button" className="workspace-detail-back" onClick={() => openWorkspace(router, "review")}><ArrowLeft size={14} aria-hidden="true" /> {label}</button>;
}
