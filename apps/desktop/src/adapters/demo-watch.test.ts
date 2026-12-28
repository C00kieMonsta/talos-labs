import { afterEach, describe, expect, it, vi } from "vitest";
import type { FishyKind, FixProgress, SignalId, WatchActivityEvent, WatchState } from "@talos/core";
import { boundsFor, FISHY_KINDS, investigationSet, PLAYBOOK, RATING_ORDER, rateWatch, safeSentence, safeWindowSentence } from "@talos/core";
import type { WatchDemoFlags, WatchDemoInvestigate } from "../app/demo-boot";
import { DEFAULT_WATCH_DEMO, parseWatchDemoQuery, WATCH_INVESTIGATE } from "../app/demo-boot";
import { DEFAULT_FLIP_AFTER_MS, DEFAULT_WATCH_DELAY_MS, DEMO_INVESTIGATE_REASON, DEMO_REASONS, DEMO_WATCH_PLAN_TTL_MS, DETAIL_ITEMS, DemoWatch, seededMovedAside, SIGNAL_SETS } from "./demo-watch";

const NOW = "2026-10-17T12:00:00.000Z";

/** The main window's fishy base carries licensed=1, so the tests start licensed unless they say otherwise. */
function flags(over: Partial<WatchDemoFlags> = {}): WatchDemoFlags {
  return { ...DEFAULT_WATCH_DEMO, licensed: true, ...over };
}

function make(over: Partial<WatchDemoFlags> = {}, now: () => string = () => NOW): DemoWatch {
  return new DemoWatch(flags(over), 0, now);
}

function kinds(): string[] {
  return (window.__talosDemoCalls ?? []).map((c) => c.kind);
}

afterEach(() => {
  delete window.__talosDemoCalls;
});

describe("DemoWatch per ?watch=", () => {
  it("absent: calm, enabled, not first run, no items, nothing unavailable", async () => {
    const state = await make().status();
    expect(state).toMatchObject({ enabled: true, firstRun: false, rating: "calm", checking: false, everyMinutes: 60, notify: true, items: [], unavailable: [], gated: [] });
    expect(state.lastCheckAt).not.toBeNull();
    expect(kinds()).toEqual([]);
  });

  it("calm, look, act, unreadable and first-run", async () => {
    expect(await make({ watch: "calm" }).status()).toMatchObject({ rating: "calm", items: [] });
    const look = await make({ watch: "look" }).status();
    expect(look.rating).toBe("keep_an_eye");
    expect(look.items.map((i) => i.signalId)).toEqual(["sig.persistence_new"]);
    const act = await make({ watch: "act" }).status();
    expect(act.rating).toBe("act_now");
    expect(act.items.map((i) => i.signalId)).toEqual(["sig.persistence_new", "sig.listener_new_ports"]);
    expect(act.items[0]).toMatchObject({ kind: "persistence", severity: "high", points: 6, hasStartupEntry: true, isListener: false, gated: false, snoozedUntil: null });
    const unreadable = await make({ watch: "unreadable" }).status();
    expect(unreadable.rating).toBe("calm");
    expect(unreadable.unavailable).toEqual([
      { probeId: "probe.listeners", reason: "unsigned_build" },
      { probeId: "probe.remote_access", reason: "unsigned_build" },
      { probeId: "probe.file_sharing", reason: "unsigned_build" },
    ]);
    const first = await make({ watch: "first-run" }).status();
    expect(first).toMatchObject({ firstRun: true, rating: "calm", since: null, lastCheckAt: null, cycleIndex: 0, items: [], nextCheckAt: null, lastChangeAt: null, judge: null, report: null, next: null, recentCount: 0, rulesSince: null });
    expect(first.ai).toEqual({ enabled: false, provider: "chatgpt" });
  });

  it("notify=look records the quiet banner for a look state, and every banner reaches onNotified once with its grade (DESIGN-SIMPLE section 6)", async () => {
    vi.useFakeTimers();
    try {
      make({ watch: "look", notify: "look" });
      expect(window.__talosDemoCalls).toEqual([{ kind: "watch:notified", arg: "sig.persistence_new" }]);
      delete window.__talosDemoCalls;
      make({ watch: "look", fishy: "remote", fishyGate: true, notify: "look" });
      make({ watch: "look", notify: "look", licensed: false });
      expect(kinds()).toEqual([]);
      const look = make({ watch: "look", fishy: "dns", notify: "look" });
      const act = make({ watch: "act" });
      const none = make({ watch: "look" });
      const events: unknown[] = [];
      look.onNotified((e) => events.push(e));
      act.onNotified((e) => events.push(e));
      none.onNotified((e) => events.push(e));
      const dropped = look.onNotified((e) => events.push(e));
      dropped();
      expect(events).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(events).toEqual([
        { signalId: "sig.dns_manual", grade: "look" },
        { signalId: "sig.persistence_new", grade: "act" },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the window fields: next check in 48 minutes, the last change 3 days ago, the report with its next step, and the count of items", async () => {
    const calm = await make({ watch: "calm", watchAi: "chatgpt" }).status();
    expect(calm.nextCheckAt).toBe("2026-10-17T12:48:00.000Z");
    expect(calm.lastChangeAt).toBe("2026-10-14T12:00:00.000Z");
    expect(calm.report).toEqual({ reportId: "demo-report", scannedAt: "2026-10-17T10:00:00.000Z", score: 72, grade: "fair" });
    expect(calm.next).toEqual({ reportId: "demo-report", ruleId: "TL-MAC-001", kind: "fix" });
    expect(calm.rulesSince).toBeNull();
    expect(calm.recentCount).toBe(0);
    expect(calm.pausedUntil).toBeNull();
    expect((await make({ watch: "act" }).status()).recentCount).toBe(2);
  });

  it("paused, not-connected, look-empty and no-report", async () => {
    const paused = await make({ watch: "paused" }).status();
    expect(paused).toMatchObject({ rating: "calm", items: [], pausedUntil: "2026-10-17T13:00:00.000Z" });
    const notConnected = await make({ watch: "not-connected", watchAi: "chatgpt" }).status();
    expect(notConnected).toMatchObject({ rating: "calm", ai: { enabled: false, provider: null }, judge: null });
    expect(notConnected.report).not.toBeNull();
    const lookEmpty = await make({ watch: "look-empty", watchAi: "chatgpt" }).status();
    expect(lookEmpty).toMatchObject({ rating: "keep_an_eye", items: [], recentCount: 1, rulesSince: { reportId: "demo-report", appeared: 1 } });
    expect(lookEmpty.judge?.rating).toBe("keep_an_eye");
    const noReport = await make({ watch: "no-report", watchAi: "chatgpt" }).status();
    expect(noReport).toMatchObject({ rating: "calm", report: null, next: null });
    expect(noReport.judge?.rating).toBe("calm");
  });

  it("watchAi decides ai and the judge: ChatGPT and Claude in every rating, Apple never on calm, limit and off none", async () => {
    for (const watch of ["calm", "look", "act"] as const) {
      const chatgpt = await make({ watch, watchAi: "chatgpt" }).status();
      expect(chatgpt.ai).toEqual({ enabled: true, provider: "chatgpt" });
      expect(chatgpt.judge).toEqual({ provider: "chatgpt", at: "2026-10-17T11:48:00.000Z", rating: chatgpt.rating, reason: DEMO_REASONS[chatgpt.rating] });
      const claude = await make({ watch, watchAi: "claude" }).status();
      expect(claude.ai).toEqual({ enabled: true, provider: "claude_plan" });
      expect(claude.judge?.provider).toBe("claude_plan");
      const apple = await make({ watch, watchAi: "apple" }).status();
      expect(apple.ai).toEqual({ enabled: true, provider: "apple" });
      expect(apple.judge === null, watch).toBe(watch === "calm");
      expect((await make({ watch, watchAi: "limit" }).status()).ai).toEqual({ enabled: true, provider: "chatgpt" });
      expect((await make({ watch, watchAi: "limit" }).status()).judge).toBeNull();
      expect((await make({ watch, watchAi: "off" }).status()).ai).toEqual({ enabled: false, provider: "chatgpt" });
      expect((await make({ watch, watchAi: "off" }).status()).judge).toBeNull();
      expect((await make({ watch }).status()).judge).toBeNull();
    }
  });

  it("every demo reason passes safeWindowSentence for its rating and stays within 120 characters", () => {
    for (const rating of RATING_ORDER) {
      expect(DEMO_REASONS[rating].length).toBeLessThanOrEqual(120);
      expect(safeWindowSentence(DEMO_REASONS[rating], rating), rating).toBe(true);
    }
  });

  it("watchReason=0 hides the judge and watchNext=0 hides the next step", async () => {
    const noReason = await make({ watch: "calm", watchAi: "chatgpt", watchReason: false }).status();
    expect(noReason.judge).toBeNull();
    expect(noReason.next).not.toBeNull();
    const noNext = await make({ watch: "calm", watchAi: "chatgpt", watchNext: false }).status();
    expect(noNext.next).toBeNull();
    expect(noNext.report).not.toBeNull();
    expect(noNext.judge).not.toBeNull();
  });

  it("watch_flip re-rates after the delay and emits onState, with the judge following the rating", async () => {
    vi.useFakeTimers();
    try {
      const port = make({ watch: "calm", watchAi: "chatgpt", watchFlip: "act_now", watchFlipAfter: 250 });
      const states: WatchState[] = [];
      port.onState((s) => states.push(s));
      expect((await port.status()).rating).toBe("calm");
      vi.advanceTimersByTime(249);
      expect(states).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(states).toHaveLength(1);
      const flipped = await port.status();
      expect(flipped.rating).toBe("act_now");
      expect(flipped.items.map((i) => i.signalId)).toEqual(["sig.persistence_new", "sig.listener_new_ports"]);
      expect(flipped.judge).toMatchObject({ rating: "act_now", reason: DEMO_REASONS.act_now });
      const byDefault = make({ watch: "act", watchAi: "chatgpt", watchFlip: "calm" });
      const later: WatchState[] = [];
      byDefault.onState((s) => later.push(s));
      vi.advanceTimersByTime(DEFAULT_FLIP_AFTER_MS - 1);
      expect(later).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(later[0]).toMatchObject({ rating: "calm", items: [] });
      expect(later[0]?.judge?.rating).toBe("calm");
      const look = make({ watch: "calm", watchFlip: "keep_an_eye", watchFlipAfter: 0 });
      vi.advanceTimersByTime(0);
      const lookState = await look.status();
      expect(lookState.rating).toBe("keep_an_eye");
      expect(lookState.items).toHaveLength(1);
      expect(lookState.judge).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("records watch:notified only when constructed with watch=act, no gate and a licence", async () => {
    make({ watch: "act" });
    expect(window.__talosDemoCalls).toEqual([{ kind: "watch:notified", arg: "sig.persistence_new" }]);
    delete window.__talosDemoCalls;
    make({ watch: "look" });
    make({ watch: "act", fishy: "remote", fishyGate: true });
    make({ watch: "calm", notify: "look" });
    // Unlicensed, the state starts with licensed false and the items wait for the webview's push; Rust would never have notified.
    const unlicensed = await make({ watch: "act", licensed: false }).status();
    expect(unlicensed.licensed).toBe(false);
    expect(unlicensed.items.map((i) => i.signalId)).toEqual(["sig.persistence_new", "sig.listener_new_ports"]);
    expect(kinds()).toEqual([]);
  });
});

describe("DemoWatch per ?fishy=, ?fishyGate=, ?fishyWired=, ?watchAi=, ?ransomNote=", () => {
  it("fishy picks the top item kind and the headline signal for every kind, with the item's playbook actions", async () => {
    const expectedTop: Record<FishyKind, string> = {
      persistence: "sig.persistence_new",
      listener: "sig.listener_new_ports",
      guard: "sig.firewall",
      remote: "sig.remote_access_on",
      admin: "sig.admin_count",
      dns: "sig.dns_manual",
      backup: "sig.backup_auto",
      app: "sig.app_new_unsigned",
      shell: "sig.shell_startup_changed",
      exposure: "sig.internet_sharing_on",
    };
    expect(FISHY_KINDS).toHaveLength(10);
    for (const kind of FISHY_KINDS) {
      const port = make({ watch: "act", fishy: kind });
      const state = await port.status();
      const top = state.items[0];
      expect(top?.kind, kind).toBe(kind);
      expect(top?.signalId, kind).toBe(expectedTop[kind]);
      expect(state.rating, kind).toBe("act_now");
      // look keeps the kind's own signal alone, and the rating is what the rules give that one signal.
      const look = await make({ watch: "look", fishy: kind }).status();
      expect(look.items[0]?.kind, kind).toBe(kind);
      expect(look.items[0]?.signalId, kind).toBe(expectedTop[kind]);
      expect(look.rating, kind).toBe("keep_an_eye");
      expect(top?.isListener, kind).toBe(kind === "listener");
      expect(top?.hasStartupEntry, kind).toBe(kind === "persistence");
      for (const id of top?.actionIds ?? []) {
        const row = PLAYBOOK.find((r) => r.id === id);
        expect(row?.triggers, `${kind} ${id}`).toContain(top?.signalId);
      }
      expect(port.fishyKind).toBe(kind);
    }
  });

  it("every signal set rates as boundsFor says: look within the first signal's bounds, act within the pair's, the gated kinds through the gate", async () => {
    for (const kind of FISHY_KINDS) {
      const set = SIGNAL_SETS[kind];
      expect(set.length, kind).toBe(2);
      const act = make({ watch: "act", fishy: kind });
      const context = await act.context();
      const bounds = boundsFor(context.signals);
      // The pair sets the floor at act now by the rules alone (two pair groups within a day, a stand-alone flip, or a gate answered No).
      expect(bounds.floor, kind).toBe("act_now");
      expect(RATING_ORDER.indexOf(rateWatch(context, null)), kind).toBeGreaterThanOrEqual(RATING_ORDER.indexOf("keep_an_eye"));
      expect(context.signals.map((s) => s.signalId), kind).toEqual(set.map((s) => s.signalId));
      const look = await make({ watch: "look", fishy: kind }).context();
      expect(look.signals, kind).toHaveLength(1);
      expect(look.signals[0]?.signalId, kind).toBe(set[0]?.signalId);
    }
    // A digest reading carries its change as the value and no previous; a counter or flag carries both.
    const shell = await make({ watch: "act", fishy: "shell" }).context();
    expect(shell.signals[0]).toMatchObject({ signalId: "sig.shell_startup_changed", value: "changed", previous: null, change: "changed" });
    expect(shell.signals[1]).toMatchObject({ signalId: "sig.dyld_insert_set", value: true, previous: false, change: "changed" });
    const app = await make({ watch: "act", fishy: "app" }).context();
    expect(app.signals[0]).toMatchObject({ signalId: "sig.app_new_unsigned", value: 1, previous: 0 });
    const exposure = await make({ watch: "act", fishy: "exposure", fishyGate: true }).status();
    expect(exposure.gated).toEqual(["sig.internet_sharing_on"]);
    expect(exposure.items[0]).toMatchObject({ kind: "exposure", gated: true, hasStartupEntry: false, isListener: false });
    expect((await make({ watch: "act", fishy: "exposure" }).status()).items.map((i) => i.signalId)).toEqual(["sig.internet_sharing_on", "sig.airdrop_everyone"]);
  });

  it("the app and shell Details rows attach to their item through the listing's siblings; exposure carries the id alone", async () => {
    const app = await make({ watch: "act", fishy: "app" }).details();
    expect(app.items[0]).toEqual(DETAIL_ITEMS.app);
    expect(app.items[0]).toMatchObject({ signalId: "sig.app_new_unsigned", label: "Helper.app", programPath: "/Applications/Helper.app", signature: "unsigned" });
    expect(app.items[1]).toEqual({ signalId: "sig.dyld_insert_set" });
    const shell = await make({ watch: "act", fishy: "shell" }).details();
    expect(shell.items[0]).toEqual({ signalId: "sig.shell_startup_changed", filePath: "/Users/demo/.zshrc" });
    const exposure = await make({ watch: "act", fishy: "exposure" }).details();
    expect(exposure.items).toEqual([{ signalId: "sig.internet_sharing_on" }, { signalId: "sig.airdrop_everyone" }]);
    // A row for a sibling of the item's signal binds too, as detailsItemFor reads it.
    expect(DETAIL_ITEMS.persistence.signalId).toBe("sig.persistence_new");
    const persistence = await make({ watch: "act", fishy: "persistence" }).details();
    expect(persistence.items[0]?.plistPath).toMatch(/\.plist$/);
    expect(JSON.stringify(await make({ watch: "act", fishy: "app" }).context())).not.toMatch(/Helper|Applications/);
  });

  it("coverage drives the unavailable rows, the switch and the licence; absent leaves the state alone", async () => {
    expect((await make({ coverage: "unsigned" }).status())).toMatchObject({ enabled: true, licensed: true, unavailable: [{ probeId: "probe.listeners", reason: "unsigned_build" }] });
    expect((await make({ coverage: "signed", watch: "unreadable" }).status()).unavailable).toEqual([]);
    expect((await make({ coverage: "off" }).status())).toMatchObject({ enabled: false, licensed: true, unavailable: [] });
    const unlicensed = await make({ coverage: "unlicensed", licensed: true }).status();
    expect(unlicensed).toMatchObject({ enabled: true, licensed: false });
    expect((await make({ coverage: null, watch: "unreadable" }).status()).unavailable).toHaveLength(3);
    expect((await make({ coverage: null }).status()).enabled).toBe(true);
    // An unlicensed coverage state never notifies, even with act.
    make({ coverage: "unlicensed", watch: "act" });
    expect(kinds()).toEqual([]);
  });

  it("fishyGate puts the top item in gated; answering No lifts it and rates act now; Yes drops it", async () => {
    const port = make({ watch: "look", fishy: "remote", fishyGate: true });
    const state = await port.status();
    expect(state.gated).toEqual(["sig.remote_access_on"]);
    expect(state.items[0]?.gated).toBe(true);
    const seen: WatchState[] = [];
    port.onState((s) => seen.push(s));
    await port.answerGate("sig.remote_access_on", false);
    expect(seen.at(-1)).toMatchObject({ gated: [], rating: "act_now" });
    expect(seen.at(-1)?.items[0]?.gated).toBe(false);
    const mine = make({ watch: "look", fishy: "admin", fishyGate: true });
    await mine.answerGate("sig.admin_count", true);
    expect(await mine.status()).toMatchObject({ gated: [], rating: "calm", items: [] });
    expect(kinds()).toEqual(["watch_answer_gate", "watch_answer_gate"]);
  });

  it("fishyWired sets details.wifiAvailable false; details carry fixture text only for the kind's signal", async () => {
    expect((await make({ watch: "act", fishyWired: true }).details()).wifiAvailable).toBe(false);
    const details = await make({ watch: "act" }).details();
    expect(details.wifiAvailable).toBe(true);
    expect(details.items[0]).toMatchObject({ signalId: "sig.persistence_new", scope: "user_agent" });
    expect(details.items[0]?.plistPath).toMatch(/\.plist$/);
    expect(details.items[1]).toEqual({ signalId: "sig.listener_new_ports", port: 4444, processName: "helper" });
    const listener = await make({ watch: "act", fishy: "listener" }).details();
    expect(listener.items[0]).toEqual({ signalId: "sig.listener_new_ports", port: 4444, processName: "helper" });
  });

  it("watchAi picks the provider and the sentence; off, limit and absent give none; limit also gives no last verdict", async () => {
    const cases: [WatchDemoFlags["watchAi"], string | null, boolean][] = [
      ["apple", "apple", true],
      ["chatgpt", "chatgpt", true],
      ["claude", "claude_plan", true],
      ["off", null, false],
      ["limit", null, false],
      [null, null, false],
    ];
    for (const [ai, provider, verdict] of cases) {
      const port = make({ watch: "act", watchAi: ai });
      const top = (await port.status()).items[0];
      expect(top?.modelProvider, String(ai)).toBe(provider);
      expect(top?.modelSentence === null, String(ai)).toBe(provider === null);
      expect((await port.context()).lastVerdict === null, String(ai)).toBe(!verdict);
    }
  });

  it("the context is the model document: bounds from the signals, the four profile fields, the closed lists", async () => {
    const port = make({ watch: "act", fishy: "guard" });
    await port.setProfile({ role: "freelancer", technical: "high", handlesClientData: true, laptopLeavesHome: false, extra: "x" } as never, undefined, true);
    const context = await port.context();
    expect(context).toMatchObject({ schemaVersion: 1, os: "macos", floor: "act_now", ceiling: "act_now", rules: [] });
    expect(context.profile).toEqual({ role: "freelancer", technical: "high", handlesClientData: true, laptopLeavesHome: false });
    expect(context.signals.map((s) => s.signalId)).toEqual(["sig.firewall", "sig.gatekeeper"]);
    expect(context.recent).toHaveLength(2);
    expect(JSON.stringify(context)).not.toMatch(/\.plist|\/Users|helper/);
    expect((await make().context()).floor).toBe("calm");
  });

  it("a false push clears model output and keeps local signals", async () => {
    const port = make({ watch: "act" });
    const states: WatchState[] = [];
    port.onState((s) => states.push(s));
    const before = await port.status();
    expect(before.licensed).toBe(true);
    expect(before.items.length).toBeGreaterThan(0);
    const profile = { role: "individual", technical: "low", handlesClientData: false, laptopLeavesHome: true } as const;
    await port.setProfile(profile, undefined, true);
    expect(await port.status()).toEqual(before);
    expect(states).toEqual([]);
    await port.setProfile(profile, undefined, false);
    const after = await port.status();
    expect(after).toMatchObject({ licensed: false, rating: before.rating, items: before.items, gated: before.gated, unavailable: before.unavailable, judge: null });
    expect(states).toEqual([after]);
    await port.setProfile(profile, undefined, true);
    expect(await port.status()).toEqual({ ...after, licensed: true });
  });
});

describe("DemoWatch recorded calls", () => {
  it("exposes the port on window.__talosDemoWatch for a QA script", () => {
    const port = make({ watch: "act" });
    expect(window.__talosDemoWatch).toBe(port);
    delete window.__talosDemoWatch;
  });

  it("records every call kind with ids, booleans and numbers only", async () => {
    const port = make({ watch: "act" });
    delete window.__talosDemoCalls;
    await port.checkNow();
    await port.pause(60);
    await port.setEnabled(false);
    await port.setInterval(15);
    await port.setNotify(false);
    await port.requestNotifyPermission();
    await port.setProfile({ role: "individual", technical: "low", handlesClientData: false, laptopLeavesHome: true }, undefined, true);
    await port.snooze("sig.listener_new_ports");
    await port.acknowledge("sig.listener_new_ports");
    await port.openSource("act.report");
    const plan = await port.actionPreview("watch.stop_user_agent", { kind: "plist", path: "/Users/demo/Library/LaunchAgents/com.example.helper.plist" });
    expect(await port.actionApply(plan.planId)).toEqual({ ok: true });
    expect((await port.investigate("sig.persistence_new")).reason).toBe("watch_off");
    await port.closeWatch(60);
    expect(window.__talosDemoCalls).toEqual([
      { kind: "watch_check_now" },
      { kind: "watch_pause", arg: 60 },
      { kind: "watch_set_enabled", arg: false },
      { kind: "watch_set_interval", arg: 15 },
      { kind: "watch_set_notify", arg: false },
      { kind: "watch_request_notify_permission" },
      { kind: "watch_set_profile", arg: true },
      { kind: "watch_snooze", arg: "sig.listener_new_ports" },
      { kind: "watch_acknowledge", arg: "sig.listener_new_ports" },
      { kind: "watch_open_source", arg: "act.report" },
      { kind: "watch_action_preview", arg: "watch.stop_user_agent" },
      { kind: "watch_action_apply", arg: "watch.stop_user_agent" },
      { kind: "watch_investigate", arg: "sig.persistence_new" },
      { kind: "watch_close_watch", arg: 60 },
    ]);
    expect(JSON.stringify(window.__talosDemoCalls)).not.toMatch(/https?:|\/Users|\.plist/);
    const state = await port.status();
    expect(state).toMatchObject({ enabled: false, everyMinutes: 15, notify: false, checking: false, cycleIndex: 5 });
    expect(state.pausedUntil).toBe("2026-10-17T13:00:00.000Z");
    expect(state.items.map((i) => i.signalId)).toEqual(["sig.persistence_new"]);
    expect(state.rating, "a lone new item no longer justifies act now").toBe("keep_an_eye");
  });

  it("the login item follows switched on and licensed inside watch_set_enabled and watch_set_profile, with no autostart call, as Rust does", async () => {
    const port = make({ watch: "act" });
    const profile = { role: "individual", technical: "low", handlesClientData: false, laptopLeavesHome: true } as const;
    delete window.__talosDemoCalls;
    expect(await port.autostartIsEnabled()).toBe(false);
    // The launch push with the watch on and a licence writes it.
    await port.setProfile(profile, undefined, true);
    expect(await port.autostartIsEnabled()).toBe(true);
    await port.setEnabled(false);
    expect(await port.autostartIsEnabled()).toBe(false);
    await port.setEnabled(true);
    expect(await port.autostartIsEnabled()).toBe(true);
    // The licence goes and takes it; the switch alone does not bring it back; the licence does.
    await port.setProfile(profile, undefined, false);
    expect(await port.autostartIsEnabled()).toBe(false);
    await port.setEnabled(true);
    expect(await port.autostartIsEnabled()).toBe(false);
    await port.setProfile(profile, undefined, true);
    expect(await port.autostartIsEnabled()).toBe(true);
    expect(kinds().filter((kind) => kind.startsWith("autostart"))).toEqual([]);
  });

  it("setProfile with accepted ids records the licence flag only, never the ids", async () => {
    const port = make({ watch: "act" });
    delete window.__talosDemoCalls;
    const profile = { role: "individual", technical: "low", handlesClientData: false, laptopLeavesHome: true } as const;
    await port.setProfile(profile, undefined, true, ["TL-MAC-001", "TL-MAC-010"]);
    expect(window.__talosDemoCalls).toEqual([{ kind: "watch_set_profile", arg: true }]);
    expect(JSON.stringify(window.__talosDemoCalls)).not.toMatch(/TL-MAC/);
    expect((await port.status()).licensed).toBe(true);
  });

  it("snooze on the top item drops act now, sorts the item last and keeps it shown; acknowledging the last item lands on calm", async () => {
    const port = make({ watch: "act" });
    await port.snooze("sig.persistence_new");
    const after = await port.status();
    expect(after.rating).toBe("keep_an_eye");
    expect(after.items.map((i) => [i.signalId, i.snoozedUntil])).toEqual([
      ["sig.listener_new_ports", null],
      ["sig.persistence_new", "2026-10-31T12:00:00.000Z"],
    ]);
    await port.acknowledge("sig.listener_new_ports");
    expect((await port.status()).items.map((i) => i.signalId)).toEqual(["sig.persistence_new"]);
    await port.acknowledge("sig.persistence_new");
    expect(await port.status()).toMatchObject({ rating: "calm", items: [] });
  });

  it("snooze keeps act now only while an unsnoozed signal justifies it on its own", async () => {
    const port = make({ watch: "act", fishy: "guard" });
    await port.snooze("sig.firewall");
    expect((await port.status()).rating, "Gatekeeper off stands alone").toBe("act_now");
    expect((await port.status()).items.map((i) => i.signalId)).toEqual(["sig.gatekeeper", "sig.firewall"]);
    await port.snooze("sig.gatekeeper");
    expect((await port.status()).rating).toBe("keep_an_eye");
    expect((await port.status()).items.every((i) => i.snoozedUntil !== null)).toBe(true);
  });

  it("checkNow emits checking true then false through onState and clears firstRun", async () => {
    const port = make({ watch: "first-run" });
    const seen: boolean[] = [];
    const off = port.onState((s) => seen.push(s.checking));
    await port.checkNow();
    expect(seen).toEqual([true, false]);
    expect(await port.status()).toMatchObject({ firstRun: false, checking: false, cycleIndex: 1, lastCheckAt: NOW });
    off();
    await port.checkNow();
    expect(seen).toHaveLength(2);
  });

  it("checkNow lifts a pause as Rust does, from the first state it publishes", async () => {
    const port = make({ watch: "paused" });
    expect((await port.status()).pausedUntil).toBe("2026-10-17T13:00:00.000Z");
    const seen: (string | null)[] = [];
    port.onState((s) => seen.push(s.pausedUntil));
    await port.checkNow();
    expect(seen).toEqual([null, null]);
    expect(await port.status()).toMatchObject({ pausedUntil: null, checking: false, rating: "calm", lastCheckAt: NOW });
  });

  it("check_delay holds checking true for that long after Check now, whatever the demo delay", async () => {
    vi.useFakeTimers();
    try {
      const port = new DemoWatch(flags({ watch: "look", watchCheckDelay: 250 }), 0, () => NOW);
      const seen: boolean[] = [];
      port.onState((s) => seen.push(s.checking));
      const done = port.checkNow();
      await vi.advanceTimersByTimeAsync(249);
      expect(seen).toEqual([true]);
      await vi.advanceTimersByTimeAsync(1);
      await done;
      expect(seen).toEqual([true, false]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a Check now while one runs starts nothing new, as Rust coalesces", async () => {
    vi.useFakeTimers();
    try {
      const port = new DemoWatch(flags({ watch: "calm", watchCheckDelay: 250 }), 0, () => NOW);
      const before = (await port.status()).cycleIndex;
      const seen: boolean[] = [];
      port.onState((s) => seen.push(s.checking));
      const first = port.checkNow();
      await vi.advanceTimersByTimeAsync(100);
      await Promise.all([port.checkNow(), port.checkNow(), port.checkNow()]);
      await vi.advanceTimersByTimeAsync(150);
      await first;
      expect(seen).toEqual([true, false]);
      expect((await port.status()).cycleIndex).toBe(before + 1);
      expect(kinds().filter((k) => k === "watch_check_now")).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("openMain reaches onOpen listeners with the question and records the screen only", async () => {
    const port = make();
    const opened: unknown[] = [];
    const off = port.onOpen((e) => opened.push(e));
    await port.openMain("settings_watch");
    await port.openMain("chat", "What changed?");
    await port.openMain("chat");
    off();
    await port.openMain("home");
    expect(opened).toEqual([{ screen: "settings_watch" }, { screen: "chat", question: "What changed?" }, { screen: "chat" }]);
    expect(window.__talosDemoCalls).toEqual([
      { kind: "watch_open_main", arg: "settings_watch" },
      { kind: "watch_open_main", arg: "chat" },
      { kind: "watch_open_main", arg: "chat" },
      { kind: "watch_open_main", arg: "home" },
    ]);
    expect(JSON.stringify(window.__talosDemoCalls)).not.toContain("What changed");
    expect(port.onNotified(() => undefined)()).toBe(true);
  });

  it("setProfile takes and ignores next", async () => {
    const port = make({ watch: "calm", watchAi: "chatgpt" });
    const profile = { role: "individual", technical: "low", handlesClientData: false, laptopLeavesHome: true } as const;
    const before = await port.status();
    await port.setProfile(profile, undefined, true, [], { reportId: "r-9", ruleId: "TL-MAC-002", kind: "show" });
    await port.setProfile(profile, undefined, true, undefined, null);
    expect(await port.status()).toEqual(before);
    expect(JSON.stringify(window.__talosDemoCalls)).not.toContain("r-9");
  });
});

describe("DemoWatch plans", () => {
  it("previews the one watch action with the entry's path, refuses no path, and never a removed row or a rule id", async () => {
    const port = make({ watch: "act" });
    const plist = "/Users/demo/Library/LaunchAgents/com.example.helper.plist";
    const agent = await port.actionPreview("watch.stop_user_agent", { kind: "plist", path: plist });
    expect(agent.actionId).toBe("watch.stop_user_agent");
    expect(agent.lines.map((line) => line.privilege)).toEqual(["user"]);
    expect(agent.lines[0]?.text).toContain(plist);
    expect(Date.parse(agent.expiresAt) - Date.parse(NOW)).toBe(DEMO_WATCH_PLAN_TTL_MS);
    await expect(port.actionPreview("watch.stop_user_agent", { kind: "none" })).rejects.toBe("invalid_choice");
    for (const id of ["watch.wifi_off", "watch.wifi_on", "watch.block_incoming", "watch.allow_incoming", "watch.stop_daemon", "TL-MAC-002"]) {
      await expect(port.actionPreview(id as never, { kind: "none" }), id).rejects.toBe("not_in_catalog");
    }
    expect(JSON.stringify(window.__talosDemoCalls)).not.toMatch(/\.plist/);
  });

  it("apply reports progress, expires after five minutes, cancels on abort, and leaves the closer watch to the recover screen", async () => {
    let now = Date.parse(NOW);
    const port = new DemoWatch(flags({ watch: "act" }), 0, () => new Date(now).toISOString());
    const plist = { kind: "plist", path: "/Users/demo/Library/LaunchAgents/com.example.helper.plist" } as const;
    const plan = await port.actionPreview("watch.stop_user_agent", plist);
    const seen: FixProgress[] = [];
    expect(await port.actionApply(plan.planId, { onProgress: (p) => seen.push(p) })).toEqual({ ok: true });
    expect(seen).toEqual([{ planId: plan.planId, phase: "running", step: 1, of: 1 }]);
    expect((await port.status()).closeWatchUntil).toBeNull();
    expect(await port.actionApply(plan.planId)).toEqual({ ok: false, error: "plan_expired", step: null });

    const stale = await port.actionPreview("watch.stop_user_agent", plist);
    now += DEMO_WATCH_PLAN_TTL_MS;
    expect(await port.actionApply(stale.planId)).toEqual({ ok: false, error: "plan_expired", step: null });

    const slow = new DemoWatch(flags({ watch: "act" }), 50, () => new Date(now).toISOString());
    const cancelled = await slow.actionPreview("watch.stop_user_agent", plist);
    const controller = new AbortController();
    const pending = slow.actionApply(cancelled.planId, { signal: controller.signal });
    controller.abort();
    expect(await pending).toEqual({ ok: false, error: "cancelled", step: 1 });
    expect(kinds().filter((k) => k === "watch_action_apply")).toHaveLength(4);
    vi.restoreAllMocks();
  });
});

describe("DemoWatch investigate", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function round(over: Partial<WatchDemoFlags>, signalId: SignalId = "sig.persistence_new") {
    vi.useFakeTimers();
    const port = new DemoWatch(flags({ watch: "look", watchAi: "chatgpt", ...over }), DEFAULT_WATCH_DELAY_MS, () => NOW);
    const events: WatchActivityEvent[] = [];
    const states: WatchState[] = [];
    port.onActivity((e) => events.push(e));
    port.onState((s) => states.push(s));
    return { port, events, states, ack: port.investigate(signalId) };
  }

  it("the reason passes safeSentence and the param list is the seven values", () => {
    expect(safeSentence(DEMO_INVESTIGATE_REASON)).toBe(true);
    expect(WATCH_INVESTIGATE).toEqual(["same", "changed", "unavailable", "cap", "limit", "noprovider", "off"]);
  });

  it("parseWatchDemoQuery reads investigate= and closeWatch=60, and leaves both keys out otherwise", () => {
    for (const value of WATCH_INVESTIGATE) expect(parseWatchDemoQuery(new URLSearchParams(`investigate=${value}`)).investigate).toBe(value);
    expect(parseWatchDemoQuery(new URLSearchParams("closeWatch=60"))).toMatchObject({ closeWatch: 60 });
    const none = parseWatchDemoQuery(new URLSearchParams("investigate=maybe&closeWatch=30"));
    expect(none).toEqual(DEFAULT_WATCH_DEMO);
    expect(Object.keys(none)).not.toContain("investigate");
    expect(Object.keys(none)).not.toContain("closeWatch");
  });

  it("acks at once with a queued demo round id, records the call, and emits nothing until the timers run", async () => {
    const { events, states, ack } = round({ investigate: "same" });
    expect(await ack).toEqual({ roundId: "demo-round-1", queued: true, reason: null });
    expect(window.__talosDemoCalls).toEqual([{ kind: "watch_investigate", arg: "sig.persistence_new" }]);
    expect(events).toEqual([]);
    expect(states).toEqual([]);
  });

  it("emits one running then one terminal emit per row of investigationSet, DEFAULT_WATCH_DELAY_MS apart, one running row at a time", async () => {
    const { events, states } = round({ investigate: "changed" });
    const rows = investigationSet("sig.persistence_new");
    expect(rows).toEqual(["probe.persistence", "probe.listeners", "probe.scheduled_jobs"]);
    for (let k = 0; k < rows.length; k += 1) {
      // The k-th running emit lands at (2k) * delay: the first one on the next tick, the others a delay after the previous terminal.
      vi.advanceTimersByTime(k === 0 ? 0 : DEFAULT_WATCH_DELAY_MS - 1);
      expect(events, `before running ${k}`).toHaveLength(k === 0 ? 1 : 2 * k);
      if (k > 0) vi.advanceTimersByTime(1);
      expect(events.at(-1)).toEqual({ roundId: "demo-round-1", probeId: rows[k], status: "running", startedAt: NOW });
      vi.advanceTimersByTime(DEFAULT_WATCH_DELAY_MS - 1);
      expect(events, `before terminal ${k}`).toHaveLength(2 * k + 1);
      vi.advanceTimersByTime(1);
      expect(events.at(-1)).toMatchObject({ roundId: "demo-round-1", probeId: rows[k], status: "done", startedAt: NOW, endedAt: NOW, outcome: "changed" });
      // A row's terminal emit precedes the next row's running emit.
      expect(events.filter((e) => e.status === "running").length - events.filter((e) => e.status !== "running").length).toBe(0);
    }
    expect(events).toHaveLength(6);
    expect(events.map((e) => e.status)).toEqual(["running", "done", "running", "done", "running", "done"]);
    // The re-rate publishes once, after the last row.
    expect(states).toHaveLength(1);
    expect(states[0]).toMatchObject({ rating: "keep_an_eye", cycleIndex: 5, lastCheckAt: NOW });
    expect(states[0]?.items.map((i) => i.signalId)).toEqual(["sig.persistence_new"]);
  });

  it("the words per param: same, changed, unavailable with failed; cap, limit, noprovider, off give same", () => {
    const expectWord = (param: WatchDemoInvestigate, outcome: string, status: string) => {
      const { events } = round({ investigate: param });
      vi.advanceTimersByTime(6 * DEFAULT_WATCH_DELAY_MS);
      const terminal = events.filter((e) => e.status !== "running");
      expect(terminal, param).toHaveLength(3);
      for (const e of terminal) expect(e, param).toMatchObject({ outcome, status });
      vi.useRealTimers();
    };
    expectWord("same", "same", "done");
    expectWord("changed", "changed", "done");
    expectWord("unavailable", "unavailable", "failed");
    expectWord("cap", "same", "done");
    expectWord("limit", "same", "done");
    expectWord("noprovider", "same", "done");
    expectWord("off", "same", "done");
  });

  it("the reason sits on the first row only, with a provider, and only for same, changed and unavailable", () => {
    const reasons = (over: Partial<WatchDemoFlags>) => {
      const { events } = round(over);
      vi.advanceTimersByTime(6 * DEFAULT_WATCH_DELAY_MS);
      const out = events.map((e) => e.reason);
      vi.useRealTimers();
      return out;
    };
    expect(reasons({ investigate: "same" })).toEqual([undefined, DEMO_INVESTIGATE_REASON, undefined, undefined, undefined, undefined]);
    expect(reasons({ investigate: "changed", watchAi: "claude" })[1]).toBe(DEMO_INVESTIGATE_REASON);
    expect(reasons({ investigate: "unavailable", watchAi: "apple" })[1]).toBe(DEMO_INVESTIGATE_REASON);
    expect(reasons({ investigate: "same", watchAi: "off" }).every((r) => r === undefined)).toBe(true);
    expect(reasons({ investigate: "same", watchAi: "limit" }).every((r) => r === undefined)).toBe(true);
    expect(reasons({ investigate: "same", watchAi: null }).every((r) => r === undefined)).toBe(true);
    expect(reasons({ investigate: "cap" }).every((r) => r === undefined)).toBe(true);
    expect(reasons({ investigate: "limit" }).every((r) => r === undefined)).toBe(true);
    expect(reasons({ investigate: "noprovider" }).every((r) => r === undefined)).toBe(true);
    expect(reasons({ investigate: "off" }).every((r) => r === undefined)).toBe(true);
  });

  it("the roundReason sits on the last emit only: cap, limit, noprovider and off map to their words, the three word values carry none", () => {
    const roundReasons = (param: WatchDemoInvestigate) => {
      const { events } = round({ investigate: param });
      vi.advanceTimersByTime(6 * DEFAULT_WATCH_DELAY_MS);
      const out = events.map((e) => e.roundReason);
      vi.useRealTimers();
      return out;
    };
    expect(roundReasons("cap")).toEqual([undefined, undefined, undefined, undefined, undefined, "cap_reached"]);
    expect(roundReasons("limit").at(-1)).toBe("limit_reached");
    expect(roundReasons("noprovider").at(-1)).toBe("no_provider");
    expect(roundReasons("off")).toEqual([undefined, undefined, undefined, undefined, undefined, "ai_off"]);
    for (const param of ["same", "changed", "unavailable"] as const) expect(roundReasons(param).every((r) => r === undefined), param).toBe(true);
  });

  it("an inactive state answers watch_off with no emits, even with investigate=off; a missing item or an empty set answers no_item", async () => {
    const disabled = round({ investigate: "off", coverage: "off" });
    expect(await disabled.ack).toEqual({ roundId: "demo-round-1", queued: false, reason: "watch_off" });
    vi.advanceTimersByTime(10 * DEFAULT_WATCH_DELAY_MS);
    expect(disabled.events).toEqual([]);
    expect(disabled.states).toEqual([]);
    vi.useRealTimers();
    const unlicensed = round({ investigate: "same", licensed: false });
    expect((await unlicensed.ack).reason).toBe("watch_off");
    vi.useRealTimers();
    const calm = round({ investigate: "same", watch: "calm" });
    expect(await calm.ack).toEqual({ roundId: "demo-round-1", queued: false, reason: "no_item" });
    vi.useRealTimers();
    const orphan = round({ investigate: "same", watch: "act" }, "sig.login_items_count");
    expect((await orphan.ack).reason).toBe("no_item");
    vi.advanceTimersByTime(10 * DEFAULT_WATCH_DELAY_MS);
    expect(orphan.events).toEqual([]);
    expect(kinds().filter((k) => k === "watch_investigate")).toHaveLength(4);
  });

  it("round ids count up, a single-row signal emits two rows, and an act state re-rates to act now", async () => {
    const { port, events, states } = round({ investigate: "same", watch: "act", fishy: "guard" }, "sig.firewall");
    expect(await port.investigate("sig.gatekeeper")).toEqual({ roundId: "demo-round-2", queued: true, reason: null });
    vi.advanceTimersByTime(2 * DEFAULT_WATCH_DELAY_MS);
    expect(events.filter((e) => e.roundId === "demo-round-1").map((e) => [e.probeId, e.status])).toEqual([["probe.firewall", "running"], ["probe.firewall", "done"]]);
    expect(events.filter((e) => e.roundId === "demo-round-2").map((e) => e.probeId)).toEqual(["probe.platform_integrity", "probe.platform_integrity"]);
    expect(states.at(-1)?.rating).toBe("act_now");
    expect(JSON.stringify(events)).not.toMatch(/https?:|\/Users|\.plist/);
  });
});

describe("DemoWatch closeWatch", () => {
  it("closeWatch=60 seeds the hour at 15 minutes, and absent leaves the closer watch off", async () => {
    expect(await make({ watch: "calm", closeWatch: 60 }).status()).toMatchObject({ everyMinutes: 15, closeWatchUntil: "2026-10-17T13:00:00.000Z" });
    expect(await make({ watch: "calm" }).status()).toMatchObject({ everyMinutes: 60, closeWatchUntil: null });
  });

  it("records the minutes, sets the hour or the day, never shortens, and refuses anything else", async () => {
    const port = make({ watch: "calm" });
    const states: WatchState[] = [];
    port.onState((s) => states.push(s));
    await port.closeWatch(60);
    expect(states.at(-1)).toMatchObject({ everyMinutes: 15, closeWatchUntil: "2026-10-17T13:00:00.000Z" });
    await port.closeWatch(1440);
    expect(states.at(-1)?.closeWatchUntil).toBe("2026-10-18T12:00:00.000Z");
    await port.closeWatch(60);
    expect(states.at(-1)?.closeWatchUntil, "an hour never shortens a day").toBe("2026-10-18T12:00:00.000Z");
    await expect(port.closeWatch(30 as never)).rejects.toBe("invalid_input");
    expect(window.__talosDemoCalls).toEqual([
      { kind: "watch_close_watch", arg: 60 },
      { kind: "watch_close_watch", arg: 1440 },
      { kind: "watch_close_watch", arg: 60 },
    ]);
  });

  it("the recover screen's day keeps a day already running and extends an hour to the day", async () => {
    const port = make({ watch: "act", closeWatch: 60 });
    expect((await port.status()).closeWatchUntil).toBe("2026-10-17T13:00:00.000Z");
    await port.closeWatch(1440);
    expect((await port.status()).closeWatchUntil).toBe("2026-10-18T12:00:00.000Z");
    await port.closeWatch(60);
    expect((await port.status()).closeWatchUntil).toBe("2026-10-18T12:00:00.000Z");
  });
});

/* DESIGN-MOVE-ASIDE: the move aside, put back and the moved-aside list. */

describe("DemoWatch move aside and put back", () => {
  const PLIST = "/Users/demo/Library/LaunchAgents/com.example.helper.plist";

  it("moved=1 seeds one row a day old, whatever the licence; absent seeds none", async () => {
    expect(await make().movedAside()).toEqual([]);
    const seeded = await make({ moved: true, licensed: false }).movedAside();
    expect(seeded).toEqual([seededMovedAside(NOW)]);
    expect(seeded[0]).toEqual({ original: "/Users/demo/Library/LaunchAgents/com.example.updater.plist", name: "com.example.updater.plist", movedAt: "2026-10-16T12:00:00.000Z" });
    expect(parseWatchDemoQuery(new URLSearchParams("moved=1")).moved).toBe(true);
    expect("moved" in parseWatchDemoQuery(new URLSearchParams("moved=0"))).toBe(false);
    expect(kinds()).toEqual([]);
  });

  it("a move binds only the flagged user agent, adds its row at the top, and cannot move it twice", async () => {
    const port = make({ watch: "act", moved: true });
    const plan = await port.actionPreview("watch.move_aside_user_agent", { kind: "plist", path: PLIST });
    expect(plan.lines.map((line) => line.text)).toEqual([
      `/bin/launchctl bootout gui/501 ${PLIST}`,
      `/bin/mv -n ${PLIST} /Users/demo/Library/Application Support/si.taloslabs.desktop/quarantine/20261017T120000000Z-user_agent`,
    ]);
    expect(plan.reversible).toBe("Put it back in Settings");
    expect(await port.actionApply(plan.planId)).toEqual({ ok: true });
    const rows = await port.movedAside();
    expect(rows.map((row) => row.name)).toEqual(["com.example.helper.plist", "com.example.updater.plist"]);
    expect(rows[0]).toEqual({ original: PLIST, name: "com.example.helper.plist", movedAt: NOW });
    await expect(port.actionPreview("watch.move_aside_user_agent", { kind: "plist", path: PLIST })).rejects.toBe("invalid_choice");
    await expect(port.actionPreview("watch.move_aside_user_agent", { kind: "plist", path: "/Library/LaunchAgents/com.example.helper.plist" })).rejects.toBe("invalid_choice");
    await expect(port.actionPreview("watch.move_aside_user_agent", { kind: "none" })).rejects.toBe("invalid_choice");
    await expect(make({ watch: "calm" }).actionPreview("watch.move_aside_user_agent", { kind: "plist", path: PLIST })).rejects.toBe("invalid_choice");
    expect((window.__talosDemoCalls ?? []).filter((call) => call.kind.startsWith("watch_action")).slice(0, 2)).toEqual([
      { kind: "watch_action_preview", arg: "watch.move_aside_user_agent" },
      { kind: "watch_action_apply", arg: "watch.move_aside_user_agent" },
    ]);
    expect(JSON.stringify(window.__talosDemoCalls)).not.toMatch(/\/Users|\.plist/);
  });

  it("put back binds only a listed original, takes its row out, and needs no licence", async () => {
    const port = make({ moved: true, licensed: false });
    const original = seededMovedAside(NOW).original;
    await expect(port.actionPreview("watch.put_back_user_agent", { kind: "plist", path: PLIST })).rejects.toBe("invalid_choice");
    const plan = await port.actionPreview("watch.put_back_user_agent", { kind: "plist", path: original });
    expect(plan.lines.map((line) => line.text)).toEqual([
      "/bin/mv -n /Users/demo/Library/Application Support/si.taloslabs.desktop/quarantine/20261016T120000000Z-user_agent/com.example.updater.plist /Users/demo/Library/LaunchAgents",
    ]);
    expect(plan.reversible).toBeNull();
    expect(await port.actionApply(plan.planId)).toEqual({ ok: true });
    expect(await port.movedAside()).toEqual([]);
    await expect(port.actionPreview("watch.put_back_user_agent", { kind: "plist", path: original })).rejects.toBe("invalid_choice");
    expect(kinds()).toEqual(["watch_action_preview", "watch_action_preview", "watch_action_apply", "watch_action_preview"]);
  });

  it("a cancelled move adds no row", async () => {
    const port = new DemoWatch(flags({ watch: "act" }), 50, () => NOW);
    const plan = await port.actionPreview("watch.move_aside_user_agent", { kind: "plist", path: PLIST });
    const controller = new AbortController();
    const pending = port.actionApply(plan.planId, { signal: controller.signal });
    controller.abort();
    expect(await pending).toEqual({ ok: false, error: "cancelled", step: 1 });
    expect(await port.movedAside()).toEqual([]);
  });
});
