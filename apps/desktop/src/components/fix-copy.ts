import type { FixError, FixPlanPolicy } from "@talos/core";
import type { RecheckResult } from "../scan/machine";

export const PASSWORD_SENTENCE =
  "macOS may ask for your password. The dialog is macOS's own; on an unsigned build it says Apple could not verify this app. Talos Labs never sees the password.";
export const NO_PASSWORD_SENTENCE = "No password is needed.";
export const AFTERWARDS_SENTENCE = "Afterwards, Talos Labs reads this area again to confirm it worked.";
export const RESTART_SENTENCE = "Your Mac will need to restart for this to take effect.";

export type FixSheetAction = "try_again" | "close" | "open_settings" | "check_again" | "rescan" | "review";

export interface FixCopy {
  readonly text: string;
  readonly actions: readonly FixSheetAction[];
}

/** 017: Rust refused to build the plan because the rules are outside the shape it knows, or the Mac is managed. */
export const POLICY_REFUSED = "Someone already set this Mac's password rules in a way Talos Labs leaves alone.";

/** Where an error came from; 017 words a refusal at preview differently from one at apply. */
export interface FixErrorContext {
  readonly ruleId: string;
  /** True when the plan was never built, so nothing was shown or run. */
  readonly atPreview: boolean;
}

/** Error copy from the design table; the bracket only in Developer mode, Open System Settings only with a pane. */
export function fixErrorCopy(error: FixError, step: number | null, developer: boolean, hasPane: boolean, context?: FixErrorContext): FixCopy {
  if (error === "precondition_changed" && context?.ruleId === "TL-MAC-017" && context.atPreview) {
    return { text: POLICY_REFUSED, actions: ["close"] };
  }
  switch (error) {
    case "cancelled":
      return { text: "You closed the password dialog, so nothing was changed.", actions: ["try_again", "close"] };
    case "wrong_password":
      return { text: "macOS did not accept the password. Nothing was changed.", actions: ["try_again", "close"] };
    case "command_failed": {
      const bracket = developer && step !== null ? ` (step ${step} did not complete)` : "";
      const pane = hasPane ? " You can do this in System Settings instead." : "";
      return {
        text: `The command did not complete${bracket}. Nothing else was run.${pane}`,
        actions: hasPane ? ["open_settings", "close"] : ["close"],
      };
    }
    case "timeout":
      return { text: "macOS did not answer in time. Nothing further was run.", actions: ["try_again", "close"] };
    case "precondition_changed":
      return { text: "This setting changed since the check-up. Rescan to see where things stand.", actions: ["rescan"] };
    case "plan_expired":
      return { text: "This confirmation is more than five minutes old. Have another look.", actions: ["review"] };
    case "invalid_choice":
      return { text: "That item can't be changed from here.", actions: hasPane ? ["open_settings", "close"] : ["close"] };
    case "invalid_input":
      return {
        text: "The passphrase was not accepted. It needs 8 to 256 characters and no control characters.",
        actions: ["try_again", "close"],
      };
    case "not_in_catalog":
      return { text: "This fix can't be run from the app. Follow the steps instead.", actions: ["close"] };
    case "busy":
      return { text: "Another fix is still running.", actions: ["close"] };
  }
}

export function recheckCopy(result: Exclude<RecheckResult, "pass">, hasPane: boolean): FixCopy {
  if (result === "still_failing") {
    return {
      text: "The command ran, but the check still fails. macOS sometimes needs a moment. Check again in a minute, or use System Settings.",
      actions: hasPane ? ["check_again", "open_settings"] : ["check_again"],
    };
  }
  return { text: "The command ran, but this area could not be read back. The earlier result still stands.", actions: ["check_again"] };
}

export const ACTION_LABELS: Readonly<Record<FixSheetAction, string>> = {
  try_again: "Try again",
  close: "Close",
  open_settings: "Open System Settings",
  check_again: "Check again",
  rescan: "Rescan",
  review: "Review",
};

export function runningLabel(phase: "waiting_for_password" | "running" | "rechecking", step: number, of: number): string {
  if (phase === "waiting_for_password") return "Waiting for macOS to check your password";
  if (phase === "rechecking") return "Checking the result";
  return `Running (${step} of ${of})`;
}

/** 017's undo: the sheet's own title, note, button and done line. */
export const POLICY_UNDO = {
  title: "Take the minimum off again?",
  note: "Only the minimum Talos Labs set goes. Everything else on this Mac stays as it is.",
  verb: "Take it off",
  done: "Done. The minimum is gone.",
} as const;

/** 017: shown when the plan keeps rules other than Apple's default. */
export const POLICY_KEPT = "The other password rules on this Mac stay as they are.";

/** 017: the numbers line, from the minimums Rust read and built. */
export function policyNumbers(policy: FixPlanPolicy): string {
  const next = policy.minLength === null ? "New passwords: no minimum." : `New passwords: ${policy.minLength} characters or more.`;
  const now = policy.currentMinLength === null ? "Now: no minimum." : `Now: ${policy.currentMinLength} or more.`;
  return `${next} ${now}`;
}

/** 017: the line above the document in "What will run". */
export function policyInputLine(policy: FixPlanPolicy): string {
  return `On its input, sha256 ${policy.sha256}:`;
}

/** The sheet's done line; 017, 029 and 032 say what changed rather than the title, which the fix goes past. */
export function doneLabel(ruleId: string, title: string, points: number, policy?: FixPlanPolicy | null): string {
  if (ruleId === "TL-MAC-017" && policy) {
    if (policy.direction === "remove") return POLICY_UNDO.done;
    if (policy.minLength !== null) return `Done. New passwords need ${policy.minLength} or more characters.`;
  }
  if (ruleId === "TL-MAC-029") return "Done. The key has a passphrase.";
  if (ruleId === "TL-MAC-032") return "Done. AirDrop is off, so nobody can send files.";
  return points > 0 ? `Done. ${title}. +${points} points.` : `Done. ${title}.`;
}

/** Under the Step 1 line of TL-MAC-029 that was filled from a .pem key. */
export const PEM_NOTE = "This line keeps the .pem format so other tools can still read the key.";
