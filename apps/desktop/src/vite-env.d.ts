/// <reference types="vite/client" />

/** YYYY-MM-DD, injected by Vite define at build time. */
declare const __BUILD_DATE__: string;

/** The version field of apps/desktop/package.json, injected by Vite define at build time. */
declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  /** "1" only in the browser-only demo build. Read at build time; never a runtime flag. */
  readonly VITE_TALOS_DEMO?: string;
}

/** What the demo adapters would have opened. */
interface TalosDemoCall {
  readonly kind:
    | "openSettingsPane"
    | "openBuyPage"
    | "restart"
    | "fixPreview"
    | "fixApply"
    | "fixCancel"
    | "fixReveal"
    | "fixPreviewBatch"
    | "fixApplyBatch"
    | "aiCancel"
    | "aiConnectStart"
    | "localServerConnect"
    | "aiConnectCancel"
    | "aiDisconnect"
    | "watch_check_now"
    | "watch_pause"
    | "watch_acknowledge"
    | "watch_answer_gate"
    | "watch_snooze"
    | "watch_set_enabled"
    | "watch_set_interval"
    | "watch_set_notify"
    | "watch_set_profile"
    | "watch_request_notify_permission"
    | "watch_action_preview"
    | "watch_action_apply"
    | "watch_open_source"
    | "watch_open_main"
    | "watch:notified"
    | "watch_investigate"
    | "watch_close_watch"
    /** The arg is the text's length, never the text. */
    | "writeup_save"
    | "chat"
    | "dailyRecordLanding"
    | "dailyRecordScore"
    | "dailyRecordFix"
    /* AI presence region: the checkup call (the arg is the moment) and the brief file. */
    | "checkup"
    | "securityBriefing"
    | "emailReview"
    | "gmailListRecent"
    | "gmailReadMessage"
    | "gmailScanRecent"
    | "gmailCancelReview"
    | "briefSave"
    | "briefClear"
    /* JOURNAL region: the appended kind word, the export's byte count and the clear; never a line's body or a path. */
    | "journal_append"
    | "journal_export"
    | "journal_clear"
    /* The removal (Settings, Privacy) and the Quit after it. */
    | "remove_talos_data"
    | "app_quit";
  /** A rule, signal, action or watch.* id, a boolean or a number; never a URL, a path or profile text. */
  readonly arg?: string | number | boolean | readonly string[];
  readonly prompt?: string;
}

interface Window {
  /** Present only in demo mode. */
  __talosDemoCalls?: TalosDemoCall[];
  /** Demo mode only: scales the Scanning reveal schedule; 0 collapses it. */
  __talosDemoPace?: number;
  /** Demo mode only: chat_divider=1 dates the chat's opening this far back, so the next message draws the time divider; writeup=1 opens the write-up card once. */
  __talosDemoChat?: { readonly openingAgoMs?: number; readonly openWriteUp?: boolean };
  /** Demo mode only: today=YYYY-MM-DD pins the daily reading's day (DESIGN-DAILY section 5). */
  __talosDemoToday?: string;
  /** Demo mode only: the DemoWatch port, so a QA script can call investigate and subscribe onActivity (DESIGN-AGENT watch side). */
  __talosDemoWatch?: import("@talos/core").WatchPort;
}
