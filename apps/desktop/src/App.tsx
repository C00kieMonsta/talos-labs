import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { AiAvailability, Capabilities, GuidedMemory, LicenseState, RuleId, ScanReport, WatchAi, WatchMemory, WatchNext, WatchOpenScreen } from "@talos/core";
import { EMPTY_GUIDED_MEMORY, acceptRules, nextAction, unacceptRule } from "@talos/core";
import { AppContext, useApp } from "./app/context";
import type { AppContextValue } from "./app/context";
import { adapters, buildContext, catalog, loadSettings, runEngine, saveSettings } from "./app/container";
import { TauriTrayTaskAdapter } from "./adapters/tauri-tray-task";
import type { LaunchLicence } from "./app/launch-licence";
import { buildGate } from "./app/gate";
import { ICONS } from "./app/icons";
import { parseWatchDemoQuery } from "./app/demo-boot";
import { HOME, PROTECTION, openWorkspace, routeKey, useRouter } from "./app/router";
import type { Route, RouteMove } from "./app/router";
import { BACK_LABELS, SCAN_ERROR_LABELS, formatDateTime } from "./app/labels";
import { useScan } from "./scan/useScan";
import type { ScanDeps } from "./scan/useScan";
import { useAiAvailability, REPROBE_SETTINGS_MS, limitReprobeMs } from "./scan/useAiAvailability";
import type { AiController } from "./scan/useAiAvailability";
import { useDailyBrief } from "./daily/useDailyBrief";
import { ChatDraftContext, bumpWatchCard } from "./chat/draft";
import type { ChatDraft, ChatDraftSlot } from "./chat/draft";
import { chatProcessOff } from "./chat/useChat";
import { ChatLiveProvider } from "./chat/ChatLive";
import { AiConnectContext, CONNECT_POLL_MS, canChangeAi, useConnect } from "./scan/ai-connect";
import { useAiConnect } from "./scan/useAiConnect";
import { usePermissionFlow, type PermissionKind } from "./scan/useCapabilityPoll";
import { readContinue } from "./guided/continue";
import type { ContinuePayload } from "./guided/continue";
import { loadGuidedMemory, saveGuidedMemory } from "./guided/memory";
import { withJournalMemory } from "./journal/record";
import { invalidateScope } from "./journal/scope";
import { claimLaunchScan, resetLaunchGuard } from "./guided/timing";
import { useGuided } from "./guided/useGuided";
import type { GuidedController } from "./guided/useGuided";
import { GuidedShell, backLabelFor } from "./guided/GuidedShell";
import { Home } from "./guided/screens/Home";
import { ConnectScreen } from "./guided/ConnectScreen";
import { FishyFlow } from "./guided/FishyFlow";
import { CoverageRoute } from "./guided/screens/CoverageScreen";
import { WeekRoute } from "./daily/WeekScreen";
import { FishyContext } from "./guided/fishy/controller";
import { useFishy } from "./guided/fishy/useFishy";
import { loadWatchMemory, saveWatchMemory } from "./watch/memory";
import { useWatch } from "./watch/useWatch";
import { WatchControllerContext } from "./watch/watch-controller";
import { fixInFlight, lastReport } from "./scan/machine";
import { aiUsable as computeAiUsable, effectiveExplainer } from "./settings";
import type { AppSettings, ExplainerSettings, WatchSettings } from "./settings";
import { Brand } from "./components/Brand";
import { AppNavigation } from "./components/AppNavigation";
import { GmailAssistantProvider } from "./email/GmailAssistantProvider";
import { StatusBadges } from "./workspace/StatusBadges";
import { SoftwareSecurity } from "./advisories/SoftwareSecurity";
import { Icon } from "./components/Icon";
import { GradientDefs } from "./components/GradientDefs";
import { Toolbar } from "./components/Toolbar";
import { ScreenErrorBoundary } from "./components/ScreenErrorBoundary";
import { ProtectionDashboard } from "./protection/ProtectionDashboard";
import { Overview } from "./screens/Overview";
import { Findings } from "./screens/Findings";
import { FindingDetail } from "./screens/FindingDetail";
import { Settings } from "./screens/Settings";
import StorageWorkspace from "./storage/StorageWorkspace";
import PasswordReview from "./passwords/PasswordReview";
import type { ProviderInfo } from "./screens/Settings";

/** True inside the Tauri webview; the browser demo and jsdom have no window API. */
function inTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** The demo's ?ransomNote=1 ticks the fishy flow's checkbox; a build-time choice, never read in the real app. */
function demoRansomNote(): boolean {
  if (import.meta.env.VITE_TALOS_DEMO !== "1" || typeof window === "undefined") return false;
  return parseWatchDemoQuery(new URLSearchParams(window.location.search)).ransomNote;
}

/** What Rust's watch cycle may call: the AI switch and the consumer provider; Developer providers stay in the webview. */
function watchAiFor(settings: AppSettings): WatchAi {
  const { aiEnabled, provider } = settings.explainer;
  const consumer = provider === "apple" || provider === "chatgpt" || provider === "claude_plan" || provider === "local" || provider === "local_admin" || provider === "local_server";
  return { enabled: aiEnabled && consumer, provider: consumer ? provider : null };
}

/** Adds .window-inactive to the shell while the window is in the background, like Finder. */
function useWindowInactive(): boolean {
  const [inactive, setInactive] = useState(false);
  useEffect(() => {
    if (!inTauri()) {
      // The browser demo: DOM focus and blur stand in, so the guide's timers pause the same way.
      const onFocus = () => setInactive(false);
      const onBlur = () => setInactive(true);
      window.addEventListener("focus", onFocus);
      window.addEventListener("blur", onBlur);
      return () => {
        window.removeEventListener("focus", onFocus);
        window.removeEventListener("blur", onBlur);
      };
    }
    let unlisten: (() => void) | null = null;
    let gone = false;
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => getCurrentWindow().onFocusChanged(({ payload }) => setInactive(!payload)))
      .then((off) => {
        if (gone) off();
        else unlisten = off;
      })
      .catch(() => undefined);
    return () => {
      gone = true;
      unlisten?.();
    };
  }, []);
  return inactive;
}

/** The app menu emits menu:navigate for Settings (Cmd+,) and About; About is the last section of Settings. */
function useMenuNavigate(onNavigate: (target: "settings" | "about") => void) {
  const ref = useRef(onNavigate);
  ref.current = onNavigate;
  useEffect(() => {
    if (!inTauri()) return;
    let unlisten: (() => void) | null = null;
    let gone = false;
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<{ route: "settings" | "about" }>("menu:navigate", ({ payload }) => ref.current(payload.route)),
      )
      .then((off) => {
        if (gone) off();
        else unlisten = off;
      })
      .catch(() => undefined);
    return () => {
      gone = true;
      unlisten?.();
    };
  }, []);
}

/**
 * The read-only Developer lines in Settings: asked once per Settings visit in the real build, and only
 * in Developer mode, since `claude_code_info` runs codesign on the install; always null in demo and jsdom.
 */
function useProviderInfo(enabled: boolean): ProviderInfo {
  const [info, setInfo] = useState<ProviderInfo>({ claudeCode: null, chatgptClientId: null });
  useEffect(() => {
    if (!enabled || !inTauri()) return;
    let gone = false;
    void import("@tauri-apps/api/core")
      .then(async ({ invoke }) => {
        const [claudeCode, chatgpt] = await Promise.all([
          invoke<ProviderInfo["claudeCode"]>("claude_code_info", {}).catch(() => null),
          invoke<{ offered: boolean; clientId: string | null }>("chatgpt_info", {}).catch(() => null),
        ]);
        if (!gone) setInfo({ claudeCode, chatgptClientId: chatgpt?.clientId ?? null });
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [enabled]);
  return info;
}

/** The continue note is read once per launch, before the first render; readContinue() clears it, so the kind is only read here. */
let continueNote: ContinuePayload | null | undefined;

export interface AppProps {
  /** main.tsx's read before the first render; absent, App reads the licence after it mounts. */
  readonly launchLicence?: LaunchLicence;
}

export default function App({ launchLicence }: AppProps) {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [license, setLicense] = useState<LicenseState>(launchLicence?.state ?? { status: "none" });
  // True once a licence read has resolved; a rejected or timed-out read never pushes a gate to Rust.
  const [licenseRead, setLicenseRead] = useState(launchLicence?.read === true);
  const launchRead = useRef(launchLicence?.read === true);
  // F4 (DESIGN-TIERS 2.7): every AI surface reads the explainer the licence allows; the stored choice is kept.
  const licensed = license.status === "valid";
  const licensedRef = useRef(licensed);
  licensedRef.current = licensed;
  const effective = useMemo(() => effectiveExplainer(settings.explainer, licensed), [settings.explainer, licensed]);
  const appSettings = useMemo(() => (effective === settings.explainer ? settings : { ...settings, explainer: effective }), [settings, effective]);
  const [memory, setMemory] = useState<GuidedMemory>(() => loadGuidedMemory());
  // Ids only: the model and the watch see which checks were left alone, never why.
  const acceptedIds = useMemo(() => Object.keys(memory.accepted) as RuleId[], [memory]);
  const acceptedRef = useRef<readonly RuleId[]>([]);
  acceptedRef.current = acceptedIds;
  const [watchMemory, setWatchMemory] = useState<WatchMemory>(() => loadWatchMemory());
  if (continueNote === undefined) continueNote = readContinue();
  const protectionEntry = inTauri() || (import.meta.env.VITE_TALOS_DEMO === "1"
    && new URLSearchParams(window.location.search).get("screen") === "protection");
  const router = useRouter(protectionEntry ? PROTECTION : HOME);
  const storageVisited = useRef(false);
  if (router.route.name === "storage") storageVisited.current = true;
  const routerRef = useRef(router);
  routerRef.current = router;
  const inactive = useWindowInactive();
  const reducedMotion = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const updateSettings = useCallback((patch: Partial<Omit<AppSettings, "explainer">>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);
  const updateExplainer = useCallback((patch: Partial<ExplainerSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, explainer: { ...prev.explainer, ...patch } };
      saveSettings(next);
      return next;
    });
  }, []);

  // AI presence region: the brief's gate reads the AI controller through a ref, since that controller is built after the scan.
  const aiRef = useRef<AiController | null>(null);
  const deps = useMemo(
    (): ScanDeps => ({
      adapters,
      engine: runEngine,
      createExplainer: () => adapters.createExplainer(effective),
      toContext: (report: ScanReport) => buildContext(report, settings.profile, acceptedRef.current, licensedRef.current),
      briefs: adapters.briefs,
      ai: {
        get availability() {
          return aiRef.current?.availability ?? null;
        },
        probe: (fresh?: boolean) => aiRef.current?.probe(fresh) ?? Promise.resolve<AiAvailability>("helper_unavailable"),
        report: (detail) => aiRef.current?.report(detail),
      },
      provider: () => (effective.aiEnabled ? effective.provider : null),
    }),
    [effective, settings.profile],
  );
  const scan = useScan(deps);
  const { loadLast, start } = scan;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const scanStateRef = useRef(scan.scan);
  scanStateRef.current = scan.scan;
  // The report loadLast found, kept for the guide's "since last time" diff; the launch scan drops it from the machine.
  const loadedReport = useRef<ScanReport | null>(null);

  // The check on every open (DESIGN-SIMPLE section 1): once per launch and once per showing of a hidden window, never twice within 60 s,
  // and never while a fix, a batch, a recheck or a watcher is in flight (DESIGN-V03 section 4).
  const launchScan = useCallback(() => {
    const current = settingsRef.current;
    if (!current.onboarded) return;
    if (fixInFlight(scanStateRef.current)) return;
    if (!claimLaunchScan()) return;
    void start();
  }, [start]);
  // The launch scan: after loadLast so the previous report is held for the diff. A --watch login launch
  // keeps the window hidden; its scan waits for main:shown instead.
  useEffect(() => {
    const held = adapters.reports.loadLast().then(
      (report) => {
        loadedReport.current = report;
      },
      () => undefined,
    );
    const hidden = adapters.watch.status().then(
      (state) => state.hiddenLaunch,
      () => false,
    );
    void Promise.all([loadLast(), held, hidden]).then(([, , hiddenLaunch]) => {
      if (!hiddenLaunch) launchScan();
    });
  }, [loadLast, launchScan]);
  // The licence is read once per mount: the explainer in use follows it, so a read tied to the launch effect would run again on every change.
  // A licence read before the first render is kept.
  useEffect(() => {
    if (launchRead.current) return;
    void adapters.license
      .current()
      .then((state) => {
        setLicense(state);
        setLicenseRead(true);
      })
      .catch(() => setLicense({ status: "none" }));
  }, []);

  const report = lastReport(scan.scan);
  const gate = useMemo(() => buildGate(report, license), [report, license]);
  const ai = useAiAvailability(deps.createExplainer);
  aiRef.current = ai;
  const aiUsable = computeAiUsable(appSettings, ai.availability);
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const refreshCapabilities = useCallback(async () => {
    try {
      const next = await adapters.systemState.capabilities();
      setCapabilities(next);
      return next;
    } catch {
      return null;
    }
  }, []);
  // The relaunch after a Full Disk Access grant runs the ordinary launch check-up; the capabilities are read once here.
  useEffect(() => {
    void refreshCapabilities();
  }, [refreshCapabilities]);

  // JOURNAL region: one rule_action line per snooze, accept, undo and reminder, diffed against the memory last seen (DESIGN-JOURNAL section 2).
  const saveMemory = useMemo(
    () =>
      withJournalMemory(
        (next: GuidedMemory) => {
          saveGuidedMemory(next);
          setMemory(next);
        },
        adapters.journal,
        loadGuidedMemory(),
      ),
    [],
  );
  const memoryRef = useRef(memory);
  memoryRef.current = memory;
  // A question from the watch window waits here until the chat is on screen (DESIGN-WATCH-WINDOW "Commands"); seq tells a repeat apart.
  const [chatDraft, setChatDraft] = useState<ChatDraft | null>(null);
  const draftSeq = useRef(0);
  const consumeDraft = useCallback((seq: number) => setChatDraft((d) => (d !== null && d.seq === seq ? null : d)), []);
  const draftSlot = useMemo<ChatDraftSlot>(() => ({ draft: chatDraft, consume: consumeDraft }), [chatDraft, consumeDraft]);
  const acceptRule = useCallback((id: RuleId) => saveMemory(acceptRules(memoryRef.current, [id], new Date().toISOString())), [saveMemory]);
  const unaccept = useCallback((id: RuleId) => saveMemory(unacceptRule(memoryRef.current, id)), [saveMemory]);
  // Lives here, not in the Connect screen, so a running sign-in keeps being polled while the person visits other screens.
  const connect = useAiConnect({ port: adapters.aiConnect, router, settings, licensed, updateExplainer, memory, saveMemory, ai, windowFocused: !inactive, reducedMotion });
  const saveWatch = useCallback((next: WatchMemory) => {
    saveWatchMemory(next);
    setWatchMemory(next);
  }, []);
  const updateWatchSettings = useCallback((patch: Partial<WatchSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, watch: { ...prev.watch, ...patch } };
      saveSettings(next);
      return next;
    });
  }, []);
  const guided = useGuided(scan, {
    gate,
    settings: appSettings,
    memory,
    saveMemory,
    capabilitiesNow: capabilities,
    capabilities: () => adapters.systemState.capabilities(),
    openPane: (pane) => adapters.openSettingsPane(pane),
    collectSection: (key) => adapters.systemState.collectSection(key),
    restart: () => adapters.restart(),
    reducedMotion,
    windowFocused: !inactive,
    loadedReport: () => loadedReport.current,
  });
  // The plan's "Do this next" for the watch window's "Up next" row; a paywall step reads as the finding, as the window only opens home.
  const guidedPlan = "plan" in guided.phase ? guided.phase.plan : null;
  const watchNext = useMemo((): WatchNext | null => {
    if (guidedPlan === null || report === null) return null;
    const next = nextAction(guidedPlan, report);
    return next === null ? null : { reportId: report.reportId, ruleId: next.ruleId, kind: next.kind === "unlock" ? "details" : next.kind };
  }, [guidedPlan, report]);
  // The menu bar watch: Rust holds the truth for enabled, interval and notify; this controller mirrors it into settings.
  const watch = useWatch({
    port: adapters.watch,
    settings: settings.watch,
    profile: settings.profile,
    ai: watchAiFor(appSettings),
    licensed: licenseRead ? gate.licensed : null,
    accepted: acceptedIds,
    next: watchNext,
    updateSettings: updateWatchSettings,
    memory: watchMemory,
    saveMemory: saveWatch,
  });
  // The paste that activates the watch is the foreground moment that asks macOS for notification permission, once (DESIGN-WATCH.md section 7).
  const licensedBefore = useRef<boolean | null>(null);
  const watchNotify = settings.watch.enabled && settings.watch.notify;
  const notifyAsked = watchMemory.notifyAskedAt !== null;
  const requestNotify = watch.requestNotifyPermission;
  useEffect(() => {
    if (!licenseRead) return;
    const previous = licensedBefore.current;
    licensedBefore.current = gate.licensed;
    if (previous === false && gate.licensed && watchNotify && !notifyAsked) void requestNotify();
  }, [licenseRead, gate.licensed, watchNotify, notifyAsked, requestNotify]);
  const fishy = useFishy({ watch, adapters, router, settings: appSettings, ransomNote: demoRansomNote() });

  const scanning = scan.scan.kind === "collecting" || scan.scan.kind === "evaluating" || scan.scan.kind === "presenting";
  // Skip the focus on the screen a launch lands on; keyed on the route so a repeated effect run (StrictMode) skips too.
  const launchKey = useRef<string | null | undefined>(undefined);
  if (launchKey.current === undefined) launchKey.current = settings.onboarded && !scanning ? routeKey(router.route) : null;
  useEffect(() => {
    if (!settings.onboarded || scanning) launchKey.current = null;
  }, [settings.onboarded, scanning]);
  // The strip's Stop while the check runs (DESIGN-HOME-V2 section 1); the pressed state clears when the scan ends.
  const [cancelling, setCancelling] = useState(false);
  useEffect(() => {
    if (!scanning) setCancelling(false);
  }, [scanning]);
  const cancelActions = useMemo(
    () => [{ label: cancelling ? "Stopping" : "Stop", icon: ICONS.close, onClick: () => { setCancelling(true); scan.cancel(); }, disabled: cancelling }],
    [cancelling, scan],
  );

  const [pendingAnchor, setPendingAnchor] = useState<string | null>(null);
  useMenuNavigate((target) => {
    router.navigate({ name: "settings" });
    setPendingAnchor(target === "about" ? "about" : null);
  });
  // The tray, a notification tap and the small window's links: the fishy flow opens only when the watch has something to show.
  // Typed structurally so it compiles before and after the watch window's chat and connect screens land (DESIGN-WATCH-WINDOW "Commands").
  const onWatchOpen = useRef<(event: { readonly screen: string; readonly question?: string }) => void>(() => undefined);
  // The home as the only route; a home already alone is left as it is, so nothing re-renders or moves focus.
  const toHomeRoot = () => {
    if (router.route.name !== "home" || router.canGoBack) router.root(HOME);
  };
  onWatchOpen.current = (event) => {
    const { screen } = event;
    if (screen === "protection") {
      router.root(PROTECTION);
    } else if (screen === "settings_watch") {
      openWorkspace(router, "watch");
    } else if (screen === "noticed" && router.route.name !== "fishy" && watch.state?.licensed === true && watch.state.items.length > 0) {
      // A flow already on screen stays: a second entry would land back on the flow after Done.
      fishy.open(router.route, "noticed");
    } else if (screen === "chat") {
      // The question is a draft, never a send; the chat compares it with its own "Why does ... matter?" text.
      if (typeof event.question === "string" && event.question.trim().length > 0) {
        draftSeq.current += 1;
        setChatDraft({ text: event.question.slice(0, 500), seq: draftSeq.current });
      }
      // A root reset, so a notification tap leaves no stale Back on the home.
      toHomeRoot();
    } else if (screen === "connect") {
      if (router.route.name !== "connect") connect.open(HOME);
    } else if (screen === "coverage") {
      if (router.route.name !== "coverage") router.navigate({ name: "coverage", returnTo: router.route });
    } else if (screen === "week") {
      // A detour pushes, so Back returns to where the person was; a second open on the week is a no-op.
      if (router.route.name !== "week") router.navigate({ name: "week", returnTo: router.route });
    } else if (screen === "watch") {
      // CHAT LINES region: a notification tap lands the look card in the home's chat (DESIGN-HOME-V2 section 3).
      bumpWatchCard();
      toHomeRoot();
    } else if (screen === "home") {
      toHomeRoot();
    }
  };
  useEffect(() => adapters.watch.onOpen((event) => onWatchOpen.current(event)), []);
  // Tray tasks are pulled only after the listener is installed. Native keeps one latest task
  // until this consumer takes it, so a cold hidden-window open cannot lose its destination.
  useEffect(() => new TauriTrayTaskAdapter().onTask((task) => {
    const router = routerRef.current;
    if (typeof task === "string") {
      openWorkspace(router, task === "search_security_history" ? "history" : "email");
    } else if (task.kind === "review_files") {
      router.root({ name: "protection", view: "files", ...(task.incidentId === null ? {} : { incidentId: task.incidentId }) });
    } else {
      router.root({ name: "protection", view: "activity", signalId: task.signalId });
    }
  }), []);
  // With the watch on, closing the window hides it, so a reopen is a show, not a relaunch: the launch scan
  // runs here. Not for noticed or settings_watch, which land the person on another screen.
  const onMainShown = useRef<(screen: WatchOpenScreen) => void>(() => undefined);
  // A chat or watch open from the menu bar window counts as home: the held question or card waits on the check-up.
  onMainShown.current = (screen) => {
    if (screen === "home" || screen === "chat" || screen === "watch") launchScan();
  };
  useEffect(() => adapters.watch.onShown(({ screen }) => onMainShown.current(screen)), []);
  // The switch going off, or another provider chosen, ends the old provider's resident chat process (ExplainerPort.off) wherever the person is; Disconnect does the same below.
  const explainerSettings = effective;
  const lastExplainer = useRef(explainerSettings);
  const { clearBriefs } = scan;
  useEffect(() => {
    const last = lastExplainer.current;
    lastExplainer.current = explainerSettings;
    if (last.aiEnabled && (!explainerSettings.aiEnabled || last.provider !== explainerSettings.provider)) {
      // Stop passive annotations before ending or replacing their provider process.
      void clearBriefs().then(() => {
        chatProcessOff(adapters, last);
        void adapters.briefs.clear().catch(() => undefined);
      });
    }
  }, [explainerSettings, clearBriefs]);
  // AI presence region: the day's paragraph, queued behind the plan brief (DESIGN-DAILY section 4).
  useDailyBrief({ scan, adapters, settings: appSettings, memory, licensed: gate.licensed });
  useEffect(() => {
    if (pendingAnchor === null || router.route.name !== "settings") return;
    document.getElementById(`${pendingAnchor}-heading`)?.scrollIntoView({ block: "start" });
    setPendingAnchor(null);
  }, [pendingAnchor, router.route.name]);

  const value: AppContextValue = useMemo(
    () => ({ adapters, catalog, settings: appSettings, storedExplainer: settings.explainer, updateExplainer, updateSettings, license, setLicense, gate, scan, router, aiUsable, ai, capabilities, refreshCapabilities, guidedMemory: memory, acceptRule, unacceptRule: unaccept }),
    [appSettings, settings.explainer, updateExplainer, updateSettings, license, gate, scan, router, aiUsable, ai, capabilities, refreshCapabilities, memory, acceptRule, unaccept],
  );

  // The first run's one button: onboarded is saved, then the check starts (DESIGN-SIMPLE section 1).
  const onStart = () => {
    updateSettings({ onboarded: true });
    guided.start();
  };

  // The gear: once onboarded, outside a scan, never on Settings, Connect or the fishy flow (DESIGN-SIMPLE section 1).
  const gear = settings.onboarded && !scanning && !["settings", "connect", "fishy"].includes(router.route.name);

  // CHAT region: one provider stack for every route, down to the live chat, so React keeps the chat mounted across route changes.
  // The outer boundary catches the chat itself; a route change resets it after a failure.
  const stack = (body: ReactNode) => (
    <AiConnectContext.Provider value={connect}>
    <AppContext.Provider value={value}>
    <GmailAssistantProvider>
    <WatchControllerContext.Provider value={watch}>
    <FishyContext.Provider value={fishy}>
    <ChatDraftContext.Provider value={draftSlot}>
    <ScreenErrorBoundary resetKey={`chat-live:${routeKey(router.route)}`} onRescan={() => guided.start()} onSettings={() => router.navigate({ name: "settings" })}>
    <ChatLiveProvider guided={guided}>
      <GradientDefs />
      {body}
      <div key="storage" className={inactive ? "shell shell-storage window-inactive" : "shell shell-storage"} hidden={router.route.name !== "storage"}>
        {router.route.name === "storage" && <ExpertTitlebar gear={gear} />}
        {storageVisited.current && <StorageWorkspace active={router.route.name === "storage"} />}
      </div>
    </ChatLiveProvider>
    </ScreenErrorBoundary>
    </ChatDraftContext.Provider>
    </FishyContext.Provider>
    </WatchControllerContext.Provider>
    </GmailAssistantProvider>
    </AppContext.Provider>
    </AiConnectContext.Provider>
  );

  // Keep storage state mounted across navigation so reviewed findings and receipts survive.
  if (router.route.name === "storage") return stack(null);

  // The one home (DESIGN-SIMPLE section 1): the guided shell, bare of sidebar, with Cancel while the check runs and the gear otherwise.
  if (router.route.name === "home") {
    return stack(
      <GuidedShell home inactive={inactive} actions={scanning ? cancelActions : []} gear={gear}>
        <ScreenErrorBoundary resetKey={`home:${guided.phase.kind}`} onRescan={() => guided.start()} onSettings={() => router.navigate({ name: "settings" })}>
          <Home controller={guided} onStart={onStart} />
        </ScreenErrorBoundary>
      </GuidedShell>,
    );
  }

  if (router.route.name === "connect") {
    return stack(
      <GuidedShell inactive={inactive} gear={gear}>
        <ScreenErrorBoundary resetKey="connect" onRescan={() => guided.start()} onSettings={() => router.navigate({ name: "settings" })}>
          <ConnectScreen />
        </ScreenErrorBoundary>
      </GuidedShell>,
    );
  }

  if (router.route.name === "fishy") {
    return stack(
      <GuidedShell inactive={inactive} gear={gear}>
        <ScreenErrorBoundary resetKey="fishy" onRescan={() => guided.start()} onSettings={() => router.navigate({ name: "settings" })}>
          <FishyFlow />
        </ScreenErrorBoundary>
      </GuidedShell>,
    );
  }

  // "What I watch": CoverageRoute draws its own shell and strip (DESIGN-THREATS-V2 section 4).
  if (router.route.name === "coverage") {
    return stack(
      <ScreenErrorBoundary resetKey="coverage" onRescan={() => guided.start()} onSettings={() => router.navigate({ name: "settings" })}>
        <CoverageRoute gear={gear} />
      </ScreenErrorBoundary>,
    );
  }

  // DAILY region: "Your week" draws its own shell and strip, as the coverage screen does (DESIGN-DAILY section 3).
  if (router.route.name === "week") {
    return stack(
      <ScreenErrorBoundary resetKey="week" onRescan={() => guided.start()} onSettings={() => router.navigate({ name: "settings" })}>
        <WeekRoute />
      </ScreenErrorBoundary>,
    );
  }

  return stack(
    <div className={["shell shell-expert", router.route.name === "protection" && "shell-protection", inactive && "window-inactive"].filter(Boolean).join(" ")}>
      <ExpertTitlebar gear={gear} />
      <div className="shell-body">
        <div className="content">
          <ScreenErrorBoundary
            resetKey={routeKey(router.route)}
            onRescan={() => void scan.start()}
            onSettings={() => router.navigate({ name: "settings" })}
          >
            <Screen launchKey={launchKey} guided={guided} onResetMemory={() => { saveMemory(EMPTY_GUIDED_MEMORY); void adapters.daily.clear().catch(() => undefined); void scan.clearBriefs().then(() => adapters.briefs.clear()).catch(() => undefined); void adapters.journal.clear().then(invalidateScope).catch(() => undefined); }} />
          </ScreenErrorBoundary>
        </div>
      </div>
    </div>,
  );
}

/** The 52 px strip across the expert shell: the brand after the traffic lights, Back when a route sits under this one, then the gear at the right. */
function ExpertTitlebar(_props: { gear: boolean }) {
  const { router } = useApp();
  const previous = router.previous;
  const protectionReview = router.route.name === "protection" && router.route.view !== undefined;
  return (
    <header className="titlebar title-strip" data-tauri-drag-region="true">
      <Brand />
      {router.route.name !== "protection" && <StatusBadges />}<AppNavigation />
      {!protectionReview && router.canGoBack && previous !== null && (
        <button type="button" className="toolbar-back" aria-label={`Back to ${backLabelFor(previous)}`} onClick={() => router.back()}>
          <Icon icon={ICONS.chevronLeft} />
          <span>{backLabelFor(previous)}</span>
        </button>
      )}

    </header>
  );
}

function Banners() {
  const { scan } = useApp();
  return (
    <>
      {scan.scan.kind === "failed" && (
        <div className="banner" role="status">
          {SCAN_ERROR_LABELS[scan.scan.error]}{" "}
          <button type="button" className="link-button" onClick={() => void scan.start()}>
            Try again
          </button>{" "}
          <button type="button" className="link-button" onClick={scan.dismissFailure} aria-label="Dismiss this message">
            Dismiss
          </button>
        </div>
      )}
      {scan.notice !== null && (
        <div className="banner" role="status">
          {scan.notice}{" "}
          <button type="button" className="link-button" onClick={scan.dismissNotice} aria-label="Dismiss notice">
            Dismiss
          </button>
        </div>
      )}
    </>
  );
}

/** Toolbar contents per route. A finding owns its h1 and its Back is the strip's, so it gets no page head; a check is started from the home only. */
function RouteToolbar({ route }: { route: Route }) {
  const { scan } = useApp();
  const report = lastReport(scan.scan);
  switch (route.name) {
    case "protection":
    case "passwords":
      return null;
    case "storage":
      return null;
    case "home":
      return null;
    case "overview":
      return <Toolbar title={BACK_LABELS.overview} subtitle={report === null ? undefined : `Last check-up ${formatDateTime(report.scannedAt)}`} />;
    case "findings":
      return (
        <Toolbar title="All checks">
          <div id="toolbar-slot" className="toolbar-slot" />
        </Toolbar>
      );
    case "finding":
      return null;
    case "settings":
      return <Toolbar title="Settings" />;
    case "software":
      return <Toolbar title="Software" subtitle="Updates and security alerts" />;
    case "connect":
      return null;
    case "fishy":
      return null;
    case "coverage":
      return null;
    case "week":
      return null;
  }
}

function Screen({ launchKey, guided, onResetMemory }: { launchKey: { current: string | null | undefined }; guided: GuidedController; onResetMemory(): void }) {
  const { route, lastMove } = useApp().router;
  const host = useRef<HTMLElement>(null);
  const key = routeKey(route);
  // Read inside the effect without re-running it on every render.
  const moveRef = useRef<{ route: Route; lastMove: RouteMove }>({ route, lastMove });
  moveRef.current = { route, lastMove };
  const previous = useRef<Route>(route);

  // Focus the new screen's heading, or on Back from a finding the card it was opened from if it is still shown.
  useEffect(() => {
    const from = previous.current;
    previous.current = moveRef.current.route;
    if (key === launchKey.current) return;
    launchKey.current = null;
    if (moveRef.current.lastMove === "back" && from.name === "finding") {
      const card = host.current?.querySelector(`[data-rule-id="${from.ruleId}"]`);
      if (card instanceof HTMLElement) {
        const link = card.querySelector("a.finding-card-title");
        (link instanceof HTMLElement ? link : card).focus();
        return;
      }
    }
    const heading = host.current?.querySelector("h1");
    if (heading === null || heading === undefined) return;
    heading.tabIndex = -1;
    heading.focus();
  }, [key, launchKey]);

  // The host is the main landmark, so the page head and banners sit inside it with the screen body.
  return (
    <main ref={host} className="screen-host">
      <RouteToolbar route={route} />
      <Banners />
      {screenFor(route, guided, onResetMemory)}
    </main>
  );
}

/** Settings with the live AI and permission state. */
function SettingsRoute({ guided, onResetMemory }: { guided: GuidedController; onResetMemory(): void }) {
  const { adapters: ports, ai, capabilities, refreshCapabilities, scan, settings } = useApp();
  const fullDiskAccessFlow = usePermissionFlow("full_disk_access", "not_granted", {
    capabilities: async () => {
      const next = await refreshCapabilities();
      if (next === null) throw new Error("Capabilities unavailable");
      return next;
    },
    openPane: (kind) => ports.openSettingsPane(kind),
    recheck: (sections) => scan.recheck(sections),
    collectSection: (key) => ports.systemState.collectSection(key),
    restart: () => ports.restart(),
  });
  useEffect(() => {
    void refreshCapabilities();
    const onFocus = () => void refreshCapabilities();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshCapabilities]);
  const connect = useConnect();
  const providerInfo = useProviderInfo(settings.developer.enabled);
  const { probe, reprobe, availability, until } = ai;
  const { ensureOffered } = connect;
  // Settings is an AI surface: it asks which rows can be offered, so "Change" knows whether a Connect screen has a row.
  // With AI off nothing is asked, so the helper is never started from here.
  const aiEnabled = settings.explainer.aiEnabled;
  useEffect(() => {
    if (aiEnabled) ensureOffered();
  }, [aiEnabled, ensureOffered]);
  useEffect(() => {
    if (availability === null) void probe();
  }, [probe, availability]);
  // The "Connecting" and "Limit reached" pills refresh on the same schedules as the cards.
  useEffect(() => {
    if (availability !== "connecting") return;
    return reprobe(CONNECT_POLL_MS);
  }, [availability, reprobe]);
  useEffect(() => {
    if (availability !== "limit_reached") return;
    const timer = setTimeout(() => void probe(true), limitReprobeMs(until));
    return () => clearTimeout(timer);
  }, [availability, until, probe]);
  const onAiAction = (state: AiAvailability) => {
    if (state === "apple_intelligence_not_enabled") {
      void ports.openSettingsPane("apple_intelligence");
      ai.reprobe(REPROBE_SETTINGS_MS);
    } else void ai.probe(true);
  };
  const onPermission = (kind: PermissionKind, status: string) => {
    if (kind === "full_disk_access") {
      fullDiskAccessFlow.open();
      return;
    }
    if (kind === "automation" && status === "not_determined") {
      void ports.systemState.collectSection("loginItems").finally(() => void refreshCapabilities());
      return;
    }
    void ports.openSettingsPane(kind);
    void scan.recheck([]);
  };
  return (
    <Settings
      aiAvailability={availability}
      onAiAction={onAiAction}
      capabilities={capabilities}
      onPermission={onPermission}
      fullDiskAccessFlow={fullDiskAccessFlow}
      onBuy={() => void ports.fixes.openBuyPage()}
      guided={{ controller: guided, onResetMemory, onSkipCooldown: resetLaunchGuard }}
      onChangeAi={() => connect.open({ name: "settings" })}
      // With nothing to connect and On this Mac hidden the Connect screen has no row, so Change is not offered.
      // Unlicensed, the locked rows with their note and Unlock are a row to show (DESIGN-TIERS 1.7).
      canChangeAi={canChangeAi(connect)}
      // The chat stays the home with or without an AI (DESIGN-SIMPLE section 1); Disconnect ends the provider's process and the readings.
      onDisconnect={async () => {
        const cleared = await connect.disconnect();
        if (cleared) {
          // Let a passive annotation observe cancellation before removing its saved slot/provider.
          await scan.clearBriefs();
          chatProcessOff(ports, settings.explainer);
          void ports.briefs.clear().catch(() => undefined);
        }
        return cleared;
      }}
      providerInfo={providerInfo}
    />
  );
}

function screenFor(route: Route, guided: GuidedController, onResetMemory: () => void) {
  switch (route.name) {
    case "protection":
      return <ProtectionDashboard key={routeKey(route)} route={route} />;
    case "passwords":
      return <PasswordReview />;
    case "storage":
      return null;
    case "home":
      return null;
    case "overview":
      return <Overview />;
    case "findings":
      return <Findings />;
    case "finding":
      return <FindingDetail ruleId={route.ruleId} />;
    case "settings":
      return <SettingsRoute guided={guided} onResetMemory={onResetMemory} />;
    case "software":
      return <div className="screen software-screen"><SoftwareSecurity /></div>;
    case "connect":
      return null;
    case "fishy":
      return null;
    case "coverage":
      return null;
    case "week":
      return null;
  }
}
