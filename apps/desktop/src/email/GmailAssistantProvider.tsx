import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import { DEFAULT_GMAIL_COORDINATOR } from "../adapters/email-mailbox";
import type { GmailConnectionStatus, GmailMailboxCoordinator } from "../adapters/email-mailbox";
import { useApp } from "../app/context";
import { GmailBackgroundReviewController, type GmailBackgroundReviewSnapshot } from "./gmail-background-review";

export interface GmailAssistantValue {
  readonly snapshot: GmailBackgroundReviewSnapshot;
  readonly coordinator: GmailMailboxCoordinator;
  setEnabled(enabled: boolean): void;
  refreshNow(): Promise<GmailBackgroundReviewSnapshot>;
  observeConnection(status: GmailConnectionStatus): void;
  clearForDisconnect(): void;
}

const INERT_SNAPSHOT: GmailBackgroundReviewSnapshot = Object.freeze({
  enabled: false,
  phase: "off",
  lastAttemptAt: null,
  lastCheckedAt: null,
  reviewedCount: null,
  totalInboxMessages: null,
  truncatedCount: null,
  notices: Object.freeze([]),
  error: null,
});

const INERT_VALUE: GmailAssistantValue = Object.freeze({
  snapshot: INERT_SNAPSHOT,
  coordinator: DEFAULT_GMAIL_COORDINATOR,
  setEnabled: () => undefined,
  refreshNow: async () => INERT_SNAPSHOT,
  observeConnection: () => undefined,
  clearForDisconnect: () => undefined,
});

const GmailAssistantContext = createContext<GmailAssistantValue>(INERT_VALUE);

export function useGmailAssistant(): GmailAssistantValue {
  return useContext(GmailAssistantContext);
}

export function GmailAssistantProvider({ children, coordinator = DEFAULT_GMAIL_COORDINATOR }: { children: ReactNode; coordinator?: GmailMailboxCoordinator }) {
  const { settings, updateSettings } = useApp();
  const settingsRef = useRef(settings);
  const updateSettingsRef = useRef(updateSettings);
  settingsRef.current = settings;
  updateSettingsRef.current = updateSettings;

  const controller = useMemo(() => new GmailBackgroundReviewController({
    coordinator,
    enabled: settings.assistant.automaticEmailReview,
    onEnabledChange: enabled => updateSettingsRef.current({
      assistant: { ...settingsRef.current.assistant, automaticEmailReview: enabled },
    }),
  }), [coordinator]);

  useEffect(() => {
    controller.setEnabled(settings.assistant.automaticEmailReview);
  }, [controller, settings.assistant.automaticEmailReview]);

  useEffect(() => {
    controller.start();
    return () => controller.stop();
  }, [controller]);

  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const setEnabled = useCallback((enabled: boolean) => controller.setEnabled(enabled), [controller]);
  const refreshNow = useCallback(() => controller.refreshNow(), [controller]);
  const observeConnection = useCallback((status: GmailConnectionStatus) => controller.observeConnection(status), [controller]);
  const clearForDisconnect = useCallback(() => controller.clearForDisconnect(), [controller]);
  const value = useMemo<GmailAssistantValue>(() => ({ snapshot, coordinator, setEnabled, refreshNow, observeConnection, clearForDisconnect }), [snapshot, coordinator, setEnabled, refreshNow, observeConnection, clearForDisconnect]);

  return <GmailAssistantContext.Provider value={value}>{children}</GmailAssistantContext.Provider>;
}
