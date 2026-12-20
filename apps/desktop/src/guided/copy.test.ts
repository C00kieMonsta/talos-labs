import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GUIDED_BANNED_WORDS, MACOS_CATALOG, PROBE_IDS, PRODUCT_LABELS, SECTION_KEYS } from "@talos/core";
import * as copy from "./copy";
import { ACCEPT, ACTIVITY, CHAT, CONNECT, CONNECTING, CONNECT_FAILED, COVERAGE, DAILY, END, EXPLAIN, FIRST_RUN, FISHY, GUIDED_SECTION_LABELS, NOT_ANTIVIRUS, RECIPE, STOPPED, WATCH, WATCH_ON, WATCH_SETTINGS, chosenLine, failureCopy } from "./copy";
import { AI_OPEN_APPLE_SETTINGS, AI_UNAVAILABLE_COPY, BACK_LABELS, DECIDED_BY_APP, GRADE_LABELS, UNKNOWN_REASON_LABELS, WATCH_PROBE_LABELS } from "../app/labels";
import { guidedFor } from "./plan";
import { PROVIDERS } from "../settings";
import { remoteOf, waitingKey } from "../chat/providers";
import { FISHY_PANES } from "./fishy/copy";

const BANNED = ["finding", "findings", "severity", "CIS", "rule", "rules", "policy", "configuration", "SSH", "launchd", "plist", "daemon", "sudo", "Terminal", "TCC", "stealth", "sysadminctl", "command", "points"];
const BANNED_PATTERN = new RegExp(`\\b(${BANNED.join("|")})\\b`, "i");

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (typeof value === "object" && value !== null) for (const v of Object.values(value)) strings(v, out);
  return out;
}

/** The fixed counter from DESIGN-V03.md section 6. Errs long on purpose. */
export function syllablesPerWord(text: string): number {
  // Product names are exempt, as in packages/core/test/helpers.ts.
  const stripped = PRODUCT_LABELS.reduce((out, label) => out.split(label).join(" "), text);
  const words = stripped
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

const WATCH_CASES_FILE = join(__dirname, "..", "..", "..", "..", "packages", "core", "fixtures", "watch-cases.json");

describe("guided copy", () => {
  it("has no banned word in any fixed string", () => {
    const all = strings(Object.fromEntries(Object.entries(copy).filter(([, v]) => typeof v !== "function")));
    expect(all.length).toBeGreaterThan(50);
    for (const text of all) expect(text, text).not.toMatch(BANNED_PATTERN);
  });

  it("walks the AI strings; no block badge is among them since 2026-10-18", () => {
    const all = strings({ CONNECT, CONNECTING, CONNECT_FAILED, EXPLAIN, END });
    for (const text of all) expect(text, text).not.toMatch(/Not verified|Written by/);
    expect(all.length).toBeGreaterThan(50);
    for (const text of all) expect(text, text).not.toMatch(BANNED_PATTERN);
    expect(EXPLAIN).not.toHaveProperty("badge");
    // The Apple Intelligence lines and their button are the expert card's, walked here under the banned words.
    expect(EXPLAIN.apple).toBe(AI_UNAVAILABLE_COPY);
    expect(all).toContain(AI_UNAVAILABLE_COPY.apple_intelligence_not_enabled);
    expect(EXPLAIN.openAppleSettings).toBe(AI_OPEN_APPLE_SETTINGS);
    expect(EXPLAIN.notOffered.chatgpt).toBe("ChatGPT isn't available in this version yet.");
    expect(CONNECT.primary).toEqual({ chatgpt: "Connect ChatGPT", claude_plan: "Connect Claude", apple: "Use this Mac", local_admin: "Connect Local Admin", local_server: "Connect your model" });
  });

  it("the first-run body names no AI and reads under 1.6 syllables per word; EXPLAIN carries no lock", () => {
    expect(FIRST_RUN.body).toBe("I'll look at your Mac's safety settings and tell you how it stands. Nothing leaves your Mac.");
    expect(syllablesPerWord(FIRST_RUN.body)).toBeLessThanOrEqual(1.6);
    expect("locked" in EXPLAIN).toBe(false);
    expect("unlock" in EXPLAIN).toBe(false);
  });

  it("the next-time line ends in a full stop and reads under 1.6 syllables per word", () => {
    for (const text of [END.nextTime]) {
      expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
      expect(text.endsWith(".")).toBe(true);
      expect(text).not.toContain("!");
    }
  });

  it("overrides the three scanning rows that carried banned words", () => {
    expect(GUIDED_SECTION_LABELS.ssh).toBe("Checking your login keys");
    expect(GUIDED_SECTION_LABELS.passwordPolicy).toBe("Checking password settings");
    expect(GUIDED_SECTION_LABELS.dotfiles).toBe("Checking files for saved passwords");
    for (const text of Object.values(GUIDED_SECTION_LABELS)) expect(text, text).not.toMatch(BANNED_PATTERN);
  });

  it("keeps the failure tables free of banned words and names the right actions", () => {
    const errors = ["cancelled", "wrong_password", "command_failed", "timeout", "plan_expired", "precondition_changed", "not_in_catalog", "invalid_choice", "invalid_input", "busy", "still_failing", "unreadable"] as const;
    for (const error of errors) {
      for (const batch of [true, false]) {
        for (const pane of [true, false]) {
          const c = failureCopy(error, batch, pane);
          for (const text of [c.title, c.body ?? ""]) expect(text, text).not.toMatch(BANNED_PATTERN);
        }
      }
    }
    expect(failureCopy("command_failed", false, true)).toMatchObject({ primary: "show_where", later: true });
    expect(failureCopy("command_failed", false, false)).toMatchObject({ primary: "next", later: false });
    expect(failureCopy("command_failed", true, false)).toMatchObject({ title: "That did not work.", body: "Nothing was changed.", primary: "try_again" });
    expect(failureCopy("unreadable", false, false)).toMatchObject({ primary: "next", later: false });
    expect(failureCopy("still_failing", false, false).primary).toBe("check_again");
  });

  it("failureCopy swaps the unreadable body while the watch is on, and nothing else", () => {
    expect(failureCopy("unreadable", false, false).body).toBe("I'll check next time you open me.");
    expect(failureCopy("unreadable", false, false, true).body).toBe(WATCH_ON.tryAgain);
    expect(failureCopy("unreadable", false, false, true)).toMatchObject({ title: "I made the change but could not check it.", primary: "next", later: false });
    expect(`${failureCopy("unreadable", false, false, true).title} ${failureCopy("unreadable", false, false, true).body}`).toBe(WATCH_ON.couldNotCheck);
    for (const error of ["cancelled", "command_failed", "busy", "still_failing"] as const) {
      expect(failureCopy(error, false, true, true)).toEqual(failureCopy(error, false, true, false));
    }
  });
});

describe("watch copy", () => {
  it("the three swapped strings and the not-antivirus sentence are the spec's", () => {
    expect(WATCH_ON).toEqual({
      nextTime: "I'll keep checking from the menu bar.",
      tryAgain: "I'll check again within the hour.",
      couldNotCheck: "I made the change but could not check it. I'll check again within the hour.",
    });
    expect(NOT_ANTIVIRUS).toContain("File checks are separate.");
    expect(NOT_ANTIVIRUS).not.toContain("I never read your files");
  });

  it("the window, settings and probe labels carry no banned word", () => {
    for (const text of [...strings({ WATCH, WATCH_SETTINGS, WATCH_ON, FISHY, NOT_ANTIVIRUS }), DECIDED_BY_APP, ...Object.values(WATCH_PROBE_LABELS)]) {
      expect(text, text).not.toMatch(BANNED_PATTERN);
    }
    expect(Object.keys(WATCH_PROBE_LABELS)).toEqual([...PROBE_IDS]);
    expect(Object.keys(WATCH.why)).toEqual(["persistence", "listener", "guard", "remote", "admin", "dns", "backup", "app", "shell", "exposure"]);
    expect(Object.keys(FISHY.gate.body)).toEqual(["guard", "remote", "admin", "backup", "exposure"]);
  });

  it("the headlines and the notification tail equal the core fixture Rust reads", () => {
    const cases = JSON.parse(readFileSync(WATCH_CASES_FILE, "utf8")) as { headlines: Record<string, string>; notifyTail: string; statusWords: Record<string, string> };
    expect(cases.headlines).toEqual(FISHY.noticed.headline);
    expect(cases.notifyTail).toBe(FISHY.notifyTail);
    expect(cases.statusWords).toEqual({ calm: WATCH.calm, look: WATCH.look, lookOne: WATCH.lookOne, lookMany: WATCH.lookMany, act: WATCH.act });
  });

  it("every title, headline, gate body, expert row, why line and the first-run line read under 1.6 syllables per word", () => {
    const perString = [
      FISHY.gate.title,
      FISHY.disconnect.title,
      FISHY.stop.title,
      FISHY.eradicate.title,
      FISHY.experts.title,
      FISHY.recover.title,
      ...Object.values(FISHY.noticed.headline),
      ...Object.values(FISHY.gate.body),
      ...Object.values(FISHY.experts.rows).map((row) => row.text),
      ...Object.values(WATCH.why),
      WATCH.firstRun,
    ];
    expect(perString.length).toBe(6 + 10 + 5 + 12 + 10 + 1);
    for (const text of perString) expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
  });

  it("every body sentence reads under 1.6 syllables per word, scored whole", () => {
    const bodies = [
      FISHY.noticed.body,
      FISHY_PANES.disconnect.body,
      FISHY_PANES.disconnect.bodyWired,
      FISHY.disconnect.keepOn,
      FISHY.stop.body,
      FISHY.stop.bodyNoEntry,
      FISHY.eradicate.body,
      FISHY.eradicate.moveBody,
      FISHY.noticed.appNote,
      FISHY.disconnect.effect,
      FISHY.recover.body,
      FISHY.recover.condition,
      FISHY.evidence,
      FISHY.lessons,
      CONNECT.disclaimer,
      CONNECT.body,
      CHAT.stillChecking,
    ];
    for (const text of bodies) expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
  });

  /* Iteration 5 section 6: the disclaimer at connect time replaces the badge, so no fixed string of this file says the old words. */
  it("the connect disclaimer is the spec's sentence, and no exported string says Not verified or Written by", () => {
    expect(CONNECT.disclaimer).toBe("No key to paste: it runs on the AI you pick, and I don't check what it writes.");
    // Section 4's cut list: one sentence, "your Mac's name", the disclaimer beside it carries the rest.
    expect(CONNECT.body).toBe("Your AI gets a short summary of each Mac check. You choose if it can read mail text for an email review.");
    const all = strings(Object.fromEntries(Object.entries(copy).filter(([, v]) => typeof v !== "function")));
    for (const text of all) {
      expect(text, text).not.toContain("Not verified");
      expect(text, text).not.toContain("Written by");
    }
  });

  it("every primary is at or under 28 characters", () => {
    const primaries: string[] = [];
    const walk = (value: unknown) => {
      if (typeof value !== "object" || value === null) return;
      for (const [key, v] of Object.entries(value)) {
        if (key.startsWith("primary") && typeof v === "string") primaries.push(v);
        else walk(v);
      }
    };
    walk({ FISHY, ACCEPT });
    // The five fishy primaries plus ACCEPT.primary; the pane screens use FIX.showWhere.
    expect(primaries.length).toBe(6);
    for (const text of primaries) expect(text.length, text).toBeLessThanOrEqual(28);
  });

  it("the source lines name a source and a step, and the exempt strings are what they are", () => {
    for (const source of [FISHY.noticed.source, FISHY.disconnect.source, FISHY.disconnect.keepOnSource, FISHY.stop.source, FISHY.eradicate.source, FISHY.recover.source, WATCH.sourceAct]) {
      expect(source).toMatch(/SANS|CISA|NIST|Apple/);
    }
    expect(FISHY.noticed.ransom).toBe("I saw a message asking for money");
    expect(FISHY.experts.more).toBe("More experts suggest");
    expect(FISHY.experts.primary).toBe("Done");
  });
});

/* DESKTOP region: the three new fishy kinds and the "What I watch" screen (docs/design/DESIGN-THREATS-V2.md sections 4 and 9). */
describe("threats v2 copy", () => {
  it("the three headlines, why lines, the gate body, the signature words and the three expert rows are the spec's", () => {
    expect(FISHY.noticed.headline.app).toBe("A new app needs a signature review");
    expect(FISHY.noticed.headline.shell).toBe("A hidden file that runs at start-up changed");
    expect(FISHY.noticed.headline.exposure).toBe("Your Mac is sharing more than before");
    expect(WATCH.why.app).toBe("Check new apps with a source you trust before you open them.");
    expect(WATCH.why.shell).toBe("Bad software hides there so it runs again and again.");
    expect(WATCH.why.exposure).toBe("Each thing shared is one more way in.");
    expect(FISHY.gate.body.exposure).toBe("A sharing setting was switched on at {time}.");
    expect(FISHY.noticed.changedAt).toBe("changed at {time}");
    expect(FISHY.signature).toEqual({
      apple: "from Apple",
      app_store: "from the App Store",
      developer_id: "signed by its maker",
      adhoc: "signed by no one macOS knows",
      unsigned: "not signed",
      invalid: "its signature is broken",
    });
    expect(Object.keys(FISHY.experts.rows)).toEqual(["passwords", "devices", "twoFactor", "restore", "doNotPay", "reinstall", "report", "update", "lockdown", "limitAirdrop", "stopSharing", "getHelp"]);
    expect(FISHY.experts.rows.limitAirdrop.details).toBe("Apple macOS 26 Benchmark, section 2.3.1.1.");
    expect(FISHY.experts.rows.stopSharing.details).toBe("Apple macOS 26 Benchmark, section 2.3.3.7.");
    expect(FISHY.experts.rows.getHelp.details).toBe("CISA, Recovering from a Trojan Horse or Virus, step 1.");
  });

  it("every COVERAGE string, the signature words and the three expert rows pass the banned list, with no em-dash", () => {
    const all = [...strings(COVERAGE), ...Object.values(FISHY.signature), ...strings(FISHY.experts.rows.limitAirdrop), ...strings(FISHY.experts.rows.stopSharing), ...strings(FISHY.experts.rows.getHelp)];
    expect(all.length).toBeGreaterThan(40);
    for (const text of all) {
      expect(text, text).not.toMatch(BANNED_PATTERN);
      expect(text, text).not.toContain("—");
    }
  });

  it("the headlines, why lines, gate body, the intros and the ten gap sentences read under 1.6 syllables per word", () => {
    const perString = [
      FISHY.noticed.headline.app,
      FISHY.noticed.headline.shell,
      FISHY.noticed.headline.exposure,
      WATCH.why.app,
      WATCH.why.shell,
      WATCH.why.exposure,
      FISHY.gate.body.exposure,
      COVERAGE.intro,
      COVERAGE.introOff,
      COVERAGE.introUnlicensed,
      ...Object.values(COVERAGE.gaps).flat(),
    ];
    expect(perString.length).toBe(3 + 3 + 1 + 3 + 10);
    for (const text of perString) expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
  });

  it("the reason keys are the check-up's plus the two watch-only words, the groups are the five controls, the intervals the three", () => {
    expect(Object.keys(COVERAGE.reason)).toEqual([...Object.keys(UNKNOWN_REASON_LABELS), "unsigned_build", "spotlight_off"]);
    expect(Object.keys(COVERAGE.groups)).toEqual(["firewalls", "settings", "access", "malware", "updates"]);
    expect(Object.keys(COVERAGE.interval)).toEqual(["15", "60", "240"]);
    expect(Object.keys(COVERAGE.gaps)).toEqual(["sockets", "browsers", "btm", "realtime", "privacy"]);
    for (const gap of Object.values(COVERAGE.gaps)) expect(gap).toHaveLength(2);
    expect(COVERAGE.intro).toContain("{interval}");
    expect(COVERAGE.title).toBe("What I watch");
    expect(COVERAGE.turnOn.length).toBeLessThanOrEqual(28);
  });
});

/* JOURNAL region (Session A): the export legend's five gap sentences are the coverage screen's first lines, so the file and the screen cannot drift. */
describe("journal legend", () => {
  it("each gap sentence in packages/core/fixtures/journal-legend.json equals COVERAGE.gaps[key][0]", () => {
    const file = join(__dirname, "..", "..", "..", "..", "packages", "core", "fixtures", "journal-legend.json");
    const legend = JSON.parse(readFileSync(file, "utf8")) as { gaps: Record<string, string> };
    expect(Object.keys(legend.gaps)).toEqual(Object.keys(COVERAGE.gaps));
    for (const [key, sentences] of Object.entries(COVERAGE.gaps)) expect(legend.gaps[key], key).toBe(sentences[0]);
  });
});

/* JOURNAL region (Session B): the "What did you check?" block (docs/design/DESIGN-JOURNAL.md section 5). */
describe("journal chat copy", () => {
  const { JOURNAL } = copy;

  it("every string, the areas included, passes the banned list with no em-dash and no exclamation mark", () => {
    const all = strings(JOURNAL);
    expect(all.length).toBeGreaterThan(30);
    for (const text of all) {
      expect(text, text).not.toMatch(BANNED_PATTERN);
      expect(text, text).not.toContain("—");
      expect(text, text).not.toContain("!");
    }
  });

  it("the sentences read under 1.6 syllables per word, the templates scored as written", () => {
    const perString = [JOURNAL.lead, JOURNAL.empty, JOURNAL.checkup, JOURNAL.checkupNone, JOURNAL.unreadable, JOURNAL.watch, JOURNAL.watchOff, JOURNAL.watchOffRan, JOURNAL.fixes, JOURNAL.fixesNone, JOURNAL.fixesNotHeld, JOURNAL.calls, JOURNAL.callsNone, JOURNAL.gapsLead, JOURNAL.exportHint, JOURNAL.todayAt];
    expect(perString.length).toBe(16);
    for (const text of perString) expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
  });

  it("the chip is the spec's and fits, the fixed strings are pinned and the templates keep their placeholders", () => {
    expect(JOURNAL.chip).toBe("What did you check?");
    expect(JOURNAL.chip.length).toBeLessThanOrEqual(25);
    expect(JOURNAL.lead).toBe("Here is what I checked.");
    expect(JOURNAL.empty).toBe("I haven't kept a log yet. Run a check-up and I'll have one.");
    expect(JOURNAL.checkupNone).toBe("I haven't run a full check yet.");
    expect(JOURNAL.watchOff).toBe("The menu bar watch is off, so nothing was checked in between.");
    expect(JOURNAL.fixesNone).toBe("Nothing was fixed in Talos in the last 30 days.");
    expect(JOURNAL.callsNone).toBe("Your AI was not asked.");
    expect(JOURNAL.gapsLead).toBe("What I can't see:");
    expect(JOURNAL.exportHint).toBe("You can save the whole log from Settings.");
    expect(JOURNAL.openSettings).toBe("Open Settings");
    for (const token of ["{when}", "{n}", "{of}"]) expect(JOURNAL.checkup).toContain(token);
    expect(JOURNAL.unreadable).toContain("{list}");
    for (const token of ["{n}", "{times}", "{d}", "{days}", "{c}", "{changes}"]) {
      expect(JOURNAL.watch).toContain(token);
      expect(JOURNAL.watchOffRan).toContain(token);
    }
    expect(JOURNAL.fixes).toContain("{n}");
    expect(JOURNAL.fixesNotHeld).toContain("{n}");
    for (const token of ["{n}", "{times}", "{w}", "{c}", "{k}"]) expect(JOURNAL.calls).toContain(token);
    expect(JOURNAL.todayAt).toContain("{time}");
    expect(JOURNAL.units).toEqual({ time: ["time", "times"], day: ["day", "days"], change: ["change", "changes"] });
  });

  it("the areas cover the 17 sections in order, reword three labels and keep the rest", () => {
    expect(Object.keys(JOURNAL.areas)).toEqual([...SECTION_KEYS]);
    expect(JOURNAL.areas.passwordPolicy).toBe("Password settings");
    expect(JOURNAL.areas.ssh).toBe("Login keys");
    expect(JOURNAL.areas.browsers).toBe("Browser add-ons");
    for (const text of Object.values(JOURNAL.areas)) {
      expect(text, text).not.toMatch(/policy|SSH/i);
      expect(text, text).not.toMatch(BANNED_PATTERN);
    }
  });
});

describe("accept copy", () => {
  it("the offer, the strip and the END string carry no banned word and never the word accept", () => {
    const all = [...strings({ ACCEPT }), END.chosen, chosenLine(1), chosenLine(2)];
    expect(all.length).toBeGreaterThan(10);
    for (const text of all) {
      expect(text, text).not.toMatch(BANNED_PATTERN);
      expect(text, text).not.toMatch(/\baccept/i);
    }
    for (const text of strings({ END })) expect(text, text).not.toMatch(/\baccept/i);
  });

  it("the strings a person reads whole stay under 1.6 syllables per word", () => {
    const perString = [ACCEPT.offer, ACCEPT.strip, END.chosen, chosenLine(1), chosenLine(2)];
    for (const text of perString) expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
  });

  it("the primary and the undo fit a button, and the fixed strings are the spec's", () => {
    expect(ACCEPT.primary.length).toBeLessThanOrEqual(28);
    expect(ACCEPT.undo.length).toBeLessThanOrEqual(28);
    expect(ACCEPT.primary).toBe("No, keep asking");
    expect(ACCEPT.link).toBe("Leave it alone, I know the risk");
    expect(ACCEPT.pill).toBe("Left alone");
    expect(ACCEPT.undo).toBe("Ask me again");
    expect(END.chosen).toBe("Things you chose to leave");
    expect(chosenLine(1)).toBe("1 thing you chose to leave still counts.");
    expect(chosenLine(2)).toBe("2 things you chose to leave still count.");
    expect(ACCEPT.strip).toContain("{date}");
  });
});

describe("activity copy", () => {
  it("has one participle per catalogue verb and no extra", () => {
    const verbs = [...new Set(MACOS_CATALOG.rules.map((r) => r.guided.verb))].sort();
    expect([...Object.keys(ACTIVITY.verbs)].sort()).toEqual(verbs);
    for (const participle of Object.values(ACTIVITY.verbs)) expect(participle).toMatch(/ing\b/);
  });

  it("keeps the placeholders the renderer substitutes, and the one-thing row whole", () => {
    expect(ACTIVITY.rows.batchAdmin).toContain("{n}");
    expect(ACTIVITY.rows.batchAdminOne).toBe("Fixing 1 thing");
    expect(ACTIVITY.rows.batchAdminOne).not.toContain("{n}");
    expect(ACTIVITY.words.running).toContain("{i}");
    expect(ACTIVITY.words.running).toContain("{n}");
  });

  it("keeps every state word lower-case, with no em-dash or exclamation mark anywhere", () => {
    for (const word of Object.values(ACTIVITY.words)) expect(word).toBe(word.toLowerCase());
    const all = strings(ACTIVITY);
    expect(all.length).toBeGreaterThan(20);
    for (const text of all) {
      expect(text, text).not.toContain("\u2014");
      expect(text, text).not.toContain("!");
    }
  });
});

describe("chat copy", () => {
  it("has no banned word, no em-dash and no exclamation mark anywhere in CHAT", () => {
    const all = strings(CHAT);
    expect(all.length).toBeGreaterThan(60);
    for (const text of all) {
      expect(text, text).not.toMatch(BANNED_PATTERN);
      expect(text, text).not.toContain("\u2014");
      expect(text, text).not.toContain("!");
    }
  });

  it("the sentences a person reads whole stay under 1.6 syllables per word", () => {
    const perString = [CHAT.guard, CHAT.busyExplain, CHAT.laterNoCard, CHAT.couldNotUse, CHAT.tooLong, CHAT.outside, CHAT.noticedNoTime, CHAT.actHeadline, CHAT.moreLocked, CHAT.moreLockedOne, CHAT.acceptBody, CHAT.accepted, CHAT.staleDone, CHAT.staleWaiting, CHAT.lockHeadline, CHAT.watchBody, CHAT.leftMidTurn, CHAT.progressPreparing, CHAT.progressPrompting];
    expect(perString.length).toBe(19);
    for (const text of perString) expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
  });

  it("every chip is at or under 25 characters and every primary at or under 28", () => {
    for (const chip of Object.values(CHAT.chips)) expect(chip.length, chip).toBeLessThanOrEqual(25);
    // CHAT LINES region: the three fixed-answer chips and the week's join the eight.
    expect(Object.keys(CHAT.chips).length).toBe(12);
    for (const text of [CHAT.changeAiPrimary, CHAT.chips.checkAgain]) expect(text.length, text).toBeLessThanOrEqual(28);
  });

  /* Iteration 5 section 8: the recipe card's strings, one chip in place of two. */
  it("the recipe strings are the spec's, read under 1.6 syllables per word and carry no banned word", () => {
    expect(CHAT.chips.doItForMe).toBe("Do it for me");
    expect(CHAT.chips.doItForMe.length).toBeLessThanOrEqual(20);
    expect(CHAT.chips).not.toHaveProperty("doThemAll");
    expect(CHAT.chips).not.toHaveProperty("fixWhatYouCan");
    expect(RECIPE.title).toBe("I can fix these now.");
    expect(ACTIVITY.recipe.rest).toBe("The rest come one at a time.");
    expect(ACTIVITY.recipe.rest.length).toBe(28);
    for (const text of [RECIPE.title, RECIPE.then, ACTIVITY.recipe.rest, CHAT.chips.doItForMe]) {
      expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
      expect(text, text).not.toMatch(BANNED_PATTERN);
      expect(text, text).not.toContain("\u2014");
    }
  });

  it("the state words and the activity rows are ACTIVITY's by reference, never a second copy", () => {
    expect(CHAT.word).toBe(ACTIVITY.words);
    expect(CHAT.activity.watching).toBe(ACTIVITY.rows.watching);
    expect(CHAT.activity.watchCheck).toBe(ACTIVITY.rows.watchCheck);
  });

  it("the templates keep their placeholders and the spec's fixed strings", () => {
    expect(CHAT.left).toContain("{n}");
    expect(CHAT.calls).toContain("{n}");
    expect(CHAT.actHeadline).toContain("{headline}");
    expect(CHAT.moreLocked).toContain("{n}");
    expect(CHAT.placeholder).toBe("Ask me, or tell me what to do.");
    expect(CHAT.guard).toBe("I can't read file paths or instructions. Say it in words.");
    expect(CHAT.newMessages).toBe("New messages");
  });

  /* P0 (DESIGN-SIMPLE section 9): the first run, the stopped line and the progress line. */
  it("the first run is the welcome's sentence and Check my Mac, the stopped line is reworded, and the progress line counts the areas", () => {
    expect(FIRST_RUN.body).toBe("I'll look at your Mac's safety settings and tell you how it stands. Nothing leaves your Mac.");
    expect(FIRST_RUN.button).toBe("Check my Mac");
    expect(FIRST_RUN.button.length).toBe(12);
    expect(STOPPED.title).toBe("I stopped before the end.");
    expect(syllablesPerWord(STOPPED.title)).toBeLessThanOrEqual(1.6);
    expect(CHAT.progress).toContain("{n}");
    expect(CHAT.progress).toContain("{m}");
    expect(CHAT.progressPreparing).toBe("Nearly done.");
    expect(CHAT.progressPrompting).toBe("macOS is asking whether Talos Labs may read your login items.");
    for (const text of [FIRST_RUN.body, FIRST_RUN.button, STOPPED.title, STOPPED.button, CHAT.progress, CHAT.progressPreparing, CHAT.progressPrompting]) {
      expect(text, text).not.toMatch(BANNED_PATTERN);
      expect(text, text).not.toContain(String.fromCodePoint(0x2014));
    }
    for (const text of [FIRST_RUN.button, STOPPED.button]) expect(text.length, text).toBeLessThanOrEqual(28);
  });

  it("waitingKey and remoteOf cover every provider and land on a CHAT or EXPLAIN key", () => {
    for (const provider of PROVIDERS) {
      expect(CHAT.stillWaiting[waitingKey(provider)]).toMatch(/Still/);
      expect(EXPLAIN.limit[remoteOf(provider)]).toMatch(/allowance/);
    }
    expect(waitingKey("claude")).toBe("claude_plan");
    expect(waitingKey("ollama")).toBe("apple");
    // The person's own server may be on another machine, so it never reads as "on this Mac".
    expect(waitingKey("local_server")).toBe("local_server");
    expect(CHAT.stillWaiting.local_server).not.toMatch(/this Mac/);
    expect(remoteOf("claude")).toBe("claude_plan");
    expect(remoteOf("apple")).toBe("chatgpt");
  });
});

/* CHAT LINES region (DESIGN-HOME-V2 section 3): the lines per panel state, the three chips, the no-AI strings and the look card's link. */
/* DESIGN-TIERS 1.11: the free version's strings. */
describe("free version copy", () => {
  const { RESULT } = copy;
  it("the strings are the design's", () => {
    expect(STOPPED.button).toBe("Start again");
    expect(RESULT.showHow).toBe("Show me how");
    expect(RESULT.lockedAlone).toBe("All {n} are in the full version.");
    expect(RESULT.lockedAloneOne).toBe("It is in the full version.");
    expect(RESULT.asideLocked).toBe("{n} more in the full version.");
    expect(RESULT.asideLockedOne).toBe("1 more in the full version.");
    expect(CHAT.moreLocked).toBe("{n} more things to fix in the full version.");
    expect(CHAT.moreLockedOne).toBe("1 more thing to fix in the full version.");
    expect(CHAT.listLocked).toBe("All {n} things to fix are in the full version.");
    expect(CHAT.listLockedOne).toBe("The one thing to fix is in the full version.");
    expect(CHAT.urgentNone).toBe("Nothing is urgent right now.");
    expect(CHAT.lines.doItFree).toBe("I fix things for you in the full version.");
    expect(ACTIVITY.refuse.full_version_recheck).toBe("Checking again is in the full version. I check everything each time you open me.");
    expect(ACTIVITY.writeUp.locked).toEqual({
      todo: { one: "1 more thing to fix is not listed in the free version.", many: "{n} more things to fix are not listed in the free version." },
      aside: { one: "1 more set aside is not listed in the free version.", many: "{n} more set aside are not listed in the free version." },
    });
  });

  it("the strings with no number read under 1.6 syllables per word, with no banned word and no price", () => {
    for (const text of [STOPPED.button, RESULT.showHow, RESULT.lockedAloneOne, CHAT.listLockedOne, CHAT.urgentNone, CHAT.lines.doItFree, ACTIVITY.refuse.full_version_recheck]) {
      expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
      expect(text, text).not.toMatch(BANNED_PATTERN);
      expect(text, text).not.toMatch(/€|EUR|\$|price|every fix/i);
    }
  });
});

describe("chat lines copy", () => {
  const NEVER = /\b(safe|secure|protected|clean|fine)\b/i;
  const { BATCH, SHOW } = copy;

  it("every new sentence reads under 1.6 syllables per word, with no banned word, no never-word, no em-dash and no exclamation mark", () => {
    const perString = [...CHAT.lines.ready, ...CHAT.lines.diagnosing, CHAT.lines.diagnosedIncomplete, CHAT.lines.result.replace("{n}", "8").replace("{headline}", "your disk is not locked"), CHAT.lines.resultCalm.replace("{n}", "8"), CHAT.lines.resultNone, CHAT.lines.resultIncomplete, CHAT.lines.tick, CHAT.lines.working, CHAT.lines.done.replace("{n}", "3"), ...[SHOW.button, BATCH.button].flatMap((button) => [CHAT.lines.ticked.replace("{button}", button), CHAT.lines.tickedAlready.replace("{button}", button)]), CHAT.lines.nextInPanel, CHAT.listEmpty, CHAT.showInList, CHAT.lookLead.replace("{time}", "13:58"), CHAT.lookLink, CHAT.waitForResult, CHAT.placeholderNoAi, CHAT.noAi, CHAT.connectLine, CHAT.connectLink, CHAT.leavesMac, CHAT.remindWhich, CHAT.urgentNone, CHAT.lines.doItFree, CHAT.listLockedOne];
    expect(perString.length).toBe(31);
    for (const text of perString) {
      expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
      expect(text, text).not.toMatch(BANNED_PATTERN);
      expect(text, text).not.toMatch(NEVER);
      expect(text, text).not.toContain("\u2014");
      expect(text, text).not.toContain("!");
    }
    // The never-words also hold over the look card's headlines and why lines, which the chat draws.
    for (const text of [...Object.values(FISHY.noticed.headline), ...Object.values(WATCH.why), ...strings(CHAT)]) expect(text, text).not.toMatch(NEVER);
  });

  it("the three chips and the week's are at or under 25 characters and pinned to the design", () => {
    expect(CHAT.chips.whatRead).toBe("What will you read?");
    expect(CHAT.chips.leavesMac).toBe("Does this leave my Mac?");
    expect(CHAT.chips.whatReading).toBe("What are you reading?");
    expect(CHAT.chips.yourWeek).toBe(DAILY.week);
    for (const text of [CHAT.chips.whatRead, CHAT.chips.leavesMac, CHAT.chips.whatReading, CHAT.chips.yourWeek]) expect(text.length, text).toBeLessThanOrEqual(25);
    expect(CHAT.connectLink.length).toBeLessThanOrEqual(28);
  });

  it("the pinned lines are the design's and the templates keep their placeholders; the fishy link is untouched", () => {
    expect(CHAT.lines.ready).toEqual(["Hello. Tap Check my Mac and I'll look at your settings.", "You can ask me things here at any time."]);
    expect(CHAT.lines.diagnosing).toEqual(["I'm reading your Mac now. It takes about a minute.", "Ask me things while I work."]);
    expect(CHAT.lines.result).toBe("I found {n} things. One is urgent: {headline}.");
    expect(CHAT.lines.tick).toBe("Choose Guide me to review the next steps.");
    expect(CHAT.lines.working).toBe("On it. I'll say when each one is done.");
    expect(CHAT.lines.done).toBe("{n} fixed. The rest need a tap from you, one at a time, in your check-up.");
    expect(CHAT.lines.ticked).toBe("All ticked. Tap {button} when you're ready.");
    expect(CHAT.lines.tickedAlready).toBe("They are all ticked. Tap {button}.");
    expect(CHAT.lines.nextInPanel).toBe("The next one is waiting in your check-up.");
    expect(CHAT.listEmpty).toBe("Nothing to fix right now. Ask me again after the next check.");
    expect(CHAT.showInList).toBe("Show me in the list");
    expect(CHAT.lookLead).toBe("Something to look at. I saw this at {time}. I have not deleted anything.");
    expect(CHAT.lookLink).toBe("I know, leave it");
    expect(CHAT.waitForResult).toBe("I'll answer that once the check is done.");
    expect(CHAT.placeholderNoAi).toBe("Ask what is urgent, or what I checked.");
    expect(CHAT.noAi).toBe("I can answer that once your AI is connected.");
    expect(CHAT.connectLine).toBe("Connect your AI to ask me things from here.");
    expect(CHAT.connectLink).toBe("Connect my AI");
    expect(CHAT.readingNow).toBe("Right now: {area}. {n} of {m} areas done.");
    expect(CHAT.leavesMac).toBe("No. Nothing leaves your Mac.");
    expect(FISHY.noticed.link).toBe("This is fine, I know it");
    // The chat never says left or above: the panel is beside it at 1100 and under it at 900.
    for (const text of [CHAT.lines.tick, CHAT.lines.working, CHAT.lines.done, CHAT.lines.ticked, CHAT.lines.tickedAlready, CHAT.lines.nextInPanel, CHAT.showInList]) expect(text).not.toMatch(/\b(left|above|below|right)\b/i);
  });
});

/* AGENT part B region: the rest of the ACTIVITY block (docs/design/DESIGN-AGENT.md section 4 "Copy"). */
describe("agent copy", () => {
  it("every ACTIVITY string passes the banned list with no em-dash and no exclamation mark", () => {
    const all = strings(ACTIVITY);
    expect(all.length).toBeGreaterThan(70);
    for (const text of all) {
      expect(text, text).not.toMatch(BANNED_PATTERN);
      expect(text, text).not.toContain("—");
      expect(text, text).not.toContain("!");
    }
  });

  it("the sentences a person reads whole stay under 1.6 syllables per word; the chips, rows, labels and time lines are exempt", () => {
    const perString = [
      ...Object.values(ACTIVITY.investigate),
      ACTIVITY.plan.lead,
      ACTIVITY.closer.headline,
      ACTIVITY.closer.already,
      ...Object.values(ACTIVITY.remind),
      ACTIVITY.writeUp.lead,
      ACTIVITY.writeUp.failed,
      ACTIVITY.writeUp.copyFailed,
      ...Object.values(ACTIVITY.whatIf),
      ...Object.values(ACTIVITY.refuse),
    ];
    expect(perString.length).toBe(6 + 1 + 2 + 3 + 3 + 3 + 12);
    for (const text of perString) expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
  });

  it("chips at or under 25 characters, the copy primary at or under 28, and never a second Do it for me or Check again", () => {
    for (const chip of Object.values(ACTIVITY.chips)) expect(chip.length, chip).toBeLessThanOrEqual(25);
    expect(Object.keys(ACTIVITY.chips)).toEqual(["lookInto", "watchCloser", "remindTomorrow", "remindSunday", "writeUp", "whatIf"]);
    expect(ACTIVITY.writeUp.copy.length).toBeLessThanOrEqual(28);
    expect(Object.values(ACTIVITY.chips)).not.toContain(CHAT.chips.doItForMe);
    expect(Object.values(ACTIVITY.chips)).not.toContain(CHAT.chips.checkAgain);
  });

  it("the templates keep their placeholders and the spec's fixed strings are pinned", () => {
    expect(ACTIVITY.investigate.look).toContain("{n}");
    expect(ACTIVITY.rows.more).toContain("{n}");
    expect(ACTIVITY.plan.progress).toContain("{done}");
    expect(ACTIVITY.plan.progress).toContain("{of}");
    expect(ACTIVITY.closer.until).toContain("{time}");
    expect(ACTIVITY.remind.tomorrow).toContain("{headline}");
    expect(ACTIVITY.remind.sunday).toContain("{headline}");
    expect(ACTIVITY.remind.due).toContain("{headline}");
    expect(ACTIVITY.writeUp.title).toContain("{date}");
    expect(ACTIVITY.whatIf.cost).toContain("{p}");
    expect(ACTIVITY.rows.waitingForYou).toBe("Waiting for you");
    expect(ACTIVITY.rows.anotherDay).toBe("Another day");
    expect(ACTIVITY.plan.progress).toBe("{done} of {of} done");
    expect(ACTIVITY.closer.headline).toBe("Watch this closer for an hour");
    expect(ACTIVITY.remind.due).toBe("You asked me to bring this up today: {headline}.");
    expect(ACTIVITY.writeUp.lead).toBe("A plain summary you can send. No file names or settings paths.");
    expect(ACTIVITY.writeUp.copy).toBe("Copy it");
    expect(ACTIVITY.whatIf.critical).toBe("This is the one that would hurt most.");
    expect(ACTIVITY.refuse.no_item).toBe("I can't look closer at that one. I'll keep checking the usual way.");
    // Section 11 point 11: the item is on screen, so the line must not read as a missing item.
    expect(ACTIVITY.refuse.no_item).not.toMatch(/missing|gone|no such/);
    expect(ACTIVITY.refuse.watch_off_closer).toBe("The menu bar watch is off. Turn it on in Settings to watch closer.");
    expect(ACTIVITY.refuse.full_version_closer).toBe("Watching from the menu bar is in the full version.");
    expect(ACTIVITY.chips.watchCloser).toBe("Watch closer");
    expect(ACTIVITY.chips.remindTomorrow).toBe("Ask again tomorrow");
    expect(ACTIVITY.refuse.cap_reached).toBe("No more close looks today. I'll check the usual way until tomorrow.");
    expect(ACTIVITY.chips.whatIf).toBe("What if I leave it?");
    expect(Object.keys(ACTIVITY.writeUp.quote)).toEqual(["chatgpt", "claude_plan", "claude", "apple", "ollama"]);
    for (const quote of Object.values(ACTIVITY.writeUp.quote)) expect(quote).toMatch(/wrote this:$/);
    for (const quote of Object.values(ACTIVITY.writeUp.quote)) expect(quote).not.toContain("Not verified");
  });
});

/* DAILY region: the daily reading's strings (docs/design/DESIGN-DAILY.md section 6). */
describe("daily copy", () => {
  it("the strings are the spec's, with the grade words and the act headlines by reference", () => {
    expect(DAILY.label).toBe("Today:");
    expect(DAILY.word).toEqual({ calm: "Calm.", look: "Worth a look.", act: "Act now.", fog: "Couldn't check.", checked: "Checked." });
    expect(DAILY.rowWord).toEqual({ calm: "Calm", look: "Worth a look", act: "Act now", checked: "·" });
    expect(DAILY.clause).toEqual({
      calm: "No change today.",
      streak: "Day {n} of nothing changed.",
      actHandled: "An act now, handled.",
      changedOne: "The watch saw 1 change today.",
      changed: "The watch saw {n} changes today.",
      checked: "The watch didn't run.",
      checkedFree: "I read it when you opened me.",
      first: "First check-up.",
      lookOne: "The watch flagged one thing.",
      look: "The watch flagged {n} things.",
      lookNone: "The watch saw a change.",
      fog: "Nothing I could read today.",
    });
    expect(DAILY.held).toBe("{n} of {m} checks held.");
    expect(DAILY.stillOpen).toBe("Still open: {headline}.");
    expect(DAILY.stillOpenCount).toBe("{n} things still open.");
    expect(DAILY.stillOpenCountOne).toBe("1 thing still open.");
    expect(DAILY.allHeld).toBe("All checks held.");
    expect(DAILY.showMe).toBe("Show me");
    expect(DAILY.noCheckup).toBe("No check-up today.");
    expect(DAILY.score).toBe("{score}, {grade}.");
    expect(DAILY.up).toBe("Up {n} since last time.");
    expect(DAILY.down).toBe("Down {n} since last time.");
    expect(DAILY.couldNotCheck).toBe("I couldn't check {n} areas.");
    expect(DAILY.fixedOne).toBe("1 thing got fixed");
    expect(DAILY.fixed).toBe("{n} things got fixed");
    expect(DAILY.changeOne).toBe("1 change");
    expect(DAILY.changes).toBe("{n} changes");
    expect(DAILY.week).toBe("Your week");
    expect(DAILY.thisWeek).toBe("This week");
    expect(DAILY.thisMonth).toBe("This month");
    expect(DAILY.back).toBe("Back");
    expect(DAILY.trendLabel).toBe("Scores over the last {n} days: {values}.");
    expect(DAILY.trendNull).toBe("no check-up");
    expect(DAILY.grade).toBe(GRADE_LABELS);
    expect(DAILY.actHeadline).toBe(FISHY.noticed.headline);
  });

  // "Checked." is the owner's literal word set (DESIGN-ITERATION-4 section 6, DAILY) and scores 2.00 on this counter, which errs long on a one-word string.
  const SYLLABLE_EXEMPT: readonly string[] = [DAILY.word.checked];

  it("every non-exempt string reads under 1.6 syllables per word, the open line scored with the dev headline", () => {
    const perString = [
      ...Object.values(DAILY.word).filter((text) => !SYLLABLE_EXEMPT.includes(text)),
      ...Object.values(DAILY.clause).map((text) => text.replace("{n}", "3")),
      DAILY.held.replace("{n}", "27").replace("{m}", "31"),
      DAILY.stillOpen.replace("{headline}", guidedFor("TL-MAC-001").headline),
      DAILY.showMe,
      DAILY.up.replace("{n}", "4"),
      DAILY.down.replace("{n}", "4"),
      DAILY.couldNotCheck.replace("{n}", "21"),
      DAILY.fixedOne,
      DAILY.fixed.replace("{n}", "3"),
      DAILY.week,
    ];
    expect(perString.length).toBe(4 + 12 + 9);
    for (const text of perString) expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
    expect(SYLLABLE_EXEMPT).toEqual(["Checked."]);
  });

  it("the links fit, nothing reassures, no em-dash, no exclamation mark, and nothing is banned", () => {
    for (const text of [DAILY.showMe, DAILY.week, DAILY.back]) expect(text.length, text).toBeLessThanOrEqual(28);
    const all = strings(DAILY);
    expect(all.length).toBeGreaterThan(40);
    for (const text of all) {
      expect(text, text).not.toMatch(/\b(safe|secure|protected|clean|fine)\b/i);
      expect(text, text).not.toContain("—");
      expect(text, text).not.toContain("!");
      expect(text, text).not.toMatch(BANNED_PATTERN);
    }
  });
});

/* AI presence region: the step-line validator's banned list is this file's list, word for word (DESIGN-AI-PRESENCE section 7). */
describe("the guided banned words in core", () => {
  it("GUIDED_BANNED_WORDS equals the local BANNED list", () => {
    expect([...GUIDED_BANNED_WORDS]).toEqual(BANNED);
  });
});

/* CHECKUP region: the check-up panel's strings (DESIGN-HOME-V2 section 2, DESIGN-SIMPLE section 9). */
describe("check-up copy", () => {
  const { BATCH, CHECKUP, RESULT } = copy;
  const NEVER = /\b(safe|secure|protected|clean|fine)\b/i;

  it("every CHECKUP, RESULT and BATCH string passes the banned list and the never-words, with no em-dash and no exclamation mark", () => {
    const all = [...strings(CHECKUP), ...strings(RESULT), ...strings(BATCH), FIRST_RUN.title, FIRST_RUN.meta];
    expect(all.length).toBeGreaterThan(45);
    for (const text of all) {
      expect(text, text).not.toMatch(BANNED_PATTERN);
      expect(text, text).not.toMatch(NEVER);
      expect(text, text).not.toContain("—");
      expect(text, text).not.toContain("!");
    }
  });

  it("the sentences a person reads whole stay under 1.6 syllables per word; the areas are labels and the lines with a number are exempt", () => {
    const perString = [
      CHECKUP.eyebrow,
      CHECKUP.diagnosingTitle,
      CHECKUP.foundSoFar,
      CHECKUP.privacy,
      CHECKUP.doneWord,
      CHECKUP.leftWithYou,
      CHECKUP.stillOpen,
      CHECKUP.checkAgain,
      CHECKUP.acceptTitle,
      CHECKUP.bar.show,
      FIRST_RUN.title,
      FIRST_RUN.meta,
      RESULT.titleNone.replace("{grade}", "At risk"),
      RESULT.urgent,
      RESULT.urgentOne,
      RESULT.noteShow,
      RESULT.notePassword,
      RESULT.noteChoice,
      RESULT.closingAll,
      BATCH.thenLabel,
      BATCH.walkLead.replace("{n}", "3"),
      BATCH.walkLeadOne,
      BATCH.walkTitle.replace("{n}", "3"),
      BATCH.walkTitleOne,
    ];
    expect(perString.length).toBe(24);
    for (const text of perString) expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
  });

  it("the primaries fit a button and the chips a pill", () => {
    for (const text of [FIRST_RUN.button, STOPPED.button, CHECKUP.checkAgain, BATCH.button, CHAT.chips.leaveAlone, ACCEPT.primary]) expect(text.length, text).toBeLessThanOrEqual(28);
    expect(CHAT.chips.leaveAlone.length).toBeLessThanOrEqual(25);
    expect(RESULT.unlock).toBe("Unlock");
  });

  it("the permission line is the design's (DESIGN-SIMPLE section 2) and its way outs fit a link", () => {
    const { PERMISSION } = copy;
    expect(PERMISSION.line).toBe("I couldn't check your web browser. macOS needs one switch flipped.");
    for (const text of [PERMISSION.line, PERMISSION.opened, PERMISSION.where, PERMISSION.granted, PERMISSION.nearly, PERMISSION.reopenBody]) {
      expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
      expect(text, text).not.toMatch(BANNED_PATTERN);
      expect(text, text).not.toMatch(NEVER);
      expect(text, text).not.toContain("\u2014");
    }
    for (const text of [PERMISSION.button, PERMISSION.reopen]) expect(text.length, text).toBeLessThanOrEqual(28);
  });

  it("the 17 areas are the mock's nouns, keyed by section in order", () => {
    expect(Object.keys(CHECKUP.areas)).toEqual([...SECTION_KEYS]);
    expect(Object.values(CHECKUP.areas)).toEqual(["Disk lock", "Firewall", "App and system protection", "Malware protection", "Software updates", "Screen lock", "User accounts", "Password settings", "Open network ports", "Remote access", "File sharing", "Background programs", "Login items", "Backups", "Browser add-ons", "Login keys", "Files with saved passwords"]);
  });

  it("the pinned strings are the design's, no line promises the password dialog and the templates keep their placeholders", () => {
    expect(FIRST_RUN.title).toBe("Let's check your Mac.");
    expect(FIRST_RUN.meta).toBe("About a minute. You can stop at any time.");
    expect(CHECKUP.eyebrow).toBe("Your check-up");
    expect(CHECKUP.diagnosingTitle).toBe("Checking your Mac.");
    expect(CHECKUP.progressAreas).toBe("Reading {m} areas. {n} of {m} done.");
    expect(CHECKUP.privacy).toBe("Nothing leaves your Mac. I read settings, never your files.");
    expect(CHECKUP.toFix).toBe("{n} to fix");
    expect(CHECKUP.walkMeta).toBe("{i} of {n} · {note}");
    expect(CHECKUP.since).toEqual({ lead: "Since last time:", fixed: "{n} fixed", fixedOne: "1 fixed", appeared: "{n} new", appearedOne: "1 new" });
    expect(CHECKUP.bar).toEqual({ title: "{n} things to fix · {grade}", titleOne: "1 thing to fix · {grade}", titleNone: "Nothing to fix · {grade}", titleAside: "{n} wait on you · {grade}", titleAsideOne: "1 waits on you · {grade}", ticked: "{n} ticked", urgent: "{n} urgent", show: "Show the list" });
    expect(RESULT.title).toBe("{n} things to fix. Your Mac: {grade}.");
    expect(RESULT.titleOne).toBe("1 thing to fix. Your Mac: {grade}.");
    expect(RESULT.titleUnscored).toBe("{n} things to fix.");
    expect(RESULT.urgent).toBe("One of these is urgent.");
    expect(RESULT.urgentOne).toBe("This one is urgent.");
    expect([RESULT.noteShow, RESULT.notePassword, RESULT.noteChoice]).toEqual(["I'll show you where", "needs a password", "needs a choice"]);
    // No V1 fix asks for the password (docs/design/DESIGN-V1-NO-ADMIN.md).
    expect("password" in RESULT).toBe(false);
    expect("password" in BATCH).toBe(false);
    expect(RESULT.closing).toBe("{f} fixed, {o} still open.");
    expect(RESULT.closingNone).toBe("Nothing fixed, {o} still open.");
    expect(BATCH.title).toBe("Fixing {n} things.");
    expect(BATCH.done).toBe("Done. {n} things fixed.");
    expect(BATCH.thenLabel).toBe("Then, one at a time");
    expect(BATCH.walkLead).toBe("Now the {n} that need you, one at a time.");
    expect(BATCH.walkTitle).toBe("{n} need you.");
    expect(BATCH.walkTitleOne).toBe("One needs you.");
    // No key may start with "primary": the fishy count above walks that prefix.
    for (const key of [...Object.keys(CHECKUP), ...Object.keys(RESULT), ...Object.keys(BATCH)]) expect(key.startsWith("primary"), key).toBe(false);
  });
});

/* The counts and navigation pass (the owner's report of 2026-10-19): every new string, filled the way it is drawn. */
describe("counts and navigation copy", () => {
  const { CHECKUP, RESULT, FIX, PERMISSION, SHOW, BATCH } = copy;
  const NEVER = /\b(safe|secure|protected|clean|fine)\b/i;
  const filled = [
    RESULT.closingLater.replace("{n}", "3"),
    RESULT.closingLaterOne,
    RESULT.setAside.replace("{n}", "3"),
    RESULT.setAsideOne,
    RESULT.heldBy.replace("{grade}", GRADE_LABELS.at_risk).replace("{headline}", "your disk is not locked"),
    CHAT.lines.tick.replace("{button}", BATCH.button),
    CHAT.lines.tick.replace("{button}", SHOW.button),
  ];
  const labels = [CHECKUP.bar.titleOne.replace("{grade}", "Fair"), CHECKUP.bar.titleNone.replace("{grade}", "Fair"), END.fullCheckUp, FIX.seeIfItWorked, PERMISSION.button, ACTIVITY.links.settings, BACK_LABELS.overview, BACK_LABELS.finding];

  it("pins the strings", () => {
    expect(RESULT.closingLater).toBe("All done for now. {n} put off for later.");
    expect(RESULT.closingLaterOne).toBe("All done for now. 1 put off for later.");
    expect(RESULT.setAside).toBe("{n} set aside still count in the grade.");
    expect(RESULT.setAsideOne).toBe("1 set aside still counts in the grade.");
    expect(RESULT.heldBy).toBe("It can't go past {grade} while {headline}.");
    expect(END.fullCheckUp).toBe("Full check-up");
    expect(END.details).toBe("Details");
    expect(FIX.seeIfItWorked).toBe("See if it worked");
    expect(FIX.checkAgain).toBe("Check again");
    expect(PERMISSION.button).toBe("Open Full Disk Access");
    expect(ACTIVITY.links.settings).toBe("Talos Labs settings");
    expect(BACK_LABELS.overview).toBe("Full check-up");
    expect(BACK_LABELS.finding).toBe("The issue");
  });

  it("every one passes the banned list and the never-words, with no em-dash and no exclamation mark; the sentences read under 1.6", () => {
    for (const text of [...filled, ...labels]) {
      expect(text, text).not.toMatch(BANNED_PATTERN);
      expect(text, text).not.toMatch(NEVER);
      expect(text, text).not.toContain("\u2014");
      expect(text, text).not.toContain("!");
    }
    for (const text of filled) expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
    for (const text of [FIX.seeIfItWorked, PERMISSION.button, ACTIVITY.links.settings, END.fullCheckUp]) expect(text.length, text).toBeLessThanOrEqual(28);
  });
});

/* The home tells the truth (the owner's report of 2026-10-20): the set-aside title, list, hidden and unread lines, filled the way they are drawn. */
describe("honest home copy", () => {
  const { CHECKUP, RESULT } = copy;
  const NEVER = /\b(safe|secure|protected|clean|fine)\b/i;
  const sentences = [
    `${RESULT.titleAside.replace("{n}", "6")} ${RESULT.titleGrade.replace("{grade}", GRADE_LABELS.poor)}`,
    `${RESULT.titleAsideOne} ${RESULT.titleGrade.replace("{grade}", GRADE_LABELS.at_risk)}`,
    RESULT.setAside.replace("{n}", "6"),
    RESULT.setAsideOne,
    RESULT.asideUrgent.replace("{headline}", "your disk is not locked"),
    RESULT.hidden.replace("{n}", "2"),
    RESULT.hiddenOne,
    RESULT.hiddenAlone.replace("{n}", "2"),
    RESULT.hiddenAloneOne,
    RESULT.unreadable.replace("{n}", "3"),
    RESULT.unreadableOne,
    CHAT.lines.resultAside.replace("{n}", "6"),
    CHAT.lines.resultAsideOne,
    CHAT.lines.diagnosed,
    CHAT.lines.diagnosedIncomplete,
    CHAT.lines.resultIncomplete,
  ];
  const links = [RESULT.doNow, RESULT.hiddenLink, RESULT.seeWhich, CHECKUP.bar.titleAside.replace("{n}", "6").replace("{grade}", "Poor"), CHECKUP.bar.titleAsideOne.replace("{grade}", "At risk")];

  it("pins the strings", () => {
    expect(RESULT.titleAside).toBe("Nothing for me to fix now. {n} wait on you.");
    expect(RESULT.titleAsideOne).toBe("Nothing for me to fix now. 1 waits on you.");
    expect(RESULT.titleGrade).toBe("Your Mac: {grade}.");
    expect(RESULT.asideUrgent).toBe("Still urgent: {headline}.");
    expect(RESULT.doNow).toBe("Do it now");
    expect([RESULT.hidden, RESULT.hiddenOne, RESULT.hiddenAlone, RESULT.hiddenAloneOne]).toEqual(["{n} more are hidden for your level.", "1 more is hidden for your level.", "{n} are hidden for your level.", "1 is hidden for your level."]);
    expect(RESULT.hiddenLink).toBe("Change it in Settings");
    expect([RESULT.unreadable, RESULT.unreadableOne, RESULT.seeWhich]).toEqual(["I couldn't check {n} things.", "I couldn't check 1 thing.", "See which"]);
    expect(CHAT.lines.resultAside).toBe("Nothing for me to fix now. {n} wait on you.");
    expect(CHAT.lines.resultAsideOne).toBe("Nothing for me to fix now. 1 waits on you.");
    expect(CHAT.lines.diagnosed).toBe("I've checked your Mac.");
    expect(CHAT.lines.diagnosedIncomplete).toBe("I checked what I could.");
    expect(CHAT.lines.resultIncomplete).toBe("Some checks need a closer look.");
  });

  it("every one passes the banned list and the never-words, with no em-dash and no exclamation mark; the sentences read under 1.6 and the links fit", () => {
    for (const text of [...sentences, ...links]) {
      expect(text, text).not.toMatch(BANNED_PATTERN);
      expect(text, text).not.toMatch(NEVER);
      expect(text, text).not.toContain("—");
      expect(text, text).not.toContain("!");
    }
    for (const text of sentences) expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
    for (const text of links) expect(text.length, text).toBeLessThanOrEqual(28);
  });
});

/* JOURNAL region: the scope answer's watch line and source line (the owner's report of 2026-10-20). */
describe("the scope answer's watch line", () => {
  const { JOURNAL } = copy;
  const NEVER = /\b(safe|secure|protected|clean|fine)\b/i;
  const fill = (template: string, n: number, d: number, c: number) =>
    template
      .replace("{n}", String(n))
      .replace("{times}", n === 1 ? "time" : "times")
      .replace("{d}", String(d))
      .replace("{days}", d === 1 ? "day" : "days")
      .replace("{c}", String(c))
      .replace("{changes}", c === 1 ? "change" : "changes");
  const templates = [JOURNAL.watch, JOURNAL.watchNoCount, JOURNAL.watchOffRan, JOURNAL.watchOffRanNoCount];

  it("pins the strings and their placeholders", () => {
    expect(JOURNAL.watch).toBe("The menu bar watch ran {n} {times} in {d} {days} and saw {c} real {changes} today.");
    expect(JOURNAL.watchNoCount).toBe("The menu bar watch ran {n} {times} in {d} {days}.");
    expect(JOURNAL.watchOffRan).toBe("The menu bar watch is off now. It ran {n} {times} in {d} {days} and saw {c} real {changes} today.");
    expect(JOURNAL.watchOffRanNoCount).toBe("The menu bar watch is off now. It ran {n} {times} in {d} {days}.");
    expect(JOURNAL.source).toBe("I wrote this from the log on your Mac. Your AI was not asked for it.");
    for (const token of ["{n}", "{times}", "{d}", "{days}"]) for (const template of templates) expect(template).toContain(token);
    expect(JOURNAL.watchNoCount).not.toContain("{c}");
    expect(JOURNAL.watchOffRanNoCount).not.toContain("{c}");
  });

  it("every one, filled as drawn, passes the banned list and the never-words with no em-dash or exclamation mark, and reads under 1.6", () => {
    const filled = [...templates.flatMap((t) => [fill(t, 168, 8, 0), fill(t, 1, 1, 1), fill(t, 720, 30, 12)]), ...templates, JOURNAL.source];
    for (const text of filled) {
      expect(text, text).not.toMatch(BANNED_PATTERN);
      expect(text, text).not.toMatch(NEVER);
      expect(text, text).not.toContain("—");
      expect(text, text).not.toContain("!");
      expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
    }
  });
});
