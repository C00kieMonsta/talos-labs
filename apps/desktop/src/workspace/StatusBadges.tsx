import { useContext, useEffect, useState } from "react";
import { Bot, Radio, TriangleAlert } from "lucide-react";
import type { WatchState } from "@talos/core";
import { useApp } from "../app/context";
import { openWorkspace } from "../app/router";
import { MODEL_MARK_NAMES } from "../app/labels";
import { useWatchController } from "../watch/watch-controller";
import { ChatLiveContext } from "../chat/ChatLive";

export function watchIndicator(state: WatchState | null, licensed: boolean) {
  if (!licensed) return { label: "Mac watch unavailable", tone: "warning" };
  if (state === null) return { label: "Watch status unknown", tone: "neutral" };
  if (!state.enabled) return { label: "Mac watch off", tone: "warning" };
  if (!state.licensed) return { label: "Mac watch unavailable", tone: "warning" };
  if (state.pausedUntil !== null && Date.parse(state.pausedUntil) > Date.now()) return { label: "Mac watch paused", tone: "warning" };
  if (state.unavailable.length > 0) return { label: "Watch has coverage gaps", tone: "warning" };
  return { label: state.checking ? "Checking your Mac" : state.lastCheckAt === null ? "Mac watch starting" : "Mac watch on", tone: state.lastCheckAt === null ? "neutral" : "good" };
}

/** Indicators lead to the canonical controls. They never toggle monitoring or start a model request. */
export function StatusBadges() {
  const { ai, settings, gate, router } = useApp();
  const watch = useWatchController();
  const live = useContext(ChatLiveContext);
  const [readTimedOut, setReadTimedOut] = useState(false);
  const enabled = settings.explainer.aiEnabled;
  useEffect(() => {
    setReadTimedOut(false);
    if (!enabled || ai.availability !== null) return;
    const timer = setTimeout(() => setReadTimedOut(true), 5000);
    return () => clearTimeout(timer);
  }, [enabled, ai.availability, settings.explainer.provider]);
  useEffect(() => {
    if (!settings.onboarded || !enabled) return;
    void ai.probe().catch(() => undefined);
    const focus = () => { void ai.probe(true).catch(() => undefined); };
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [ai.probe, enabled, settings.onboarded]);
  if (!settings.onboarded) return null;
  const failure = live?.chat.state.lastFailure;
  const connectionFailed = failure === "network" || failure === "timeout" || failure === "provider_unavailable" || failure === "unavailable";
  const ready = enabled && ai.availability === "available" && !connectionFailed;
  const aiLabel = !enabled ? "AI off" : ready ? `${MODEL_MARK_NAMES[settings.explainer.provider]} ready`
    : ai.availability === null ? readTimedOut ? "AI status unknown" : "Checking AI" : ai.availability === "not_connected" || ai.availability === "needs_sign_in" ? "AI disconnected" : "AI unavailable";
  const monitoring = watchIndicator(watch.state, !gate.watchLocked);
  return <div className="workspace-status-bar" aria-label="Assistant and monitoring status">
    <button type="button" className="workspace-indicator" data-tone={ready ? "good" : ai.availability === null && enabled ? "neutral" : "warning"} aria-label={`${aiLabel}. Open AI controls`} onClick={() => openWorkspace(router, "ai")}>
      <Bot size={14} aria-hidden="true" /><span className="status-beacon" aria-hidden="true" /><span>{aiLabel}</span>
    </button>
    <button type="button" className="workspace-indicator" data-tone={monitoring.tone} aria-label={`${monitoring.label}. Open watch controls`} onClick={() => openWorkspace(router, "watch")}>
      {monitoring.tone === "warning" ? <TriangleAlert size={14} aria-hidden="true" /> : <Radio size={14} aria-hidden="true" />}<span className="status-beacon" aria-hidden="true" /><span>{monitoring.label}</span>
    </button>
  </div>;
}
