import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RuleId } from "@talos/core";
import { useApp } from "../../app/context";
import { SCAN_ERROR_LABELS } from "../../app/labels";
import { ChatScreen } from "../../chat/ChatScreen";
import { useChatLive } from "../../chat/ChatLive";
import { CheckUpPanel } from "../../checkup/CheckUpPanel";
import type { CheckUpPanelHandle } from "../../checkup/CheckUpPanel";
import { panelViewOf } from "../../checkup/derive";
import { usePanelExtra } from "../../checkup/usePanelExtra";
import { CHAT } from "../copy";
import type { GuidedController } from "../state";
import { FileDetectionNotice } from "../../protection/FileDetectionNotice";
import { FileCoverageStatus } from "../../protection/FileCoverageStatus";
import { SoftwareNotice } from "../../advisories/SoftwareSecurity";
import { ThreatNotice } from "../../advisories/ThreatWatch";

/** Guidance is the primary workspace. The full checklist opens on request or for an active panel step. */
export function Home({ controller, onStart }: { controller: GuidedController; onStart(): void }) {
  const { scan, gate, router } = useApp();
  const { phase } = controller;
  const panel = useRef<CheckUpPanelHandle | null>(null);
  const { chat, setScrollToRow } = useChatLive();
  const [details, setDetails] = useState(false);
  const scrollToRow = useCallback((ruleId: RuleId) => { setDetails(true); requestAnimationFrame(() => panel.current?.scrollToRow(ruleId)); }, []);
  useEffect(() => { setScrollToRow(scrollToRow); return () => setScrollToRow(null); }, [scrollToRow, setScrollToRow]);
  const extra = usePanelExtra(controller, chat);
  const view = useMemo(() => panelViewOf(phase, chat.state, scan.scan, gate.licensed, extra), [phase, chat.state, scan.scan, gate.licensed, extra]);
  const activePanelStep = view.kind === "result" ? view.walk?.id : undefined;
  useEffect(() => { if (activePanelStep) setDetails(true); }, [activePanelStep]);
  const expanded = details;
  const ready = view.kind === "ready";
  const count = view.kind === "result" ? view.count : null;
  const diagnosing = view.kind === "diagnosing";
  const reviewNeeded = view.kind === "result" && count === 0 && (view.checkMore || view.unreadableLine !== null || view.asideCount > 0);
  const checkupStatus = view.kind === "diagnosing" ? "Check-up in progress"
    : view.kind === "result" ? count === 0 ? "No pending setting fixes" : `${count} ${count === 1 ? "setting" : "settings"} to review`
    : view.kind === "ready" ? view.variant === "first_run" ? "Not checked yet" : view.variant === "failed" ? "Check didn’t finish" : "Check stopped"
    : view.kind === "working" ? "Applying selected setting changes"
    : view.kind === "done" ? view.walk === null ? "Selected changes checked" : "Reviewing remaining settings"
    : view.open === 0 ? "Check-up review finished" : `${view.open} ${view.open === 1 ? "setting" : "settings"} still to review`;
  const heading = ready ? view.variant === "first_run" ? "Start with a Mac check" : view.band.title : diagnosing ? "Checking your Mac" : "Let’s take care of your Mac";
  const description = ready ? view.variant === "failed" && view.error !== null ? SCAN_ERROR_LABELS[view.error] : view.variant === "stopped" ? "Run another check when you’re ready." : "I’ll check your settings and guide you through the next step." : diagnosing ? "Your results will appear here." : chat.state.walking ? "We’ll work through one item at a time." : count !== null && count > 0 ? "I’ll guide you through what needs attention." : "Ask about your results or review the full check.";
  return <div className="home-split home-guidance" data-expanded={expanded}>
    <section className="pane-chat" aria-label={CHAT.askTalos}>
      <div className="guide-intro">
        <div><p className="guide-eyebrow">YOUR SECURITY GUIDE</p><h1>{heading}</h1><p className="muted" role={ready && view.variant === "failed" ? "alert" : undefined}>{description}</p></div>
        {ready && <button type="button" className="button button-primary" onClick={phase.kind === "first_run" ? onStart : controller.start}>{view.variant === "first_run" ? "Check my Mac" : view.button}</button>}
        {count !== null && count > 0 && !chat.state.walking && <button type="button" className="button button-primary" disabled={chat.busy} onClick={() => chat.controller.send("Guide me")}>Guide me</button>}
      </div>
      <ChatScreen chat={chat} onScrollToRow={scrollToRow} />
    </section>
    <aside className="pane-panel" aria-label="Security overview">
      <div className="guide-overview"><h2>Check-up status</h2><p>{checkupStatus}</p>{reviewNeeded && <p className="muted small">Some checks still need review. Open the checklist for details.</p>}<p className="muted small">The check-up reviews selected Mac settings. File and software checks are separate.</p><div className="guide-overview-links"><button type="button" className="guided-link" aria-expanded={expanded} aria-controls="home-checklist" onClick={() => setDetails((shown) => !shown)}>{expanded ? "Hide checklist" : "View checklist"}</button><button type="button" className="guided-link" onClick={() => router.navigate({ name: "overview" })}>All checks</button><button type="button" className="guided-link" disabled={chat.busy} onClick={() => chat.controller.send("Protection status")}>Protection status</button></div></div>
      <FileCoverageStatus /><FileDetectionNotice /><SoftwareNotice /><ThreatNotice />
      <div id="home-checklist" className="home-checklist" hidden={!expanded}>
        <CheckUpPanel chat={chat} controller={controller} onStart={onStart} panelRef={panel} />
      </div>
    </aside>
  </div>;
}
