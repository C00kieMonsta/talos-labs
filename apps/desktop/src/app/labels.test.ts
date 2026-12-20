import { describe, expect, it } from "vitest";
import { GUIDED_BANNED_WORDS } from "@talos/core";
import * as labels from "./labels";
import { AI_UNAVAILABLE_COPY, GRADE_SUMMARY, PERMISSION_COPY, PRIVACY_SENTENCE_REMOTE, PRIVACY_SETTINGS, PROVIDER_NAMES, SECTION_LABELS, SECTION_PROGRESS_LABELS, SOCKET_TABLE_COPY, YOUR_AI, journalDevLine, providerLines } from "./labels";
import { EXPLANATION_LEAD, HIDDEN_FINDING_BODY, HIDDEN_FINDING_TITLE, LOCKED_FIX_BODY, LOCKED_FIX_TITLE, LOCKED_RECHECK_NOTE } from "../screens/FindingDetail";
import { TALLY_COPY } from "../screens/SetAside";
import { CAPPED_SCORE_NOTE, INCOMPLETE_SCORE_NOTE, NO_SCORE_BODY } from "../screens/Overview";
import { PERMISSION_CARD_COPY } from "../components/PermissionCard";
import { DEV_BUILD_FDA_COPY, FREE_LINE, PAID_LINE, PAID_LINE_NO_AI, PERMISSION_TITLES } from "../screens/Settings";
import { MOVED_ASIDE } from "../screens/MovedAsideSection";

/** Built from the code point so the character never sits in this file. */
const EM_DASH = String.fromCodePoint(0x2014);

/** DESIGN-ITERATION-5 section 4: a fixed app body is 120 characters, two sentences, none over 80. */
const BODY_CAP = 120;
const SENTENCE_CAP = 80;
const SENTENCES_CAP = 2;

const BANNED_PATTERN = new RegExp(`\\b(${GUIDED_BANNED_WORDS.join("|")})\\b`, "i");
/** Words the app never says about a Mac (DESIGN-V03.md section 6). */
const NEVER_WORDS = ["safe", "protected", "secure", "clean", "fine"];
const NEVER_PATTERN = new RegExp(`\\b(${NEVER_WORDS.join("|")})\\b`, "i");

/** Expert-shell section names; words.ts:1 scopes the banned list to guided screens. */
const EXPERT_SECTION_TABLES: readonly unknown[] = [SECTION_LABELS, SECTION_PROGRESS_LABELS];

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (typeof value === "object" && value !== null) for (const v of Object.values(value)) strings(v, out);
  return out;
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

const tables = Object.entries(labels).filter(([, v]) => typeof v !== "function");
const tableStrings = strings(Object.fromEntries(tables));
const providerStrings = (["apple", "chatgpt", "claude_plan", "claude", "ollama"] as const).flatMap((provider) => {
  const lines = providerLines(provider);
  const stored = provider === "apple" ? [] : [YOUR_AI.storedFree.replace("{name}", PROVIDER_NAMES[provider])];
  return [...strings(Object.fromEntries(Object.entries(lines).filter(([, v]) => typeof v === "string"))), lines.limitReachedAt("2026-10-18T18:00:00.000Z"), ...stored];
});

const SCREEN_CONSTANTS: Readonly<Record<string, string | readonly string[] | Readonly<Record<string, string | null | Readonly<Record<string, string>>>>>> = {
  FREE_LINE,
  PAID_LINE,
  PAID_LINE_NO_AI,
  MOVED_ASIDE,
  DEV_BUILD_FDA_COPY,
  PERMISSION_TITLES,
  INCOMPLETE_SCORE_NOTE,
  CAPPED_SCORE_NOTE,
  NO_SCORE_BODY,
  EXPLANATION_LEAD,
  LOCKED_FIX_TITLE,
  LOCKED_FIX_BODY,
  LOCKED_RECHECK_NOTE,
  HIDDEN_FINDING_TITLE,
  HIDDEN_FINDING_BODY,
  TALLY_COPY,
  PERMISSION_CARD_COPY,
};
const screenStrings = strings(SCREEN_CONSTANTS);

const everything = [...tableStrings, ...providerStrings, ...screenStrings];

describe("fixed app copy", () => {
  it("walks more than a hundred strings", () => {
    expect(tableStrings.length).toBeGreaterThan(100);
    expect(screenStrings.length).toBeGreaterThan(15);
  });

  it("keeps every body under 120 characters, two sentences, none over 80", () => {
    for (const text of everything) {
      expect(text.length, text).toBeLessThanOrEqual(BODY_CAP);
      const parts = sentences(text);
      expect(parts.length, text).toBeLessThanOrEqual(SENTENCES_CAP);
      for (const part of parts) expect(part.length, text).toBeLessThanOrEqual(SENTENCE_CAP);
    }
  });

  it("has no em-dash anywhere", () => {
    for (const text of everything) expect(text, text).not.toContain(EM_DASH);
  });

  it("has no banned word outside the expert section names", () => {
    const expert = new Set(strings(EXPERT_SECTION_TABLES));
    for (const text of everything) {
      if (expert.has(text)) continue;
      expect(text, text).not.toMatch(BANNED_PATTERN);
    }
  });

  it("never calls the Mac safe, protected, secure, clean or fine", () => {
    for (const text of everything) expect(text, text).not.toMatch(NEVER_PATTERN);
  });

  it("no licence string says every fix or most (DESIGN-TIERS 3.3)", () => {
    for (const text of [FREE_LINE, PAID_LINE, PAID_LINE_NO_AI, LOCKED_FIX_BODY, HIDDEN_FINDING_BODY]) expect(text, text).not.toMatch(/every fix|\bmost\b/i);
  });

  it("pins the section 4 cuts", () => {
    expect(SOCKET_TABLE_COPY).toBe("This build is not signed, so macOS hides the network list from it. Signed releases do not have this limit.");
    expect(PERMISSION_COPY.full_disk_access.body).toBe("Talos Labs needs Full Disk Access to read browser add-ons. Switch it on in the list, then check again.");
    expect(PERMISSION_COPY.automation.body).toBe("Talos Labs needs to ask System Events for your login items. Allow it, then check again.");
    expect(AI_UNAVAILABLE_COPY.model_not_ready).toBe("Apple Intelligence is still loading. Keep the Mac plugged in and on Wi-Fi.");
    expect(YOUR_AI.sentence).toBe("Mac checks omit file names, passwords and your Mac's name. Email review asks before sharing excerpts.");
    expect(PRIVACY_SENTENCE_REMOTE).toBe("AI gets Mac check summaries and your questions. Email excerpts and product names need a separate choice.");
    expect(PERMISSION_CARD_COPY.full_disk_access.body).toBe("Talos Labs needs Full Disk Access to read your browser add-ons. Nothing else is read.");
    expect(GRADE_SUMMARY.fair).toBe("Your Mac is in fair shape.");
    expect(FREE_LINE).toBe("Free: the check-up, how to fix urgent things yourself, and AI on this Mac");
    expect(PAID_LINE).toBe("A licence lets me fix things for you. It adds Check again, the menu bar watch and answers from your own AI plan.");
    expect(PAID_LINE_NO_AI).toBe("A licence lets me fix things for you. It adds Check again and the menu bar watch.");
    expect(YOUR_AI.storedFree).toBe("{name} stays set up. I use it again once you have a licence.");
    expect(EXPLANATION_LEAD.unknown).toBe("This check could not run. The text below says what it looks for.");
    expect(LOCKED_FIX_TITLE).toBe("I can do this for you in the full version");
    expect(LOCKED_FIX_BODY).toBe("A licence lets me make this change for you. It also adds Check again and the menu bar watch.");
    expect(LOCKED_RECHECK_NOTE).toBe("Checking one item again is in the full version. I check everything each time you open me.");
    expect(HIDDEN_FINDING_TITLE).toBe("This item is in the full version");
    expect(HIDDEN_FINDING_BODY).toBe("The free version shows urgent items in full. A licence shows every item and fixes what I can for you.");
    expect(NO_SCORE_BODY).toBe("Nothing could be checked, so there is no score yet. Grant the permissions below, then check again.");
    expect(INCOMPLETE_SCORE_NOTE).toBe("Some areas could not be checked, so the real score may be lower.");
  });

  /* JOURNAL region: the Privacy section's strings (docs/design/DESIGN-JOURNAL.md section 7), walked by the caps above. */
  it("pins the Privacy section's strings and the Developer line", () => {
    expect(PRIVACY_SETTINGS).toEqual({
      title: "Privacy",
      reads: "What I read",
      neverReads: "What I never read",
      holds: "I keep a log of what I checked and did. It lists the areas I read, the fixes that ran, the watch runs and the AI calls.",
      neverHolds: "It never holds file names, paths or program names. Your computer's name and what your AI wrote stay out of it.",
      fileRecords: "File checks keep matched file names, paths and hashes on this Mac. They help verify a move or restore.",
      export: "Export the log",
      exportButton: "Export",
      exported: "Saved.",
      exportFailed: "I couldn't save it there.",
      clear: "Clear the log",
      cleared: "Cleared.",
      clearFailed: "The activity log could not be cleared. Try again.",
      devLine: "{lines} lines, {kb} KB",
    });
    expect(tableStrings).toContain(PRIVACY_SETTINGS.holds);
    expect(journalDevLine(412, 300_000)).toBe("412 lines, 293 KB");
    expect(journalDevLine(0, 0)).toBe("0 lines, 0 KB");
    expect(journalDevLine(1, 2048)).toBe("1 lines, 2 KB");
    for (const text of [PRIVACY_SETTINGS.holds, PRIVACY_SETTINGS.neverHolds]) expect(text).not.toMatch(/\b(log file|json|jsonl|journal)\b/i);
  });
});

describe("privacySentence for the person's own server", () => {
  it("says the model may run elsewhere on the local network, never only on this Mac", () => {
    expect(labels.privacySentence("local_server")).toBe("Your own model writes explanations on this Mac or your local network. Optional threat research shares product names.");
    expect(labels.PROVIDER_NAMES.local_server).toBe("Your own model");
  });
});
