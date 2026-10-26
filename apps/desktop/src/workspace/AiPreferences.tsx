import { useEffect, useRef } from "react";
import type { ExplainerFailure } from "@talos/core";
import { useApp } from "../app/context";
import { AiConnectionStatus } from "../chat/AiConnectionStatus";
import { chatProcessOff } from "../chat/useChat";
import { canChangeAi, useConnect } from "../scan/ai-connect";
import { AboutYouDisclosure } from "../screens/Settings";
import { YourAiSection } from "../screens/YourAiSection";

export function AiPreferences({ failure, onRetry }: { failure: ExplainerFailure | null; onRetry(): void }) {
  const { ai, adapters, settings, scan } = useApp();
  const connect = useConnect();
  useEffect(() => { if (settings.explainer.aiEnabled) connect.ensureOffered(); }, [settings.explainer.aiEnabled, connect.ensureOffered]);
  const needsRecovery = settings.explainer.aiEnabled && (ai.availability !== "available" || failure !== null);
  const mounted = useRef(false);
  const current = useRef({ explainer: settings.explainer, adapters }); current.current = { explainer: settings.explainer, adapters };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function disconnect() {
    const owner = settings.explainer;
    const sameOwner = (next: typeof owner) => next.provider === owner.provider
      && next.aiEnabled === owner.aiEnabled
      && next.chatgptModel === owner.chatgptModel
      && next.claudeModel === owner.claudeModel
      && next.ollamaModel === owner.ollamaModel;
    const ownerAdapters = adapters;
    let cleared = false;
    try { cleared = await connect.disconnect(); } catch { return false; }
    const latest = current.current;
    if (cleared && mounted.current && latest.adapters === ownerAdapters && sameOwner(latest.explainer)) {
      chatProcessOff(adapters, owner);
      scan.clearBriefs();
      void adapters.briefs.clear().catch(() => undefined);
    }
    return cleared;
  }
  return <div className="workspace-ai-controls">
    <YourAiSection compact canChange={canChangeAi(connect)} recoveryInChildren={needsRecovery} aiAvailability={ai.availability} onAiAction={() => undefined} onChangeAi={() => connect.open({ name: "home", panel: "ai" })} onDisconnect={disconnect}>
      {needsRecovery && <AiConnectionStatus management failure={failure} onRetry={onRetry} />}
      <AboutYouDisclosure />
    </YourAiSection>
  </div>;
}
