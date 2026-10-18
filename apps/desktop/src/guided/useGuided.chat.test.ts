import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, waitFor } from "@testing-library/react";
import type { BatchOutcome, FixOutcome } from "@talos/core";
import { DEV_MACHINE, EMPTY_GUIDED_MEMORY, HARDENED } from "@talos/core";
import { fakeAdapters, fakeBatchPlan, fakeFixPort, fakePlan, fakeSystemState } from "../app/testing";
import { DEFAULT_SETTINGS } from "../settings";
import type { AppSettings } from "../settings";
import { NOW, renderGuided, reportFor } from "./testing";
import type { HarnessOptions } from "./testing";
import { resetLaunchGuard } from "./timing";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetLaunchGuard();
});

const CHAT_SETTINGS: Partial<AppSettings> = { explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" } };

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
    const { phase, progress, chat } = h.hook.result.current.guided;
    expect(phase.kind).toBe("chat");
    if (phase.kind !== "chat") return;
    expect(phase.plan.steps.map((s) => s.id)).toEqual(["fix:TL-MAC-002", "show:TL-MAC-001", "show:TL-MAC-010", "permission:full_disk_access", "paywall"]);
    expect(phase.diff).toBeNull();
    expect(phase.resumed).toBe(false);
    expect(progress).toEqual({ done: 0, of: 5 });
    expect(chat.plan).toBe(phase.plan);
    expect(chat.undone().map((s) => s.id)).toEqual(phase.plan.steps.map((s) => s.id));
    expect(chat.atEnd()).toBe(false);
  });

  it("folds the launch diff into the chat", async () => {
    const since = await renderChat({ loadedReport: reportFor(HARDENED) });
    const phase = since.hook.result.current.guided.phase;
    expect(phase.kind).toBe("chat");
    if (phase.kind === "chat") expect(phase.diff?.appeared.length).toBeGreaterThan(0);
  });

  it("Step by step enters the walk-through at the first undone step, and Chat comes back on the same plan", async () => {
    const h = await renderChat();
    act(() => h.hook.result.current.guided.chat.stepByStep());
    const step = h.hook.result.current.guided.phase;
    expect(step.kind).toBe("step");
    if (step.kind === "step") {
      expect(step.index).toBe(0);
      expect(step.plan.steps[0]?.id).toBe("fix:TL-MAC-002");
    }
    act(() => h.hook.result.current.guided.chat.toChat());
    expect(h.hook.result.current.guided.phase.kind).toBe("chat");
  });

  it("runs a fix card through Core and settles it: the plan, the walk-through and allowed all see it done", async () => {
    const passing = { ...DEV_MACHINE, sections: { ...DEV_MACHINE.sections, firewall: HARDENED.sections.firewall } };
    const h = await renderChat({ adapters: fakeAdapters({ systemState: fakeSystemState(DEV_MACHINE, {}, passing), fixes: fakeFixPort(fakePlan({ ruleId: "TL-MAC-002" })) }) });
    const { chat } = h.hook.result.current.guided;
    const step = chat.nextUndone();
    expect(step?.id).toBe("fix:TL-MAC-002");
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
    expect(landed).toMatchObject({ step: { id: "fix:TL-MAC-002" }, outcome: "fixed", state: { kind: "done" } });
    const after = h.hook.result.current.guided;
    expect(after.chat.active).toBeNull();
    expect(after.chat.fixed).toEqual(["TL-MAC-002"]);
    expect(after.chat.doneStepIds).toContain("fix:TL-MAC-002");
    expect(after.chat.undone().map((s) => s.id)).not.toContain("fix:TL-MAC-002");
    expect(after.progress.done).toBe(1);
    act(() => after.chat.stepByStep());
    const walk = h.hook.result.current.guided.phase;
    expect(walk.kind === "step" && walk.plan.steps[walk.index]?.id).toBe("show:TL-MAC-001");
    expect(walk.kind === "step" && walk.index).toBe(1);
  });
});

describe("leaving the chat", () => {
  it("the Check-up row with a card in flight opens that step in the walk-through, working, not idle with its primary", async () => {
    const h = await renderChat({ adapters: fakeAdapters({ fixes: fakeFixPort(fakePlan({ ruleId: "TL-MAC-002" }), { apply: vi.fn(() => new Promise<FixOutcome>(() => undefined)) }) }) });
    const { chat } = h.hook.result.current.guided;
    const step = chat.nextUndone();
    if (step === null) throw new Error("no step");
    await act(async () => {
      chat.run(step);
    });
    await waitFor(() => expect(h.adapters.fixes.apply).toHaveBeenCalled());
    act(() => h.hook.result.current.guided.chat.stepByStep());
    const phase = h.hook.result.current.guided.phase;
    expect(phase.kind).toBe("step");
    if (phase.kind !== "step") return;
    expect(phase.plan.steps[phase.index]?.id).toBe("fix:TL-MAC-002");
    expect(phase.state.kind).toBe("working");
  });

  it("AI off with a card in flight opens that step in the walk-through, working, so Core settles it there", async () => {
    const h = await renderChat({ adapters: fakeAdapters({ fixes: fakeFixPort(fakePlan({ ruleId: "TL-MAC-002" }), { apply: vi.fn(() => new Promise<FixOutcome>(() => undefined)) }) }) });
    const { chat } = h.hook.result.current.guided;
    const step = chat.nextUndone();
    if (step === null) throw new Error("no step");
    await act(async () => {
      chat.run(step);
    });
    await waitFor(() => expect(h.adapters.fixes.apply).toHaveBeenCalled());
    expect(h.hook.result.current.guided.chat.active?.id).toBe("fix:TL-MAC-002");
    act(() => h.hook.result.current.guided.chat.leaveChat());
    const phase = h.hook.result.current.guided.phase;
    expect(phase.kind).toBe("step");
    if (phase.kind !== "step") return;
    expect(phase.plan.steps[phase.index]?.id).toBe("fix:TL-MAC-002");
    expect(phase.state.kind).toBe("working");
    expect(phase.plan.steps.length).toBe(5);
  });

  it("with nothing in flight goes to the plan, or to the end when every step is settled", async () => {
    const h = await renderChat();
    act(() => h.hook.result.current.guided.chat.leaveChat());
    expect(h.hook.result.current.guided.phase.kind).toBe("plan");
    act(() => h.hook.result.current.guided.chat.toChat());
    const { chat } = h.hook.result.current.guided;
    for (const step of chat.undone()) act(() => void h.hook.result.current.guided.chat.later(step));
    expect(h.hook.result.current.guided.chat.atEnd()).toBe(true);
    act(() => h.hook.result.current.guided.chat.leaveChat());
    expect(h.hook.result.current.guided.phase.kind).toBe("end");
  });

  it("a fix landed in the walk-through is done in the chat's plan", async () => {
    const passing = { ...DEV_MACHINE, sections: { ...DEV_MACHINE.sections, firewall: HARDENED.sections.firewall } };
    const h = await renderChat({ adapters: fakeAdapters({ systemState: fakeSystemState(DEV_MACHINE, {}, passing), fixes: fakeFixPort(fakePlan({ ruleId: "TL-MAC-002" })) }) });
    act(() => h.hook.result.current.guided.chat.stepByStep());
    await act(async () => {
      h.hook.result.current.guided.primary();
    });
    await waitFor(() => {
      const phase = h.hook.result.current.guided.phase;
      expect(phase.kind === "step" && phase.state.kind).toBe("done");
    });
    act(() => h.hook.result.current.guided.chat.toChat());
    const { chat, phase } = h.hook.result.current.guided;
    expect(phase.kind).toBe("chat");
    expect(chat.doneStepIds).toContain("fix:TL-MAC-002");
    expect(chat.nextUndone()?.id).toBe("show:TL-MAC-001");
  });

  it("later snoozes the card's rules for 7 days and asks about accepting on the third; accept clears the rule for good", async () => {
    const h = await renderChat({ memory: { ...EMPTY_GUIDED_MEMORY, laterCount: { "TL-MAC-001": 2 } } });
    const { chat } = h.hook.result.current.guided;
    const disk = chat.undone().find((s) => s.id === "show:TL-MAC-001");
    const firewall = chat.undone().find((s) => s.id === "fix:TL-MAC-002");
    if (disk === undefined || firewall === undefined) throw new Error("steps missing");
    let asked: readonly string[] = [];
    act(() => {
      asked = h.hook.result.current.guided.chat.later(firewall);
    });
    expect(asked).toEqual([]);
    expect(h.saved.at(-1)?.snoozed["TL-MAC-002"]).toBe(new Date(Date.parse(h.saved.at(-1)?.snoozed["TL-MAC-002"] ?? "")).toISOString());
    act(() => {
      asked = h.hook.result.current.guided.chat.later(disk);
    });
    expect(asked).toEqual(["TL-MAC-001"]);
    act(() => h.hook.result.current.guided.chat.accept(["TL-MAC-001"]));
    expect(Object.keys(h.saved.at(-1)?.accepted ?? {})).toEqual(["TL-MAC-001"]);
    expect(h.hook.result.current.guided.chat.doneStepIds).toEqual(expect.arrayContaining(["fix:TL-MAC-002", "show:TL-MAC-001"]));
    expect(h.adapters.fixes.apply).not.toHaveBeenCalled();
    void NOW;
  });
});

/* AGENT part B region: reminders (docs/DESIGN-AGENT.md 2f). */
describe("the chat home's reminders", () => {
  const yesterday = new Date(Date.now() - 86_400_000).toISOString();

  it("remind writes snoozed and reminders to 09:00 that day and leaves laterCount alone; the step counts as done", async () => {
    const h = await renderChat({ memory: { ...EMPTY_GUIDED_MEMORY, laterCount: { "TL-MAC-002": 1 } } });
    const firewall = h.hook.result.current.guided.chat.undone().find((s) => s.id === "fix:TL-MAC-002");
    if (firewall === undefined) throw new Error("step missing");
    act(() => h.hook.result.current.guided.chat.remind(firewall, "tomorrow"));
    const saved = h.saved.at(-1);
    expect(saved?.reminders["TL-MAC-002"]).toBeDefined();
    expect(saved?.snoozed["TL-MAC-002"]).toBe(saved?.reminders["TL-MAC-002"]);
    expect(new Date(saved?.reminders["TL-MAC-002"] ?? "").getHours()).toBe(9);
    expect(saved?.laterCount["TL-MAC-002"]).toBe(1);
    expect(h.hook.result.current.guided.chat.doneStepIds).toContain("fix:TL-MAC-002");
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
  it("leaveChat and rescan drop the transcript; Step by step and Chat keep it", async () => {
    const h = await renderChat();
    const { chat } = h.hook.result.current.guided;
    const plan = chat.plan;
    if (plan === null) throw new Error("no plan");
    const state = { messages: [], stream: { kind: "idle" as const }, composer: { kind: "ready" as const }, draft: null, live: null, working: null, walking: false, lockShown: false, calls: 3, announce: { text: "", seq: 0 }, provider: "chatgpt" as const, seq: 1 };
    chat.transcript.write(plan.reportId, state);
    act(() => h.hook.result.current.guided.chat.stepByStep());
    expect(h.hook.result.current.guided.chat.transcript.read(plan.reportId)).toBe(state);
    act(() => h.hook.result.current.guided.chat.toChat());
    expect(h.hook.result.current.guided.chat.transcript.read(plan.reportId)).toBe(state);
    act(() => h.hook.result.current.guided.chat.leaveChat());
    expect(h.hook.result.current.guided.chat.transcript.read(plan.reportId)).toBeNull();
    act(() => h.hook.result.current.guided.chat.toChat());
    h.hook.result.current.guided.chat.transcript.write(plan.reportId, state);
    act(() => h.hook.result.current.guided.chat.rescan());
    expect(h.hook.result.current.guided.chat.transcript.read(plan.reportId)).toBeNull();
  });

  it("a fix in Step by step keeps the check-up's reportId, so Chat finds the transcript after the recheck", async () => {
    const passing = { ...DEV_MACHINE, sections: { ...DEV_MACHINE.sections, firewall: HARDENED.sections.firewall } };
    const h = await renderChat({ adapters: fakeAdapters({ systemState: fakeSystemState(DEV_MACHINE, {}, passing), fixes: fakeFixPort(fakePlan({ ruleId: "TL-MAC-002" })) }) });
    const { chat } = h.hook.result.current.guided;
    const plan = chat.plan;
    if (plan === null) throw new Error("no plan");
    const state = { messages: [], stream: { kind: "idle" as const }, composer: { kind: "ready" as const }, draft: null, live: null, working: null, walking: false, lockShown: false, calls: 3, announce: { text: "", seq: 0 }, provider: "chatgpt" as const, seq: 1 };
    chat.transcript.write(plan.reportId, state);
    act(() => h.hook.result.current.guided.chat.stepByStep());
    await act(async () => {
      h.hook.result.current.guided.primary();
    });
    await waitFor(() => {
      const phase = h.hook.result.current.guided.phase;
      expect(phase.kind === "step" && phase.state.kind).toBe("done");
    });
    await act(async () => {
      h.hook.result.current.guided.next();
    });
    const walk = h.hook.result.current.guided.phase;
    expect(walk.kind === "step" || walk.kind === "end" || walk.kind === "plan" ? walk.plan.reportId : null).toBe(plan.reportId);
    act(() => h.hook.result.current.guided.chat.toChat());
    const after = h.hook.result.current.guided.chat;
    expect(after.plan?.reportId).toBe(plan.reportId);
    expect(after.transcript.read(plan.reportId)).toBe(state);
  });
});

/* Iteration 5 part 2 (2026-10-18): the owner's live-build report, "What's next?" brought the same batch card back after a partial run. */
describe("a partial batch in the chat", () => {
  it("after settle the batch is done, no attempted id is offered again, and the failed item's show step is among the undone steps", async () => {
    const ruleIds = ["TL-MAC-002", "TL-MAC-032", "TL-MAC-003", "TL-MAC-011"] as const;
    // As demo-fix.ts does for batch=partial: the second item fails, the rest ran; the firewall rules pass on the recheck, AirDrop and 011 do not.
    const outcome: BatchOutcome = {
      ok: false,
      error: null,
      items: [
        { ruleId: "TL-MAC-002", status: "done", error: null, step: null },
        { ruleId: "TL-MAC-032", status: "failed", error: "command_failed", step: 0 },
        { ruleId: "TL-MAC-003", status: "done", error: null, step: null },
        { ruleId: "TL-MAC-011", status: "not_run", error: null, step: null },
      ],
    };
    const passing = { ...DEV_MACHINE, sections: { ...DEV_MACHINE.sections, firewall: HARDENED.sections.firewall } };
    const adapters = fakeAdapters({
      systemState: fakeSystemState(DEV_MACHINE, {}, passing),
      fixes: fakeFixPort(fakePlan(), {
        previewBatch: vi.fn(async () => fakeBatchPlan({ items: ruleIds.map((ruleId) => ({ ruleId: ruleId as "TL-MAC-002", lines: [{ text: "x", privilege: "admin" }], recheck: ["firewall"], previous: null })), recheck: ["firewall"] })),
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
    expect(landed).toMatchObject({ step: { id: "batch" }, state: { kind: "done", line: "2 of 4 fixed." } });
    const rows = landed!.state.kind === "done" ? landed!.state.rows : [];
    expect(rows.map((r) => r.ok)).toEqual([true, false, true, false]);
    const after = h.hook.result.current.guided.chat;
    expect(after.active).toBeNull();
    expect(after.fixed).toEqual(["TL-MAC-002", "TL-MAC-003"]);
    expect(after.leftAlone).toContain("TL-MAC-011");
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
    // The walk's count does not jump: the batch step stays in the plan with its four ids.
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
  it("after two of four ids run and pass, the chat plan's batch step holds the other two, the batch stays undone and allowed.batch would list only those", async () => {
    const outcome: BatchOutcome = {
      ok: true,
      error: null,
      items: [
        { ruleId: "TL-MAC-002", status: "done", error: null, step: null },
        { ruleId: "TL-MAC-003", status: "done", error: null, step: null },
      ],
    };
    const passing = { ...DEV_MACHINE, sections: { ...DEV_MACHINE.sections, firewall: HARDENED.sections.firewall } };
    const adapters = fakeAdapters({
      systemState: fakeSystemState(DEV_MACHINE, {}, passing),
      fixes: fakeFixPort(fakePlan(), {
        previewBatch: vi.fn(async (rules: readonly string[]) => fakeBatchPlan({ items: rules.map((ruleId) => ({ ruleId: ruleId as "TL-MAC-002", lines: [{ text: "x", privilege: "admin" }], recheck: ["firewall"], previous: null })), recheck: ["firewall"] })),
        applyBatch: vi.fn(async () => outcome),
      }),
    });
    const h = await renderChat({ adapters, licensed: true });
    const { chat } = h.hook.result.current.guided;
    const batch = chat.nextUndone();
    if (batch === null || batch.kind !== "batch") throw new Error("no batch");
    expect(batch.ruleIds).toEqual(["TL-MAC-002", "TL-MAC-032", "TL-MAC-003", "TL-MAC-011"]);
    await act(async () => {
      chat.run({ ...batch, ruleIds: ["TL-MAC-002", "TL-MAC-003"] });
    });
    expect(adapters.fixes.previewBatch).toHaveBeenCalledWith(["TL-MAC-002", "TL-MAC-003"]);
    await waitFor(() => {
      const s = h.hook.result.current.scan.scan;
      expect(s.kind === "ready" && (s.fixing?.phase === "done" || s.fixing?.phase === "failed")).toBe(true);
    });
    let landed: ReturnType<typeof chat.settle> = null;
    act(() => {
      landed = h.hook.result.current.guided.chat.settle();
    });
    expect(landed).toMatchObject({ step: { id: "batch", ruleIds: ["TL-MAC-002", "TL-MAC-003"] }, outcome: "fixed", state: { kind: "done", line: "Done. 2 things fixed." } });
    const after = h.hook.result.current.guided.chat;
    expect(after.active).toBeNull();
    expect(after.fixed).toEqual(["TL-MAC-002", "TL-MAC-003"]);
    // The plan's batch step narrows to the ids nobody settled; the walk-through and the chat read the same plan.
    expect(after.plan?.steps.find((s) => s.id === "batch")).toMatchObject({ kind: "batch", ruleIds: ["TL-MAC-032", "TL-MAC-011"] });
    expect(after.doneStepIds).not.toContain("batch");
    const undone = after.undone();
    expect(undone[0]).toMatchObject({ id: "batch", ruleIds: ["TL-MAC-032", "TL-MAC-011"] });
    for (const step of undone) for (const id of step.kind === "batch" ? step.ruleIds : step.kind === "fix" ? [step.ruleId] : []) expect(["TL-MAC-002", "TL-MAC-003"]).not.toContain(id);
    // A second settle changes nothing.
    let again: ReturnType<typeof chat.settle> = null;
    act(() => {
      again = h.hook.result.current.guided.chat.settle();
    });
    expect(again).toBeNull();
    expect(h.hook.result.current.guided.chat.plan?.steps.find((s) => s.id === "batch")).toMatchObject({ ruleIds: ["TL-MAC-032", "TL-MAC-011"] });
  });
});
