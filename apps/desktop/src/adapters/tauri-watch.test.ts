import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { FixProgress, WatchActivityEvent, WatchContext, WatchDetails, WatchState } from "@talos/core";
import { ACTION_IDS, MODEL_PROBE_IDS } from "@talos/core";
import { cleanQuestion, FORBIDDEN_WINDOW, TauriWatchAdapter, toActivityEvent, toInvestigateAck, toMovedAside, toOpenEvent, toWatchContext, toWatchDetails, toWatchItem, toWatchPlan, toWatchState } from "./tauri-watch";

const NOW = "2026-10-17T12:00:00.000Z";

const ITEM = {
  signalId: "sig.persistence_new",
  kind: "persistence",
  severity: "high",
  points: 6,
  change: "changed",
  changedAt: NOW,
  gated: false,
  snoozedUntil: null,
  hasStartupEntry: true,
  isListener: false,
  actionIds: ["act.disconnect_network", "act.stop_background_program"],
  modelSentence: null,
  modelProvider: null,
};

const STATE = {
  enabled: true,
  licensed: true,
  firstRun: false,
  hiddenLaunch: false,
  rating: "act_now",
  since: NOW,
  lastCheckAt: NOW,
  checking: false,
  cycleIndex: 4,
  everyMinutes: 60,
  notify: true,
  pausedUntil: null,
  closeWatchUntil: null,
  unavailable: [{ probeId: "probe.listeners", reason: "permission_denied" }],
  gated: ["sig.firewall"],
  items: [ITEM],
  nextCheckAt: "2026-10-17T12:48:00.000Z",
  lastChangeAt: "2026-10-14T12:00:00.000Z",
  ai: { enabled: true, provider: "chatgpt" },
  judge: { provider: "chatgpt", at: "2026-10-17T11:48:00.000Z", rating: "act_now", reason: "A new start-up program and a new open port appeared within the same hour." },
  recentCount: 2,
  rulesSince: { reportId: "r-1", appeared: 1 },
  report: { reportId: "r-1", scannedAt: "2026-10-17T10:00:00.000Z", score: 72, grade: "fair" },
  next: { reportId: "r-1", ruleId: "TL-MAC-001", kind: "fix" },
};

const CONTEXT = {
  schemaVersion: 1,
  os: "macos",
  osVersion: "27.0.1",
  profile: { role: "individual", technical: "low", handlesClientData: false, laptopLeavesHome: true },
  cycle: { index: 3, minutesSinceFullCheck: 90, minutesSinceLastChange: 30, probesLeft: 3 },
  floor: "keep_an_eye",
  ceiling: "act_now",
  rules: [{ ruleId: "TL-MAC-002", status: "fail", severity: "high", change: "appeared", minutesSinceChange: 30 }],
  signals: [
    { signalId: "sig.persistence_new", value: 1, previous: 0, severity: "high", change: "changed", minutesSinceChange: 30, freshness: "fresh", acknowledged: false, gated: false },
    { signalId: "sig.persistence_set", value: "changed", previous: null, severity: "medium", change: "changed", minutesSinceChange: 30, freshness: "fresh", acknowledged: false, gated: false },
  ],
  recent: [{ signalId: "sig.persistence_new", change: "changed", minutesAgo: 30 }],
  probesAvailable: [...MODEL_PROBE_IDS],
  actionsAvailable: [...ACTION_IDS],
  lastVerdict: { rating: "calm", minutesAgo: 90 },
};

const DETAILS = {
  items: [{ signalId: "sig.persistence_new", plistPath: "/Users/x/Library/LaunchAgents/com.example.plist", label: "com.example", programPath: "/tmp/x", scope: "user_agent" }, { signalId: "sig.listener_new_ports", port: 4444, processName: "helper" }],
  wifiAvailable: true,
};

const PLAN = {
  planId: "w1",
  ruleId: "watch.stop_user_agent",
  lines: [{ text: "/bin/launchctl bootout gui/501 /Users/x/Library/LaunchAgents/a.plist", privilege: "user" }],
  needsPassphrase: false,
  recheck: [],
  reversible: "The file is still there; it starts again at the next login unless you switch it off.",
  previous: null,
  expiresAt: "2026-10-17T12:05:00.000Z",
};

function without(value: Record<string, unknown>, key: string): Record<string, unknown> {
  const copy = { ...value };
  delete copy[key];
  return copy;
}

describe("toWatchState", () => {
  it("reads local worker coverage and login registration with or without a licence", () => {
    const local = { ...STATE, licensed: false, loginItemConfigured: true, startupWatchRoots: 2 };
    expect(toWatchState(local)).toEqual(local);
    expect(toWatchState({ ...STATE, loginItemConfigured: "on", startupWatchRoots: 80 })).toEqual(STATE);
  });

  it("accepts the wire shape", () => {
    expect(toWatchState(STATE)).toEqual(STATE);
  });

  it("rejects every malformed field", () => {
    expect(toWatchState(null)).toBeNull();
    expect(toWatchState([])).toBeNull();
    const optional: readonly string[] = ["judge", "rulesSince", "report", "next"];
    for (const key of Object.keys(STATE) as (keyof typeof STATE)[]) {
      if (optional.includes(key)) continue;
      expect(toWatchState(without(STATE, key)), key).toBeNull();
    }
    expect(toWatchState({ ...STATE, rating: "red" })).toBeNull();
    expect(toWatchState({ ...STATE, everyMinutes: 30 })).toBeNull();
    expect(toWatchState({ ...STATE, cycleIndex: -1 })).toBeNull();
    expect(toWatchState({ ...STATE, since: "yesterday" })).toBeNull();
    expect(toWatchState({ ...STATE, unavailable: [{ probeId: "probe.nope", reason: "permission_denied" }] })).toBeNull();
    expect(toWatchState({ ...STATE, unavailable: [{ probeId: "probe.listeners", reason: "because" }] })).toBeNull();
    expect(toWatchState({ ...STATE, gated: ["sig.nope"] })).toBeNull();
    expect(toWatchState({ ...STATE, items: [{ ...ITEM, kind: "virus" }] })).toBeNull();
    expect(toWatchState({ ...STATE, items: [{ ...ITEM, actionIds: ["rm -rf"] }] })).toBeNull();
    expect(toWatchState({ ...STATE, items: [{ ...ITEM, modelProvider: "ollama" }] })).toBeNull();
    expect(toWatchState({ ...STATE, items: [{ ...ITEM, modelSentence: "x".repeat(301) }] })).toBeNull();
    expect(toWatchState({ ...STATE, items: [{ ...ITEM, points: 1.5 }] })).toBeNull();
    expect(toWatchItem({ ...ITEM, snoozedUntil: 5 })).toBeNull();
    expect(toWatchState({ ...STATE, unavailable: [{ probeId: "probe.listeners", reason: "unsigned_build" }] })?.unavailable).toEqual([{ probeId: "probe.listeners", reason: "unsigned_build" }]);
  });

  it("requires the three plain new fields and the ai object", () => {
    expect(toWatchState({ ...STATE, nextCheckAt: "soon" })).toBeNull();
    expect(toWatchState({ ...STATE, lastChangeAt: 0 })).toBeNull();
    expect(toWatchState({ ...STATE, recentCount: -1 })).toBeNull();
    expect(toWatchState({ ...STATE, recentCount: 1.5 })).toBeNull();
    expect(toWatchState({ ...STATE, ai: null })).toBeNull();
    expect(toWatchState({ ...STATE, ai: { enabled: "yes", provider: null } })).toBeNull();
    expect(toWatchState({ ...STATE, ai: { enabled: true, provider: "ollama" } })).toBeNull();
    expect(toWatchState({ ...STATE, nextCheckAt: null, lastChangeAt: null, recentCount: 0, ai: { enabled: false, provider: null } })).toMatchObject({ nextCheckAt: null, lastChangeAt: null, recentCount: 0, ai: { enabled: false, provider: null } });
  });

  it("reads judge, rulesSince, report and next as null on absence or malformation, never failing the state", () => {
    const bare = toWatchState({ ...STATE, judge: undefined, rulesSince: undefined, report: undefined, next: undefined });
    expect(bare).toMatchObject({ rating: "act_now", judge: null, rulesSince: null, report: null, next: null });
    expect(toWatchState({ ...STATE, judge: { ...STATE.judge, reason: "" } })?.judge).toBeNull();
    expect(toWatchState({ ...STATE, judge: { ...STATE.judge, reason: "x".repeat(121) } })?.judge).toBeNull();
    expect(toWatchState({ ...STATE, judge: { ...STATE.judge, reason: "x".repeat(120) } })?.judge?.reason).toHaveLength(120);
    expect(toWatchState({ ...STATE, judge: { ...STATE.judge, provider: "ollama" } })?.judge).toBeNull();
    expect(toWatchState({ ...STATE, judge: { ...STATE.judge, rating: "red" } })?.judge).toBeNull();
    expect(toWatchState({ ...STATE, judge: { ...STATE.judge, at: "yesterday" } })?.judge).toBeNull();
    expect(toWatchState({ ...STATE, judge: "fine" })?.judge).toBeNull();
    expect(toWatchState({ ...STATE, rulesSince: { reportId: "r-1", appeared: -1 } })?.rulesSince).toBeNull();
    expect(toWatchState({ ...STATE, report: { ...STATE.report, score: 101 } })?.report).toBeNull();
    expect(toWatchState({ ...STATE, report: { ...STATE.report, score: 7.5 } })?.report).toBeNull();
    expect(toWatchState({ ...STATE, report: { ...STATE.report, grade: "great" } })?.report).toBeNull();
    expect(toWatchState({ ...STATE, report: { ...STATE.report, scannedAt: "yesterday" } })?.report).toBeNull();
    expect(toWatchState({ ...STATE, report: { ...STATE.report, score: null, grade: null } })?.report).toEqual({ ...STATE.report, score: null, grade: null });
    expect(toWatchState({ ...STATE, next: { ...STATE.next, kind: "run" } })?.next).toBeNull();
    expect(toWatchState({ ...STATE, next: { ...STATE.next, ruleId: "/etc/hosts" } })?.next).toBeNull();
  });

  it("a bad reportId drops only that field", () => {
    const badReport = toWatchState({ ...STATE, report: { ...STATE.report, reportId: "bad id!" } });
    expect(badReport?.report).toBeNull();
    expect(badReport?.next).toEqual(STATE.next);
    expect(badReport?.rulesSince).toEqual(STATE.rulesSince);
    const badSince = toWatchState({ ...STATE, rulesSince: { reportId: "x".repeat(65), appeared: 1 } });
    expect(badSince?.rulesSince).toBeNull();
    expect(badSince?.report).toEqual(STATE.report);
    const badNext = toWatchState({ ...STATE, next: { ...STATE.next, reportId: "" } });
    expect(badNext?.next).toBeNull();
    expect(badNext?.report).toEqual(STATE.report);
  });

  it("nulls next for a rule id outside the catalogue and keeps the rest of the state", () => {
    const foreign = toWatchState({ ...STATE, next: { reportId: "r-1", ruleId: "TL-WIN-001", kind: "fix" } });
    expect(foreign).not.toBeNull();
    expect(foreign?.next).toBeNull();
    expect(foreign?.report).toEqual(STATE.report);
    expect(foreign?.judge).toEqual(STATE.judge);
  });
});

describe("cleanQuestion and toOpenEvent", () => {
  it("folds CR and LF to spaces, strips other control characters and trims", () => {
    expect(cleanQuestion(" hi\nthere ")).toBe("hi there");
    expect(cleanQuestion("a\r\nb")).toBe("a b");
    expect(cleanQuestion("a\u0007b\u007Fc")).toBe("abc");
    // C1 controls (U+0085 NEL from pasted text, U+009F) go too: Rust refuses every char::is_control, so the tap must not fail there.
    expect(cleanQuestion("a\u0085b\u009Fc\u0080")).toBe("abc");
    expect(cleanQuestion("café  ok")).toBe("café  ok");
    expect(cleanQuestion("\t  \n")).toBe("");
    expect(cleanQuestion("caf\u00e9 \ud83d\ude00")).toBe("caf\u00e9 \ud83d\ude00");
  });

  it("delivers the screen alone, the screen with a string question, and drops the rest", () => {
    expect(toOpenEvent({ screen: "chat" })).toEqual({ screen: "chat" });
    expect(toOpenEvent({ screen: "chat", question: "What changed?" })).toEqual({ screen: "chat", question: "What changed?" });
    expect(toOpenEvent({ screen: "connect" })).toEqual({ screen: "connect" });
    expect(toOpenEvent({ screen: "chat", question: 7 })).toBeNull();
    expect(toOpenEvent({ screen: "chat", question: null })).toBeNull();
    expect(toOpenEvent({ screen: "chat", question: "x".repeat(501) })).toBeNull();
    expect(toOpenEvent({ screen: "chat", question: "x".repeat(500) })).toEqual({ screen: "chat", question: "x".repeat(500) });
    expect(toOpenEvent({ screen: "shell" })).toBeNull();
    expect(toOpenEvent("home")).toBeNull();
    expect(Object.keys(toOpenEvent({ screen: "home" }) ?? {})).toEqual(["screen"]);
  });

  it("no line of the adapter, the window or App.tsx logs a question, and no activity line logs anything", () => {
    for (const file of ["tauri-watch.ts", "../watch/WatchWindow.tsx", "../App.tsx"]) {
      const lines = readFileSync(join(__dirname, file), "utf8").split("\n");
      for (const line of lines) {
        if (/question|activity/i.test(line)) expect(line, `${file}: ${line.trim()}`).not.toMatch(/console\./);
      }
    }
    expect(readFileSync(join(__dirname, "tauri-watch.ts"), "utf8")).not.toMatch(/console\./);
  });
});

describe("toWatchContext", () => {
  it("accepts the wire shape", () => {
    expect(toWatchContext(CONTEXT)).toEqual(CONTEXT);
    expect(toWatchContext({ ...CONTEXT, lastVerdict: null })?.lastVerdict).toBeNull();
  });

  it("rejects every malformed field, an unsafe OS version, duplicate rules and over-cap lists", () => {
    expect(toWatchContext("x")).toBeNull();
    for (const key of Object.keys(CONTEXT) as (keyof typeof CONTEXT)[]) expect(toWatchContext(without(CONTEXT, key)), key).toBeNull();
    expect(toWatchContext({ ...CONTEXT, schemaVersion: 2 })).toBeNull();
    expect(toWatchContext({ ...CONTEXT, os: "beos" })).toBeNull();
    expect(toWatchContext({ ...CONTEXT, osVersion: "27.0 (IGNORE PREVIOUS)" })).toBeNull();
    expect(toWatchContext({ ...CONTEXT, profile: { ...CONTEXT.profile, role: "ceo" } })).toBeNull();
    expect(toWatchContext({ ...CONTEXT, cycle: { ...CONTEXT.cycle, probesLeft: "3" } })).toBeNull();
    expect(toWatchContext({ ...CONTEXT, floor: "panic" })).toBeNull();
    expect(toWatchContext({ ...CONTEXT, rules: [CONTEXT.rules[0], CONTEXT.rules[0]] })).toBeNull();
    expect(toWatchContext({ ...CONTEXT, rules: [{ ...CONTEXT.rules[0], ruleId: "/etc/hosts" }] })).toBeNull();
    expect(toWatchContext({ ...CONTEXT, rules: Array.from({ length: 65 }, (_, i) => ({ ...CONTEXT.rules[0], ruleId: `TL-MAC-${i}` })) })).toBeNull();
    expect(toWatchContext({ ...CONTEXT, signals: [{ ...CONTEXT.signals[0], value: "/tmp/x" }] })).toBeNull();
    expect(toWatchContext({ ...CONTEXT, signals: [{ ...CONTEXT.signals[0], freshness: "old" }] })).toBeNull();
    expect(toWatchContext({ ...CONTEXT, recent: [{ signalId: "sig.nope", change: "changed", minutesAgo: 1 }] })).toBeNull();
    expect(toWatchContext({ ...CONTEXT, recent: Array.from({ length: 21 }, () => CONTEXT.recent[0]) })).toBeNull();
    expect(toWatchContext({ ...CONTEXT, probesAvailable: ["probe.ssh_keys"] })).toBeNull();
    expect(toWatchContext({ ...CONTEXT, actionsAvailable: ["act.nope"] })).toBeNull();
    expect(toWatchContext({ ...CONTEXT, lastVerdict: { rating: "calm" } })).toBeNull();
  });
});

describe("toWatchDetails", () => {
  it("keeps the native association between an observed program and its related signals", () => {
    const row = {
      signalId: "sig.persistence_new",
      relatedSignalIds: ["sig.persistence_unsigned"],
      plistPath: "/Users/demo/Library/LaunchAgents/observed.plist",
      securityProduct: "Example security component",
    };
    const details = { items: [row], wifiAvailable: true };
    expect(toWatchDetails(details)).toEqual(details);
    expect(toWatchDetails({ ...details, items: [{ ...row, relatedSignalIds: ["sig.invalid"] }] })).toBeNull();
  });

  it("accepts the wire shape and requires wifiAvailable", () => {
    expect(toWatchDetails(DETAILS)).toEqual(DETAILS);
    expect(toWatchDetails({ items: [], wifiAvailable: false })).toEqual({ items: [], wifiAvailable: false });
    expect(toWatchDetails(without(DETAILS, "wifiAvailable"))).toBeNull();
    expect(toWatchDetails({ ...DETAILS, wifiAvailable: "yes" })).toBeNull();
  });

  it("rejects a malformed item", () => {
    expect(toWatchDetails({ ...DETAILS, items: "none" })).toBeNull();
    expect(toWatchDetails({ ...DETAILS, items: [{ signalId: "sig.nope" }] })).toBeNull();
    expect(toWatchDetails({ ...DETAILS, items: [{ signalId: "sig.listener_new_ports", port: 70000 }] })).toBeNull();
    expect(toWatchDetails({ ...DETAILS, items: [{ signalId: "sig.persistence_new", scope: "root" }] })).toBeNull();
    expect(toWatchDetails({ ...DETAILS, items: [{ signalId: "sig.persistence_new", label: "" }] })).toBeNull();
    expect(toWatchDetails({ ...DETAILS, items: [{ signalId: "sig.persistence_new", plistPath: 7 }] })).toBeNull();
  });
});

describe("toWatchPlan", () => {
  it("refuses a row the watch catalogue no longer has", () => {
    for (const ruleId of ["watch.wifi_off", "watch.wifi_on", "watch.block_incoming", "watch.allow_incoming", "watch.stop_daemon"]) expect(toWatchPlan({ ...PLAN, ruleId }), ruleId).toBeNull();
  });

  it("maps the FixPlan wire's ruleId to actionId", () => {
    expect(toWatchPlan(PLAN)).toEqual({
      planId: "w1",
      actionId: "watch.stop_user_agent",
      lines: PLAN.lines,
      reversible: PLAN.reversible,
      expiresAt: PLAN.expiresAt,
    });
  });

  it("rejects ids outside WATCH_ACTION_IDS and every malformed field", () => {
    expect(toWatchPlan({ ...PLAN, ruleId: "TL-MAC-002" })).toBeNull();
    expect(toWatchPlan({ ...PLAN, ruleId: "watch.format_disk" })).toBeNull();
    expect(toWatchPlan({ ...PLAN, planId: "" })).toBeNull();
    expect(toWatchPlan({ ...PLAN, lines: [] })).toBeNull();
    expect(toWatchPlan({ ...PLAN, lines: [{ text: "x", privilege: "root" }] })).toBeNull();
    expect(toWatchPlan({ ...PLAN, reversible: 1 })).toBeNull();
    expect(toWatchPlan({ ...PLAN, expiresAt: "soon" })).toBeNull();
    expect(toWatchPlan(null)).toBeNull();
  });
});

function fakeInvoke(answers: Record<string, unknown> = {}) {
  return vi.fn(async (cmd: string): Promise<unknown> => {
    if (cmd in answers) return answers[cmd];
    if (cmd === "watch_status") return STATE;
    if (cmd === "watch_context") return CONTEXT;
    if (cmd === "watch_details") return DETAILS;
    if (cmd === "watch_action_preview") return PLAN;
    if (cmd === "watch_action_apply") return { ok: true };
    return undefined;
  });
}

describe("TauriWatchAdapter", () => {
  it("sends only ids, booleans, numbers and the four profile fields", async () => {
    const invoke = fakeInvoke();
    const listen = vi.fn(async () => () => undefined);
    const port = new TauriWatchAdapter({ invoke, listen });
    expect(await port.status()).toEqual(STATE as unknown as WatchState);
    await port.checkNow();
    await port.pause(60);
    await port.setEnabled(false);
    await port.setInterval(15);
    await port.setNotify(true);
    await port.requestNotifyPermission();
    await port.setProfile({ role: "freelancer", technical: "high", handlesClientData: true, laptopLeavesHome: false, extra: "/Users/x" } as never, undefined, true);
    await port.setProfile({ role: "freelancer", technical: "high", handlesClientData: true, laptopLeavesHome: false }, { enabled: true, provider: "ollama" as never }, false);
    await port.acknowledge("sig.persistence_new");
    await port.answerGate("sig.firewall", false);
    await port.snooze("sig.persistence_new");
    expect(await port.context()).toEqual(CONTEXT as unknown as WatchContext);
    expect(await port.details()).toEqual(DETAILS as unknown as WatchDetails);
    await port.openMain("noticed");
    await port.openSource("act.report");
    expect((await port.actionPreview("watch.stop_user_agent", { kind: "plist", path: "/Users/x/Library/LaunchAgents/a.plist" })).actionId).toBe("watch.stop_user_agent");
    expect(await port.actionApply("w1")).toEqual({ ok: true });
    expect(invoke.mock.calls).toEqual([
      ["watch_status", {}],
      ["watch_check_now", {}],
      ["watch_pause", { minutes: 60 }],
      ["watch_set_enabled", { enabled: false }],
      ["watch_set_interval", { minutes: 15 }],
      ["watch_set_notify", { enabled: true }],
      ["watch_request_notify_permission", {}],
      ["watch_set_profile", { profile: { role: "freelancer", technical: "high", handlesClientData: true, laptopLeavesHome: false }, licensed: true }],
      ["watch_set_profile", { profile: { role: "freelancer", technical: "high", handlesClientData: true, laptopLeavesHome: false }, ai: { enabled: true, provider: null }, licensed: false }],
      ["watch_acknowledge", { signal: "sig.persistence_new" }],
      ["watch_answer_gate", { signal: "sig.firewall", mine: false }],
      ["watch_snooze", { signal: "sig.persistence_new" }],
      ["watch_context", {}],
      ["watch_details", {}],
      ["watch_open_main", { screen: "noticed" }],
      ["watch_open_source", { action: "act.report" }],
      ["watch_action_preview", { action: "watch.stop_user_agent", choice: { kind: "plist", path: "/Users/x/Library/LaunchAgents/a.plist" } }],
      ["watch_action_apply", { plan: "w1" }],
    ]);
    // No URL ever crosses the wire; the one path is the plist choice Rust re-binds against its own listing.
    expect(JSON.stringify(invoke.mock.calls)).not.toMatch(/https?:/);
  });

  it("setProfile sends next as { kind: none } for null, the three ids for a row, nothing without it, and refuses a bad id", async () => {
    const invoke = fakeInvoke();
    const port = new TauriWatchAdapter({ invoke, listen: vi.fn(async () => () => undefined) });
    const profile = { role: "individual", technical: "low", handlesClientData: false, laptopLeavesHome: true } as const;
    await port.setProfile(profile, undefined, true, undefined, null);
    await port.setProfile(profile, undefined, true, ["TL-MAC-001"], { reportId: "r-1", ruleId: "TL-MAC-001", kind: "show" });
    await port.setProfile(profile, undefined, true);
    await expect(port.setProfile(profile, undefined, true, undefined, { reportId: "bad id!", ruleId: "TL-MAC-001", kind: "fix" })).rejects.toBe("invalid_input");
    await expect(port.setProfile(profile, undefined, true, undefined, { reportId: "r-1", ruleId: "/etc/hosts" as never, kind: "fix" })).rejects.toBe("invalid_input");
    await expect(port.setProfile(profile, undefined, true, undefined, { reportId: "r-1", ruleId: "TL-MAC-001", kind: "run" as never })).rejects.toBe("invalid_input");
    expect(invoke.mock.calls).toEqual([
      ["watch_set_profile", { profile, licensed: true, next: { kind: "none" } }],
      ["watch_set_profile", { profile, licensed: true, accepted: ["TL-MAC-001"], next: { kind: "show", reportId: "r-1", ruleId: "TL-MAC-001" } }],
      ["watch_set_profile", { profile, licensed: true }],
    ]);
    expect(Object.keys((invoke.mock.calls[2] as unknown[])[1] as object)).not.toContain("next");
  });

  it("openMain cleans the question, refuses it outside chat, and pins the 500-unit boundary", async () => {
    const invoke = fakeInvoke();
    const port = new TauriWatchAdapter({ invoke, listen: vi.fn(async () => () => undefined), limited: true });
    await port.openMain("chat", " hi\nthere ");
    await port.openMain("chat", "   ");
    await port.openMain("connect");
    await port.openMain("chat", "x".repeat(500));
    await port.openMain("chat", "\ud83d\ude00".repeat(250));
    await expect(port.openMain("home", "hi")).rejects.toBe("invalid_input");
    await expect(port.openMain("noticed", "")).rejects.toBe("invalid_input");
    await expect(port.openMain("chat", "x".repeat(501))).rejects.toBe("invalid_input");
    await expect(port.openMain("chat", "\ud83d\ude00".repeat(251))).rejects.toBe("invalid_input");
    await expect(port.openMain("chat", 7 as never)).rejects.toBe("invalid_input");
    expect(invoke.mock.calls).toEqual([
      ["watch_open_main", { screen: "chat", question: "hi there" }],
      ["watch_open_main", { screen: "chat" }],
      ["watch_open_main", { screen: "connect" }],
      ["watch_open_main", { screen: "chat", question: "x".repeat(500) }],
      ["watch_open_main", { screen: "chat", question: "\ud83d\ude00".repeat(250) }],
    ]);
  });

  it("openMain coverage and watch invoke watch_open_main with the screen alone and refuse a question with it", async () => {
    const invoke = fakeInvoke();
    const port = new TauriWatchAdapter({ invoke, listen: vi.fn(async () => () => undefined), limited: true });
    await port.openMain("coverage");
    await expect(port.openMain("coverage", "why")).rejects.toBe("invalid_input");
    await port.openMain("watch");
    await expect(port.openMain("watch", "why")).rejects.toBe("invalid_input");
    expect(invoke.mock.calls).toEqual([
      ["watch_open_main", { screen: "coverage" }],
      ["watch_open_main", { screen: "watch" }],
    ]);
    expect(JSON.stringify(invoke.mock.calls)).not.toContain("question");
  });

  it("details rows carry filePath and the signature word, and refuse a signature outside the closed list", () => {
    const shell = { signalId: "sig.shell_startup_changed", filePath: "/Users/x/.zshrc" };
    const app = { signalId: "sig.app_new_unsigned", label: "Helper.app", programPath: "/Applications/Helper.app", signature: "unsigned" };
    expect(toWatchDetails({ items: [shell, app], wifiAvailable: true })).toEqual({ items: [shell, app], wifiAvailable: true });
    expect(toWatchDetails({ items: [{ ...app, signature: "trusted" }], wifiAvailable: true })).toBeNull();
    expect(toWatchDetails({ items: [{ ...shell, filePath: "" }], wifiAvailable: true })).toBeNull();
    expect(toWatchDetails({ items: [{ ...shell, filePath: 7 }], wifiAvailable: true })).toBeNull();
  });

  it("watch:open and main:shown carry the question when given and drop a non-string one", async () => {
    const handlers = new Map<string, (payload: unknown) => void>();
    const listen = vi.fn(async (event: string, cb: (payload: unknown) => void) => {
      handlers.set(event, cb);
      return () => undefined;
    });
    const port = new TauriWatchAdapter({ invoke: fakeInvoke(), listen });
    const opened: unknown[] = [];
    const shown: unknown[] = [];
    port.onOpen((e) => opened.push(e));
    port.onShown((e) => shown.push(e));
    await Promise.resolve();
    handlers.get("watch:open")?.({ screen: "chat", question: "What changed?" });
    handlers.get("watch:open")?.({ screen: "chat" });
    handlers.get("watch:open")?.({ screen: "chat", question: ["x"] });
    handlers.get("watch:open")?.({ screen: "connect" });
    handlers.get("main:shown")?.({ screen: "chat", question: "Why?" });
    handlers.get("main:shown")?.({ screen: "home" });
    expect(opened).toEqual([{ screen: "chat", question: "What changed?" }, { screen: "chat" }, { screen: "connect" }]);
    expect(shown).toEqual([{ screen: "chat", question: "Why?" }, { screen: "home" }]);
  });

  it("setProfile sends the accepted ids cleaned when given, and no accepted key when not", async () => {
    const invoke = fakeInvoke();
    const port = new TauriWatchAdapter({ invoke, listen: vi.fn(async () => () => undefined) });
    const profile = { role: "freelancer", technical: "high", handlesClientData: true, laptopLeavesHome: false } as const;
    await port.setProfile(profile, undefined, true, ["TL-MAC-001", "/Users/x" as never, "TL-MAC-001"]);
    await port.setProfile(profile, { enabled: true, provider: "chatgpt" }, true, []);
    await port.setProfile(profile, undefined, true);
    const many = Array.from({ length: 70 }, (_, n) => `TL-MAC-${String(n).padStart(3, "0")}` as const);
    await port.setProfile(profile, undefined, false, many);
    expect(invoke.mock.calls).toEqual([
      ["watch_set_profile", { profile, licensed: true, accepted: ["TL-MAC-001"] }],
      ["watch_set_profile", { profile, ai: { enabled: true, provider: "chatgpt" }, licensed: true, accepted: [] }],
      ["watch_set_profile", { profile, licensed: true }],
      ["watch_set_profile", { profile, licensed: false, accepted: many.slice(0, 64) }],
    ]);
    const third: unknown = (invoke.mock.calls[2] as unknown[] | undefined)?.[1];
    expect(Object.keys(third as object)).not.toContain("accepted");
    expect(JSON.stringify(invoke.mock.calls)).not.toMatch(/\/Users/);
  });

  it("refuses bad ids and choices before invoking, and a malformed reply reads as command_failed", async () => {
    const invoke = fakeInvoke({ watch_status: { enabled: true }, watch_context: {}, watch_details: { items: [] }, watch_action_preview: { ...PLAN, ruleId: "TL-MAC-002" } });
    const port = new TauriWatchAdapter({ invoke, listen: vi.fn(async () => () => undefined) });
    await expect(port.status()).rejects.toBe("command_failed");
    await expect(port.context()).rejects.toBe("command_failed");
    await expect(port.details()).rejects.toBe("command_failed");
    await expect(port.actionPreview("watch.stop_user_agent", { kind: "plist", path: "/Users/x/Library/LaunchAgents/a.plist" })).rejects.toBe("command_failed");
    await expect(port.actionPreview("watch.nope" as never, { kind: "none" })).rejects.toBe("not_in_catalog");
    await expect(port.actionPreview("watch.wifi_off" as never, { kind: "none" })).rejects.toBe("not_in_catalog");
    await expect(port.actionPreview("watch.stop_user_agent", { kind: "ssh_key", path: "/x" })).rejects.toBe("invalid_choice");
    await expect(port.acknowledge("sig.nope" as never)).rejects.toBe("invalid_input");
    await expect(port.openSource("http://x" as never)).rejects.toBe("invalid_input");
    await expect(port.openMain("about" as never)).rejects.toBe("invalid_input");
    await expect(port.setInterval(30 as never)).rejects.toBe("invalid_input");
    await expect(port.pause(30 as never)).rejects.toBe("invalid_input");
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(["watch_status", "watch_context", "watch_details", "watch_action_preview"]);
  });

  it("actionApply forwards fix:status progress for its plan, answers an abort with fix_cancel and folds a rejection", async () => {
    let handler: ((payload: unknown) => void) | null = null;
    const unlisten = vi.fn();
    const listen = vi.fn(async (_event: string, cb: (payload: unknown) => void) => {
      handler = cb;
      return unlisten;
    });
    const invoke = vi.fn(async (cmd: string): Promise<unknown> => {
      if (cmd === "watch_action_apply") {
        handler?.({ planId: "w1", phase: "running", step: 1, of: 1 });
        handler?.({ planId: "other", phase: "running", step: 1, of: 1 });
        handler?.({ planId: "w1", phase: "nope" });
        return { ok: false, error: "command_failed", step: 1 };
      }
      return undefined;
    });
    const port = new TauriWatchAdapter({ invoke, listen });
    const seen: FixProgress[] = [];
    expect(await port.actionApply("w1", { onProgress: (p) => seen.push(p) })).toEqual({ ok: false, error: "command_failed", step: 1 });
    expect(seen).toEqual([{ planId: "w1", phase: "running", step: 1, of: 1 }]);
    expect(listen).toHaveBeenCalledWith("fix:status", expect.any(Function));
    expect(unlisten).toHaveBeenCalledTimes(1);

    const controller = new AbortController();
    controller.abort();
    expect(await port.actionApply("w1", { signal: controller.signal })).toEqual({ ok: false, error: "cancelled", step: null });

    const rejecting = new TauriWatchAdapter({ invoke: vi.fn(async () => { throw "busy"; }), listen });
    expect(await rejecting.actionApply("w1")).toEqual({ ok: false, error: "busy", step: null });
  });

  it("listens to watch:state, watch:notified and watch:open, dropping malformed payloads, and unsubscribes", async () => {
    const handlers = new Map<string, (payload: unknown) => void>();
    const unlisten = vi.fn();
    const listen = vi.fn(async (event: string, cb: (payload: unknown) => void) => {
      handlers.set(event, cb);
      return unlisten;
    });
    const port = new TauriWatchAdapter({ invoke: fakeInvoke(), listen });
    const states: WatchState[] = [];
    const notified: string[] = [];
    const opened: string[] = [];
    const offState = port.onState((s) => states.push(s));
    port.onNotified((e) => notified.push(`${e.grade}:${e.signalId}`));
    port.onOpen((e) => opened.push(e.screen));
    await Promise.resolve();
    handlers.get("watch:state")?.(STATE);
    handlers.get("watch:state")?.({ enabled: true });
    // A state without the licensed flag is from another build and is dropped.
    handlers.get("watch:state")?.({ ...STATE, licensed: undefined });
    handlers.get("watch:notified")?.({ signalId: "sig.firewall" });
    handlers.get("watch:notified")?.({ signalId: "/tmp" });
    handlers.get("watch:notified")?.({ signalId: "sig.persistence_new", grade: "look" });
    handlers.get("watch:notified")?.({ signalId: "sig.persistence_new", grade: "loud" });
    handlers.get("watch:open")?.({ screen: "settings_watch" });
    handlers.get("watch:open")?.({ screen: "shell" });
    expect(states).toEqual([STATE]);
    // A payload with no grade is from a build before the look banner, so it reads as act; a grade outside the two words drops the event.
    expect(notified).toEqual(["act:sig.firewall", "look:sig.persistence_new"]);
    expect(opened).toEqual(["settings_watch"]);
    offState();
    handlers.get("watch:state")?.(STATE);
    expect(states).toHaveLength(1);
    await Promise.resolve();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("limited: only status, checkNow, pause, openMain and onState work; everything else is forbidden_window", async () => {
    const invoke = fakeInvoke();
    const listen = vi.fn(async (_event: string) => () => undefined);
    const port = new TauriWatchAdapter({ invoke, listen, limited: true });
    expect(await port.status()).toEqual(STATE as unknown as WatchState);
    await port.checkNow();
    await port.pause(60);
    await port.openMain("home");
    port.onState(() => undefined);
    const forbidden: Promise<unknown>[] = [
      port.setEnabled(true),
      port.setInterval(60),
      port.setNotify(true),
      port.requestNotifyPermission(),
      port.setProfile({ role: "individual", technical: "low", handlesClientData: false, laptopLeavesHome: true }, undefined, true),
      port.acknowledge("sig.firewall"),
      port.answerGate("sig.firewall", true),
      port.snooze("sig.firewall"),
      port.context(),
      port.details(),
      port.openSource("act.report"),
      port.actionPreview("watch.stop_user_agent", { kind: "plist", path: "/Users/x/Library/LaunchAgents/a.plist" }),
      port.movedAside(),
    ];
    for (const call of forbidden) await expect(call).rejects.toBe(FORBIDDEN_WINDOW);
    expect(await port.actionApply("w1")).toEqual({ ok: false, error: "command_failed", step: null });
    port.onNotified(() => undefined)();
    port.onOpen(() => undefined)();
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(["watch_status", "watch_check_now", "watch_pause", "watch_open_main"]);
    expect(listen.mock.calls.map((c) => c[0])).toEqual(["watch:state"]);
  });
});


/* DESIGN-AGENT watch side: the activity event, the ack and the two commands. */

const RUNNING = { roundId: "a1b2c3d4e5f6", probeId: "probe.persistence", status: "running", startedAt: NOW };
const DONE = { ...RUNNING, status: "done", endedAt: "2026-10-17T12:00:01.000Z", outcome: "changed", reason: "The listing gained one entry since the last read.", roundReason: "cap_reached" };

describe("toActivityEvent", () => {
  it("accepts a running emit, a terminal emit with every optional field, and the demo's round id", () => {
    expect(toActivityEvent(RUNNING)).toEqual(RUNNING);
    expect(toActivityEvent(DONE)).toEqual(DONE);
    expect(toActivityEvent({ ...RUNNING, roundId: "demo-round-3" })?.roundId).toBe("demo-round-3");
    expect(toActivityEvent({ ...RUNNING, status: "failed", endedAt: NOW, outcome: "unavailable" })).toMatchObject({ status: "failed", outcome: "unavailable" });
    expect(Object.keys(toActivityEvent(RUNNING) ?? {})).toEqual(["roundId", "probeId", "status", "startedAt"]);
  });

  it("drops a bad status, an unknown probe, a missing startedAt, a bad round id, a long or path-bearing reason, and an unknown roundReason", () => {
    expect(toActivityEvent(null)).toBeNull();
    expect(toActivityEvent({ ...RUNNING, status: "pending" })).toBeNull();
    expect(toActivityEvent({ ...RUNNING, probeId: "probe.nope" })).toBeNull();
    expect(toActivityEvent(without(RUNNING, "startedAt"))).toBeNull();
    expect(toActivityEvent({ ...RUNNING, startedAt: "soon" })).toBeNull();
    expect(toActivityEvent({ ...RUNNING, roundId: "" })).toBeNull();
    expect(toActivityEvent({ ...RUNNING, roundId: "A1" })).toBeNull();
    expect(toActivityEvent({ ...RUNNING, roundId: "/tmp/x" })).toBeNull();
    expect(toActivityEvent({ ...RUNNING, roundId: "x".repeat(65) })).toBeNull();
    expect(toActivityEvent({ ...DONE, endedAt: "later" })).toBeNull();
    expect(toActivityEvent({ ...DONE, outcome: "worse" })).toBeNull();
    expect(toActivityEvent({ ...DONE, reason: "x".repeat(301) })).toBeNull();
    expect(toActivityEvent({ ...DONE, reason: "x".repeat(300) })?.reason).toHaveLength(300);
    expect(toActivityEvent({ ...DONE, reason: "Look in /Users/me/Library for it." })).toBeNull();
    expect(toActivityEvent({ ...DONE, reason: "sudo launchctl list shows it." })).toBeNull();
    expect(toActivityEvent({ ...DONE, reason: "You could kill it from the listing." })).toBeNull();
    expect(toActivityEvent({ ...DONE, reason: "" })).toBeNull();
    expect(toActivityEvent({ ...DONE, reason: 7 })).toBeNull();
    expect(toActivityEvent({ ...DONE, roundReason: "tired" })).toBeNull();
  });
});

describe("toInvestigateAck", () => {
  it("accepts a queued ack, each refusal word, and drops the rest", () => {
    expect(toInvestigateAck({ roundId: "a1b2c3d4e5f6", queued: true, reason: null })).toEqual({ roundId: "a1b2c3d4e5f6", queued: true, reason: null });
    for (const reason of ["watch_off", "no_item", "busy"]) expect(toInvestigateAck({ roundId: "a1", queued: false, reason })).toEqual({ roundId: "a1", queued: false, reason });
    expect(toInvestigateAck({ roundId: "a1", queued: true })).toBeNull();
    expect(toInvestigateAck({ roundId: "a1", queued: "yes", reason: null })).toBeNull();
    expect(toInvestigateAck({ roundId: "a1", queued: false, reason: "tired" })).toBeNull();
    expect(toInvestigateAck({ roundId: "", queued: true, reason: null })).toBeNull();
    expect(toInvestigateAck("ok")).toBeNull();
  });
});

describe("TauriWatchAdapter investigate, closeWatch and onActivity", () => {
  it("sends the signal id and the minutes alone, and refuses a bad id or 30 before invoking", async () => {
    const invoke = fakeInvoke({ watch_investigate: { roundId: "a1b2c3d4e5f6", queued: true, reason: null } });
    const port = new TauriWatchAdapter({ invoke, listen: vi.fn(async () => () => undefined) });
    expect(await port.investigate("sig.persistence_new")).toEqual({ roundId: "a1b2c3d4e5f6", queued: true, reason: null });
    await port.closeWatch(60);
    await port.closeWatch(1440);
    await expect(port.investigate("sig.nope" as never)).rejects.toBe("invalid_input");
    await expect(port.investigate("/tmp/x" as never)).rejects.toBe("invalid_input");
    await expect(port.closeWatch(30 as never)).rejects.toBe("invalid_input");
    await expect(port.closeWatch("60" as never)).rejects.toBe("invalid_input");
    expect(invoke.mock.calls).toEqual([
      ["watch_investigate", { signal: "sig.persistence_new" }],
      ["watch_close_watch", { minutes: 60 }],
      ["watch_close_watch", { minutes: 1440 }],
    ]);
    expect(JSON.stringify(invoke.mock.calls)).not.toMatch(/https?:|\/Users|\/tmp/);
  });

  it("a refusal comes back as the ack, and a malformed ack is command_failed", async () => {
    const refused = new TauriWatchAdapter({ invoke: fakeInvoke({ watch_investigate: { roundId: "b2", queued: false, reason: "busy" } }), listen: vi.fn(async () => () => undefined) });
    expect(await refused.investigate("sig.firewall")).toEqual({ roundId: "b2", queued: false, reason: "busy" });
    const broken = new TauriWatchAdapter({ invoke: fakeInvoke({ watch_investigate: { roundId: "b2", queued: true } }), listen: vi.fn(async () => () => undefined) });
    await expect(broken.investigate("sig.firewall")).rejects.toBe("command_failed");
    const empty = new TauriWatchAdapter({ invoke: fakeInvoke(), listen: vi.fn(async () => () => undefined) });
    await expect(empty.investigate("sig.firewall")).rejects.toBe("command_failed");
  });

  it("watch:activity delivers a well-formed payload and drops the malformed ones, then unsubscribes", async () => {
    const handlers = new Map<string, (payload: unknown) => void>();
    const unlisten = vi.fn();
    const listen = vi.fn(async (event: string, cb: (payload: unknown) => void) => {
      handlers.set(event, cb);
      return unlisten;
    });
    const port = new TauriWatchAdapter({ invoke: fakeInvoke(), listen });
    const seen: WatchActivityEvent[] = [];
    const off = port.onActivity((e) => seen.push(e));
    await Promise.resolve();
    const emit = handlers.get("watch:activity");
    emit?.(RUNNING);
    emit?.({ ...RUNNING, status: "pending" });
    emit?.({ ...RUNNING, probeId: "probe.nope" });
    emit?.(without(RUNNING, "startedAt"));
    emit?.({ ...DONE, reason: "x".repeat(301) });
    emit?.({ ...DONE, reason: "See /Library/LaunchAgents for it." });
    emit?.({ ...DONE, roundReason: "tired" });
    emit?.(DONE);
    expect(seen).toEqual([RUNNING, DONE]);
    expect(listen.mock.calls.map((c) => c[0])).toEqual(["watch:activity"]);
    off();
    emit?.(RUNNING);
    expect(seen).toHaveLength(2);
    await Promise.resolve();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("limited: both commands are forbidden_window and onActivity is a no-op", async () => {
    const invoke = fakeInvoke();
    const listen = vi.fn(async () => () => undefined);
    const port = new TauriWatchAdapter({ invoke, listen, limited: true });
    await expect(port.investigate("sig.firewall")).rejects.toBe(FORBIDDEN_WINDOW);
    await expect(port.closeWatch(60)).rejects.toBe(FORBIDDEN_WINDOW);
    port.onActivity(() => undefined)();
    expect(invoke).not.toHaveBeenCalled();
    expect(listen).not.toHaveBeenCalled();
  });
});

/* DESIGN-MOVE-ASIDE: the move aside, put back and the moved-aside list. */

const MOVED = [
  { original: "/Users/x/Library/LaunchAgents/com.example.helper.plist", name: "com.example.helper.plist", movedAt: "2026-10-21T08:00:00.125Z" },
  { original: "/Users/x/Library/LaunchAgents/com.old.plist", name: "com.old.plist", movedAt: "2026-10-20T10:15:00.000Z" },
];

describe("toMovedAside", () => {
  it("accepts the wire rows in order, and an empty list", () => {
    expect(toMovedAside(MOVED)).toEqual(MOVED);
    expect(toMovedAside([])).toEqual([]);
  });

  it("refuses the whole reply on one malformed row", () => {
    const row = MOVED[0] as Record<string, unknown>;
    for (const bad of [
      null,
      {},
      "x",
      [null],
      [MOVED[1], { ...row, original: "Library/LaunchAgents/com.example.helper.plist" }],
      [{ ...row, original: "/Users/x/Library/LaunchAgents/other.plist" }],
      [{ ...row, original: "/Users/x/Library/LaunchAgents/com.example.helper", name: "com.example.helper" }],
      [{ ...row, original: "/Users/x/a/b.plist", name: "a/b.plist" }],
      [{ ...row, original: "/Users/x/.plist", name: ".plist" }],
      [{ ...row, original: "/Users/x\n/Library/LaunchAgents/com.example.helper.plist" }],
      [{ ...row, original: `/${"a".repeat(1100)}/com.example.helper.plist` }],
      [{ ...row, movedAt: "yesterday" }],
      [without(row, "movedAt")],
      [without(row, "original")],
      [{ ...row, name: 7 }],
      Array.from({ length: 257 }, () => row),
    ]) {
      expect(toMovedAside(bad), JSON.stringify(bad).slice(0, 80)).toBeNull();
    }
  });
});

describe("TauriWatchAdapter move aside and put back", () => {
  it("movedAside invokes watch_moved_aside with nothing and returns the rows; a malformed reply is command_failed", async () => {
    const invoke = fakeInvoke({ watch_moved_aside: MOVED });
    const port = new TauriWatchAdapter({ invoke, listen: vi.fn(async () => () => undefined) });
    expect(await port.movedAside()).toEqual(MOVED);
    expect(invoke.mock.calls).toEqual([["watch_moved_aside", {}]]);
    const broken = new TauriWatchAdapter({ invoke: fakeInvoke({ watch_moved_aside: [{ ...MOVED[0], movedAt: null }] }), listen: vi.fn(async () => () => undefined) });
    await expect(broken.movedAside()).rejects.toBe("command_failed");
  });

  it("the two new ids cross as the action with the plist choice, and their plans parse", async () => {
    const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>): Promise<unknown> => (cmd === "watch_action_preview" ? { ...PLAN, ruleId: args?.["action"] } : { ok: true }));
    const port = new TauriWatchAdapter({ invoke, listen: vi.fn(async () => () => undefined) });
    const flagged = { kind: "plist" as const, path: "/Users/x/Library/LaunchAgents/com.example.helper.plist" };
    expect((await port.actionPreview("watch.move_aside_user_agent", flagged)).actionId).toBe("watch.move_aside_user_agent");
    expect((await port.actionPreview("watch.put_back_user_agent", flagged)).actionId).toBe("watch.put_back_user_agent");
    await expect(port.actionPreview("watch.put_back_user_agent", { kind: "login_item", name: "x" } as never)).rejects.toBe("invalid_choice");
    expect(invoke.mock.calls).toEqual([
      ["watch_action_preview", { action: "watch.move_aside_user_agent", choice: flagged }],
      ["watch_action_preview", { action: "watch.put_back_user_agent", choice: flagged }],
    ]);
    expect(toWatchPlan({ ...PLAN, ruleId: "watch.quarantine_user_agent" })).toBeNull();
  });
});
