import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SECTION_KEYS, type RuleId } from "@talos/core";
import { useApp } from "../../app/context";
import { SCAN_ERROR_LABELS } from "../../app/labels";
import { ChatScreen } from "../../chat/ChatScreen";
import { useChatLive } from "../../chat/ChatLive";
import { CheckUpPanel } from "../../checkup/CheckUpPanel";
import type { CheckUpPanelHandle } from "../../checkup/CheckUpPanel";
import { lastReport } from "../../scan/machine";
import { panelViewOf } from "../../checkup/derive";
import { usePanelExtra } from "../../checkup/usePanelExtra";
import { CHAT } from "../copy";
import type { GuidedController } from "../state";
import { ProtectionPanel } from "../../workspace/ProtectionPanel";
import { openWorkspace } from "../../app/router";
import { showTechnicalDetails } from "../../app/presentation";

/** Guidance is the primary workspace. The full checklist opens on request or for an active panel step. */
export function Home({ controller, onStart }: { controller: GuidedController; onStart(): void }) {
  const { scan, gate, router, settings } = useApp();
  const detailed = showTechnicalDetails(settings);
  const { phase } = controller;
  const panel = useRef<CheckUpPanelHandle | null>(null);
  const { chat, setScrollToRow } = useChatLive();
  const [details, setDetails] = useState(false);
  const [focusStep, setFocusStep] = useState(false);
  const scrollToRow = useCallback((ruleId: RuleId) => { openWorkspace(router, "review"); setFocusStep(false); setDetails(true); requestAnimationFrame(() => panel.current?.scrollToRow(ruleId)); }, [router]);
  useEffect(() => { setScrollToRow(scrollToRow); return () => setScrollToRow(null); }, [scrollToRow, setScrollToRow]);
  const extra = usePanelExtra(controller, chat);
  const view = useMemo(() => panelViewOf(phase, chat.state, scan.scan, gate.licensed, extra), [phase, chat.state, scan.scan, gate.licensed, extra]);
  const activePanelStep = view.kind === "result" || view.kind === "done" ? view.walk?.id : undefined;
  useEffect(() => { if (activePanelStep) { setDetails(true); setFocusStep(true); } else setFocusStep(false); }, [activePanelStep]);
  const expanded = details;
  const ready = view.kind === "ready";
  const count = view.kind === "result" ? view.count : null;
  const fileVaultActionable = view.kind === "result" && view.walk === null && view.rows.some(row => row.ruleId === "TL-MAC-001");
  const opening = [...chat.state.messages].reverse().find(message => message.kind === "app" && message.label === "opening");
  const resultAction = fileVaultActionable && opening ? {
    messageId: opening.id,
    label: "Set up FileVault",
    description: "Turn it on in System Settings. Talos will check the result.",
    disabled: chat.busy,
    onClick: () => {
      if (chat.busy || !chat.controller.reviewRule("TL-MAC-001")) return;
      openWorkspace(router, "review");
      setDetails(true);
    },
  } : undefined;
  const diagnosing = view.kind === "diagnosing";
  const reviewNeeded = view.kind === "result" && count === 0 && (view.checkMore || view.unreadableLine !== null || view.asideCount > 0);
  const checkupStatus = view.kind === "diagnosing" ? "Check-up in progress"
    : view.kind === "result" ? count === 0 ? "No pending setting fixes" : `${count} ${count === 1 ? "setting" : "settings"} to review`
    : view.kind === "ready" ? view.variant === "first_run" ? "Not checked yet" : view.variant === "failed" ? "Check didn’t finish" : "Check stopped"
    : view.kind === "working" ? "Applying selected setting changes"
    : view.kind === "done" ? view.walk === null ? "Selected changes checked" : "Reviewing remaining settings"
    : view.open === 0 ? "Check-up review finished" : `${view.open} ${view.open === 1 ? "setting" : "settings"} still to review`;
  const scanProgress = scan.scan.kind === "collecting" ? (() => {
    const statuses = Object.values(scan.scan.sections);
    const completed = statuses.filter(status => status === "ok" || status === "unavailable").length;
    const active = statuses.filter(status => status === "started").length;
    return {
      value: completed,
      text: `Checking your Mac settings. ${completed} of ${SECTION_KEYS.length} areas complete${active > 0 ? `, ${active} in progress.` : "."}`,
    };
  })() : scan.scan.kind === "evaluating" ? { value: null, text: "Reviewing the collected settings." }
    : scan.scan.kind === "presenting" ? { value: scan.scan.revealed, text: `Preparing your results. ${scan.scan.revealed} of ${SECTION_KEYS.length} areas ready.` }
      : null;
  const heading = ready ? view.variant === "first_run" ? "Start with a Mac check" : view.band.title : diagnosing ? "Checking your Mac" : "Let’s take care of your Mac";
  const description = ready ? view.variant === "failed" && view.error !== null ? SCAN_ERROR_LABELS[view.error] : view.variant === "stopped" ? "Run another check when you’re ready." : "I’ll check your settings and guide you through the next step." : diagnosing ? "Your results will appear here." : chat.state.walking ? "We’ll work through one item at a time." : count !== null && count > 0 ? "I’ll guide you through what needs attention." : "Ask about your results or review the full check.";
  const focusedReview = activePanelStep && focusStep ? (
    <div className="workspace-focused-guidance">
      <button type="button" className="workspace-detail-back" onClick={() => { setFocusStep(false); setDetails(false); }}>Back to review</button>
      <div id="home-checklist"><CheckUpPanel chat={chat} controller={controller} onStart={onStart} panelRef={panel} focusActiveStep announceProgress={false} /></div>
    </div>
  ) : undefined;
  const overview = (
    <div className="guide-overview">
      <h2>{detailed ? "Check-up status" : "Your Mac check"}</h2><p>{checkupStatus}</p>
      {activePanelStep && <button type="button" className="toolbar-button" onClick={() => setFocusStep(true)}>Return to current step</button>}
      {reviewNeeded && <p className="muted small">Some checks still need review. Open the checklist for details.</p>}
      <p className="muted small">The check-up reviews selected Mac settings. File and software checks are separate.</p>
      <div className="guide-overview-links">
        <button type="button" className="guided-link" disabled={chat.busy} onClick={() => chat.controller.send("What changed today?")}>What changed today?</button>
        <button type="button" className="guided-link" aria-expanded={expanded} aria-controls="home-checklist" onClick={() => setDetails(shown => !shown)}>{detailed ? expanded ? "Hide checklist" : "View checklist" : expanded ? "Hide all results" : "See all results"}</button>
        {detailed && <><button type="button" className="guided-link" onClick={() => router.navigate({ name: "overview" })}>All checks</button>
        <button type="button" className="guided-link" disabled={chat.busy} onClick={() => chat.controller.send("Protection status")}>Protection status</button></>}
      </div>
    </div>
  );
  const checklist = (
    <div id="home-checklist" className="home-checklist" hidden={!expanded}>
      <CheckUpPanel chat={chat} controller={controller} onStart={onStart} panelRef={panel} announceProgress={false} />
    </div>
  );
  return <div className="home-split home-guidance" data-expanded={expanded}>
    <section className="pane-chat" aria-label={CHAT.askTalos}>
      <div className="guide-intro">
        <div><p className="guide-eyebrow">YOUR SECURITY GUIDE</p><h1>{heading}</h1><p className="muted" role={ready && view.variant === "failed" ? "alert" : undefined}>{description}</p></div>
        {ready && <button type="button" className="button button-primary" onClick={phase.kind === "first_run" ? onStart : controller.start}>{view.variant === "first_run" ? "Check my Mac" : view.button}</button>}
        {count !== null && count > 0 && !chat.state.walking && !activePanelStep && <button type="button" className={resultAction ? "toolbar-button" : "button button-primary"} disabled={chat.busy} onClick={() => chat.controller.send("Guide me")}>Guide me</button>}
      </div>
      {scanProgress !== null && <div className="startup-check-progress" role="status" aria-live="polite">
        <p>{scanProgress.text}</p>
        {chat.pacer.rows.loginItems === "prompting" && <p>{CHAT.progressPrompting}</p>}
        {scanProgress.value !== null && <progress aria-label="Check-up areas complete" max={SECTION_KEYS.length} value={scanProgress.value} />}
        <p className="muted small">{lastReport(scan.scan) !== null ? "Earlier results remain available while this check runs." : "You can open other screens while the check runs."}</p>
      </div>}
      <ChatScreen chat={chat} onScrollToRow={scrollToRow} resultAction={resultAction} />
    </section>
    <ProtectionPanel focusedReview={focusedReview} overview={overview} checklist={checklist} />
  </div>;
}
