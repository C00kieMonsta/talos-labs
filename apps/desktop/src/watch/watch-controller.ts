import { createContext, useContext } from "react";
import type { ActionId, SignalId, WatchInterval, WatchMemory, WatchObservation, WatchState } from "@talos/core";
import { EMPTY_WATCH_MEMORY } from "@talos/core";

/**
 * What the screens read of the menu bar watch (docs/design/DESIGN-WATCH.md). useWatch in App builds
 * it over the WatchPort; the context defaults to an inert controller so a screen rendered
 * without App still works. The controller never calls setEnabled, setInterval, setNotify or
 * requestNotifyPermission on its own: each is a person's press.
 */
export interface WatchController {
  /** null until status() has answered. */
  readonly state: WatchState | null;
  readonly statusError: string | null;
  refreshStatus(): Promise<void>;
  readonly memory: WatchMemory;
  saveMemory(next: WatchMemory): void;
  checkNow(): void;
  pause(): void;
  /** Rust writes or removes the login item with the watch; this call never touches it. */
  setEnabled(v: boolean): Promise<void>;
  setInterval(m: WatchInterval): Promise<void>;
  /** Records the flag only; the Settings switch and the Welcome button ask for the permission themselves. */
  setNotify(v: boolean): Promise<void>;
  requestNotifyPermission(): Promise<void>;
  /** "This is fine, I know it": normalForMe plus the acknowledge count, then the port re-baselines. */
  acknowledge(signalId: SignalId, observation?: WatchObservation): Promise<void>;
  answerGate(signalId: SignalId, mine: boolean): Promise<void>;
  /** "Not now": actionNotNow for 14 days plus the port's snooze on the item and every other act-now item, so none survives it. */
  notNow(actionId: ActionId, signalId: SignalId): Promise<void>;
  openSource(actionId: ActionId): void;
  markFishyRan(): void;
}

const noop = (): void => undefined;
const resolved = async (): Promise<void> => undefined;

export const INERT_WATCH: WatchController = {
  state: null,
  statusError: null,
  refreshStatus: resolved,
  memory: EMPTY_WATCH_MEMORY,
  saveMemory: noop,
  checkNow: noop,
  pause: noop,
  setEnabled: resolved,
  setInterval: resolved,
  setNotify: resolved,
  requestNotifyPermission: resolved,
  acknowledge: resolved,
  answerGate: resolved,
  notNow: resolved,
  openSource: noop,
  markFishyRan: noop,
};

export const WatchControllerContext = createContext<WatchController>(INERT_WATCH);

/** Never throws: outside a provider it returns INERT_WATCH. */
export function useWatchController(): WatchController {
  return useContext(WatchControllerContext);
}
