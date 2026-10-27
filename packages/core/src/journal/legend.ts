import type { JournalKind, ScopeGap } from "./types";

/**
 * The fixed sentences of `packages/core/fixtures/journal-legend.json`, which Rust reads with
 * `include_str!` for the export file. A core test pins the fixture to this constant so the two
 * sides cannot drift; the desktop's copy test pins each gap sentence to `COVERAGE.gaps`.
 */

export interface JournalLegend {
  readonly about: string;
  readonly neverHolds: string;
  readonly kinds: Readonly<Record<JournalKind, string>>;
  readonly gaps: Readonly<Record<ScopeGap, string>>;
}

export const JOURNAL_LEGEND: JournalLegend = {
  about:
    "This file is the Talos Labs app's own record of what it checked and did on this Mac: one entry per event, in ids, closed words, counts and timestamps, oldest first, with the scope document derived from those entries and the last check-up's rule rows.",
  neverHolds:
    "It never holds a file name, a path, a program name, your computer's name, a question you typed or anything your AI wrote; every value is an id, a closed word, a count or a timestamp.",
  kinds: {
    app_opened: "The main window was opened or the app was launched; how says what opened it.",
    checkup_started: "A check-up began; full says whether every area was to be read.",
    checkup_finished: "A check-up ended, with its duration, whether it was cancelled and one row per area saying whether that area could be read.",
    section_rechecked: "One area was read again; polls counts the rechecks of that area within a minute that this one line stands for.",
    fix_previewed: "A fix was shown before running; result says whether a plan could be built.",
    batch_previewed: "A batch of fixes was shown before running, with the ids left out and why.",
    fix_applied: "A fix ran; outcome, error, step, exit and the exit code or signal number say how it ended, never what it printed.",
    batch_applied: "A batch of fixes ran, with one status per item.",
    watch_cycle: "The menu bar watch ran one sweep; probes lists every probe by what it saw.",
    watch_investigation: "The watch looked into one signal, with the probes the AI and the app chose to read again.",
    probe_reread: "A probe the AI chose was read again in the next cycle, with what it saw.",
    watch_signal: "The person answered a watch item: acknowledged, that was me, not mine or snoozed.",
    watch_control: "The person paused the watch, asked for a check now, asked it to watch closer or asked for a full check.",
    watch_settings: "The watch's settings changed; the line holds the new values.",
    security_activity: "A local protection or software operation ended, using closed activity, source, outcome, scope and count values plus an optional subject id for incident actions.",
    notification_shown: "The watch decided to notify about a signal; grade says whether it was act now or something to look at, and delivered whether macOS showed it.",
    permission_checked: "The app checked its macOS permissions and the result differed from the last check.",
    permission_asked: "The app asked macOS for a permission.",
    model_call: "The app or the person asked the AI; the line holds the task, the provider, how the call ended and how long it took, never the question or the reply.",
    day_started: "A new local day began; every line after it until the next day_started belongs to that day.",
    export_made: "The log or a write-up was saved to a file the person chose; the path is not kept.",
    journal_cleared: "The person or the Developer Reset cleared the log; this is the first line after it.",
    report_saved: "A check-up report was stored; rules holds every rule's status, fixed and appeared the change since the last report.",
    rule_action: "The person snoozed a check, chose to leave it alone, undid that or set a reminder.",
  },
  gaps: {
    sockets: "Which programs are talking to the internet.",
    browsers: "Browser add-ons and home pages.",
    btm: "All the programs macOS lets run in the background.",
    realtime: "Files being changed as it happens, and network traffic.",
    privacy: "Which apps may use your camera, microphone or screen.",
  },
};
