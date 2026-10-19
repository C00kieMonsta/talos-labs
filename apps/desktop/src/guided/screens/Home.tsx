import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RuleId } from "@talos/core";
import { useApp } from "../../app/context";
import { watchActive } from "../../app/gate";
import { motionOff } from "../../app/motion";
import { ChatScreen } from "../../chat/ChatScreen";
import { useChatLive } from "../../chat/ChatLive";
import { CheckUpPanel } from "../../checkup/CheckUpPanel";
import type { CheckUpPanelHandle } from "../../checkup/CheckUpPanel";
import { panelViewOf } from "../../checkup/derive";
import { CHAT } from "../copy";
import type { GuidedController } from "../state";
import { HomeBar } from "./HomeBar";

/** The width under which the panel and the chat stack (DESIGN-HOME-V2 section 1). */
export const STACKED_QUERY = "(max-width: 1099px)";

function stackedNow(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(STACKED_QUERY).matches;
}

/** True once the band has scrolled out of a stacked window: the folded bar takes the panel's place at the top of the chat. */
export function useFolded(band: HTMLDivElement | null): boolean {
  const [out, setOut] = useState(false);
  const [stacked, setStacked] = useState(stackedNow);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(STACKED_QUERY);
    const onChange = () => setStacked(query.matches);
    onChange();
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  useEffect(() => {
    if (band === null || typeof IntersectionObserver === "undefined") {
      setOut(false);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry !== undefined) setOut(!entry.isIntersecting);
    });
    observer.observe(band);
    return () => observer.disconnect();
  }, [band]);
  return stacked && out;
}


/** The one home (DESIGN-HOME-V2 section 1): the check-up panel and the chat beside it in every phase, the chat mounted once. */
export function Home({ controller, onStart }: { controller: GuidedController; onStart(): void }) {
  const { scan, gate, settings } = useApp();
  const { phase } = controller;
  const bridge = controller.chat;
  const panel = useRef<CheckUpPanelHandle | null>(null);
  const scrollToRow = useCallback((ruleId: RuleId) => panel.current?.scrollToRow(ruleId), []);
  // The chat lives above the routes, so a turn in flight and the round's rows outlive a visit to Settings.
  const { chat, setScrollToRow } = useChatLive();
  useEffect(() => {
    setScrollToRow(scrollToRow);
    return () => setScrollToRow(null);
  }, [scrollToRow, setScrollToRow]);
  const [band, setBand] = useState<HTMLDivElement | null>(null);
  const folded = useFolded(band);
  const scrollPanelBack = useCallback(() => {
    if (band === null || typeof band.scrollIntoView !== "function") return;
    band.scrollIntoView({ block: "start", behavior: motionOff() ? "auto" : "smooth" });
  }, [band]);
  const licensed = gate.licensed;
  const watchOn = watchActive(settings, gate);
  // The bar reads the same view as the panel, so its title and counts never disagree with the band.
  const extra = useMemo(() => ({ fixed: bridge.fixed.length, undone: bridge.undone().length + (licensed ? 0 : (bridge.plan?.locked.length ?? 0)), watchOn }), [bridge, licensed, watchOn]);
  const view = useMemo(() => panelViewOf(phase, chat.state, scan.scan, licensed, extra), [phase, chat.state, scan.scan, licensed, extra]);
  const start = phase.kind === "first_run" ? onStart : controller.start;
  return (
    <div className="home-split">
      <div className="pane-panel">
        <CheckUpPanel chat={chat} controller={controller} onStart={onStart} folded={folded} bandRef={setBand} panelRef={panel} />
      </div>
      <section className="pane-chat" aria-label={CHAT.askTalos}>
        {folded && <HomeBar view={view} licensed={licensed} onStart={start} handlers={chat.controller} onShowList={scrollPanelBack} />}
        <ChatScreen chat={chat} onScrollToRow={scrollToRow} />
      </section>
    </div>
  );
}
