import { NativeLocalModel, type LocalModelPort } from "../local-model/port";
import { NativeProtection } from "../protection/port";
import { NativeAdvisories, type AdvisoryPort } from "../advisories/port";
import type { ProtectionPort } from "../protection/port";
import type {
  DailyPort,
  ExplainerPort,
  FixPort,
  JournalPort,
  LicensePort,
  ReportStorePort,
  SecretStorePort,
  SettingsPane,
  SystemStatePort,
  WatchPort,
} from "@talos/core";
import { MACOS_CATALOG } from "@talos/core";
import { bindDailyPort, withDailyScore } from "../daily/record";
import { bindJournalPort, withJournalExplainer, withJournalReports } from "../journal/record";
import type { ExplainerSettings } from "../settings";
import { LICENSE_PUBLIC_KEY_HEX } from "../license/public-key";
import { REVOKED } from "../license/revoked";
import { createVerifierOrRejectAll } from "../license/verifier";
import { AppleExplainerAdapter } from "./apple-explainer";
import { ChatGptExplainerAdapter } from "./chatgpt-explainer";
import { ClaudeExplainerAdapter } from "./claude-explainer";
import { ClaudePlanExplainerAdapter } from "./claude-plan-explainer";
import type { ReportSource } from "./explainer-shared";
import type { BriefStore } from "./brief-store";
import { FileBriefStore } from "./file-brief-store";
import { FileReportStore } from "./file-report-store";
import { KeychainSecretStore } from "./keychain-secret-store";
import { LicenseAdapter } from "./license";
import { NoApiKeyExplainer, NoExplainer } from "./no-explainer";
import type { AiConnectPort } from "../scan/ai-connect";
import { OllamaExplainerAdapter } from "./ollama-explainer";
import { openSettingsPane } from "./settings-pane";
import { appRestart, TauriFixAdapter } from "./tauri-fix";
import { TauriAiConnect } from "./tauri-ai-connect";
import { TauriDailyAdapter } from "./tauri-daily";
import { TauriJournal } from "./journal";
import { TauriSystemStateAdapter } from "./tauri-system-state";
import { TauriWatchAdapter } from "./tauri-watch";
import { TauriWriteUp } from "./writeup";
import type { WriteUpPort } from "./writeup";
import { TauriRemoval } from "./removal";
import type { RemovalPort } from "./removal";

export { AppleExplainerAdapter } from "./apple-explainer";
export { ChatGptExplainerAdapter, CHATGPT_RESPONSES_URL } from "./chatgpt-explainer";
export { ClaudeExplainerAdapter, CLAUDE_MODEL_PATTERN, DEFAULT_CLAUDE_MODEL } from "./claude-explainer";
export { ClaudePlanExplainerAdapter } from "./claude-plan-explainer";
export { OllamaExplainerAdapter, OLLAMA_MODEL_PATTERN, DEFAULT_OLLAMA_MODEL } from "./ollama-explainer";
export { NoApiKeyExplainer, NoExplainer } from "./no-explainer";
export { NotOfferedConnect } from "./ai-connect";
export { TauriAiConnect } from "./tauri-ai-connect";
export { FileReportStore } from "./file-report-store";
export { FileBriefStore } from "./file-brief-store";
export { parseStoredBrief, type BriefStore, type StoredBrief, type StoredPlanBrief, type StoredDailyBrief } from "./brief-store";
export { KeychainSecretStore } from "./keychain-secret-store";
export { LicenseAdapter } from "./license";
export { openSettingsPane } from "./settings-pane";
export { TauriFixAdapter, appRestart } from "./tauri-fix";
export { ScanError, TauriSystemStateAdapter, type ScanErrorKind } from "./tauri-system-state";
export { TauriWatchAdapter, FORBIDDEN_WINDOW, type TauriWatchOptions, type WatchListenFn } from "./tauri-watch";
export { TauriDailyAdapter } from "./tauri-daily";
export { DemoJournal, TauriJournal, JOURNAL_DEMO_SEEDS, JOURNAL_EXPORT_OUTCOMES, type JournalDemoSeed, type JournalExportOutcome } from "./journal";
export { DemoWriteUp, TauriWriteUp, WRITEUP_SAVE_OUTCOMES, type WriteUpPort, type WriteUpSaveOutcome } from "./writeup";
export { DemoRemoval, TauriRemoval, REMOVAL_ITEMS, type RemovalItem, type RemovalPort, type RemovalSummary } from "./removal";
export type { ReportSource } from "./explainer-shared";

export interface Adapters {
  advisories: AdvisoryPort;
  protection: ProtectionPort;
  localModel: LocalModelPort;
  systemState: SystemStatePort;
  license: LicensePort;
  secrets: SecretStorePort;
  reports: ReportStorePort;
  /** The only port that can change the Mac. */
  fixes: FixPort;
  openSettingsPane(pane: SettingsPane): Promise<void>;
  /** Relaunches the app, for the Full Disk Access continuation. */
  restart(): Promise<void>;
  createExplainer(settings: ExplainerSettings): Promise<ExplainerPort>;
  /** The ChatGPT and Claude sign-in flows. */
  aiConnect: AiConnectPort;
  /** The menu bar watch; Rust owns the cycle, this sends ids and booleans. */
  watch: WatchPort;
  /** daily.json: one row of counts per local day; Rust stamps the date (DESIGN-DAILY section 5). */
  daily: DailyPort;
  /** "Save as a file…" on the write-up card: authored text in, a word out (DESIGN-AGENT 2g). */
  writeUp: WriteUpPort;
  /** last-brief.json: the plan reading and the day's paragraph, validated text only (DESIGN-AI-PRESENCE section 3). */
  briefs: BriefStore;
  /** journal.jsonl: what the app did and looked at, in ids and counts; Rust stamps every line (DESIGN-JOURNAL section 3). */
  journal: JournalPort;
  /** "Remove Talos from this Mac" and the Quit after it (Settings, Privacy). */
  removal: RemovalPort;
}

export interface ExplainerDeps {
  readonly secrets: SecretStorePort;
  readonly reportSource: ReportSource;
}

let localExplainer: AppleExplainerAdapter | undefined;

export async function createExplainer(settings: ExplainerSettings, deps: ExplainerDeps): Promise<ExplainerPort> {
  if (!settings.aiEnabled) return new NoExplainer();
  switch (settings.provider) {
    case "local_admin":
      return new AppleExplainerAdapter({ reportSource: deps.reportSource, provider: "local_admin" });
    case "local_server":
      return new AppleExplainerAdapter({ reportSource: deps.reportSource, provider: "local_server" });
    case "local":
      return localExplainer ??= new AppleExplainerAdapter({ reportSource: deps.reportSource, provider: "local" });
    case "apple":
      return AppleExplainerAdapter.shared(deps.reportSource);
    case "chatgpt":
      return ChatGptExplainerAdapter.shared({ reportSource: deps.reportSource, model: settings.chatgptModel });
    case "claude_plan":
      return ClaudePlanExplainerAdapter.shared(deps.reportSource);
    case "claude": {
      const key = await deps.secrets.get("anthropic_api_key");
      if (key === null || key.length === 0) return new NoApiKeyExplainer();
      return new ClaudeExplainerAdapter({
        secrets: deps.secrets,
        reportSource: deps.reportSource,
        model: settings.claudeModel,
      });
    }
    case "ollama":
      return new OllamaExplainerAdapter({ reportSource: deps.reportSource, model: settings.ollamaModel });
  }
}

export function createAdapters(): Adapters {
  const secrets = new KeychainSecretStore();
  const daily = new TauriDailyAdapter();
  // landed() reaches the port through the registry; every successful saveLast records the day's score.
  bindDailyPort(daily);
  // JOURNAL region: one report_saved line per save and one model_call per settled explainer call; readScope reads the port through the registry.
  const journal = new TauriJournal();
  const reports = withJournalReports(withDailyScore(new FileReportStore(MACOS_CATALOG), daily), journal);
  bindJournalPort(journal, () => reports.loadLast());
  const reportSource: ReportSource = () => reports.current();
  return {
    advisories: new NativeAdvisories(),
    protection: new NativeProtection(),
    localModel: new NativeLocalModel(),
    systemState: new TauriSystemStateAdapter(),
    // A placeholder or otherwise unusable key rejects every licence rather than accepting forged ones.
    license: new LicenseAdapter(createVerifierOrRejectAll(LICENSE_PUBLIC_KEY_HEX), __BUILD_DATE__, REVOKED),
    secrets,
    reports,
    fixes: new TauriFixAdapter(),
    openSettingsPane,
    restart: appRestart,
    createExplainer: async (settings) => withJournalExplainer(await createExplainer(settings, { secrets, reportSource }), journal),
    aiConnect: new TauriAiConnect(),
    watch: new TauriWatchAdapter(),
    daily,
    writeUp: new TauriWriteUp(),
    briefs: new FileBriefStore(),
    journal,
    removal: new TauriRemoval(),
  };
}
