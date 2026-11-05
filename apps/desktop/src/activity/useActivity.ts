import { useEffect, useRef, useState } from "react";
import type { ActivityEvent, ActivityState, WatchActivityEvent, WatchPort } from "@talos/core";
import { EMPTY_ACTIVITY, reduceActivity, rowsFor } from "@talos/core";
import type { FixingState } from "../scan/machine";
import { fixEvents } from "./fixActivity";

/**
 * The fix rows for one card, folded from the scan machine's fixing state.
 * Rows clear on a new card and on a new tap (a rising edge of `preparing`); they stay once the fix settles.
 */
export function useFixActivity(cardId: string, fixing: FixingState | null, preparing: boolean, now: () => number = Date.now): readonly ActivityEvent[] {
  const [state, setState] = useState<ActivityState>(EMPTY_ACTIVITY);
  const lastCard = useRef(cardId);
  const lastPreparing = useRef(false);
  useEffect(() => {
    const reset = lastCard.current !== cardId || (preparing && !lastPreparing.current);
    lastCard.current = cardId;
    lastPreparing.current = preparing;
    const events = fixEvents({ cardId, fixing, preparing, now: now() });
    setState((prev) => {
      let next = reset ? EMPTY_ACTIVITY : prev;
      for (const event of events) next = reduceActivity(next, event);
      return next;
    });
  }, [cardId, fixing, preparing, now]);
  return rowsFor(state, cardId);
}

/* AGENT part B, chat side: the investigation round's probe rows from the watch port (docs/design/DESIGN-AGENT.md section 4, "Feeding the rows"). */

/** One watch:activity payload as one probe row: cardId is the round, the id the round and the probe, the judge's reason the grey line. */
export function probeEvent(payload: WatchActivityEvent): ActivityEvent {
  const at = Date.parse(payload.startedAt);
  const ended = payload.endedAt === undefined ? Number.NaN : Date.parse(payload.endedAt);
  return {
    id: `${payload.roundId}:${payload.probeId}`,
    cardId: payload.roundId,
    kind: "probe",
    status: payload.status,
    at: Number.isNaN(at) ? Date.now() : at,
    endedAt: Number.isNaN(ended) ? null : ended,
    ruleId: null,
    count: null,
    step: null,
    of: null,
    probeId: payload.probeId,
    sectionKey: null,
    outcome: payload.outcome ?? null,
    modelLine: payload.reason ?? null,
  };
}

/**
 * Subscribes to the port's watch:activity rows for as long as the port is mounted. A payload whose round `accept`
 * refuses (a round the chat no longer shows) calls nothing; the rest reach `onEvent` as a probe row with the raw payload.
 */
export function useWatchActivity(port: Pick<WatchPort, "onActivity">, accept: (roundId: string) => boolean, onEvent: (event: ActivityEvent, payload: WatchActivityEvent) => void): void {
  const handlers = useRef({ accept, onEvent });
  handlers.current = { accept, onEvent };
  useEffect(
    () =>
      port.onActivity((payload) => {
        if (!handlers.current.accept(payload.roundId)) return;
        handlers.current.onEvent(probeEvent(payload), payload);
      }),
    [port],
  );
}
