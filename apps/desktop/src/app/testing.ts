import { DemoLocalModel } from "../local-model/port";
import { DemoProtection } from "../protection/port";
import { DemoAdvisories } from "../advisories/port";
import { vi } from "vitest";
import { createElement, useState } from "react";
import type { ReactNode } from "react";
import type {
  BatchOutcome,
  BatchPlan,
  Capabilities,
  DailyHistory,
  DailyPort,
  ExplainerPort,
  Finding,
  FixPlan,
  FixPort,
  GuidedMemory,
  JournalPage,
  JournalPort,
  LicenseState,
  RuleCatalog,
  RuleId,
  ScanReport,
  SectionKey,
  SystemState,
  SystemStatePort,
  WatchPort,
  WatchState,
} from "@talos/core";
import { DEV_MACHINE, EMPTY_DAILY_HISTORY, EMPTY_GUIDED_MEMORY, EMPTY_WATCH_MEMORY, MACOS_CATALOG, SECTION_KEYS } from "@talos/core";
import type { Adapters } from "../adapters";
import type { BriefStore, StoredBrief } from "../adapters/brief-store";
import type { RemovalPort, RemovalSummary } from "../adapters/removal";
import { DEFAULT_SETTINGS, effectiveExplainer } from "../settings";
import type { AppSettings } from "../settings";
import type { AppContextValue } from "./context";
import type { Gate } from "./gate";
import type { ScanState } from "../scan/machine";
import { lastReport } from "../scan/machine";
import { buildGate } from "./gate";
import type { ScanController, ScanDeps } from "../scan/useScan";
import { AppContext } from "./context";
import type { AiConnectController } from "../scan/ai-connect";
import { AiConnectContext, INERT_CONNECT } from "../scan/ai-connect";
import { NotOfferedConnect } from "../adapters/ai-connect";
import type { WatchController } from "../watch/watch-controller";
import { INERT_WATCH } from "../watch/watch-controller";

/** Test doubles for everything the screens touch. Nothing here reaches Tauri. */

export const noExplainer: ExplainerPort = {
  id: "none",
  availability: async () => "off",
  explain: async () => ({ ok: false, reason: "not_configured" }),
  prioritise: async () => ({ ok: false, reason: "not_configured" }),
  ask: async () => ({ ok: false, reason: "not_configured" }),
  chat: async () => ({ ok: false, reason: "not_configured" }),
  checkup: async () => ({ ok: false, reason: "not_configured" }),
};

/** An in-memory last-brief.json whose every method is a vi.fn; `stored` is what load() answers. */
export function fakeBriefStore(stored: StoredBrief | null = null): BriefStore & { stored: StoredBrief | null } {
  const store = {
    stored,
    load: vi.fn(async () => store.stored),
    save: vi.fn(async (brief: StoredBrief) => {
      store.stored = brief;
    }),
    clear: vi.fn(async () => {
      store.stored = null;
    }),
  };
  return store;
}

/** The brief side of ScanDeps: no file, AI off, no provider, so no brief is ever requested unless a test says so. */
export function fakeBriefDeps(overrides: Partial<Pick<ScanDeps, "briefs" | "ai" | "provider">> = {}): Pick<ScanDeps, "briefs" | "ai" | "provider"> {
  return {
    briefs: fakeBriefStore(),
    ai: { availability: "off", probe: vi.fn(async () => "off" as const), report: vi.fn() },
    provider: () => null,
    ...overrides,
  };
}

/** collect returns `state`; collectSection reads from `sectionSource` so a recheck can observe a change. */
export function fakeSystemState(
  state: SystemState = DEV_MACHINE,
  overrides: Partial<SystemStatePort> = {},
  sectionSource: SystemState = state,
): SystemStatePort {
  // The implementation preserves the key/result relationship. Mock types flatten
  // generic functions to a union, so restore the port signature at this boundary.
  const collectSection = vi.fn(async (key: SectionKey) => sectionSource.sections[key]) as SystemStatePort["collectSection"];
  return {
    collect: vi.fn(async () => state),
    collectSection,
    capabilities: vi.fn(async (): Promise<Capabilities> => ({ fullDiskAccess: false, automation: "granted", bundled: true })),
    ...overrides,
  };
}

export function fakeAdapters(overrides: Partial<Adapters> = {}, state: SystemState = DEV_MACHINE): Adapters {
  return {
    advisories: new DemoAdvisories(),
    protection: new DemoProtection("missing"),
    localModel: new DemoLocalModel(),
    systemState: fakeSystemState(state),
    license: {
      current: vi.fn(async (): Promise<LicenseState> => ({ status: "none" })),
      install: vi.fn(async (): Promise<LicenseState> => ({ status: "invalid", reason: "format" })),
      remove: vi.fn(async () => undefined),
    },
    secrets: {
      get: vi.fn(async () => null),
      set: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
    },
    reports: {
      saveLast: vi.fn(async () => undefined),
      loadLast: vi.fn(async (): Promise<ScanReport | null> => null),
    },
    fixes: fakeFixPort(),
    openSettingsPane: vi.fn(async () => undefined),
    restart: vi.fn(async () => undefined),
    createExplainer: vi.fn(async () => noExplainer),
    aiConnect: new NotOfferedConnect(),
    watch: fakeWatchPort(),
    daily: fakeDailyPort(),
    writeUp: { save: vi.fn(async () => "saved" as const) },
    briefs: fakeBriefStore(),
    journal: fakeJournalPort(),
    removal: fakeRemovalPort(),
    ...overrides,
  };
}

/** A removal that answers a full summary; every method is a vi.fn. */
export function fakeRemovalPort(overrides: Partial<RemovalPort> = {}): RemovalPort {
  return {
    remove: vi.fn(async (): Promise<RemovalSummary> => ({ removed: ["login_item", "keychain", "app_data", "webview_data"], failed: [], kept: null, keptFiles: 0 })),
    quit: vi.fn(async () => undefined),
    ...overrides,
  };
}

/* JOURNAL region: an empty journal whose every method is a vi.fn; the export answers saved with no bytes. */
export function fakeJournalPort(overrides: Partial<JournalPort> = {}): JournalPort {
  return {
    append: vi.fn(async () => undefined),
    read: vi.fn(async (): Promise<JournalPage> => ({ entries: [], lines: 0, bytes: 0 })),
    export: vi.fn(async () => ({ outcome: "saved" as const, bytes: 0 })),
    clear: vi.fn(async () => undefined),
    ...overrides,
  };
}

/* DAILY region: an empty daily history whose every record resolves, so a screen with the card renders without a port. */
export function fakeDailyPort(overrides: Partial<DailyPort> = {}): DailyPort {
  return {
    load: vi.fn(async (): Promise<DailyHistory> => EMPTY_DAILY_HISTORY),
    recordLanding: vi.fn(async () => undefined),
    recordScore: vi.fn(async () => undefined),
    recordFix: vi.fn(async () => undefined),
    clear: vi.fn(async () => undefined),
    ...overrides,
  };
}

/** A calm, enabled, non-first-run watch with nothing to show. */
export function fakeWatchState(overrides: Partial<WatchState> = {}): WatchState {
  return {
    enabled: true,
    licensed: true,
    firstRun: false,
    hiddenLaunch: false,
    rating: "calm",
    since: "2026-10-15T09:00:00.000Z",
    lastCheckAt: "2026-10-15T10:00:00.000Z",
    checking: false,
    cycleIndex: 4,
    everyMinutes: 60,
    notify: true,
    pausedUntil: null,
    closeWatchUntil: null,
    unavailable: [],
    gated: [],
    items: [],
    nextCheckAt: null,
    lastChangeAt: null,
    ai: { enabled: true, provider: null },
    judge: null,
    recentCount: 0,
    rulesSince: null,
    report: null,
    next: null,
    ...overrides,
  };
}

/** A watch port whose status() answers `state`; every listener is a no-op and every setter resolves. */
export function fakeWatchPort(overrides: Partial<WatchPort> = {}, state: WatchState = fakeWatchState()): WatchPort {
  return {
    status: vi.fn(async () => state),
    checkNow: vi.fn(async () => undefined),
    pause: vi.fn(async () => undefined),
    setEnabled: vi.fn(async () => undefined),
    setInterval: vi.fn(async () => undefined),
    setNotify: vi.fn(async () => undefined),
    requestNotifyPermission: vi.fn(async () => undefined),
    setProfile: vi.fn(async () => undefined),
    acknowledge: vi.fn(async () => undefined),
    answerGate: vi.fn(async () => undefined),
    snooze: vi.fn(async () => undefined),
    context: vi.fn(async () => {
      throw "command_failed";
    }),
    details: vi.fn(async () => ({ items: [], wifiAvailable: true })),
    openMain: vi.fn(async () => undefined),
    openSource: vi.fn(async () => undefined),
    actionPreview: vi.fn(async () => {
      throw "not_in_catalog";
    }),
    actionApply: vi.fn(async () => ({ ok: true as const })),
    movedAside: vi.fn(async () => []),
    onState: vi.fn(() => () => undefined),
    onNotified: vi.fn(() => () => undefined),
    onOpen: vi.fn(() => () => undefined),
    onShown: vi.fn(() => () => undefined),
    investigate: vi.fn(async () => ({ roundId: "r", queued: true, reason: null })),
    closeWatch: vi.fn(async () => undefined),
    onActivity: vi.fn(() => () => undefined),
    ...overrides,
  };
}

/** INERT_WATCH with every method a vi.fn, so a test can assert what a screen called. */
export function fakeWatchController(overrides: Partial<WatchController> = {}): WatchController {
  return {
    ...INERT_WATCH,
    memory: EMPTY_WATCH_MEMORY,
    saveMemory: vi.fn(),
    checkNow: vi.fn(),
    pause: vi.fn(),
    setEnabled: vi.fn(async () => undefined),
    setInterval: vi.fn(async () => undefined),
    setNotify: vi.fn(async () => undefined),
    requestNotifyPermission: vi.fn(async () => undefined),
    acknowledge: vi.fn(async () => undefined),
    answerGate: vi.fn(async () => undefined),
    notNow: vi.fn(async () => undefined),
    openSource: vi.fn(),
    markFishyRan: vi.fn(),
    ...overrides,
  };
}

/** INERT_CONNECT with every method a vi.fn, so a test can assert what a screen called. */
export function fakeConnectController(overrides: Partial<AiConnectController> = {}): AiConnectController {
  return {
    ...INERT_CONNECT,
    ensureOffered: vi.fn(),
    open: vi.fn(),
    start: vi.fn(),
    useThisMac: vi.fn(),
    useLocalAdmin: vi.fn(async () => true),
    useLocalServer: vi.fn(async () => ({ state: "connected" as const, baseUrl: "http://127.0.0.1:11434/v1", model: "qwen3.5:9b" })),
    localServerStatus: vi.fn(async () => null),
    detectLocalServers: vi.fn(async () => []),
    cancel: vi.fn(),
    tryAgain: vi.fn(),
    chooseAnother: vi.fn(),
    notNow: vi.fn(),
    signInAgain: vi.fn(),
    disconnect: vi.fn(async () => true),
    consumeResume: vi.fn(() => false),
    ...overrides,
  };
}

export function fakeScanController(scan: ScanState): ScanController {
  return {
    scan,
    notice: null,
    dismissNotice: vi.fn(),
    dismissFailure: vi.fn(),
    loadLast: vi.fn(async () => undefined),
    start: vi.fn(async () => undefined),
    cancel: vi.fn(),
    recheck: vi.fn(async () => undefined),
    explain: vi.fn(async () => undefined),
    prioritise: vi.fn(async () => undefined),
    stopExplain: vi.fn(),
    dequeueExplain: vi.fn(),
    revealRow: vi.fn(),
    markPreparing: vi.fn(),
    present: vi.fn(async () => undefined),
    previewFix: vi.fn(async () => undefined),
    applyFix: vi.fn(async () => undefined),
    previewBatch: vi.fn(async () => undefined),
    applyBatch: vi.fn(async () => undefined),
    cancelFix: vi.fn(),
    dismissFix: vi.fn(),
    startWatch: vi.fn(),
    stopWatch: vi.fn(),
    reveal: vi.fn(async () => undefined),
    loadBriefs: vi.fn(async () => undefined),
    brief: vi.fn(async () => undefined),
    withPersonRequest: vi.fn((run) => run()),
    withBackgroundRequest: vi.fn(async () => null),
    clearBriefs: vi.fn(async () => undefined),
  };
}

export function fakeContextValue(input: {
  adapters: Adapters;
  license: LicenseState;
  gate: Gate;
  scanState: ScanState | { kind: "idle"; report: null; last: ScanReport | null };
  settings?: AppSettings;
  catalog?: RuleCatalog;
  guidedMemory?: GuidedMemory;
}): AppContextValue {
  const scanState: ScanState =
    input.scanState.kind === "idle" ? { kind: "idle", last: input.scanState.last } : input.scanState;
  const settings = input.settings ?? { ...DEFAULT_SETTINGS, onboarded: true };
  return {
    adapters: input.adapters,
    catalog: input.catalog ?? MACOS_CATALOG,
    settings,
    storedExplainer: settings.explainer,
    updateExplainer: vi.fn(),
    updateSettings: vi.fn(),
    license: input.license,
    setLicense: vi.fn(),
    gate: input.gate,
    scan: fakeScanController(scanState),
    router: { route: { name: "overview" }, lastMove: "navigate", canGoBack: false, previous: null, navigate: vi.fn(), back: vi.fn(), replace: vi.fn(), root: vi.fn() },
    aiUsable: false,
    ai: { availability: null, until: null, probe: vi.fn(async () => "off" as const), reprobe: vi.fn(() => () => undefined), report: vi.fn() },
    capabilities: null,
    refreshCapabilities: vi.fn(async () => null),
    guidedMemory: input.guidedMemory ?? EMPTY_GUIDED_MEMORY,
    acceptRule: vi.fn(),
    unacceptRule: vi.fn(),
  };
}

/**
 * A provider whose licence and settings are real React state, so a screen re-renders after writing through the context.
 * connect wraps the tree in AiConnectContext.Provider; without it the inert default applies.
 */
export function StatefulProvider({ value, connect, children }: { value: AppContextValue; connect?: AiConnectController; children?: ReactNode }) {
  const [license, setLicense] = useState<LicenseState>(value.license);
  const [settings, setSettings] = useState<AppSettings>(value.settings);
  // A licence written through the context rebuilds the gate, as App does; until then the test's own gate stands.
  const gate = license === value.license ? value.gate : buildGate(lastReport(value.scan.scan), license);
  // As App does: the context's explainer is the one the licence allows; the stored one is kept beside it (DESIGN-TIERS 2.7).
  const effective = effectiveExplainer(settings.explainer, gate.licensed);
  const live: AppContextValue = {
    ...value,
    license,
    setLicense,
    gate,
    settings: effective === settings.explainer ? settings : { ...settings, explainer: effective },
    storedExplainer: settings.explainer,
    updateExplainer: (patch) => setSettings((prev) => ({ ...prev, explainer: { ...prev.explainer, ...patch } })),
    updateSettings: (patch) => setSettings((prev) => ({ ...prev, ...patch })),
  };
  const tree = createElement(AppContext.Provider, { value: live }, children);
  return connect === undefined ? tree : createElement(AiConnectContext.Provider, { value: connect }, tree);
}

/** A small hand-built report so screen tests do not depend on the engine. */
export function fakeFinding(overrides: Partial<Finding> & Pick<Finding, "ruleId" | "status">): Finding {
  return {
    title: `Check ${overrides.ruleId}`,
    headline: overrides.status === "unknown" ? `Couldn't check ${overrides.ruleId}` : `Fix ${overrides.ruleId}`,
    guided: { headline: "Fix this", why: "It matters.", verb: "Fix it for me", done: "Done. Fixed.", where: null },
    severity: "high",
    category: "network",
    cis: null,
    requires: ["firewall"],
    evidence: [],
    unknownReason: null,
    points: overrides.status === "fail" ? 8 : 0,
    explanation: "Authored explanation.",
    fix: {
      summary: "Turn it on.",
      settingsPath: ["System Settings", "Network", "Firewall"],
      settingsPane: "firewall",
      commands: [],
      steps: ["Open the pane.", "Switch it on."],
      verify: "The toggle reads On.",
      effort: "two_minutes",
      sideEffects: "none",
      apply: {
        kind: "in_app",
        choice: "none",
        passphrase: false,
        recheck: ["firewall"],
        confirmTitle: "Turn the firewall on?",
        confirmVerb: "Turn on",
        confirmNote: null,
        reversible: "You can switch it off again in System Settings > Network > Firewall.",
      },
    },
    ...overrides,
  };
}

export function fakeReport(findings: readonly Finding[], passes: readonly RuleId[] = []): ScanReport {
  const sections = {} as Record<SectionKey, { status: "ok" }>;
  for (const key of SECTION_KEYS) sections[key] = { status: "ok" };
  const counts = { pass: passes.length, fail: 0, review: 0, unknown: 0, not_applicable: 0 };
  for (const f of findings) counts[f.status] += 1;
  const deducted = findings.reduce((sum, f) => sum + f.points, 0);
  const value = Math.max(0, 100 - deducted);
  return {
    schemaVersion: 1,
    reportId: "fake",
    scannedAt: "2026-10-15T10:00:00.000Z",
    collectedAt: DEV_MACHINE.collectedAt,
    coreVersion: "0.1.0",
    catalogVersion: "0.2.0",
    cisEdition: "test edition",
    platform: DEV_MACHINE.host,
    sections,
    score: {
      value,
      grade: value >= 90 ? "good" : value >= 70 ? "fair" : value >= 40 ? "poor" : "at_risk",
      deducted,
      cappedByCritical: false,
      complete: counts.unknown === 0,
      counts,
    },
    results: [
      ...passes.map((ruleId) => ({ ruleId, status: "pass" as const, evidence: [], unknownReason: null, points: 0 })),
      ...findings.map((f) => ({ ruleId: f.ruleId, status: f.status, evidence: f.evidence, unknownReason: f.unknownReason, points: f.points })),
    ],
    findings,
  };
}

export function fakePlan(overrides: Partial<FixPlan> = {}): FixPlan {
  return {
    planId: "plan-1",
    ruleId: "TL-MAC-032",
    lines: [{ text: "/usr/bin/defaults write com.apple.sharingd DiscoverableMode -string Off", privilege: "user" }],
    needsPassphrase: false,
    recheck: ["remoteAccess"],
    reversible: "You can pick Contacts Only again in the same pane.",
    previous: null,
    expiresAt: "2026-10-15T10:05:00.000Z",
    ...overrides,
  };
}

/** A batch over the screen lock and AirDrop, both run as the person. */
export function fakeBatchPlan(overrides: Partial<BatchPlan> = {}): BatchPlan {
  return {
    planId: "batch-1",
    items: [
      { ruleId: "TL-MAC-013", lines: [{ text: "/usr/bin/defaults -currentHost write com.apple.screensaver idleTime -int 1200", privilege: "user" }], recheck: ["screenLock"], previous: null },
      { ruleId: "TL-MAC-032", lines: [{ text: "/usr/bin/defaults write com.apple.sharingd DiscoverableMode -string Off", privilege: "user" }], recheck: ["remoteAccess"], previous: null },
    ],
    excluded: [],
    recheck: ["screenLock", "remoteAccess"],
    expiresAt: "2026-10-15T10:05:00.000Z",
    ...overrides,
  };
}

/** A fix port whose preview returns `plan` and whose apply succeeds at once. */
export function fakeFixPort(plan: FixPlan = fakePlan(), overrides: Partial<FixPort> = {}): FixPort {
  return {
    preview: vi.fn(async () => plan),
    apply: vi.fn(async () => ({ ok: true as const })),
    previewBatch: vi.fn(async () => fakeBatchPlan()),
    applyBatch: vi.fn(async (): Promise<BatchOutcome> => ({ ok: true, items: [], error: null })),
    reveal: vi.fn(async () => undefined),
    openBuyPage: vi.fn(async () => undefined),
    ...overrides,
  };
}
