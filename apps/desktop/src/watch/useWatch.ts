import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ActionId, ExplainerProfile, RuleId, SignalId, WatchAi, WatchInterval, WatchMemory, WatchNext, WatchPort, WatchState } from "@talos/core";
import { AI_ASK_AGAIN_MS } from "@talos/core";
import type { WatchSettings } from "../settings";
import type { WatchController } from "./watch-controller";

/** The port's state: status() once, then every watch:state. The window and App both use it. */
export function useWatchStatus(port: Pick<WatchPort, "status" | "onState">): WatchState | null {
  const [state, setState] = useState<WatchState | null>(null);
  useEffect(() => {
    let live = true;
    const off = port.onState((next) => {
      if (live) setState(next);
    });
    port.status().then(
      (next) => {
        if (live) setState((current) => current ?? next);
      },
      () => undefined,
    );
    return () => {
      live = false;
      off();
    };
  }, [port]);
  return state;
}

export interface WatchDeps {
  readonly port: WatchPort;
  readonly settings: WatchSettings;
  readonly profile: ExplainerProfile;
  /** The AI switch and consumer provider, so Rust's cycle calls the chosen provider; absent, Rust picks a connected one. */
  readonly ai?: WatchAi;
  /** The product gate the webview reports; null until the licence has been read, and nothing is pushed while null. */
  readonly licensed: boolean | null;
  /** The rule ids the person chose to leave alone; pushed beside the profile when given, so Rust persists them. */
  readonly accepted?: readonly RuleId[];
  /** The plan's "Do this next" for the watch window's "Up next" row; null with no plan; pushed beside the profile when given. */
  readonly next?: WatchNext | null;
  updateSettings(patch: Partial<WatchSettings>): void;
  readonly memory: WatchMemory;
  saveMemory(next: WatchMemory): void;
  readonly now?: () => string;
}

/** The three keys Rust's watch-settings.json owns; the webview copy follows them. */
export function settingsPatch(state: WatchState, settings: WatchSettings): Partial<WatchSettings> | null {
  const patch: { -readonly [K in keyof WatchSettings]?: WatchSettings[K] } = {};
  if (state.enabled !== settings.enabled) patch.enabled = state.enabled;
  if (state.everyMinutes !== settings.everyMinutes) patch.everyMinutes = state.everyMinutes;
  if (state.notify !== settings.notify) patch.notify = state.notify;
  return Object.keys(patch).length === 0 ? null : patch;
}

/**
 * The signals a "Not now" snoozes: the item it was pressed on, plus every other item that
 * justifies act now (neither gated nor snoozed), so no act-now state survives it (DESIGN-WATCH
 * section 5).
 */
export function snoozeTargets(state: WatchState | null, signalId: SignalId): readonly SignalId[] {
  const targets: SignalId[] = [signalId];
  if (state === null || state.rating !== "act_now") return targets;
  for (const item of state.items) {
    if (!item.gated && item.snoozedUntil === null && !targets.includes(item.signalId)) targets.push(item.signalId);
  }
  return targets;
}

/**
 * The watch controller for App. On mount it reads status() and writes what Rust holds back
 * into settings, and pushes the profile; it never changes the watch on its own. Every setter
 * calls the port first and writes settings only on success.
 */
export function useWatch(deps: WatchDeps): WatchController {
  const depsRef = useRef(deps);
  depsRef.current = deps;
  const [state, setState] = useState<WatchState | null>(null);
  const stateRef = useRef<WatchState | null>(null);
  const now = useCallback(() => depsRef.current.now?.() ?? new Date().toISOString(), []);
  const { port } = deps;

  // Mount: status(), then onState; each state read reconciles the three Rust-owned keys.
  useEffect(() => {
    let live = true;
    const apply = (next: WatchState) => {
      if (!live) return;
      stateRef.current = next;
      setState(next);
      const patch = settingsPatch(next, depsRef.current.settings);
      if (patch !== null) depsRef.current.updateSettings(patch);
    };
    const off = port.onState(apply);
    port.status().then(apply, () => undefined);
    return () => {
      live = false;
      off();
    };
  }, [port]);

  // The profile goes to Rust once the licence has been read, and whenever one of its four fields, the AI choice, the gate or the accepted ids change.
  const { role, technical, handlesClientData, laptopLeavesHome } = deps.profile;
  const aiEnabled = deps.ai?.enabled;
  const aiProvider = deps.ai?.provider;
  const { licensed } = deps;
  // Keyed on the joined ids, so a new array with the same ids does not push again.
  const acceptedKey = deps.accepted?.join(",");
  // Keyed the same way: undefined when the dep is absent, "none" for null, else the row's three ids.
  const nextKey = deps.next === undefined ? undefined : deps.next === null ? "none" : `${deps.next.reportId}|${deps.next.ruleId}|${deps.next.kind}`;
  useEffect(() => {
    if (licensed === null) return;
    const profile = { role, technical, handlesClientData, laptopLeavesHome };
    const ai = aiEnabled === undefined ? undefined : { enabled: aiEnabled, provider: aiProvider ?? null };
    const { accepted, next } = depsRef.current;
    const withAccepted = acceptedKey !== undefined && accepted !== undefined;
    if (nextKey !== undefined && next !== undefined) {
      void port.setProfile(profile, ai, licensed, withAccepted ? accepted : undefined, next).catch(() => undefined);
      return;
    }
    if (!withAccepted) {
      void port.setProfile(profile, ai, licensed).catch(() => undefined);
      return;
    }
    void port.setProfile(profile, ai, licensed, accepted).catch(() => undefined);
  }, [port, role, technical, handlesClientData, laptopLeavesHome, aiEnabled, aiProvider, licensed, acceptedKey, nextKey]);

  const write = useCallback((next: WatchMemory) => depsRef.current.saveMemory(next), []);

  // The login item follows the switch: on writes it after the watch is on, off relies on Rust removing it with the watch.
  const setEnabled = useCallback(async (v: boolean) => {
    try {
      await depsRef.current.port.setEnabled(v);
    } catch {
      return;
    }
    depsRef.current.updateSettings({ enabled: v });
    if (v) await depsRef.current.port.autostartEnable().catch(() => undefined);
  }, []);

  const setInterval = useCallback(async (m: WatchInterval) => {
    try {
      await depsRef.current.port.setInterval(m);
    } catch {
      return;
    }
    depsRef.current.updateSettings({ everyMinutes: m });
  }, []);

  const setNotify = useCallback(async (v: boolean) => {
    try {
      await depsRef.current.port.setNotify(v);
    } catch {
      return;
    }
    depsRef.current.updateSettings({ notify: v });
  }, []);

  // The one record that macOS's alert has been asked for; the welcome button, the Settings switch and the paste share it.
  const requestNotifyPermission = useCallback(async () => {
    try {
      await depsRef.current.port.requestNotifyPermission();
    } catch {
      return;
    }
    write({ ...depsRef.current.memory, notifyAskedAt: now() });
  }, [now, write]);

  const acknowledge = useCallback(
    async (signalId: SignalId) => {
      const { memory } = depsRef.current;
      const at = now();
      write({
        ...memory,
        normalForMe: { ...memory.normalForMe, [signalId]: at },
        acknowledgeCount: { ...memory.acknowledgeCount, [signalId]: (memory.acknowledgeCount[signalId] ?? 0) + 1 },
      });
      await depsRef.current.port.acknowledge(signalId).catch(() => undefined);
    },
    [now, write],
  );

  const answerGate = useCallback(
    async (signalId: SignalId, mine: boolean) => {
      if (mine) {
        const { memory } = depsRef.current;
        write({ ...memory, normalForMe: { ...memory.normalForMe, [signalId]: now() } });
      }
      await depsRef.current.port.answerGate(signalId, mine).catch(() => undefined);
    },
    [now, write],
  );

  const notNow = useCallback(
    async (actionId: ActionId, signalId: SignalId) => {
      const { memory } = depsRef.current;
      const at = now();
      const until = new Date(Date.parse(at) + AI_ASK_AGAIN_MS).toISOString();
      // Every act-now item goes with it, so no act-now state survives a "Not now".
      const targets = snoozeTargets(stateRef.current, signalId);
      write({
        ...memory,
        actionNotNow: { ...memory.actionNotNow, [actionId]: at },
        snoozedSignals: { ...memory.snoozedSignals, ...Object.fromEntries(targets.map((id) => [id, until])) },
      });
      await Promise.all(targets.map((id) => depsRef.current.port.snooze(id).catch(() => undefined)));
    },
    [now, write],
  );

  const checkNow = useCallback(() => {
    void depsRef.current.port.checkNow().catch(() => undefined);
  }, []);

  const pause = useCallback(() => {
    void depsRef.current.port.pause(60).catch(() => undefined);
  }, []);

  const openSource = useCallback((actionId: ActionId) => {
    void depsRef.current.port.openSource(actionId).catch(() => undefined);
  }, []);

  const markFishyRan = useCallback(() => {
    write({ ...depsRef.current.memory, fishyRanAt: now() });
  }, [now, write]);

  const { memory } = deps;
  return useMemo(
    (): WatchController => ({
      state,
      memory,
      saveMemory: write,
      checkNow,
      pause,
      setEnabled,
      setInterval,
      setNotify,
      requestNotifyPermission,
      acknowledge,
      answerGate,
      notNow,
      openSource,
      markFishyRan,
    }),
    [state, memory, write, checkNow, pause, setEnabled, setInterval, setNotify, requestNotifyPermission, acknowledge, answerGate, notNow, openSource, markFishyRan],
  );
}
