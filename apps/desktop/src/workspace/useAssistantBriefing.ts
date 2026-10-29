import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ScanReport } from "@talos/core";
import type { Adapters } from "../adapters";
import { useApp } from "../app/context";
import { PROVIDER_NAMES } from "../app/labels";
import { journalMemoryVersion, subscribeJournal } from "../journal/record";
import type { AssistantBriefing } from "./assistant-briefing";
import { validateSecurityBriefing } from "@talos/core";

export const ASSISTANT_BRIEFING_LIMITS = { delayMs: 2_000, sourceWaitMs: 5_000, timeoutMs: 20_000, callsPerHour: 4, cacheEntries: 8 } as const;
export type AssistantInterpretation = { readonly kind: "hidden" } | { readonly kind: "writing" } | { readonly kind: "ready"; readonly text: string; readonly sources: readonly string[]; readonly provider: string };
interface Session { startedAt: number; calls: number; memoryVersion: number; readonly cache: Map<string, Extract<AssistantInterpretation, { kind: "ready" }>> }
const sessions = new WeakMap<Adapters, Session>();
const HIDDEN: AssistantInterpretation = { kind: "hidden" };

function sessionFor(adapters: Adapters, memoryVersion: number): Session {
  let session = sessions.get(adapters);
  if (session === undefined || Date.now() - session.startedAt >= 3_600_000 || Date.now() < session.startedAt) {
    session = { startedAt: Date.now(), calls: 0, memoryVersion, cache: new Map() };
    sessions.set(adapters, session);
  }
  if (session.memoryVersion !== memoryVersion) { session.cache.clear(); session.memoryVersion = memoryVersion; }
  return session;
}

/** Optional annotation. The shared scan scheduler always gives the person's request priority. */
export function useAssistantBriefing(briefing: AssistantBriefing, report: ScanReport | null, personBusy = false): AssistantInterpretation {
  const { adapters, settings, ai, scan, gate } = useApp();
  const memoryVersion = useSyncExternalStore(subscribeJournal, () => journalMemoryVersion(adapters.journal), () => journalMemoryVersion(adapters.journal));
  const identity = JSON.stringify([settings.explainer, settings.profile, gate.licensed, memoryVersion]);
  const key = `${identity}|${briefing.key}`;
  const owner = useRef({ adapters, key });
  owner.current = { adapters, key };
  const [saved, setSaved] = useState<{ adapters: Adapters; key: string; value: AssistantInterpretation } | null>(null);
  const state = scan.scan;
  const slotWriting = state.kind === "ready" && [state.brief.plan, state.brief.daily, state.brief.end].some(slot => slot?.kind === "writing");
  const ready = settings.onboarded && settings.assistant.automaticBriefings && settings.explainer.aiEnabled && ai.availability === "available" && state.kind === "ready"
    && !slotWriting && !personBusy;
  const runBackground = scan.withBackgroundRequest;
  const input = briefing.modelInput;
  const inputRef = useRef(input);
  inputRef.current = input;
  const explainer = settings.explainer;
  const sourcePending = briefing.coverage.some(c => c.state === "checking");
  const sourceWaitRef = useRef<{ identity: string; startedAt: number } | null>(null);
  if (!sourcePending) sourceWaitRef.current = null;
  else if (sourceWaitRef.current?.identity !== identity) sourceWaitRef.current = { identity, startedAt: Date.now() };
  const remainingSourceWait = sourceWaitRef.current === null ? 0 : Math.max(0, ASSISTANT_BRIEFING_LIMITS.sourceWaitMs - (Date.now() - sourceWaitRef.current.startedAt));

  useEffect(() => {
    if (!ready || report === null || typeof runBackground !== "function") return;
    let retired = false;
    const abort = new AbortController();
    const current = () => !retired && !abort.signal.aborted && owner.current.adapters === adapters && owner.current.key === key;
    const session = sessionFor(adapters, memoryVersion);
    const cached = session.cache.get(key);
    if (cached !== undefined) {
      setSaved({ adapters, key, value: cached });
      return;
    }
    if (session.calls >= ASSISTANT_BRIEFING_LIMITS.callsPerHour) return;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      void runBackground(async signal => {
        if (!current() || signal.aborted || session.calls >= ASSISTANT_BRIEFING_LIMITS.callsPerHour) return null;
        session.calls += 1;
        const stop = () => { abort.abort(); if (!retired) setSaved({ adapters, key, value: HIDDEN }); };
        signal.addEventListener("abort", stop, { once: true });
        timeout = setTimeout(stop, ASSISTANT_BRIEFING_LIMITS.timeoutMs);
        setSaved({ adapters, key, value: { kind: "writing" } });
        try {
          const port = await adapters.createExplainer(explainer);
          if (!current() || signal.aborted) return null;
          if (typeof port.briefSecurity !== "function") {
            setSaved({ adapters, key, value: HIDDEN });
            return null;
          }
          const requestInput = inputRef.current;
          const result = await port.briefSecurity(requestInput, { signal: abort.signal, startedBy: "app" });
          const safe = result.ok ? validateSecurityBriefing(result.value, requestInput) : result;
          if (current() && !signal.aborted && safe.ok) {
            const value: Extract<AssistantInterpretation, { kind: "ready" }> = { kind: "ready", text: safe.value.summary, sources: safe.value.sources, provider: PROVIDER_NAMES[explainer.provider] };
            session.cache.set(key, value);
            while (session.cache.size > ASSISTANT_BRIEFING_LIMITS.cacheEntries) session.cache.delete(session.cache.keys().next().value!);
            setSaved({ adapters, key, value });
          } else if (current()) setSaved({ adapters, key, value: HIDDEN });
        } catch {
          if (current()) setSaved({ adapters, key, value: HIDDEN });
        } finally {
          clearTimeout(timeout);
          signal.removeEventListener("abort", stop);
        }
        return null;
      }).catch(() => { if (current()) setSaved({ adapters, key, value: HIDDEN }); });
    }, sourcePending ? remainingSourceWait : ASSISTANT_BRIEFING_LIMITS.delayMs);
    return () => { retired = true; clearTimeout(timer); clearTimeout(timeout); abort.abort(); };
  // The key binds the complete evidence and settings snapshot. Fresh object identities do not restart a call.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapters, key, ready, report, runBackground, explainer, sourcePending, remainingSourceWait]);

  if (!ready || saved?.adapters !== adapters || saved.key !== key) return HIDDEN;
  return saved.value;
}
