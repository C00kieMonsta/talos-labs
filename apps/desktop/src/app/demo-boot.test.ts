import { afterEach, describe, expect, it } from "vitest";
import { DEV_MACHINE, MACOS_CATALOG, evaluate } from "@talos/core";
import { DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY, loadSettings } from "../settings";
import { DEFAULT_DAILY_DEMO } from "../adapters/demo-daily";
import { bootDemo, parseBriefDemoQuery, CHAT_DIVIDER_AGO_MS, DEFAULT_CHAT_DEMO, DEFAULT_WATCH_DEMO, DEMO_CONTINUE_KEY, DEMO_GUIDED_MEMORY_KEY, DEMO_REMIND_RULE, DEMO_WATCH_MEMORY_KEY, parseDailyDemoQuery, parseDemoQuery, parseWatchDemoQuery, previousReportFor, seedSettings, withDemoReminder } from "./demo-boot";

afterEach(() => {
  localStorage.clear();
});

describe("parseDemoQuery", () => {
  it("defaults to the dev machine with no flags", () => {
    expect(parseDemoQuery("")).toEqual({
      options: { fixture: "dev-machine", explainerFailure: null },
      reset: false,
      licensed: false,
      provider: null,
      developerMode: false,
      onboarded: false,
      pace: null,
      memory: null,
      since: false,
      continueHome: false,
      technical: null,
      watchDemo: DEFAULT_WATCH_DEMO,
      watchMemory: null,
      chatDemo: DEFAULT_CHAT_DEMO,
      dailyDemo: DEFAULT_DAILY_DEMO,
    });
    expect(DEFAULT_WATCH_DEMO).toEqual({ watch: null, fishy: null, fishyGate: false, fishyWired: false, watchAi: null, ransomNote: false, licensed: false, watchReason: true, watchNext: true, watchFlip: null, watchFlipAfter: null, watchCheckDelay: null, coverage: null, watchOpenScreen: null });
  });

  it("reads every parameter", () => {
    const flags = parseDemoQuery(
      "?fixture=hardened&explainer=timeout&delay=50&reset=1&provider=ollama&dev=1&onboarded=1&licensed=1&fix=wrong_password&batch=partial&scan_error=timeout&fix_delay=10&ai=model_not_ready&ai_ready=500&ai_until=2026-10-16T18%3A00%3A00.000Z&connect=closed&connect_delay=0&claude_fetch=1&fda_after=2&automation=denied&bundled=0&poll_after=3&poll_unavailable_after=4&pace=0&guided=0&memory=%7B%22version%22%3A1%7D&since=1&continue=guided&technical=medium&watch=act&fishy=remote&fishyGate=1&fishyWired=1&watchAi=chatgpt&ransomNote=1&watchReason=0&watchNext=0&watch_flip=act_now&watch_flip_after=250&check_delay=600&watchMemory=%7B%22version%22%3A1%7D",
    );
    expect(flags).toEqual({
      options: {
        fixture: "hardened",
        explainerFailure: "timeout",
        collectDelayMs: 50,
        fix: "wrong_password",
        batch: "partial",
        scanError: "timeout",
        fixDelayMs: 10,
        provider: "ollama",
        ai: "model_not_ready",
        aiUntil: "2026-10-16T18:00:00.000Z",
        connect: "closed",
        connectDelayMs: 0,
        claudeFetch: true,
        aiReadyMs: 500,
        fdaAfter: 2,
        automation: "denied",
        bundled: false,
        pollAfter: 3,
        pollUnavailableAfter: 4,
      },
      reset: true,
      licensed: true,
      provider: "ollama",
      developerMode: true,
      onboarded: true,
      pace: 0,
      memory: '{"version":1}',
      since: true,
      continueHome: true,
      technical: "medium",
      watchDemo: { watch: "act", fishy: "remote", fishyGate: true, fishyWired: true, watchAi: "chatgpt", ransomNote: true, licensed: true, watchReason: false, watchNext: false, watchFlip: "act_now", watchFlipAfter: 250, watchCheckDelay: 600, coverage: null, watchOpenScreen: null },
      watchMemory: '{"version":1}',
      chatDemo: DEFAULT_CHAT_DEMO,
      dailyDemo: DEFAULT_DAILY_DEMO,
    });
  });

  it("parseWatchDemoQuery reads the six watch params and the licence flag and ignores unknown values", () => {
    for (const state of ["calm", "look", "act", "unreadable", "first-run"] as const) expect(parseWatchDemoQuery(new URLSearchParams(`watch=${state}`)).watch).toBe(state);
    for (const kind of ["persistence", "listener", "guard", "remote", "admin", "dns", "backup", "app", "shell", "exposure"] as const) expect(parseWatchDemoQuery(new URLSearchParams(`fishy=${kind}`)).fishy).toBe(kind);
    expect(parseWatchDemoQuery(new URLSearchParams("fishy=app")).fishy).toBe("app");
    for (const ai of ["off", "apple", "chatgpt", "claude", "limit"] as const) expect(parseWatchDemoQuery(new URLSearchParams(`watchAi=${ai}`)).watchAi).toBe(ai);
    expect(parseWatchDemoQuery(new URLSearchParams("watch=panic&fishy=ransomware&watchAi=gemini&fishyGate=yes&fishyWired=0&ransomNote=2&watchReason=2&watchNext=yes&watch_flip=red&watch_flip_after=-1&check_delay=soon&coverage=maybe&watch_open=chat"))).toEqual(DEFAULT_WATCH_DEMO);
    expect(parseWatchDemoQuery(new URLSearchParams(""))).toEqual(DEFAULT_WATCH_DEMO);
    expect(parseWatchDemoQuery(new URLSearchParams("licensed=1")).licensed).toBe(true);
    expect(parseWatchDemoQuery(new URLSearchParams("licensed=yes")).licensed).toBe(false);
    expect(parseWatchDemoQuery(new URLSearchParams("moved=1"))).toEqual({ ...DEFAULT_WATCH_DEMO, moved: true });
    expect(parseWatchDemoQuery(new URLSearchParams("moved=yes"))).toEqual(DEFAULT_WATCH_DEMO);
    expect(parseDemoQuery("?watchMemory=%7B%22version%22%3A1%2C%22fishyRanAt%22%3A%222026-10-16T10%3A00%3A00.000Z%22%7D").watchMemory).toBe('{"version":1,"fishyRanAt":"2026-10-16T10:00:00.000Z"}');
  });

  it("takes watch_after as an alias of poll_after and ignores unknown batch, scan_error and technical values", () => {
    expect(parseDemoQuery("?watch_after=2").options.pollAfter).toBe(2);
    expect(parseDemoQuery("?bundled=1").options.bundled).toBeUndefined();
    expect(parseDemoQuery("?poll_after=1&watch_after=2").options.pollAfter).toBe(1);
    const flags = parseDemoQuery("?batch=nope&scan_error=nope&technical=wizard&continue=fda&guided=1");
    expect(flags.options).toEqual({ fixture: "dev-machine", explainerFailure: null });
    expect(flags.technical).toBeNull();
    expect(flags.continueHome).toBe(false);
  });

  it("picks the unsigned-build fixture, the dev build without the socket table (the owner's report of 2026-10-20)", () => {
    expect(parseDemoQuery("?fixture=unsigned-build").options.fixture).toBe("unsigned-build");
  });

  it("accepts only the closed app-check QA variants", () => {
    for (const mode of ["partial", "unsigned", "unavailable", "listing-limited"] as const) expect(parseDemoQuery(`?app_check=${mode}`).options.appCheck).toBe(mode);
    expect(parseDemoQuery("?app_check=pass&other=1").options.appCheck).toBeUndefined();
  });

  it("turns developer mode on for a Developer provider and ignores unknown values", () => {
    const flags = parseDemoQuery("?fixture=nope&explainer=nope&delay=-3&provider=claude&reset=yes");
    expect(flags.options).toEqual({ fixture: "dev-machine", explainerFailure: null, provider: "claude" });
    expect(flags.provider).toBe("claude");
    expect(flags.developerMode).toBe(true);
    expect(flags.reset).toBe(false);
    expect(parseDemoQuery("?provider=apple").developerMode).toBe(false);
    expect(parseDemoQuery("?provider=browser").provider).toBeNull();
  });

  it("seeds chatgpt and claude_plan without forcing Developer mode", () => {
    for (const provider of ["chatgpt", "claude_plan"] as const) {
      const flags = parseDemoQuery(`?provider=${provider}&ai=not_connected`);
      expect(flags.provider).toBe(provider);
      expect(flags.developerMode).toBe(false);
      expect(flags.options.provider).toBe(provider);
      expect(flags.options.ai).toBe("not_connected");
    }
  });

  it("reads the seven provider states, ai_until, connect, connect_delay and claude_fetch", () => {
    for (const state of ["not_connected", "connecting", "needs_sign_in", "limit_reached", "plan_not_eligible", "provider_unavailable", "not_offered"] as const) {
      expect(parseDemoQuery(`?ai=${state}`).options.ai).toBe(state);
    }
    expect(parseDemoQuery("?ai=off").options.ai).toBeUndefined();
    expect(parseDemoQuery("?ai_until=2026-10-16T18:00:00Z").options.aiUntil).toBe("2026-10-16T18:00:00Z");
    expect(parseDemoQuery("?ai_until=teatime").options.aiUntil).toBeUndefined();
    for (const outcome of ["ok", "closed", "plan_not_eligible", "unavailable", "timeout", "fetch_failed"] as const) {
      expect(parseDemoQuery(`?connect=${outcome}`).options.connect).toBe(outcome);
    }
    expect(parseDemoQuery("?connect=nope").options.connect).toBeUndefined();
    expect(parseDemoQuery("?connect_delay=250").options.connectDelayMs).toBe(250);
    expect(parseDemoQuery("?connect_delay=-1").options.connectDelayMs).toBeUndefined();
    expect(parseDemoQuery("?claude_fetch=1").options.claudeFetch).toBe(true);
    expect(parseDemoQuery("?claude_fetch=0").options.claudeFetch).toBeUndefined();
    expect(parseDemoQuery("").options).toEqual({ fixture: "dev-machine", explainerFailure: null });
  });

  it("accepts the three new explainer failures", () => {
    for (const reason of ["needs_sign_in", "limit_reached", "provider_unavailable"] as const) {
      expect(parseDemoQuery(`?explainer=${reason}`).options.explainerFailure).toBe(reason);
    }
  });
});

describe("seedSettings", () => {
  it("returns null when the URL changes nothing", () => {
    expect(seedSettings(DEFAULT_SETTINGS, parseDemoQuery("?fixture=hardened&reset=1"))).toBeNull();
  });

  it("merges the provider, developer mode and onboarded flags", () => {
    const seeded = seedSettings(DEFAULT_SETTINGS, parseDemoQuery("?provider=claude&onboarded=1"));
    expect(seeded).toEqual({
      ...DEFAULT_SETTINGS,
      explainer: { ...DEFAULT_SETTINGS.explainer, provider: "claude" },
      developer: { ...DEFAULT_SETTINGS.developer, enabled: true },
      onboarded: true,
    });
  });

  it("seeds chatgpt as the provider with Developer mode untouched", () => {
    const seeded = seedSettings(DEFAULT_SETTINGS, parseDemoQuery("?provider=chatgpt&onboarded=1"));
    expect(seeded).toEqual({
      ...DEFAULT_SETTINGS,
      explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" },
      onboarded: true,
    });
    expect(seeded?.developer.enabled).toBe(false);
  });

  it("guided=0 is ignored (the chat is the home for everyone) and technical sets the profile", () => {
    const seeded = seedSettings(DEFAULT_SETTINGS, parseDemoQuery("?guided=0&technical=medium"));
    expect(seeded).toEqual({ ...DEFAULT_SETTINGS, profile: { ...DEFAULT_SETTINGS.profile, technical: "medium" } });
    expect(seedSettings(DEFAULT_SETTINGS, parseDemoQuery("?guided=0"))).toBeNull();
    expect(seedSettings(DEFAULT_SETTINGS, parseDemoQuery("?guided=1"))).toBeNull();
  });

  it("never turns developer mode or onboarding off", () => {
    const current = { ...DEFAULT_SETTINGS, developer: { ...DEFAULT_SETTINGS.developer, enabled: true }, onboarded: true };
    expect(seedSettings(current, parseDemoQuery("?provider=apple"))).toEqual({
      ...current,
      explainer: { ...current.explainer, provider: "apple" },
    });
  });
});

describe("bootDemo", () => {
  it("clears storage on reset, stores the seeded settings and pre-installs the licence", async () => {
    localStorage.setItem("other", "x");
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, developer: { ...DEFAULT_SETTINGS.developer, enabled: true } }));
    const adapters = bootDemo("?reset=1&onboarded=1&licensed=1&fixture=hardened&delay=0", localStorage);
    expect(localStorage.getItem("other")).toBeNull();
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, onboarded: true });
    expect((await adapters.license.current()).status).toBe("valid");
    expect(await adapters.systemState.collect()).toMatchObject({ sections: { firewall: { status: "ok" } } });
  });

  it("leaves storage alone without reset and stays unlicensed by default", async () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, onboarded: true }));
    const adapters = bootDemo("?fixture=dev-machine", localStorage);
    expect(loadSettings().onboarded).toBe(true);
    expect(await adapters.license.current()).toEqual({ status: "none" });
  });
});

describe("bootDemo guided seeds", () => {
  it("stores memory and continue, seeds a previous report on since=1, and sets the pace", async () => {
    bootDemo("?continue=guided", localStorage);
    expect(JSON.parse(localStorage.getItem(DEMO_CONTINUE_KEY) ?? "null")).toEqual({ kind: "home" });
    localStorage.clear();
    const adapters = bootDemo("?memory=%7B%22version%22%3A1%7D&continue=home&since=1&pace=0", localStorage);
    expect(localStorage.getItem(DEMO_GUIDED_MEMORY_KEY)).toBe('{"version":1}');
    expect(JSON.parse(localStorage.getItem(DEMO_CONTINUE_KEY) ?? "null")).toEqual({ kind: "home" });
    expect(window.__talosDemoPace).toBe(0);
    const previous = await adapters.reports.loadLast();
    expect(previous?.reportId).toBe("demo-previous");
    const now = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: "2026-10-15T10:00:00.000Z", os: "macos" });
    const by = (r: typeof now, id: string) => r.results.find((x) => x.ruleId === id)?.status;
    const fixed = previous!.results.filter((r) => r.status === "fail" && by(now, r.ruleId) === "pass");
    const appeared = previous!.results.filter((r) => r.status === "pass" && by(now, r.ruleId) === "fail");
    expect(fixed).toHaveLength(2);
    expect(appeared).toHaveLength(1);
  });

  it("stores the watch memory as given under talos.watch", () => {
    bootDemo("?watchMemory=%7B%22version%22%3A1%7D", localStorage);
    expect(localStorage.getItem(DEMO_WATCH_MEMORY_KEY)).toBe('{"version":1}');
    expect(DEMO_WATCH_MEMORY_KEY).toBe("talos.watch");
  });

  it("leaves memory, continue and the previous report alone without the flags", async () => {
    const adapters = bootDemo("?fixture=hardened", localStorage);
    expect(localStorage.getItem(DEMO_GUIDED_MEMORY_KEY)).toBeNull();
    expect(localStorage.getItem(DEMO_WATCH_MEMORY_KEY)).toBeNull();
    expect(localStorage.getItem(DEMO_CONTINUE_KEY)).toBeNull();
    expect(await adapters.reports.loadLast()).toBeNull();
  });

  it("scan_error rejects the first collect with that kind and the next succeeds", async () => {
    const adapters = bootDemo("?scan_error=collector_crashed&delay=0", localStorage);
    await expect(adapters.systemState.collect()).rejects.toMatchObject({ kind: "collector_crashed" });
    await expect(adapters.systemState.collect()).resolves.toMatchObject({ host: { os: "macos" } });
  });

  it("previousReportFor keeps every rule id from the fixture report", () => {
    const previous = previousReportFor("hardened");
    const now = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: "2026-10-15T10:00:00.000Z", os: "macos" });
    expect(previous.results.map((r) => r.ruleId).sort()).toEqual(now.results.map((r) => r.ruleId).sort());
  });
});

describe("parseDemoQuery fail=", () => {
  it("accepts 013 and 001 in both spellings, each mapped to its own rule, and drops anything else", () => {
    expect(parseDemoQuery("?fail=001").options.fail).toEqual(["TL-MAC-001"]);
    expect(parseDemoQuery("?fail=TL-MAC-001").options.fail).toEqual(["TL-MAC-001"]);
    expect(parseDemoQuery("?fail=001,013").options.fail).toEqual(["TL-MAC-001", "TL-MAC-013"]);
    expect(parseDemoQuery("?fail=013,TL-MAC-001").options.fail).toEqual(["TL-MAC-013", "TL-MAC-001"]);
    expect(parseDemoQuery("?fail=099").options.fail).toBeUndefined();
    expect(parseDemoQuery("?fail=001,099").options.fail).toEqual(["TL-MAC-001"]);
    expect(parseDemoQuery("?fail=constructor,__proto__,001").options.fail).toEqual(["TL-MAC-001"]);
  });
});

describe("parseDemoQuery coverage params", () => {
  it("reads coverage and watch_open=coverage, and ignores other values", () => {
    for (const state of ["signed", "unsigned", "off", "unlicensed"] as const) expect(parseWatchDemoQuery(new URLSearchParams(`coverage=${state}`)).coverage).toBe(state);
    expect(parseWatchDemoQuery(new URLSearchParams("coverage=yes")).coverage).toBeNull();
    expect(parseWatchDemoQuery(new URLSearchParams("watch_open=coverage")).watchOpenScreen).toBe("coverage");
    expect(parseWatchDemoQuery(new URLSearchParams("watch_open=coverage&question=why")).watchOpenScreen).toBe("coverage");
    expect(parseWatchDemoQuery(new URLSearchParams("watch_open=chat&question=why")).watchOpenScreen).toBeNull();
    expect(parseWatchDemoQuery(new URLSearchParams("watch_open=home")).watchOpenScreen).toBeNull();
    // DESIGN-SIMPLE section 6: the banner tap lands on `watch`, and notify=look records the quiet banner for a look state.
    expect(parseWatchDemoQuery(new URLSearchParams("watch_open=watch")).watchOpenScreen).toBe("watch");
    expect(parseWatchDemoQuery(new URLSearchParams("watch=look&notify=look")).notify).toBe("look");
    expect(parseWatchDemoQuery(new URLSearchParams("watch=look&notify=act"))).toEqual({ ...DEFAULT_WATCH_DEMO, watch: "look" });
    expect("notify" in parseWatchDemoQuery(new URLSearchParams("watch=look"))).toBe(false);
    // The chat draft is untouched by the coverage replay and the other way round.
    expect(parseDemoQuery("?watch_open=coverage&question=why").chatDemo.watchOpenQuestion).toBeNull();
    expect(parseDemoQuery("?watch_open=chat&question=why").watchDemo.watchOpenScreen).toBeNull();
  });

  it("bootDemo replays watch:open { screen: coverage } once through onOpen, with no question, and still installs the licence", async () => {
    const adapters = bootDemo("?reset=1&licensed=1&coverage=unlicensed&watch_open=coverage", localStorage);
    const events: unknown[] = [];
    const off = adapters.watch.onOpen((event) => events.push(event));
    await new Promise((r) => setTimeout(r, 5));
    expect(events).toEqual([{ screen: "coverage" }]);
    off();
    expect(adapters.license.install).toBeDefined();
    const watch = bootDemo("?reset=1&licensed=1&watch=look&watch_open=watch", localStorage);
    const opened: unknown[] = [];
    watch.watch.onOpen((event) => opened.push(event));
    await new Promise((r) => setTimeout(r, 5));
    expect(opened).toEqual([{ screen: "watch" }]);
    const plain = bootDemo("?reset=1&coverage=unsigned", localStorage);
    const none: unknown[] = [];
    plain.watch.onOpen((event) => none.push(event));
    await new Promise((r) => setTimeout(r, 5));
    expect(none).toEqual([]);
  });
});

describe("parseDemoQuery chat params", () => {
  it("reads chat_reply, chat_fail, chat_fail_after and chat_first_partial into options.chat, and ignores unknown values", () => {
    const flags = parseDemoQuery("?chat_reply=urgent&chat_fail=limit_reached&chat_fail_after=3&chat_first_partial=9000");
    expect(flags.options.chat).toEqual({ reply: "urgent", fail: "limit_reached", failAfter: 3, firstPartialMs: 9000 });
    expect(parseDemoQuery("?chat_reply=nope&chat_fail=later").options.chat).toBeUndefined();
    expect(parseDemoQuery("?chat_reply=long").options.chat).toEqual({ reply: "long" });
  });

  it("reads chat_divider and the watch_open=chat draft, and never a question without watch_open=chat", () => {
    expect(parseDemoQuery("?chat_divider=1").chatDemo).toEqual({ ...DEFAULT_CHAT_DEMO, divider: true });
    expect(parseDemoQuery("?watch_open=chat&question=why").chatDemo).toEqual({ ...DEFAULT_CHAT_DEMO, watchOpenQuestion: "why" });
    expect(parseDemoQuery("?question=why").chatDemo).toEqual(DEFAULT_CHAT_DEMO);
    expect(parseDemoQuery("?watch_open=chat&question=%20").chatDemo.watchOpenQuestion).toBeNull();
  });

  it("bootDemo sets the divider hint and replays the watch:open chat draft once through onOpen", async () => {
    delete window.__talosDemoChat;
    const adapters = bootDemo("?reset=1&chat_divider=1&watch_open=chat&question=why%20does%20it%20matter", localStorage);
    expect(window.__talosDemoChat).toEqual({ openingAgoMs: CHAT_DIVIDER_AGO_MS });
    const events: { screen: string; question?: string }[] = [];
    const off = adapters.watch.onOpen((event) => events.push(event));
    await new Promise((r) => setTimeout(r, 5));
    expect(events).toEqual([{ screen: "chat", question: "why does it matter" }]);
    off();
    delete window.__talosDemoChat;
    const plain = bootDemo("?reset=1", localStorage);
    expect(window.__talosDemoChat).toBeUndefined();
    const none: unknown[] = [];
    plain.watch.onOpen((event) => none.push(event));
    await new Promise((r) => setTimeout(r, 5));
    expect(none).toEqual([]);
  });
});

/* AGENT part B region: remind=due, writeup=1 and the four chat_reply values (docs/design/DESIGN-AGENT.md section 4 "Demo"). */
describe("parseDemoQuery agent params", () => {
  it("reads remind=due and writeup=1, and the four new chat_reply values", () => {
    expect(parseDemoQuery("?remind=due&writeup=1").chatDemo).toEqual({ ...DEFAULT_CHAT_DEMO, remindDue: true, writeUp: true });
    expect(parseDemoQuery("?remind=later").chatDemo.remindDue).toBe(false);
    for (const reply of ["remind", "writeup", "whatif", "investigate"]) expect(parseDemoQuery(`?chat_reply=${reply}`).options.chat).toEqual({ reply });
    // Chat side: writeup_save scripts the save panel; absent leaves the key off.
    expect(parseDemoQuery("?writeup_save=cancelled").options.writeUpSave).toBe("cancelled");
    expect(parseDemoQuery("?writeup_save=saved").options.writeUpSave).toBe("saved");
    expect("writeUpSave" in parseDemoQuery("?writeup_save=later").options).toBe(false);
    expect("writeUpSave" in parseDemoQuery("").options).toBe(false);
  });

  /* JOURNAL region: journal= and journal_export= (docs/design/DESIGN-JOURNAL.md section 8); the keys appear only when given. */
  it("reads journal= and journal_export=, and leaves the keys off when absent or unknown", () => {
    expect(parseDemoQuery("?journal=empty&journal_export=failed").options).toMatchObject({ journal: "empty", journalExport: "failed" });
    for (const seed of ["week", "month"]) expect(parseDemoQuery(`?journal=${seed}`).options.journal).toBe(seed);
    for (const word of ["saved", "cancelled"]) expect(parseDemoQuery(`?journal_export=${word}`).options.journalExport).toBe(word);
    expect("journal" in parseDemoQuery("?journal=year").options).toBe(false);
    expect("journalExport" in parseDemoQuery("?journal_export=later").options).toBe(false);
    expect("journal" in parseDemoQuery("").options).toBe(false);
    expect("journalExport" in parseDemoQuery("").options).toBe(false);
  });

  it("remind=due patches the stored memory with the reminder and its snooze at yesterday 09:00, keeping the rest", () => {
    const stored = JSON.stringify({ version: 1, accepted: { "TL-MAC-001": "2026-10-16T10:00:00.000Z" } });
    const patched = JSON.parse(withDemoReminder(stored, Date.parse("2026-10-17T12:00:00.000Z"))) as { reminders: Record<string, string>; snoozed: Record<string, string>; accepted: Record<string, string> };
    expect(patched.accepted["TL-MAC-001"]).toBe("2026-10-16T10:00:00.000Z");
    expect(patched.reminders[DEMO_REMIND_RULE]).toBe(patched.snoozed[DEMO_REMIND_RULE]);
    const due = new Date(patched.reminders[DEMO_REMIND_RULE] ?? "");
    expect(due.getHours()).toBe(9);
    expect(due.getTime()).toBeLessThan(Date.parse("2026-10-17T12:00:00.000Z"));
    expect(JSON.parse(withDemoReminder(null)).reminders[DEMO_REMIND_RULE]).toBeDefined();
    expect(JSON.parse(withDemoReminder("{not json")).version).toBe(1);
    delete window.__talosDemoChat;
    bootDemo("?reset=1&remind=due&writeup=1", localStorage);
    expect(JSON.parse(localStorage.getItem(DEMO_GUIDED_MEMORY_KEY) ?? "{}").reminders[DEMO_REMIND_RULE]).toBeDefined();
    expect(window.__talosDemoChat).toEqual({ openWriteUp: true });
    delete window.__talosDemoChat;
  });
});

/* DAILY region: ?daily= and ?today= (DESIGN-DAILY section 5, "Demo"). */
describe("parseDailyDemoQuery", () => {
  it("reads the seed and a real day key, and nothing else", () => {
    expect(parseDailyDemoQuery(new URLSearchParams(""))).toEqual(DEFAULT_DAILY_DEMO);
    for (const state of ["calm", "fix", "act", "fog", "first", "checked", "none"] as const) expect(parseDailyDemoQuery(new URLSearchParams(`daily=${state}`)).daily).toBe(state);
    expect(parseDailyDemoQuery(new URLSearchParams("daily=storm&today=2026-02-30"))).toEqual(DEFAULT_DAILY_DEMO);
    expect(parseDailyDemoQuery(new URLSearchParams("today=2026-10-17"))).toEqual({ daily: null, today: "2026-10-17" });
    expect(parseDailyDemoQuery(new URLSearchParams("today=17/10/2026")).today).toBeNull();
    // Section 4's params are not parsed yet.
    expect(Object.keys(parseDailyDemoQuery(new URLSearchParams("daily_reading=1&daily_fail=timeout")))).toEqual(["daily", "today"]);
  });

  it("bootDemo pins the day on the window before the adapters are built", () => {
    delete window.__talosDemoToday;
    bootDemo("?reset=1&today=2026-10-17", localStorage);
    expect(window.__talosDemoToday).toBe("2026-10-17");
    delete window.__talosDemoToday;
    bootDemo("?reset=1", localStorage);
    expect(window.__talosDemoToday).toBeUndefined();
  });
});

/* AI presence region: the checkup task's demo params (DESIGN-AI-PRESENCE "As built", DESIGN-DAILY section 5). */
describe("parseBriefDemoQuery", () => {
  it("reads brief= (default none, so nothing is given), daily_reading=1 and daily_fail=, and ignores unknown values", () => {
    expect(parseBriefDemoQuery(new URLSearchParams(""))).toEqual({ brief: null, dailyReading: false });
    expect(parseBriefDemoQuery(new URLSearchParams("brief=canned"))).toEqual({ brief: { mode: "canned" }, dailyReading: false });
    expect(parseBriefDemoQuery(new URLSearchParams("brief=slow&daily_fail=limit_reached&daily_reading=1"))).toEqual({ brief: { mode: "slow", dailyFail: "limit_reached" }, dailyReading: true });
    expect(parseBriefDemoQuery(new URLSearchParams("brief=fast&daily_fail=nope"))).toEqual({ brief: null, dailyReading: false });
    expect(parseDemoQuery("?brief=rejected").options.brief).toEqual({ mode: "rejected" });
    expect(parseDemoQuery("?daily_reading=1").options.dailyReading).toBe(true);
    expect(parseDemoQuery("").options).not.toHaveProperty("brief");
    expect(parseDemoQuery("").options).not.toHaveProperty("dailyReading");
  });
});
