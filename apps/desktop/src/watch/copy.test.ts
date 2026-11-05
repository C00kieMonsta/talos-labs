import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { WATCH_BANNED_PATTERN } from "@talos/core";
import { reasonLabel, shownUnavailable, WATCH_WINDOW } from "./copy";

const WATCH_CASES_FILE = join(__dirname, "..", "..", "..", "..", "packages", "core", "fixtures", "watch-cases.json");

/** A copy of syllablesPerWord from src/guided/copy.test.ts (the fixed counter of DESIGN-V03.md section 6). */
function syllablesPerWord(text: string): number {
  const words = text
    .split(/\s+/)
    .filter((token) => /[a-z]/i.test(token))
    .map((token) => token.toLowerCase().replace(/[^a-z]/g, ""))
    .filter((word) => word.length > 0);
  if (words.length === 0) {
    return 0;
  }
  let total = 0;
  for (const word of words) {
    const runs = word.match(/[aeiouy]+/g)?.length ?? 0;
    let count = runs;
    if (runs > 1 && word.endsWith("e") && !word.endsWith("le")) {
      count -= 1;
    }
    total += Math.max(1, count);
  }
  return total / words.length;
}

/** The dev values of docs/design/DESIGN-WATCH-WINDOW.md section 6. */
const DEV = { n: "3", time: "15:30" } as const;

function fill(text: string): string {
  return Object.entries(DEV).reduce((out, [key, value]) => out.split(`{${key}}`).join(value), text);
}

/** Every string of WATCH_WINDOW, filled. */
function filledStrings(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(WATCH_WINDOW)) out[key] = fill(value);
  return out;
}

/** The per-string counter list; the meta lines with a number are exempt, as in guided/copy.test.ts. */
const SCORED: readonly { readonly key: keyof typeof WATCH_WINDOW; readonly score: number }[] = [
  { key: "lookEmptyNew", score: 1.17 },
  { key: "lookEmptyNewMany", score: 1.17 },
  { key: "lookEmptyChange", score: 1.25 },
  { key: "lookEmptyChanges", score: 1.5 },
  { key: "lookNotification", score: 1.29 },
];

describe("WATCH_WINDOW copy", () => {
  it("has no banned word in any string, filled with the dev values", () => {
    for (const [key, text] of Object.entries(filledStrings())) expect(text, key).not.toMatch(WATCH_BANNED_PATTERN);
  });

  it("uses no em-dash and no placeholder left unfilled", () => {
    for (const [key, text] of Object.entries(filledStrings())) {
      expect(text, key).not.toContain("—");
      expect(text, key).not.toMatch(/\{[a-z]+\}/i);
    }
  });

  it("scores each guided-style line under 1.6 syllables per word, at the pinned number", () => {
    const filled = filledStrings();
    for (const { key, score } of SCORED) {
      const text = filled[key] ?? "";
      expect(syllablesPerWord(text), key).toBeLessThanOrEqual(1.6);
      expect(syllablesPerWord(text), key).toBeCloseTo(score, 2);
    }
  });

  it("the look notification is the fixed body Rust sends, pinned through the core fixture, with no path or port in it", () => {
    const cases = JSON.parse(readFileSync(WATCH_CASES_FILE, "utf8")) as { notifyLook: string };
    expect(WATCH_WINDOW.lookNotification).toBe("Something to look at on your Mac. Open me when you have a minute.");
    expect(cases.notifyLook).toBe(WATCH_WINDOW.lookNotification);
    expect(WATCH_WINDOW.lookNotification).not.toMatch(/[/:]/);
    expect(WATCH_WINDOW.lookNotification.length).toBe(65);
  });

  it("the plural keys differ only by the plural, and the singular is picked by n === 1 at the call site", () => {
    expect(WATCH_WINDOW.lookEmptyNew.replace("thing", "things")).toBe(WATCH_WINDOW.lookEmptyNewMany);
    expect(WATCH_WINDOW.lookEmptyChange.replace("change", "changes")).toBe(WATCH_WINDOW.lookEmptyChanges);
  });

  it("a watch count never says to fix and never follows the check-up panel's eyebrow", () => {
    expect(WATCH_WINDOW.lookEmptyNew).toBe("Your last check-up found {n} new thing.");
    expect(WATCH_WINDOW.lookEmptyNewMany).toBe("Your last check-up found {n} new things.");
    for (const [key, text] of Object.entries(filledStrings())) {
      expect(text, key).not.toMatch(/\bto fix\b/i);
      expect(text, key).not.toMatch(/^Your check-up/);
    }
  });

  it("holds no string for a row the four-row window no longer draws", () => {
    for (const gone of ["askPlaceholder", "askLink", "connectLine", "connectLink", "checkup", "upNext", "couldNotCheckMixed", "calmStart", "pausedLine"]) {
      expect(gone in WATCH_WINDOW, gone).toBe(false);
    }
  });

  it("reasonLabel reads the socket-table word for unsigned_build, Spotlight is off for spotlight_off, and the v0.2 words otherwise", () => {
    expect(reasonLabel("unsigned_build")).toBe("Not available in this build");
    expect(reasonLabel("spotlight_off")).toBe("Spotlight is off");
    expect(reasonLabel("spotlight_off")).not.toMatch(WATCH_BANNED_PATTERN);
    expect(shownUnavailable([{ probeId: "probe.library_apps", reason: "spotlight_off" }, { probeId: "probe.listeners", reason: "unsigned_build" }])).toEqual([{ probeId: "probe.listeners", reason: "unsigned_build" }]);
    expect(shownUnavailable([])).toEqual([]);
    expect(reasonLabel("needs_full_disk_access")).toBe("Needs Full Disk Access");
    expect(reasonLabel("permission_denied")).toBe("Permission was denied");
    expect(reasonLabel("needs_admin")).toBe("Needs an administrator account");
  });

  it("never says protected, safe, secure, clean or fine", () => {
    for (const [key, text] of Object.entries(filledStrings())) expect(text, key).not.toMatch(/\b(protected|safe|secure|clean|fine)\b/i);
  });
});
