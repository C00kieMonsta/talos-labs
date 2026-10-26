import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AiAvailability, ExplainerPort } from "@talos/core";
import { useApp } from "../app/context";
import type { ResearchSettings } from "./port";

const VIEW_TIMEOUT_MS = 5000;

export interface ResearchConnectionState {
  readonly availability: AiAvailability | null;
  readonly checking: boolean;
}

/** Read-only readiness for the research provider. It never changes the selected chat provider. */
export function useResearchConnection(provider: ResearchSettings["provider"]): ResearchConnectionState {
  const { adapters, settings, ai } = useApp();
  const chat = settings.explainer;
  const owner = useMemo(() => ({
    provider,
    chat: { ...chat },
    adapters,
    createExplainer: adapters.createExplainer,
    probe: ai.probe,
    chatAvailability: ai.availability,
  }), [provider, chat.provider, chat.aiEnabled, chat.chatgptModel, chat.claudeModel, chat.ollamaModel, adapters, adapters.createExplainer, ai.probe, ai.availability]);
  const ownerRef = useRef(owner);
  ownerRef.current = owner;
  const generation = useRef(0);
  const inFlight = useRef(false);
  const [saved, setSaved] = useState<{ owner: typeof owner; state: ResearchConnectionState }>({ owner, state: { availability: null, checking: false } });
  const state = saved.owner === owner ? saved.state : { availability: null, checking: false };

  const check = useCallback(async (fresh: boolean) => {
    if (inFlight.current) return;
    inFlight.current = true;
    const ticket = ++generation.current;
    const current = () => ownerRef.current === owner && generation.current === ticket;
    setSaved({ owner, state: { availability: null, checking: true } });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), VIEW_TIMEOUT_MS);
    });
    const read = (async (): Promise<AiAvailability | null> => {
      try {
        if (owner.provider === owner.chat.provider && owner.chat.aiEnabled) {
          if (!fresh && owner.chatAvailability !== null) return owner.chatAvailability;
          return await owner.probe(fresh);
        }
        const explainer = await owner.adapters.createExplainer({ ...owner.chat, provider: owner.provider, aiEnabled: true });
        return await readAvailability(explainer);
      } catch {
        return null;
      } finally {
        // The view deadline cannot cancel native IPC. Keep that probe coalesced
        // until it settles, even after the view stops displaying Checking.
        if (current()) inFlight.current = false;
      }
    })();
    try {
      const availability = await Promise.race([read, timeout]);
      if (current()) setSaved({ owner, state: { availability, checking: false } });
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }, [owner]);

  useEffect(() => {
    let mounted = true;
    void check(false);
    const focus = () => { if (mounted) void check(true); };
    window.addEventListener("focus", focus);
    return () => {
      mounted = false;
      window.removeEventListener("focus", focus);
      if (ownerRef.current === owner) generation.current++;
      inFlight.current = false;
    };
  }, [owner, check]);

  return state;
}

async function readAvailability(explainer: ExplainerPort): Promise<AiAvailability> {
  if (explainer.availabilityDetail !== undefined) return (await explainer.availabilityDetail(false)).state;
  return explainer.availability(false);
}
