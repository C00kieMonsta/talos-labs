import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AiAvailability, AiAvailabilityDetail, ExplainerPort } from "@talos/core";
import { AI_TERMINAL_STATES } from "@talos/core";

export const REPROBE_SETTINGS_MS = 5000;
export const REPROBE_MODEL_MS = 15_000;
export const REPROBE_MAX_MS = 600_000;
/** A limit with no reset time is tried again after this long; the same TTL as the Rust cache. */
export const REPROBE_LIMIT_MS = 300_000;
/** The least a limit re-probe waits, so a reset time already passed does not spin. */
export const REPROBE_LIMIT_MIN_MS = 1000;
/** Browser and Node timers use a signed 32-bit millisecond delay. */
const MAX_TIMER_MS = 2_147_483_647;

/** How long an AI surface waits before it probes a `limit_reached` again: at `until`, or the TTL when the provider gave none. */
export function limitReprobeMs(until: string | null, now: number = Date.now()): number {
  if (until === null) return REPROBE_LIMIT_MS;
  const at = Date.parse(until);
  if (Number.isNaN(at)) return REPROBE_LIMIT_MS;
  return Math.min(MAX_TIMER_MS, Math.max(REPROBE_LIMIT_MIN_MS, at - now + REPROBE_LIMIT_MIN_MS));
}

export interface AiController {
  /** null until the first AI card asked. */
  readonly availability: AiAvailability | null;
  /** ISO when limit_reached comes with a time; null otherwise. */
  readonly until: string | null;
  probe(fresh?: boolean): Promise<AiAvailability>;
  /** Probes fresh every `everyMs` until a terminal state, the cap, or the returned stop function. */
  reprobe(everyMs: number, maxMs?: number): () => void;
  /** Sets the state without a probe, until the next probe; for an action that failed before any probe could see it. */
  report(detail: AiAvailabilityDetail): void;
}

async function probeDetail(explainer: ExplainerPort, fresh: boolean): Promise<AiAvailabilityDetail> {
  if (explainer.availabilityDetail !== undefined) return explainer.availabilityDetail(fresh);
  return { state: await explainer.availability(fresh), until: null };
}

interface ProbeSession {
  readonly create: () => Promise<ExplainerPort>;
  inFlight: Promise<AiAvailabilityDetail> | null;
  fresh: boolean;
  timer: ReturnType<typeof setInterval> | null;
}

/** Lazily probes the explainer's availability; the probe never runs during onboarding. */
export function useAiAvailability(createExplainer: () => Promise<ExplainerPort>): AiController {
  const session = useMemo<ProbeSession>(() => ({ create: createExplainer, inFlight: null, fresh: false, timer: null }), [createExplainer]);
  const active = useRef<ProbeSession | null>(session);
  active.current = session;
  const [reported, setReported] = useState<{ session: ProbeSession; detail: AiAvailabilityDetail } | null>(null);
  // A provider change invalidates the displayed result before children ask to probe again.
  const detail = reported?.session === session ? reported.detail : null;

  const probe = useCallback(async (fresh = false): Promise<AiAvailability> => {
    const current = session.inFlight;
    if (current !== null && (!fresh || session.fresh)) {
      const result = await current;
      return active.current === session ? result.state : "helper_unavailable";
    }
    // A fresh probe waits for this provider's cached one, then asks again. Other providers have their own session.
    const pending = (async (): Promise<AiAvailabilityDetail> => {
      if (current !== null) await current;
      if (active.current !== session) return { state: "helper_unavailable", until: null };
      try {
        const explainer = await session.create();
        return await probeDetail(explainer, fresh);
      } catch {
        return { state: "helper_unavailable", until: null };
      }
    })();
    session.inFlight = pending;
    session.fresh = fresh;
    try {
      const next = await pending;
      if (active.current !== session) return "helper_unavailable";
      setReported({ session, detail: next });
      return next.state;
    } finally {
      if (session.inFlight === pending) { session.inFlight = null; session.fresh = false; }
    }
  }, [session]);

  const stop = useCallback(() => {
    if (session.timer !== null) clearInterval(session.timer);
    session.timer = null;
  }, [session]);

  const reprobe = useCallback(
    (everyMs: number, maxMs = REPROBE_MAX_MS) => {
      stop();
      const startedAt = performance.now();
      // A retired interval's response or cleanup must not stop its replacement.
      const stopThis = () => {
        clearInterval(interval);
        if (session.timer === interval) session.timer = null;
      };
      const interval = setInterval(() => {
        if (performance.now() - startedAt >= maxMs) {
          stopThis();
          return;
        }
        // Polling must not leave requests queued behind work that can outlive Stop.
        if (session.inFlight !== null) return;
        void probe(true).then((state) => {
          if (AI_TERMINAL_STATES.includes(state)) stopThis();
        });
      }, everyMs);
      session.timer = interval;
      return stopThis;
    },
    [probe, stop, session],
  );

  useEffect(() => {
    active.current = session;
    return () => {
      stop();
      if (active.current === session) active.current = null;
    };
  }, [session, stop]);

  const report = useCallback((next: AiAvailabilityDetail) => {
    if (active.current === session) setReported({ session, detail: next });
  }, [session]);

  return { availability: detail?.state ?? null, until: detail?.until ?? null, probe, reprobe, report };
}
