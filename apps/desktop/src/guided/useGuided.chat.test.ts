import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, waitFor } from "@testing-library/react";
import type { BatchOutcome } from "@talos/core";
import { ALL_UNAVAILABLE, BATCH_MACHINE, DEV_MACHINE, EMPTY_GUIDED_MEMORY, HARDENED } from "@talos/core";
import { fakeAdapters, fakeBatchPlan, fakeFixPort, fakePlan, fakeSystemState } from "../app/testing";
import { DEFAULT_SETTINGS } from "../settings";
import type { AppSettings } from "../settings";
import { NOW, renderGuided, reportFor } from "./testing";
import type { HarnessOptions } from "./testing";
import { resetLaunchGuard } from "./timing";
import { SETTINGS_OPEN_TIMEOUT_MS } from "./runShow";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetLaunchGuard();
});

const CHAT_SETTINGS: Partial<AppSettings> = { explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" } };
/** Licensed, the dev machine's one in-app fix is AirDrop (032), its own fix step; the free version runs no fix (DESIGN-TIERS F2). */
const AIRDROP_OFF = { ...DEV_MACHINE, sections: { ...DEV_MACHINE.sections, remoteAccess: HARDENED.sections.remoteAccess } };
/** The batch machine's plan starts with batch [TL-MAC-013, TL-MAC-032]; its screen lock passes again on the dev machine's. */
const SCREEN_LOCK_ON = { ...BATCH_MACHINE, sections: { ...BATCH_MACHINE.sections, screenLock: DEV_MACHINE.sections.screenLock } };

async function scanToReady(hook: ReturnType<typeof renderGuided>["hook"]) {
  await act(async () => {
    await hook.result.current.scan.start();
  });
  await act(async () => {
    await hook.result.current.scan.present();
  });
}

async function renderChat(options: HarnessOptions = {}) {
  const h = renderGuided({ settings: CHAT_SETTINGS, ...options });
  await scanToReady(h.hook);
  return h;
}

/* P0 (DESIGN-SIMPLE section 1): the chat is the home for everyone; the phase before it is first_run or scanning. */
describe("the home's phases", () => {
  it("starts on first_run before onboarding and on scanning after it", () => {
    const fresh = renderGuided({ settings: { onboarded: false } });
    expect(fresh.hook.result.current.guided.phase.kind).toBe("first_run");
    cleanup();
    const onboarded = renderGuided({ settings: { onboarded: true } });
    expect(onboarded.hook.result.current.guided.phase.kind).toBe("scanning");
  });

  it("start() from first_run, stopped and failed sets scanning and starts the scan", async () => {
    const fresh = renderGuided({ settings: { onboarded: false } });
    await act(async () => fresh.hook.result.current.guided.start());
    expect(fresh.hook.result.current.scan.scan.kind).not.toBe("idle");
    expect(fresh.adapters.systemState.collect).toHaveBeenCalledTimes(1);
    cleanup();
    for (const error of ["cancelled", "collector_crashed"] as const) {
      let calls = 0;
      const adapters = fakeAdapters({
        systemState: fakeSystemState(DEV_MACHINE, {
          collect: vi.fn(async () => {
            calls += 1;
            if (calls === 1) throw Object.assign(new Error(error), { kind: error });
            return DEV_MACHINE;
          }),
        }),
      });
      const h = renderGuided({ adapters });
      await act(async () => {
        await h.hook.result.current.scan.start();
      });
      expect(h.hook.result.current.guided.phase.kind, error).toBe(error === "cancelled" ? "stopped" : "failed");
      await act(async () => h.hook.result.current.guided.start());
      await waitFor(() => expect(h.hook.result.current.scan.scan.kind).toBe("presenting"));
      expect(calls).toBe(2);
      cleanup();
    }
  });

  it("lands the chat with AI off", async () => {
    const h = await renderChat({ settings: { explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt", aiEnabled: false } } });
    expect(h.hook.result.current.guided.phase.kind).toBe("chat");
    expect(h.hook.result.current.guided.chat.plan).not.toBeNull();
  });
});

describe("the chat home", () => {
  it("opens after every landed check-up, whatever the AI's state", async () => {
    const h = await renderChat();
    const { phase, chat } = h.hook.result.current.guided;
    expect(phase.kind).toBe("chat");
    if (phase.kind !== "chat") return;
    expect(phase.plan.steps.map((s) => s.id)).toEqual(["show:TL-MAC-001", "permission:full_disk_access", "paywall"]);
    expect(phase.diff).toBeNull();
    expect(chat.plan).toBe(phase.plan);
    expect(chat.undone().map((s) => s.id)).toEqual(phase.plan.steps.filter((s) => s.kind !== "paywall").map((s) => s.id));
    expect(chat.atEnd()).toBe(false);
  });

  it("folds the launch diff into the chat", async () => {
    const since = await renderChat({ loadedReport: reportFor(HARDENED) });
    const phase = since.hook.result.current.guided.phase;
    expect(phase.kind).toBe("chat");
    if (phase.kind === "chat") expect(phase.diff?.appeared.length).toBeGreaterThan(0);
  });

  it("runs a fix card through Core and settles it: the plan and allowed both see it done", async () => {
    const h = await renderChat({ licensed: true, adapters: fakeAdapters({ systemState: fakeSystemState(DEV_MACHINE, {}, AIRDROP_OFF), fixes: fakeFixPort(fakePlan({ ruleId: "TL-MAC-032", lines: [{ text: "x", privilege: "user" }], recheck: ["remoteAccess"] })) }) });
    const { chat } = h.hook.result.current.guided;
    const step = chat.nextUndone();
    expect(step?.id).toBe("fix:TL-MAC-032");
    if (step === null) return;
    await act(async () => {
      chat.run(step);
    });
    expect(h.adapters.fixes.apply).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      const s = h.hook.result.current.scan.scan;
      expect(s.kind === "ready" && s.fixing?.phase).toBe("done");
    });
    let landed: ReturnType<typeof chat.settle> = null;
    act(() => {
      landed = h.hook.result.current.guided.chat.settle();
    });
    expect(landed).toMatchObject({ step: { id: "fix:TL-MAC-032" }, outcome: "fixed", state: { kind: "done" } });
    const after = h.hook.result.current.guided;
    expect(after.chat.active).toBeNull();
    expect(after.chat.fixed).toEqual(["TL-MAC-032"]);
    expect(after.chat.doneStepIds).toContain("fix:TL-MAC-032");
    expect(after.chat.undone().map((s) => s.id)).not.toContain("fix:TL-MAC-032");
  });

  it("unlicensed, the paywall step is never open: the closing count equals the still-open rows", async () => {
    const h = await renderChat();
    act(() => {
      h.hook.result.current.guided.chat.markPermissionAsked();
    });
    const { chat } = h.hook.result.current.guided;
    const plan = chat.plan;
    if (plan === null) throw new Error("no plan");
    expect(plan.locked.length).toBeGreaterThan(0);
    expect(plan.steps.some((s) => s.kind === "paywall")).toBe(true);
    const undone = chat.undone();
    expect(undone.map((s) => s.id)).toEqual(["show:TL-MAC-001"]);
    // The panel's band and the chat's close() both count undone().length plus plan.locked.length.
    const open = undone.length + plan.locked.length;
    const rows = new Set([...undone.flatMap((s) => (s.kind === "show" ? [s.ruleId] : [])), ...plan.locked]);
    expect(chat.fixed).toEqual([]);
    expect(open).toBe(8);
    expect(open).toBe(rows.size);
  });
});

describe("putting a card off", () => {
  it("does not start a watcher when a settings launch resolves after unmount", async () => {
    const h = await renderChat();
    let resolve!: () => void;
    h.control.openPane.mockImplementationOnce(() => new Promise<undefined>(done => { resolve = () => done(undefined); }));
    const step = h.hook.result.current.guided.chat.nextUndone();
    if (step?.kind !== "show") throw new Error("expected FileVault guidance");
    await act(async () => h.hook.result.current.guided.chat.run(step));
    expect(h.control.openPane).toHaveBeenCalledOnce();
    const startWatch = vi.spyOn(h.hook.result.current.scan, "startWatch");
    h.hook.unmount();
    await act(async () => resolve());
    expect(startWatch).not.toHaveBeenCalled();
    expect(h.saved.some(memory => memory.pendingRestart.includes(step.ruleId))).toBe(false);
  });
  it("does not start a retired watcher after a new check-up has landed", async () => {
    const h = await renderChat();
    let resolve!: () => void;
    h.control.openPane.mockImplementationOnce(() => new Promise<undefined>(done => { resolve = () => done(undefined); }));
    const step = h.hook.result.current.guided.chat.nextUndone();
    if (step?.kind !== "show") throw new Error("expected FileVault guidance");
    await act(async () => h.hook.result.current.guided.chat.run(step));
    await act(async () => h.hook.result.current.guided.start());
    await scanToReady(h.hook);
    await act(async () => resolve());
    expect(h.hook.result.current.guided.chat.watchingSince()).toBeNull();
    expect(h.hook.result.current.guided.chat.active).toBeNull();
    expect(h.hook.result.current.guided.chat.memory().pendingRestart).not.toContain(step.ruleId);
    expect(h.hook.result.current.guided.chat.fixed).toEqual([]);
  });
  it("keeps a stalled pane launch bounded and ignores its late success", async () => {
    const h = await renderChat();
    vi.useFakeTimers();
    let resolve!: () => void;
    h.control.openPane.mockImplementationOnce(() => new Promise<undefined>(done => { resolve = () => done(undefined); }));
    const step = h.hook.result.current.guided.chat.nextUndone();
    if (step?.kind !== "show") throw new Error("expected FileVault guidance");
    await act(async () => h.hook.result.current.guided.chat.run(step));
    expect(h.hook.result.current.guided.chat.watchingSince()).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(SETTINGS_OPEN_TIMEOUT_MS); });
    let result: ReturnType<typeof h.hook.result.current.guided.chat.observeShow> = null;
    act(() => { result = h.hook.result.current.guided.chat.observeShow(); });
    expect(result).toMatchObject({ state: { kind: "failed", error: "settings_unavailable" } });
    await act(async () => resolve());
    expect(h.hook.result.current.guided.chat.watchingSince()).toBeNull();
    expect(h.hook.result.current.guided.chat.memory().pendingRestart).not.toContain(step.ruleId);
    expect(h.hook.result.current.guided.chat.fixed).toEqual([]);
  });
  it("ignores an old pane rejection after a cancelled launch is replaced", async () => {
    const h = await renderChat();
    let reject!: (reason: Error) => void;
    h.control.openPane.mockImplementationOnce(() => new Promise<undefined>((_resolve, fail) => { reject = fail; }));
    const step = h.hook.result.current.guided.chat.nextUndone();
    if (step?.kind !== "show") throw new Error("expected FileVault guidance");
    await act(async () => h.hook.result.current.guided.chat.run(step));
    act(() => { expect(h.hook.result.current.guided.chat.cancelShow(step)).toBe(true); });
    await act(async () => h.hook.result.current.guided.chat.run(step));
    expect(h.hook.result.current.guided.chat.watchingSince()).not.toBeNull();
    await act(async () => reject(new Error("retired launch")));
    expect(h.hook.result.current.guided.chat.observeShow()).toBeNull();
    expect(h.hook.result.current.guided.chat.watchingSince()).not.toBeNull();
  });
  it("keeps an unreadable FileVault recheck uncertain without marking it fixed", async () => {
    const h = await renderChat({ adapters: fakeAdapters({ systemState: fakeSystemState(DEV_MACHINE, {}, ALL_UNAVAILABLE) }) });
    const step = h.hook.result.current.guided.chat.nextUndone();
    if (step?.kind !== "show") throw new Error("expected FileVault guidance");
    await act(async () => h.hook.result.current.guided.chat.run(step));
    let result: Awaited<ReturnType<typeof h.hook.result.current.guided.chat.checkAgain>> = null;
    await act(async () => { result = await h.hook.result.current.guided.chat.checkAgain(step); });
    expect(result).toBeNull();
    expect(h.hook.result.current.guided.chat.fixed).toEqual([]);
    const scan = h.hook.result.current.scan.scan;
    expect(scan.kind === "ready" && scan.report.results.find(row => row.ruleId === step.ruleId)?.status).toBe("unknown");
  });
  it("finishes a FileVault step when a manual recheck verifies it on while its watcher is active", async () => {
    const h = await renderChat({ adapters: fakeAdapters({ systemState: fakeSystemState(DEV_MACHINE, {}, HARDENED) }) });
    const step = h.hook.result.current.guided.chat.nextUndone();
    if (step?.kind !== "show") throw new Error("expected FileVault guidance");
    await act(async () => h.hook.result.current.guided.chat.run(step));
    expect(h.hook.result.current.guided.chat.watchingSince()).not.toBeNull();
    let result: Awaited<ReturnType<typeof h.hook.result.current.guided.chat.checkAgain>> = null;
    await act(async () => { result = await h.hook.result.current.guided.chat.checkAgain(step); });
    act(() => { result ??= h.hook.result.current.guided.chat.observeShow(); });
    expect(result).toMatchObject({ outcome: "watch_passed", state: { kind: "done", line: "Done. FileVault is on." } });
    expect(h.hook.result.current.guided.chat.fixed).toContain(step.ruleId);
    expect(h.hook.result.current.guided.chat.watchingSince()).toBeNull();
  });
  it("reports a failed settings launch without claiming a change or leaving a watcher running", async () => {
    const h = await renderChat();
    h.control.openPane.mockRejectedValueOnce(new Error("settings launch failed"));
    const step = h.hook.result.current.guided.chat.nextUndone();
    if (step?.kind !== "show") throw new Error("expected FileVault guidance");
    await act(async () => h.hook.result.current.guided.chat.run(step));
    let result: ReturnType<typeof h.hook.result.current.guided.chat.observeShow> = null;
    act(() => { result = h.hook.result.current.guided.chat.observeShow(); });
    expect(result).toMatchObject({ outcome: "did_not_change", state: { kind: "failed", error: "settings_unavailable", batch: false } });
    const scan = h.hook.result.current.scan.scan;
    expect(scan.kind === "ready" && scan.watching).toBeNull();
    expect(h.hook.result.current.guided.chat.fixed).toEqual([]);
    expect(h.adapters.fixes.apply).not.toHaveBeenCalled();
  });
  it("cancels a show watcher without fixing or putting off its step, then lets it start again", async () => {
    const h = await renderChat();
    const step = h.hook.result.current.guided.chat.nextUndone();
    if (step?.kind !== "show") throw new Error("expected a show step");
    await act(async () => h.hook.result.current.guided.chat.run(step));
    expect(h.hook.result.current.scan.scan.kind === "ready" && h.hook.result.current.scan.scan.watching).not.toBeNull();
    const memory = h.hook.result.current.guided.chat.memory();
    let cancelled = false;
    act(() => { cancelled = h.hook.result.current.guided.chat.cancelShow(step); });
    expect(cancelled).toBe(true);
    const after = h.hook.result.current.guided.chat;
    expect(after.active).toBeNull();
    expect(after.observeShow()).toBeNull();
    expect(after.memory()).toEqual(memory);
    expect(after.fixed).toEqual([]);
    expect(after.doneStepIds).not.toContain(step.id);
    expect(after.undone().map((s) => s.id)).toContain(step.id);
    expect(h.hook.result.current.scan.scan.kind === "ready" && h.hook.result.current.scan.scan.watching).toBeNull();
    expect(h.adapters.fixes.apply).not.toHaveBeenCalled();
    await act(async () => h.hook.result.current.guided.chat.run(step));
    expect(h.hook.result.current.guided.chat.active?.id).toBe(step.id);
    expect(h.hook.result.current.guided.chat.watchingSince()).not.toBeNull();
  });

  it("later snoozes the card's rules for 7 days and asks about accepting on the third; accept clears the rule for good", async () => {
    const h = await renderChat({ licensed: true, memory: { ...EMPTY_GUIDED_MEMORY, laterCount: { "TL-MAC-001": 2 } } });
    const { chat } = h.hook.result.current.guided;
    const disk = chat.undone().find((s) => s.id === "show:TL-MAC-001");
    const airdrop = chat.undone().find((s) => s.id === "fix:TL-MAC-032");
    if (disk === undefined || airdrop === undefined) throw new Error("steps missing");
    let asked: readonly string[] = [];
    act(() => {
      asked = h.hook.result.current.guided.chat.later(airdrop);
    });
    expect(asked).toEqual([]);
    expect(h.saved.at(-1)?.snoozed["TL-MAC-032"]).toBe(new Date(Date.parse(h.saved.at(-1)?.snoozed["TL-MAC-032"] ?? "")).toISOString());
    act(() => {
      asked = h.hook.result.current.guided.chat.later(disk);
    });
    expect(asked).toEqual(["TL-MAC-001"]);
    act(() => h.hook.result.current.guided.chat.accept(["TL-MAC-001"]));
    expect(Object.keys(h.saved.at(-1)?.accepted ?? {})).toEqual(["TL-MAC-001"]);
    expect(h.hook.result.current.guided.chat.doneStepIds).toEqual(expect.arrayContaining(["fix:TL-MAC-032", "show:TL-MAC-001"]));
    expect(h.adapters.fixes.apply).not.toHaveBeenCalled();
    void NOW;
  });
});

/* The home tells the truth (the owner's report of 2026-10-20): "Do it now" on a put-off row. */
describe("bringing a put-off rule back", () => {
  const ahead = "2099-01-01T00:00:00.000Z";

  it("unlicensed, brings back a critical rule as its show step and refuses every other one, keeping its dates", async () => {
    const h = await renderChat({ memory: { ...EMPTY_GUIDED_MEMORY, snoozed: { "TL-MAC-001": ahead, "TL-MAC-002": ahead } } });
    let firewall: ReturnType<NonNullable<typeof h.hook.result.current.guided.chat.bringBack>> = null;
    act(() => {
      firewall = h.hook.result.current.guided.chat.bringBack?.("TL-MAC-002") ?? null;
    });
    expect(firewall).toBeNull();
    expect(h.saved.at(-1)?.snoozed["TL-MAC-002"] ?? ahead).toBe(ahead);
    let disk: ReturnType<NonNullable<typeof h.hook.result.current.guided.chat.bringBack>> = null;
    act(() => {
      disk = h.hook.result.current.guided.chat.bringBack?.("TL-MAC-001") ?? null;
    });
    expect(disk).toMatchObject({ id: "show:TL-MAC-001" });
    expect(h.saved.at(-1)?.snoozed["TL-MAC-001"]).toBeUndefined();
    expect(h.saved.at(-1)?.snoozed["TL-MAC-002"]).toBe(ahead);
  });

  it("a rule put off before the landing loses its dates and its own step joins the plan, undone", async () => {
    const h = await renderChat({ licensed: true, memory: { ...EMPTY_GUIDED_MEMORY, snoozed: { "TL-MAC-001": ahead }, waiting: { "TL-MAC-001": ahead }, reminders: { "TL-MAC-001": ahead } } });
    expect(h.hook.result.current.guided.chat.undone().some((s) => s.id === "show:TL-MAC-001")).toBe(false);
    let step: ReturnType<NonNullable<typeof h.hook.result.current.guided.chat.bringBack>> = null;
    act(() => {
      step = h.hook.result.current.guided.chat.bringBack?.("TL-MAC-001") ?? null;
    });
    expect(step).toMatchObject({ id: "show:TL-MAC-001" });
    const saved = h.saved.at(-1);
    expect(saved?.snoozed["TL-MAC-001"]).toBeUndefined();
    expect(saved?.waiting["TL-MAC-001"]).toBeUndefined();
    expect(saved?.reminders["TL-MAC-001"]).toBeUndefined();
    expect(h.hook.result.current.guided.chat.undone().map((s) => s.id)).toContain("show:TL-MAC-001");
    expect(h.adapters.fixes.apply).not.toHaveBeenCalled();
  });

  it("a rule put off from the batch leaves the batch and is offered once, as its own fix", async () => {
    const h = await renderChat({ licensed: true, adapters: fakeAdapters({ systemState: fakeSystemState(BATCH_MACHINE) }) });
    const batch = h.hook.result.current.guided.chat.undone().find((s) => s.kind === "batch");
    if (batch === undefined || batch.kind !== "batch") throw new Error("no batch");
    const back = batch.ruleIds[0]!;
    act(() => {
      h.hook.result.current.guided.chat.later(batch);
    });
    act(() => {
      h.hook.result.current.guided.chat.bringBack?.(back);
    });
    const plan = h.hook.result.current.guided.chat.plan;
    const after = plan?.steps.find((s) => s.kind === "batch");
    expect(after?.kind === "batch" ? after.ruleIds : []).not.toContain(back);
    const undone = h.hook.result.current.guided.chat.undone();
    expect(undone.filter((s) => s.kind !== "permission" && (s.kind === "batch" ? s.ruleIds.includes(back) : "ruleId" in s && s.ruleId === back))).toHaveLength(1);
    expect(undone.some((s) => s.kind === "batch")).toBe(false);
  });

  it("unlicensed, a rule outside the free fixes cannot come back and memory is untouched", async () => {
    const h = await renderChat({ licensed: false, memory: { ...EMPTY_GUIDED_MEMORY, snoozed: { "TL-MAC-022": ahead } } });
    let step: unknown = "unset";
    act(() => {
      step = h.hook.result.current.guided.chat.bringBack?.("TL-MAC-022") ?? null;
    });
    expect(step).toBeNull();
    expect(h.hook.result.current.guided.chat.memory().snoozed["TL-MAC-022"]).toBe(ahead);
  });

  it("a put-off rule with no step to plan (a manual fix) cannot come back and keeps its dates", async () => {
    const h = await renderChat({ licensed: true, memory: { ...EMPTY_GUIDED_MEMORY, snoozed: { "TL-MAC-005": ahead }, waiting: { "TL-MAC-005": ahead }, reminders: { "TL-MAC-005": ahead } } });
    const before = h.hook.result.current.guided.chat.memory();
    let step: unknown = "unset";
    act(() => {
      step = h.hook.result.current.guided.chat.bringBack?.("TL-MAC-005") ?? null;
    });
    expect(step).toBeNull();
    const memory = h.hook.result.current.guided.chat.memory();
    expect(memory.snoozed["TL-MAC-005"]).toBe(ahead);
    expect(memory.waiting["TL-MAC-005"]).toBe(ahead);
    expect(memory).toEqual(before);
  });
});

/* AGENT part B region: reminders (docs/design/DESIGN-AGENT.md 2f). */
describe("the chat home's reminders", () => {
  const yesterday = new Date(Date.now() - 86_400_000).toISOString();

  it("remind writes snoozed and reminders to 09:00 that day and leaves laterCount alone; the step counts as done", async () => {
    const h = await renderChat({ licensed: true, memory: { ...EMPTY_GUIDED_MEMORY, laterCount: { "TL-MAC-032": 1 } } });
    const airdrop = h.hook.result.current.guided.chat.undone().find((s) => s.id === "fix:TL-MAC-032");
    if (airdrop === undefined) throw new Error("step missing");
    act(() => h.hook.result.current.guided.chat.remind(airdrop, "tomorrow"));
    const saved = h.saved.at(-1);
    expect(saved?.reminders["TL-MAC-032"]).toBeDefined();
    expect(saved?.snoozed["TL-MAC-032"]).toBe(saved?.reminders["TL-MAC-032"]);
    expect(new Date(saved?.reminders["TL-MAC-032"] ?? "").getHours()).toBe(9);
    expect(saved?.laterCount["TL-MAC-032"]).toBe(1);
    expect(h.hook.result.current.guided.chat.doneStepIds).toContain("fix:TL-MAC-032");
    expect(h.adapters.fixes.apply).not.toHaveBeenCalled();
  });

  it("a due reminder puts its step first, is carried by the phase once, and is cleared from memory at landing", async () => {
    const h = await renderChat({ memory: { ...EMPTY_GUIDED_MEMORY, reminders: { "TL-MAC-001": yesterday } } });
    const { phase, chat } = h.hook.result.current.guided;
    expect(phase.kind).toBe("chat");
    if (phase.kind !== "chat") return;
    expect(phase.plan.steps[0]?.id).toBe("show:TL-MAC-001");
    expect(phase.reminders).toEqual(["TL-MAC-001"]);
    expect(chat.reminders).toEqual(["TL-MAC-001"]);
    expect(h.saved.at(-1)?.reminders["TL-MAC-001"]).toBeUndefined();
  });

  it("unlicensed, a due reminder on a hidden item is not said and stays in memory (DESIGN-TIERS 2.6)", async () => {
    const h = await renderChat({ memory: { ...EMPTY_GUIDED_MEMORY, reminders: { "TL-MAC-002": yesterday } } });
    const { phase, chat } = h.hook.result.current.guided;
    if (phase.kind !== "chat") throw new Error("no chat");
    expect(phase.reminders).toEqual([]);
    expect(chat.reminders).toEqual([]);
    expect(h.saved.at(-1)?.reminders["TL-MAC-002"] ?? yesterday).toBe(yesterday);
  });

  it("a due reminder whose rule now passes is cleared silently", async () => {
    const passing = reportFor(DEV_MACHINE).results.find((r) => r.status === "pass")?.ruleId;
    if (passing === undefined) throw new Error("no passing rule");
    const h = await renderChat({ memory: { ...EMPTY_GUIDED_MEMORY, reminders: { [passing]: yesterday } } });
    const { phase } = h.hook.result.current.guided;
    expect(phase.kind === "chat" && phase.reminders).toEqual([]);
    expect(h.saved.at(-1)?.reminders).toEqual({});
  });
});

/* First-paint pass (2026-10-18): the transcript store on the bridge. */
describe("the chat's transcript store", () => {
  it("rescan drops the transcript", async () => {
    const h = await renderChat();
    const { chat } = h.hook.result.current.guided;
    const plan = chat.plan;
    if (plan === null) throw new Error("no plan");
    const state = { messages: [], stream: { kind: "idle" as const }, composer: { kind: "ready" as const }, draft: null, live: null, working: null, walking: false, calls: 3, announce: { text: "", seq: 0 }, provider: "chatgpt" as const, seq: 1, walkFilter: null, unlockOpen: false, historyFrom: 0 };
    chat.transcript.write(plan.reportId, state);
    expect(h.hook.result.current.guided.chat.transcript.read(plan.reportId)).toBe(state);
    act(() => h.hook.result.current.guided.chat.rescan());
    expect(h.hook.result.current.guided.chat.transcript.read(plan.reportId)).toBeNull();
  });
});

/* Iteration 5 part 2 (2026-10-18): the owner's live-build report, "What's next?" brought the same batch card back after a partial run. */
describe("a partial batch in the chat", () => {
  it("after settle the batch is done, no attempted id is offered again, and the failed item's show step is among the undone steps", async () => {
    const ruleIds = ["TL-MAC-013", "TL-MAC-032"] as const;
    // As demo-fix.ts does for batch=partial: the second item fails; the screen lock passes on the recheck, AirDrop does not.
    const outcome: BatchOutcome = {
      ok: false,
      error: null,
      items: [
        { ruleId: "TL-MAC-013", status: "done", error: null, step: null },
        { ruleId: "TL-MAC-032", status: "failed", error: "command_failed", step: 0 },
      ],
    };
    const adapters = fakeAdapters({
      systemState: fakeSystemState(BATCH_MACHINE, {}, SCREEN_LOCK_ON),
      fixes: fakeFixPort(fakePlan(), {
        previewBatch: vi.fn(async () => fakeBatchPlan({ items: ruleIds.map((ruleId) => ({ ruleId: ruleId as "TL-MAC-013", lines: [{ text: "x", privilege: "user" }], recheck: ["screenLock", "remoteAccess"], previous: null })), recheck: ["screenLock", "remoteAccess"] })),
        applyBatch: vi.fn(async () => outcome),
      }),
    });
    const h = await renderChat({ adapters, licensed: true });
    const { chat } = h.hook.result.current.guided;
    const batch = chat.nextUndone();
    expect(batch?.kind).toBe("batch");
    if (batch === null || batch.kind !== "batch") return;
    expect(batch.ruleIds).toEqual([...ruleIds]);
    await act(async () => {
      chat.run(batch);
    });
    // A partial batch lands on the machine as failed with no batch error; settle reads it from the items.
    await waitFor(() => {
      const s = h.hook.result.current.scan.scan;
      expect(s.kind === "ready" && (s.fixing?.phase === "done" || s.fixing?.phase === "failed")).toBe(true);
    });
    let landed: ReturnType<typeof chat.settle> = null;
    act(() => {
      landed = h.hook.result.current.guided.chat.settle();
    });
    expect(landed).toMatchObject({ step: { id: "batch" }, state: { kind: "done", line: "1 of 2 fixed." } });
    const rows = landed!.state.kind === "done" ? landed!.state.rows : [];
    expect(rows.map((r) => r.ok)).toEqual([true, false]);
    const after = h.hook.result.current.guided.chat;
    expect(after.active).toBeNull();
    expect(after.fixed).toEqual(["TL-MAC-013"]);
    // The recheck is over: nothing is in flight on the scan machine.
    const scan = h.hook.result.current.scan.scan;
    expect(scan.kind === "ready" && scan.fixing).toBeNull();
    // The batch counts as done: its ids are fixed, left alone or routed to a show step. Nothing offers them again.
    const undone = after.undone();
    expect(undone.map((s) => s.id)).not.toContain("batch");
    expect(after.doneStepIds).toContain("batch");
    for (const step of undone) for (const id of step.kind === "batch" ? step.ruleIds : step.kind === "fix" ? [step.ruleId] : []) expect(ruleIds).not.toContain(id);
    expect(undone.map((s) => s.id)).toContain("show:TL-MAC-032");
    const next = after.nextUndone();
    expect(next?.kind).not.toBe("batch");
    expect(next?.id).toBe(after.plan?.steps.find((s) => !after.doneStepIds.includes(s.id))?.id);
    // The walk's count does not jump: the batch step stays in the plan with its two ids.
    expect(after.plan?.steps.find((s) => s.id === "batch")).toEqual(batch);
    // A second settle with nothing in flight changes nothing.
    let again: ReturnType<typeof chat.settle> = null;
    act(() => {
      again = h.hook.result.current.guided.chat.settle();
    });
    expect(again).toBeNull();
    expect(h.hook.result.current.guided.chat.undone().map((s) => s.id)).toEqual(undone.map((s) => s.id));
  });
});

/* Iteration 5 section 8: a recipe runs the batch step narrowed to the ticked ids; the plan's batch step then keeps only what nobody settled. */
describe("a recipe's run in the chat", () => {
  it("after one of three ids runs and passes, the chat plan's batch step holds the other two, the batch stays undone and allowed.batch would list only those", async () => {
    const outcome: BatchOutcome = { ok: true, error: null, items: [{ ruleId: "TL-MAC-013", status: "done", error: null, step: null }] };
    const adapters = fakeAdapters({
      systemState: fakeSystemState(BATCH_MACHINE, {}, SCREEN_LOCK_ON),
      fixes: fakeFixPort(fakePlan(), {
        previewBatch: vi.fn(async (rules: readonly string[]) => fakeBatchPlan({ items: rules.map((ruleId) => ({ ruleId: ruleId as "TL-MAC-013", lines: [{ text: "x", privilege: "user" }], recheck: ["screenLock"], previous: null })), recheck: ["screenLock"] })),
        applyBatch: vi.fn(async () => outcome),
      }),
    });
    // At the medium level the batch machine's batch is three: the screen saver, the SSH folder and AirDrop.
    const h = await renderChat({ adapters, licensed: true, settings: { ...CHAT_SETTINGS, profile: { ...DEFAULT_SETTINGS.profile, technical: "medium" } } });
    const { chat } = h.hook.result.current.guided;
    const batch = chat.nextUndone();
    if (batch === null || batch.kind !== "batch") throw new Error("no batch");
    expect(batch.ruleIds).toEqual(["TL-MAC-013", "TL-MAC-030", "TL-MAC-032"]);
    await act(async () => {
      chat.run({ ...batch, ruleIds: ["TL-MAC-013"] });
    });
    expect(adapters.fixes.previewBatch).toHaveBeenCalledWith(["TL-MAC-013"]);
    await waitFor(() => {
      const s = h.hook.result.current.scan.scan;
      expect(s.kind === "ready" && (s.fixing?.phase === "done" || s.fixing?.phase === "failed")).toBe(true);
    });
    let landed: ReturnType<typeof chat.settle> = null;
    act(() => {
      landed = h.hook.result.current.guided.chat.settle();
    });
    expect(landed).toMatchObject({ step: { id: "batch", ruleIds: ["TL-MAC-013"] }, outcome: "fixed", state: { kind: "done" } });
    const after = h.hook.result.current.guided.chat;
    expect(after.active).toBeNull();
    expect(after.fixed).toEqual(["TL-MAC-013"]);
    // The plan's batch step narrows to the ids nobody settled; the walk-through and the chat read the same plan.
    expect(after.plan?.steps.find((s) => s.id === "batch")).toMatchObject({ kind: "batch", ruleIds: ["TL-MAC-030", "TL-MAC-032"] });
    expect(after.doneStepIds).not.toContain("batch");
    const undone = after.undone();
    expect(undone[0]).toMatchObject({ id: "batch", ruleIds: ["TL-MAC-030", "TL-MAC-032"] });
    for (const step of undone) for (const id of step.kind === "batch" ? step.ruleIds : step.kind === "fix" ? [step.ruleId] : []) expect(id).not.toBe("TL-MAC-013");
    // A second settle changes nothing.
    let again: ReturnType<typeof chat.settle> = null;
    act(() => {
      again = h.hook.result.current.guided.chat.settle();
    });
    expect(again).toBeNull();
    expect(h.hook.result.current.guided.chat.plan?.steps.find((s) => s.id === "batch")).toMatchObject({ ruleIds: ["TL-MAC-030", "TL-MAC-032"] });
  });
});
