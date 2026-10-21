import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Finding, LicenseState, RuleId, ScanReport, SystemState } from "@talos/core";
import { DEV_MACHINE, EMPTY_GUIDED_MEMORY, FILEVAULT_ON, MACOS_CATALOG, buildGuidedPlan, evaluate, hiddenRuleIds, tallyOf } from "@talos/core";
import { buildGate, watchActive } from "./gate";
import { AppContext } from "./context";
import type { AppContextValue } from "./context";
import { FindingDetail, HIDDEN_FINDING_BODY, HIDDEN_FINDING_TITLE, LOCKED_FIX_BODY, LOCKED_FIX_TITLE } from "../screens/FindingDetail";
import { Findings } from "../screens/Findings";
import { Overview } from "../screens/Overview";
import { TALLY_COPY } from "../screens/SetAside";
import { OPEN_SETTINGS_LABEL } from "../components/FixCard";
import { POLICY_UNDO_HEADING } from "../components/PolicyUndo";
import { POLICY_UNDO } from "../components/fix-copy";
import { StatefulProvider, fakeAdapters, fakeContextValue } from "./testing";
import { DEFAULT_SETTINGS } from "../settings";
import { EMPTY_BRIEF } from "../scan/machine";
import { WATCH_EVERY_MS } from "../scan/useFix";

afterEach(cleanup);

const NONE: LicenseState = { status: "none" };
const VALID: LicenseState = {
  status: "valid",
  payload: {
    v: 1,
    lid: "01TEST",
    product: "talos-desktop",
    plan: "personal",
    seats: 1,
    issuedAt: "2026-10-15",
    updatesUntil: "2027-10-15",
    tag: "deadbeef",
  },
};
const NOW = "2026-10-15T10:00:00.000Z";

function reportOf(state: SystemState): ScanReport {
  return evaluate(state, MACOS_CATALOG, { now: NOW, os: "macos" });
}

function devReport(): ScanReport {
  return reportOf(DEV_MACHINE);
}

// DESIGN-TIERS 2.1: every failing rule but the critical one and the LEFT_ALONE ones.
const HIDDEN: RuleId[] = ["TL-MAC-002", "TL-MAC-003", "TL-MAC-010", "TL-MAC-011", "TL-MAC-022", "TL-MAC-026", "TL-MAC-029", "TL-MAC-032"];

describe("license gate on DEV_MACHINE", () => {
  it("unlicensed: hidden is hiddenRuleIds, the eight items counted only, and isHidden follows it", () => {
    const report = devReport();
    const gate = buildGate(report, NONE);
    expect(gate.licensed).toBe(false);
    expect([...gate.hidden]).toEqual(HIDDEN);
    expect(gate.hidden).toEqual(hiddenRuleIds(report, false));
    for (const id of HIDDEN) expect(gate.isHidden(id), id).toBe(true);
    for (const id of ["TL-MAC-001", "TL-MAC-014", "TL-MAC-017", "TL-MAC-025", "TL-MAC-028"] as RuleId[]) expect(gate.isHidden(id), id).toBe(false);
    expect(gate.has("all_fixes")).toBe(false);
    expect(gate.has("recheck")).toBe(false);
    expect(gate.has("watch")).toBe(false);
    expect(gate.has("remote_ai")).toBe(false);
  });

  it("licensed: nothing is hidden and every feature is held", () => {
    const gate = buildGate(devReport(), VALID);
    expect(gate.licensed).toBe(true);
    expect(gate.hidden).toEqual([]);
    expect(gate.isHidden("TL-MAC-002")).toBe(false);
    for (const feature of ["all_fixes", "recheck", "watch", "remote_ai"] as const) expect(gate.has(feature), feature).toBe(true);
  });

  it("before a report nothing is hidden, licensed or not", () => {
    expect(buildGate(null, NONE).hidden).toEqual([]);
    expect(buildGate(null, VALID).hidden).toEqual([]);
    expect(buildGate(null, NONE).isHidden("TL-MAC-002")).toBe(false);
  });

  it("the watch is locked without a licence and open with one", () => {
    expect(buildGate(devReport(), NONE).watchLocked).toBe(true);
    expect(buildGate(null, NONE).watchLocked).toBe(true);
    expect(buildGate(devReport(), VALID).watchLocked).toBe(false);
    expect(buildGate(null, VALID).watchLocked).toBe(false);
  });

  it("watchActive needs the switch and the licence", () => {
    const on = { watch: { ...DEFAULT_SETTINGS.watch, enabled: true } };
    const off = { watch: { ...DEFAULT_SETTINGS.watch, enabled: false } };
    expect(watchActive(on, { watchLocked: false })).toBe(true);
    expect(watchActive(on, { watchLocked: true })).toBe(false);
    expect(watchActive(off, { watchLocked: false })).toBe(false);
    expect(watchActive(off, { watchLocked: true })).toBe(false);
  });
});

function detailValue(license: LicenseState, input: { report?: ScanReport; state?: SystemState; developerMode?: boolean; install?: LicenseState } = {}): AppContextValue {
  const state = input.state ?? DEV_MACHINE;
  const report = input.report ?? reportOf(state);
  const base = fakeAdapters();
  const adapters = input.install === undefined ? base : { ...base, license: { ...base.license, install: vi.fn(async () => input.install as LicenseState) } };
  return fakeContextValue({
    adapters,
    license,
    gate: buildGate(report, license),
    settings: { ...DEFAULT_SETTINGS, onboarded: true, developer: { ...DEFAULT_SETTINGS.developer, enabled: input.developerMode ?? false } },
    scanState: { kind: "ready", report, state, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF },
  });
}

function renderDetail(ruleId: RuleId, license: LicenseState, input: Parameters<typeof detailValue>[1] = {}) {
  const value = detailValue(license, input);
  render(createElement(AppContext.Provider, { value }, createElement(FindingDetail, { ruleId })));
  return value;
}

const fixCard = () => screen.getByRole("heading", { name: "How to fix it" }).closest("section") as HTMLElement;
const actionNames = (card: HTMLElement) => Array.from(card.querySelectorAll(".fix-action-row button")).map((b) => b.textContent?.trim());
const offer = () => screen.queryByRole("region", { name: LOCKED_FIX_TITLE });

describe("FindingDetail, free", () => {
  it("001, the critical item: the pane, no apply button, no offer", () => {
    renderDetail("TL-MAC-001", NONE);
    const card = fixCard();
    expect(actionNames(card)).toEqual([OPEN_SETTINGS_LABEL]);
    expect(card.querySelector(".fix-action-caption")).toBeNull();
    expect(offer()).toBeNull();
    // No score promise on the fix card: the number was wrong under the critical cap.
    expect(card.textContent).not.toMatch(/points/);
  });

  it("025, a review item with an in-app fix: the pane leads, the steps are open, no password caption, the offer under the card", () => {
    const value = renderDetail("TL-MAC-025", NONE);
    const card = fixCard();
    expect(actionNames(card)).toEqual([OPEN_SETTINGS_LABEL]);
    expect(card.querySelector(".fix-action-caption")).toBeNull();
    expect(card.querySelector("details.fix-manual")).toBeNull();
    expect(card.querySelector(".fix-unfolded .fix-steps li")).not.toBeNull();
    const lock = offer() as HTMLElement;
    expect(within(lock).getByText(LOCKED_FIX_BODY)).toBeTruthy();
    expect(within(lock).getByPlaceholderText("Paste your licence key")).toBeTruthy();
    expect(card.compareDocumentPosition(lock) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // startWatch watches no in-app rule by itself, so the page names the rule's recheck sections.
    fireEvent.click(within(card).getByRole("button", { name: new RegExp(OPEN_SETTINGS_LABEL) }));
    const rule = MACOS_CATALOG.rules.find((r) => r.id === "TL-MAC-025");
    if (rule?.fix.apply.kind !== "in_app") throw new Error("025 is an in-app fix");
    expect(value.adapters.openSettingsPane).toHaveBeenCalledWith("login_items");
    expect(value.scan.startWatch).toHaveBeenCalledWith("TL-MAC-025", { sections: rule.fix.apply.recheck, everyMs: WATCH_EVERY_MS });
  });

  it("017, a review item with an in-app fix and no pane: the steps are open, no button, the offer", () => {
    renderDetail("TL-MAC-017", NONE);
    const card = fixCard();
    expect(actionNames(card)).toEqual([]);
    expect(card.querySelector(".fix-unfolded .fix-steps li")).not.toBeNull();
    expect(card.querySelector("details.fix-manual")).toBeNull();
    expect(offer()).not.toBeNull();
    cleanup();
    // Licensed, the apply button leads and the steps fold away.
    renderDetail("TL-MAC-017", VALID);
    expect(actionNames(fixCard()).length).toBe(1);
    expect(fixCard().querySelector("details.fix-manual")).not.toBeNull();
    expect(offer()).toBeNull();
  });

  it("017's Undo card is drawn unlicensed when the app set the minimum, and previews the revert", () => {
    const setByApp: SystemState = { ...DEV_MACHINE, sections: { ...DEV_MACHINE.sections, passwordPolicy: { status: "ok", data: { minLength: 15, maxFailedAttempts: null, setByApp: true } } } };
    const value = renderDetail("TL-MAC-017", NONE, { state: setByApp });
    expect(screen.getByRole("heading", { name: POLICY_UNDO_HEADING })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `${POLICY_UNDO.verb}…` }));
    expect(value.scan.previewFix).toHaveBeenCalledWith("TL-MAC-017", { kind: "revert" });
  });

  it("023, a deep link: unchanged and no offer", () => {
    renderDetail("TL-MAC-023", NONE);
    expect(actionNames(fixCard())).toEqual([OPEN_SETTINGS_LABEL, "Reveal in Finder"]);
    expect(offer()).toBeNull();
  });

  it("a critical in-app rule (synthetic): its pane and steps, never an offer", () => {
    const dev = devReport();
    const findings: Finding[] = dev.findings.map((f) => (f.ruleId === "TL-MAC-002" ? { ...f, severity: "critical" } : f));
    const report: ScanReport = { ...dev, findings };
    renderDetail("TL-MAC-002", NONE, { report });
    const card = fixCard();
    expect(actionNames(card)).toEqual([OPEN_SETTINGS_LABEL]);
    expect(card.querySelector(".fix-unfolded .fix-steps li")).not.toBeNull();
    expect(offer()).toBeNull();
    expect(document.querySelectorAll("input[placeholder='Paste your licence key']").length).toBe(0);
  });

  it("022, a hidden item: the lock card only, with one licence field", () => {
    renderDetail("TL-MAC-022", NONE);
    expect(screen.getByRole("heading", { level: 1, name: HIDDEN_FINDING_TITLE })).toBeTruthy();
    expect(screen.getByText(HIDDEN_FINDING_BODY)).toBeTruthy();
    expect(document.querySelectorAll("input[placeholder='Paste your licence key']").length).toBe(1);
    expect(screen.queryByText("A shared folder has no password")).toBeNull();
    expect(screen.queryByRole("heading", { name: "How to fix it" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "What was found" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Why it matters" })).toBeNull();
    expect(document.querySelector(".badge, .ai-card, .recheck, .accept-offer")).toBeNull();
  });

  it("a valid key on the hidden page draws the whole page in place", async () => {
    const value = detailValue(NONE, { install: VALID });
    render(createElement(StatefulProvider, { value }, createElement(FindingDetail, { ruleId: "TL-MAC-022" })));
    fireEvent.change(screen.getByPlaceholderText("Paste your licence key"), { target: { value: "TL1.key" } });
    fireEvent.click(screen.getByRole("button", { name: "Activate" }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "A shared folder has no password" })).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByRole("heading", { name: "How to fix it" })).toBeTruthy();
    expect(screen.queryByText(HIDDEN_FINDING_TITLE)).toBeNull();
  });

  it("licensed: the full page and Check again", () => {
    renderDetail("TL-MAC-029", VALID);
    expect(screen.getByRole("heading", { name: "How to fix it" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "I've done this, check again" })).toBeTruthy();
    expect(offer()).toBeNull();
  });

  it("fills {path} in the rendered commands from path evidence in Developer mode", () => {
    renderDetail("TL-MAC-029", VALID, { developerMode: true });
    const commands = Array.from(document.querySelectorAll("figure.code-block code.code-line")).map((c) => c.textContent);
    expect(commands.length).toBeGreaterThan(0);
    expect(commands.every((c) => c !== null && !c.includes("{path}"))).toBe(true);
    expect(commands.some((c) => c?.includes("/Users/alice/.ssh/id_ed25519"))).toBe(true);
  });
});

function renderOverview(state: SystemState, license: LicenseState) {
  const report = reportOf(state);
  const value = fakeContextValue({ adapters: fakeAdapters(), license, gate: buildGate(report, license), scanState: { kind: "idle", report: null, last: report } });
  render(createElement(AppContext.Provider, { value }, createElement(Overview)));
  return { report, value };
}

const tiles = () => Object.fromEntries(Array.from(screen.getByRole("list", { name: "Checks by status" }).querySelectorAll("li")).map((li) => [li.querySelector("small")?.textContent, Number(li.querySelector("b")?.textContent)]));
const rowIds = (section: Element | null) => Array.from(section?.querySelectorAll(".finding-card") ?? []).map((n) => n.getAttribute("data-rule-id"));
const lineOf = (section: Element | null) => section?.querySelector(".locked-line-text")?.firstChild?.textContent ?? null;

describe("Overview, free", () => {
  it("dev machine: the real tiles, one To fix row and its count line with Unlock, 014 by name under Set aside and its count line", () => {
    renderOverview(DEV_MACHINE, NONE);
    expect(tiles()).toEqual({ "To fix": 8, "Set aside": 2, "For you to check": 3, "Couldn't check": 1 });
    const toFix = screen.getByRole("heading", { name: "To fix, 8 items" }).closest("section");
    expect(rowIds(toFix)).toEqual(["TL-MAC-001"]);
    expect(toFix?.querySelector('[data-rule-id="TL-MAC-001"] .finding-card-cost')?.textContent).toBe("Open System Settings");
    expect(lineOf(toFix)).toBe("7 more things to fix in the full version.");
    const aside = document.getElementById("set-aside");
    expect(rowIds(aside)).toEqual(["TL-MAC-014"]);
    expect(aside?.querySelector(".finding-card-note")?.textContent).toBe(TALLY_COPY.reason.leftAlone);
    expect(lineOf(aside)).toBe("1 more in the full version.");
    // The first count line on the screen holds the one Unlock.
    expect(screen.getAllByRole("button", { name: "Unlock" }).length).toBe(1);
    expect(within(toFix as HTMLElement).getByRole("button", { name: "Unlock" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
    expect(within(toFix as HTMLElement).getByPlaceholderText("Paste your licence key")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Unlock" })).toBeNull();
  });

  it("filevault-on: no To fix row and the alone form with Unlock", () => {
    const { report } = renderOverview(FILEVAULT_ON, NONE);
    expect(report.score.value).toBe(54);
    expect(tiles()).toMatchObject({ "To fix": 7, "Set aside": 2 });
    const toFix = screen.getByRole("heading", { name: "To fix, 7 items" }).closest("section");
    expect(rowIds(toFix)).toEqual([]);
    expect(lineOf(toFix)).toBe("All 7 are in the full version.");
    expect(within(toFix as HTMLElement).getByRole("button", { name: "Unlock" })).toBeTruthy();
    expect(lineOf(document.getElementById("set-aside"))).toBe("1 more in the full version.");
    expect(screen.getAllByRole("button", { name: "Unlock" }).length).toBe(1);
  });

  it("licensed: every To fix item in plan order and no count line", () => {
    const { report } = renderOverview(DEV_MACHINE, VALID);
    const tally = tallyOf(buildGuidedPlan(report, { licensed: true }, DEFAULT_SETTINGS.profile, EMPTY_GUIDED_MEMORY, NOW), report);
    const section = screen.getByRole("heading", { name: `To fix, ${tally.toFix.length} items` }).closest("section");
    expect(rowIds(section)).toEqual([...tally.toFix]);
    expect(document.querySelector(".locked-line")).toBeNull();
    expect(screen.queryByRole("button", { name: "Unlock" })).toBeNull();
    expect(screen.getByText("Incomplete")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Full Disk Access" })).toBeTruthy();
  });
});

describe("Findings, free", () => {
  function renderFindings(severity: "all" | "high") {
    const report = devReport();
    const base = fakeContextValue({ adapters: fakeAdapters(), license: NONE, gate: buildGate(report, NONE), scanState: { kind: "idle", report: null, last: report } });
    const value = { ...base, router: { ...base.router, route: { name: "findings" as const, severity, category: "all" as const } } };
    render(createElement(AppContext.Provider, { value }, createElement(Findings)));
  }

  it("draws the shown items, the count lines, one Unlock, and the free cost words on the review items", () => {
    renderFindings("all");
    const toFix = screen.getByRole("heading", { name: "To fix, 8 items" }).closest("section");
    expect(rowIds(toFix)).toEqual(["TL-MAC-001"]);
    expect(lineOf(toFix)).toBe("7 more things to fix in the full version.");
    const aside = screen.getByRole("heading", { name: "Set aside, 2 items" }).closest("section");
    expect(rowIds(aside)).toEqual(["TL-MAC-014"]);
    expect(lineOf(aside)).toBe("1 more in the full version.");
    expect(screen.getAllByRole("button", { name: "Unlock" }).length).toBe(1);
    const review = screen.getByRole("heading", { name: "For you to check, 3 items" }).closest("section");
    const cost = (id: string) => review?.querySelector(`[data-rule-id="${id}"] .finding-card-cost`)?.textContent;
    expect(cost("TL-MAC-017")).toBe("Steps");
    expect(cost("TL-MAC-025")).toBe("Open System Settings");
    expect(cost("TL-MAC-023")).toBe("Open System Settings");
    for (const id of HIDDEN) expect(document.querySelector(`.finding-card[data-rule-id="${id}"]`), id).toBeNull();
  });

  it("High counts the hidden items the filter keeps: the alone forms, Unlock on the first", () => {
    renderFindings("high");
    const toFix = screen.getByRole("heading", { name: "To fix, 3 items" }).closest("section");
    expect(rowIds(toFix)).toEqual([]);
    expect(lineOf(toFix)).toBe("All 3 are in the full version.");
    expect(within(toFix as HTMLElement).getByRole("button", { name: "Unlock" })).toBeTruthy();
    const aside = screen.getByRole("heading", { name: "Set aside, 1 item" }).closest("section");
    expect(lineOf(aside)).toBe("It is in the full version.");
    expect(screen.getAllByRole("button", { name: "Unlock" }).length).toBe(1);
    expect(screen.queryByText("Nothing matches these filters.")).toBeNull();
  });
});
