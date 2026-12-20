import { afterEach, describe, expect, it, vi } from "vitest";
import { Fragment, createElement, useState } from "react";
import { createRequire } from "node:module";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AiAvailability, Capabilities, Explanation, FixPlan, LicenseState, Rule, RuleCatalog, RuleId, SystemState } from "@talos/core";
import { ALL_UNAVAILABLE, DEV_MACHINE, EMPTY_GUIDED_MEMORY, FRESH_INSTALL, HARDENED, MACOS_CATALOG, UNSIGNED_BUILD, evaluate, hasBannedGuidedWord } from "@talos/core";
import type { GuidedMemory } from "@talos/core";
import type { GuidedController } from "../guided/state";
import { ACCEPT, END } from "../guided/copy";
import { formatDate } from "../app/labels";
import { DEFAULT_SETTINGS, MAX_MODEL_ID_LENGTH } from "../settings";
import { AppContext } from "../app/context";
import { buildGate } from "../app/gate";
import { stubGate } from "../app/gate.testing";
import { StatefulProvider, fakeAdapters, fakeConnectController, fakeContextValue, fakeFinding, fakePlan, fakeReport } from "../app/testing";
import type { ExplainerProvider } from "../settings";
import type { ExplainState, FixingState, LastRecheck, ReadyState, SingleFixingState, WatchingState } from "../scan/machine";
import { EMPTY_BRIEF } from "../scan/machine";
import { WATCH_SETTINGS } from "../guided/copy";
import { Findings } from "./Findings";
import { FindingDetail, HIDDEN_FINDING_TITLE, LOCKED_FIX_BODY, LOCKED_FIX_TITLE } from "./FindingDetail";
import { ALL_CHECKS_LINK, Overview, SuggestedOrderBody } from "./Overview";
import { TALLY_COPY } from "./SetAside";
import { AI_UNAVAILABLE_COPY } from "../components/AiCard";
import { FDA_APP_COPY, REOPEN_COPY } from "../components/PermissionCard";
import { ChatLiveContext } from "../chat/ChatLive";
import type { ChatLive } from "../chat/ChatLive";
import type { UseChat } from "../chat/useChat";
import { initialChatState } from "../chat/state";
import { buildGuidedPlan } from "@talos/core";
import { AboutYouDisclosure, DEV_BUILD_FDA_COPY, FREE_LINE, PAID_LINE, PAID_LINE_NO_AI, Settings, chatgptClientLine, claudeCodeLine, paidLines } from "./Settings";
import { YourAiSection } from "./YourAiSection";
import { MOVED_ASIDE } from "./MovedAsideSection";
import { AiConnectContext } from "../scan/ai-connect";
import type { AiConnectController, ConnectOffered } from "../scan/ai-connect";
import type { SettingsProps } from "./Settings";
import { AI_ACTIONS, PRIVACY_NEVER_READS, PRIVACY_READS, PRIVACY_SENTENCE, PRIVACY_SENTENCE_REMOTE, PRIVACY_SETTINGS, PROVIDER_NAMES, YOUR_AI, aiPillWord, journalDevLine, providerLines } from "../app/labels";
import { fakeJournalPort } from "../app/testing";
import { invalidateScope } from "../journal/scope";
import { bindJournalPort } from "../journal/record";
import type { Adapters } from "../adapters";
import type { AppSettings } from "../settings";
import { INERT_CHAT_BRIDGE } from "../guided/testing";

afterEach(cleanup);

const require = createRequire(import.meta.url);
const axe = require("axe-core") as { run(ctx: Element, opts: object): Promise<{ violations: { id: string }[] }> };

/** The fixed counter from DESIGN-V03.md section 6, as in guided/copy.test.ts. Errs long on purpose. */
function syllablesPerWord(text: string): number {
  const words = text
    .split(/\s+/)
    .filter((token) => /[a-z]/i.test(token))
    .map((token) => token.toLowerCase().replace(/[^a-z]/g, ""))
    .filter((word) => word.length > 0);
  if (words.length === 0) return 0;
  let total = 0;
  for (const word of words) {
    const runs = word.match(/[aeiouy]+/g)?.length ?? 0;
    let count = runs;
    if (runs > 1 && word.endsWith("e") && !word.endsWith("le")) count -= 1;
    total += Math.max(1, count);
  }
  return total / words.length;
}
const AXE_RULES = { runOnly: ["button-name", "nested-interactive", "aria-allowed-role", "aria-valid-attr-value", "label"] };

const NONE: LicenseState = { status: "none" };
const VALID: LicenseState = {
  status: "valid",
  payload: { v: 1, lid: "L", product: "talos-desktop", plan: "personal", seats: 1, issuedAt: "2026-01-01", updatesUntil: "2027-01-01", tag: "abcd1234" },
};

function rule(id: Rule["id"], title: string, failTitle: string): Rule {
  return {
    id,
    title,
    failTitle,
    severity: "low",
    category: "backup",
    cis: null,
    os: ["macos"],
    requires: ["backup"],
    evidenceKeys: [],
    evidenceVocabulary: {},
    explanation: "x",
    fix: {
      summary: "x",
      settingsPath: null,
      settingsPane: null,
      commands: [],
      steps: [],
      verify: null,
      effort: "two_minutes",
      sideEffects: "none",
      apply: { kind: "manual", watch: [], watchEvery: 0, reveal: null },
    },
    evaluate: () => ({ status: "pass", evidence: [] }),
    guided: { headline: failTitle, why: "It matters.", verb: "Details", done: "Done. Sorted.", where: null },
  };
}

const catalog: RuleCatalog = {
  version: "9.9.9",
  cisEdition: "Test Benchmark",
  rules: [
    rule("TL-MAC-001", "Your disk is encrypted", "Your disk is not encrypted"),
    rule("TL-MAC-002", "The firewall is on", "The firewall is off"),
    rule("TL-MAC-003", "Quiet to probes", "Stealth mode is off"),
  ],
};

const findings = [
  fakeFinding({ ruleId: "TL-MAC-001", status: "fail", title: "Your disk is encrypted", headline: "Your disk is not encrypted", severity: "critical", category: "encryption", points: 20 }),
  fakeFinding({ ruleId: "TL-MAC-002", status: "fail", title: "The firewall is on", headline: "The firewall is off", severity: "high", category: "network", points: 8 }),
  fakeFinding({ ruleId: "TL-MAC-003", status: "review", title: "Quiet to probes", headline: "Stealth mode is off", severity: "info", category: "persistence" }),
];
const report = fakeReport(findings, ["TL-MAC-003"]);


const EMPTY_STATE = { schemaVersion: 1 as const, collectedAt: report.collectedAt, host: report.platform, sections: {} as never };

/** A ready state with no fix or watch running. */
function readyState(explain: ExplainState = { kind: "off" }, extra: Partial<ReadyState> = {}): ReadyState {
  return { kind: "ready", report, state: EMPTY_STATE, explain, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF, ...extra };
}

/** fakeContextValue plus a probed on-device availability. */
function withAi(value: ReturnType<typeof fakeContextValue>, availability: AiAvailability | null) {
  return { ...value, ai: { ...value.ai, availability } };
}

describe("Findings", () => {
  it("groups findings, filters by severity, and shows the AI order beside the groups", () => {
    const value = withAi(
      fakeContextValue({
        adapters: fakeAdapters(),
        license: VALID,
        gate: stubGate(true),
        catalog,
        scanState: readyState({ kind: "ready", byRule: {}, order: ["TL-MAC-002", "TL-MAC-001", "TL-MAC-003"], priority: { order: ["TL-MAC-002", "TL-MAC-001", "TL-MAC-003"], reasons: [], startWith: ["TL-MAC-002"] } }),
      }),
      "available",
    );
    render(createElement(AppContext.Provider, { value }, createElement(Findings)));
    expect(screen.getByRole("heading", { name: /^To fix/ })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /^For you to check/ })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /Needs fixing|Worth a look/ })).toBeNull();
    // Nothing is set aside, so that group is not drawn.
    expect(screen.queryByRole("heading", { name: /^Set aside/ })).toBeNull();
    expect(screen.getByRole("heading", { name: "Passed" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Suggested order" })).toBeTruthy();
    expect(screen.getByText("AI #2")).toBeTruthy();
    expect(screen.getByText("Start with")).toBeTruthy();
    const cardTitles = () => Array.from(document.querySelectorAll(".finding-card .finding-card-title")).map((n) => n.textContent);
    // To fix in the panel's order: most severe first, catalogue order inside a severity.
    expect(cardTitles()).toEqual(["Your disk is not encrypted", "The firewall is off", "Stealth mode is off"]);
    fireEvent.change(screen.getByLabelText("Severity"), { target: { value: "critical" } });
    expect(cardTitles()).toEqual(["Your disk is not encrypted"]);
    expect(value.router.replace).toHaveBeenCalledWith({ name: "findings", severity: "critical", category: "all" });
  });

  it("shows the fix-cost word on every card and no nested interactive element", () => {
    const free = fakeContextValue({ adapters: fakeAdapters(), license: NONE, gate: stubGate(false, report), catalog, scanState: { kind: "idle", report: null, last: report } });
    render(createElement(AppContext.Provider, { value: free }, createElement(Findings)));
    // Free has no in-app fix, so an in-app rule with a pane reads as its pane.
    expect(document.querySelector('.finding-card[data-rule-id="TL-MAC-001"] .finding-card-cost')?.textContent).toContain("Open System Settings");
    cleanup();
    const value = fakeContextValue({ adapters: fakeAdapters(), license: VALID, gate: stubGate(true, report), catalog, scanState: { kind: "idle", report: null, last: report } });
    render(createElement(AppContext.Provider, { value }, createElement(Findings)));
    const card = document.querySelector('.finding-card[data-rule-id="TL-MAC-001"]') as HTMLElement;
    expect(card.tagName).toBe("ARTICLE");
    expect(card.querySelector(".finding-card-cost")?.textContent).toContain("Fix in app");
    expect(card.querySelectorAll("a, button").length).toBe(1);
    expect(screen.getByRole("link", { name: "Your disk is not encrypted" })).toBeTruthy();
  });

  it("names each group heading with a spoken count", () => {
    const value = fakeContextValue({ adapters: fakeAdapters(), license: NONE, gate: stubGate(false), catalog, scanState: { kind: "idle", report: null, last: report } });
    render(createElement(AppContext.Provider, { value }, createElement(Findings)));
    expect(screen.getByRole("heading", { name: "To fix, 2 items" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "For you to check, 1 item" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Couldn't check, 0 items" })).toBeTruthy();
    expect(document.getElementById("group-to-fix")?.querySelector(".count-inline")?.closest("[aria-hidden='true']")).not.toBeNull();
    expect(screen.getByRole("region", { name: "To fix, 2 items" })).toBeTruthy();
  });

  it("renders each passed check as one row with the badge and the title", () => {
    const value = fakeContextValue({ adapters: fakeAdapters(), license: NONE, gate: stubGate(false), catalog, scanState: { kind: "idle", report: null, last: report } });
    render(createElement(AppContext.Provider, { value }, createElement(Findings)));
    const row = document.querySelector(".passed-list .finding-row") as HTMLButtonElement;
    expect(row.querySelector(".badge")).not.toBeNull();
    expect(row.querySelector(".passed-title")?.textContent).toBe("Quiet to probes");
  });

  it("does not blame the filters when nothing passed and none are set, and offers a way out when a filter hides everything", () => {
    const empty = fakeReport([fakeFinding({ ruleId: "TL-MAC-001", status: "fail", severity: "critical", category: "encryption", points: 20 })]);
    const base = fakeContextValue({ adapters: fakeAdapters(), license: NONE, gate: stubGate(false), catalog, scanState: { kind: "idle", report: null, last: empty } });
    render(createElement(AppContext.Provider, { value: base }, createElement(Findings)));
    expect(screen.getByText("No checks passed.")).toBeTruthy();
    expect(screen.queryByText(/match the filters/)).toBeNull();
    cleanup();
    const value = { ...base, router: { ...base.router, route: { name: "findings" as const, severity: "low" as const, category: "backup" as const } } };
    render(createElement(AppContext.Provider, { value }, createElement(Findings)));
    expect(screen.getByText("Nothing matches these filters.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /^To fix/ })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Passed" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show everything" }));
    expect(value.router.replace).toHaveBeenCalledWith({ name: "findings", severity: "all", category: "all" });
    expect(screen.getByRole("heading", { name: /^To fix/ })).toBeTruthy();
    expect((screen.getByLabelText("Severity") as HTMLSelectElement).value).toBe("all");
    cleanup();
    const partial = { ...base, router: { ...base.router, route: { name: "findings" as const, severity: "critical" as const, category: "all" as const } } };
    render(createElement(AppContext.Provider, { value: partial }, createElement(Findings)));
    expect(screen.getByText("No passing checks match the filters.")).toBeTruthy();
  });

  it("starts from the filters carried on the route", () => {
    const base = fakeContextValue({ adapters: fakeAdapters(), license: VALID, gate: stubGate(true, report), catalog, scanState: { kind: "idle", report: null, last: report } });
    const value = { ...base, router: { ...base.router, route: { name: "findings" as const, severity: "high" as const, category: "network" as const } } };
    render(createElement(AppContext.Provider, { value }, createElement(Findings)));
    expect((screen.getByLabelText("Severity") as HTMLSelectElement).value).toBe("high");
    expect((screen.getByLabelText("Category") as HTMLSelectElement).value).toBe("network");
    const titles = Array.from(document.querySelectorAll(".finding-card .finding-card-title")).map((n) => n.textContent);
    expect(titles).toEqual(["The firewall is off"]);
  });
});

const NOW = "2026-10-15T10:00:00.000Z";
const HIDDEN = { status: "unavailable" as const, reason: "permission_denied" as const, detail: "netstat: empty socket table" };
const SHARED = { ...HIDDEN, detail: "shared: listeners" };
/** The dev machine as an unsigned build sees it: the kernel withheld the socket table. */
const UNSIGNED_STATE: SystemState = {
  ...DEV_MACHINE,
  sections: { ...DEV_MACHINE.sections, listeners: HIDDEN, remoteAccess: SHARED, fileSharing: SHARED },
};
function readyContext(input: {
  state: SystemState;
  license: LicenseState;
  explain?: ExplainState;
  lastRecheck?: LastRecheck | null;
  provider?: ExplainerProvider;
  aiEnabled?: boolean;
  /** The probed on-device availability; undefined leaves it unprobed. */
  ai?: AiAvailability | null;
  until?: string | null;
  developerMode?: boolean;
  fixing?: FixingState | null;
  watching?: WatchingState | null;
  capabilities?: Capabilities | null;
}) {
  const report = evaluate(input.state, MACOS_CATALOG, { now: NOW, os: "macos" });
  const value = fakeContextValue({
    adapters: fakeAdapters(),
    license: input.license,
    gate: buildGate(report, input.license),
    settings: {
      ...DEFAULT_SETTINGS,
      onboarded: true,
      developer: { ...DEFAULT_SETTINGS.developer, enabled: input.developerMode ?? false },
      explainer: { ...DEFAULT_SETTINGS.explainer, provider: input.provider ?? "apple", aiEnabled: input.aiEnabled ?? true },
    },
    scanState: {
      kind: "ready",
      report,
      state: input.state,
      explain: input.explain ?? { kind: "off" },
      lastRecheck: input.lastRecheck ?? null,
      fixing: input.fixing ?? null,
      watching: input.watching ?? null,
      brief: EMPTY_BRIEF,
    },
  });
  const probed = withAi(value, input.ai === undefined ? "available" : input.ai);
  return { ...probed, ai: { ...probed.ai, until: input.until ?? null }, capabilities: input.capabilities ?? null };
}

describe("Overview", () => {
  it("tells the user an incomplete score can only be lower, not higher", () => {
    const value = readyContext({ state: DEV_MACHINE, license: NONE });
    render(createElement(AppContext.Provider, { value }, createElement(Overview)));
    const status = screen.getByText("Incomplete").closest("p") as HTMLElement;
    expect(status.getAttribute("title")).toMatch(/real score may be lower\./);
    expect(screen.queryByText(/real score may be lower\./)).toBeNull();
    expect(status.getAttribute("title")).not.toMatch(/higher than it looks/);
  });

  it("folds the socket-table findings into one card that explains the unsigned build", () => {
    const value = readyContext({ state: UNSIGNED_STATE, license: NONE });
    render(createElement(AppContext.Provider, { value }, createElement(Overview)));
    expect(screen.getByRole("heading", { name: "Network checks are unavailable in this build" })).toBeTruthy();
    expect(screen.getByText(/not signed, so macOS hides the network list/)).toBeTruthy();
    expect(screen.getByText(/^Affects \d+ checks$/)).toBeTruthy();
    expect(screen.queryByText(/Remote Login \(SSH\) is off/)).toBeNull();
    expect(screen.queryByText("Permission was denied")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Remote Login (SSH) is off" })).toBeNull();
  });

  it("offers Suggest an order on the AI card and renders the order as Start with, Then, and the rest", () => {
    const value = readyContext({ state: DEV_MACHINE, license: VALID });
    const { rerender } = render(createElement(AppContext.Provider, { value }, createElement(Overview)));
    fireEvent.click(screen.getByRole("button", { name: "Suggest an order" }));
    expect(value.scan.prioritise).toHaveBeenCalledTimes(1);
    const priority = { order: ["TL-MAC-002", "TL-MAC-001"] as RuleId[], reasons: [{ ruleId: "TL-MAC-002" as RuleId, reason: "Quick and worth it." }], startWith: ["TL-MAC-002"] as RuleId[] };
    const ready = readyContext({ state: DEV_MACHINE, license: VALID, explain: { kind: "ready", byRule: {}, order: ["TL-MAC-002", "TL-MAC-001"], priority } });
    rerender(createElement(AppContext.Provider, { value: ready }, createElement(Overview)));
    expect(screen.getByText("Start with")).toBeTruthy();
    expect(screen.getByText("Quick and worth it.")).toBeTruthy();
    expect(screen.getByText("Then")).toBeTruthy();
    expect(screen.getByText("Then, the rest")).toBeTruthy();
    expect(screen.queryByText(/Not verified/)).toBeNull();
  });

  it("draws the model's reason under every ranked row, keeps the Start with rows as they were, and draws none for a row without a reason", () => {
    const failing = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" }).findings.filter((f) => f.status === "fail").map((f) => f.ruleId);
    const third = failing.find((id) => id !== "TL-MAC-001" && id !== "TL-MAC-002") as RuleId;
    expect(third).toBeTruthy();
    const priority = {
      order: ["TL-MAC-002", "TL-MAC-001", third] as RuleId[],
      reasons: [
        { ruleId: "TL-MAC-002" as RuleId, reason: "Quick and worth it." },
        { ruleId: "TL-MAC-001" as RuleId, reason: "A lost Mac opens everything." },
      ],
      startWith: ["TL-MAC-002"] as RuleId[],
    };
    const value = readyContext({ state: DEV_MACHINE, license: VALID, explain: { kind: "ready", byRule: {}, order: priority.order, priority } });
    render(createElement(AppContext.Provider, { value }, createElement(Overview)));
    const body = document.querySelector(".suggested-order") as HTMLElement;
    const row = (id: RuleId) => body.querySelector(`.suggested-row[data-rule-id="${id}"]`) as HTMLElement;
    const lists = body.querySelectorAll("ol");
    // Start with: the one rule the model named, ranked 1, its reason under it.
    expect(body.querySelector(".label-overline")?.textContent).toBe("Start with");
    expect(Array.from(lists[0]?.querySelectorAll(".suggested-row") ?? []).map((r) => r.getAttribute("data-rule-id"))).toEqual(["TL-MAC-002"]);
    expect(row("TL-MAC-002").querySelector(".finding-mark")?.textContent).toBe("1");
    expect(row("TL-MAC-002").querySelector(".finding-row-meta")?.textContent).toBe("Quick and worth it.");
    // Then: the reason is drawn under this row too.
    expect(row("TL-MAC-001").closest("ol")).toBe(lists[1]);
    expect(row("TL-MAC-001").querySelector(".finding-mark")?.textContent).toBe("2");
    expect(row("TL-MAC-001").querySelector(".finding-row-meta")?.textContent).toBe("A lost Mac opens everything.");
    // A row the model gave no reason for draws no line, and nor does any row in points order.
    expect(row(third).querySelector(".finding-row-meta")).toBeNull();
    expect(body.querySelectorAll(".finding-row-meta").length).toBe(2);
  });

  it("shows the honest unavailable state for every user, and the Overview AI card is available_idle for an unlicensed user with the AI connected", () => {
    render(createElement(AppContext.Provider, { value: readyContext({ state: DEV_MACHINE, license: NONE, ai: "device_not_eligible" }) }, createElement(Overview)));
    expect(screen.getByText(AI_UNAVAILABLE_COPY.device_not_eligible)).toBeTruthy();
    expect(document.querySelector(".ai-card")?.getAttribute("data-ai-state")).toBe("device_not_eligible");
    cleanup();
    render(createElement(AppContext.Provider, { value: readyContext({ state: DEV_MACHINE, license: NONE, ai: "available" }) }, createElement(Overview)));
    expect(document.querySelector(".ai-card")?.getAttribute("data-ai-state")).toBe("available_idle");
    expect(screen.getByRole("button", { name: "Suggest an order" })).toBeTruthy();
    expect(screen.queryByPlaceholderText("Paste your licence key")).toBeNull();
    cleanup();
    render(createElement(AppContext.Provider, { value: readyContext({ state: DEV_MACHINE, license: NONE, aiEnabled: false }) }, createElement(Overview)));
    expect(document.querySelector(".ai-card")).toBeNull();
  });

  it("renders the seven provider states on the order card, with Connect my AI and Choose another opening the connect screen for the Overview", () => {
    const lines = providerLines("chatgpt");
    const connect = fakeConnectController();
    // Licensed: unlicensed, a stored ChatGPT reads as On this Mac (DESIGN-TIERS 2.7).
    const show = (ai: AiAvailability, until: string | null = null) =>
      render(createElement(StatefulProvider, { value: readyContext({ state: DEV_MACHINE, license: VALID, provider: "chatgpt", ai, until }), connect }, createElement(Overview)));
    show("not_connected");
    expect(document.querySelector("[data-ai-state='not_connected']")).not.toBeNull();
    expect(screen.getByText(lines.notConnected)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: AI_ACTIONS.connect }));
    expect(connect.open).toHaveBeenCalledWith({ name: "overview" });
    cleanup();
    show("connecting");
    expect(screen.getByRole("status").textContent).toBe(lines.connecting);
    fireEvent.click(screen.getByRole("button", { name: AI_ACTIONS.cancel }));
    expect(connect.cancel).toHaveBeenCalled();
    cleanup();
    show("needs_sign_in");
    fireEvent.click(screen.getByRole("button", { name: AI_ACTIONS.signInAgain }));
    expect(connect.signInAgain).toHaveBeenCalledWith({ name: "overview" });
    cleanup();
    const sixPm = new Date(2026, 9, 16, 18, 0, 0).toISOString();
    show("limit_reached", sixPm);
    expect(document.querySelector(".ai-card-head p")?.textContent).toBe("Your ChatGPT allowance is used up for now. It comes back at 18:00.");
    expect(document.querySelectorAll(".ai-card button").length).toBe(0);
    cleanup();
    show("plan_not_eligible");
    expect(screen.getByText(lines.planNotEligible)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: AI_ACTIONS.chooseAnother }));
    expect(connect.open).toHaveBeenLastCalledWith({ name: "overview" });
    cleanup();
    show("provider_unavailable");
    expect(screen.getByText(lines.providerUnavailable)).toBeTruthy();
    expect(screen.getByRole("button", { name: AI_ACTIONS.tryAgain })).toBeTruthy();
    cleanup();
    show("not_offered");
    expect(screen.getByText(lines.notOffered)).toBeTruthy();
    expect(screen.getByRole("button", { name: AI_ACTIONS.chooseAnother })).toBeTruthy();
  });

  it("free with ChatGPT stored, the order card reads On this Mac", () => {
    const connect = fakeConnectController();
    render(createElement(StatefulProvider, { value: readyContext({ state: DEV_MACHINE, license: NONE, provider: "chatgpt", ai: null }), connect }, createElement(Overview)));
    expect(document.querySelector(".ai-card[data-ai-state='probing'] .ai-card-head p")?.textContent).toBe(providerLines("apple").probing);
    expect(document.querySelector(".ai-card")?.textContent).not.toContain("ChatGPT");
  });

  it("a ChatGPT order carries no badge and no foot", () => {
    const priority = { order: ["TL-MAC-002", "TL-MAC-001"] as RuleId[], reasons: [], startWith: ["TL-MAC-002"] as RuleId[] };
    const ready = readyContext({ state: DEV_MACHINE, license: VALID, provider: "chatgpt", explain: { kind: "ready", byRule: {}, order: ["TL-MAC-002", "TL-MAC-001"], priority } });
    render(createElement(AppContext.Provider, { value: ready }, createElement(Overview)));
    expect(screen.queryByText(/Written by/)).toBeNull();
    expect(document.querySelector(".ai-card-foot")).toBeNull();
  });

  it("probes availability lazily when the card mounts and re-probes after opening Apple Intelligence settings", () => {
    const value = readyContext({ state: DEV_MACHINE, license: VALID, ai: null });
    render(createElement(AppContext.Provider, { value }, createElement(Overview)));
    expect(value.ai.probe).toHaveBeenCalled();
    cleanup();
    const off = readyContext({ state: DEV_MACHINE, license: VALID, ai: "apple_intelligence_not_enabled" });
    render(createElement(AppContext.Provider, { value: off }, createElement(Overview)));
    fireEvent.click(screen.getByRole("button", { name: "Open Apple Intelligence settings" }));
    expect(off.adapters.openSettingsPane).toHaveBeenCalledWith("apple_intelligence");
    expect(off.ai.reprobe).toHaveBeenCalledWith(5000);
  });

  it("lists the next fixes by their problem headline, each row opening its finding with no inline action", () => {
    const value = readyContext({ state: DEV_MACHINE, license: NONE });
    render(createElement(AppContext.Provider, { value }, createElement(Overview)));
    expect(screen.getByRole("link", { name: "FileVault is off" })).toBeTruthy();
    expect(screen.queryByText("Your disk is encrypted")).toBeNull();
    const card = document.querySelector('.finding-card[data-rule-id="TL-MAC-001"]') as HTMLElement;
    expect(card.querySelector(".finding-card-action")).toBeNull();
    expect(card.querySelectorAll("a, button").length).toBe(1);
    expect(card.querySelector(".finding-card-cost")?.textContent).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "FileVault is off" }));
    expect(value.router.navigate).toHaveBeenCalledWith({ name: "finding", ruleId: "TL-MAC-001" });
    expect(value.scan.previewFix).not.toHaveBeenCalled();
  });

  it("opens the confirmation sheet for the fix the scan state holds", () => {
    const plan: FixPlan = fakePlan({ ruleId: "TL-MAC-032", recheck: ["remoteAccess"], lines: [{ text: "defaults write com.apple.sharingd DiscoverableMode -string Off", privilege: "user" }] });
    const fixing: FixingState = { kind: "single", plan, phase: "confirm", step: 0, of: 1, error: null, result: null };
    const value = readyContext({ state: DEV_MACHINE, license: VALID, fixing });
    render(createElement(AppContext.Provider, { value }, createElement(Overview)));
    const sheet = screen.getByRole("dialog");
    expect(sheet.textContent).toContain("Talos Labs will run one command on this Mac.");
    expect(sheet.textContent).not.toMatch(/password/i);
    fireEvent.click(screen.getByRole("button", { name: "Turn it off" }));
    expect(value.scan.applyFix).toHaveBeenCalledWith(undefined);
  });

  it("folds the checks that could not run into one card per reason, with no button of their own; the score card's All checks link leads to the list", () => {
    const value = readyContext({ state: ALL_UNAVAILABLE, license: NONE });
    render(createElement(AppContext.Provider, { value }, createElement(Overview)));
    expect(screen.getByRole("heading", { name: "Nothing could be checked" })).toBeTruthy();
    expect(document.querySelector(".ai-card")).toBeNull();
    const report = evaluate(ALL_UNAVAILABLE, MACOS_CATALOG, { now: NOW, os: "macos" });
    const unknown = report.findings.filter((f) => f.status === "unknown");
    const isPermission = (r: string | null) => r === "needs_full_disk_access" || r === "needs_automation_permission";
    const permissions = new Set(unknown.map((f) => f.unknownReason).filter(isPermission));
    const reasons = new Set(unknown.map((f) => f.unknownReason).filter((r) => !isPermission(r)));
    const grid = screen.getByRole("heading", { name: "Couldn't check" }).closest("section")?.querySelector(".card-grid");
    const cards = Array.from(grid?.querySelectorAll(":scope > .card") ?? []);
    expect(cards.length).toBe(permissions.size + reasons.size);
    expect(cards.length).toBeLessThan(unknown.length);
    const reasonCards = cards.filter((card) => card.querySelector("h3")?.textContent !== "Full Disk Access" && card.querySelector("h3")?.textContent !== "Automation");
    expect(reasonCards.length).toBe(reasons.size);
    for (const card of reasonCards) {
      expect(card.textContent).toMatch(/Affects (\d+ checks|1 check: )/);
      expect(card.querySelector("button")).toBeNull();
    }
    expect(screen.queryByRole("button", { name: "See all checks" })).toBeNull();
    const link = screen.getByRole("button", { name: ALL_CHECKS_LINK });
    expect(link.closest(".score-card")?.getAttribute("aria-labelledby")).toBe("no-score");
    fireEvent.click(link);
    expect(value.router.navigate).toHaveBeenCalledWith({ name: "findings" });
  });

  it("draws one All checks link under the score card whatever the report holds, and no other way into the list", () => {
    for (const state of [HARDENED, DEV_MACHINE]) {
      const value = readyContext({ state, license: NONE });
      render(createElement(AppContext.Provider, { value }, createElement(Overview)));
      const links = screen.getAllByRole("button", { name: ALL_CHECKS_LINK });
      expect(links.length).toBe(1);
      const link = links[0] as HTMLButtonElement;
      expect(link.className).toContain("guided-link");
      expect(link.closest(".score-card")?.getAttribute("aria-labelledby")).toBe("score-heading");
      expect(link.compareDocumentPosition(screen.getByRole("list", { name: "Checks by status" })) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
      expect(screen.queryByRole("button", { name: "See everything" })).toBeNull();
      expect(screen.queryByRole("button", { name: "See all checks" })).toBeNull();
      fireEvent.click(link);
      expect(value.router.navigate).toHaveBeenCalledWith({ name: "findings" });
      cleanup();
    }
    render(createElement(AppContext.Provider, { value: readyContext({ state: HARDENED, license: NONE }) }, createElement(Overview)));
    expect(screen.getByRole("heading", { name: "Nothing needs fixing" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /^To fix/ })).toBeNull();
    expect(document.getElementById("set-aside")).toBeNull();
    cleanup();
    render(createElement(AppContext.Provider, { value: readyContext({ state: DEV_MACHINE, license: NONE }) }, createElement(Overview)));
    expect(screen.getByRole("heading", { name: /^To fix, \d+ items$/ }).closest("section")?.querySelector(".section-head")).toBeNull();
  });

  it("keeps a single Run check-up call to action when the last check-up failed and no report exists", () => {
    const base = fakeContextValue({ adapters: fakeAdapters(), license: NONE, gate: stubGate(false), scanState: { kind: "idle", report: null, last: null } });
    const value = { ...base, scan: { ...base.scan, scan: { kind: "failed" as const, error: "cancelled" as const, last: null } } };
    render(createElement(AppContext.Provider, { value }, createElement(Overview)));
    expect(screen.getByRole("button", { name: "Run check-up" })).toBeTruthy();
    expect(screen.queryByText(/did not finish/)).toBeNull();
  });

  it("keeps the generic reason for other permission_denied sections", () => {
    const state: SystemState = {
      ...DEV_MACHINE,
      sections: { ...DEV_MACHINE.sections, ssh: { status: "unavailable", reason: "permission_denied", detail: "read_dir: .ssh" } },
    };
    const value = readyContext({ state, license: NONE });
    render(createElement(AppContext.Provider, { value }, createElement(Overview)));
    expect(screen.queryByRole("heading", { name: "Network checks are unavailable in this build" })).toBeNull();
    expect(screen.getAllByText("Permission was denied").length).toBeGreaterThan(0);
  });
});

describe("FindingDetail", () => {
  function renderDetail(value: ReturnType<typeof readyContext>, ruleId: RuleId) {
    return render(createElement(AppContext.Provider, { value }, createElement(FindingDetail, { ruleId })));
  }

  it("explains the unsigned build and hides the fix, lock and recheck for a socket-table finding", () => {
    renderDetail(readyContext({ state: UNSIGNED_STATE, license: VALID }), "TL-MAC-019");
    expect(screen.getByText("Not available in this build")).toBeTruthy();
    expect(screen.getByText(/not signed, so macOS hides the network list/)).toBeTruthy();
    expect(screen.queryByText("Permission was denied")).toBeNull();
    expect(screen.queryByRole("heading", { name: "How to fix it" })).toBeNull();
    expect(screen.queryByRole("button", { name: "I've done this, check again" })).toBeNull();
    expect(document.querySelector(".ai-card")).toBeNull();
    expect(document.querySelector(".lock")).toBeNull();
  });

  it("treats 022 as a socket-table finding on the unsigned build, which still reads the shares", () => {
    renderDetail(readyContext({ state: UNSIGNED_BUILD, license: VALID }), "TL-MAC-022");
    expect(screen.getByText("Not available in this build")).toBeTruthy();
    expect(screen.queryByText("Permission was denied")).toBeNull();
    expect(screen.queryByRole("heading", { name: "How to fix it" })).toBeNull();
    expect(screen.getAllByText("/Users/alice/Public").length).toBeGreaterThan(0);
  });

  it("keeps the generic permission_denied label and offers a recheck for a non-network section", () => {
    const state: SystemState = {
      ...DEV_MACHINE,
      sections: { ...DEV_MACHINE.sections, ssh: { status: "unavailable", reason: "permission_denied", detail: "read_dir: .ssh" } },
    };
    renderDetail(readyContext({ state, license: VALID }), "TL-MAC-029");
    expect(screen.getByText("Permission was denied")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Check again" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Check this item again" })).toBeTruthy();
  });

  it("leads a permission unknown with the permission card, and shows neither a lock nor a fix", () => {
    renderDetail(readyContext({ state: DEV_MACHINE, license: NONE }), "TL-MAC-028");
    expect(screen.queryByRole("region", { name: LOCKED_FIX_TITLE })).toBeNull();
    expect(screen.queryByRole("heading", { name: "How to fix it" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Check again" })).toBeTruthy();
    expect(screen.queryByText("Done it?")).toBeNull();
    expect(screen.getByRole("button", { name: "Open Full Disk Access" })).toBeTruthy();
    const main = document.querySelector(".screen") as HTMLElement;
    expect(main.querySelector("header + .permission")).not.toBeNull();
    cleanup();
    renderDetail(readyContext({ state: DEV_MACHINE, license: VALID }), "TL-MAC-028");
    expect(screen.queryByRole("heading", { name: "How to fix it" })).toBeNull();
    expect(document.querySelector(".lock")).toBeNull();
    expect(screen.getByText(/Once the reason above has been dealt with/)).toBeTruthy();
    cleanup();
    renderDetail(readyContext({ state: DEV_MACHINE, license: NONE }), "TL-MAC-025");
    expect(screen.getByRole("region", { name: LOCKED_FIX_TITLE })).toBeTruthy();
    expect(screen.getAllByPlaceholderText("Paste your licence key").length).toBe(1);
    expect(screen.getByRole("heading", { name: "Done it?" })).toBeTruthy();
  });

  it("opens the pane and starts the watcher from the permission card", () => {
    const value = readyContext({ state: DEV_MACHINE, license: NONE });
    renderDetail(value, "TL-MAC-028");
    fireEvent.click(screen.getByRole("button", { name: "Open Full Disk Access" }));
    expect(value.adapters.openSettingsPane).toHaveBeenCalledWith("full_disk_access");
    expect(document.querySelector('[data-permission-state="watching"]')).not.toBeNull();
  });

  it("frames the authored explanation by status so an unknown or passed check does not read as confirmed", () => {
    renderDetail(readyContext({ state: DEV_MACHINE, license: NONE }), "TL-MAC-028");
    expect(screen.getByText(/This check could not run\. The text below says what it looks for\./)).toBeTruthy();
    cleanup();
    renderDetail(readyContext({ state: DEV_MACHINE, license: NONE }), "TL-MAC-004");
    expect(screen.getByText("Passed")).toBeTruthy();
    expect(screen.getByText(/This check passed\./)).toBeTruthy();
    cleanup();
    renderDetail(readyContext({ state: DEV_MACHINE, license: NONE }), "TL-MAC-002");
    expect(screen.queryByText(/This check could not run/)).toBeNull();
    expect(screen.queryByText(/This check passed/)).toBeNull();
  });

  it("leads an in-app fix card with its action", () => {
    const value = readyContext({ state: DEV_MACHINE, license: VALID });
    renderDetail(value, "TL-MAC-032");
    const card = screen.getByRole("heading", { name: "How to fix it" }).closest("section") as HTMLElement;
    const action = card.querySelector(".fix-action-row button") as HTMLButtonElement;
    expect(action.textContent).toContain("Turn it off");
    expect(action.textContent).not.toContain("…");
    expect(card.textContent).not.toMatch(/password/i);
    fireEvent.click(action);
    expect(value.scan.previewFix).toHaveBeenCalledWith("TL-MAC-032", { kind: "none" });
  });

  it("leads the firewall's card with the pane and watches the firewall; no apply button", () => {
    const value = readyContext({ state: DEV_MACHINE, license: VALID });
    renderDetail(value, "TL-MAC-002");
    const card = screen.getByRole("heading", { name: "How to fix it" }).closest("section") as HTMLElement;
    const buttons = Array.from(card.querySelectorAll(".fix-action-row button")).map((b) => b.textContent?.trim());
    expect(buttons).toEqual(["Open System Settings"]);
    fireEvent.click(within(card).getByRole("button", { name: /Open System Settings/ }));
    expect(value.adapters.openSettingsPane).toHaveBeenCalledWith("firewall");
    expect(value.scan.startWatch).toHaveBeenCalledWith("TL-MAC-002");
    expect(value.scan.previewFix).not.toHaveBeenCalled();
  });

  it("shows the watching strip and then the passed strip with the time", () => {
    const watching: WatchingState = { ruleId: "TL-MAC-002", sections: ["firewall"], everyMs: 3000, startedAt: NOW, lastPollAt: null, passedAt: null };
    const { rerender } = renderDetail(readyContext({ state: DEV_MACHINE, license: VALID, watching }), "TL-MAC-002");
    expect(screen.getByText(/Watching for the change/)).toBeTruthy();
    const passed = readyContext({ state: DEV_MACHINE, license: VALID, watching: { ...watching, passedAt: NOW } });
    rerender(createElement(AppContext.Provider, { value: passed }, createElement(FindingDetail, { ruleId: "TL-MAC-002" })));
    const strip = document.querySelector(".status-strip-passed") as HTMLElement;
    expect(strip.textContent).toMatch(/Now passes, checked at \d{2}:\d{2}/);
    expect(document.activeElement).toBe(strip);
  });

  it("keeps the passed strip once the watched rule has left the report", () => {
    const fixed: SystemState = { ...DEV_MACHINE, sections: { ...DEV_MACHINE.sections, firewall: HARDENED.sections.firewall } };
    const watching: WatchingState = { ruleId: "TL-MAC-002", sections: ["firewall"], everyMs: 3000, startedAt: NOW, lastPollAt: NOW, passedAt: NOW };
    renderDetail(readyContext({ state: fixed, license: VALID, watching }), "TL-MAC-002");
    expect(screen.queryByRole("heading", { name: "How to fix it" })).toBeNull();
    const strip = document.querySelector(".status-strip-passed") as HTMLElement;
    expect(strip.textContent).toMatch(/Now passes, checked at \d{2}:\d{2}/);
    expect(document.activeElement).toBe(strip);
  });

  it("reports the result of a recheck even when the status did not change", () => {
    const lastRecheck: LastRecheck = { key: "firewall", at: NOW };
    renderDetail(readyContext({ state: DEV_MACHINE, license: VALID, lastRecheck }), "TL-MAC-002");
    expect(screen.getByText(/^Checked again at \d{2}:\d{2}\. Still needs fixing\.$/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "I've done this, check again" })).toBeTruthy();
  });

  it("keeps focus on the recheck button while it runs, then reads the result when the button goes away", () => {
    const value = readyContext({ state: DEV_MACHINE, license: VALID });
    const { rerender } = renderDetail(value, "TL-MAC-002");
    const button = screen.getByRole("button", { name: "I've done this, check again" });
    button.focus();
    fireEvent.click(button);
    expect(value.scan.recheck).toHaveBeenCalledWith(["firewall"]);
    const report = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" });
    const rechecking = { ...value, scan: { ...value.scan, scan: { kind: "rechecking" as const, report, state: DEV_MACHINE, key: "firewall" as const, explain: { kind: "off" as const }, watching: null, brief: EMPTY_BRIEF } } };
    rerender(createElement(AppContext.Provider, { value: rechecking }, createElement(FindingDetail, { ruleId: "TL-MAC-002" })));
    const busy = screen.getByRole("button", { name: "Checking again" });
    expect(busy.getAttribute("aria-disabled")).toBe("true");
    expect(busy.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(busy);
    fireEvent.click(busy);
    expect(value.scan.recheck).toHaveBeenCalledTimes(1);
    const fixed: SystemState = { ...DEV_MACHINE, sections: { ...DEV_MACHINE.sections, firewall: HARDENED.sections.firewall } };
    const done = readyContext({ state: fixed, license: VALID, lastRecheck: { key: "firewall", at: NOW } });
    rerender(createElement(AppContext.Provider, { value: done }, createElement(FindingDetail, { ruleId: "TL-MAC-002" })));
    expect(screen.getByRole("heading", { name: "Checked again" })).toBeTruthy();
    const status = document.querySelector(".recheck-result") as HTMLElement;
    expect(status.textContent).toMatch(/Now passes\.$/);
    expect(document.activeElement).toBe(status);
  });

  it("renders enum evidence in plain words", () => {
    renderDetail(readyContext({ state: DEV_MACHINE, license: VALID }), "TL-MAC-026");
    expect(screen.getByText("Time Machine")).toBeTruthy();
    expect(screen.queryByText("time machine")).toBeNull();
    cleanup();
    renderDetail(readyContext({ state: DEV_MACHINE, license: NONE }), "TL-MAC-007");
    expect(screen.getByText("Not set (macOS default)")).toBeTruthy();
    expect(screen.queryByText("unset")).toBeNull();
    expect(screen.queryByText("true")).toBeNull();
  });

  it("streams the explanation field by field with a caret and a Stop button, then moves focus to it", () => {
    const from = { byRule: {}, order: null, priority: null };
    const running: ExplainState = { kind: "running", target: "TL-MAC-001", partial: { whyItMattersForYou: "Your disk holds" }, from };
    const value = readyContext({ state: DEV_MACHINE, license: VALID, explain: running });
    const { rerender } = renderDetail(value, "TL-MAC-001");
    expect(screen.getByText("Your disk holds")).toBeTruthy();
    expect(document.querySelector(".caret")).not.toBeNull();
    expect(screen.getByText("Writing")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(value.scan.stopExplain).toHaveBeenCalled();
    const explanation: Explanation = { ruleId: "TL-MAC-001", whyItMattersForYou: "Why for you.", whatCouldHappen: "What.", urgency: "today" };
    const ready: ExplainState = { kind: "ready", byRule: { "TL-MAC-001": explanation }, order: null, priority: null };
    rerender(createElement(AppContext.Provider, { value: readyContext({ state: DEV_MACHINE, license: VALID, explain: ready }) }, createElement(FindingDetail, { ruleId: "TL-MAC-001" })));
    expect(screen.getByText("Why for you.")).toBeTruthy();
    expect(screen.getByText("Today")).toBeTruthy();
    expect(screen.queryByText(/Not verified/)).toBeNull();
    expect(document.querySelector(".caret")).toBeNull();
    expect(document.activeElement).toBe(document.querySelector(".ai-card-host"));
  });

  it("keeps an explanation on screen while its section is read again", () => {
    const explanation: Explanation = { ruleId: "TL-MAC-001", whyItMattersForYou: "Why for you.", whatCouldHappen: "What.", urgency: "today" };
    const explain: ExplainState = { kind: "ready", byRule: { "TL-MAC-001": explanation }, order: null, priority: null };
    const value = readyContext({ state: DEV_MACHINE, license: VALID, explain });
    const report = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" });
    const rechecking = { ...value, scan: { ...value.scan, scan: { kind: "rechecking" as const, report, state: DEV_MACHINE, key: "ssh" as const, explain, watching: null, brief: EMPTY_BRIEF } } };
    renderDetail(rechecking, "TL-MAC-001");
    expect(screen.getByText("Why for you.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Explain this for me" })).toBeNull();
  });

  it("does not steal focus when a finding opens with an explanation already cached", () => {
    const explanation: Explanation = { ruleId: "TL-MAC-001", whyItMattersForYou: "Why for you.", whatCouldHappen: "What.", urgency: "today" };
    const ready: ExplainState = { kind: "ready", byRule: { "TL-MAC-001": explanation }, order: null, priority: null };
    renderDetail(readyContext({ state: DEV_MACHINE, license: VALID, explain: ready }), "TL-MAC-001");
    expect(document.activeElement).toBe(document.body);
  });

  it("opens the AI card ready with a cached explanation and no button, settled or while another rule is written, and asks nothing on mount", () => {
    const explanation: Explanation = { ruleId: "TL-MAC-001", whyItMattersForYou: "Why for you.", whatCouldHappen: "What could happen.", urgency: "today" };
    const cache = { byRule: { "TL-MAC-001": explanation }, order: null, priority: null };
    const states: ExplainState[] = [
      { kind: "ready", ...cache },
      { kind: "running", target: "TL-MAC-002", partial: { whyItMattersForYou: "The firewall" }, from: cache },
    ];
    for (const explain of states) {
      const value = readyContext({ state: DEV_MACHINE, license: VALID, explain });
      renderDetail(value, "TL-MAC-001");
      expect(document.querySelector(".ai-card")?.getAttribute("data-ai-state")).toBe("ready");
      expect(screen.getByText("Why for you.")).toBeTruthy();
      expect(screen.getByText("What could happen.")).toBeTruthy();
      expect(screen.queryByText("The firewall")).toBeNull();
      expect(screen.queryByRole("button", { name: "Explain this for me" })).toBeNull();
      expect(value.scan.explain).not.toHaveBeenCalled();
      expect(value.scan.prioritise).not.toHaveBeenCalled();
      cleanup();
    }
    // The availability states still come before the cache.
    renderDetail(readyContext({ state: DEV_MACHINE, license: VALID, ai: "model_not_ready", explain: { kind: "ready", ...cache } }), "TL-MAC-001");
    expect(document.querySelector(".ai-card")?.getAttribute("data-ai-state")).toBe("model_not_ready");
  });

  it("keeps Explain this for me when the cache holds nothing for this rule, and asks nothing until it is pressed", () => {
    const other: Explanation = { ruleId: "TL-MAC-002", whyItMattersForYou: "The firewall reason.", whatCouldHappen: "What.", urgency: "this_week" };
    const states: ExplainState[] = [
      { kind: "off" },
      { kind: "ready", byRule: { "TL-MAC-002": other }, order: null, priority: null },
      { kind: "running", target: "TL-MAC-002", partial: null, from: { byRule: {}, order: null, priority: null } },
    ];
    for (const explain of states) {
      const value = readyContext({ state: DEV_MACHINE, license: VALID, explain });
      renderDetail(value, "TL-MAC-001");
      expect(document.querySelector(".ai-card")?.getAttribute("data-ai-state")).toBe("available_idle");
      expect(screen.queryByText("The firewall reason.")).toBeNull();
      expect(value.scan.explain).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Explain this for me" }));
      expect(value.scan.explain).toHaveBeenCalledWith("TL-MAC-001");
      cleanup();
    }
  });

  it("marks an explainer failure as an alert with Try again", () => {
    const explain: ExplainState = { kind: "failed", reason: "timeout", target: "TL-MAC-002", byRule: {}, order: null, priority: null };
    const value = readyContext({ state: DEV_MACHINE, license: VALID, explain });
    renderDetail(value, "TL-MAC-002");
    expect(screen.getByRole("alert").textContent).toMatch(/took too long/);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(value.scan.explain).toHaveBeenCalledWith("TL-MAC-002");
  });

  it("heads the page with the problem, the badge and one category line, and says the status only when it is not a failure", () => {
    renderDetail(readyContext({ state: DEV_MACHINE, license: VALID }), "TL-MAC-002");
    expect(screen.getByRole("heading", { level: 1, name: "The firewall is off" })).toBeTruthy();
    expect(screen.getByText("Network · CIS 2.2.1")).toBeTruthy();
    expect(screen.queryByText(/What we check/)).toBeNull();
    expect(document.querySelector(".detail-meta .status")).toBeNull();
    expect(document.querySelectorAll(".button-primary").length).toBe(1);
    cleanup();
    renderDetail(readyContext({ state: DEV_MACHINE, license: NONE }), "TL-MAC-028");
    expect(document.querySelector(".detail-meta .status")?.textContent).toBe("Couldn't check");
  });

  it("shows the command block without Developer mode, unfolded under a pane route", () => {
    renderDetail(readyContext({ state: DEV_MACHINE, license: VALID }), "TL-MAC-002");
    expect(document.querySelector("details.fix-manual")).toBeNull();
    const block = document.querySelector(".fix-commands figure.code-block") as HTMLElement;
    expect(block).not.toBeNull();
    expect(block.querySelector("pre > code.code-line")?.textContent).toBe("sudo /usr/libexec/ApplicationFirewall/socketfilterfw --setglobalstate on");
    expect(screen.getByRole("button", { name: "Copy command 1" })).toBeTruthy();
    expect(screen.getByText("Switch Firewall on.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("Turn on Developer mode");
  });

  it("explains every item the free version shows, none it hides, and never when the AI is not connected", () => {
    const value = readyContext({ state: DEV_MACHINE, license: NONE });
    const failing = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" }).findings.filter((f) => f.status === "fail");
    const shown = failing.find((f) => !value.gate.hidden.includes(f.ruleId))?.ruleId as RuleId;
    const hidden = failing.find((f) => value.gate.hidden.includes(f.ruleId))?.ruleId as RuleId;
    expect(shown).toBeTruthy();
    expect(hidden).toBeTruthy();
    renderDetail(value, shown);
    expect(document.querySelector(".ai-card")?.getAttribute("data-ai-state")).toBe("available_idle");
    cleanup();
    // A hidden item's page is the lock card alone: no AI card, one licence field.
    renderDetail(value, hidden);
    expect(document.querySelector(".ai-card")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: HIDDEN_FINDING_TITLE })).toBeTruthy();
    expect(screen.queryByText(LOCKED_FIX_BODY)).toBeNull();
    expect(document.querySelectorAll("input[placeholder='Paste your licence key']").length).toBe(1);
    cleanup();
    // Connecting is in the full version; unlicensed, a stored Claude reads as On this Mac and asks for no sign-in.
    renderDetail(readyContext({ state: DEV_MACHINE, license: VALID, provider: "claude_plan", ai: "not_connected" }), shown);
    expect(document.querySelector(".ai-card")?.getAttribute("data-ai-state")).toBe("not_connected");
    expect(screen.getByRole("button", { name: AI_ACTIONS.connect })).toBeTruthy();
    cleanup();
    render(createElement(StatefulProvider, { value: readyContext({ state: DEV_MACHINE, license: NONE, provider: "claude_plan", ai: null }) }, createElement(FindingDetail, { ruleId: shown })));
    expect(document.querySelector(".ai-card .ai-card-head p")?.textContent).toBe(providerLines("apple").probing);
    expect(screen.queryByRole("button", { name: AI_ACTIONS.connect })).toBeNull();
  });

  it("hides the AI card when AI is off and shows the model-not-ready state without a lock", () => {
    renderDetail(readyContext({ state: DEV_MACHINE, license: NONE, aiEnabled: false }), "TL-MAC-001");
    expect(document.querySelector(".ai-card")).toBeNull();
    cleanup();
    renderDetail(readyContext({ state: DEV_MACHINE, license: NONE, ai: "model_not_ready" }), "TL-MAC-001");
    expect(screen.getByText(AI_UNAVAILABLE_COPY.model_not_ready)).toBeTruthy();
  });

  it("says when a rechecked item now passes", () => {
    const lastRecheck: LastRecheck = { key: "platformIntegrity", at: NOW };
    renderDetail(readyContext({ state: DEV_MACHINE, license: VALID, lastRecheck }), "TL-MAC-004");
    expect(screen.getByRole("heading", { name: "Checked again" })).toBeTruthy();
    expect((document.querySelector(".recheck-result") as HTMLElement).textContent).toMatch(/Now passes\.$/);
  });

  it("shows an explainer failure only on the finding that asked, and keeps earlier explanations", () => {
    const explanation: Explanation = { ruleId: "TL-MAC-001", whyItMattersForYou: "Why for you.", whatCouldHappen: "What.", urgency: "today" };
    const explain: ExplainState = { kind: "failed", reason: "timeout", target: "TL-MAC-002", byRule: { "TL-MAC-001": explanation }, order: null, priority: null };
    renderDetail(readyContext({ state: DEV_MACHINE, license: VALID, explain }), "TL-MAC-001");
    expect(screen.getByText("Why for you.")).toBeTruthy();
    expect(screen.queryByText(/took too long/)).toBeNull();
    cleanup();
    renderDetail(readyContext({ state: DEV_MACHINE, license: VALID, explain }), "TL-MAC-002");
    expect(screen.getByText(/took too long/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("renders the fix sheet states: user-level confirm, running, done, and an error with its actions", () => {
    const plan: FixPlan = fakePlan({ ruleId: "TL-MAC-032", recheck: ["remoteAccess"], lines: [{ text: "defaults write x", privilege: "user" }] });
    const confirm: SingleFixingState = { kind: "single", plan, phase: "confirm", step: 0, of: 1, error: null, result: null };
    const { rerender } = renderDetail(readyContext({ state: DEV_MACHINE, license: VALID, fixing: confirm }), "TL-MAC-032");
    expect(screen.getByRole("dialog").textContent).not.toMatch(/password/i);
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Turn it off" })).toBeTruthy();
    const show = (fixing: FixingState) =>
      rerender(createElement(AppContext.Provider, { value: readyContext({ state: DEV_MACHINE, license: VALID, fixing }) }, createElement(FindingDetail, { ruleId: "TL-MAC-032" })));
    show({ ...confirm, phase: "running", step: 1, of: 1 });
    expect(screen.getByText("Running (1 of 1)")).toBeTruthy();
    show({ ...confirm, phase: "rechecking" });
    expect(screen.getByText("Checking the result")).toBeTruthy();
    show({ ...confirm, phase: "done", result: "pass" });
    expect(screen.getByText(/^Done\. [^+]*\.$/)).toBeTruthy();
    expect(screen.getByRole("dialog").textContent).not.toMatch(/points/);
    show({ ...confirm, phase: "done", result: "still_failing" });
    expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
    show({ ...confirm, phase: "failed", error: "cancelled", step: 1 });
    expect(screen.getByRole("alert").textContent).toBe("The fix was stopped. Nothing further was run.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    const actionNames = () => Array.from(document.querySelectorAll(".sheet-actions button")).map((b) => b.textContent);
    expect(actionNames()).toEqual(["Try again", "Close"]);
    show({ ...confirm, phase: "failed", error: "precondition_changed", step: 0 });
    expect(actionNames()).toEqual(["Rescan"]);
  });
});

describe("Findings suggested order", () => {
  it("lets any user with the AI on ask for an AI order from the Findings screen", () => {
    const value = readyContext({ state: DEV_MACHINE, license: VALID });
    render(createElement(AppContext.Provider, { value }, createElement(Findings)));
    expect(screen.getByRole("heading", { name: "Suggested order" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Suggest an order" }));
    expect(value.scan.prioritise).toHaveBeenCalledTimes(1);
  });

  it("shows the aside for an unlicensed user too, and shows a prioritise failure inline", () => {
    const unlicensed = readyContext({ state: DEV_MACHINE, license: NONE });
    render(createElement(AppContext.Provider, { value: unlicensed }, createElement(Findings)));
    expect(screen.getByRole("heading", { name: "Suggested order" })).toBeTruthy();
    expect(document.querySelector(".findings-layout.with-aside")).not.toBeNull();
    expect(screen.queryByPlaceholderText("Paste your licence key")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Suggest an order" }));
    expect(unlicensed.scan.prioritise).toHaveBeenCalledTimes(1);
    cleanup();
    const off = readyContext({ state: DEV_MACHINE, license: NONE, aiEnabled: false });
    render(createElement(AppContext.Provider, { value: off }, createElement(Findings)));
    expect(screen.queryByRole("heading", { name: "Suggested order" })).toBeNull();
    expect(document.querySelector(".findings-layout.with-aside")).toBeNull();
    cleanup();
    const failed = readyContext({
      state: DEV_MACHINE,
      license: VALID,
      explain: { kind: "failed", reason: "network", target: "prioritise", byRule: {}, order: null, priority: null },
    });
    render(createElement(AppContext.Provider, { value: failed }, createElement(Findings)));
    expect(screen.getByRole("alert").textContent).toMatch(/Could not reach the AI provider/);
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("shows Thinking about the order with Stop while it runs, then moves focus to the order", () => {
    const from = { byRule: {}, order: null, priority: null };
    const running = readyContext({ state: DEV_MACHINE, license: VALID, explain: { kind: "running", target: "prioritise", partial: null, from } });
    const { rerender } = render(createElement(AppContext.Provider, { value: running }, createElement(Findings)));
    expect(screen.getByText("Thinking about the order")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(running.scan.stopExplain).toHaveBeenCalled();
    expect(running.scan.prioritise).not.toHaveBeenCalled();
    const priority = { order: ["TL-MAC-002", "TL-MAC-001"] as RuleId[], reasons: [], startWith: ["TL-MAC-002"] as RuleId[] };
    const ready = readyContext({ state: DEV_MACHINE, license: VALID, explain: { kind: "ready", byRule: {}, order: ["TL-MAC-002", "TL-MAC-001"], priority } });
    rerender(createElement(AppContext.Provider, { value: ready }, createElement(Findings)));
    expect(screen.getByText("Start with")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Suggested order" }));
  });

  it("hides the aside when AI is switched off", () => {
    const value = readyContext({ state: DEV_MACHINE, license: VALID, aiEnabled: false });
    render(createElement(AppContext.Provider, { value }, createElement(Findings)));
    expect(screen.queryByRole("heading", { name: "Suggested order" })).toBeNull();
  });
});

describe("Settings", () => {
  const caps: Capabilities = { fullDiskAccess: false, automation: "not_determined", bundled: true };
  /** Each offered set, the paid line and the billing line under it. */
  const OFFERED_SETS: readonly (readonly [ConnectOffered, string, string | null])[] = [
    [{ chatgpt: true, claude_plan: true, apple: true }, PAID_LINE, "ChatGPT or Claude use is billed to your own plan."],
    [{ chatgpt: true, claude_plan: false, apple: true }, PAID_LINE, "ChatGPT use is billed to your own plan."],
    [{ chatgpt: false, claude_plan: true, apple: false }, PAID_LINE, "Claude use is billed to your own plan."],
    [{ chatgpt: false, claude_plan: false, apple: true }, PAID_LINE_NO_AI, null],
  ];
  function settingsProps(overrides: Partial<SettingsProps> = {}): SettingsProps {
    return { aiAvailability: "available", onAiAction: vi.fn(), capabilities: caps, onPermission: vi.fn(), onBuy: vi.fn(), onChangeAi: vi.fn(), onDisconnect: vi.fn(async () => true), ...overrides };
  }
  function dev(provider: ExplainerProvider, explainer: Partial<AppSettings["explainer"]> = {}): AppSettings {
    return { ...DEFAULT_SETTINGS, onboarded: true, developer: { ...DEFAULT_SETTINGS.developer, enabled: true }, explainer: { ...DEFAULT_SETTINGS.explainer, provider, ...explainer } };
  }
  function mount(props: Partial<SettingsProps> = {}, input: { settings?: AppSettings; license?: LicenseState; adapters?: Adapters; stateful?: boolean; offered?: ConnectOffered; aiControls?: boolean; connect?: Partial<AiConnectController> } = {}) {
    const adapters = input.adapters ?? fakeAdapters();
    const license = input.license ?? NONE;
    const value = fakeContextValue({ adapters, license, gate: stubGate(license.status === "valid"), catalog, settings: input.settings, scanState: { kind: "idle", report: null, last: null } });
    const full = settingsProps(props);
    const content = createElement(Fragment, null,
      input.aiControls ? createElement(YourAiSection, { aiAvailability: full.aiAvailability, onAiAction: full.onAiAction, onChangeAi: full.onChangeAi ?? vi.fn(), onDisconnect: full.onDisconnect ?? vi.fn(async () => true), canChange: full.canChangeAi }, createElement(AboutYouDisclosure)) : null,
      createElement(Settings, full));
    const tree = createElement(input.stateful ? StatefulProvider : AppContext.Provider, { value }, content);
    render(input.offered === undefined && input.connect === undefined ? tree : createElement(AiConnectContext.Provider, { value: fakeConnectController({ ...(input.offered === undefined ? {} : { offered: input.offered }), ...input.connect }) }, tree));
    if (input.settings?.developer.enabled) { const details=document.getElementById("advanced-settings") as HTMLDetailsElement; details.open=true; fireEvent(details,new Event("toggle")); }
    return { value, adapters, props: full };
  }
  function mountAi(props: Partial<SettingsProps> = {}, input: NonNullable<Parameters<typeof mount>[1]> = {}) {
    return mount(props, { ...input, aiControls: true });
  }
  /** Unlicensed with `provider` stored: StatefulProvider derives the explainer in use, as App does. */
  function free(provider: ExplainerProvider, explainer: Partial<AppSettings["explainer"]> = {}): AppSettings {
    return { ...dev(provider, explainer), developer: { ...DEFAULT_SETTINGS.developer, enabled: provider === "claude" || provider === "ollama" } };
  }

  it("keeps everyday settings first and places local AI and developer tools inside collapsed Advanced settings", () => {
    mount({}, { license: VALID });
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(["Your security workspace", "Licence", PRIVACY_SETTINGS.title, "About", "Advanced"]);
    const advanced = document.getElementById("advanced-settings") as HTMLDetailsElement;
    expect(advanced.open).toBe(false);
    expect(document.getElementById("local-model")).toBeNull();
    expect(document.getElementById("developer-heading")).toBeNull();
    advanced.open=true; fireEvent(advanced,new Event("toggle"));
    expect(document.getElementById("local-model")?.closest("#advanced-settings")).toBe(advanced);
    for (const id of ["checkup-heading", "permissions-heading", "profile-heading", "chosen-heading"]) expect(document.getElementById(id), id).toBeNull();
    expect(screen.queryByRole("switch", { name: /check-up|guided|chat/i })).toBeNull();
  });

  it("unlicensed Settings has no Watch section and no switch labelled WATCH_SETTINGS.enabled", () => {
    mount();
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(["Your security workspace", "Licence", PRIVACY_SETTINGS.title, "About", "Advanced"]);
    expect(document.getElementById("watch-heading")).toBeNull();
    expect(screen.queryByRole("switch", { name: WATCH_SETTINGS.enabled })).toBeNull();
    expect(screen.getByText(FREE_LINE)).toBeTruthy();
    expect(screen.getByText(PAID_LINE)).toBeTruthy();
    expect(screen.getByPlaceholderText("Paste your licence key")).toBeTruthy();
  });

  it("opens the Advanced and local model disclosures when the local-model route is requested", async () => {
    const base=fakeContextValue({adapters:fakeAdapters(),license:VALID,gate:stubGate(true),scanState:{kind:"idle",last:null}});
    const value={...base,router:{...base.router,route:{name:"settings" as const,section:"local-model" as const}}};
    render(createElement(AppContext.Provider,{value},createElement(Settings,settingsProps())));
    await waitFor(()=>expect((document.getElementById("advanced-settings") as HTMLDetailsElement).open).toBe(true));
    await waitFor(()=>expect((document.getElementById("local-model") as HTMLDetailsElement).open).toBe(true));
  });

  it("the licence lines read under 1.6 syllables per word and carry no banned word", () => {
    const banned = /\b(finding|findings|severity|CIS|rule|rules|policy|configuration|SSH|launchd|plist|daemon|sudo|Terminal|TCC|stealth|sysadminctl|command|points)\b/i;
    const billed = OFFERED_SETS.map(([offered]) => paidLines(offered).billed).filter((line): line is string => line !== null);
    expect(billed.length).toBe(3);
    for (const line of [FREE_LINE, PAID_LINE, PAID_LINE_NO_AI, ...billed]) {
      expect(syllablesPerWord(line), line).toBeLessThanOrEqual(1.6);
      expect(line).not.toMatch(banned);
      expect(line).not.toMatch(/every fix|\bmost\b/i);
    }
    expect(FREE_LINE).toBe("Free: the check-up, how to fix urgent things yourself, and AI on this Mac");
    expect(PAID_LINE).toBe("A licence lets me fix things for you. It adds Check again, the menu bar watch and answers from your own AI plan.");
    expect(PAID_LINE_NO_AI).toBe("A licence lets me fix things for you. It adds Check again and the menu bar watch.");
  });

  it("sells AI answers and names who bills them only for the providers this build offers (DESIGN-TIERS 1.6)", () => {
    for (const [offered, paid, billed] of OFFERED_SETS) {
      const key = JSON.stringify(offered);
      mount({}, { offered });
      const row = document.querySelector("section[aria-labelledby='licence-heading'] .setting-text") as HTMLElement;
      expect(Array.from(row.children).map((n) => `${n.tagName} ${n.textContent}`), key).toEqual([`STRONG ${FREE_LINE}`, `SMALL ${paid}`, `SMALL ${MOVED_ASIDE.paid}`, ...(billed === null ? [] : [`SMALL ${billed}`])]);
      expect(paidLines(offered), key).toEqual({ paid, billed });
      cleanup();
    }
    // Not asked yet, as with the AI switch off: the release build's line, with no names.
    mount();
    expect(screen.getByText(PAID_LINE)).toBeTruthy();
    expect(screen.queryByText(/billed to your own plan/)).toBeNull();
    cleanup();
    mount({}, { license: VALID, offered: OFFERED_SETS[0]![0] });
    expect(screen.queryByText(PAID_LINE)).toBeNull();
    expect(screen.queryByText(/billed to your own plan/)).toBeNull();
  });

  it("activating a licence keeps operational controls in the workspace", async () => {
    const adapters = fakeAdapters();
    adapters.license.install = vi.fn(async (key: string): Promise<LicenseState> => (key === "TL1.GOOD" ? VALID : { status: "invalid", reason: "signature" }));
    mount({}, { adapters, stateful: true });
    expect(document.getElementById("watch-heading")).toBeNull();
    const input = screen.getByLabelText("Licence key") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "TL1.GOOD" } });
    fireEvent.click(screen.getByRole("button", { name: "Activate" }));
    await waitFor(() => expect(screen.queryByLabelText("Licence key")).toBeNull());
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings.slice(0, 2)).toEqual(["Your security workspace", "Licence"]);
    expect(screen.queryByRole("switch", { name: WATCH_SETTINGS.enabled })).toBeNull();
    expect(screen.getByRole("button", { name: "Open workspace" })).toBeTruthy();
    expect(screen.queryByLabelText("Licence key")).toBeNull();
  });

  it("drives the Your AI pill from the availability prop, the Apple button from onAiAction, and the switch from the settings", () => {
    const { value, props } = mountAi({ aiAvailability: "apple_intelligence_not_enabled" });
    const toggle = screen.getByRole("switch", { name: YOUR_AI.switch }) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    const row = document.querySelector(".your-ai-row") as HTMLElement;
    expect(row.querySelector(".your-ai-name")?.textContent).toBe(PROVIDER_NAMES.apple);
    expect(row.querySelector(".your-ai-pill")?.textContent).toBe("Needs Apple Intelligence");
    fireEvent.click(screen.getByRole("button", { name: "Open Apple Intelligence settings" }));
    expect(props.onAiAction).toHaveBeenCalledWith("apple_intelligence_not_enabled");
    fireEvent.click(screen.getByRole("button", { name: YOUR_AI.change }));
    expect(props.onChangeAi).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: YOUR_AI.disconnect })).toBeNull();
    const sentence = screen.getByText(YOUR_AI.sentence);
    expect(sentence.tagName).toBe("P");
    expect(sentence.closest(".settings-group")).toBe(row.closest(".settings-group"));
    fireEvent.click(toggle);
    expect(value.updateExplainer).toHaveBeenCalledWith({ aiEnabled: false });
    expect(value.updateSettings).not.toHaveBeenCalled();
    cleanup();
    mountAi({ aiAvailability: "available" });
    const ready = document.querySelector(".your-ai-pill") as HTMLElement;
    expect(ready.textContent).toBe("Ready");
    expect(ready.classList.contains("pill-accent")).toBe(true);
    cleanup();
    mountAi({ aiAvailability: "device_not_eligible" });
    expect(screen.getByText("This Mac can't run it")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Try again|Open Apple/ })).toBeNull();
    cleanup();
    mountAi({ aiAvailability: null });
    expect(document.querySelector(".your-ai-pill")?.textContent).toBe("Checking");
    cleanup();
    mountAi({ aiAvailability: "off" }, { settings: { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, aiEnabled: false } } });
    expect(screen.queryByText("Off")).toBeNull();
    expect(document.querySelector(".your-ai-pill")).toBeNull();
    expect((screen.getByRole("switch", { name: YOUR_AI.switch }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole("button", { name: YOUR_AI.change })).toBeTruthy();
    expect(screen.queryByRole("button", { name: YOUR_AI.disconnect })).toBeNull();
    cleanup();
    // The Connect screen would have no row: Change is hidden and the honest line stays.
    mountAi({ aiAvailability: "device_not_eligible", canChangeAi: false });
    expect(screen.queryByRole("button", { name: YOUR_AI.change })).toBeNull();
    expect(screen.getByText("This Mac can't run it")).toBeTruthy();
    cleanup();
    // With the switch off nothing probes, so a ChatGPT or Claude sign-in can still be removed from this Mac.
    for (const provider of ["chatgpt", "claude_plan"] as const) {
      const onDisconnect = vi.fn(async () => true);
      mountAi({ aiAvailability: "off", onDisconnect }, { settings: { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, aiEnabled: false, provider } } });
      expect(document.querySelector(".your-ai-pill")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: YOUR_AI.disconnect }));
      expect(onDisconnect).toHaveBeenCalledTimes(1);
      cleanup();
    }
  });

  it("names the model and address of the person's own server and offers Disconnect for it, with no licence", async () => {
    const onDisconnect = vi.fn(async () => true);
    const stored = { configured: true, baseUrl: "http://192.168.1.20:1234/v1", model: "qwen3.6", hasKey: false };
    const own: AppSettings = { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "local_server" } };
    mountAi({ aiAvailability: "available", onDisconnect }, { settings: own, connect: { localServerStatus: vi.fn(async () => stored) } });
    expect(await screen.findByText("qwen3.6 at http://192.168.1.20:1234/v1")).toBeTruthy();
    expect(screen.getAllByText("Your own model").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: YOUR_AI.disconnect }));
    await waitFor(() => expect(onDisconnect).toHaveBeenCalledTimes(1));
    cleanup();
    // Nothing stored: no line and nothing to disconnect.
    mountAi({ aiAvailability: "not_connected" }, { settings: own, connect: { localServerStatus: vi.fn(async () => ({ configured: false, hasKey: false })) } });
    await waitFor(() => expect(screen.queryByText(/ at http/)).toBeNull());
    expect(screen.queryByRole("button", { name: YOUR_AI.disconnect })).toBeNull();
  });

  it("words the pill for every ChatGPT state and offers Disconnect only while a sign-in exists", async () => {
    // Licensed: the probe is ChatGPT's only while a licence makes it the provider in use.
    const chatgpt: AppSettings = { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" } };
    const states: AiAvailability[] = ["available", "not_connected", "connecting", "needs_sign_in", "limit_reached", "plan_not_eligible", "provider_unavailable", "not_offered"];
    const disconnectable = ["available", "needs_sign_in", "limit_reached", "plan_not_eligible", "provider_unavailable"];
    for (const state of states) {
      mountAi({ aiAvailability: state }, { settings: chatgpt, license: VALID });
      const pill = document.querySelector(".your-ai-pill") as HTMLElement;
      expect(pill.textContent, state).toBe(aiPillWord("chatgpt", state));
      expect(pill.classList.contains("pill-accent"), state).toBe(state === "available");
      expect(document.querySelector(".your-ai-name")?.textContent).toBe("ChatGPT");
      expect(screen.queryByRole("button", { name: YOUR_AI.disconnect }) !== null, state).toBe(disconnectable.includes(state));
      expect(screen.queryByRole("button", { name: /Try again|Open Apple/ }), state).toBeNull();
      cleanup();
    }
    expect(aiPillWord("chatgpt", "available")).toBe("Connected");
    expect(aiPillWord("claude_plan", "not_offered")).toBe("Not available yet");
    let release: () => void = () => undefined;
    const onDisconnect = vi.fn(() => new Promise<boolean>((resolve) => (release = () => resolve(true))));
    mountAi({ aiAvailability: "available", onDisconnect }, { settings: chatgpt, license: VALID });
    const disconnect = screen.getByRole("button", { name: YOUR_AI.disconnect }) as HTMLButtonElement;
    disconnect.focus();
    fireEvent.click(disconnect);
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(disconnect.getAttribute("aria-busy")).toBe("true"));
    expect(disconnect.disabled).toBe(false);
    release();
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector(".your-ai-row .setting-text")));
  });

  it("a refused Disconnect keeps the pill and the button and says the sign-in could not be cleared", async () => {
    const claude: AppSettings = { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "claude_plan" } };
    const onDisconnect = vi.fn(async () => false);
    mountAi({ aiAvailability: "available", onDisconnect }, { settings: claude, license: VALID });
    expect(screen.queryByRole("alert")).toBeNull();
    const disconnect = screen.getByRole("button", { name: YOUR_AI.disconnect }) as HTMLButtonElement;
    disconnect.focus();
    fireEvent.click(disconnect);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(YOUR_AI.disconnectFailed));
    expect((document.querySelector(".your-ai-pill") as HTMLElement).textContent).toBe("Connected");
    expect(disconnect.disabled).toBe(false);
    expect(document.activeElement).toBe(disconnect);
    // A second try that is accepted clears the line.
    onDisconnect.mockResolvedValueOnce(true);
    fireEvent.click(disconnect);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(onDisconnect).toHaveBeenCalledTimes(2);
  });

  /** YOUR_AI.storedFree with the stored provider's name. */
  const storedLine = (provider: ExplainerProvider) => YOUR_AI.storedFree.replace("{name}", PROVIDER_NAMES[provider]);

  it("free with a remote provider stored: the row reads On this Mac and one line names the provider kept (DESIGN-TIERS 1.6)", () => {
    for (const provider of ["chatgpt", "claude_plan", "claude", "ollama"] as const) {
      mountAi({ aiAvailability: "available" }, { settings: free(provider), stateful: true });
      const row = document.querySelector(".your-ai-row") as HTMLElement;
      expect(row.querySelector(".your-ai-name")?.textContent, provider).toBe(PROVIDER_NAMES.apple);
      expect(row.querySelector(".your-ai-pill")?.textContent, provider).toBe("Ready");
      expect(within(row).getByText(storedLine(provider)).tagName, provider).toBe("P");
      expect(within(row).queryByText(YOUR_AI.claudeSlow), provider).toBeNull();
      expect(screen.getAllByText(PRIVACY_SENTENCE).length, provider).toBe(2);
      cleanup();
    }
    expect(storedLine("chatgpt")).toBe("ChatGPT stays set up. I use it again once you have a licence.");
    // Licensed, the stored provider is the one in use; On this Mac stored has nothing to keep.
    mountAi({ aiAvailability: "available" }, { settings: free("chatgpt"), license: VALID, stateful: true });
    expect(document.querySelector(".your-ai-name")?.textContent).toBe("ChatGPT");
    expect(screen.queryByText(/stays set up/)).toBeNull();
    cleanup();
    mountAi({ aiAvailability: "available" }, { stateful: true });
    expect(screen.queryByText(/stays set up/)).toBeNull();
  });

  it("free, Disconnect follows the stored ChatGPT or Claude sign-in, whatever Apple's probe says", () => {
    for (const provider of ["chatgpt", "claude_plan", "claude", "ollama"] as const) {
      for (const state of ["available", "apple_intelligence_not_enabled", "device_not_eligible", null] as const) {
        const onDisconnect = vi.fn(async () => true);
        mountAi({ aiAvailability: state, onDisconnect }, { settings: free(provider), stateful: true });
        const button = screen.queryByRole("button", { name: YOUR_AI.disconnect });
        // An API key or Ollama has no sign-in to clear.
        expect(button !== null, `${provider} ${state}`).toBe(provider === "chatgpt" || provider === "claude_plan");
        if (button !== null) {
          fireEvent.click(button);
          expect(onDisconnect, `${provider} ${state}`).toHaveBeenCalledTimes(1);
        }
        cleanup();
      }
    }
  });

  it("free, the switch turns On this Mac off and on and never overwrites the stored provider", () => {
    const { value } = mountAi({ aiAvailability: "available" }, { settings: free("chatgpt") });
    fireEvent.click(screen.getByRole("switch", { name: YOUR_AI.switch }));
    expect(value.updateExplainer).toHaveBeenCalledWith({ aiEnabled: false });
    expect(value.updateSettings).not.toHaveBeenCalled();
    cleanup();
    mountAi({ aiAvailability: "available" }, { settings: free("chatgpt"), stateful: true });
    const toggle = screen.getByRole("switch", { name: YOUR_AI.switch }) as HTMLInputElement;
    fireEvent.click(toggle);
    expect(toggle.checked).toBe(false);
    expect(screen.getByText(storedLine("chatgpt"))).toBeTruthy();
    expect(screen.getByRole("button", { name: YOUR_AI.disconnect })).toBeTruthy();
    fireEvent.click(toggle);
    expect(toggle.checked).toBe(true);
    expect(document.querySelector(".your-ai-name")?.textContent).toBe(PROVIDER_NAMES.apple);
    expect(screen.getByText(storedLine("chatgpt"))).toBeTruthy();
  });

  it("free in Developer mode, the provider radios read and write the stored choice", () => {
    mountAi({ aiAvailability: "available" }, { settings: dev("chatgpt"), stateful: true });
    expect(document.querySelector(".your-ai-name")?.textContent).toBe(PROVIDER_NAMES.apple);
    expect((screen.getByLabelText("ChatGPT") as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByLabelText("Claude API key"));
    expect((screen.getByLabelText("Claude API key") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(storedLine("claude"))).toBeTruthy();
    expect(screen.getByLabelText("Anthropic API key")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("On this Mac"));
    expect(screen.queryByText(/stays set up/)).toBeNull();
    cleanup();
    const { value } = mountAi({}, { settings: dev("chatgpt") });
    fireEvent.click(screen.getByLabelText("Local Ollama"));
    expect(value.updateExplainer).toHaveBeenCalledWith({ provider: "ollama" });
    fireEvent.change(screen.getByLabelText("Model id"), { target: { value: "gpt-5" } });
    expect(value.updateExplainer).toHaveBeenCalledWith({ chatgptModel: "gpt-5" });
    expect(value.updateSettings).not.toHaveBeenCalled();
  });

  it("folds the profile form into the About you disclosure inside Your AI, closed by default with the one-line summary on its row", () => {
    // DESIGN-SIMPLE section 5: "About you" left Developer mode for a disclosure in Your AI, open to everyone.
    const { value } = mountAi({}, { settings: { ...DEFAULT_SETTINGS, onboarded: true, profile: { role: "freelancer", technical: "medium", handlesClientData: true, laptopLeavesHome: true } } });
    const section = document.querySelector("section[aria-labelledby='ai-heading']") as HTMLElement;
    const details = section.querySelector("details.settings-disclosure") as HTMLDetailsElement;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    expect(details.parentElement).toBe(section.querySelector(".settings-group"));
    const summary = details.querySelector("summary") as HTMLElement;
    expect(within(summary).getByText(YOUR_AI.aboutYou).tagName).toBe("STRONG");
    expect(within(summary).getByText("Freelancer, somewhat technical, client data, laptop leaves home").tagName).toBe("SMALL");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(document.getElementById("profile-heading")).toBeNull();
    expect(document.querySelectorAll(".profile-form").length).toBe(1);
    expect(details.querySelector(".profile-form")).not.toBeNull();
    // The sentence comes before the disclosure, which is the group's last row.
    const sentence = within(section).getByText(YOUR_AI.sentence);
    expect(sentence.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(details.nextElementSibling).toBeNull();
    expect((within(details).getByLabelText("As a freelancer") as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(details).getByLabelText("Very"));
    expect(value.updateSettings).toHaveBeenCalledWith({ profile: { ...value.settings.profile, technical: "high" } });
  });

  it("shows a small status line per permission and an Open or Allow button driven by props, the two rows inside Privacy", () => {
    const { props } = mount();
    const status = screen.getByText("Not granted");
    expect(status.tagName).toBe("SMALL");
    expect(status.getAttribute("data-status")).toBe("not_granted");
    expect(status.closest("section")?.getAttribute("aria-labelledby")).toBe("privacy-heading");
    expect(document.getElementById("permissions-heading")).toBeNull();
    const rows = document.querySelector("section[aria-labelledby='privacy-heading'] .settings-permission-rows") as HTMLElement;
    expect(Array.from(rows.querySelectorAll(":scope > li > .setting-text > strong")).map((n) => n.textContent)).toEqual(["Full Disk Access", "Automation"]);
    expect(document.querySelector(".setting-rows .pill")).toBeNull();
    expect(screen.getByText("Not asked yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open Full Disk Access" }));
    expect(props.onPermission).toHaveBeenCalledWith("full_disk_access", "not_granted");
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(props.onPermission).toHaveBeenCalledWith("automation", "not_determined");
    cleanup();
    mount({ capabilities: { fullDiskAccess: true, automation: "denied", bundled: true } });
    expect(screen.getByText("Granted")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open Full Disk Access" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open Automation settings" })).toBeTruthy();
    cleanup();
    mount({ capabilities: { fullDiskAccess: null, automation: null, bundled: true } });
    expect(screen.getAllByText("Could not tell").length).toBe(2);
    cleanup();
    mount({ capabilities: null });
    expect(screen.getAllByText("Checking").length).toBe(2);
  });

  it("adds the dev-build hint under Full Disk Access only when the binary is not bundled and the permission is missing", () => {
    mount({ capabilities: { fullDiskAccess: false, automation: "granted", bundled: false } });
    const hint = screen.getByText(DEV_BUILD_FDA_COPY);
    expect(hint.tagName).toBe("SMALL");
    expect(hint.closest(".setting-row")?.textContent).toContain("Full Disk Access");
    expect(screen.getByText(/pnpm desktop:app/).tagName).toBe("SMALL");
    expect(screen.queryByText("Listed as Talos Labs.")).toBeNull();
    expect(screen.getByRole("button", { name: "Open Full Disk Access" })).toBeTruthy();
    cleanup();
    mount({ capabilities: { fullDiskAccess: true, automation: "denied", bundled: false } });
    expect(screen.queryByText(DEV_BUILD_FDA_COPY)).toBeNull();
    expect(screen.queryByText(/pnpm desktop:app/)).toBeNull();
    cleanup();
    mount({ capabilities: { fullDiskAccess: false, automation: "denied", bundled: true } });
    expect(screen.queryByText(DEV_BUILD_FDA_COPY)).toBeNull();
    expect(screen.queryByText(/pnpm desktop:app/)).toBeNull();
    expect(screen.getByText(FDA_APP_COPY).closest(".setting-row")?.textContent).toContain("Full Disk Access");
  });

  it("offers a restart without claiming access was granted, and removes it once the probe confirms access", () => {
    const reopen = vi.fn();
    const flow = { state: "reopen_needed" as const, reopen };
    mount({ fullDiskAccessFlow: flow });
    expect(screen.getByText(REOPEN_COPY)).toBeTruthy();
    expect(screen.getByText("Not granted")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Quit and reopen" }));
    expect(reopen).toHaveBeenCalledOnce();
    cleanup();
    mount({ fullDiskAccessFlow: flow, capabilities: { fullDiskAccess: true, automation: "granted", bundled: true } });
    expect(screen.queryByRole("button", { name: "Quit and reopen" })).toBeNull();
    expect(screen.queryByText(REOPEN_COPY)).toBeNull();
  });

  it("shows the Talos logo and name in About", () => {
    mount();
    const about = document.querySelector("section[aria-labelledby='about-heading']") as HTMLElement;
    expect(within(about).getByText("Talos Labs")).toBeTruthy();
    expect(about.querySelector(".brand-mark[aria-hidden='true']")).not.toBeNull();
  });

  it("offers the inline licence field with the free line, then the licensed line with Remove", async () => {
    const adapters = fakeAdapters();
    adapters.license.install = vi.fn(async (key: string): Promise<LicenseState> => (key === "TL1.GOOD" ? VALID : { status: "invalid", reason: "signature" }));
    const { props } = mount({}, { adapters, stateful: true });
    expect(screen.getByText(FREE_LINE)).toBeTruthy();
    expect(screen.getByText(PAID_LINE).tagName).toBe("SMALL");
    fireEvent.click(screen.getByRole("button", { name: "Buy a licence" }));
    expect(props.onBuy).toHaveBeenCalled();
    const input = screen.getByLabelText("Licence key") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "TL1.WRONG" } });
    fireEvent.click(screen.getByRole("button", { name: "Activate" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("The key is not signed by Talos Labs."));
    fireEvent.change(input, { target: { value: "TL1.GOOD" } });
    fireEvent.click(screen.getByRole("button", { name: "Activate" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText(/^Licensed, personal plan, 1 seat, updates until 2027-01-01/)));
    expect(screen.queryByLabelText("Licence key")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.getByLabelText("Licence key")).toBeTruthy());
    expect(adapters.license.remove).toHaveBeenCalled();
  });

  it("hides the sub-switches and providers until Developer mode is on, and returns to the on-device provider when it is turned off", () => {
    const { value } = mountAi();
    const advanced = document.getElementById("advanced-settings") as HTMLDetailsElement; advanced.open=true; fireEvent(advanced,new Event("toggle"));
    const toggle = screen.getByRole("switch", { name: "Developer mode" }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(screen.queryByRole("switch", { name: "Show Terminal commands next to fixes" })).toBeNull();
    expect(screen.queryByLabelText("Claude API key")).toBeNull();
    fireEvent.click(toggle);
    expect(value.updateSettings).toHaveBeenCalledWith({ developer: { ...value.settings.developer, enabled: true } });
    expect(value.updateExplainer).not.toHaveBeenCalled();
    cleanup();
    const on = mountAi({}, { settings: dev("ollama") });
    expect(screen.queryByRole("switch", { name: "Show Terminal commands next to fixes" })).toBeNull();
    expect((screen.getByRole("switch", { name: "Show the plan expanded in fix sheets" }) as HTMLInputElement).checked).toBe(true);
    // "About you" left Developer mode for Your AI; the one profile form is there.
    expect(document.querySelector("section[aria-labelledby='developer-heading'] .profile-form")).toBeNull();
    expect(document.querySelectorAll(".profile-form").length).toBe(1);
    // The Watch section's interval radios come first on the page; only the provider group is read here.
    const radios = screen.getAllByRole("radio").filter((r) => (r as HTMLInputElement).name === "provider").map((r) => (r.closest("label") as HTMLElement).textContent?.trim());
    expect(radios).toEqual(["On this Mac", "ChatGPT", "Claude", "Claude API key", "Local Ollama", "Local Qwen", "Local Admin", "Your own model"]);
    expect((screen.getByLabelText("Local Ollama") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByLabelText("Model name")).toBeTruthy();
    expect(screen.getByText(claudeCodeLine(null))).toBeTruthy();
    expect(screen.getByText(chatgptClientLine(null))).toBeTruthy();
    expect(screen.queryByLabelText("Anthropic API key")).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "Show the plan expanded in fix sheets" }));
    expect(on.value.updateSettings).toHaveBeenCalledWith({ developer: { ...on.value.settings.developer, showPlanExpanded: false } });
    fireEvent.click(screen.getByRole("switch", { name: "Developer mode" }));
    expect(on.value.updateSettings).toHaveBeenCalledWith({ developer: { ...on.value.settings.developer, enabled: false } });
    expect(on.value.updateExplainer).toHaveBeenCalledTimes(1);
    expect(on.value.updateExplainer).toHaveBeenCalledWith({ provider: "apple" });
    cleanup();
    // A connected subscription survives leaving Developer mode; only the API-key and Ollama providers reset.
    const sub = mountAi({}, { settings: dev("chatgpt") });
    fireEvent.click(screen.getByRole("switch", { name: "Developer mode" }));
    expect(sub.value.updateSettings).toHaveBeenCalledWith({ developer: { ...sub.value.settings.developer, enabled: false } });
    expect(sub.value.updateExplainer).not.toHaveBeenCalled();
  });

  it("keeps the Your AI rows clean under axe for a connected and a signed-out subscription", async () => {
    const chatgpt: AppSettings = { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" } };
    for (const state of ["available", "needs_sign_in", "not_connected"] as const) {
      mountAi({ aiAvailability: state }, { settings: chatgpt, license: VALID });
      const result = await axe.run(document.querySelector(".your-ai-row") as Element, AXE_RULES);
      expect(result.violations.map((v) => v.id), state).toEqual([]);
      cleanup();
    }
  });

  it("shows the ChatGPT model id field with an empty value allowed, and the read-only Claude Code and client id lines", () => {
    const info = { offered: true, version: "2.1.287", path: "/Users/me/.local/share/claude/versions/2.1.287", signed: true, identity: "Developer ID Application: Anthropic PBC (Q6L2SF6YDW)", source: "existing" as const };
    const { value } = mount({ providerInfo: { claudeCode: info, chatgptClientId: "oaiapp_abc123" } }, { settings: dev("chatgpt") });
    const input = screen.getByLabelText("Model id") as HTMLInputElement;
    expect(input.value).toBe("");
    expect(input.getAttribute("aria-invalid")).toBe("false");
    expect(screen.getByText("Empty uses your account's default")).toBeTruthy();
    expect(screen.queryByLabelText("Anthropic API key")).toBeNull();
    expect(screen.queryByRole("textbox", { name: /API key/ })).toBeNull();
    fireEvent.change(input, { target: { value: "gpt-5" } });
    expect(value.updateExplainer).toHaveBeenCalledWith({ chatgptModel: "gpt-5" });
    const lines = Array.from(document.querySelectorAll(".dev-ai-info")).map((n) => n.textContent);
    expect(lines).toEqual(["Claude Code: 2.1.287, Developer ID Application: Anthropic PBC (Q6L2SF6YDW), /Users/me/.local/share/claude/versions/2.1.287", "ChatGPT client id: oaiapp_abc123"]);
    cleanup();
    mount({}, { settings: dev("chatgpt", { chatgptModel: "GPT 5" }) });
    expect((screen.getByLabelText("Model id") as HTMLInputElement).getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById("chatgpt-model-error")?.textContent).toContain("lowercase letters, digits, dots and dashes");
    cleanup();
    mount({ providerInfo: { claudeCode: { ...info, version: null, path: null, signed: false, identity: null, source: "none" }, chatgptClientId: null } }, { settings: dev("claude_plan") });
    expect(Array.from(document.querySelectorAll(".dev-ai-info")).map((n) => n.textContent)).toEqual(["Claude Code: not fetched", "ChatGPT client id: None"]);
    expect(screen.queryByLabelText("Model id")).toBeNull();
  });

  it("shows key status without the key, writes to the secret store, and moves focus to the field when Remove goes away", async () => {
    const adapters = fakeAdapters();
    mount({}, { adapters, settings: dev("claude") });
    await waitFor(() => expect(screen.getByText("not set")).toBeTruthy());
    const input = screen.getByLabelText("Anthropic API key") as HTMLInputElement;
    expect(input.type).toBe("password");
    fireEvent.change(input, { target: { value: "sk-ant-secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByText("saved")).toBeTruthy());
    expect(adapters.secrets.set).toHaveBeenCalledWith("anthropic_api_key", "sk-ant-secret");
    expect(input.value).toBe("");
    expect(document.body.textContent).not.toContain("sk-ant-secret");
    const remove = screen.getByRole("button", { name: "Remove" });
    remove.focus();
    fireEvent.click(remove);
    await waitFor(() => expect(screen.getByText("not set")).toBeTruthy());
    expect(adapters.secrets.delete).toHaveBeenCalledWith("anthropic_api_key");
    expect(document.activeElement).toBe(input);
  });

  it("caps model ids at 64 characters, marks a longer or malformed id invalid, and links the hint without an alert", () => {
    const long = `claude-${"a".repeat(MAX_MODEL_ID_LENGTH)}`;
    mount({}, { settings: dev("claude", { claudeModel: long }) });
    const input = screen.getByLabelText("Model id") as HTMLInputElement;
    expect(input.maxLength).toBe(MAX_MODEL_ID_LENGTH);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("claude-model-error");
    expect(document.getElementById("claude-model-error")?.textContent).toBe("Model ids look like claude-opus-5 and are at most 64 characters.");
    expect(screen.queryByRole("alert")).toBeNull();
    cleanup();
    mount({}, { settings: dev("ollama", { ollamaModel: "b".repeat(MAX_MODEL_ID_LENGTH + 1) }) });
    const name = screen.getByLabelText("Model name") as HTMLInputElement;
    expect(name.maxLength).toBe(MAX_MODEL_ID_LENGTH);
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById("ollama-model-error")?.textContent).toContain(`at most ${MAX_MODEL_ID_LENGTH} characters`);
  });

  it("ends with the About section: versions, catalogue, edition, build date, licence id and tag, and the privacy sentence", () => {
    const license: LicenseState = {
      status: "valid",
      payload: { v: 1, lid: "01HXYZ", product: "talos-desktop", plan: "business", seats: 5, issuedAt: "2026-01-01", updatesUntil: "2027-01-01", tag: "cafebabe" },
    };
    mount({}, { license });
    expect(screen.getByText("9.9.9")).toBeTruthy();
    expect(screen.getByText("Test Benchmark")).toBeTruthy();
    expect(screen.getByText("taloslabs.si")).toBeTruthy();
    expect(screen.getByText(__BUILD_DATE__)).toBeTruthy();
    expect(screen.getByText(/01HXYZ/)).toBeTruthy();
    expect(screen.getByText(/cafebabe/)).toBeTruthy();
    // The Privacy section shows the same sentence (DESIGN-JOURNAL section 7), so About is read on its own.
    const about = () => within(document.querySelector("section[aria-labelledby='about-heading']") as HTMLElement);
    expect(about().getByText(PRIVACY_SENTENCE)).toBeTruthy();
    expect(screen.queryByText(PRIVACY_SENTENCE_REMOTE)).toBeNull();
    expect(about().queryByText(/ChatGPT/)).toBeNull();
    cleanup();
    for (const provider of ["chatgpt", "claude_plan", "claude", "ollama"] as const) {
      mount({}, { license, settings: { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, provider } } });
      expect(about().getByText(PRIVACY_SENTENCE_REMOTE), provider).toBeTruthy();
      expect(screen.queryByText(PRIVACY_SENTENCE), provider).toBeNull();
      cleanup();
    }
  });
});

/** A guided memory with the given rules left alone on 10 October. */
function leftAlone(...ruleIds: RuleId[]): GuidedMemory {
  const accepted: Record<string, string> = {};
  for (const id of ruleIds) accepted[id] = "2026-10-10T09:00:00.000Z";
  return { ...EMPTY_GUIDED_MEMORY, accepted };
}

describe("formatDate", () => {
  it("reads the day and the month in British English, and returns an invalid value as is", () => {
    expect(formatDate("2026-10-17T09:00:00.000Z")).toBe("17 October");
    expect(formatDate("2026-01-02T23:30:00.000Z")).toMatch(/^[23] January$/);
    expect(formatDate("not a date")).toBe("not a date");
  });
});

describe("FindingDetail and the checks the person chose to leave", () => {
  function renderDetail(value: ReturnType<typeof readyContext>, ruleId: RuleId) {
    return render(createElement(AppContext.Provider, { value }, createElement(FindingDetail, { ruleId })));
  }
  const detail = (license: LicenseState, memory: GuidedMemory = EMPTY_GUIDED_MEMORY) => ({ ...readyContext({ state: DEV_MACHINE, license }), guidedMemory: memory });

  it("offers Leave it alone under the fix card, never on a hidden item's page, and the press calls acceptRule once", () => {
    const free = detail(NONE);
    renderDetail(free, "TL-MAC-001");
    expect(screen.getByRole("heading", { name: "How to fix it" })).toBeTruthy();
    const offer = document.querySelector(".accept-offer") as HTMLElement;
    expect(offer.querySelector("p")?.textContent).toBe(ACCEPT.offer);
    expect(document.querySelector(".accept-strip")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: ACCEPT.link }));
    expect(free.acceptRule).toHaveBeenCalledTimes(1);
    expect(free.acceptRule).toHaveBeenCalledWith("TL-MAC-001");
    expect(free.unacceptRule).not.toHaveBeenCalled();
    cleanup();
    renderDetail(detail(NONE), "TL-MAC-022");
    expect(screen.getByRole("heading", { level: 1, name: HIDDEN_FINDING_TITLE })).toBeTruthy();
    expect(screen.queryByRole("button", { name: ACCEPT.link })).toBeNull();
    cleanup();
    renderDetail(detail(VALID), "TL-MAC-022");
    expect(screen.getByRole("button", { name: ACCEPT.link })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/accept/i);
  });

  it("offers nothing for a review, an unknown or a passing check", () => {
    const value = detail(VALID);
    const review = value.scan.scan.kind === "ready" ? value.scan.scan.report.findings.find((f) => f.status === "review")?.ruleId : undefined;
    expect(review).toBeTruthy();
    for (const id of [review as RuleId, "TL-MAC-028" as RuleId, "TL-MAC-004" as RuleId]) {
      renderDetail(value, id);
      expect(document.querySelector(".accept-offer"), id).toBeNull();
      expect(document.querySelector(".accept-strip"), id).toBeNull();
      cleanup();
    }
  });

  it("shows the strip with the date, the pill and Ask me again in place of the fix card once left alone, keeping the AI and recheck cards", () => {
    const value = detail(NONE, leftAlone("TL-MAC-001"));
    renderDetail(value, "TL-MAC-001");
    const strip = document.querySelector(".accept-strip") as HTMLElement;
    expect(strip.getAttribute("role")).toBe("status");
    expect(strip.textContent).toContain("You chose to leave this on 10 October. It still counts against the score.");
    expect(screen.queryByRole("heading", { name: "How to fix it" })).toBeNull();
    expect(document.querySelector(".lock")).toBeNull();
    expect(document.querySelector(".accept-offer")).toBeNull();
    expect(document.querySelector(".detail-meta .status-left-alone")?.textContent).toBe(ACCEPT.pill);
    expect(document.querySelector(".ai-card")).not.toBeNull();
    expect(document.querySelector(".recheck")).not.toBeNull();
    expect(screen.getByRole("heading", { name: "Why it matters" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: ACCEPT.undo }));
    expect(value.unacceptRule).toHaveBeenCalledWith("TL-MAC-001");
    expect(value.acceptRule).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/accept/i);
  });

  it("shows neither the strip nor the pill for a rule in the map whose check passes", () => {
    renderDetail(detail(NONE, leftAlone("TL-MAC-004")), "TL-MAC-004");
    expect(document.querySelector(".accept-strip")).toBeNull();
    expect(document.querySelector(".status-left-alone")).toBeNull();
    expect(screen.getByText("Passed")).toBeTruthy();
  });

  /** The memory as real state, so the strip and the offer swap under the press as they do in App. */
  function AcceptHost({ value, ruleId }: { value: ReturnType<typeof detail>; ruleId: RuleId }) {
    const [memory, setMemory] = useState(value.guidedMemory);
    const live = {
      ...value,
      guidedMemory: memory,
      acceptRule: (id: RuleId) => setMemory((m) => ({ ...m, accepted: { ...m.accepted, [id]: "2026-10-10T09:00:00.000Z" } })),
      unacceptRule: (id: RuleId) => setMemory((m) => ({ ...m, accepted: Object.fromEntries(Object.entries(m.accepted).filter(([k]) => k !== id)) })),
    };
    return createElement(AppContext.Provider, { value: live }, createElement(FindingDetail, { ruleId }));
  }

  it("moves focus to the strip after Leave it alone and to the offer after Ask me again, and moves nothing on open", () => {
    render(createElement(AcceptHost, { value: detail(NONE), ruleId: "TL-MAC-001" }));
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(screen.getByRole("button", { name: ACCEPT.link }));
    expect(document.activeElement).toBe(document.querySelector(".accept-strip"));
    fireEvent.click(screen.getByRole("button", { name: ACCEPT.undo }));
    expect(document.activeElement).toBe(document.querySelector(".accept-offer"));
    expect(screen.getByRole("heading", { name: "How to fix it" })).toBeTruthy();
    cleanup();
    render(createElement(AcceptHost, { value: detail(NONE, leftAlone("TL-MAC-001")), ruleId: "TL-MAC-001" }));
    expect(document.activeElement).toBe(document.body);
  });
});

describe("Findings and the checks the person chose to leave", () => {
  it("moves the accepted rule from To fix to Set aside with its reason line, no pill and no AI rank even from a cached order", () => {
    const explain: ExplainState = { kind: "ready", byRule: {}, order: ["TL-MAC-001", "TL-MAC-002", "TL-MAC-003"], priority: { order: ["TL-MAC-001", "TL-MAC-002", "TL-MAC-003"], reasons: [], startWith: ["TL-MAC-001"] } };
    const value = withAi(fakeContextValue({ adapters: fakeAdapters(), license: VALID, gate: stubGate(true), catalog, scanState: readyState(explain), guidedMemory: leftAlone("TL-MAC-001") }), "available");
    render(createElement(AppContext.Provider, { value }, createElement(Findings)));
    const rows = (heading: string) => Array.from((screen.getByRole("heading", { name: heading }).closest("section") as HTMLElement).querySelectorAll(".finding-card"));
    expect(rows("To fix, 1 item").map((c) => c.getAttribute("data-rule-id"))).toEqual(["TL-MAC-002"]);
    const aside = rows("Set aside, 1 item");
    expect(aside.map((c) => c.getAttribute("data-rule-id"))).toEqual(["TL-MAC-001"]);
    const row = aside[0] as HTMLElement;
    expect(row.querySelector(".finding-card-note")?.textContent).toBe(TALLY_COPY.reason.accepted);
    expect(row.querySelector(".badge-left-alone")).toBeNull();
    expect(row.querySelector(".badge-rank")).toBeNull();
    expect(row.querySelector(".finding-card-cost")?.textContent).toBe("Fix in app");
    expect(row.textContent).not.toMatch(/points/);
    const first = rows("To fix, 1 item")[0] as HTMLElement;
    expect(first.querySelector(".badge-rank")?.textContent).toContain("AI #1");
    expect(first.querySelector(".finding-card-note")).toBeNull();
    // The suggested order beside the groups has no row for it either.
    expect(document.querySelector('.suggested-order [data-rule-id="TL-MAC-001"]')).toBeNull();
    expect(document.querySelector('.suggested-order [data-rule-id="TL-MAC-002"]')).not.toBeNull();
    expect(document.body.textContent).not.toMatch(/accept/i);
  });

  it("puts a put-off rule under Set aside with the date it comes back, and keeps the filters on both groups", () => {
    const until = "2026-10-25T09:00:00.000Z";
    const memory: GuidedMemory = { ...EMPTY_GUIDED_MEMORY, snoozed: { "TL-MAC-002": until } };
    const value = fakeContextValue({ adapters: fakeAdapters(), license: VALID, gate: stubGate(true), catalog, scanState: { kind: "idle", report: null, last: report }, guidedMemory: memory });
    vi.useFakeTimers({ now: new Date("2026-10-20T10:00:00.000Z"), toFake: ["Date"] });
    try {
      render(createElement(AppContext.Provider, { value }, createElement(Findings)));
      const group = screen.getByRole("heading", { name: "Set aside, 1 item" }).closest("section") as HTMLElement;
      expect(group.querySelector('.finding-card[data-rule-id="TL-MAC-002"] .finding-card-note')?.textContent).toBe(`Put off until ${formatDate(until)}`);
      expect(screen.getByRole("heading", { name: "To fix, 1 item" })).toBeTruthy();
      fireEvent.change(screen.getByLabelText("Severity"), { target: { value: "critical" } });
      expect(screen.queryByRole("heading", { name: /^Set aside/ })).toBeNull();
      expect(screen.getByRole("heading", { name: "To fix, 1 item" })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Overview and the checks the person chose to leave", () => {
  const overview = (memory: GuidedMemory, explain?: ExplainState, license: LicenseState = NONE) => ({ ...readyContext({ state: DEV_MACHINE, license, ...(explain === undefined ? {} : { explain }) }), guidedMemory: memory });
  /** The tiles as label to count. */
  const tiles = () => {
    const list = screen.getByRole("list", { name: "Checks by status" });
    return Object.fromEntries(Array.from(list.querySelectorAll("li")).map((li) => [li.querySelector("small")?.textContent, Number(li.querySelector("b")?.textContent)]));
  };

  it("adds the one line at one and two, none at zero, and moves each accepted rule from the To fix tile to the Set aside tile", () => {
    render(createElement(AppContext.Provider, { value: overview(EMPTY_GUIDED_MEMORY) }, createElement(Overview)));
    expect(document.querySelector(".score-chosen")).toBeNull();
    const before = tiles();
    cleanup();
    render(createElement(AppContext.Provider, { value: overview(leftAlone("TL-MAC-001")) }, createElement(Overview)));
    expect(document.querySelector(".score-chosen")?.textContent).toBe("1 thing you chose to leave still counts.");
    expect(tiles()).toEqual({ ...before, "To fix": (before["To fix"] ?? 0) - 1, "Set aside": (before["Set aside"] ?? 0) + 1 });
    cleanup();
    render(createElement(AppContext.Provider, { value: overview(leftAlone("TL-MAC-001", "TL-MAC-002")) }, createElement(Overview)));
    expect(document.querySelector(".score-chosen")?.textContent).toBe("2 things you chose to leave still count.");
    expect(tiles()).toEqual({ ...before, "To fix": (before["To fix"] ?? 0) - 2, "Set aside": (before["Set aside"] ?? 0) + 2 });
    cleanup();
    // A rule in the map whose check passes does not count.
    render(createElement(AppContext.Provider, { value: overview(leftAlone("TL-MAC-004")) }, createElement(Overview)));
    expect(document.querySelector(".score-chosen")).toBeNull();
    expect(tiles()).toEqual(before);
  });

  it("lists the accepted row under Set aside with its reason, never under To fix", () => {
    render(createElement(AppContext.Provider, { value: overview(leftAlone("TL-MAC-001")) }, createElement(Overview)));
    const toFix = document.querySelector("section[aria-labelledby='to-fix']") as HTMLElement;
    expect(toFix).not.toBeNull();
    expect(toFix.querySelector('[data-rule-id="TL-MAC-001"]')).toBeNull();
    const aside = document.getElementById("set-aside") as HTMLElement;
    expect(aside.querySelector('[data-rule-id="TL-MAC-001"] .finding-card-note')?.textContent).toBe(TALLY_COPY.reason.accepted);
  });

  it("renders no row for the accepted rule under any heading of a suggested order that still names it", () => {
    const priority = { order: ["TL-MAC-001", "TL-MAC-002", "TL-MAC-010"] as RuleId[], reasons: [{ ruleId: "TL-MAC-001" as RuleId, reason: "Encrypt first." }], startWith: ["TL-MAC-001"] as RuleId[] };
    const explain: ExplainState = { kind: "ready", byRule: {}, order: priority.order, priority };
    render(createElement(AppContext.Provider, { value: overview(leftAlone("TL-MAC-001"), explain, VALID) }, createElement(Overview)));
    const body = document.querySelector(".suggested-order") as HTMLElement;
    expect(body).not.toBeNull();
    expect(body.querySelector('[data-rule-id="TL-MAC-001"]')).toBeNull();
    expect(body.querySelector('[data-rule-id="TL-MAC-002"]')).not.toBeNull();
    expect(screen.queryByText("Encrypt first.")).toBeNull();
    // The only "start with" rule was the accepted one, so that heading goes and the numbering starts at 1 under Then.
    expect(screen.queryByText("Start with")).toBeNull();
    expect(screen.getByText("Then")).toBeTruthy();
    expect(body.querySelector("ol li .finding-mark")?.textContent).toBe("1");
  });

  it("SuggestedOrderBody drops the hidden ids from all three lists, and the free Overview never names one", () => {
    const report = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" });
    const priority = { order: ["TL-MAC-002", "TL-MAC-001", "TL-MAC-010"] as RuleId[], reasons: [{ ruleId: "TL-MAC-002" as RuleId, reason: "Quick." }], startWith: ["TL-MAC-002"] as RuleId[] };
    const hidden = buildGate(report, NONE).hidden;
    render(createElement(SuggestedOrderBody, { report, priority, setAside: [], hidden, onOpen: vi.fn() }));
    const ids = Array.from(document.querySelectorAll(".suggested-row")).map((n) => n.getAttribute("data-rule-id") as RuleId);
    expect(ids).toContain("TL-MAC-001");
    for (const id of hidden) expect(ids, id).not.toContain(id);
    expect(screen.queryByText("Quick.")).toBeNull();
    expect(screen.queryByText("Start with")).toBeNull();
    cleanup();
    const explain: ExplainState = { kind: "ready", byRule: {}, order: priority.order, priority };
    render(createElement(AppContext.Provider, { value: overview(EMPTY_GUIDED_MEMORY, explain) }, createElement(Overview)));
    const body = document.querySelector(".suggested-order") as HTMLElement;
    expect(body.querySelector('[data-rule-id="TL-MAC-001"]')).not.toBeNull();
    for (const id of hidden) expect(body.querySelector(`[data-rule-id="${id}"]`), id).toBeNull();
  });
});

describe("Overview: one count everywhere", () => {
  const until = "2026-10-25T09:00:00.000Z";
  const counts = () => {
    const list = screen.getByRole("list", { name: "Checks by status" });
    return Array.from(list.querySelectorAll("li")).map((li) => [li.querySelector("small")?.textContent, Number(li.querySelector("b")?.textContent)] as const);
  };
  function renderWith(state: SystemState, memory: GuidedMemory, license: LicenseState = NONE) {
    const value = { ...readyContext({ state, license }), guidedMemory: memory };
    vi.useFakeTimers({ now: new Date("2026-10-20T10:00:00.000Z"), toFake: ["Date"] });
    try {
      render(createElement(AppContext.Provider, { value }, createElement(Overview)));
    } finally {
      vi.useRealTimers();
    }
    return value;
  }

  it("the To fix and Set aside tiles sum to every failing check on the dev machine with one rule put off and one accepted", () => {
    const memory: GuidedMemory = { ...EMPTY_GUIDED_MEMORY, snoozed: { "TL-MAC-010": until }, accepted: { "TL-MAC-002": "2026-10-10T09:00:00.000Z" } };
    const value = renderWith(DEV_MACHINE, memory, VALID);
    const failing = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" }).score.counts.fail;
    const tiles = counts();
    expect(tiles.map(([label]) => label)).toEqual(["To fix", "Set aside", "For you to check", "Couldn't check"]);
    const [[, toFix], [, setAside]] = tiles as unknown as [[string, number], [string, number]];
    expect(toFix + setAside).toBe(failing);
    // The card headings carry the same numbers as the tiles.
    const toFixCard = screen.getByRole("heading", { name: `To fix, ${toFix} items` }).closest("section") as HTMLElement;
    expect(toFixCard.querySelectorAll(".finding-card").length).toBe(toFix);
    expect(toFixCard.querySelector('[data-rule-id="TL-MAC-010"], [data-rule-id="TL-MAC-002"]')).toBeNull();
    const aside = document.getElementById("set-aside") as HTMLElement;
    expect(aside.tagName).toBe("SECTION");
    expect(within(aside).getByRole("heading", { name: `Set aside, ${setAside} items` })).toBeTruthy();
    // Put off first, then chosen, then left alone, then for tech users, each with its reason line.
    const rows = Array.from(aside.querySelectorAll(".finding-card"));
    expect(rows.map((row) => row.getAttribute("data-rule-id"))).toEqual(["TL-MAC-010", "TL-MAC-002", "TL-MAC-014", "TL-MAC-029"]);
    expect(rows.map((row) => row.querySelector(".finding-card-note")?.textContent)).toEqual([`Put off until ${formatDate(until)}`, TALLY_COPY.reason.accepted, TALLY_COPY.reason.leftAlone, TALLY_COPY.reason.technical]);
    // The dev machine's score is not capped, so no cap line.
    expect(aside.querySelector(".set-aside-cap")).toBeNull();
    // A set-aside row opens its finding as a To fix row does.
    fireEvent.click(rows[0]?.querySelector(".finding-card-title") as HTMLElement);
    expect(value.router.navigate).toHaveBeenCalledWith({ name: "finding", ruleId: "TL-MAC-010" });
  });

  it("says the grade stays capped only while a set-aside critical item holds the cap", () => {
    renderWith(FRESH_INSTALL, EMPTY_GUIDED_MEMORY);
    expect(document.getElementById("set-aside")?.querySelector(".set-aside-cap")).toBeNull();
    cleanup();
    renderWith(FRESH_INSTALL, leftAlone("TL-MAC-001"));
    expect(document.getElementById("set-aside")?.querySelector(".set-aside-cap")?.textContent).toBe(TALLY_COPY.capHeld);
  });

  it("keeps the words plain: no banned word, no em-dash", () => {
    const strings: string[] = Object.values(TALLY_COPY).flatMap((v) => (typeof v === "string" ? [v] : Object.values(v)));
    for (const text of strings) {
      expect(hasBannedGuidedWord(text), text).toBe(false);
      expect(text).not.toMatch(/\u2014|\bfine\b|\bsafe\b/i);
    }
  });

  it("draws no Set aside card when nothing is set aside", () => {
    renderWith(HARDENED, EMPTY_GUIDED_MEMORY);
    expect(document.getElementById("set-aside")).toBeNull();
    expect(Object.fromEntries(counts())).toMatchObject({ "To fix": 0, "Set aside": 0 });
  });
});

describe("Settings and the checks the person chose to leave", () => {
  afterEach(() => vi.unstubAllGlobals());
  const caps: Capabilities = { fullDiskAccess: false, automation: "not_determined", bundled: true };
  const props: SettingsProps = { aiAvailability: "available", onAiAction: vi.fn(), capabilities: caps, onPermission: vi.fn(), onBuy: vi.fn() };
  const report = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" });
  function mountWith(memory: GuidedMemory, extra: Partial<SettingsProps> = {}, settings?: AppSettings) {
    const value = fakeContextValue({ adapters: fakeAdapters(), license: NONE, gate: stubGate(false), scanState: { kind: "idle", report: null, last: report }, guidedMemory: memory, ...(settings === undefined ? {} : { settings }) });
    render(createElement(AppContext.Provider, { value }, createElement(Settings, { ...props, ...extra })));
    return value;
  }

  it("draws the left-alone rows inside Privacy only while such a check still fails; the rows open the finding and carry no undo", () => {
    mountWith(EMPTY_GUIDED_MEMORY);
    expect(document.getElementById("chosen-heading")).toBeNull();
    expect(document.querySelector(".settings-accepted-list")).toBeNull();
    cleanup();
    mountWith(leftAlone("TL-MAC-004"));
    expect(document.getElementById("chosen-heading")).toBeNull();
    cleanup();
    const value = mountWith(leftAlone("TL-MAC-001"));
    const heading = document.getElementById("chosen-heading") as HTMLElement;
    expect(heading.textContent).toBe(END.chosen);
    expect(heading.closest("section")?.getAttribute("aria-labelledby")).toBe("privacy-heading");
    expect(screen.getByText(ACCEPT.settingsSentence).tagName).toBe("SMALL");
    const list = document.querySelector(".settings-accepted-list") as HTMLElement;
    expect(list.closest("section")).toBe(heading.closest("section"));
    expect(list.getAttribute("aria-labelledby")).toBe("chosen-heading");
    expect(list.querySelectorAll("li").length).toBe(1);
    expect(list.textContent).toContain("FileVault is off");
    // Each row's button is named by its headline, as the end screen's rows are, so two rows never read alike.
    expect(screen.getByRole("button", { name: `FileVault is off ${END.details}` })).toBe(list.querySelector("button"));
    expect(screen.queryByRole("button", { name: ACCEPT.undo })).toBeNull();
    // The profile form's "laptop leaves home" switch now sits in Your AI, so the no-undo check names the accept strings.
    expect(screen.queryByRole("switch", { name: /leave it alone|ask me again/i })).toBeNull();
    expect(list.querySelectorAll("input").length).toBe(0);
    fireEvent.click(list.querySelector("button") as HTMLButtonElement);
    expect(value.router.navigate).toHaveBeenCalledWith({ name: "finding", ruleId: "TL-MAC-001" });
    // No section of their own: the rows sit after the permission rows and before the log paragraph.
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).not.toContain(END.chosen);
    const permissions = document.querySelector(".settings-permission-rows") as HTMLElement;
    const log = screen.getByText(`${PRIVACY_SETTINGS.holds} ${PRIVACY_SETTINGS.neverHolds}`);
    expect(permissions.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((log.closest("details") as HTMLDetailsElement).open).toBe(false);
    expect(document.body.textContent).not.toMatch(/accept/i);
  });

  it("the Developer guided block prints the accepted date for an id in plan.accepted", () => {
    vi.stubGlobal("localStorage", { getItem: (key: string) => key === "talos.guided" ? JSON.stringify(leftAlone("TL-MAC-001")) : null });
    const plan = { reportId: "r", manual: [], hidden: [], steps: [{ id: "show:TL-MAC-010", kind: "show", ruleId: "TL-MAC-010", pane: "software_update", watch: ["updates"], watchEvery: 3000, restart: false, question: null }], leftAlone: [], worthALook: [], technical: [], later: [], locked: [], accepted: ["TL-MAC-001"], unreadable: 0 } as const;
    const controller: GuidedController = {
      phase: { kind: "chat", plan, diff: null, active: null, walking: false, reminders: [] },
      start: vi.fn(),
      chat: INERT_CHAT_BRIDGE,
    };
    const settings: AppSettings = { ...DEFAULT_SETTINGS, onboarded: true, developer: { ...DEFAULT_SETTINGS.developer, enabled: true } };
    mountWith(leftAlone("TL-MAC-001"), { guided: { controller, onResetMemory: vi.fn(), onSkipCooldown: vi.fn() } }, settings);
    const advanced = document.getElementById("advanced-settings") as HTMLDetailsElement;
    advanced.open = true;
    fireEvent(advanced, new Event("toggle"));
    const block = screen.getByTestId("guided-dev");
    expect(block.textContent).toContain("TL-MAC-001 · accepted 2026-10-10T09:00:00.000Z");
    expect(block.textContent).toContain("show:TL-MAC-010 · show");
  });
});

/* JOURNAL region: the Privacy section (docs/design/DESIGN-JOURNAL.md section 7). */
describe("Settings Privacy", () => {
  const caps: Capabilities = { fullDiskAccess: false, automation: "granted", bundled: true };
  function mount(input: { settings?: AppSettings; adapters?: Adapters } = {}) {
    const adapters = input.adapters ?? fakeAdapters();
    const value = fakeContextValue({ adapters, license: NONE, gate: stubGate(false), settings: input.settings, scanState: { kind: "idle", report: null, last: null } });
    render(createElement(AppContext.Provider, { value }, createElement(Settings, { aiAvailability: "available", onAiAction: vi.fn(), capabilities: caps, onPermission: vi.fn(), onBuy: vi.fn() })));
    return { adapters, value };
  }
  const developer: AppSettings = { ...DEFAULT_SETTINGS, onboarded: true, developer: { ...DEFAULT_SETTINGS.developer, enabled: true } };

  afterEach(() => {
    bindJournalPort(null);
    invalidateScope();
  });

  it("sits after Licence and before Developer mode: the two read lists, the provider sentence, the permission rows, then the holds paragraph, the Export row and the Clear link", () => {
    mount({ settings: { ...DEFAULT_SETTINGS, onboarded: true, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt" } } });
    const ids = Array.from(document.querySelectorAll("section.settings-section")).map((s) => s.getAttribute("aria-labelledby"));
    expect(ids.indexOf("privacy-heading")).toBe(ids.indexOf("licence-heading") + 1);
    expect(ids.indexOf("about-heading")).toBe(ids.indexOf("privacy-heading") + 1);
    expect(ids.indexOf("advanced-heading")).toBe(ids.indexOf("about-heading") + 1);
    expect(ids).not.toContain("permissions-heading");
    const section = document.querySelector("section[aria-labelledby='privacy-heading']") as HTMLElement;
    const lists = Array.from(section.querySelectorAll(".settings-reads")) as HTMLElement[];
    expect(lists.map((l) => l.querySelector("strong")?.textContent)).toEqual([PRIVACY_SETTINGS.reads, PRIVACY_SETTINGS.neverReads]);
    expect(Array.from(lists[0]?.querySelectorAll("li") ?? []).map((li) => li.textContent)).toEqual([...PRIVACY_READS]);
    expect(Array.from(lists[1]?.querySelectorAll("li") ?? []).map((li) => li.textContent)).toEqual([...PRIVACY_NEVER_READS]);
    expect(lists[0]?.querySelector("ul")?.getAttribute("aria-labelledby")).toBe(lists[0]?.querySelector("strong")?.id);
    const sentence = within(section).getByText(PRIVACY_SENTENCE_REMOTE);
    const rows = section.querySelector(".settings-permission-rows") as HTMLElement;
    expect(Array.from(rows.querySelectorAll("strong")).map((n) => n.textContent)).toEqual(["Full Disk Access", "Automation"]);
    const log = within(section).getByText(`${PRIVACY_SETTINGS.holds} ${PRIVACY_SETTINGS.neverHolds}`);
    // Long read/retention explanations are collapsed. Permission actions stay outside.
    expect((lists[1] as HTMLElement).compareDocumentPosition(sentence) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(sentence.compareDocumentPosition(rows) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(log.closest("details")).toBe(lists[0]?.closest("details"));
    expect((log.closest("details") as HTMLDetailsElement).open).toBe(false);
    expect(rows.closest("details")).toBeNull();
    expect(document.querySelector(".settings-accepted-list")).toBeNull();
    expect(within(section).getByText(PRIVACY_SETTINGS.export).tagName).toBe("STRONG");
    expect(within(section).getByRole("button", { name: PRIVACY_SETTINGS.exportButton })).toBeTruthy();
    const clear = within(section).getByRole("button", { name: PRIVACY_SETTINGS.clear });
    expect(clear.className).toContain("guided-link");
    expect(within(section).queryByText(PRIVACY_SETTINGS.exported)).toBeNull();
    expect(within(section).queryByText(/lines, \d+ KB/)).toBeNull();
    expect(section.querySelector("a")).toBeNull();
  });

  it("Export calls the port once with a scope and reads Saved. on saved, nothing on cancelled, the failed line on a rejection; a second tap during the panel calls nothing", async () => {
    const panel: { release: (() => void) | null } = { release: null };
    const journal = fakeJournalPort({
      export: vi.fn(async () => {
        await new Promise<void>((resolve) => {
          panel.release = resolve;
        });
        return { outcome: "saved" as const, bytes: 4096 };
      }),
    });
    bindJournalPort(journal);
    const { adapters } = mount({ adapters: fakeAdapters({ journal }) });
    const button = screen.getByRole("button", { name: PRIVACY_SETTINGS.exportButton });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(adapters.journal.export).toHaveBeenCalledTimes(1));
    const scope = vi.mocked(adapters.journal.export).mock.calls[0]?.[0];
    expect(scope?.schemaVersion).toBe(1);
    expect(Object.keys(scope?.sections ?? {})).toHaveLength(17);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button);
    expect(adapters.journal.export).toHaveBeenCalledTimes(1);
    panel.release?.();
    await waitFor(() => expect(screen.getByText(PRIVACY_SETTINGS.exported)).toBeTruthy());
    expect(screen.getByText(PRIVACY_SETTINGS.exported).getAttribute("role")).toBe("status");
    expect(button.getAttribute("aria-disabled")).toBe("false");
    cleanup();
    const cancelled = mount({ adapters: fakeAdapters({ journal: fakeJournalPort({ export: vi.fn(async () => ({ outcome: "cancelled" as const, bytes: 0 })) }) }) });
    fireEvent.click(screen.getByRole("button", { name: PRIVACY_SETTINGS.exportButton }));
    await waitFor(() => expect(cancelled.adapters.journal.export).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: PRIVACY_SETTINGS.exportButton }).getAttribute("aria-disabled")).toBe("false"));
    expect(screen.queryByText(PRIVACY_SETTINGS.exported)).toBeNull();
    expect(screen.queryByText(PRIVACY_SETTINGS.exportFailed)).toBeNull();
    cleanup();
    const failed = mount({ adapters: fakeAdapters({ journal: fakeJournalPort({ export: vi.fn(async () => Promise.reject(new Error("command_failed"))) }) }) });
    fireEvent.click(screen.getByRole("button", { name: PRIVACY_SETTINGS.exportButton }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(PRIVACY_SETTINGS.exportFailed));
    expect(failed.adapters.journal.export).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(PRIVACY_SETTINGS.exported)).toBeNull();
  });

  it("Clear calls the port once and reads Cleared. for a moment, with no confirm sheet", async () => {
    const { adapters } = mount();
    fireEvent.click(screen.getByRole("button", { name: PRIVACY_SETTINGS.clear }));
    await waitFor(() => expect(adapters.journal.clear).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText(PRIVACY_SETTINGS.cleared)).toBeTruthy());
    expect(screen.getByText(PRIVACY_SETTINGS.cleared).getAttribute("role")).toBe("status");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(screen.queryByText(PRIVACY_SETTINGS.cleared)).toBeNull(), { timeout: 3000 });
  });

  it("coalesces a pending clear and reports failure before an explicit retry", async () => {
    let rejectClear!: (reason: Error) => void;
    const first = new Promise<void>((_, reject) => { rejectClear = reject; });
    const clear = vi.fn().mockReturnValueOnce(first).mockResolvedValue(undefined);
    mount({ adapters: fakeAdapters({ journal: fakeJournalPort({ clear }) }) });
    const button = screen.getByRole("button", { name: PRIVACY_SETTINGS.clear });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(clear).toHaveBeenCalledTimes(1);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    await act(async () => { rejectClear(new Error("command_failed")); });
    expect(screen.getByRole("alert").textContent).toBe(PRIVACY_SETTINGS.clearFailed);
    expect(screen.queryByText(PRIVACY_SETTINGS.cleared)).toBeNull();
    expect(button.getAttribute("aria-disabled")).toBe("false");
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByText(PRIVACY_SETTINGS.cleared)).toBeTruthy());
    expect(clear).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(PRIVACY_SETTINGS.clearFailed)).toBeNull();
  });

  it("the Developer line reads the counts from read() only with Developer mode on, again after a clear", async () => {
    const plain = mount();
    expect(plain.adapters.journal.read).not.toHaveBeenCalled();
    expect(screen.queryByText(/lines, \d+ KB/)).toBeNull();
    cleanup();
    const reads = [
      { entries: [], lines: 412, bytes: 300_000 },
      { entries: [], lines: 1, bytes: 60 },
    ];
    const journal = fakeJournalPort({ read: vi.fn(async () => reads.shift() ?? { entries: [], lines: 0, bytes: 0 }) });
    const { adapters } = mount({ settings: developer, adapters: fakeAdapters({ journal }) });
    await waitFor(() => expect(screen.getByText(journalDevLine(412, 300_000))).toBeTruthy());
    expect(screen.getByText("412 lines, 293 KB").className).toContain("muted");
    fireEvent.click(screen.getByRole("button", { name: PRIVACY_SETTINGS.clear }));
    await waitFor(() => expect(screen.getByText("1 lines, 0 KB")).toBeTruthy());
    expect(adapters.journal.read).toHaveBeenCalledTimes(2);
  });

  it("the Privacy sentences read under 1.6 syllables per word, and no string or list row carries a banned word or a never-word", () => {
    const banned = /\b(finding|findings|severity|CIS|rule|rules|policy|configuration|SSH|launchd|plist|daemon|sudo|Terminal|TCC|stealth|sysadminctl|command|points)\b/i;
    const never = /\b(safe|protected|secure|clean|fine)\b/i;
    for (const text of [PRIVACY_SETTINGS.holds, PRIVACY_SETTINGS.neverHolds, PRIVACY_SETTINGS.exportFailed, PRIVACY_SETTINGS.reads, PRIVACY_SETTINGS.neverReads]) expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
    for (const text of [...Object.values(PRIVACY_SETTINGS), ...PRIVACY_READS, ...PRIVACY_NEVER_READS]) {
      expect(text).not.toMatch(banned);
      expect(text).not.toMatch(never);
    }
    expect(PRIVACY_READS.length).toBe(8);
    expect(PRIVACY_NEVER_READS.length).toBe(4);
  });
});

describe("TL-MAC-017, the password minimum", () => {
  it("is by hand: no undo card and no fix to preview, even when the app set the minimum under an earlier build", () => {
    const setByApp: SystemState = {
      ...DEV_MACHINE,
      sections: { ...DEV_MACHINE.sections, passwordPolicy: { status: "ok", data: { minLength: 15, maxFailedAttempts: null, setByApp: true } } },
    };
    const value = readyContext({ state: setByApp, license: VALID });
    render(createElement(AppContext.Provider, { value }, createElement(FindingDetail, { ruleId: "TL-MAC-017" })));
    expect(screen.queryByRole("heading", { name: "Set by Talos Labs" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Take it off/ })).toBeNull();
    expect(value.scan.previewFix).not.toHaveBeenCalled();
  });
});

describe("the expert screens count with the panel", () => {
  const live = (leftAlone: readonly RuleId[]): ChatLive => {
    const report = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: NOW, os: "macos" });
    const plan = buildGuidedPlan(report, { licensed: buildGate(report, VALID).licensed }, DEFAULT_SETTINGS.profile, EMPTY_GUIDED_MEMORY, NOW);
    const chat = { ...INERT_CHAT_BRIDGE, plan, leftAlone };
    return {
      chat: { state: initialChatState("apple") } as unknown as UseChat,
      guided: { phase: { kind: "chat", plan, diff: null, active: null, walking: false, reminders: [] }, start: () => undefined, chat },
      setScrollToRow: () => undefined,
    };
  };
  const overview = (chatLive: ChatLive | null) =>
    render(
      createElement(
        AppContext.Provider,
        { value: readyContext({ state: DEV_MACHINE, license: VALID }) },
        createElement(ChatLiveContext.Provider, { value: chatLive }, createElement(Overview)),
      ),
    );
  const toFixIds = () => Array.from(document.querySelectorAll("section[aria-labelledby='to-fix'] [data-rule-id]")).map((n) => n.getAttribute("data-rule-id"));

  it("a rule left alone in this check-up moves to Set aside on the Overview, as on the panel", () => {
    overview(null);
    expect(toFixIds()).toContain("TL-MAC-002");
    cleanup();
    overview(live(["TL-MAC-002"]));
    expect(toFixIds()).not.toContain("TL-MAC-002");
    const aside = document.getElementById("set-aside") as HTMLElement;
    const row = aside.querySelector('[data-rule-id="TL-MAC-002"]') as HTMLElement;
    expect(row.textContent).toContain(TALLY_COPY.reason.leftAlone);
  });

  it("outside the chat phase the Overview falls back to its own rebuild", () => {
    const chatLive = live(["TL-MAC-002"]);
    overview({ ...chatLive, guided: { ...chatLive.guided!, phase: { kind: "first_run" } as never } });
    expect(toFixIds()).toContain("TL-MAC-002");
  });
});
