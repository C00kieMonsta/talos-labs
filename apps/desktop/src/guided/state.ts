import type { Capabilities, ChatOutcome, FixError, GuidedMemory, GuidedPlan, GuidedStep, RemindWhen, ReportDiff, RuleId, ScanReport, SectionKey, SettingsPane } from "@talos/core";
import type { Gate } from "../app/gate";
import type { ScanError } from "../scan/machine";
import type { PermissionCardState, PermissionKind } from "../scan/useCapabilityPoll";
import type { ChatStore } from "../chat/store";
import type { AppSettings } from "../settings";

export type GuidedPhase =
  /** Before the first press of "Check my Mac" (DESIGN-SIMPLE section 1). */
  | { readonly kind: "first_run" }
  | { readonly kind: "scanning" }
  /** `cancelled` is true after a cancelled check-up; false when the guide is waiting with the automatic check-up off. */
  | { readonly kind: "stopped"; readonly cancelled?: boolean }
  | { readonly kind: "failed"; readonly error: ScanError }
  /**
   * The chat home (DESIGN-CHAT section 2). `active` is the live card's step while it runs; `diff` carries the
   * "since last time" rows into the opening. Card states are read off the scan machine through GuidedController.chat.
   */
  | { readonly kind: "chat"; readonly plan: GuidedPlan; readonly diff: ReportDiff | null; readonly active: GuidedStep | null; readonly walking: boolean; readonly reminders: readonly RuleId[] };

export interface DoneRow {
  readonly ruleId: RuleId;
  readonly ok: boolean;
  readonly text: string;
  /** A line under the text on a failed row: "I'll show you where" or "Did not change". */
  readonly tag?: string;
}

/** A card's state as the chat reads it off the scan machine; the settled kinds are what ChatSettled carries. */
export type StepState =
  | { readonly kind: "idle" }
  | { readonly kind: "working"; readonly label: string }
  | { readonly kind: "watching"; readonly since: string; readonly stale: boolean }
  | { readonly kind: "permission"; readonly card: PermissionCardState }
  | { readonly kind: "done"; readonly line: string; readonly rows: readonly DoneRow[] }
  | { readonly kind: "failed"; readonly error: FixError | "still_failing" | "unreadable"; readonly step: number | null; readonly batch: boolean };

export interface GuidedController {
  readonly phase: GuidedPhase;
  /** "Check my Mac" on first run, "Try again" on the failed and stopped lines: a fresh check-up. */
  start(): void;
  /** The chat's way into the step machinery; every member is a no-op outside the chat phase unless it says otherwise. */
  readonly chat: ChatBridge;
}

/** How a chat card settled: `expired` is a show card whose watcher timed out, everything else is the step's own done or failed state. */
export type ChatSettledState = Extract<StepState, { kind: "done" | "failed" }> | { readonly kind: "failed"; readonly error: "settings_unavailable"; readonly batch: false } | { readonly kind: "expired" };

export interface ChatSettled {
  readonly step: GuidedStep;
  readonly outcome: ChatOutcome;
  readonly state: ChatSettledState;
}

/**
 * The chat's bridge into Core (DESIGN-CHAT section 7, "How cards enter the step machinery"). A card is the
 * guided step: `run` starts it exactly as the step's primary would, the scan machine carries its progress,
 * and `settle` or `observeShow` reads the outcome back. The chat reads `scan.fixing` and `scan.watching`
 * for the working state; nothing here is a React state beyond the phase.
 */
export interface ChatBridge {
  /** The plan the chat draws from; null outside the chat phase. */
  readonly plan: GuidedPlan | null;
  /** The launch diff for the opening's "since last time" rows; null when nothing changed or outside the chat phase. */
  readonly diff: ReportDiff | null;
  /** The live card's step while it runs; null when no card is in flight. */
  readonly active: GuidedStep | null;
  /** "Do them all" is walking the plan. */
  readonly walking: boolean;
  /** Rules fixed this check-up, for the end message. */
  readonly fixed: readonly RuleId[];
  /** Rules the person moved past without a fix this check-up. */
  readonly leftAlone: readonly RuleId[];
  /** Step ids settled this check-up (fixed, passing, snoozed, accepted, left alone, a granted permission, a licensed paywall): buildAllowed's doneStepIds. */
  readonly doneStepIds: readonly string[];
  /** The Full Disk Access flow's card, for a permission card. */
  readonly permission: PermissionCardState;
  /** The plan's steps not yet settled, in plan order; never the paywall step, whose locks count through plan.locked. */
  undone(): readonly GuidedStep[];
  nextUndone(): GuidedStep | null;
  /** True when no undone step remains: the chat appends the end message. */
  atEnd(): boolean;
  /** The plan with the latest memory folded in (finalPlan), for the end message's title and rows; null outside the chat phase. */
  endPlan(): GuidedPlan | null;
  /** The guided memory as last written, ahead of the app's copy until the next render; the counts read it. */
  memory(): GuidedMemory;
  /**
   * Makes `step` the live card (appending it to the plan when it is not there, as "Do this next" does) and runs
   * it as the step's primary would: fix and batch preview then apply, show opens the pane and watches, permission
   * writes the continue note and opens the pane. A 029 step passes the typed passphrase. A paywall step does nothing.
   */
  run(step: GuidedStep, passphrase?: string): void;
  /** "Check again" on a still-failing fix card or a stale show card: one free recheck, then the outcome, or null while the show card keeps watching. */
  checkAgain(step: GuidedStep): Promise<ChatSettled | null>;
  /** Reads the settled fix, batch or granted permission off the scan machine for the active card; null while it is still in flight. Clears `active`. */
  settle(): ChatSettled | null;
  /** The active show card's watcher: passed or expired, or null while it still watches. Clears `active` on an outcome. */
  observeShow(): ChatSettled | null;
  /** When the active show card started watching, for the stale line; null when nothing watches. */
  watchingSince(): string | null;
  /** Stop an active show watcher and leave its step open. False after a confirmed pass or for another step. */
  cancelShow(step: GuidedStep): boolean;
  /** "Do this later": a 7 day snooze (the asked-at note for a permission, nothing for a paywall step); returns the rules whose third Later asks about accepting. */
  later(step: GuidedStep): readonly RuleId[];
  /** "Ask me again tomorrow" and "Remind me on Sunday" (DESIGN-AGENT 2f): snoozed and reminders to 09:00 that day; laterCount untouched. */
  remind(step: GuidedStep, when: RemindWhen): void;
  /** The same reminder for a rule with no step this check-up (a later id): the two dates, nothing else. */
  remindRules(ruleIds: readonly RuleId[], when: RemindWhen): void;
  /** The due reminder ids landed() found for this check-up, for the opening's lead line. */
  readonly reminders: readonly RuleId[];
  /** "Leave it alone, I know the risk": accepted until "Ask me again". */
  accept(ruleIds: readonly RuleId[]): void;
  /** The 026 question's "No, I'll get one later": a 30 day snooze. */
  answerNo(step: GuidedStep): void;
  /** "Next" on a failed card: the rules are left alone this check-up. */
  leaveAlone(step: GuidedStep): void;
  /** After the licence field verified a key: plans the locked rules, appends them, returns them. */
  unlock(): readonly GuidedStep[];
  setWalking(walking: boolean): void;
  /** "Check again" from the chat: a fresh check-up; landed() lands the chat again. */
  rescan(): void;
  /** The Full Disk Access line's "Show me where" is drawn as a notice, never a card: the asked-at date is written now so the step counts as done. */
  markPermissionAsked(): void;
  /** "Quit and reopen" on the permission line: the continue note, then the restart. */
  reopen(): void;
  /** "Do it now" on a put-off row: its snooze, watch wait and reminder go and the rule's own step joins the plan; null when it cannot run this check-up. */
  bringBack?(ruleId: RuleId): GuidedStep | null;
  /** The chat's transcript across Details and the expert screens, keyed by plan.reportId; a new report starts empty. */
  readonly transcript: ChatStore;
}

export interface GuidedDeps {
  readonly gate: Gate;
  readonly settings: AppSettings;
  readonly memory: GuidedMemory;
  saveMemory(memory: GuidedMemory): void;
  /** The latest Capabilities App.tsx holds, for initialPermissionState. */
  readonly capabilitiesNow: Capabilities | null;
  capabilities(): Promise<Capabilities>;
  openPane(pane: SettingsPane | PermissionKind): Promise<void>;
  /** Forwarded to usePermissionFlow; unused for full_disk_access. */
  collectSection(key: SectionKey): Promise<unknown>;
  restart(): Promise<void>;
  readonly reducedMotion: boolean;
  readonly windowFocused: boolean;
  /** The report loadLast returned, for the "since last time" diff; the launch scan drops it from the machine. */
  loadedReport?(): ScanReport | null;
}
