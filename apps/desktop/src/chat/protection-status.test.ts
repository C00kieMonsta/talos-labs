import { afterEach, describe, expect, it, vi } from "vitest";
import type { WatchState } from "@talos/core";
import { fakeReport, fakeWatchState } from "../app/testing";
import type { AdvisoryStatus, ResearchStatus, SoftwareFinding } from "../advisories/port";
import { DemoProtection, EMPTY_PROTECTION } from "../protection/port";
import type { FileIncident, FileProtection } from "../protection/port";
import { protectionStatus } from "./protection-status";

const research: ResearchStatus = {
  settings: { enabled: false, provider: "chatgpt", followed: [] },
  busy: false,
  lastAttempt: null,
  lastError: null,
  stale: false,
  report: null,
};

afterEach(() => vi.useRealTimers());

function advisoryStatus(findings: readonly SoftwareFinding[]): AdvisoryStatus {
  return {
    lastError: null,
    busy: false,
    reviewedAt: "2026-10-25T12:00:00Z",
    downloadedAt: null,
    stale: false,
    roots: [],
    report: { checkedAt: "2026-10-25T12:00:00Z", assets: [], findings, gaps: ["incomplete"], unevaluated: 0 },
  };
}

function sources(overrides: Partial<Parameters<typeof protectionStatus>[0]> = {}): Parameters<typeof protectionStatus>[0] {
  return {
    report: null,
    watch: fakeWatchState(),
    watchEnabled: true,
    fullVersion: true,
    protection: { status: vi.fn(async () => EMPTY_PROTECTION) },
    advisories: { status: vi.fn(async () => advisoryStatus([])), researchStatus: vi.fn(async () => research) },
    now: Date.parse("2026-10-25T12:00:00Z"),
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}

describe("protectionStatus", () => {
  it("counts Watch items directly because the state already omits acknowledged changes", async () => {
    const watch = fakeWatchState({
      items: [{ signalId: "sig.persistence_new" }, { signalId: "sig.listener_new" }] as unknown as WatchState["items"],
    });
    const lines = await protectionStatus({
      report: null,
      watch,
      watchEnabled: true,
      fullVersion: true,
      protection: { status: vi.fn(async () => EMPTY_PROTECTION) },
      advisories: { status: vi.fn(async () => advisoryStatus([])), researchStatus: vi.fn(async () => research) },
      now: Date.parse("2026-10-25T12:00:00Z"),
    });
    expect(lines.join(" ")).toContain("2 changes to review");
  });

  it("separates retained advisory evidence and scanner test files from current matches", async () => {
    const findings = [{ current: true }, { current: false }] as SoftwareFinding[];
    const incident = { id: "fixture", testFile: true, state: "detected" } as FileIncident;
    const protection = {
      ...EMPTY_PROTECTION,
      engine: { ...EMPTY_PROTECTION.engine, installed: true, databasePresent: true, stale: false },
      incidents: [incident],
    };
    const lines = await protectionStatus({
      report: null,
      watch: fakeWatchState({ enabled: false }),
      watchEnabled: false,
      fullVersion: true,
      protection: { status: vi.fn(async () => protection) },
      advisories: { status: vi.fn(async () => advisoryStatus(findings)), researchStatus: vi.fn(async () => research) },
      now: Date.parse("2026-10-25T12:00:00Z"),
    });
    expect(lines.join(" ")).toContain("0 non-test signature matches to review, 1 scanner test file");
    expect(lines.join(" ")).toContain("1 current published advisory match");
    expect(lines.join(" ")).toContain("1 retained finding from an incomplete check");
    expect(lines.join(" ")).toContain("Coverage is incomplete.");
  });

  it("applies independent five-second deadlines without hiding ready sources", async () => {
    vi.useFakeTimers();
    const never = () => new Promise<typeof EMPTY_PROTECTION>(() => undefined);
    const pending = protectionStatus(sources({ protection: { status: never } }));
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(5000);
    const lines = await pending;
    expect(lines.join(" ")).toContain("File checks: status unavailable.");
    expect(lines.join(" ")).toContain("0 current published advisory matches");
    expect(lines.join(" ")).toContain("Internet research: off.");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("bounds unresolved reads across repeated status replies and recovers when a raw reply settles", async () => {
    vi.useFakeTimers();
    const files = deferred<FileProtection>();
    const software = deferred<AdvisoryStatus>();
    const news = deferred<ResearchStatus>();
    const source = sources({
      protection: { status: vi.fn(() => files.promise) },
      advisories: { status: vi.fn(() => software.promise), researchStatus: vi.fn(() => news.promise) },
    });
    for (let index = 0; index < 4; index += 1) {
      const reply = protectionStatus(source);
      await vi.advanceTimersByTimeAsync(5000);
      expect((await reply).join(" ")).toContain("File checks: status unavailable.");
    }
    expect(source.protection.status).toHaveBeenCalledTimes(2);
    expect(source.advisories.status).toHaveBeenCalledTimes(2);
    expect(source.advisories.researchStatus).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);

    files.resolve(EMPTY_PROTECTION);
    software.resolve(advisoryStatus([]));
    news.resolve(research);
    await vi.advanceTimersByTimeAsync(0);
    // Expired queued readers must not start after a slot is released.
    expect(source.protection.status).toHaveBeenCalledTimes(2);
    expect(source.advisories.status).toHaveBeenCalledTimes(2);
    expect(source.advisories.researchStatus).toHaveBeenCalledTimes(2);
    const recovered = (await protectionStatus(source)).join(" ");
    expect(recovered).toContain("File checks: setup needed;");
    expect(recovered).toContain("0 current published advisory matches");
    expect(recovered).toContain("Internet research: off.");
    expect(source.protection.status).toHaveBeenCalledTimes(3);
    expect(source.advisories.status).toHaveBeenCalledTimes(3);
    expect(source.advisories.researchStatus).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps successful sources readable while another channel has exhausted its slots", async () => {
    vi.useFakeTimers();
    const never = () => new Promise<FileProtection>(() => undefined);
    const source = sources({ protection: { status: vi.fn(never) } });
    for (let index = 0; index < 3; index += 1) {
      const reply = protectionStatus(source);
      await vi.advanceTimersByTimeAsync(5000);
      const answer = (await reply).join(" ");
      expect(answer).toContain("File checks: status unavailable.");
      expect(answer).toContain("0 current published advisory matches");
      expect(answer).toContain("Internet research: off.");
    }
    expect(source.protection.status).toHaveBeenCalledTimes(2);
    expect(source.advisories.status).toHaveBeenCalledTimes(3);
    expect(source.advisories.researchStatus).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    [true, true, false, "ready", "on"],
    [true, true, true, "update needed", "paused"],
    [true, false, true, "setup needed", "paused"],
    [false, true, false, "setup needed", "paused"],
  ] as const)("matches native scanner readiness for installed=%s, rules=%s, stale=%s", async (installed, databasePresent, stale, readiness, monitoring) => {
    const lines = await protectionStatus(sources({
      protection: { status: async () => ({
        ...EMPTY_PROTECTION,
        engine: { ...EMPTY_PROTECTION.engine, installed, databasePresent, stale },
        monitor: { enabled: true, running: true, coverageGap: false, lastError: null },
      }) },
    }));
    expect(lines.join(" ")).toContain(`File checks: ${readiness};`);
    expect(lines.join(" ")).toContain(`Downloads monitoring: ${monitoring}.`);
    if (stale) expect(lines.join(" ")).toContain("Signatures need an update.");
  });

  it("labels a previous scan as saved while any file protection task is running", async () => {
    const lastScan = {
      scope: "downloads",
      status: "completed",
      filesScanned: 17,
      skipped: 2,
      limited: false,
      finishedAt: "2026-10-24T08:00:00Z",
    } as FileProtection["lastScan"];
    const lines = await protectionStatus(sources({
      protection: { status: async () => ({ ...EMPTY_PROTECTION, busy: true, lastScan }) },
    }));
    expect(lines.join(" ")).toContain("A file protection task is running.");
    expect(lines.join(" ")).toContain("Last saved downloads check: completed, 17 files checked, 2 skipped.");
  });

  it.each([
    ["monitor-folder", "Monitored folder only."],
    ["monitor-changes", "Changed files only. This was not a full folder check."],
    ["legacy-scan", "Exact target not recorded."],
  ])("describes %s coverage without putting folder names in chat", async (fixture, expected) => {
    const protection = new DemoProtection(fixture);
    const scan = vi.spyOn(protection, "scan");
    const answer = (await protectionStatus(sources({ protection }))).join(" ");
    expect(answer).toContain(expected);
    expect(answer).not.toContain("Selected folder");
    expect(answer).not.toContain("/Users/");
    expect(scan).not.toHaveBeenCalled();
  });

  it("reports signature matches that could not be saved separately from saved incidents", async () => {
    const protection = new DemoProtection("incident-capacity");
    const scan = vi.spyOn(protection, "scan");
    const answer = (await protectionStatus(sources({ protection }))).join(" ");
    expect(answer).toContain("Last saved downloads check: partial, 3 files checked, 0 skipped, limited coverage.");
    expect(answer).toContain("1 signature match could not be saved because the file alert history is full.");
    expect(scan).not.toHaveBeenCalled();
  });

  it("keeps earlier unretained matches visible after a clean check in another scope", async () => {
    const protection = new DemoProtection("historical-capacity");
    const answer = (await protectionStatus(sources({ protection }))).join(" ");
    expect(answer).toContain("Last saved startup check: completed, 3 files checked, 0 skipped.");
    expect(answer).toContain("Earlier file check: 1 signature match could not be saved");
    expect(answer).toContain("Review Downloads with another security tool");
  });

  it.each(["invalid-time", "2026-02-30T10:00:00Z", "2026-10-26T10:00:00Z", "2026-10-25"])("keeps saved evidence but marks its time unverified: %s", async checkedAt => {
    const software = advisoryStatus([{ current: true } as SoftwareFinding]);
    const savedResearch: ResearchStatus = {
      ...research,
      report: {
        checkedAt, provider: "chatgpt", inventory: { products: [], gaps: [] },
        researchedProducts: [], localProducts: [], followedProducts: [],
        assessment: { summary: "private model text", coverage: "", incidents: [] },
      },
    };
    const savedScan = (await new DemoProtection("busy").status()).lastScan!;
    const lines = await protectionStatus(sources({
      report: { ...fakeReport([]), scannedAt: checkedAt },
      watch: fakeWatchState({ lastCheckAt: checkedAt, items: [{ signalId: "sig.persistence_new" }] as unknown as WatchState["items"] }),
      protection: { status: async () => ({ ...EMPTY_PROTECTION, lastScan: { ...savedScan, finishedAt: checkedAt } }) },
      advisories: {
        status: async () => ({ ...software, report: { ...software.report!, checkedAt } }),
        researchStatus: async () => savedResearch,
      },
    }));
    const answer = lines.join(" ");
    expect(lines[0]).toContain("Last check: time unavailable. Freshness is unverified.");
    expect(lines[1]).toContain("Settings watch: last check time unavailable; 1 change to review");
    expect(answer).toContain("Last saved downloads check: completed, 3 files checked");
    expect(answer).toContain("1 saved published advisory match");
    expect(answer).toContain("Last saved report: time unavailable. Needs refresh.");
    expect(answer).not.toContain("Settings watch: on;");
    expect(answer).not.toContain("private model text");
  });

  it("does not call watch on when a saved pause time is invalid", async () => {
    const answer = (await protectionStatus(sources({ watch: fakeWatchState({ pausedUntil: "2026-02-30T10:00:00Z" }) }))).join(" ");
    expect(answer).toContain("Settings watch: pause status unavailable;");
    expect(answer).not.toContain("Settings watch: on;");
  });

  it("accepts native fractions and offset dates while allowing a future pause deadline", async () => {
    const lines = await protectionStatus(sources({
      report: { ...fakeReport([]), scannedAt: "2026-10-25T12:30:00.123456789+01:00" },
      watch: fakeWatchState({ pausedUntil: "2026-10-25T14:00:00+01:00" }),
    }));
    expect(lines[0]).toContain("Last check: 2026-10-25 11:30 UTC.");
    expect(lines[1]).toBe("Settings watch: paused until 2026-10-25 13:00 UTC.");
  });

  it("keeps successful status readers when another reader throws", async () => {
    const lines = await protectionStatus(sources({
      protection: { status: async () => { throw new Error("private path /Users/alice/secret"); } },
      advisories: {
        status: async () => advisoryStatus([{ current: true } as SoftwareFinding]),
        researchStatus: async () => { throw new Error("remote model token secret"); },
      },
    }));
    expect(lines.join(" ")).toContain("File checks: status unavailable.");
    expect(lines.join(" ")).toContain("1 current published advisory match");
    expect(lines.join(" ")).toContain("Internet research: status unavailable.");
    expect(lines.join(" ")).not.toContain("/Users/alice/secret");
    expect(lines.join(" ")).not.toContain("remote model token secret");
  });

  it("describes paused and not-yet-started watch states without claiming active coverage", async () => {
    const paused = await protectionStatus(sources({
      watch: fakeWatchState({ pausedUntil: "2026-10-25T13:00:00Z" }),
    }));
    expect(paused.join(" ")).toContain("Settings watch: paused until 2026-10-25 13:00 UTC.");
    expect(paused.join(" ")).not.toContain("Settings watch: on;");

    const waiting = await protectionStatus(sources({
      watch: fakeWatchState({ firstRun: true, lastCheckAt: null }),
    }));
    expect(waiting.join(" ")).toContain("Settings watch: waiting for the first check.");
    expect(waiting.join(" ")).not.toContain("Settings watch: on;");
  });

  it.each([
    { enabled: true, watchEnabled: false, pausedUntil: null, firstRun: false, lastCheckAt: "2026-10-25T10:00:00Z", label: "off." },
    { enabled: false, watchEnabled: true, pausedUntil: null, firstRun: false, lastCheckAt: "2026-10-25T10:00:00Z", label: "off." },
    { enabled: true, watchEnabled: true, pausedUntil: "2026-10-25T13:00:00Z", firstRun: false, lastCheckAt: "2026-10-25T10:00:00Z", label: "paused until 2026-10-25 13:00 UTC." },
    { enabled: true, watchEnabled: true, pausedUntil: null, firstRun: true, lastCheckAt: null, label: "waiting for the first check." },
  ])("preserves saved Watch alerts when its state is $label", async ({ watchEnabled, label, ...state }) => {
    const watch = fakeWatchState({
      ...state,
      items: [{ signalId: "sig.persistence_new" }, { signalId: "sig.listener_new" }] as unknown as WatchState["items"],
      unavailable: [{ probeId: "probe.listeners", reason: "permission_denied" }],
    });
    const line = (await protectionStatus(sources({ watch, watchEnabled })))[1]!;
    expect(line).toContain(`Settings watch: ${label}`);
    expect(line).toContain("Saved results: 2 changes to review, 1 probe unavailable.");
    expect(line).not.toContain("Settings watch: on;");
  });

  it("does not call Watch on when its native licence state conflicts with the web gate", async () => {
    const lines = await protectionStatus(sources({
      watch: fakeWatchState({ licensed: false }),
      watchEnabled: true,
      fullVersion: true,
    }));
    expect(lines.join(" ")).toContain("Settings watch: status unavailable.");
    expect(lines.join(" ")).not.toContain("Settings watch: on;");
  });

  it("reports stale research dates and failure without exposing raw names, paths, errors or model text", async () => {
    const secretFinding = {
      current: true,
      asset: { path: "/Users/alice/private-project/.venv/secret", version: "1.2.3", evidence: "SECRET EVIDENCE", product: "private-product" },
      advisory: { title: "SECRET ADVISORY", source: "https://secret.example" },
    } as unknown as SoftwareFinding;
    const staleResearch: ResearchStatus = {
      ...research,
      settings: { enabled: true, provider: "chatgpt", followed: [] },
      lastError: "SECRET RESEARCH FAILURE",
      stale: true,
      report: {
        checkedAt: "2026-10-24T09:15:00Z",
        provider: "chatgpt",
        inventory: { products: ["SECRET PRODUCT"], gaps: [] },
        researchedProducts: ["SECRET PRODUCT"],
        localProducts: [],
        followedProducts: [],
        assessment: { summary: "SECRET MODEL TEXT", coverage: "secret", incidents: [] },
      },
    };
    const lines = await protectionStatus(sources({
      protection: { status: async () => ({
        ...EMPTY_PROTECTION,
        incidents: [{
          id: "fixture",
          name: "SECRET FILE NAME",
          original: "/Users/alice/Downloads/secret",
          signature: "SECRET SIGNATURE",
          testFile: false,
          state: "detected",
        } as FileIncident],
      }) },
      advisories: {
        status: async () => ({ ...advisoryStatus([secretFinding]), stale: true, lastError: "SECRET ADVISORY ERROR" }),
        researchStatus: async () => staleResearch,
      },
    }));
    const answer = lines.join(" ");
    expect(answer).toContain("Last saved report: 2026-10-24 09:15 UTC. Needs refresh.");
    expect(answer).toContain("Latest attempt failed.");
    expect(answer).toContain("Advisory data needs an update.");
    for (const privateValue of [
      "/Users/alice",
      "secret-project",
      "SECRET FILE NAME",
      "SECRET SIGNATURE",
      "SECRET EVIDENCE",
      "SECRET PRODUCT",
      "SECRET ADVISORY",
      "SECRET RESEARCH FAILURE",
      "SECRET ADVISORY ERROR",
      "SECRET MODEL TEXT",
    ]) expect(answer).not.toContain(privateValue);
  });
});
