import type { ActivityEvent } from "@talos/core";
import type { Route } from "../app/router";
import type { RuleId } from "@talos/core";
import type { ChipId } from "./state";

/** What the transcript's controls call; the controller implements it and the preview can stub it. */
export interface ChatHandlers {
  /** True when the text went out; false when a guard line answered and the draft stays in the field. */
  send(text: string): boolean;
  chip(id: ChipId): void;
  /** The card's one primary; a 029 card passes the typed passphrase. */
  primary(cardId: string, passphrase?: string): void;
  /** The card's one link: "Do this later", "Not now", "This is fine, I know it", "No, I'll get one later". */
  link(cardId: string): void;
  /** "Check again" on a show card while its watcher runs. */
  checkAgain(cardId: string): void;
  /** Cancel a show watcher, leaving the step available to retry or put off. */
  cancelWatch(cardId: string): void;
  promote(rowId: string): void;
  /** A tapped checklist row (DESIGN-AGENT 2c): that step becomes the live card out of order. */
  promoteStep(stepId: string): void;
  stop(): void;
  /** The lock card's licence field verified a key. */
  licenceAccepted(cardId: string): void;
  navigate(route: Route): void;
  draftConsumed(): void;
  /** The Explain disclosure's state line, spoken by the one status element rather than a live region inside the log. */
  explainState(text: string): void;
  /** "Save as a file…" on the write-up card: the same authored text to the save panel (DESIGN-AGENT 2g). */
  save(cardId: string): void;
  /** A checkbox on the recipe card (DESIGN-ITERATION-5 section 8): the row's tick flips; nothing runs. */
  toggleRecipe(cardId: string, ruleId: RuleId): void;
  /* CHECKUP region (DESIGN-SIMPLE section 3, re-targeted on the panel): the result card's rows. */
  /** A checkbox on a later row of the result card: the row's tick flips; nothing runs. */
  toggleLater(cardId: string, ruleId: RuleId): void;
  /** "Leave it alone" on an unticked row: the accept card lands in the panel; nothing runs. */
  leaveAloneRow(cardId: string, ruleId: RuleId): void;
  /** "Unlock" under the locked rows: the licence field opens or closes in place. */
  unlockToggle(cardId: string): void;
  /** "Show me in the list" on a chat card: the panel scrolls the row into view and flashes it; a no-op in the controller, Home wires it. */
  scrollToRow(ruleId: RuleId): void;
  /** "Show me where" on the panel's permission line: the continue note, then the Full Disk Access pane. */
  permission(): void;
  /** "Quit and reopen" on the permission line: the continue note, then the restart. */
  reopen(): void;
}

/** Rows the chat adds beside the fix rows: the watcher and the watch check, keyed by card id. */
export type ActivityExtras = Readonly<Record<string, readonly ActivityEvent[]>>;

export const NO_EXTRAS: ActivityExtras = {};
