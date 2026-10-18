import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GuidedMemory } from "@talos/core";
import { lastReport } from "../scan/machine";
import type { ScanController } from "../scan/useScan";
import { usePermissionFlow } from "../scan/useCapabilityPoll";
import { initialPermissionState } from "../components/PermissionCard";
import type { Core } from "./core";
import * as act from "./actions";
import { buildChatBridge, stepDone } from "./chat-bridge";
import { useGuidedEffects } from "./effects";
import { rebuilt } from "./landing";
import { primaryFor } from "./primary";
import type { ChatBridge, GuidedController, GuidedDeps, GuidedPhase } from "./state";

export type { ChatBridge, ChatSettled, ChatSettledState, GuidedController, GuidedDeps, GuidedPhase, StepState } from "./state";

function sameKeys(a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>): boolean {
  const left = Object.keys(a);
  const right = Object.keys(b);
  return left.length === right.length && left.every((key) => key in b);
}

/** The guided controller: phase transitions, memory writes and timers on top of the scan machine. */
export function useGuided(scan: ScanController, deps: GuidedDeps): GuidedController {
  // Before the first press the home is one sentence and one button; from then on the launch check-up starts on every open (DESIGN-SIMPLE section 1).
  const [phase, setPhaseState] = useState<GuidedPhase>(() => (!deps.settings.onboarded ? { kind: "first_run" } : { kind: "scanning" }));
  const coreRef = useRef<Core | null>(null);
  if (coreRef.current === null) {
    const core: Core = {
      phase,
      memory: deps.memory,
      lastSaved: null,
      deps,
      scan,
      extras: [],
      leftAlone: new Set(),
      fixed: [],
      previousReport: null,
      plannedReport: null,
      ofFloor: 0,
      batchFailures: 0,
      watchSeen: false,
      paywallMoved: false,
      checking: false,
      inScan: false,
      setPhase: (next) => {
        core.phase = next;
        setPhaseState(next);
      },
      now: () => new Date().toISOString(),
    };
    coreRef.current = core;
  }
  const core = coreRef.current;
  core.deps = deps;
  core.scan = scan;
  // A memory that is neither the one held nor the one last saved was changed elsewhere (the Settings reset, Details).
  // When its accepted set differs from the one held, the plan is rebuilt below; an aiAskedAt write alone is not.
  const rebuildFor = useRef<GuidedMemory | null>(null);
  if (deps.memory !== core.memory && deps.memory !== core.lastSaved) {
    if (!sameKeys(core.memory.accepted, deps.memory.accepted)) rebuildFor.current = deps.memory;
    core.memory = deps.memory;
  }
  useEffect(() => {
    if (rebuildFor.current !== deps.memory) return;
    rebuildFor.current = null;
    const report = lastReport(core.scan.scan);
    if (report !== null) rebuilt(core, report);
  }, [core, deps.memory]);

  const bump = useCallback(() => {
    if (core.phase.kind === "step" || core.phase.kind === "chat") core.setPhase({ ...core.phase });
  }, [core]);

  const flow = usePermissionFlow("full_disk_access", initialPermissionState("full_disk_access", deps.capabilitiesNow), {
    capabilities: () => deps.capabilities(),
    openPane: (kind) => deps.openPane(kind),
    recheck: (sections) => scan.recheck(sections),
    collectSection: (key) => deps.collectSection(key),
    restart: () => deps.restart(),
  });

  const primary = useCallback((passphrase?: string) => primaryFor(core, bump, flow.open)(passphrase), [core, bump, flow.open]);
  // The bridge's functions are built once over the core ref; its readonly fields follow the phase below.
  const permissionRef = useRef(flow.state);
  permissionRef.current = flow.state;
  const bridgeFns = useRef<ReturnType<typeof buildChatBridge> | null>(null);
  if (bridgeFns.current === null) bridgeFns.current = buildChatBridge(core, bump, flow.open, () => permissionRef.current);
  const chat = useMemo<ChatBridge>(() => {
    const fns = bridgeFns.current as ReturnType<typeof buildChatBridge>;
    const inChat = phase.kind === "chat";
    return {
      ...fns,
      plan: inChat ? phase.plan : null,
      diff: inChat ? phase.diff : null,
      resumed: inChat && phase.resumed,
      active: inChat ? phase.active : null,
      walking: inChat && phase.walking,
      reminders: inChat ? phase.reminders : [],
      // Read live: settle() marks a rule fixed in the same tick the controller reads the list.
      get fixed() {
        return [...core.fixed];
      },
      leftAlone: [...core.leftAlone],
      doneStepIds: inChat ? phase.plan.steps.filter((s) => stepDone(core, s, flow.state)).map((s) => s.id) : [],
      permission: flow.state,
    };
    // stepDone reads the report and the memory, so the list follows every report change and every memory write.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, core, flow.state, scan.scan, core.memory, deps.memory]);

  useGuidedEffects(core, scan, deps, flow.state, bump);

  // The walk-through's progress line is unreachable since P0; the chat's count is kept for the step screens until P2 deletes them.
  const progress = useMemo(() => (phase.kind === "chat" ? { done: chat.doneStepIds.length, of: Math.max(core.ofFloor, phase.plan.steps.length) } : { done: 0, of: 0 }), [phase, core, chat]);

  return useMemo<GuidedController>(
    () => ({
      phase,
      progress,
      start: () => act.start(core),
      carryOn: () => act.carryOn(core),
      primary,
      later: () => act.later(core),
      next: () => act.next(core),
      answer: (_question, yes) => act.answer(core, yes, () => primary()),
      toggleList: () => act.toggleList(core),
      enterLicence: async () => act.licenceAccepted(core),
      doNext: (action) => act.doNext(core, action, () => primary()),
      goToPaywall: () => act.goToPaywall(core),
      keepAsking: () => act.keepAsking(core),
      accept: () => act.accept(core),
      chat,
    }),
    [phase, progress, core, primary, chat],
  );
}
